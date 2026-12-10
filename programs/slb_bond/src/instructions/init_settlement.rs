//! Attach cash terms to a bond: the payment token, the face value of one
//! unit, and the maturity. Admin only, once per bond.
//!
//! The payment mint must be a plain mint: 82 bytes, with no Token-2022
//! extensions. A transfer fee would leave a receiver short of the amount
//! this program records, and a hook or a permanent delegate could move
//! the vault's cash.
//!
//! The vault is the bond PDA's associated token account for the payment
//! mint. Anyone can create that account ahead of time, so it is accepted
//! when it already exists.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::error::SlbBondError;
use crate::state::{Bond, Settlement};

/// `spl_token::state::Mint::LEN`. A Token-2022 mint with any extension is longer.
const PLAIN_MINT_LEN: usize = 82;

pub fn handler(
    ctx: Context<InitSettlement>,
    _bond_id: u64,
    face_value: u64,
    maturity_ts: i64,
) -> Result<()> {
    if face_value == 0 {
        return err!(SlbBondError::FaceValueZero);
    }
    if maturity_ts <= Clock::get()?.unix_timestamp {
        return err!(SlbBondError::MaturityNotInFuture);
    }

    if ctx.accounts.payment_mint.to_account_info().data_len() != PLAIN_MINT_LEN {
        return err!(SlbBondError::PaymentMintHasExtensions);
    }

    let settlement = &mut ctx.accounts.settlement;
    settlement.bond = ctx.accounts.bond.key();
    settlement.payment_mint = ctx.accounts.payment_mint.key();
    settlement.vault = ctx.accounts.vault.key();
    settlement.face_value = face_value;
    settlement.maturity_ts = maturity_ts;
    settlement.principal_funded = 0;
    settlement.principal_paid = 0;
    settlement.coupons_paid = 0;
    settlement.bump = ctx.bumps.settlement;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct InitSettlement<'info> {
    #[account(
        mut,
        constraint = admin.key() == bond.current_admin @ SlbBondError::Unauthorized,
    )]
    pub admin: Signer<'info>,

    #[account(
        seeds = [b"bond", bond.original_admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
    )]
    pub bond: Box<Account<'info, Bond>>,

    #[account(
        init,
        payer = admin,
        space = 8 + Settlement::INIT_SPACE,
        seeds = [b"settlement", bond.key().as_ref()],
        bump,
    )]
    pub settlement: Box<Account<'info, Settlement>>,

    /// The bond's own mint is refused: the bond PDA could mint it at will.
    #[account(
        constraint = payment_mint.key() != bond.mint @ SlbBondError::PaymentMintMismatch,
    )]
    pub payment_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        init_if_needed,
        payer = admin,
        associated_token::mint = payment_mint,
        associated_token::authority = bond,
        associated_token::token_program = payment_token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,

    pub payment_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
