/**
 * Where the demo is in its five steps, and what the presenter does next.
 * Pure: it reads the polled bond view and returns labels. No chain calls.
 */

export type FlowStepId = "open" | "submit" | "record" | "crank" | "coupon";
export type FlowStepState = "done" | "current" | "todo" | "skipped";

export interface FlowStep {
  id: FlowStepId;
  state: FlowStepState;
  /** Korean label, the one read aloud on stage. */
  title: string;
  /** Short English gloss under it. */
  gloss: string;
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

const LABELS: Record<FlowStepId, { title: string; gloss: string }> = {
  open: { title: "기간 개설", gloss: "Open period" },
  submit: { title: "데이터 · 서명", gloss: "Verifier signs the share" },
  record: { title: "온체인 기록", gloss: "Report on chain" },
  crank: { title: "기한 후 Crank", gloss: "Crank after deadline" },
  coupon: { title: "쿠폰 확정", gloss: "Coupon set" },
};

const ORDER: FlowStepId[] = ["open", "submit", "record", "crank", "coupon"];

export function demoFlow(input: FlowInput | null): FlowView {
  if (input === null) {
    return {
      steps: build({ open: "current" }),
      now: "Start local demo를 누르면 채권이 발행되고 첫 기간의 보고 기한(40초)이 시작됩니다.",
    };
  }
  if (input.outcome !== OUTCOME_OPEN) {
    const reported: FlowStepState = input.hasOnTimeReport ? "done" : "skipped";
    return {
      steps: build({ open: "done", submit: reported, record: reported, crank: "done", coupon: "done" }),
      now: `${closedSentence(input)} Open next period로 다음 기간을 엽니다.`,
    };
  }
  const pastDeadline = input.clock > input.reportDeadline;
  if (pastDeadline) {
    const reported: FlowStepState = input.hasOnTimeReport ? "done" : "skipped";
    return {
      steps: build({ open: "done", submit: reported, record: reported, crank: "current" }),
      now: input.hasOnTimeReport
        ? "기한이 지났습니다. Crank를 누르면 on-time 보고와 목표를 비교해 결과를 확정합니다. 누구나 누를 수 있습니다."
        : "기한까지 on-time 보고가 없습니다. Crank를 누르면 MissedAbsent로 확정되고 쿠폰이 오릅니다.",
    };
  }
  if (input.hasOnTimeReport) {
    return {
      steps: build({ open: "done", submit: "done", record: "done", crank: "current" }),
      now: "보고가 온체인에 기록됐습니다. 쿠폰은 아직 그대로입니다. 기다리는 동안 해시 대조(Auditor check)를 보여 줄 수 있고, 기한이 지나면 Crank를 누를 수 있습니다.",
    };
  }
  return {
    steps: build({ open: "done", submit: "current" }),
    now: "Submit met 또는 Submit miss로 이번 기간의 공급 데이터를 제출합니다. 기한 안에 들어가야 on-time입니다.",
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
    return met
      ? `Met. 쿠폰은 이미 ${stepped} bp이고 내려가지 않습니다`
      : `Missed. 쿠폰은 이미 ${stepped} bp이고 더 오르지 않습니다`;
  }
  return met ? `Met, 쿠폰 ${baseBps} bp 유지` : `Missed, 쿠폰 ${stepped} bp로 상승`;
}

function closedSentence(input: FlowInput): string {
  const period = `Period ${input.periodIndex}`;
  if (input.outcomeLabel === "Met") {
    return `${period}: 목표 달성(Met). 쿠폰은 ${input.currentRateBps} bp입니다.`;
  }
  if (input.outcomeLabel === "MissedAbsent") {
    return `${period}: 기한 내 보고 없음(MissedAbsent). 쿠폰은 ${input.currentRateBps} bp입니다.`;
  }
  return `${period}: 목표 초과(MissedAboveTarget). 쿠폰은 ${input.currentRateBps} bp입니다.`;
}

function build(states: Partial<Record<FlowStepId, FlowStepState>>): FlowStep[] {
  return ORDER.map((id) => ({ id, state: states[id] ?? "todo", ...LABELS[id] }));
}
