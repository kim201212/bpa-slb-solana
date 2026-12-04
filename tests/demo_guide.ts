import { assert } from "chai";
import { couponEffect, demoFlow, type FlowInput } from "../frontend/src/demoFlow";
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
  };
  const states = (input: FlowInput | null) => demoFlow(input).steps.map((step) => step.state);

  it("walks the five steps of a met period", () => {
    assert.deepEqual(
      demoFlow(null).steps.map((step) => step.title),
      ["기간 개설", "데이터 · 서명", "온체인 기록", "기한 후 Crank", "쿠폰 확정"],
    );
    assert.deepEqual(states(null), ["current", "todo", "todo", "todo", "todo"]);
    assert.include(demoFlow(null).now, "Start local demo");

    assert.deepEqual(states(open), ["done", "current", "todo", "todo", "todo"]);
    assert.include(demoFlow(open).now, "Submit met");

    const reported = { ...open, hasOnTimeReport: true };
    assert.deepEqual(states(reported), ["done", "done", "done", "current", "todo"]);
    assert.include(demoFlow(reported).now, "deadline passes");

    // At the deadline second the report is still on time and crank is still off.
    assert.include(demoFlow({ ...reported, clock: 140 }).now, "deadline passes");
    const past = { ...reported, clock: 141 };
    assert.deepEqual(states(past), ["done", "done", "done", "current", "todo"]);
    assert.include(demoFlow(past).now, "Crank compares");

    const closed = { ...past, outcome: 1, outcomeLabel: "Met" };
    assert.deepEqual(states(closed), ["done", "done", "done", "done", "done"]);
    assert.include(demoFlow(closed).now, "met the target");
    assert.include(demoFlow(closed).now, "500 bp");
    assert.include(demoFlow(closed).now, "Open next period");
  });

  it("marks the report steps skipped when the deadline passes with no on-time report", () => {
    const absent = { ...open, clock: 200 };
    assert.deepEqual(states(absent), ["done", "skipped", "skipped", "current", "todo"]);
    assert.include(demoFlow(absent).now, "MissedAbsent");

    const closed = { ...absent, outcome: 2, outcomeLabel: "MissedAbsent", currentRateBps: 525 };
    assert.deepEqual(states(closed), ["done", "skipped", "skipped", "done", "done"]);
    assert.include(demoFlow(closed).now, "525 bp");
  });

  it("says what a document does to the coupon, before and after the one step-up", () => {
    assert.equal(couponEffect(true, false, 500, 25), "Met. The coupon stays at 500 bp.");
    assert.equal(couponEffect(false, false, 500, 25), "Missed. The coupon steps up to 525 bp.");
    assert.include(couponEffect(true, true, 500, 25), "Already stepped, the coupon does not move again");
    assert.include(couponEffect(true, true, 500, 25), "525 bp");
    assert.include(couponEffect(false, true, 500, 25), "Already stepped, the coupon does not move again");
    assert.include(couponEffect(false, true, 500, 25), "525 bp");
  });
});
