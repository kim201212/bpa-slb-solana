//! The proposed admin takes over `current_admin`.
//!
//! The signer must be `pending_admin`. `original_admin` stays the bond PDA
//! seed, so the mint authority does not change address.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::Bond;

pub fn handler(ctx: Context<AcceptAdmin>, _bond_id: u64) -> Result<()> {
    let bond = &mut ctx.accounts.bond;
    let successor = bond.pending_admin;
    if !bond.successor_allowed(successor) {
        return err!(SlbBondError::AdminNotIndependent);
    }
    bond.current_admin = successor;
    bond.pending_admin = Pubkey::default();
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct AcceptAdmin<'info> {
    pub new_admin: Signer<'info>,

    #[account(
        mut,
        seeds = [b"bond", bond.original_admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
        constraint = bond.pending_admin != Pubkey::default() @ SlbBondError::AdminNotProposed,
        constraint = new_admin.key() == bond.pending_admin @ SlbBondError::AdminNotProposed,
    )]
    pub bond: Account<'info, Bond>,
}
