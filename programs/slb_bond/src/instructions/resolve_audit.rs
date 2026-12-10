//! Settle a mismatch verdict. Resolver only, once.
//!
//! A mismatch is a provisional miss: the period cannot close while it is
//! unresolved and the resolver's window is open. The resolver either
//! upholds the audit, which makes the period a miss, or overturns it, which
//! lets the reported figure decide.
//!
//! The ruling comes after the report deadline, so the report it rules on
//! can no longer be replaced. It must be on the report the auditor read.
//! This instruction does not touch the rate. `crank_period` reads the
//! ruling and closes the period.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::period::clock_after_deadline;
use crate::state::{
    Audit, Bond, KpiReport, Period, AUDIT_OVERTURNED, AUDIT_UNRESOLVED, AUDIT_UPHELD,
    AUDIT_VERDICT_MISMATCH, OUTCOME_OPEN,
};

pub fn handler(
    ctx: Context<ResolveAudit>,
    _bond_id: u64,
    _period_index: u64,
    uphold: bool,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    if !clock_after_deadline(now, ctx.accounts.period.report_deadline) {
        return err!(SlbBondError::DeadlineNotReached);
    }
    let report = &ctx.accounts.kpi_report;
    let audit = &ctx.accounts.audit;
    if audit.verdict != AUDIT_VERDICT_MISMATCH {
        return err!(SlbBondError::AuditNotDisputed);
    }
    if audit.resolution != AUDIT_UNRESOLVED {
        return err!(SlbBondError::AuditAlreadyResolved);
    }
    if !report.on_time_present || report.on_time_revision != audit.report_revision {
        return err!(SlbBondError::AuditStale);
    }
    // A verifier does not rule on the audit of its own report.
    if report.on_time_verifier == ctx.accounts.resolver.key() {
        return err!(SlbBondError::AuditNotIndependent);
    }

    let audit = &mut ctx.accounts.audit;
    audit.resolution = if uphold {
        AUDIT_UPHELD
    } else {
        AUDIT_OVERTURNED
    };
    audit.resolved_at = now;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64, period_index: u64)]
pub struct ResolveAudit<'info> {
    #[account(
        constraint = resolver.key() == bond.resolver @ SlbBondError::Unauthorized,
    )]
    pub resolver: Signer<'info>,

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
        mut,
        seeds = [b"audit", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump = audit.bump,
    )]
    pub audit: Account<'info, Audit>,
}
