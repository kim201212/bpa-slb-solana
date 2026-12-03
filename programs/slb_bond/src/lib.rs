//! Shipping sustainability-linked bond.
//!
//! `initialize_bond` creates the bond PDA, a Token-2022 mint frozen by
//! default, period 0, and the first verifier record. The bond PDA is the
//! mint authority, the freeze authority, and the interest-rate authority.
//! Admin instructions maintain the verifier registry and the KYC allowlist.
//! `mint_to_investor` thaws and mints only for an active KYC record.
//! `submit_kpi_report` stores a class-society report after an ed25519
//! precompile instruction. `crank_period` closes a period after its deadline
//! and, on the first miss, steps the interest rate once. `open_next_period`
//! opens the following window.

use anchor_lang::prelude::*;

// Localnet tests and CI leave `devnet` off, so this id stays
// `6ZKhigkzAnaLgBsZmqmheDRurTXL3MHw3wgG2ZvKjkw5`. The devnet workflow builds
// with `--features devnet` and `SLB_BOND_DEVNET_PROGRAM_ID` set to the pubkey
// of the `DEVNET_PROGRAM_KEYPAIR` secret. That pubkey is not stored in git.
#[cfg(not(feature = "devnet"))]
declare_id!("6ZKhigkzAnaLgBsZmqmheDRurTXL3MHw3wgG2ZvKjkw5");

#[cfg(feature = "devnet")]
mod devnet_id {
    use anchor_lang::solana_program::pubkey::Pubkey;

    const ID_STR: &str = env!("SLB_BOND_DEVNET_PROGRAM_ID");

    pub static ID: Pubkey = Pubkey::from_str_const(ID_STR);
    pub const ID_CONST: Pubkey = Pubkey::from_str_const(ID_STR);

    pub fn check_id(id: &Pubkey) -> bool {
        id == &ID
    }

    pub fn id() -> Pubkey {
        ID
    }

    pub const fn id_const() -> Pubkey {
        ID_CONST
    }
}

#[cfg(feature = "devnet")]
pub use devnet_id::*;

pub mod ed25519;
pub mod error;
pub mod instructions;
pub mod message;
pub mod period;
pub mod state;

use instructions::add_kyc::AddKyc;
use instructions::add_verifier::AddVerifier;
use instructions::crank_period::CrankPeriod;
use instructions::deactivate_kyc::DeactivateKyc;
use instructions::deactivate_verifier::DeactivateVerifier;
use instructions::initialize_bond::InitializeBond;
use instructions::mint_to_investor::MintToInvestor;
use instructions::open_next_period::OpenNextPeriod;
use instructions::submit_kpi_report::SubmitKpiReport;

// `#[program]` re-exports these from the crate root. `#[derive(Accounts)]`
// emits them next to the struct, which lives in the instruction module.
#[doc(hidden)]
pub use instructions::add_kyc::__client_accounts_add_kyc;
#[doc(hidden)]
pub use instructions::add_kyc::__cpi_client_accounts_add_kyc;
#[doc(hidden)]
pub use instructions::add_verifier::__client_accounts_add_verifier;
#[doc(hidden)]
pub use instructions::add_verifier::__cpi_client_accounts_add_verifier;
#[doc(hidden)]
pub use instructions::crank_period::__client_accounts_crank_period;
#[doc(hidden)]
pub use instructions::crank_period::__cpi_client_accounts_crank_period;
#[doc(hidden)]
pub use instructions::deactivate_kyc::__client_accounts_deactivate_kyc;
#[doc(hidden)]
pub use instructions::deactivate_kyc::__cpi_client_accounts_deactivate_kyc;
#[doc(hidden)]
pub use instructions::deactivate_verifier::__client_accounts_deactivate_verifier;
#[doc(hidden)]
pub use instructions::deactivate_verifier::__cpi_client_accounts_deactivate_verifier;
#[doc(hidden)]
pub use instructions::initialize_bond::__client_accounts_initialize_bond;
#[doc(hidden)]
pub use instructions::initialize_bond::__cpi_client_accounts_initialize_bond;
#[doc(hidden)]
pub use instructions::mint_to_investor::__client_accounts_mint_to_investor;
#[doc(hidden)]
pub use instructions::mint_to_investor::__cpi_client_accounts_mint_to_investor;
#[doc(hidden)]
pub use instructions::open_next_period::__client_accounts_open_next_period;
#[doc(hidden)]
pub use instructions::open_next_period::__cpi_client_accounts_open_next_period;
#[doc(hidden)]
pub use instructions::submit_kpi_report::__client_accounts_submit_kpi_report;
#[doc(hidden)]
pub use instructions::submit_kpi_report::__cpi_client_accounts_submit_kpi_report;

