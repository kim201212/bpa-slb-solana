//! Name the bond's auditor and resolver. Admin only, once, while period 0
//! is the only period and is open.
//!
//! A bond with no audit policy closes a period on the verifier's signed
//! figure alone. With a policy, an observed period that holds an on-time
//! report closes only on an audit of that report:
//!
//! - the auditor signs `submit_audit` with a verdict, match or mismatch;
//! - a mismatch is a provisional miss until the resolver signs
//!   `resolve_audit`, or the resolver's window passes;
//! - a report nobody audited is a miss once the audit window passes.
//!
//! The audit window runs from the report deadline. The resolver's window
//! runs from the end of the audit window.
//!
//! The issuer gains from an overturned mismatch, so neither key may be the
//! current admin, and one key cannot hold both roles. Neither may be the verifier
//! that signed the report in question either: `submit_audit` and
//! `resolve_audit` check that against the report itself.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::{Bond, Period, OUTCOME_OPEN};

pub fn handler(
    ctx: Context<SetAuditPolicy>,
    _bond_id: u64,
    auditor: Pubkey,
    resolver: Pubkey,
    audit_window_secs: i64,
    resolve_window_secs: i64,
) -> Result<()> {
    let admin = ctx.accounts.bond.current_admin;
    if auditor == admin || resolver == admin || auditor == resolver {
        return err!(SlbBondError::AuditPolicyInvalid);
    }
    if audit_window_secs <= 0 || resolve_window_secs <= 0 {
        return err!(SlbBondError::AuditPolicyInvalid);
    }
    let bond = &mut ctx.accounts.bond;
    bond.audit_set = true;
    bond.auditor = auditor;
    bond.resolver = resolver;
    bond.audit_window_secs = audit_window_secs;
    bond.resolve_window_secs = resolve_window_secs;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct SetAuditPolicy<'info> {
    #[account(
        constraint = admin.key() == bond.current_admin @ SlbBondError::Unauthorized,
    )]
    pub admin: Signer<'info>,

    #[account(
        mut,
        seeds = [b"bond", bond.original_admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
        constraint = !bond.audit_set @ SlbBondError::AuditPolicyAlreadySet,
        constraint = bond.next_period_index == 1 @ SlbBondError::AuditPolicyTooLate,
    )]
    pub bond: Account<'info, Bond>,

    /// Period 0. The policy decides how it is cranked, so it must not be closed yet.
    #[account(
        seeds = [b"period", bond.key().as_ref(), &0u64.to_le_bytes()],
        bump = first_period.bump,
        constraint = first_period.outcome == OUTCOME_OPEN @ SlbBondError::AuditPolicyTooLate,
    )]
    pub first_period: Account<'info, Period>,
}
