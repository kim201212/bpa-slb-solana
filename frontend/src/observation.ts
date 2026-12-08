import type { AuditView, DemoView, PeriodReport, ReportSlot } from "./chain";
import { scaledToPercent } from "./supplyBreakdown";
import type { PeriodRow } from "./timelineModel";

const OUTCOME_OPEN = 0;

/**
 * Where the audit of the KPI quarter's report stands.
 * `none`: no verdict on chain. `stale`: a verdict on a report that was replaced since, which counts as none.
 * `match`: the reported figure decides. `disputed`: a mismatch with no ruling, a provisional miss.
 * `upheld`: the resolver let the mismatch stand, a miss. `overturned`: the resolver set it aside, the reported figure decides.
 */
export type AuditStanding = "none" | "stale" | "match" | "disputed" | "upheld" | "overturned";

export function auditStanding(audit: Pick<AuditView, "verdict" | "resolution" | "fresh"> | null): AuditStanding {
  if (audit === null) {
    return "none";
  }
  if (!audit.fresh) {
    return "stale";
  }
  if (audit.verdict === "match") {
    return "match";
  }
  return audit.resolution === "none" ? "disputed" : audit.resolution;
}

/**
 * `보고 3.114% ≠ 감사 재계산 6.228%`: the figure the auditor read beside the one
 * the auditor computed. A verdict sent with no computed figure stores zero,
 * which is "none" here: the document did not hash to the report, or this page
 * could not compute a share from it.
 */
export function auditFigures(audit: Pick<AuditView, "reportedScaled" | "recomputedScaled">): string {
  const reported = `보고 ${scaledToPercent(audit.reportedScaled)}%`;
  if (audit.recomputedScaled === 0 && audit.reportedScaled !== 0) {
    return `${reported} · 감사 재계산 수치 없음`;
  }
  const relation = audit.reportedScaled === audit.recomputedScaled ? "=" : "≠";
  return `${reported} ${relation} 감사 재계산 ${scaledToPercent(audit.recomputedScaled)}%`;
}

/**
 * The one quarter that tests the KPI, as the page reads it at any point of the
 * run. While the bond is on that quarter the polled view has it. After that the
 * view is on a later quarter, and the figures come from the stored period
 * record and the report slots read once.
 */
export interface ObservationView {
  /** Zero-based index of the quarter. */
  index: number;
  /** `ahead`: not opened yet. `open`: its report window or its crank is pending. `closed`: cranked. */
  phase: "ahead" | "open" | "closed";
  /** The bond is on this quarter, so a report or a crank sent now acts on it. */
  current: boolean;
  /**
   * Outcome once closed: 1 met, 2 no on-time report, 3 above target, 5 no audit
   * in the audit window, 6 an upheld audit mismatch. Every one but 1 is a miss.
   * `null` until then, or until loaded.
   */
  outcome: number | null;
  onTime: ReportSlot | null;
  late: ReportSlot | null;
  /** The on-time share, from the slot or from the closed period record. */
  attainedScaled: number | null;
  targetScaled: number;
  /** Known while the bond is on this quarter. */
  reportDeadline: number | null;
  /** The annual rate this quarter's own coupon is paid at. */
  rateBeforeBps: number;
  /** The annual rate after the crank. `null` until closed, or until loaded. */
  rateAfterBps: number | null;
  /** The bond has an audit policy, so this quarter closes only on an on-chain audit. */
  auditRequired: boolean;
  /** The on-chain audit of this quarter's report. It stays readable after the quarter is closed. */
  audit: AuditView | null;
  standing: AuditStanding;
  /** What the audit gate refuses the crank for, while the bond is on this quarter and it is open. */
  crankBlock: "audit-pending" | "audit-disputed" | null;
}

export function observationOf(
  view: DemoView,
  index: number,
  baseRateBps: number,
  report: PeriodReport | null,
  row: PeriodRow | null,
): ObservationView {
  const current = view.periodIndex === index;
  const phase = view.periodIndex < index ? "ahead" : current && view.outcome === OUTCOME_OPEN ? "open" : "closed";
  const onTime = current ? view.onTime : (report?.onTime ?? null);
  const late = current ? view.late : (report?.late ?? null);
  const closed = phase === "closed";
  return {
    index,
    phase,
    current,
    // A row read before the crank still says open. That is "not loaded yet" here.
    outcome: !closed ? null : current ? view.outcome : row?.outcome ? row.outcome : null,
    onTime,
    late,
    attainedScaled: onTime?.attainedScaled ?? (closed ? (row?.attainedScaled ?? null) : null),
    targetScaled: current ? view.targetScaled : (row?.targetScaled ?? view.targetScaled),
    reportDeadline: current ? view.reportDeadline : null,
    rateBeforeBps: row?.rateBeforeBps ?? baseRateBps,
    rateAfterBps: !closed ? null : (row?.rateAfterBps ?? (current ? view.currentRateBps : null)),
    auditRequired: view.auditPolicy !== null,
    audit: view.audit,
    standing: auditStanding(view.audit),
    crankBlock: phase === "open" ? view.crankBlock : null,
  };
}
