//! Create the bond PDA and its Token-2022 mint in one instruction.
//!
//! Extension init runs before `InitializeMint`. The mint length is
//! `ExtensionType::try_calculate_account_len::<PodMint>` for
//! `DefaultAccountState` and `InterestBearingConfig`. For this non-empty list
//! that equals `try_calculate_account_len::<Mint>`: TLV length plus
//! `Account::LEN` (165) plus the account-type byte, plus 2 only when that sum
//! is `Multisig::LEN` (355).

use anchor_lang::prelude::*;
use anchor_lang::system_program::{self, CreateAccount};
use anchor_spl::token_2022::spl_token_2022::{
    extension::ExtensionType, pod::PodMint, state::AccountState,
};
use anchor_spl::token_2022::{initialize_mint2, InitializeMint2, Token2022};
use anchor_spl::token_2022_extensions::{
    default_account_state_initialize, interest_bearing_mint_initialize,
    DefaultAccountStateInitialize, InterestBearingMintInitialize,
};

use crate::error::SlbBondError;
use crate::state::{Bond, CAPACITY_UNIT_DWT};

/// Token-2022 decimals. Fixed inside the program; not an instruction argument.
const MINT_DECIMALS: u8 = 0;

/// The two mint extensions, in the order they are initialized.
const MINT_EXTENSIONS: [ExtensionType; 2] = [
    ExtensionType::DefaultAccountState,
    ExtensionType::InterestBearingConfig,
];

pub fn handler(
    ctx: Context<InitializeBond>,
    _bond_id: u64,
    vessel_imo: u64,
    capacity_unit: u8,
    base_rate_bps: u16,
    step_up_bps: u16,
) -> Result<()> {
    if capacity_unit != CAPACITY_UNIT_DWT {
        return err!(SlbBondError::CapacityUnitNotDwt);
    }
    let initial_rate = initial_rate(base_rate_bps, step_up_bps)?;

    let bond = &mut ctx.accounts.bond;
    bond.admin = ctx.accounts.admin.key();
    bond.mint = ctx.accounts.mint.key();
    bond.vessel_imo = vessel_imo;
    bond.capacity_unit = capacity_unit;
    bond.base_rate_bps = base_rate_bps;
    bond.step_up_bps = step_up_bps;
    bond.current_rate_bps = base_rate_bps;
    bond.stepped_up = false;
    bond.next_period_index = 0;
    bond.bump = ctx.bumps.bond;

    // `create_account` signs for the mint PDA. Bind the seeds so the bump
    // array and the bond pubkey outlive the CPI.
    let bond_key = ctx.accounts.bond.key();
    let mint_bump = [ctx.bumps.mint];
    let mint_signer: &[&[u8]] = &[b"mint", bond_key.as_ref(), &mint_bump];

    let space = mint_space()?;
    let lamports = Rent::get()?.minimum_balance(space);
    let token_program_id = ctx.accounts.token_program.key();
    system_program::create_account(
        CpiContext::new_with_signer(
            ctx.accounts.system_program.key(),
            CreateAccount {
                from: ctx.accounts.admin.to_account_info(),
                to: ctx.accounts.mint.to_account_info(),
            },
            &[mint_signer],
        ),
        lamports,
        space as u64,
        &token_program_id,
    )?;

    let token_program = ctx.accounts.token_program.to_account_info();
    let mint = ctx.accounts.mint.to_account_info();

    // Extensions first. `InitializeMint` rejects an account whose length is
    // anything other than the helper, and it requires a freeze authority when
    // the default state is frozen.
    default_account_state_initialize(
        CpiContext::new(
            token_program_id,
            DefaultAccountStateInitialize {
                token_program_id: token_program.clone(),
                mint: mint.clone(),
            },
        ),
        &AccountState::Frozen,
    )?;
    interest_bearing_mint_initialize(
        CpiContext::new(
            token_program_id,
            InterestBearingMintInitialize {
                token_program_id: token_program.clone(),
                mint: mint.clone(),
            },
        ),
        Some(bond_key),
        initial_rate,
    )?;
    initialize_mint2(
        CpiContext::new(token_program_id, InitializeMint2 { mint }),
        MINT_DECIMALS,
        &bond_key,
        Some(&bond_key),
    )?;

    Ok(())
}

/// `base_rate_bps + step_up_bps` must fit in Token-2022's `i16` rate.
/// Returns the initial rate, which fits whenever the stepped sum does.
fn initial_rate(base_rate_bps: u16, step_up_bps: u16) -> Result<i16> {
    let stepped = u32::from(base_rate_bps) + u32::from(step_up_bps);
    i16::try_from(stepped).map_err(|_| error!(SlbBondError::RateDoesNotFitI16))?;
    i16::try_from(base_rate_bps).map_err(|_| error!(SlbBondError::RateDoesNotFitI16))
}

/// Exact mint account length. Callers pass this to `create_account`; nothing
/// in the program adds extension struct sizes on its own.
fn mint_space() -> Result<usize> {
    ExtensionType::try_calculate_account_len::<PodMint>(&MINT_EXTENSIONS).map_err(Into::into)
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct InitializeBond<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(
        init,
        payer = admin,
        space = 8 + Bond::INIT_SPACE,
        seeds = [b"bond", admin.key().as_ref(), &bond_id.to_le_bytes()],
        bump,
    )]
    pub bond: Account<'info, Bond>,

    /// CHECK: Created in this instruction as the Token-2022 mint PDA. The
    /// seeds bind the address to this bond. The handler allocates it with
    /// `ExtensionType::try_calculate_account_len::<PodMint>`, funds it
    /// rent-exempt for that length, then initializes `DefaultAccountState`
    /// and `InterestBearingConfig` before `InitializeMint`.
    #[account(
        mut,
        seeds = [b"mint", bond.key().as_ref()],
        bump,
    )]
    pub mint: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::solana_program::program_pack::Pack;
    use anchor_spl::token_2022::spl_token_2022::{
        extension::{
            default_account_state::DefaultAccountState,
            interest_bearing_mint::InterestBearingConfig, ExtensionType,
        },
        pod::PodMint,
        state::{Account, Mint, Multisig},
    };

    #[test]
    fn mint_space_follows_the_helper_not_a_hand_sum_of_extension_structs() {
        let extensions = [
            ExtensionType::DefaultAccountState,
            ExtensionType::InterestBearingConfig,
        ];
        let pod = ExtensionType::try_calculate_account_len::<PodMint>(&extensions).unwrap();
        let mint = ExtensionType::try_calculate_account_len::<Mint>(&extensions).unwrap();
        assert_eq!(pod, mint);
        assert_eq!(pod, super::mint_space().unwrap());

        // TLV header is a u16 type plus a u16 length. The helper then adds
        // Account::LEN and the account-type byte, and adds 2 only when that
        // sum equals Multisig::LEN.
        let tlv_len = (2 + 2 + std::mem::size_of::<DefaultAccountState>())
            + (2 + 2 + std::mem::size_of::<InterestBearingConfig>());
        let sum = tlv_len + Account::LEN + 1;
        let expected = if sum == Multisig::LEN {
            sum + std::mem::size_of::<ExtensionType>()
        } else {
            sum
        };
        assert_eq!(pod, expected);
        assert_ne!(
            pod,
            std::mem::size_of::<DefaultAccountState>()
                + std::mem::size_of::<InterestBearingConfig>()
        );
    }
}
