/**
 * The demo as six steps, and which one the page opens on.
 * Pure: it reads the polled bond view and returns states. No chain calls.
 *
 * One pass through the steps is one reporting period. `start` happens once;
 * the last step opens the next period until the demo's last one, and
 * redeems the principal from then on.
 */

/**
 * The period the demo redeems after. A miss steps the coupon from the next
 * period, so three periods show a met one, a missed one, and a coupon paid
 * at the stepped rate.
 */
export const DEMO_LAST_PERIOD = 2;

export type FlowStepId = "start" | "report" | "audit" | "crank" | "coupon" | "close";
export type FlowStepState = "done" | "current" | "todo" | "skipped";

export interface FlowStep {
  id: FlowStepId;
  state: FlowStepState;
  /** Korean name on the step rail. */
  title: string;
}

/** What the last step does: open the next period, or redeem the principal. */
export type CloseAction = "next" | "redeem";

/** The clock the current step is waiting on. `null` when its button can be pressed now. */
export type FlowWait = "deadline" | "maturity" | null;

export interface FlowView {
  steps: FlowStep[];
  /** The step the presenter acts on next. */
  current: FlowStepId;
  closeAction: CloseAction;
  wait: FlowWait;
  /** The principal is redeemed. Nothing is left to press. */
  finished: boolean;
}

/** The fields of the polled bond view this needs. `null` is "no bond yet". */
export interface FlowInput {
  periodIndex: number;
  /** `0` is open. Anything else is a cranked period. */
  outcome: number;
  clock: number;
  reportDeadline: number;
  hasOnTimeReport: boolean;
  /** The hash check ran against this period's report. The chain does not record it. */
  audited: boolean;
  /** The cash leg. `null` on a bond with no settlement: the flow then skips the coupon. */
  cash: FlowCash | null;
}

export interface FlowCash {
  /** This period's coupon reached the investor. */
  couponPaid: boolean;
  /** The period 이자 지급 pays next: the oldest cranked period still unpaid. `null` when nothing is due. */
  couponDuePeriod: number | null;
  /** The clock is at or past maturity. */
  matured: boolean;
  /** The investor's units were burned for the principal. */
  redeemed: boolean;
}

const OUTCOME_OPEN = 0;

const TITLES: Record<Exclude<FlowStepId, "close">, string> = {
  start: "시작",
  report: "보고",
  audit: "감사",
  crank: "기간 확정",
  coupon: "이자 지급",
};

const CLOSE_TITLES: Record<CloseAction, string> = {
  next: "다음 기간",
  redeem: "만기 상환",
};

const ORDER: FlowStepId[] = ["start", "report", "audit", "crank", "coupon", "close"];

type States = Partial<Record<FlowStepId, FlowStepState>>;

export function demoFlow(input: FlowInput | null): FlowView {
  if (input === null) {
    return view({ start: "current" }, "start", "next", null, false);
  }
  // The early periods always lead to the next one, so the demo pays a coupon at
  // the stepped rate before the principal. A bond with no settlement has no principal to redeem.
  const closeAction: CloseAction =
    input.periodIndex < DEMO_LAST_PERIOD || input.cash === null ? "next" : "redeem";
  const report: FlowStepState = input.hasOnTimeReport ? "done" : "skipped";
  const audit: FlowStepState = input.audited ? "done" : "skipped";

  if (input.outcome === OUTCOME_OPEN) {
    if (input.clock > input.reportDeadline) {
      return view({ start: "done", report, audit, crank: "current" }, "crank", closeAction, null, false);
    }
    if (!input.hasOnTimeReport) {
      return view({ start: "done", report: "current" }, "report", closeAction, null, false);
    }
    if (!input.audited) {
      // The report is in and the deadline is still ahead: the check fits in the wait.
      return view({ start: "done", report: "done", audit: "current" }, "audit", closeAction, "deadline", false);
    }
    return view(
      { start: "done", report: "done", audit: "done", crank: "current" },
      "crank",
      closeAction,
      "deadline",
      false,
    );
  }

  const closed: States = { start: "done", report, audit, crank: "done" };
  const cash = input.cash;
  if (cash === null) {
    return view({ ...closed, coupon: "skipped", close: "current" }, "close", closeAction, null, false);
  }
  if (cash.couponDuePeriod !== null) {
    // An earlier period may still be unpaid. The button pays the oldest first.
    return view({ ...closed, coupon: "current" }, "coupon", closeAction, null, false);
  }
  // No coupon is due. Unpaid here means no units are left to earn one.
  const coupon: FlowStepState = cash.couponPaid ? "done" : "skipped";
  if (cash.redeemed) {
    return view({ ...closed, coupon, close: "done" }, "close", "redeem", null, true);
  }
  const wait: FlowWait = closeAction === "redeem" && !cash.matured ? "maturity" : null;
  return view({ ...closed, coupon, close: "current" }, "close", closeAction, wait, false);
}

/** What a share does to the coupon at crank. A step is paid from the next period's coupon. */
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

/** `달성 · 500 bp 유지` or `미달 · 다음 기간부터 525 bp`. */
export function couponEffectLabel(effect: CouponEffect): string {
  const outcome = effect.met ? "달성" : "미달";
  return effect.fromBps === effect.toBps
    ? `${outcome} · ${effect.toBps} bp 유지`
    : `${outcome} · 다음 기간부터 ${effect.toBps} bp`;
}

function view(
  states: States,
  current: FlowStepId,
  closeAction: CloseAction,
  wait: FlowWait,
  finished: boolean,
): FlowView {
  return {
    steps: ORDER.map((id) => ({
      id,
      state: states[id] ?? "todo",
      title: id === "close" ? CLOSE_TITLES[closeAction] : TITLES[id],
    })),
    current,
    closeAction,
    wait,
    finished,
  };
}
