//! Shipping sustainability-linked bond.
//!
//! Issue 2.1: `initialize_bond` creates the bond PDA and a Token-2022 mint
//! that is frozen by default. The bond PDA is every mint authority. Period 0,
//! the verifier registry, and the KYC allowlist are issue 2.2.

use anchor_lang::prelude::*;

declare_id!("6ZKhigkzAnaLgBsZmqmheDRurTXL3MHw3wgG2ZvKjkw5");

pub mod error;
pub mod instructions;
pub mod state;

use instructions::initialize_bond::InitializeBond;

// `#[program]` re-exports these from the crate root. `#[derive(Accounts)]`
// emits them next to the struct, which lives in the instruction module.
#[doc(hidden)]
pub use instructions::initialize_bond::__client_accounts_initialize_bond;
#[doc(hidden)]
pub use instructions::initialize_bond::__cpi_client_accounts_initialize_bond;

#[program]
pub mod slb_bond {
    use super::*;

    /// Create the bond PDA and its mint PDA.
    ///
    /// Seeds: bond `["bond", admin, bond_id_le]`, mint `["mint", bond]`.
    /// The mint is Token-2022, decimals 0, with `DefaultAccountState = Frozen`
    /// and `InterestBearingConfig` initialized before `InitializeMint`.
    pub fn initialize_bond(
        ctx: Context<InitializeBond>,
        bond_id: u64,
        vessel_imo: u64,
        capacity_unit: u8,
        base_rate_bps: u16,
        step_up_bps: u16,
    ) -> Result<()> {
        instructions::initialize_bond::handler(
            ctx,
            bond_id,
            vessel_imo,
            capacity_unit,
            base_rate_bps,
            step_up_bps,
        )
    }
}
