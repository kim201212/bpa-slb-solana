/** Outcome bytes `crank_period` writes on `Period.outcome`. */
export const OUTCOME_OPEN = 0;
export const OUTCOME_MET = 1;
export const OUTCOME_MISSED_ABSENT = 2;
export const OUTCOME_MISSED_ABOVE_TARGET = 3;
/** A quarter that does not test the KPI. */
export const OUTCOME_NOT_OBSERVED = 4;
/** An on-time report no audit covered in the audit window. */
export const OUTCOME_MISSED_UNAUDITED = 5;
/** An on-time report whose mismatch verdict stood. */
export const OUTCOME_MISSED_AUDIT_MISMATCH = 6;

/** Every outcome that steps the coupon: no report, above target, no audit, or an upheld mismatch. */
export function isMissOutcome(outcome: number | null): boolean {
  return (
    outcome === OUTCOME_MISSED_ABSENT ||
    outcome === OUTCOME_MISSED_ABOVE_TARGET ||
    outcome === OUTCOME_MISSED_UNAUDITED ||
    outcome === OUTCOME_MISSED_AUDIT_MISMATCH
  );
}

export type MetOrMissed = "open" | "met" | "missed";

/** Where the attained figure on a row came from. */
export type AttainedFrom = "period" | "on-time" | "late" | "none";

/**
 * One period account, plus the live report slots when a KpiReport exists.
 * Rates and share figures are the raw account integers. The screen labels the share as %.
 */
export interface PeriodSnapshot {
  index: number;
  targetScaled: number;
  outcome: number;
  /** `Period.rate_after_bps`. Zero while the period is still open. */
  rateAfterBps: number;
  crankedAt: number;
  /** Copied at crank. Zero while open, and zero when the on-time slot was empty. */
  onTimeAttainedScaled: number;
  commitment: Uint8Array;
  /** On-time attained from `KpiReport`, when that slot is present. */
  liveOnTimeAttainedScaled: number | null;
  /** Late attained from `KpiReport`, when that slot is present. */
  liveLateAttainedScaled: number | null;
}

/** The coupon fields crank copies onto the period. Raw, including the open-period zeros. */
export interface CouponRecord {
  rateAfterBps: number;
  crankedAt: number;
  onTimeAttainedScaled: number;
  commitmentHex: string;
  settled: boolean;
}

export interface PeriodRow {
  index: number;
  missing: boolean;
  targetScaled: number | null;
  /** Null when this period has no on-time share figure to put next to the target. */
  attainedScaled: number | null;
  attainedFrom: AttainedFrom;
  /** Late-slot attained, shown beside the row. Crank does not read it. */
  lateAttainedScaled: number | null;
  outcome: number | null;
  metOrMissed: MetOrMissed | "missing";
  /** Coupon carried into the period. Null when an earlier period account is missing. */
  rateBeforeBps: number | null;
  /**
   * Coupon written at crank. Null while open: the stored `rate_after_bps` is
   * still 0, which is the empty placeholder rather than a 0 bp coupon.
   */
  rateAfterBps: number | null;
  record: CouponRecord | null;
}

export interface TimelineBuild {
  rows: PeriodRow[];
  /** Rate the bond should hold after these rows. Null when a gap was never closed. */
  carriedRateBps: number | null;
}

export function outcomeLabel(outcome: number): string {
  switch (outcome) {
    case OUTCOME_OPEN:
      return "Open";
    case OUTCOME_MET:
      return "Met";
    case OUTCOME_MISSED_ABSENT:
      return "MissedAbsent";
    case OUTCOME_MISSED_ABOVE_TARGET:
      return "MissedAboveTarget";
    case OUTCOME_NOT_OBSERVED:
      return "NotObserved";
    case OUTCOME_MISSED_UNAUDITED:
      return "MissedUnaudited";
    case OUTCOME_MISSED_AUDIT_MISMATCH:
      return "MissedAuditMismatch";
    default:
      return `outcome ${outcome}`;
  }
}

export function commitmentHex(bytes: Uint8Array): string {
  if (bytes.length !== 32) {
    throw new Error(`commitment must be 32 bytes, got ${bytes.length}`);
  }
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Rows for one bond, in period order.
 *
 * `periodCount` is `Bond.next_period_index` (one past the last created period).
 * The coupon before a period is the previous period's stored `rate_after_bps`,
 * or `baseRateBps` for period 0. The coupon after a closed period is that
 * period's stored `rate_after_bps`. An open period has not written one.
 */
export function buildTimeline(
  baseRateBps: number,
  periodCount: number,
  periods: readonly PeriodSnapshot[],
): TimelineBuild {
  const byIndex = new Map<number, PeriodSnapshot>();
  let highest = periodCount - 1;
  for (const period of periods) {
    if (!byIndex.has(period.index)) {
      byIndex.set(period.index, period);
    }
    if (period.index > highest) {
      highest = period.index;
    }
  }

  const rows: PeriodRow[] = [];
  let carried: number | null = baseRateBps;
  let chainBroken = false;
  const last = Math.max(highest, -1);
  for (let index = 0; index <= last; index += 1) {
    const period = byIndex.get(index);
    if (period === undefined) {
      rows.push(missingRow(index));
      carried = null;
      chainBroken = true;
      continue;
    }
    const settled = period.outcome !== OUTCOME_OPEN;
    const attained = attainedOf(period);
    const rateBefore = chainBroken ? null : carried;
    const rateAfter = settled ? period.rateAfterBps : null;
    if (settled) {
      carried = period.rateAfterBps;
      chainBroken = false;
    }
    rows.push({
      index,
      missing: false,
      targetScaled: period.targetScaled,
      attainedScaled: attained.scaled,
      attainedFrom: attained.from,
      lateAttainedScaled: period.liveLateAttainedScaled,
      outcome: period.outcome,
      metOrMissed: classify(period.outcome),
      rateBeforeBps: rateBefore,
      rateAfterBps: rateAfter,
      record: {
        rateAfterBps: period.rateAfterBps,
        crankedAt: period.crankedAt,
        onTimeAttainedScaled: period.onTimeAttainedScaled,
        commitmentHex: commitmentHex(period.commitment),
        settled,
      },
    });
  }

  return { rows, carriedRateBps: chainBroken ? null : carried };
}

function missingRow(index: number): PeriodRow {
  return {
    index,
    missing: true,
    targetScaled: null,
    attainedScaled: null,
    attainedFrom: "none",
    lateAttainedScaled: null,
    outcome: null,
    metOrMissed: "missing",
    rateBeforeBps: null,
    rateAfterBps: null,
    record: null,
  };
}

function classify(outcome: number): MetOrMissed {
  if (outcome === OUTCOME_MET) {
    return "met";
  }
  if (isMissOutcome(outcome)) {
    return "missed";
  }
  return "open";
}

function attainedOf(period: PeriodSnapshot): { scaled: number | null; from: AttainedFrom } {
  if (period.outcome === OUTCOME_OPEN) {
    if (period.liveOnTimeAttainedScaled !== null) {
      return { scaled: period.liveOnTimeAttainedScaled, from: "on-time" };
    }
    if (period.liveLateAttainedScaled !== null) {
      return { scaled: period.liveLateAttainedScaled, from: "late" };
    }
    return { scaled: null, from: "none" };
  }
  if (period.outcome === OUTCOME_MISSED_ABSENT) {
    return { scaled: null, from: "none" };
  }
  return { scaled: period.onTimeAttainedScaled, from: "period" };
}
