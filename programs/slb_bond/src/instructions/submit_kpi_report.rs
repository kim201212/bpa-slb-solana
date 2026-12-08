//! Store a signed KPI report.
//!
//! The transaction is the ed25519 precompile, then this instruction. The
//! precompile checks the signature math. This instruction binds the pubkey to
//! the verifier registry and the 161-byte message to the arguments.
//!
//! `channel_signature` names the private-channel transaction whose memo
//! discloses the document behind `data_commitment`. The program cannot read
//! the channel. It stores the 64 bytes the verifier signed, and an auditor
//! fetches that transaction from the channel gateway.
//!
//! The first on-time write is permissionless: any payer may relay a signed
//! report. The message carries no revision, so every signature the verifier
//! ever made for this period stays valid. Replacing a filled on-time slot
//! therefore needs the verifier itself as the `payer` signer. Without that, a
//! third party could resend a superseded report and undo a correction.

use anchor_lang::prelude::*;

use crate::ed25519::{self, ED25519_PROGRAM_ID};
use crate::error::SlbBondError;
use crate::message::{self, MESSAGE_LEN};
use crate::state::{Bond, KpiReport, Period, VerifierRecord};

pub fn handler(
    ctx: Context<SubmitKpiReport>,
    vessel_imo: u64,
    period_index: u64,
    attained_scaled: u64,
    rating: u8,
    data_commitment: [u8; 32],
    channel_signature: [u8; 64],
) -> Result<()> {
    if !message::rating_in_range(rating) {
        return err!(SlbBondError::RatingOutOfRange);
    }
    if channel_signature == [0u8; 64] {
        return err!(SlbBondError::ChannelSignatureMissing);
    }
    // A scheduled bond tests one period. A report anywhere else would decide nothing.
    if !ctx.accounts.bond.observes(period_index) {
        return err!(SlbBondError::NotObservationPeriod);
    }

    // The call is spelled out so the source matches the issue text.
    let prev = solana_instructions_sysvar::get_instruction_relative(
        -1,
        &ctx.accounts.ix_sysvar.to_account_info(),
    )
    .map_err(|_| error!(SlbBondError::MissingEd25519Instruction))?;

    if prev.program_id.as_ref() != ED25519_PROGRAM_ID.as_ref() {
        return err!(SlbBondError::Ed25519ProgramMismatch);
    }
    let parts = ed25519::parse_ed25519_data(&prev.data)?;
    if parts.pubkey.as_ref() != ctx.accounts.verifier_record.verifier.as_ref() {
        return err!(SlbBondError::VerifierPubkeyMismatch);
    }
    let expected = message::encode(
        &ctx.accounts.bond.key(),
        vessel_imo,
        period_index,
        attained_scaled,
        rating,
        &data_commitment,
        &channel_signature,
    );
    if parts.message.as_slice() != expected.as_slice() {
        return err!(SlbBondError::MessageMismatch);
    }
    debug_assert_eq!(expected.len(), MESSAGE_LEN);

    let now = Clock::get()?.unix_timestamp;
    let payer = ctx.accounts.payer.key();
    let verifier = ctx.accounts.verifier_record.verifier;
    let report = &mut ctx.accounts.kpi_report;
    report.bond = ctx.accounts.bond.key();
    report.period_index = period_index;
    report.vessel_imo = vessel_imo;
    report.bump = ctx.bumps.kpi_report;

    let signed = SignedReport {
        verifier,
        attained_scaled,
        rating,
        data_commitment,
        channel_signature,
        signature: parts.signature,
    };
    if now <= ctx.accounts.period.report_deadline {
        // An older signature from this verifier is still valid, so only the
        // verifier itself may replace its own on-time report. A different
        // verifier falls through to `OnTimeSlotTaken` in `write_on_time`.
        if report.on_time_present && report.on_time_verifier == verifier && payer != verifier {
            return err!(SlbBondError::OnTimeReplaceNotVerifier);
        }
        write_on_time(report, signed, now)?;
    } else {
        write_late(report, signed, now)?;
    }
    Ok(())
}

/// What one accepted submission writes into a slot.
struct SignedReport {
    verifier: Pubkey,
    attained_scaled: u64,
    rating: u8,
    data_commitment: [u8; 32],
    channel_signature: [u8; 64],
    signature: [u8; 64],
}

fn write_on_time(report: &mut KpiReport, signed: SignedReport, now: i64) -> Result<()> {
    let revision = if report.on_time_present {
        if report.on_time_verifier != signed.verifier {
            return err!(SlbBondError::OnTimeSlotTaken);
        }
        next_revision(report.on_time_revision)?
    } else {
        0
    };
    report.on_time_present = true;
    report.on_time_verifier = signed.verifier;
    report.on_time_attained_scaled = signed.attained_scaled;
    report.on_time_rating = signed.rating;
    report.on_time_commitment = signed.data_commitment;
    report.on_time_channel_signature = signed.channel_signature;
    report.on_time_signature = signed.signature;
    report.on_time_submitted_at = now;
    report.on_time_revision = revision;
    Ok(())
}

fn write_late(report: &mut KpiReport, signed: SignedReport, now: i64) -> Result<()> {
    // The on-time slot, including a zeroed one, is not written here.
    let revision = if report.late_present {
        next_revision(report.late_revision)?
    } else {
        0
    };
    report.late_present = true;
    report.late_verifier = signed.verifier;
    report.late_attained_scaled = signed.attained_scaled;
    report.late_rating = signed.rating;
    report.late_commitment = signed.data_commitment;
    report.late_channel_signature = signed.channel_signature;
    report.late_signature = signed.signature;
    report.late_submitted_at = now;
    report.late_revision = revision;
    Ok(())
}

fn next_revision(current: u32) -> Result<u32> {
    current
        .checked_add(1)
        .ok_or_else(|| error!(SlbBondError::RevisionOverflow))
}

#[derive(Accounts)]
#[instruction(vessel_imo: u64, period_index: u64)]
pub struct SubmitKpiReport<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        constraint = bond.vessel_imo == vessel_imo @ SlbBondError::VesselImoMismatch,
    )]
    pub bond: Account<'info, Bond>,

    #[account(
        seeds = [b"period", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump = period.bump,
        constraint = period.index == period_index @ SlbBondError::PeriodIndexMismatch,
    )]
    pub period: Account<'info, Period>,

    #[account(
        seeds = [b"verifier", bond.key().as_ref(), verifier_record.verifier.as_ref()],
        bump = verifier_record.bump,
        constraint = verifier_record.active @ SlbBondError::VerifierInactive,
    )]
    pub verifier_record: Account<'info, VerifierRecord>,

    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + KpiReport::INIT_SPACE,
        seeds = [b"kpi", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump,
    )]
    pub kpi_report: Account<'info, KpiReport>,

    /// CHECK: The address constraint pins this to the instructions sysvar. The program does not deserialize the account. It calls get_instruction_relative(-1, ...) and checks the previous instruction's program id, signature count, u16::MAX indexes, pubkey, and 161-byte message.
    #[account(address = solana_instructions_sysvar::id())]
    pub ix_sysvar: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}
