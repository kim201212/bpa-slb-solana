//! Pay the coupon of one cranked period to every holder, in one
//! instruction. Admin only, once per period, periods in order.
//!
//! The rate is `Period.coupon_rate_bps`: the bond's rate before that
//! period's crank. It is an annual rate. One period pays it divided by
//! `Bond.coupons_per_year`, which is `1` on a bond with no schedule. A period that misses still pays its own coupon at the
//! old rate, and the next period pays the stepped one.
//!
//! The remaining accounts are pairs: a holder's bond token account, then
//! that holder's payment account. The bond token accounts must come in
//! strictly ascending address order, so none is listed twice, and their
//! balances must add up to the mint supply, so none is left out. Each
//! holder is paid `per_unit` for the units they hold at this instant,
//! straight from the admin's payment account.
//!
//! A period with nothing to pay (no units outstanding, or a per-unit
//! amount that rounds to zero) is still recorded, with amount 0, so the
//! in-order rule cannot stall on it.
//!
//! There is no window between funding and distribution, so units cannot
//! move or appear in between, and no coupon cash is left in the vault.

use anchor_lang::prelude::*;
use anchor_spl::token_2022::Token2022;
use anchor_spl::token_interface::{
    transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked,
};

use crate::error::SlbBondError;
use crate::settlement::{coupon_per_unit, total_for_units};
use crate::state::{Bond, CouponPayment, Period, Settlement, OUTCOME_OPEN};

pub fn handler<'info>(
    ctx: Context<'info, PayCoupon<'info>>,
    _bond_id: u64,
    period_index: u64,
) -> Result<()> {
    if period_index != ctx.accounts.settlement.coupons_paid {
        return err!(SlbBondError::CouponOutOfOrder);
    }
    let rate_bps = ctx.accounts.period.coupon_rate_bps;
    let per_unit = coupon_per_unit(
        ctx.accounts.settlement.face_value,
        rate_bps,
        ctx.accounts.bond.coupons_per_year,
    )?;

    if ctx.remaining_accounts.len() % 2 != 0 {
        return err!(SlbBondError::HolderAccountInvalid);
    }
    let mut previous: Option<Pubkey> = None;
    let mut units: u64 = 0;
    let mut amount: u64 = 0;
    let mut holders: u16 = 0;
    for pair in ctx.remaining_accounts.chunks_exact(2) {
        let bond_token_info = &pair[0];
        let payment_info = &pair[1];
        if previous.is_some_and(|key| bond_token_info.key() <= key) {
            return err!(SlbBondError::HoldersUnordered);
        }
        previous = Some(bond_token_info.key());

        require_keys_eq!(
            *bond_token_info.owner,
            Token2022::id(),
            SlbBondError::HolderAccountInvalid
        );
        let bond_token = InterfaceAccount::<TokenAccount>::try_from(bond_token_info)?;
        require_keys_eq!(
            bond_token.mint,
            ctx.accounts.bond.mint,
            SlbBondError::HolderAccountInvalid
        );
        require_keys_eq!(
            *payment_info.owner,
            ctx.accounts.payment_token_program.key(),
            SlbBondError::HolderAccountInvalid
        );
        let payment = InterfaceAccount::<TokenAccount>::try_from(payment_info)?;
        require_keys_eq!(
            payment.mint,
            ctx.accounts.settlement.payment_mint,
            SlbBondError::HolderAccountInvalid
        );
        require_keys_eq!(
            payment.owner,
            bond_token.owner,
            SlbBondError::HolderAccountInvalid
        );

        let due = total_for_units(per_unit, bond_token.amount)?;
        if due > 0 {
            transfer_checked(
                CpiContext::new(
                    ctx.accounts.payment_token_program.key(),
                    TransferChecked {
                        from: ctx.accounts.admin_payment.to_account_info(),
                        mint: ctx.accounts.payment_mint.to_account_info(),
                        to: payment_info.clone(),
                        authority: ctx.accounts.admin.to_account_info(),
                    },
                ),
                due,
                ctx.accounts.payment_mint.decimals,
            )?;
        }
        units = units
            .checked_add(bond_token.amount)
            .ok_or_else(|| error!(SlbBondError::AmountOverflow))?;
        amount = amount
            .checked_add(due)
            .ok_or_else(|| error!(SlbBondError::AmountOverflow))?;
        holders = holders
            .checked_add(1)
            .ok_or_else(|| error!(SlbBondError::AmountOverflow))?;
    }
    if units != ctx.accounts.bond_mint.supply {
        return err!(SlbBondError::HoldersIncomplete);
    }

    let coupon = &mut ctx.accounts.coupon;
    coupon.bond = ctx.accounts.bond.key();
    coupon.period_index = period_index;
    coupon.rate_bps = rate_bps;
    coupon.per_unit = per_unit;
    coupon.units = units;
    coupon.amount = amount;
    coupon.holders = holders;
    coupon.paid_at = Clock::get()?.unix_timestamp;
    coupon.bump = ctx.bumps.coupon;

    let settlement = &mut ctx.accounts.settlement;
    settlement.coupons_paid = settlement
        .coupons_paid
        .checked_add(1)
        .ok_or_else(|| error!(SlbBondError::AmountOverflow))?;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64, period_index: u64)]
pub struct PayCoupon<'info> {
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
        mut,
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
        space = 8 + CouponPayment::INIT_SPACE,
        seeds = [b"coupon", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump,
    )]
    pub coupon: Box<Account<'info, CouponPayment>>,

    /// The bond's Token-2022 mint. Its supply is the unit count the
    /// holders' balances must add up to.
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

    pub payment_token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}
