import * as fs from "fs";
import * as path from "path";
import { assert } from "chai";
import {
  couponEffect,
  couponEffectLabel,
  demoFlow,
  type FlowCash,
  type FlowInput,
} from "../frontend/src/demoFlow";
import { demoDocument } from "../frontend/src/periodCommitment";
import { scaledToPercent, supplyBreakdown } from "../frontend/src/supplyBreakdown";
import { MET_ATTAINED_SCALED, MISS_ATTAINED_SCALED } from "../services/verifier/src/message";

const ROOT = path.join(__dirname, "..");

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
    clock: 100,
    reportDeadline: 140,
    hasOnTimeReport: false,
    audited: false,
    cash: null,
  };
  const unpaid: FlowCash = {
    couponPaid: false,
    couponDuePeriod: 0,
    matured: false,
    redeemed: false,
  };
  const paid: FlowCash = { ...unpaid, couponPaid: true, couponDuePeriod: null };
  const states = (input: FlowInput | null) => demoFlow(input).steps.map((step) => step.state);
  const titles = (input: FlowInput | null) => demoFlow(input).steps.map((step) => step.title);

  it("walks the six steps of a met period on a bond with no settlement", () => {
    assert.deepEqual(titles(null), ["시작", "보고", "감사", "기간 확정", "이자 지급", "다음 기간"]);
    assert.deepEqual(
      demoFlow(null).steps.map((step) => step.id),
      ["start", "report", "audit", "crank", "coupon", "close"],
    );
    assert.deepEqual(states(null), ["current", "todo", "todo", "todo", "todo", "todo"]);
    assert.equal(demoFlow(null).current, "start");
    assert.isNull(demoFlow(null).wait);

    assert.deepEqual(states(open), ["done", "current", "todo", "todo", "todo", "todo"]);
    assert.equal(demoFlow(open).current, "report");

    // The report is in and the deadline is ahead: the hash check fits in the wait.
    const reported = { ...open, hasOnTimeReport: true };
    assert.deepEqual(states(reported), ["done", "done", "current", "todo", "todo", "todo"]);
    assert.equal(demoFlow(reported).current, "audit");
    assert.equal(demoFlow(reported).wait, "deadline");

    // After the check the flow waits at Crank, still on the deadline.
    const audited = { ...reported, audited: true };
    assert.deepEqual(states(audited), ["done", "done", "done", "current", "todo", "todo"]);
    assert.equal(demoFlow(audited).current, "crank");
    assert.equal(demoFlow(audited).wait, "deadline");

    // At the deadline second the report is still on time and crank is still off.
    assert.equal(demoFlow({ ...audited, clock: 140 }).wait, "deadline");
    const past = { ...audited, clock: 141 };
    assert.deepEqual(states(past), ["done", "done", "done", "current", "todo", "todo"]);
    assert.isNull(demoFlow(past).wait);
    // A presenter who skipped the check is taken to Crank when the deadline passes.
    assert.deepEqual(states({ ...reported, clock: 141 }), ["done", "done", "skipped", "current", "todo", "todo"]);
    assert.equal(demoFlow({ ...reported, clock: 141 }).current, "crank");

    const closed = { ...past, outcome: 1 };
    // No settlement account: the coupon step is skipped and the flow opens the next period.
    assert.deepEqual(states(closed), ["done", "done", "done", "done", "skipped", "current"]);
    assert.equal(demoFlow(closed).current, "close");
    assert.equal(demoFlow(closed).closeAction, "next");
    assert.isFalse(demoFlow(closed).finished);
  });

  it("pays the coupon after the crank, then opens the next period", () => {
    const cranked = { ...open, clock: 141, hasOnTimeReport: true, audited: true, outcome: 1 };

    const due = { ...cranked, cash: unpaid };
    assert.deepEqual(states(due), ["done", "done", "done", "done", "current", "todo"]);
    assert.equal(demoFlow(due).current, "coupon");

    const settled = { ...cranked, cash: paid };
    assert.deepEqual(states(settled), ["done", "done", "done", "done", "done", "current"]);
    assert.equal(demoFlow(settled).current, "close");
    assert.equal(demoFlow(settled).closeAction, "next");
    assert.equal(demoFlow(settled).steps[5].title, "다음 기간");
    // Period 0 leads to period 1 even when the maturity has already passed.
    const late = demoFlow({ ...cranked, cash: { ...paid, matured: true } });
    assert.equal(late.closeAction, "next");
    assert.isNull(late.wait);
  });

  it("leads the second period to a third, so a coupon is paid at the stepped rate", () => {
    const second = demoFlow({ ...open, periodIndex: 1, clock: 141, hasOnTimeReport: true, outcome: 3, cash: paid });
    assert.equal(second.closeAction, "next");
    assert.equal(second.steps[5].title, "다음 기간");
    assert.equal(second.current, "close");
    assert.isNull(second.wait);
  });

  it("leads the third period to the principal at maturity", () => {
    const second = {
      ...open,
      periodIndex: 2,
      clock: 141,
      hasOnTimeReport: true,
      outcome: 3,
    };
    const waiting = demoFlow({ ...second, cash: paid });
    assert.equal(waiting.closeAction, "redeem");
    assert.equal(waiting.steps[5].title, "만기 상환");
    assert.equal(waiting.current, "close");
    assert.equal(waiting.wait, "maturity");
    assert.isFalse(waiting.finished);

    const matured = demoFlow({ ...second, cash: { ...paid, matured: true } });
    assert.equal(matured.current, "close");
    assert.isNull(matured.wait);

    const redeemed = demoFlow({ ...second, cash: { ...paid, matured: true, redeemed: true } });
    assert.isTrue(redeemed.finished);
    assert.deepEqual(
      redeemed.steps.map((step) => step.state),
      ["done", "done", "skipped", "done", "done", "done"],
    );

    // Period 0 was skipped: the coupon step is current until the oldest period is paid.
    const skipped = demoFlow({ ...second, cash: unpaid });
    assert.equal(skipped.current, "coupon");
    assert.equal(skipped.steps[4].state, "current");

    // A period opened after the redemption has no units to pay, so the flow asks for no coupon.
    const after = demoFlow({
      ...second,
      periodIndex: 2,
      cash: { couponPaid: false, couponDuePeriod: null, matured: true, redeemed: true },
    });
    assert.equal(after.steps[4].state, "skipped");
    assert.isTrue(after.finished);
    assert.notEqual(after.current, "coupon");
  });

  it("marks the report steps skipped when the deadline passes with no on-time report", () => {
    const absent = { ...open, clock: 200 };
    assert.deepEqual(states(absent), ["done", "skipped", "skipped", "current", "todo", "todo"]);
    assert.equal(demoFlow(absent).current, "crank");
    assert.isNull(demoFlow(absent).wait);

    const closed = { ...absent, outcome: 2 };
    assert.deepEqual(states(closed), ["done", "skipped", "skipped", "done", "skipped", "current"]);
    // With a settlement, a period nobody reported still pays its coupon, at the stepped rate.
    assert.deepEqual(states({ ...closed, cash: unpaid }), ["done", "skipped", "skipped", "done", "current", "todo"]);
  });

  it("says what a share does to the coupon, before and after the one step-up", () => {
    assert.deepEqual(couponEffect(true, false, 500, 25), { met: true, fromBps: 500, toBps: 500 });
    assert.deepEqual(couponEffect(false, false, 500, 25), { met: false, fromBps: 500, toBps: 525 });
    // Already stepped: a met or a missed period leaves it at 525.
    assert.deepEqual(couponEffect(true, true, 500, 25), { met: true, fromBps: 525, toBps: 525 });
    assert.deepEqual(couponEffect(false, true, 500, 25), { met: false, fromBps: 525, toBps: 525 });

    assert.equal(couponEffectLabel(couponEffect(true, false, 500, 25)), "달성 · 500 bp 유지");
    assert.equal(couponEffectLabel(couponEffect(false, false, 500, 25)), "미달 · 다음 기간부터 525 bp");
    assert.equal(couponEffectLabel(couponEffect(true, true, 500, 25)), "달성 · 525 bp 유지");
    assert.equal(couponEffectLabel(couponEffect(false, true, 500, 25)), "미달 · 525 bp 유지");
  });

  it("keeps one step on screen, with its transactions and a way forward", () => {
    const app = fs.readFileSync(path.join(ROOT, "frontend/src/App.tsx"), "utf8");
    const steps = fs.readFileSync(path.join(ROOT, "frontend/src/Steps.tsx"), "utf8");
    const ledger = fs.readFileSync(path.join(ROOT, "frontend/src/Ledger.tsx"), "utf8");
    // The rail marks the step on screen, and each step is a real button.
    assert.include(steps, 'aria-current={step.id === shown ? "step" : undefined}');
    assert.include(steps, 'className="rail-button"');
    // After a click the page stays on that step. A new period goes to its first one.
    assert.include(app, 'setPinned(next !== undefined && id !== "next" ? step : null)');
    assert.include(app, '{behind ? "다음" : "현재 단계"}: {titles[flow.current]}');
    // Every transaction a click sends reaches the log, and the log is on every step.
    assert.include(app, "record({ label, signature, layer: \"l1\" })");
    assert.include(app, "<TxLog entries={txs} />");
    assert.include(ledger, 'aria-label={`${name} 복사`}');
    // A wait is a countdown on the step that waits.
    assert.include(steps, '<Countdown id="crank-wait" label="보고 기한까지"');
    assert.include(steps, '<Countdown id="maturity-wait" label="만기까지"');
  });
});
