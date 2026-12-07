//! Redeem at or after maturity. The investor signs, because Token-2022
//! burns only with the owner's signature and the mint has no permanent
//! delegate.
//!
//! Every cranked period's coupon must be paid first. Otherwise the burn
//! would leave the investor with no units for `pay_coupon` to pay.
//!
//! Burns every unit in the investor's associated token account and pays
//! `face_value` for each from the vault's principal cash.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::{get_associated_token_address_with_program_id, AssociatedToken};
use anchor_spl::token_2022::{burn, Burn, Token2022};
use anchor_spl::token_interface::{
    transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked,
};

use crate::error::SlbBondError;
use crate::settlement::{matured, principal_available, total_for_units};
use crate::state::{Bond, Period, Settlement, OUTCOME_OPEN};

pub fn handler(ctx: Context<RedeemPrincipal>, bond_id: u64) -> Result<()> {
    if !matured(
        Clock::get()?.unix_timestamp,
        ctx.accounts.settlement.maturity_ts,
    ) {
        return err!(SlbBondError::NotMatured);
    }
    // `next_period_index` counts the periods opened. All but an open last one are cranked.
    let opened = ctx.accounts.bond.next_period_index;
    let cranked = if ctx.accounts.period.outcome == OUTCOME_OPEN {
        opened.saturating_sub(1)
    } else {
        opened
    };
    if ctx.accounts.settlement.coupons_paid < cranked {
        return err!(SlbBondError::CouponUnpaid);
    }
    let expected = get_associated_token_address_with_program_id(
        &ctx.accounts.investor.key(),
        &ctx.accounts.bond.mint,
        &ctx.accounts.bond_token_program.key(),
    );
    require_keys_eq!(
        ctx.accounts.investor_bond_token.key(),
        expected,
        SlbBondError::InvestorTokenNotAta
    );

    let units = ctx.accounts.investor_bond_token.amount;
    let amount = total_for_units(ctx.accounts.settlement.face_value, units)?;
    if amount == 0 {
        return err!(SlbBondError::NothingToPay);
    }
    let available = principal_available(
        ctx.accounts.settlement.principal_funded,
        ctx.accounts.settlement.principal_paid,
    )?;
    if amount > available {
        return err!(SlbBondError::PrincipalNotFunded);
    }

    burn(
        CpiContext::new(
            ctx.accounts.bond_token_program.key(),
            Burn {
                mint: ctx.accounts.bond_mint.to_account_info(),
                from: ctx.accounts.investor_bond_token.to_account_info(),
                authority: ctx.accounts.investor.to_account_info(),
            },
        ),
        units,
    )?;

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

    let settlement = &mut ctx.accounts.settlement;
    settlement.principal_paid = settlement
        .principal_paid
        .checked_add(amount)
        .ok_or_else(|| error!(SlbBondError::AmountOverflow))?;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct RedeemPrincipal<'info> {
    #[account(mut)]
    pub investor: Signer<'info>,

    #[account(
        seeds = [b"bond", bond.admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
    )]
    pub bond: Box<Account<'info, Bond>>,

    #[account(
        mut,
        seeds = [b"settlement", bond.key().as_ref()],
        bump = settlement.bump,
    )]
    pub settlement: Box<Account<'info, Settlement>>,

    /// The bond's latest period.
    #[account(
        seeds = [
            b"period",
            bond.key().as_ref(),
            &bond.next_period_index.saturating_sub(1).to_le_bytes(),
        ],
        bump = period.bump,
    )]
    pub period: Box<Account<'info, Period>>,

    /// The bond's Token-2022 mint. The burn lowers its supply.
    #[account(
        mut,
        constraint = bond_mint.key() == bond.mint @ SlbBondError::MintMismatch,
    )]
    pub bond_mint: Box<InterfaceAccount<'info, Mint>>,

    /// The investor's bond units. The handler requires the Token-2022
    /// associated token account.
    #[account(
        mut,
        constraint = investor_bond_token.mint == bond.mint @ SlbBondError::InvestorTokenNotAta,
        constraint = investor_bond_token.owner == investor.key() @ SlbBondError::InvestorTokenNotAta,
    )]
    pub investor_bond_token: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        constraint = payment_mint.key() == settlement.payment_mint @ SlbBondError::PaymentMintMismatch,
    )]
    pub payment_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        init_if_needed,
        payer = investor,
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

    pub bond_token_program: Program<'info, Token2022>,
    pub payment_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
