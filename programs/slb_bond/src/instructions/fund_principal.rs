//! Top the vault up so it holds `face_value` for every outstanding unit.
//! Admin only. Fails when the vault already covers them.

use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked,
};

use crate::error::SlbBondError;
use crate::settlement::principal_top_up;
use crate::state::{Bond, Settlement};

pub fn handler(ctx: Context<FundPrincipal>, _bond_id: u64) -> Result<()> {
    let top_up = principal_top_up(
        ctx.accounts.settlement.face_value,
        ctx.accounts.bond_mint.supply,
        ctx.accounts.settlement.principal_funded,
        ctx.accounts.settlement.principal_paid,
    )?;
    if top_up == 0 {
        return err!(SlbBondError::PrincipalAlreadyFunded);
    }

    transfer_checked(
        CpiContext::new(
            ctx.accounts.payment_token_program.key(),
            TransferChecked {
                from: ctx.accounts.admin_payment.to_account_info(),
                mint: ctx.accounts.payment_mint.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.admin.to_account_info(),
            },
        ),
        top_up,
        ctx.accounts.payment_mint.decimals,
    )?;

    let settlement = &mut ctx.accounts.settlement;
    settlement.principal_funded = settlement
        .principal_funded
        .checked_add(top_up)
        .ok_or_else(|| error!(SlbBondError::AmountOverflow))?;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct FundPrincipal<'info> {
    #[account(
        constraint = admin.key() == bond.current_admin @ SlbBondError::Unauthorized,
    )]
    pub admin: Signer<'info>,

    #[account(
        seeds = [b"bond", bond.original_admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
    )]
    pub bond: Box<Account<'info, Bond>>,

    #[account(
        mut,
        seeds = [b"settlement", bond.key().as_ref()],
        bump = settlement.bump,
    )]
    pub settlement: Box<Account<'info, Settlement>>,

    /// The bond's Token-2022 mint. Its supply is the outstanding unit count.
    #[account(
        constraint = bond_mint.key() == bond.mint @ SlbBondError::MintMismatch,
    )]
    pub bond_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        constraint = payment_mint.key() == settlement.payment_mint @ SlbBondError::PaymentMintMismatch,
    )]
    pub payment_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        mut,
        token::mint = payment_mint,
        token::authority = admin,
        token::token_program = payment_token_program,
    )]
    pub admin_payment: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        mut,
        constraint = vault.key() == settlement.vault @ SlbBondError::VaultMismatch,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,

    pub payment_token_program: Interface<'info, TokenInterface>,
}
