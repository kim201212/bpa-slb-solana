//! Bond, period, KPI report, verifier, KYC, and settlement accounts.

use anchor_lang::prelude::*;

/// Deadweight tonnage. `initialize_bond` rejects every other unit.
pub const CAPACITY_UNIT_DWT: u8 = 0;

/// Period index created by `initialize_bond`.
pub const INITIAL_PERIOD_INDEX: u64 = 0;

/// Little-endian bytes of [`INITIAL_PERIOD_INDEX`], used as the period PDA seed.
pub const INITIAL_PERIOD_INDEX_LE: [u8; 8] = INITIAL_PERIOD_INDEX.to_le_bytes();

/// `Period.outcome` while the period is open. Crank writes the other values.
pub const OUTCOME_OPEN: u8 = 0;
/// On-time attained KPI was at or below the period target.
pub const OUTCOME_MET: u8 = 1;
/// The deadline passed with no on-time report.
pub const OUTCOME_MISSED_ABSENT: u8 = 2;
/// On-time attained KPI was above the period target.
pub const OUTCOME_MISSED_ABOVE_TARGET: u8 = 3;
/// Closed with no KPI test: a scheduled bond's period that is not its observation period.
pub const OUTCOME_NOT_OBSERVED: u8 = 4;

/// One sustainability-linked bond.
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
    /// Starts at `base_rate_bps`. `crank_period` moves it to `base + step` once.
    pub current_rate_bps: u16,
    pub stepped_up: bool,
    /// `1` after init creates period `0`. `open_next_period` advances it.
    pub next_period_index: u64,
    pub bump: u8,
    /// `set_schedule` ran. While false the three fields below are not read:
    /// every period tests the KPI and pays the full stated rate.
    pub schedule_set: bool,
    /// Coupon periods to maturity. `open_next_period` stops at this count.
    pub total_periods: u64,
    /// One period's coupon is the annual rate divided by this. `1` until a schedule is set.
    pub coupons_per_year: u8,
    /// The one period whose on-time report decides the step-up.
    pub observation_period: u64,
}

impl Bond {
    /// Whether `period_index` tests the KPI.
    pub fn observes(&self, period_index: u64) -> bool {
        !self.schedule_set || period_index == self.observation_period
    }
}

/// One reporting window for a bond.
///
/// Init requires `period_start < period_end <= report_deadline`.
#[account]
#[derive(InitSpace)]
pub struct Period {
    pub bond: Pubkey,
    pub index: u64,
    pub period_start: i64,
    pub period_end: i64,
    pub report_deadline: i64,
    /// KPI target, times `1_000_000`. Lower is better.
    pub target_scaled: u64,
    /// `OUTCOME_OPEN` until crank.
    pub outcome: u8,
    /// Copied from the bond at crank time. `0` while open.
    pub rate_after_bps: u16,
    /// `0` while open.
    pub cranked_at: i64,
    /// Copy of the on-time report at crank. `0` while open or if absent.
    pub on_time_attained_scaled: u64,
    /// Copy of the on-time commitment at crank. Zeros while open or if absent.
    pub on_time_commitment: [u8; 32],
    pub bump: u8,
    /// The rate this period's coupon is paid at: the bond's rate before this
    /// period's crank. A miss steps the coupon from the next period on, so
    /// this differs from `rate_after_bps` in the one period that steps.
    /// `0` while open.
    pub coupon_rate_bps: u16,
}

/// One report account per period. The on-time slot is what the crank reads.
/// A late submission writes `late_*` and leaves `on_time_*` unchanged.
#[account]
#[derive(InitSpace)]
pub struct KpiReport {
    pub bond: Pubkey,
    pub period_index: u64,
    pub vessel_imo: u64,
    pub on_time_present: bool,
    pub on_time_verifier: Pubkey,
    pub on_time_attained_scaled: u64,
    /// `1` A through `5` E. Stored because the verifier signed it.
    pub on_time_rating: u8,
    pub on_time_commitment: [u8; 32],
    pub on_time_signature: [u8; 64],
    pub on_time_submitted_at: i64,
    pub on_time_revision: u32,
    pub late_present: bool,
    pub late_verifier: Pubkey,
    pub late_attained_scaled: u64,
    pub late_rating: u8,
    pub late_commitment: [u8; 32],
    pub late_signature: [u8; 64],
    pub late_submitted_at: i64,
    pub late_revision: u32,
    pub bump: u8,
    /// Signature of the private-channel transaction whose memo discloses the
    /// document behind `on_time_commitment`. The verifier signed it.
    pub on_time_channel_signature: [u8; 64],
    pub late_channel_signature: [u8; 64],
}

/// An external verifier key allowed to sign KPI reports for this bond.
#[account]
#[derive(InitSpace)]
pub struct VerifierRecord {
    pub bond: Pubkey,
    pub verifier: Pubkey,
    pub active: bool,
    pub bump: u8,
}

/// An investor wallet the admin has allowlisted.
#[account]
#[derive(InitSpace)]
pub struct KycRecord {
    pub bond: Pubkey,
    pub investor: Pubkey,
    pub active: bool,
    pub bump: u8,
}

/// Cash terms of one bond: the payment token, the face value of a unit, and
/// the maturity. `init_settlement` creates it once.
///
/// The vault holds principal cash only. Coupons go from the admin straight
/// to the holders in `pay_coupon`.
#[account]
#[derive(InitSpace)]
pub struct Settlement {
    pub bond: Pubkey,
    pub payment_mint: Pubkey,
    /// The bond PDA's associated token account for `payment_mint`.
    pub vault: Pubkey,
    /// Payment-token base units repaid per bond unit at maturity.
    pub face_value: u64,
    /// Unix seconds. `redeem_principal` runs at or after this second.
    pub maturity_ts: i64,
    pub principal_funded: u64,
    pub principal_paid: u64,
    /// Periods whose coupon is paid. `pay_coupon` takes period
    /// `coupons_paid` next, so coupons are paid in order.
    pub coupons_paid: u64,
    pub bump: u8,
}

/// The coupon of one cranked period, as paid. `pay_coupon` creates it once,
/// and its address is why a second payment for the same period fails.
#[account]
#[derive(InitSpace)]
pub struct CouponPayment {
    pub bond: Pubkey,
    pub period_index: u64,
    /// `Period.coupon_rate_bps` of that period: the annual rate it pays.
    pub rate_bps: u16,
    /// `face_value * rate_bps / (10_000 * coupons_per_year)`, rounded down.
    pub per_unit: u64,
    /// Bond mint supply when paid. `amount` is `per_unit * units`.
    pub units: u64,
    pub amount: u64,
    /// Holder accounts listed in the payment.
    pub holders: u16,
    pub paid_at: i64,
    pub bump: u8,
}
