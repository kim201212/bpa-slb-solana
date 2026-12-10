//! Register another external verifier key. Admin only.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::{Bond, VerifierRecord};

pub fn handler(ctx: Context<AddVerifier>, _bond_id: u64) -> Result<()> {
    let record = &mut ctx.accounts.verifier_record;
    record.bond = ctx.accounts.bond.key();
    record.verifier = ctx.accounts.verifier.key();
    record.active = true;
    record.bump = ctx.bumps.verifier_record;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct AddVerifier<'info> {
    #[account(
        mut,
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
        init,
        payer = admin,
        space = 8 + VerifierRecord::INIT_SPACE,
        seeds = [b"verifier", bond.key().as_ref(), verifier.key().as_ref()],
        bump,
    )]
    pub verifier_record: Account<'info, VerifierRecord>,

    pub system_program: Program<'info, System>,
}
