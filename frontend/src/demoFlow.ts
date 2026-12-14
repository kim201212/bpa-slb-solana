/**
 * The demo as seven steps, and which one the page opens on.
 * Pure: it reads the polled bond view and returns states. No chain calls.
 *
 * The bond pays a coupon every quarter and tests its KPI once, in the
 * observation quarter. The quarters before it are one step, the observation
 * quarter is three (report, audit, crank), and its coupon and every quarter
 * after it are one more. The principal is the last.
 *
 * On a bond with an audit policy the observation quarter closes only on an
 * on-chain audit, so the audit step cannot be passed over: it is the current
 * step until a verdict on the report the quarter holds is on chain.
 */

export type FlowStepId = "start" | "early" | "report" | "audit" | "crank" | "late" | "close";
export type FlowStepState = "done" | "current" | "todo" | "skipped";

export interface FlowStep {
  id: FlowStepId;
  state: FlowStepState;
  /** Korean name on the step rail. */
  title: string;
}

/** The clock the current step is waiting on. `null` when its button can be pressed now. */
export type FlowWait = "deadline" | "maturity" | null;

export interface FlowView {
  steps: FlowStep[];
  /** The step the presenter acts on next. */
  current: FlowStepId;
  wait: FlowWait;
  /** The principal is redeemed. Nothing is left to press. */
  finished: boolean;
  /**
   * The audit found a mismatch and the resolver has not ruled. The crank step
   * is current, the quarter is a provisional miss, and the ruling comes first.
   */
  provisional: boolean;
}

/** The fields of the polled bond view this needs. `null` is "no bond yet". */
export interface FlowInput {
  periodIndex: number;
  /** Outcome of the current period. `0` is open. */
  outcome: number;
  clock: number;
  reportDeadline: number;
  hasOnTimeReport: boolean;
  /** The bond has an audit policy. Without one a quarter closes on the reported figure alone. */
  auditRequired: boolean;
  /** An audit of the report the observation quarter holds now is on chain. A stale one does not count. */
  audited: boolean;
  /** What the program's audit gate refuses the crank for. `null` on a bond with no policy. */
  crankBlock: "audit-pending" | "audit-disputed" | null;
  /** Quarters to maturity. */
  totalPeriods: number;
  /** Zero-based index of the one quarter that tests the KPI. */
  observationPeriod: number;
  /**
   * Outcome of the observation quarter once it is closed, for the steps behind
   * the flow. `null` while it is open, not reached, or not loaded yet.
   */
  observationOutcome: number | null;
  /** The cash leg. `null` on a bond with no settlement. */
  cash: FlowCash | null;
}

export interface FlowCash {
  /** Coupons paid so far. They go in quarter order. */
  couponsPaid: number;
  /** The clock is at or past maturity. */
  matured: boolean;
  /** The investor's units were burned for the principal. */
  redeemed: boolean;
}

const OUTCOME_OPEN = 0;
const OUTCOME_MISSED_ABSENT = 2;

const ORDER: FlowStepId[] = ["start", "early", "report", "audit", "crank", "late", "close"];

type States = Partial<Record<FlowStepId, FlowStepState>>;

/** `1~11분기 이자`, `12~20분기 이자`: the quarters each coupon step pays, counted from one. */
export function flowTitles(totalPeriods: number, observationPeriod: number): Record<FlowStepId, string> {
  const range = (from: number, to: number) => (from === to ? `${from}분기` : `${from}~${to}분기`);
  return {
    start: "발행",
    early: observationPeriod === 0 ? "이자" : `${range(1, observationPeriod)} 이자`,
    report: "KPI 보고",
    audit: "감사",
    crank: "KPI 확정",
    late: `${range(observationPeriod + 1, totalPeriods)} 이자`,
    close: "만기 상환",
  };
}

