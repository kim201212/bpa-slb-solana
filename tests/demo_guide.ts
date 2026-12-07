import { assert } from "chai";
import { couponEffect, demoFlow, type FlowCash, type FlowInput } from "../frontend/src/demoFlow";
import { demoDocument } from "../frontend/src/periodCommitment";
import { scaledToPercent, supplyBreakdown } from "../frontend/src/supplyBreakdown";
import { MET_ATTAINED_SCALED, MISS_ATTAINED_SCALED } from "../services/verifier/src/message";

describe("demo guide: supply rows", () => {
  it("shows the met document as 3,114 t non-clean of 100,000 t, the share the verifier signs", () => {
    const met = supplyBreakdown(demoDocument("met", 0));
    assert.isNotNull(met);
    assert.deepEqual(
      met!.rows.map((row) => [row.fuel, row.tonnes, row.clean]),
      [
        ["VLSFO", 2000, false],
        ["LNG", 1114, false],
        ["methanol", 96886, true],
      ],
    );
    assert.equal(met!.nonCleanTonnes, 3114);
    assert.equal(met!.totalTonnes, 100000);
    assert.equal(met!.attainedScaled, MET_ATTAINED_SCALED);
    assert.equal(scaledToPercent(met!.attainedScaled), "3.114");
  });

  it("shows the miss document at 6.228%, on any period", () => {
    for (const period of [0, 1, 4]) {
      const miss = supplyBreakdown(demoDocument("miss", period));
      assert.equal(miss!.nonCleanTonnes, 6228);
      assert.equal(miss!.attainedScaled, MISS_ATTAINED_SCALED);
    }
  });

  it("follows the document's clean set, and LNG is not clean by default", () => {
    const base = demoDocument("met", 0);
    const { clean_fuels: _unused, ...bare } = base;
    assert.equal(supplyBreakdown(bare)!.attainedScaled, 3_114_000);
    const withLng = supplyBreakdown({ ...bare, clean_fuels: ["LNG", "methanol"] });
    assert.equal(withLng!.attainedScaled, 2_000_000);
    assert.equal(withLng!.rows.find((row) => row.fuel === "LNG")!.clean, true);
  });

  it("rounds half away from zero and refuses what it cannot show", () => {
    const half = supplyBreakdown({
      supplies: [
        { fuel_type: "VLSFO", tonnes: "1" },
        { fuel_type: "methanol", tonnes: "199999999" },
      ],
    });
    // 1 / 200,000,000 = 0.0000005% = 0.5 scaled, which rounds up to 1.
    assert.equal(half!.attainedScaled, 1);
    assert.isNull(supplyBreakdown({ supplies: [] }));
    assert.isNull(supplyBreakdown({ supplies: [{ fuel_type: "VLSFO", tonnes: "1.5" }] }));
    assert.isNull(supplyBreakdown({ supplies: [{ fuel_type: "VLSFO", tonnes: "0" }] }));
    assert.isNull(supplyBreakdown({ supplies: [{ fuel_type: "VLSFO", tonnes: "1" }], clean_fuels: "LNG" }));
  });
});

