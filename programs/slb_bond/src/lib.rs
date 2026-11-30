//! Shipping sustainability-linked bond.
//!
//! `initialize_bond` creates the bond PDA, a Token-2022 mint frozen by
//! default, period 0, and the first verifier record. The bond PDA is the
//! mint authority, the freeze authority, and the interest-rate authority.
//! Admin instructions maintain the verifier registry and the KYC allowlist.
//! `mint_to_investor` thaws and mints only for an active KYC record.

use anchor_lang::prelude::*;

declare_id!("6ZKhigkzAnaLgBsZmqmheDRurTXL3MHw3wgG2ZvKjkw5");

pub mod error;
pub mod instructions;
pub mod period;
pub mod state;

use instructions::add_kyc::AddKyc;
use instructions::add_verifier::AddVerifier;
use instructions::deactivate_kyc::DeactivateKyc;
use instructions::deactivate_verifier::DeactivateVerifier;
use instructions::initialize_bond::InitializeBond;
use instructions::mint_to_investor::MintToInvestor;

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
}