export function demoFlow(input: FlowInput | null): FlowView {
  if (input === null) {
    // No bond yet. The default schedule only names the steps.
    return view(flowTitles(20, 11), { start: "current" }, "start", null, false, false);
  }
  const titles = flowTitles(input.totalPeriods, input.observationPeriod);
  const build = (states: States, current: FlowStepId, wait: FlowWait, finished = false, provisional = false) =>
    view(titles, states, current, wait, finished, provisional);

  if (input.periodIndex < input.observationPeriod) {
    // Settlement is created at the end of issuance. Until it exists, the start
    // button is still the way forward: it skips instructions that already landed.
    if (input.cash === null) {
      return build({ start: "current" }, "start", null);
    }
    return build({ start: "done", early: "current" }, "early", null);
  }

  const observing = input.periodIndex === input.observationPeriod && input.outcome === OUTCOME_OPEN;
  if (observing) {
    const before: States = { start: "done", early: "done" };
    const report: FlowStepState = input.hasOnTimeReport ? "done" : "skipped";
    const audit: FlowStepState = input.audited ? "done" : "skipped";
    const past = input.clock > input.reportDeadline;
    if (input.auditRequired && input.hasOnTimeReport) {
      if (input.crankBlock === "audit-pending") {
        // The verdict can be sent before the deadline or after it. No clock holds this step.
        return build({ ...before, report, audit: "current" }, "audit", null);
      }
      // A report no audit covered in the audit window closes as a miss: the audit step was passed over.
      return build(
        { ...before, report, audit, crank: "current" },
        "crank",
        past ? null : "deadline",
        false,
        input.crankBlock === "audit-disputed",
      );
    }
    if (past) {
      return build({ ...before, report, audit, crank: "current" }, "crank", null);
    }
    if (!input.hasOnTimeReport) {
      return build({ ...before, report: "current" }, "report", null);
    }
    if (!input.audited) {
      // The report is in and the deadline is still ahead: the check fits in the wait.
      return build({ ...before, report: "done", audit: "current" }, "audit", "deadline");
    }
    return build({ ...before, report: "done", audit: "done", crank: "current" }, "crank", "deadline");
  }

  // The observation quarter is closed. A quarter closed with no on-time report had no report step.
  const observed =
    input.periodIndex === input.observationPeriod ? input.outcome : input.observationOutcome;
  const closed: States = {
    start: "done",
    early: "done",
    report: observed === OUTCOME_MISSED_ABSENT ? "skipped" : "done",
    audit: input.audited ? "done" : "skipped",
    crank: "done",
  };
  const cash = input.cash;
  if (cash === null || cash.couponsPaid < input.totalPeriods) {
    return build({ ...closed, late: "current" }, "late", null);
  }
  if (cash.redeemed) {
    return build({ ...closed, late: "done", close: "done" }, "close", null, true);
  }
  return build({ ...closed, late: "done", close: "current" }, "close", cash.matured ? null : "maturity");
}

/** What a share does to the coupon at crank. A step is paid from the next quarter's coupon. */
export interface CouponEffect {
  met: boolean;
  fromBps: number;
  toBps: number;
}

/**
 * The bond steps up once and never steps down, so after that step a met or a
 * missed period changes nothing.
 */
export function couponEffect(
  met: boolean,
  steppedUp: boolean,
  baseBps: number,
  stepBps: number,
): CouponEffect {
  const stepped = baseBps + stepBps;
  if (steppedUp) {
    return { met, fromBps: stepped, toBps: stepped };
  }
  return { met, fromBps: baseBps, toBps: met ? baseBps : stepped };
}

/** `연 5.25%` for 525 bp. The page states the coupon as an annual percentage. */
export function annualPercent(bps: number): string {
  return `연 ${(bps / 100).toFixed(2)}%`;
}

/** `달성 · 연 5.00% 유지` or `미달 · 다음 분기부터 연 5.25%`. */
export function couponEffectLabel(effect: CouponEffect): string {
  const outcome = effect.met ? "달성" : "미달";
  return effect.fromBps === effect.toBps
    ? `${outcome} · ${annualPercent(effect.toBps)} 유지`
    : `${outcome} · 다음 분기부터 ${annualPercent(effect.toBps)}`;
}

function view(
  titles: Record<FlowStepId, string>,
  states: States,
  current: FlowStepId,
  wait: FlowWait,
  finished: boolean,
  provisional: boolean,
): FlowView {
  return {
    steps: ORDER.map((id) => ({ id, state: states[id] ?? "todo", title: titles[id] })),
    current,
    wait,
    finished,
    provisional,
  };
}
