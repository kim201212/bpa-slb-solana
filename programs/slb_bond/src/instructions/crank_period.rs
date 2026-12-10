//! Permissionless crank. After the report deadline, once, close the period.
//!
//! A miss (no on-time report, or an on-time report above the target) steps
//! the Token-2022 interest rate from `base_rate_bps` to `base + step` the
//! first time. Later periods leave that rate where it is. Met does not call
//! `UpdateRate`. The late slot is ignored.
//!
//! On a bond with a schedule, only the observation period is tested. Every
//! other period closes as `OUTCOME_NOT_OBSERVED`: its report slot is not
//! read and the rate does not move.
//!
//! On a bond with an audit policy, an observed period that holds an on-time
//! report closes only on an audit of that report. A match lets the figure
//! decide. A mismatch is a miss once the resolver upholds it or stays
//! silent past its window, and the figure decides if the resolver overturns
//! it. While the audit or the ruling is still due, this instruction fails
//! and the period stays open, so the rate does not move on a provisional
//! result.
//!
//! The step takes effect from the next period's coupon. This period's
//! coupon is paid at the rate the bond had before the crank, which the
//! period keeps as `coupon_rate_bps`.

use anchor_lang::prelude::*;
use anchor_spl::token_2022::Token2022;
use anchor_spl::token_2022_extensions::{
    interest_bearing_mint_update_rate, InterestBearingMintUpdateRate,
};

use crate::error::SlbBondError;
use crate::period::{audited_outcome, classify_on_time_report, clock_after_deadline, AuditState};
use crate::state::{
    Audit, Bond, KpiReport, Period, OUTCOME_MET, OUTCOME_NOT_OBSERVED, OUTCOME_OPEN,
};

pub fn handler(ctx: Context<CrankPeriod>, bond_id: u64, _period_index: u64) -> Result<()> {
    // Time comes from the sysvar. There is no clock account on this instruction.
    let now = Clock::get()?.unix_timestamp;
    if !clock_after_deadline(now, ctx.accounts.period.report_deadline) {
        return err!(SlbBondError::DeadlineNotReached);
    }
    if ctx.accounts.period.outcome != OUTCOME_OPEN {
        return err!(SlbBondError::PeriodAlreadyClosed);
    }

    let target = ctx.accounts.period.target_scaled;
    // Read before any step: this period's own coupon does not carry it.
    let coupon_rate = ctx.accounts.bond.current_rate_bps;
    let observed = ctx.accounts.bond.observes(ctx.accounts.period.index);
    let report = load_kpi_report(&ctx.accounts.kpi_report)?;
    let (outcome, attained, commitment) = match report.as_ref() {
        _ if !observed => (OUTCOME_NOT_OBSERVED, 0, [0u8; 32]),
        Some(report) if report.on_time_present => {
            let figure = classify_on_time_report(true, report.on_time_attained_scaled, target);
            let outcome = if ctx.accounts.bond.audit_set {
                let audit = load_audit(&ctx.accounts.audit)?.map(|audit| AuditState {
                    verdict: audit.verdict,
                    resolution: audit.resolution,
                    fresh: audit.report_revision == report.on_time_revision,
                });
                audited_outcome(
                    figure,
                    audit,
                    now,
                    ctx.accounts.period.report_deadline,
                    ctx.accounts.bond.audit_window_secs,
                    ctx.accounts.bond.resolve_window_secs,
                )?
            } else {
                figure
            };
            (
                outcome,
                report.on_time_attained_scaled,
                report.on_time_commitment,
            )
        }
        _ => (classify_on_time_report(false, 0, target), 0, [0u8; 32]),
    };

    // A miss is final. Write the bond and the period only after the CPI, so a
    // rejected mint or token program leaves both rates at the pre-crank value.
    let missed = outcome != OUTCOME_MET && outcome != OUTCOME_NOT_OBSERVED;
    if missed && !ctx.accounts.bond.stepped_up {
        let stepped = stepped_rate(
            ctx.accounts.bond.base_rate_bps,
            ctx.accounts.bond.step_up_bps,
        )?;
        let original_admin = ctx.accounts.bond.original_admin;
        let bond_id_le = bond_id.to_le_bytes();
        let bump = [ctx.accounts.bond.bump];
        // Same seeds `initialize_bond` used for the bond PDA. This is
        // `original_admin`, not `current_admin`: a successor does not move
        // the mint authority. `UpdateRate` succeeds only when this signature
        // matches that authority.
        let signer: &[&[u8]] = &[b"bond", original_admin.as_ref(), &bond_id_le, &bump];
        interest_bearing_mint_update_rate(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                InterestBearingMintUpdateRate {
                    token_program_id: ctx.accounts.token_program.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    rate_authority: ctx.accounts.bond.to_account_info(),
                },
                &[signer],
            ),
            i16::try_from(stepped).map_err(|_| error!(SlbBondError::RateDoesNotFitI16))?,
        )?;
        let bond = &mut ctx.accounts.bond;
        bond.current_rate_bps = stepped;
        bond.stepped_up = true;
    }

    let rate_after = ctx.accounts.bond.current_rate_bps;
    let period = &mut ctx.accounts.period;
    period.outcome = outcome;
    period.rate_after_bps = rate_after;
    period.coupon_rate_bps = coupon_rate;
    period.cranked_at = now;
    period.on_time_attained_scaled = attained;
    period.on_time_commitment = commitment;
    Ok(())
}