describe("demo guide: flow", () => {
  const open: FlowInput = {
    periodIndex: 0,
    outcome: 0,
    outcomeLabel: "Open",
    clock: 100,
    reportDeadline: 140,
    hasOnTimeReport: false,
    currentRateBps: 500,
    cash: null,
  };
  const unpaid: FlowCash = {
    couponPaid: false,
    couponDueLabel: "50,000,000원",
    couponDuePeriod: 0,
    matured: false,
    redeemed: false,
  };
  const paid: FlowCash = { ...unpaid, couponPaid: true, couponDueLabel: null, couponDuePeriod: null };
  const states = (input: FlowInput | null) => demoFlow(input).steps.map((step) => step.state);

  it("walks the steps of a met period on a bond with no settlement", () => {
    assert.deepEqual(
      demoFlow(null).steps.map((step) => step.title),
      ["기간 개설", "데이터 · 서명", "온체인 기록", "기한 후 Crank", "쿠폰 확정", "이자 지급"],
    );
    assert.deepEqual(states(null), ["current", "todo", "todo", "todo", "todo", "todo"]);
    assert.include(demoFlow(null).now, "로컬 데모 시작");

    assert.deepEqual(states(open), ["done", "current", "todo", "todo", "todo", "todo"]);
    assert.include(demoFlow(open).now, "달성 제출");

    const reported = { ...open, hasOnTimeReport: true };
    assert.deepEqual(states(reported), ["done", "done", "done", "current", "todo", "todo"]);
    assert.include(demoFlow(reported).now, "기한이 지나면");

    // At the deadline second the report is still on time and crank is still off.
    assert.include(demoFlow({ ...reported, clock: 140 }).now, "기한이 지나면");
    const past = { ...reported, clock: 141 };
    assert.deepEqual(states(past), ["done", "done", "done", "current", "todo", "todo"]);
    assert.include(demoFlow(past).now, "Crank는");

    const closed = { ...past, outcome: 1, outcomeLabel: "Met" };
    // No settlement account: the line ends at the rate and the payment step is skipped.
    assert.deepEqual(states(closed), ["done", "done", "done", "done", "done", "skipped"]);
    assert.include(demoFlow(closed).now, "목표를 달성");
    assert.include(demoFlow(closed).now, "500 bp");
    assert.include(demoFlow(closed).now, "다음 기간 열기");
  });

  it("pays the coupon after the crank, then opens the next period", () => {
    const cranked = { ...open, clock: 141, hasOnTimeReport: true, outcome: 1, outcomeLabel: "Met" };

    const due = { ...cranked, cash: unpaid };
    assert.deepEqual(states(due), ["done", "done", "done", "done", "done", "current"]);
    assert.include(demoFlow(due).now, "이자 지급을 누르면");
    assert.include(demoFlow(due).now, "이자 50,000,000원을 투자자에게");
    // Without an amount the sentence still reads.
    assert.include(
      demoFlow({ ...cranked, cash: { ...unpaid, couponDueLabel: null } }).now,
      "이번 기간 이자를 투자자에게",
    );

    const settled = { ...cranked, cash: paid };
    assert.deepEqual(states(settled), ["done", "done", "done", "done", "done", "done"]);
    assert.include(demoFlow(settled).now, "이자를 지급했습니다");
    assert.include(demoFlow(settled).now, "다음 기간 열기");
    // Period 0 leads to period 1 even when the maturity has already passed.
    const late = demoFlow({ ...cranked, cash: { ...paid, matured: true } }).now;
    assert.include(late, "다음 기간 열기");
    assert.notInclude(late, "만기 상환");
  });

  it("leads the second period to the principal at maturity", () => {
    const second = {
      ...open,
      periodIndex: 1,
      clock: 141,
      hasOnTimeReport: true,
      outcome: 3,
      outcomeLabel: "MissedAboveTarget",
      currentRateBps: 525,
    };
    const waiting = demoFlow({ ...second, cash: paid }).now;
    assert.include(waiting, "525 bp");
    assert.include(waiting, "만기가 지나면 만기 상환");

    const matured = demoFlow({ ...second, cash: { ...paid, matured: true } }).now;
    assert.include(matured, "만기가 지났습니다. 만기 상환을 누르면");

    const redeemed = demoFlow({ ...second, cash: { ...paid, matured: true, redeemed: true } });
    assert.include(redeemed.now, "원금을 상환했고 채권 단위는 소각되었습니다");

    // Period 0 was skipped: the button pays it first, and the sentence says so.
    const skipped = demoFlow({ ...second, cash: unpaid }).now;
    assert.include(skipped, "아직 지급하지 않은 기간 0의 이자 50,000,000원부터");
    assert.notInclude(skipped, "이 금리로");

    // A period opened after the redemption has no units to pay, so the page asks for no coupon.
    const after = demoFlow({
      ...second,
      periodIndex: 2,
      cash: { couponPaid: false, couponDueLabel: null, couponDuePeriod: null, matured: true, redeemed: true },
    });
    assert.include(after.now, "이 기간에는 지급할 이자가 없습니다");
    assert.notInclude(after.now, "이자 지급을 누르면");
    assert.equal(after.steps[5].state, "skipped");
    assert.deepEqual(
      redeemed.steps.map((step) => step.state),
      ["done", "done", "done", "done", "done", "done"],
    );
  });

  it("marks the report steps skipped when the deadline passes with no on-time report", () => {
    const absent = { ...open, clock: 200 };
    assert.deepEqual(states(absent), ["done", "skipped", "skipped", "current", "todo", "todo"]);
    assert.include(demoFlow(absent).now, "MissedAbsent");

    const closed = { ...absent, outcome: 2, outcomeLabel: "MissedAbsent", currentRateBps: 525 };
    assert.deepEqual(states(closed), ["done", "skipped", "skipped", "done", "done", "skipped"]);
    assert.include(demoFlow(closed).now, "525 bp");
    // With a settlement, a period nobody reported still pays its coupon, at the stepped rate.
    assert.deepEqual(states({ ...closed, cash: unpaid }), ["done", "skipped", "skipped", "done", "done", "current"]);
  });

  it("says what a document does to the coupon, before and after the one step-up", () => {
    assert.equal(couponEffect(true, false, 500, 25), "달성. 쿠폰은 500 bp를 유지합니다.");
    assert.equal(couponEffect(false, false, 500, 25), "미달. 쿠폰이 525 bp로 오릅니다.");
    assert.include(couponEffect(true, true, 500, 25), "이미 올랐으므로 쿠폰은 다시 움직이지 않습니다");
    assert.include(couponEffect(true, true, 500, 25), "525 bp");
    assert.include(couponEffect(false, true, 500, 25), "이미 올랐으므로 쿠폰은 다시 움직이지 않습니다");
    assert.include(couponEffect(false, true, 500, 25), "525 bp");
  });
});
