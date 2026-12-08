//! Period window check shared by `initialize_bond`.
//!
//! A legal window is `period_start < period_end <= report_deadline`.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::{
    AUDIT_OVERTURNED, AUDIT_UPHELD, AUDIT_VERDICT_MATCH, OUTCOME_MET, OUTCOME_MISSED_ABOVE_TARGET,
    OUTCOME_MISSED_ABSENT, OUTCOME_MISSED_AUDIT_MISMATCH, OUTCOME_MISSED_UNAUDITED,
};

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

/// Met when an on-time report's attained KPI is at or below the target.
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

/// What the crank knows of a period's audit.
#[derive(Clone, Copy)]
pub struct AuditState {
    pub verdict: u8,
    pub resolution: u8,
    /// The verdict is of the report revision the period holds now.
    pub fresh: bool,
}

/// The outcome of a period that holds an on-time report, on a bond with an
/// audit policy. `figure_outcome` is what the reported figure alone gives.
///
/// - No audit of the current report: the period cannot close inside the
///   audit window (`AuditPending`). After it, the report is a miss.
/// - Match: the figure decides.
/// - Mismatch: upheld is a miss, overturned lets the figure decide. With no
///   ruling the period cannot close inside the resolver's window
///   (`AuditDisputed`). After it, the mismatch stands.
pub fn audited_outcome(
    figure_outcome: u8,
    audit: Option<AuditState>,
    now: i64,
    report_deadline: i64,
    audit_window_secs: i64,
    resolve_window_secs: i64,
) -> Result<u8> {
    let audit_deadline = report_deadline.saturating_add(audit_window_secs);
    let resolve_deadline = audit_deadline.saturating_add(resolve_window_secs);
    match audit.filter(|state| state.fresh) {
        None if now > audit_deadline => Ok(OUTCOME_MISSED_UNAUDITED),
        None => err!(SlbBondError::AuditPending),
        Some(state) if state.verdict == AUDIT_VERDICT_MATCH => Ok(figure_outcome),
        Some(state) if state.resolution == AUDIT_UPHELD => Ok(OUTCOME_MISSED_AUDIT_MISMATCH),
        Some(state) if state.resolution == AUDIT_OVERTURNED => Ok(figure_outcome),
        Some(_) if now > resolve_deadline => Ok(OUTCOME_MISSED_AUDIT_MISMATCH),
        Some(_) => err!(SlbBondError::AuditDisputed),
    }
}

#[cfg(test)]
mod audit_tests {
    use super::{audited_outcome, AuditState};
    use crate::state::{
        AUDIT_OVERTURNED, AUDIT_UNRESOLVED, AUDIT_UPHELD, AUDIT_VERDICT_MATCH,
        AUDIT_VERDICT_MISMATCH, OUTCOME_MET, OUTCOME_MISSED_ABOVE_TARGET,
        OUTCOME_MISSED_AUDIT_MISMATCH, OUTCOME_MISSED_UNAUDITED,
    };

    // Report deadline 100, audit window 50 (to 150), resolver window 30 (to 180).
    fn close(figure: u8, audit: Option<AuditState>, now: i64) -> Result<u8, String> {
        audited_outcome(figure, audit, now, 100, 50, 30).map_err(|err| err.to_string())
    }

    fn audit(verdict: u8, resolution: u8) -> Option<AuditState> {
        Some(AuditState {
            verdict,
            resolution,
            fresh: true,
        })
    }

    #[test]
    fn a_match_lets_the_figure_decide() {
        let matched = audit(AUDIT_VERDICT_MATCH, AUDIT_UNRESOLVED);
        assert_eq!(close(OUTCOME_MET, matched, 101), Ok(OUTCOME_MET));
        assert_eq!(
            close(OUTCOME_MISSED_ABOVE_TARGET, matched, 101),
            Ok(OUTCOME_MISSED_ABOVE_TARGET)
        );
    }

    #[test]
    fn an_unaudited_report_waits_then_misses() {
        assert!(close(OUTCOME_MET, None, 150)
            .unwrap_err()
            .contains("AuditPending"));
        assert_eq!(close(OUTCOME_MET, None, 151), Ok(OUTCOME_MISSED_UNAUDITED));
    }

    #[test]
    fn a_stale_audit_is_no_audit() {
        let stale = Some(AuditState {
            verdict: AUDIT_VERDICT_MATCH,
            resolution: AUDIT_UNRESOLVED,
            fresh: false,
        });
        assert!(close(OUTCOME_MET, stale, 120)
            .unwrap_err()
            .contains("AuditPending"));
        assert_eq!(close(OUTCOME_MET, stale, 151), Ok(OUTCOME_MISSED_UNAUDITED));
    }

    #[test]
    fn a_mismatch_is_a_provisional_miss_until_the_resolver_rules() {
        let disputed = audit(AUDIT_VERDICT_MISMATCH, AUDIT_UNRESOLVED);
        // Inside the resolver's window the period cannot close, whatever the figure says.
        assert!(close(OUTCOME_MET, disputed, 101)
            .unwrap_err()
            .contains("AuditDisputed"));
        assert!(close(OUTCOME_MET, disputed, 180)
            .unwrap_err()
            .contains("AuditDisputed"));
        // A silent resolver leaves the mismatch standing.
        assert_eq!(
            close(OUTCOME_MET, disputed, 181),
            Ok(OUTCOME_MISSED_AUDIT_MISMATCH)
        );
    }

    #[test]
    fn the_resolver_upholds_or_overturns() {
        let upheld = audit(AUDIT_VERDICT_MISMATCH, AUDIT_UPHELD);
        assert_eq!(
            close(OUTCOME_MET, upheld, 101),
            Ok(OUTCOME_MISSED_AUDIT_MISMATCH)
        );
        let overturned = audit(AUDIT_VERDICT_MISMATCH, AUDIT_OVERTURNED);
        assert_eq!(close(OUTCOME_MET, overturned, 101), Ok(OUTCOME_MET));
        assert_eq!(
            close(OUTCOME_MISSED_ABOVE_TARGET, overturned, 101),
            Ok(OUTCOME_MISSED_ABOVE_TARGET)
        );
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
