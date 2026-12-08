//! Coupon and principal amounts. Integer math only.
//!
//! The stated rate is annual. One period pays an equal share of it:
//! `per_unit = face_value * rate_bps / (10_000 * coupons_per_year)`, rounded
//! down. There is no day-count fraction.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;

const BPS_DENOMINATOR: u128 = 10_000;

/// Coupon per bond unit for one period at the annual `rate_bps`, with
/// `coupons_per_year` periods in a year. `0` is read as `1`.
pub fn coupon_per_unit(face_value: u64, rate_bps: u16, coupons_per_year: u8) -> Result<u64> {
    let periods = u128::from(coupons_per_year.max(1));
    let scaled = u128::from(face_value) * u128::from(rate_bps) / (BPS_DENOMINATOR * periods);
    u64::try_from(scaled).map_err(|_| error!(SlbBondError::AmountOverflow))
}

/// `per_unit * units`, for a coupon or for principal.
pub fn total_for_units(per_unit: u64, units: u64) -> Result<u64> {
    per_unit
        .checked_mul(units)
        .ok_or_else(|| error!(SlbBondError::AmountOverflow))
}

/// Principal cash still in the vault: funded and not yet paid out.
pub fn principal_available(funded: u64, paid: u64) -> Result<u64> {
    funded
        .checked_sub(paid)
        .ok_or_else(|| error!(SlbBondError::AmountOverflow))
}

/// What `fund_principal` must add so the vault covers every outstanding unit.
/// Zero when it already does.
pub fn principal_top_up(
    face_value: u64,
    outstanding_units: u64,
    funded: u64,
    paid: u64,
) -> Result<u64> {
    let required = total_for_units(face_value, outstanding_units)?;
    Ok(required.saturating_sub(principal_available(funded, paid)?))
}

/// Redemption opens at the maturity second.
pub fn matured(now: i64, maturity_ts: i64) -> bool {
    now >= maturity_ts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demo_coupon_is_five_percent_then_five_and_a_quarter() {
        assert_eq!(coupon_per_unit(1_000_000, 500, 1).unwrap(), 50_000);
        assert_eq!(coupon_per_unit(1_000_000, 525, 1).unwrap(), 52_500);
        assert_eq!(total_for_units(50_000, 1_000).unwrap(), 50_000_000);
        assert_eq!(total_for_units(52_500, 1_000).unwrap(), 52_500_000);
    }

    #[test]
    fn coupon_rounds_down() {
        // 999 * 525 / 10_000 = 52.4475
        assert_eq!(coupon_per_unit(999, 525, 1).unwrap(), 52);
        assert_eq!(coupon_per_unit(1, 500, 1).unwrap(), 0);
        assert_eq!(coupon_per_unit(1_000_000, 0, 1).unwrap(), 0);
    }

    #[test]
    fn quarterly_coupon_is_a_quarter_of_the_annual_rate() {
        // 5.00% a year is 1.25% a quarter, and 5.25% is 1.3125%.
        assert_eq!(coupon_per_unit(1_000_000, 500, 4).unwrap(), 12_500);
        assert_eq!(coupon_per_unit(1_000_000, 525, 4).unwrap(), 13_125);
        assert_eq!(total_for_units(12_500, 1_000).unwrap(), 12_500_000);
        assert_eq!(total_for_units(13_125, 1_000).unwrap(), 13_125_000);
        // An unset schedule stores 1. A zero is read the same way.
        assert_eq!(coupon_per_unit(1_000_000, 500, 0).unwrap(), 50_000);
    }

    #[test]
    fn coupon_uses_a_wide_intermediate() {
        // face * bps passes u64::MAX; the quotient still fits.
        assert_eq!(coupon_per_unit(u64::MAX, 10_000, 1).unwrap(), u64::MAX);
        let err = coupon_per_unit(u64::MAX, 20_000, 1)
            .unwrap_err()
            .to_string();
        assert!(err.contains("AmountOverflow"), "{err}");
    }

    #[test]
    fn total_overflow_is_an_error() {
        let err = total_for_units(u64::MAX, 2).unwrap_err().to_string();
        assert!(err.contains("AmountOverflow"), "{err}");
    }

    #[test]
    fn top_up_covers_outstanding_units_only() {
        assert_eq!(
            principal_top_up(1_000_000, 1_000, 0, 0).unwrap(),
            1_000_000_000
        );
        // Fully funded.
        assert_eq!(
            principal_top_up(1_000_000, 1_000, 1_000_000_000, 0).unwrap(),
            0
        );
        // 400 units redeemed: 600 outstanding, 600 units of cash left.
        assert_eq!(
            principal_top_up(1_000_000, 600, 1_000_000_000, 400_000_000).unwrap(),
            0
        );
        // 200 more units minted after funding.
        assert_eq!(
            principal_top_up(1_000_000, 1_200, 1_000_000_000, 0).unwrap(),
            200_000_000
        );
    }

    #[test]
    fn redemption_opens_at_the_maturity_second() {
        assert!(!matured(1_699_999_999, 1_700_000_000));
        assert!(matured(1_700_000_000, 1_700_000_000));
        assert!(matured(1_700_000_001, 1_700_000_000));
    }
}
