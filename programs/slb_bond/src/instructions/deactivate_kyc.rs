//! Remove an investor from the allowlist. Admin only.
//!
//! The account stays, with `active` false. `mint_to_investor` then rejects it.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::{Bond, KycRecord};

pub fn handler(ctx: Context<DeactivateKyc>, _bond_id: u64) -> Result<()> {
    ctx.accounts.kyc.active = false;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct DeactivateKyc<'info> {
    #[account(
        constraint = admin.key() == bond.admin @ SlbBondError::Unauthorized,
    )]
    pub admin: Signer<'info>,

    #[account(
        seeds = [b"bond", bond.admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
    )]
    pub bond: Account<'info, Bond>,

    /// CHECK: Investor pubkey, used only as a PDA seed. The investor does not sign.
    pub investor: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [b"kyc", bond.key().as_ref(), investor.key().as_ref()],
        bump = kyc.bump,
    )]
    pub kyc: Account<'info, KycRecord>,
}