/// `base + step` is the only rate this program writes onto the mint.
fn stepped_rate(base_rate_bps: u16, step_up_bps: u16) -> Result<u16> {
    let sum = u32::from(base_rate_bps) + u32::from(step_up_bps);
    let as_i16 = i16::try_from(sum).map_err(|_| error!(SlbBondError::RateDoesNotFitI16))?;
    u16::try_from(as_i16).map_err(|_| error!(SlbBondError::RateDoesNotFitI16))
}

/// Empty data at the kpi PDA means no report. Anything else must be a
/// `KpiReport`. A late-only report is still a report; the caller ignores the
/// late slot by reading `on_time_present`.
fn load_kpi_report(account: &UncheckedAccount) -> Result<Option<KpiReport>> {
    let data = account.try_borrow_data()?;
    if data.is_empty() {
        return Ok(None);
    }
    let mut slice: &[u8] = &data;
    KpiReport::try_deserialize(&mut slice)
        .map(Some)
        .map_err(|_| error!(SlbBondError::KpiReportInvalid))
}

/// Empty data at the audit PDA means no audit. Anything else must be an `Audit`.
fn load_audit(account: &UncheckedAccount) -> Result<Option<Audit>> {
    let data = account.try_borrow_data()?;
    if data.is_empty() {
        return Ok(None);
    }
    let mut slice: &[u8] = &data;
    Audit::try_deserialize(&mut slice)
        .map(Some)
        .map_err(|_| error!(SlbBondError::AuditAccountInvalid))
}

#[derive(Accounts)]
#[instruction(bond_id: u64, period_index: u64)]
pub struct CrankPeriod<'info> {
    pub payer: Signer<'info>,

    /// The rate authority. Passed once; the CPI signs this same account.
    #[account(
        mut,
        seeds = [b"bond", bond.original_admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
    )]
    pub bond: Account<'info, Bond>,

    #[account(
        mut,
        seeds = [b"period", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump = period.bump,
        constraint = period.index == period_index @ SlbBondError::PeriodIndexMismatch,
    )]
    pub period: Account<'info, Period>,

    /// CHECK: The seeds and canonical bump pin this to the kpi PDA, including when its data is empty. Empty data at that address means no report. The handler deserializes a non-empty account as KpiReport. Any other address fails the seeds constraint before the handler.
    #[account(
        seeds = [b"kpi", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump,
    )]
    pub kpi_report: UncheckedAccount<'info>,

    /// CHECK: Token-2022 mint. The constraint rejects every mint except
    /// `bond.mint`, including a mint whose stored rate authority is this bond.
    /// `UpdateRate` writes the interest-bearing extension on this account.
    #[account(
        mut,
        constraint = mint.key() == bond.mint @ SlbBondError::MintMismatch,
    )]
    pub mint: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token2022>,

    /// CHECK: The seeds and canonical bump pin this to the audit PDA, including when its data is empty. Empty data means no audit. The handler deserializes a non-empty account as Audit, and reads it only on a bond with an audit policy.
    #[account(
        seeds = [b"audit", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump,
    )]
    pub audit: UncheckedAccount<'info>,
}
