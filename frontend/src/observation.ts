import type { DemoView, PeriodReport, ReportSlot } from "./chain";
import type { PeriodRow } from "./timelineModel";

const OUTCOME_OPEN = 0;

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
  /** Outcome once closed: 1 met, 2 no on-time report, 3 above target. `null` until then, or until loaded. */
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
  };
}
