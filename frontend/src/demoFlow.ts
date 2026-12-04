/**
 * Where the demo is in its five steps, and what the presenter does next.
 * Pure: it reads the polled bond view and returns labels. No chain calls.
 *
 * The five step titles are the only Korean on this strip. The sentence under
 * them is English.
 */

export type FlowStepId = "open" | "submit" | "record" | "crank" | "coupon";
export type FlowStepState = "done" | "current" | "todo" | "skipped";

export interface FlowStep {
  id: FlowStepId;
  state: FlowStepState;
  /** Korean name, the one read on the process line. */
  title: string;
}

export interface FlowView {
  steps: FlowStep[];
  /** One sentence: what just happened and what to press next. */
  now: string;
}

/** The fields of the polled bond view this needs. `null` is "no bond yet". */
export interface FlowInput {
  periodIndex: number;
  /** `0` is open. Anything else is a cranked period. */
  outcome: number;
  outcomeLabel: string;
  clock: number;
  reportDeadline: number;
  hasOnTimeReport: boolean;
  currentRateBps: number;
}

const OUTCOME_OPEN = 0;

const TITLES: Record<FlowStepId, string> = {
  open: "기간 개설",
  submit: "데이터 · 서명",
  record: "온체인 기록",
  crank: "기한 후 Crank",
  coupon: "쿠폰 확정",
};

const ORDER: FlowStepId[] = ["open", "submit", "record", "crank", "coupon"];

export function demoFlow(input: FlowInput | null): FlowView {
  if (input === null) {
    return {
      steps: build({ open: "current" }),
      now: "Start local demo issues the bond and starts the first period's 40-second report deadline.",
    };
  }
  if (input.outcome !== OUTCOME_OPEN) {
    const reported: FlowStepState = input.hasOnTimeReport ? "done" : "skipped";
    return {
      steps: build({ open: "done", submit: reported, record: reported, crank: "done", coupon: "done" }),
      now: `${closedSentence(input)} Open next period opens the next period.`,
    };
  }
  const pastDeadline = input.clock > input.reportDeadline;
  if (pastDeadline) {
    const reported: FlowStepState = input.hasOnTimeReport ? "done" : "skipped";
    return {
      steps: build({ open: "done", submit: reported, record: reported, crank: "current" }),
      now: input.hasOnTimeReport
        ? "The deadline has passed. Crank compares the on-time report with the target and settles the period. Anyone may press it."
        : "No on-time report arrived by the deadline. Crank settles the period as MissedAbsent and the coupon steps up.",
    };
  }
  if (input.hasOnTimeReport) {
    return {
      steps: build({ open: "done", submit: "done", record: "done", crank: "current" }),
      now: "The report is on chain. The coupon has not moved. Show the auditor check while you wait. Crank is available once the deadline passes.",
    };
  }
  return {
    steps: build({ open: "done", submit: "current" }),
    now: "Submit met or Submit miss sends this period's supply. It counts as on-time only before the deadline.",
  };
}

/**
 * What a document does to the coupon at crank. The bond steps up once and
 * never steps down, so after that step a met or a missed period changes nothing.
 */
export function couponEffect(
  met: boolean,
  steppedUp: boolean,
  baseBps: number,
  stepBps: number,
): string {
  const stepped = baseBps + stepBps;
  if (steppedUp) {
    const outcome = met ? "Met" : "Missed";
    return `${outcome}. Already stepped, the coupon does not move again. It stays at ${stepped} bp.`;
  }
  return met
    ? `Met. The coupon stays at ${baseBps} bp.`
    : `Missed. The coupon steps up to ${stepped} bp.`;
}

function closedSentence(input: FlowInput): string {
  const period = `Period ${input.periodIndex}`;
  const coupon = `The coupon is ${input.currentRateBps} bp.`;
  if (input.outcomeLabel === "Met") {
    return `${period} met the target. ${coupon}`;
  }
  if (input.outcomeLabel === "MissedAbsent") {
    return `${period} had no on-time report (MissedAbsent). ${coupon}`;
  }
  return `${period} is above the target (MissedAboveTarget). ${coupon}`;
}

function build(states: Partial<Record<FlowStepId, FlowStepState>>): FlowStep[] {
  return ORDER.map((id) => ({ id, state: states[id] ?? "todo", title: TITLES[id] }));
}
