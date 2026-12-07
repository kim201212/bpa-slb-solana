/**
 * Where the demo is in its six steps, and what the presenter does next.
 * Pure: it reads the polled bond view and returns labels. No chain calls.
 */

export type FlowStepId = "open" | "submit" | "record" | "crank" | "coupon" | "pay";
export type FlowStepState = "done" | "current" | "todo" | "skipped";

export interface FlowStep {
  id: FlowStepId;
  state: FlowStepState;
  /** Korean name on the process line. */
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
  /** The cash leg. `null` on a bond with no settlement: the line then ends at the coupon rate. */
  cash: FlowCash | null;
}

export interface FlowCash {
  /** This period's coupon reached the investor. */
  couponPaid: boolean;
  /** What the unpaid coupon will pay, already formatted. `null` when nothing is due. */
  couponDueLabel: string | null;
  /** The period 이자 지급 pays next: the oldest cranked period still unpaid. `null` when nothing is due. */
  couponDuePeriod: number | null;
  /** The clock is at or past maturity. */
  matured: boolean;
  /** The investor's units were burned for the principal. */
  redeemed: boolean;
}

const OUTCOME_OPEN = 0;

const TITLES: Record<FlowStepId, string> = {
  open: "기간 개설",
  submit: "데이터 · 서명",
  record: "온체인 기록",
  crank: "기한 후 Crank",
  coupon: "쿠폰 확정",
  pay: "이자 지급",
};

const ORDER: FlowStepId[] = ["open", "submit", "record", "crank", "coupon", "pay"];

export function demoFlow(input: FlowInput | null): FlowView {
  if (input === null) {
    return {
      steps: build({ open: "current" }),
      now: "로컬 데모 시작을 누르면 채권이 발행되고, 첫 기간의 보고 기한 40초가 시작됩니다.",
    };
  }
  if (input.outcome !== OUTCOME_OPEN) {
    const reported: FlowStepState = input.hasOnTimeReport ? "done" : "skipped";
    const closed = { open: "done", submit: reported, record: reported, crank: "done", coupon: "done" } as const;
    if (input.cash === null) {
      return {
        steps: build({ ...closed, pay: "skipped" }),
        now: `${closedSentence(input)} 다음 기간 열기로 다음 기간을 엽니다.`,
      };
    }
    if (!input.cash.couponPaid && input.cash.redeemed) {
      // A period opened after the redemption: no units are left to earn a coupon.
      return {
        steps: build({ ...closed, pay: "skipped" }),
        now: `${closedSentence(input)} 원금을 상환해 남은 채권 단위가 없으므로 이 기간에는 지급할 이자가 없습니다.`,
      };
    }
    const duePeriod = input.cash.couponDuePeriod;
    if (!input.cash.couponPaid && duePeriod !== null && duePeriod !== input.periodIndex) {
      // An earlier period was skipped. The button pays that one first, at its own rate.
      const amount = input.cash.couponDueLabel === null ? "" : ` ${input.cash.couponDueLabel}`;
      return {
        steps: build({ ...closed, pay: "current" }),
        now: `${closedSentence(input)} 이자 지급을 누르면 아직 지급하지 않은 기간 ${duePeriod}의 이자${amount}부터 보냅니다. 한 번 더 누르면 이번 기간 이자를 보냅니다.`,
      };
    }
    if (!input.cash.couponPaid) {
      const amount = input.cash.couponDueLabel === null ? "를" : ` ${input.cash.couponDueLabel}을`;
      return {
        steps: build({ ...closed, pay: "current" }),
        now: `${closedSentence(input)} 이자 지급을 누르면 이 금리로 이번 기간 이자${amount} 투자자에게 보냅니다.`,
      };
    }
    return {
      steps: build({ ...closed, pay: "done" }),
      now: `${closedSentence(input)} 이자를 지급했습니다. ${afterCoupon(input.periodIndex, input.cash)}`,
    };
  }
  const pastDeadline = input.clock > input.reportDeadline;
  if (pastDeadline) {
    const reported: FlowStepState = input.hasOnTimeReport ? "done" : "skipped";
    return {
      steps: build({ open: "done", submit: reported, record: reported, crank: "current" }),
      now: input.hasOnTimeReport
        ? "기한이 지났습니다. Crank는 기한 내 보고와 목표를 비교해 기간을 확정합니다. 누구나 누를 수 있습니다."
        : "기한까지 기한 내 보고가 없습니다. Crank를 누르면 MissedAbsent로 확정되고 쿠폰이 오릅니다.",
    };
  }
  if (input.hasOnTimeReport) {
    return {
      steps: build({ open: "done", submit: "done", record: "done", crank: "current" }),
      now: "보고가 체인에 올라갔습니다. 쿠폰은 그대로입니다. 기다리는 동안 해시 대조를 보여 줄 수 있고, 기한이 지나면 Crank를 누를 수 있습니다.",
    };
  }
  return {
    steps: build({ open: "done", submit: "current" }),
    now: "달성 제출 또는 미달 제출로 이번 기간의 공급량을 보냅니다. 기한 전에 들어와야 기한 내 제출입니다.",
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
  const outcome = met ? "달성" : "미달";
  if (steppedUp) {
    return `${outcome}. 이미 올랐으므로 쿠폰은 다시 움직이지 않습니다. ${stepped} bp에 머뭅니다.`;
  }
  return met ? `${outcome}. 쿠폰은 ${baseBps} bp를 유지합니다.` : `${outcome}. 쿠폰이 ${stepped} bp로 오릅니다.`;
}

/** What comes after a paid coupon: the next period, or the principal at maturity. */
function afterCoupon(periodIndex: number, cash: FlowCash): string {
  if (cash.redeemed) {
    return "만기에 원금을 상환했고 채권 단위는 소각되었습니다.";
  }
  // The first period always leads to the second, so the demo shows both rates.
  if (periodIndex === 0) {
    return "다음 기간 열기로 다음 기간을 엽니다.";
  }
  if (cash.matured) {
    return "만기가 지났습니다. 만기 상환을 누르면 투자자가 채권 단위를 소각하고 원금을 받습니다.";
  }
  return "만기가 지나면 만기 상환을 누를 수 있습니다. 그 전에는 다음 기간 열기로 기간을 더 열 수 있습니다.";
}

function closedSentence(input: FlowInput): string {
  const period = `기간 ${input.periodIndex}`;
  const coupon = `쿠폰은 ${input.currentRateBps} bp입니다.`;
  if (input.outcomeLabel === "Met") {
    return `${period}은 목표를 달성했습니다. ${coupon}`;
  }
  if (input.outcomeLabel === "MissedAbsent") {
    return `${period}은 기한 내 보고가 없습니다(MissedAbsent). ${coupon}`;
  }
  return `${period}은 목표를 넘었습니다(MissedAboveTarget). ${coupon}`;
}

function build(states: Partial<Record<FlowStepId, FlowStepState>>): FlowStep[] {
  return ORDER.map((id) => ({ id, state: states[id] ?? "todo", title: TITLES[id] }));
}
