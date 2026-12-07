//! Fund the coupon of one cranked period. Admin only, once per period.
//!
//! The rate is `Period.rate_after_bps`, the rate the crank of this period
//! wrote. The admin pays `per_unit * mint supply` into the vault.

use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked,
};

use crate::error::SlbBondError;
use crate::settlement::{coupon_per_unit, total_for_units};
use crate::state::{Bond, CouponPool, Period, Settlement, OUTCOME_OPEN};

pub fn handler(ctx: Context<FundCoupon>, _bond_id: u64, period_index: u64) -> Result<()> {
    let rate_bps = ctx.accounts.period.rate_after_bps;
    let per_unit = coupon_per_unit(ctx.accounts.settlement.face_value, rate_bps)?;
    let units = ctx.accounts.bond_mint.supply;
    let amount = total_for_units(per_unit, units)?;
    if amount == 0 {
        return err!(SlbBondError::NothingToPay);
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
        amount,
        ctx.accounts.payment_mint.decimals,
    )?;

    let pool = &mut ctx.accounts.coupon_pool;
    pool.bond = ctx.accounts.bond.key();
    pool.period_index = period_index;
    pool.rate_bps = rate_bps;
    pool.per_unit = per_unit;
    pool.units = units;
    pool.funded = amount;
    pool.paid = 0;
    pool.funded_at = Clock::get()?.unix_timestamp;
    pool.bump = ctx.bumps.coupon_pool;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64, period_index: u64)]
pub struct FundCoupon<'info> {
    #[account(
        mut,
        constraint = admin.key() == bond.admin @ SlbBondError::Unauthorized,
    )]
    pub admin: Signer<'info>,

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
        seeds = [b"period", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump = period.bump,
        constraint = period.outcome != OUTCOME_OPEN @ SlbBondError::PeriodNotCranked,
    )]
    pub period: Box<Account<'info, Period>>,

    #[account(
        init,
        payer = admin,
        space = 8 + CouponPool::INIT_SPACE,
        seeds = [b"coupon", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump,
    )]
    pub coupon_pool: Box<Account<'info, CouponPool>>,

    /// The bond's Token-2022 mint. Its supply is the unit count.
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
    pub system_program: Program<'info, System>,
}
