//! Pay one investor the coupon of one funded period. Permissionless: the
//! payer signs and the investor does not, so a keeper can pay every holder.
//!
//! The amount is `per_unit` times the units in the investor's associated
//! token account now. The receipt PDA is created here, so a second payment
//! to the same investor for the same period fails. The pool never pays more
//! than it was funded.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::{get_associated_token_address_with_program_id, AssociatedToken};
use anchor_spl::token_2022::Token2022;
use anchor_spl::token_interface::{
    transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked,
};

use crate::error::SlbBondError;
use crate::settlement::total_for_units;
use crate::state::{Bond, CouponPool, CouponReceipt, Settlement};

pub fn handler(ctx: Context<DistributeCoupon>, bond_id: u64, period_index: u64) -> Result<()> {
    let expected = get_associated_token_address_with_program_id(
        &ctx.accounts.investor.key(),
        &ctx.accounts.bond.mint,
        &Token2022::id(),
    );
    require_keys_eq!(
        ctx.accounts.investor_bond_token.key(),
        expected,
        SlbBondError::InvestorTokenNotAta
    );

    let units = ctx.accounts.investor_bond_token.amount;
    let amount = total_for_units(ctx.accounts.coupon_pool.per_unit, units)?;
    if amount == 0 {
        return err!(SlbBondError::NothingToPay);
    }
    let paid = ctx
        .accounts
        .coupon_pool
        .paid
        .checked_add(amount)
        .ok_or_else(|| error!(SlbBondError::AmountOverflow))?;
    if paid > ctx.accounts.coupon_pool.funded {
        return err!(SlbBondError::CouponPoolExhausted);
    }

    let admin = ctx.accounts.bond.admin;
    let bond_id_le = bond_id.to_le_bytes();
    let bump = [ctx.accounts.bond.bump];
    let signer: &[&[u8]] = &[b"bond", admin.as_ref(), &bond_id_le, &bump];
    transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.payment_token_program.key(),
            TransferChecked {
                from: ctx.accounts.vault.to_account_info(),
                mint: ctx.accounts.payment_mint.to_account_info(),
                to: ctx.accounts.investor_payment.to_account_info(),
                authority: ctx.accounts.bond.to_account_info(),
            },
            &[signer],
        ),
        amount,
        ctx.accounts.payment_mint.decimals,
    )?;

    ctx.accounts.coupon_pool.paid = paid;

    let receipt = &mut ctx.accounts.receipt;
    receipt.bond = ctx.accounts.bond.key();
    receipt.period_index = period_index;
    receipt.investor = ctx.accounts.investor.key();
    receipt.units = units;
    receipt.amount = amount;
    receipt.paid_at = Clock::get()?.unix_timestamp;
    receipt.bump = ctx.bumps.receipt;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64, period_index: u64)]
pub struct DistributeCoupon<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        seeds = [b"bond", bond.admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
    )]
    pub bond: Box<Account<'info, Bond>>,

    #[account(
        seeds = [b"settlement", bond.key().as_ref()],
        bump = settlement.bump,
    )]
    pub settlement: Box<Account<'info, Settlement>>,

    #[account(
        mut,
        seeds = [b"coupon", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump = coupon_pool.bump,
    )]
    pub coupon_pool: Box<Account<'info, CouponPool>>,

    /// CHECK: Investor pubkey. It is the receipt seed and the owner of both
    /// token accounts below. The investor does not sign.
    pub investor: UncheckedAccount<'info>,

    /// The investor's bond units. The handler requires the Token-2022
    /// associated token account, the one `mint_to_investor` thaws.
    #[account(
        constraint = investor_bond_token.mint == bond.mint @ SlbBondError::InvestorTokenNotAta,
        constraint = investor_bond_token.owner == investor.key() @ SlbBondError::InvestorTokenNotAta,
    )]
    pub investor_bond_token: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init,
        payer = payer,
        space = 8 + CouponReceipt::INIT_SPACE,
        seeds = [
            b"receipt",
            bond.key().as_ref(),
            &period_index.to_le_bytes(),
            investor.key().as_ref(),
        ],
        bump,
    )]
    pub receipt: Box<Account<'info, CouponReceipt>>,

    #[account(
        constraint = payment_mint.key() == settlement.payment_mint @ SlbBondError::PaymentMintMismatch,
    )]
    pub payment_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = payment_mint,
        associated_token::authority = investor,
        associated_token::token_program = payment_token_program,
    )]
    pub investor_payment: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        mut,
        constraint = vault.key() == settlement.vault @ SlbBondError::VaultMismatch,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,

    pub payment_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
