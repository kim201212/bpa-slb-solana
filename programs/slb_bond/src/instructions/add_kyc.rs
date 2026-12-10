//! Allowlist an investor wallet. Admin only.
//!
//! Seeds: `["kyc", bond, investor]`.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::{Bond, KycRecord};

pub fn handler(ctx: Context<AddKyc>, _bond_id: u64) -> Result<()> {
    let record = &mut ctx.accounts.kyc;
    record.bond = ctx.accounts.bond.key();
    record.investor = ctx.accounts.investor.key();
    record.active = true;
    record.bump = ctx.bumps.kyc;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct AddKyc<'info> {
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

    /// CHECK: Investor pubkey, used only as a PDA seed. The investor does not sign.
    pub investor: UncheckedAccount<'info>,

    #[account(
        init,
        payer = admin,
        space = 8 + KycRecord::INIT_SPACE,
        seeds = [b"kyc", bond.key().as_ref(), investor.key().as_ref()],
        bump,
    )]
    pub kyc: Account<'info, KycRecord>,

    pub system_program: Program<'info, System>,
}
