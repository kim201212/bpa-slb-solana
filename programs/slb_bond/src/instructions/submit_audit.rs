//! The auditor's verdict on a period's on-time report. Auditor only.
//!
//! The auditor reads the disclosed document off chain, hashes it, recomputes
//! the figure, and signs one of two verdicts here: the document matches the
//! report, or it does not. The program cannot see the document, so it takes
//! the verdict on the auditor's signature.
//!
//! The verdict names the report revision it was formed on. A report that is
//! replaced before the deadline leaves the verdict stale, and the crank
//! reads a stale verdict as no audit. The auditor may sign again while the
//! period is open and the resolver has not ruled.
//!
//! The auditor is never the verifier that signed the report it audits.
//!
//! Seeds: audit `["audit", bond, period_index_le]`.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::{
    Audit, Bond, KpiReport, Period, AUDIT_UNRESOLVED, AUDIT_VERDICT_MATCH, AUDIT_VERDICT_MISMATCH,
    OUTCOME_OPEN,
};

pub fn handler(
    ctx: Context<SubmitAudit>,
    _bond_id: u64,
    period_index: u64,
    verdict: u8,
    recomputed_attained_scaled: u64,
) -> Result<()> {
    if verdict != AUDIT_VERDICT_MATCH && verdict != AUDIT_VERDICT_MISMATCH {
        return err!(SlbBondError::AuditVerdictInvalid);
    }
    if !ctx.accounts.bond.observes(period_index) {
        return err!(SlbBondError::NotObservationPeriod);
    }
    let report = &ctx.accounts.kpi_report;
    if !report.on_time_present {
        return err!(SlbBondError::AuditReportMissing);
    }
    // A verifier does not audit its own report.
    if report.on_time_verifier == ctx.accounts.auditor.key() {
        return err!(SlbBondError::AuditNotIndependent);
    }
    if ctx.accounts.audit.resolution != AUDIT_UNRESOLVED {
        return err!(SlbBondError::AuditAlreadyResolved);
    }

    let now = Clock::get()?.unix_timestamp;
    let bump = ctx.bumps.audit;
    let bond_key = ctx.accounts.bond.key();
    let auditor = ctx.accounts.auditor.key();
    let revision = report.on_time_revision;
    let commitment = report.on_time_commitment;
    let reported = report.on_time_attained_scaled;

    let audit = &mut ctx.accounts.audit;
    audit.bond = bond_key;
    audit.period_index = period_index;
    audit.auditor = auditor;
    audit.verdict = verdict;
    audit.report_revision = revision;
    audit.commitment = commitment;
    audit.reported_attained_scaled = reported;
    audit.recomputed_attained_scaled = recomputed_attained_scaled;
    audit.submitted_at = now;
    audit.resolution = AUDIT_UNRESOLVED;
    audit.resolved_at = 0;
    audit.bump = bump;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64, period_index: u64)]
pub struct SubmitAudit<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        constraint = auditor.key() == bond.auditor @ SlbBondError::Unauthorized,
    )]
    pub auditor: Signer<'info>,

    #[account(
        seeds = [b"bond", bond.original_admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
        constraint = bond.audit_set @ SlbBondError::AuditNotConfigured,
    )]
    pub bond: Account<'info, Bond>,

    #[account(
        seeds = [b"period", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump = period.bump,
        constraint = period.outcome == OUTCOME_OPEN @ SlbBondError::PeriodAlreadyClosed,
    )]
    pub period: Account<'info, Period>,

    #[account(
        seeds = [b"kpi", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump = kpi_report.bump,
    )]
    pub kpi_report: Account<'info, KpiReport>,

    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + Audit::INIT_SPACE,
        seeds = [b"audit", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump,
    )]
    pub audit: Account<'info, Audit>,

    pub system_program: Program<'info, System>,
}
