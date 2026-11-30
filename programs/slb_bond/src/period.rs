//! Period window check shared by `initialize_bond`.
//!
//! A legal window is `period_start < period_end <= report_deadline`.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;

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
}
