/** How long the coupon figure counts from the old rate to the new one. */
export const COUNT_UP_MS = 700;

/** How long a new missed step-up row takes to fade and slide in. */
export const ROW_ENTER_MS = 250;

/** Slide distance for that row. Transform only, so the table does not reflow. */
export const ROW_SLIDE_PX = 8;

export type RateStep =
  | { kind: "hold"; display: number }
  | { kind: "step-up"; from: number; to: number };

/**
 * A poll animates only when the coupon rate rises.
 * The first sample (page load, including a reload already at 525) holds.
 * A met crank that stays at 500 holds. A later poll at the same rate does not replay.
 */
export function rateStep(previous: number | null, next: number): RateStep {
  if (previous === null || next <= previous) {
    return { kind: "hold", display: next };
  }
  return { kind: "step-up", from: previous, to: next };
}

/** Ease-out cubic. Early motion is faster than linear, then it settles. */
export function easeOutCubic(t: number): number {
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
  return 1 - Math.pow(1 - clamped, 3);
}

export function countedBps(from: number, to: number, t: number): number {
  if (t <= 0) {
    return from;
  }
  if (t >= 1) {
    return to;
  }
  return Math.round(from + (to - from) * easeOutCubic(t));
}

/** Reduced motion jumps to the settled rate. Otherwise the count is eased. */
export function displayFor(step: RateStep, reducedMotion: boolean, t: number): number {
  if (step.kind === "hold" || reducedMotion) {
    return step.kind === "hold" ? step.display : step.to;
  }
  return countedBps(step.from, step.to, t);
}

export function stepAnnouncement(step: RateStep): string | null {
  if (step.kind !== "step-up") {
    return null;
  }
  return `Coupon ${step.to} basis points`;
}

export interface MotionRow {
  key: string;
  signature: string;
  metOrMissed: "open" | "met" | "missed" | "missing";
  rateBeforeBps: number | null;
  rateAfterBps: number | null;
}

export function periodMotionKey(bondAddress: string, index: number): string {
  return `${bondAddress}:${index}`;
}

export function periodMotionSignature(outcome: number | null, rateAfterBps: number | null): string {
  if (outcome === null) {
    return `missing:${rateAfterBps === null ? "open" : rateAfterBps}`;
  }
  return `${outcome}:${rateAfterBps === null ? "open" : rateAfterBps}`;
}

export function isStepUpRow(row: Pick<MotionRow, "metOrMissed" | "rateBeforeBps" | "rateAfterBps">): boolean {
  return (
    row.metOrMissed === "missed" &&
    row.rateBeforeBps !== null &&
    row.rateAfterBps !== null &&
    row.rateAfterBps > row.rateBeforeBps
  );
}

/**
 * Row keys that just became a missed step-up.
 * `known` is false for the first snapshot, so a reload already at 525 does not enter.
 * A row we have not seen before (it arrived already written) does not enter either.
 */
export function enteringStepRows(
  known: boolean,
  previous: ReadonlyMap<string, string>,
  rows: readonly MotionRow[],
): string[] {
  if (!known) {
    return [];
  }
  const entering: string[] = [];
  for (const row of rows) {
    const prior = previous.get(row.key);
    if (prior === undefined || prior === row.signature) {
      continue;
    }
    if (isStepUpRow(row)) {
      entering.push(row.key);
    }
  }
  return entering;
}
