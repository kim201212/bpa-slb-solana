//! Mark a verifier inactive. Admin only.
//!
//! The account stays. A later `submit_kpi_report` rejects an inactive record.
//! A report already stored is left alone.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::{Bond, VerifierRecord};

pub fn handler(ctx: Context<DeactivateVerifier>, _bond_id: u64) -> Result<()> {
    ctx.accounts.verifier_record.active = false;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct DeactivateVerifier<'info> {
    #[account(
        constraint = admin.key() == bond.current_admin @ SlbBondError::Unauthorized,
    )]
    pub admin: Signer<'info>,

    #[account(
        seeds = [b"bond", bond.original_admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
    )]
    pub bond: Account<'info, Bond>,

    /// CHECK: Verifier pubkey, used only as a PDA seed. The verifier does not sign.
    pub verifier: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [b"verifier", bond.key().as_ref(), verifier.key().as_ref()],
        bump = verifier_record.bump,
    )]
    pub verifier_record: Account<'info, VerifierRecord>,
}
