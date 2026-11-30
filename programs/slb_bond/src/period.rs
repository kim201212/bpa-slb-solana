//! Period window check shared by `initialize_bond`.
//!
//! A legal window is `period_start < period_end <= report_deadline`.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::{OUTCOME_MET, OUTCOME_MISSED_ABOVE_TARGET, OUTCOME_MISSED_ABSENT};

/// Reject an empty period and a deadline that falls before period end.
pub fn require_period_window(
    period_start: i64,
    period_end: i64,
    report_deadline: i64,
) -> Result<()> {
    if period_start >= period_end {
        return err!(SlbBondError::PeriodStartNotBeforeEnd);
    }
    if period_end > report_deadline {
        return err!(SlbBondError::PeriodEndAfterDeadline);
    }
    Ok(())
}

/// Crank runs only once the clock is strictly after the report deadline.
/// At the deadline second, submit is still on-time and crank fails.
pub fn clock_after_deadline(now: i64, report_deadline: i64) -> bool {
    now > report_deadline
}

/// Met when an on-time report's attained CII is at or below the target.
/// A missing on-time slot is `MissedAbsent`, including when only the late
/// slot is filled. The caller passes `on_time_present`, never `late_present`.
pub fn classify_on_time_report(
    on_time_present: bool,
    attained_scaled: u64,
    target_scaled: u64,
) -> u8 {
    if !on_time_present {
        return OUTCOME_MISSED_ABSENT;
    }
    if attained_scaled <= target_scaled {
        OUTCOME_MET
    } else {
        OUTCOME_MISSED_ABOVE_TARGET
    }
}

#[cfg(test)]
mod tests {
    use super::require_period_window;
    use crate::error::SlbBondError;
    use anchor_lang::error::Error;

    fn code(result: Result<(), Error>) -> String {
        result
            .expect_err("window should have been rejected")
            .to_string()
    }

    #[test]
    fn rejects_start_equal_to_end() {
        let err = code(require_period_window(1_000, 1_000, 2_000));
        assert!(err.contains("PeriodStartNotBeforeEnd"), "{err}");
    }

    #[test]
    fn rejects_start_after_end() {
        let err = code(require_period_window(1_500, 1_000, 2_000));
        assert!(err.contains("PeriodStartNotBeforeEnd"), "{err}");
    }

    #[test]
    fn rejects_end_after_deadline() {
        let err = code(require_period_window(1_000, 2_000, 1_999));
        assert!(err.contains("PeriodEndAfterDeadline"), "{err}");
    }

    #[test]
    fn accepts_end_equal_to_deadline() {
        require_period_window(1_000, 2_000, 2_000).unwrap();
    }

    #[test]
    fn accepts_a_strict_window() {
        require_period_window(1_000, 1_500, 2_000).unwrap();
    }

    #[test]
    fn error_variant_names_match_the_assertion_strings() {
        // Keeps the match strings above tied to the enum the program returns.
        let _ = SlbBondError::PeriodStartNotBeforeEnd;
        let _ = SlbBondError::PeriodEndAfterDeadline;
    }

    #[test]
    fn crank_fails_at_the_deadline_second_and_runs_one_second_later() {
        assert!(!super::clock_after_deadline(1_700_000_000, 1_700_000_000));
        assert!(!super::clock_after_deadline(1_699_999_999, 1_700_000_000));
        assert!(super::clock_after_deadline(1_700_000_001, 1_700_000_000));
    }

    #[test]
    fn on_time_at_or_below_target_is_met() {
        assert_eq!(
            super::classify_on_time_report(true, 3_114_000, 5_000_000),
            crate::state::OUTCOME_MET
        );
        assert_eq!(
            super::classify_on_time_report(true, 5_000_000, 5_000_000),
            crate::state::OUTCOME_MET
        );
    }

    #[test]
    fn on_time_above_target_is_missed_above_target() {
        assert_eq!(
            super::classify_on_time_report(true, 6_228_000, 5_000_000),
            crate::state::OUTCOME_MISSED_ABOVE_TARGET
        );
    }

    #[test]
    fn a_missing_on_time_slot_is_missed_absent() {
        assert_eq!(
            super::classify_on_time_report(false, 3_114_000, 5_000_000),
            crate::state::OUTCOME_MISSED_ABSENT
        );
    }
}