#[program]
pub mod slb_bond {
    use super::*;

    /// Create the bond, its mint, period 0, and the first verifier record.
    ///
    /// Seeds: bond `["bond", admin, bond_id_le]`, mint `["mint", bond]`,
    /// period `["period", bond, index_le]`, verifier `["verifier", bond, verifier]`.
    /// The mint is Token-2022, decimals 0, with `DefaultAccountState = Frozen`
    /// and `InterestBearingConfig` initialized before `InitializeMint`.
    /// `capacity_unit` stays an argument from issue 2.1. Decimals are not an
    /// argument; the program fixes them at 0.
    // Flat arguments, matching the architecture's `initialize_bond` list
    // (plus `capacity_unit` from issue 2.1). A params struct would change
    // the IDL shape the tests and the later CLI call.
    #[allow(clippy::too_many_arguments)]
    pub fn initialize_bond(
        ctx: Context<InitializeBond>,
        bond_id: u64,
        vessel_imo: u64,
        capacity_unit: u8,
        verifier: Pubkey,
        base_rate_bps: u16,
        step_up_bps: u16,
        period_start: i64,
        period_end: i64,
        report_deadline: i64,
        target_scaled: u64,
    ) -> Result<()> {
        instructions::initialize_bond::handler(
            ctx,
            bond_id,
            vessel_imo,
            capacity_unit,
            verifier,
            base_rate_bps,
            step_up_bps,
            period_start,
            period_end,
            report_deadline,
            target_scaled,
        )
    }

    /// Register another verifier. Admin only.
    pub fn add_verifier(ctx: Context<AddVerifier>, bond_id: u64) -> Result<()> {
        instructions::add_verifier::handler(ctx, bond_id)
    }

    /// Mark a verifier inactive. Admin only.
    pub fn deactivate_verifier(ctx: Context<DeactivateVerifier>, bond_id: u64) -> Result<()> {
        instructions::deactivate_verifier::handler(ctx, bond_id)
    }

    /// Allowlist an investor. Admin only. Seeds `["kyc", bond, investor]`.
    pub fn add_kyc(ctx: Context<AddKyc>, bond_id: u64) -> Result<()> {
        instructions::add_kyc::handler(ctx, bond_id)
    }

    /// Mark a KYC record inactive. Admin only.
    pub fn deactivate_kyc(ctx: Context<DeactivateKyc>, bond_id: u64) -> Result<()> {
        instructions::deactivate_kyc::handler(ctx, bond_id)
    }

    /// Thaw and mint to an investor who has an active KYC record. Admin only.
    pub fn mint_to_investor(ctx: Context<MintToInvestor>, bond_id: u64, amount: u64) -> Result<()> {
        instructions::mint_to_investor::handler(ctx, bond_id, amount)
    }

    /// Write the on-time slot, or the late slot after the deadline.
    ///
    /// The previous instruction must be the ed25519 precompile over the
    /// 97-byte message for these arguments. The verifier does not sign this
    /// instruction; the precompile carries the signature.
    pub fn submit_kpi_report(
        ctx: Context<SubmitKpiReport>,
        vessel_imo: u64,
        period_index: u64,
        attained_scaled: u64,
        rating: u8,
        data_commitment: [u8; 32],
    ) -> Result<()> {
        instructions::submit_kpi_report::handler(
            ctx,
            vessel_imo,
            period_index,
            attained_scaled,
            rating,
            data_commitment,
        )
    }

    /// Close the period after `report_deadline`. Permissionless: the payer signs
    /// and does not have to be the admin.
    ///
    /// On a miss, the first time, CPI `interest_bearing_mint_update_rate` to
    /// `base_rate_bps + step_up_bps`. The bond PDA signs with seeds
    /// `["bond", admin, bond_id_le, bump]`. Met, and every later period, leave
    /// the mint rate unchanged.
    pub fn crank_period(ctx: Context<CrankPeriod>, bond_id: u64, period_index: u64) -> Result<()> {
        instructions::crank_period::handler(ctx, bond_id, period_index)
    }

    /// Create the next period. The previous period must already be cranked.
    /// Does not change `current_rate_bps` or the mint rate.
    pub fn open_next_period(
        ctx: Context<OpenNextPeriod>,
        bond_id: u64,
        period_index: u64,
        period_start: i64,
        period_end: i64,
        report_deadline: i64,
        target_scaled: u64,
    ) -> Result<()> {
        instructions::open_next_period::handler(
            ctx,
            bond_id,
            period_index,
            period_start,
            period_end,
            report_deadline,
            target_scaled,
        )
    }
}
