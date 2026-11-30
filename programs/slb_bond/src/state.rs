//! Bond account. Period, verifier, and KYC accounts arrive in issue 2.2.

use anchor_lang::prelude::*;

/// Deadweight tonnage. `initialize_bond` rejects every other unit.
pub const CAPACITY_UNIT_DWT: u8 = 0;

/// One shipping sustainability-linked bond.
///
/// The bond PDA is the mint authority, the freeze authority, and the
/// interest-bearing rate authority.
#[account]
#[derive(InitSpace)]
pub struct Bond {
    pub admin: Pubkey,
    pub mint: Pubkey,
    pub vessel_imo: u64,
    /// `CAPACITY_UNIT_DWT` (`0`). GT is reserved for a later bond.
    pub capacity_unit: u8,
    pub base_rate_bps: u16,
    pub step_up_bps: u16,
    /// Starts at `base_rate_bps`. Issue 4 is what moves it.
    pub current_rate_bps: u16,
    pub stepped_up: bool,
    /// Stays `0` until issue 2.2 creates period 0 and advances it to `1`.
    pub next_period_index: u64,
    pub bump: u8,
}
