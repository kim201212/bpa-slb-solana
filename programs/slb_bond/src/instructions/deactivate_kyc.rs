//! Remove an investor from the allowlist and freeze their token account.
//!
//! The KYC account stays, with `active` false. `mint_to_investor` then
//! rejects it. A thawed Token-2022 associated token account is frozen with
//! the bond PDA as freeze authority. A missing account, or one that is
//! already frozen, is left as it is: there is nothing to transfer.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address_with_program_id;
use anchor_spl::token_2022::spl_token_2022::{
    extension::StateWithExtensions,
    state::{Account as SplTokenAccount, AccountState},
};
use anchor_spl::token_2022::{freeze_account, FreezeAccount, Token2022};

use crate::error::SlbBondError;
use crate::state::{Bond, KycRecord};

pub fn handler(ctx: Context<DeactivateKyc>, bond_id: u64) -> Result<()> {
    ctx.accounts.kyc.active = false;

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
        return Ok(());
    }

    if *investor_token.owner != ctx.accounts.token_program.key() {
        return err!(SlbBondError::InvestorTokenNotAta);
    }

    let thawed = {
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
        unpacked.base.state == AccountState::Initialized
    };

    if thawed {
        // The freeze authority is the bond PDA. Seeds stay on `original_admin`
        // after `accept_admin` moves `current_admin`.
        let original_admin = ctx.accounts.bond.original_admin;
        let bond_id_le = bond_id.to_le_bytes();
        let bump = [ctx.accounts.bond.bump];
        let signer: &[&[u8]] = &[b"bond", original_admin.as_ref(), &bond_id_le, &bump];
        freeze_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            FreezeAccount {
                account: investor_token,
                mint: ctx.accounts.mint.to_account_info(),
                authority: ctx.accounts.bond.to_account_info(),
            },
            &[signer],
        ))?;
    }

    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct DeactivateKyc<'info> {
    #[account(
        constraint = admin.key() == bond.current_admin @ SlbBondError::Unauthorized,
    )]
    pub admin: Signer<'info>,

    #[account(
        seeds = [b"bond", bond.original_admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
    )]
    pub bond: Account<'info, Bond>,

    /// CHECK: Mint PDA for this bond. FreezeAccount reads the freeze authority from it.
    #[account(
        seeds = [b"mint", bond.key().as_ref()],
        bump,
    )]
    pub mint: UncheckedAccount<'info>,

    /// CHECK: Investor pubkey, a PDA seed and the token-account owner. The investor does not sign.
    pub investor: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [b"kyc", bond.key().as_ref(), investor.key().as_ref()],
        bump = kyc.bump,
    )]
    pub kyc: Account<'info, KycRecord>,

    /// CHECK: The investor's Token-2022 ATA. Empty or already frozen accounts stay as they are; a thawed account is frozen here.
    #[account(mut)]
    pub investor_token: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token2022>,
}
