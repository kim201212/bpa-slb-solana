//! Name a successor admin. The current admin signs. The bond PDA does not move.
//!
//! `pending_admin` stores the proposal. A later call replaces one that has
//! not been accepted. The successor takes control only by signing
//! `accept_admin`.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::Bond;

pub fn handler(ctx: Context<ProposeAdmin>, _bond_id: u64, new_admin: Pubkey) -> Result<()> {
    let bond = &mut ctx.accounts.bond;
    if new_admin == Pubkey::default() || new_admin == bond.current_admin {
        return err!(SlbBondError::AdminProposalInvalid);
    }
    if !bond.successor_allowed(new_admin) {
        return err!(SlbBondError::AdminNotIndependent);
    }
    bond.pending_admin = new_admin;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct ProposeAdmin<'info> {
    #[account(
        constraint = admin.key() == bond.current_admin @ SlbBondError::Unauthorized,
    )]
    pub admin: Signer<'info>,

    #[account(
        mut,
        seeds = [b"bond", bond.original_admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
    )]
    pub bond: Account<'info, Bond>,
}
