//! Thaw an allowlisted investor's token account and mint units.
//!
//! The bond PDA is the mint authority and the freeze authority. A missing or
//! inactive `KycRecord` fails this instruction, so that wallet receives nothing.
//! The investor's associated token account is created here when it does not
//! exist yet. New accounts start frozen because the mint's default state is
//! frozen; this instruction thaws only after the KYC check.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::{
    self, get_associated_token_address_with_program_id, AssociatedToken,
};
use anchor_spl::token_2022::spl_token_2022::{
    extension::StateWithExtensions,
    state::{Account as SplTokenAccount, AccountState},
};
use anchor_spl::token_2022::{mint_to, thaw_account, MintTo, ThawAccount, Token2022};

use crate::error::SlbBondError;
use crate::state::{Bond, KycRecord};

pub fn handler(ctx: Context<MintToInvestor>, bond_id: u64, amount: u64) -> Result<()> {
    let investor_token = ctx.accounts.investor_token.to_account_info();
    let expected = get_associated_token_address_with_program_id(
        &ctx.accounts.investor.key(),
        &ctx.accounts.mint.key(),
        &ctx.accounts.token_program.key(),
    );
    require_keys_eq!(
        investor_token.key(),
        expected,
        SlbBondError::InvestorTokenNotAta
    );

    if investor_token.data_is_empty() {
        associated_token::create(CpiContext::new(
            ctx.accounts.associated_token_program.key(),
            associated_token::Create {
                payer: ctx.accounts.admin.to_account_info(),
                associated_token: investor_token.clone(),
                authority: ctx.accounts.investor.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
                token_program: ctx.accounts.token_program.to_account_info(),
            },
        ))?;
    }

    if *investor_token.owner != ctx.accounts.token_program.key() {
        return err!(SlbBondError::InvestorTokenNotAta);
    }

    let frozen = {
        let data = investor_token.try_borrow_data()?;
        let unpacked = StateWithExtensions::<SplTokenAccount>::unpack(&data)?;
        require_keys_eq!(
            unpacked.base.mint,
            ctx.accounts.mint.key(),
            SlbBondError::InvestorTokenNotAta
        );
        require_keys_eq!(
            unpacked.base.owner,
            ctx.accounts.investor.key(),
            SlbBondError::InvestorTokenNotAta
        );
        unpacked.base.state == AccountState::Frozen
    };

    let original_admin = ctx.accounts.bond.original_admin;
    let bond_id_le = bond_id.to_le_bytes();
    let bump = [ctx.accounts.bond.bump];
    // The freeze and mint authorities are the bond PDA. The seeds stay on
    // `original_admin` after `accept_admin` moves `current_admin`.
    let signer: &[&[u8]] = &[b"bond", original_admin.as_ref(), &bond_id_le, &bump];

    if frozen {
        thaw_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            ThawAccount {
                account: investor_token.clone(),
                mint: ctx.accounts.mint.to_account_info(),
                authority: ctx.accounts.bond.to_account_info(),
            },
            &[signer],
        ))?;
    }

    mint_to(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            MintTo {
                mint: ctx.accounts.mint.to_account_info(),
                to: investor_token,
                authority: ctx.accounts.bond.to_account_info(),
            },
            &[signer],
        ),
        amount,
    )?;

    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct MintToInvestor<'info> {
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

    /// CHECK: Mint PDA created by `initialize_bond`. The seeds pin it to this
    /// bond. This instruction passes the account into Token-2022 thaw and mint.
    #[account(
        mut,
        seeds = [b"mint", bond.key().as_ref()],
        bump,
    )]
    pub mint: UncheckedAccount<'info>,

    /// CHECK: Investor pubkey. It is the KYC seed and the token-account
    /// authority. `mint_to_investor` does not require the investor to sign.
    pub investor: UncheckedAccount<'info>,

    #[account(
        seeds = [b"kyc", bond.key().as_ref(), investor.key().as_ref()],
        bump = kyc.bump,
        constraint = kyc.active @ SlbBondError::KycNotActive,
    )]
    pub kyc: Account<'info, KycRecord>,

    /// CHECK: The investor's Token-2022 associated token account. The handler
    /// checks the derived address, creates the account when it is empty, and
    /// refuses any other address. The mint's default state freezes a new account.
    #[account(mut)]
    pub investor_token: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
