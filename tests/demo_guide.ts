import * as fs from "fs";
import * as path from "path";
import { assert } from "chai";
import {
  annualPercent,
  couponEffect,
  couponEffectLabel,
  demoFlow,
  flowTitles,
  type FlowCash,
  type FlowInput,
} from "../frontend/src/demoFlow";
import {
  couponGroups,
  paidTotal,
  periodPercent,
  quarterInYear,
  quarterName,
  quarterRange,
  scheduleCells,
  type ScheduleInput,
} from "../frontend/src/bondTerms";
import { auditFigures, auditStanding } from "../frontend/src/observation";
import { demoDocument } from "../frontend/src/periodCommitment";
import { buildTimeline, isMissOutcome, outcomeLabel } from "../frontend/src/timelineModel";
import { scaledToPercent, supplyBreakdown } from "../frontend/src/supplyBreakdown";
import { MET_ATTAINED_SCALED, MISS_ATTAINED_SCALED } from "../services/verifier/src/message";

const ROOT = path.join(__dirname, "..");

describe("demo guide: coupon schedule", () => {
  // 1,000 units of face 1,000,000, paid four times a year, as the program computes it.
  const perUnit = (rateBps: number) => Math.floor((1_000_000 * rateBps) / (10_000 * 4));
  const base: ScheduleInput = {
    totalPeriods: 20,
    observationPeriod: 11,
    baseRateBps: 500,
    currentRateBps: 500,
    observationClosed: false,
    units: 1_000,
    coupons: [],
    paidCount: 0,
    perUnit,
  };
  const paid = (from: number, to: number, rateBps: number) =>
    Array.from({ length: to - from + 1 }, (_, offset) => ({
      periodIndex: from + offset,
      rateBps,
      perUnit: perUnit(rateBps),
      amount: perUnit(rateBps) * 1_000,
    }));

  it("names quarters from one and states the quarterly rate", () => {
    assert.equal(quarterName(11), "12분기");
    assert.equal(quarterRange(0, 10), "1~11분기");
    assert.equal(quarterRange(11, 11), "12분기");
    assert.equal(quarterInYear(11, 4), "3년차 말");
    assert.equal(quarterInYear(9, 4), "3년차 2분기");
    assert.equal(periodPercent(500, 4), "1.25%");
    assert.equal(periodPercent(525, 4), "1.3125%");
    assert.equal(periodPercent(400, 4), "1.00%");
  });

  it("leaves the quarters after the KPI quarter without a rate until it is closed", () => {
    const cells = scheduleCells(base);
    assert.lengthOf(cells, 20);
    assert.deepEqual(cells.filter((cell) => cell.observation).map((cell) => cell.index), [11]);
    assert.equal(cells[11].amount, 12_500_000);
    assert.isNull(cells[12].rateBps);
    assert.isNull(cells[12].amount);
    assert.equal(paidTotal(cells), 0);
  });

  it("counts confirmed coupons the polled view has not caught up with", () => {
    const cells = scheduleCells({ ...base, coupons: paid(0, 1, 500), paidCount: 4 });
    assert.deepEqual(cells.filter((cell) => cell.paid).map((cell) => cell.index), [0, 1, 2, 3]);
    assert.equal(paidTotal(cells), 50_000_000);
    assert.deepEqual(
      couponGroups(cells.slice(0, 11)).map((group) => [group.first, group.last, group.paid, group.total]),
      [
        [0, 3, true, 50_000_000],
        [4, 10, false, 87_500_000],
      ],
    );
  });

  it("pays the missed quarter at the base rate and steps the next eight: 255,000,000", () => {
    const cells = scheduleCells({
      ...base,
      currentRateBps: 525,
      observationClosed: true,
      coupons: [...paid(0, 11, 500), ...paid(12, 19, 525)],
      paidCount: 20,
    });
    assert.equal(paidTotal(cells), 255_000_000);
    assert.isFalse(cells[11].stepped);
    assert.isTrue(cells[12].stepped);
    assert.deepEqual(
      couponGroups(cells.slice(11)).map((group) => [group.first, group.last, group.count, group.amount, group.total]),
      [
        [11, 11, 1, 12_500_000, 12_500_000],
        [12, 19, 8, 13_125_000, 105_000_000],
      ],
    );
    // Before the second coupon run, the stepped quarters already show what they will pay.
    const due = scheduleCells({ ...base, currentRateBps: 525, observationClosed: true, coupons: paid(0, 10, 500), paidCount: 11 });
    assert.deepEqual([due[11].amount, due[12].amount, due[12].paid], [12_500_000, 13_125_000, false]);
  });

  it("keeps 250,000,000 when the KPI is met", () => {
    const cells = scheduleCells({ ...base, observationClosed: true, coupons: paid(0, 19, 500), paidCount: 20 });
    assert.equal(paidTotal(cells), 250_000_000);
    assert.isFalse(cells.some((cell) => cell.stepped));
    assert.lengthOf(couponGroups(cells), 1);
  });
});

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
  // Twenty quarters. The twelfth, index 11, is the observation quarter.
  const first: FlowInput = {
    periodIndex: 0,
    outcome: 0,
    clock: 100,
    reportDeadline: 0,
    hasOnTimeReport: false,
    auditRequired: false,
    audited: false,
    crankBlock: null,
    totalPeriods: 20,
    observationPeriod: 11,
    observationOutcome: null,
    cash: { couponsPaid: 0, matured: false, redeemed: false },
  };
  const observing: FlowInput = {
    ...first,
    periodIndex: 11,
    reportDeadline: 140,
    cash: { couponsPaid: 11, matured: false, redeemed: false },
  };
  const paidUp: FlowCash = { couponsPaid: 20, matured: false, redeemed: false };
  const states = (input: FlowInput | null) => demoFlow(input).steps.map((step) => step.state);
  const titles = (input: FlowInput | null) => demoFlow(input).steps.map((step) => step.title);

  it("names seven steps after the schedule", () => {
    const names = ["발행", "1~11분기 이자", "KPI 보고", "감사", "KPI 확정", "12~20분기 이자", "만기 상환"];
    assert.deepEqual(titles(null), names);
    assert.deepEqual(titles(first), names);
    assert.deepEqual(
      demoFlow(null).steps.map((step) => step.id),
      ["start", "early", "report", "audit", "crank", "late", "close"],
    );
    assert.deepEqual(flowTitles(8, 4).early, "1~4분기 이자");
    assert.deepEqual(flowTitles(8, 4).late, "5~8분기 이자");
    assert.deepEqual(flowTitles(8, 7).late, "8분기 이자");
  });

  it("starts with the issue, then pays the quarters before the observation quarter", () => {
    assert.deepEqual(states(null), ["current", "todo", "todo", "todo", "todo", "todo", "todo"]);
    assert.equal(demoFlow(null).current, "start");
    assert.isNull(demoFlow(null).wait);

    assert.deepEqual(states(first), ["done", "current", "todo", "todo", "todo", "todo", "todo"]);
    assert.equal(demoFlow(first).current, "early");
    // Issuance that stopped before settlement stays on the start step, so the same button can resume.
    const unfinished = { ...first, cash: null };
    assert.equal(demoFlow(unfinished).current, "start");
    assert.equal(demoFlow(unfinished).steps[0].state, "current");
    // Part of the way through, the same step goes on.
    const midway = { ...first, periodIndex: 6, cash: { couponsPaid: 6, matured: false, redeemed: false } };
    assert.equal(demoFlow(midway).current, "early");
    assert.isNull(demoFlow(midway).wait);
  });

  it("walks the observation quarter of a bond with no audit policy: report, check in the wait, crank", () => {
    assert.deepEqual(states(observing), ["done", "done", "current", "todo", "todo", "todo", "todo"]);
    assert.equal(demoFlow(observing).current, "report");

    // The report is in and the deadline is ahead: the hash check fits in the wait.
    const reported = { ...observing, hasOnTimeReport: true };
    assert.deepEqual(states(reported), ["done", "done", "done", "current", "todo", "todo", "todo"]);
    assert.equal(demoFlow(reported).current, "audit");
    assert.equal(demoFlow(reported).wait, "deadline");
    assert.isFalse(demoFlow(reported).provisional);

    // Nothing holds the crank on such a bond: the deadline takes the flow there, past the check.
    assert.deepEqual(
      states({ ...reported, clock: 141 }),
      ["done", "done", "done", "skipped", "current", "todo", "todo"],
    );
    assert.isNull(demoFlow({ ...reported, clock: 141 }).wait);
  });

  it("holds the flow on the audit until a verdict on the current report is on chain", () => {
    const policy = { ...observing, auditRequired: true };
    // No report yet: the report is the step, as on any bond.
    assert.equal(demoFlow(policy).current, "report");

    const reported: FlowInput = { ...policy, hasOnTimeReport: true, crankBlock: "audit-pending" };
    assert.deepEqual(states(reported), ["done", "done", "done", "current", "todo", "todo", "todo"]);
    assert.equal(demoFlow(reported).current, "audit");
    // The verdict can be sent before the deadline, so the step waits on no clock.
    assert.isNull(demoFlow(reported).wait);
    // The deadline does not move the flow past the audit: the chain would refuse the crank.
    const late = { ...reported, clock: 141 };
    assert.deepEqual(states(late), ["done", "done", "done", "current", "todo", "todo", "todo"]);
    assert.equal(demoFlow(late).current, "audit");
    // A replaced report leaves the verdict stale, which is no audit.
    assert.equal(demoFlow({ ...late, audited: false }).current, "audit");

    // A match: the flow waits at the crank for the deadline, then the crank can be pressed.
    const matched: FlowInput = { ...reported, audited: true, crankBlock: null };
    assert.deepEqual(states(matched), ["done", "done", "done", "done", "current", "todo", "todo"]);
    assert.equal(demoFlow(matched).wait, "deadline");
    // At the deadline second the report is still on time and the crank is still off.
    assert.equal(demoFlow({ ...matched, clock: 140 }).wait, "deadline");
    assert.isNull(demoFlow({ ...matched, clock: 141 }).wait);
    assert.isFalse(demoFlow({ ...matched, clock: 141 }).provisional);
  });

  it("makes a mismatch with no ruling a provisional miss on the crank step", () => {
    const disputed: FlowInput = {
      ...observing,
      auditRequired: true,
      hasOnTimeReport: true,
      audited: true,
      crankBlock: "audit-disputed",
    };
    assert.deepEqual(states(disputed), ["done", "done", "done", "done", "current", "todo", "todo"]);
    assert.equal(demoFlow(disputed).current, "crank");
    assert.isTrue(demoFlow(disputed).provisional);
    // The ruling is only accepted after the report deadline.
    assert.equal(demoFlow(disputed).wait, "deadline");
    const past = demoFlow({ ...disputed, clock: 141 });
    assert.isNull(past.wait);
    assert.isTrue(past.provisional);
    // After the ruling the crank is the next thing to press.
    const ruled = demoFlow({ ...disputed, clock: 141, crankBlock: null });
    assert.equal(ruled.current, "crank");
    assert.isFalse(ruled.provisional);

    // The audit window ran out with no verdict: the crank closes it as a miss, and the audit was passed over.
    assert.deepEqual(
      states({ ...disputed, clock: 9_999, audited: false, crankBlock: null }),
      ["done", "done", "done", "skipped", "current", "todo", "todo"],
    );
  });

  it("reads the audit standing and its two figures from the chain", () => {
    assert.equal(auditStanding(null), "none");
    assert.equal(auditStanding({ verdict: "match", resolution: "none", fresh: false }), "stale");
    assert.equal(auditStanding({ verdict: "match", resolution: "none", fresh: true }), "match");
    assert.equal(auditStanding({ verdict: "mismatch", resolution: "none", fresh: true }), "disputed");
    assert.equal(auditStanding({ verdict: "mismatch", resolution: "upheld", fresh: true }), "upheld");
    assert.equal(auditStanding({ verdict: "mismatch", resolution: "overturned", fresh: true }), "overturned");

    assert.equal(
      auditFigures({ reportedScaled: MET_ATTAINED_SCALED, recomputedScaled: MISS_ATTAINED_SCALED }),
      "보고 3.114% ≠ 감사 재계산 6.228%",
    );
    assert.equal(
      auditFigures({ reportedScaled: MET_ATTAINED_SCALED, recomputedScaled: MET_ATTAINED_SCALED }),
      "보고 3.114% = 감사 재계산 3.114%",
    );
    // A document that does not hash to the report gives no figure to set beside it.
    assert.equal(auditFigures({ reportedScaled: MET_ATTAINED_SCALED, recomputedScaled: 0 }), "보고 3.114% · 감사 재계산 수치 없음");
  });

  it("counts a report with no audit and an upheld mismatch as misses", () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(isMissOutcome), [false, true, true, false, true, true]);
    assert.isFalse(isMissOutcome(null));
    assert.equal(outcomeLabel(5), "MissedUnaudited");
    assert.equal(outcomeLabel(6), "MissedAuditMismatch");
    const snapshot = (outcome: number, rateAfterBps: number) => ({
      index: 0,
      targetScaled: 5_000_000,
      outcome,
      rateAfterBps,
      crankedAt: 1,
      onTimeAttainedScaled: MET_ATTAINED_SCALED,
      commitment: new Uint8Array(32),
      liveOnTimeAttainedScaled: null,
      liveLateAttainedScaled: null,
    });
    for (const outcome of [5, 6]) {
      const row = buildTimeline(500, 1, [snapshot(outcome, 525)]).rows[0];
      assert.equal(row.metOrMissed, "missed", `outcome ${outcome}`);
      assert.equal(row.rateAfterBps, 525);
    }
  });

  it("marks the report steps skipped when the deadline passes with no on-time report", () => {
    const absent = { ...observing, clock: 200 };
    assert.deepEqual(states(absent), ["done", "done", "skipped", "skipped", "current", "todo", "todo"]);
    assert.equal(demoFlow(absent).current, "crank");
    assert.isNull(demoFlow(absent).wait);
    // Closed as MissedAbsent: the report step stays skipped behind the flow.
    assert.deepEqual(
      states({ ...absent, outcome: 2 }),
      ["done", "done", "skipped", "skipped", "done", "current", "todo"],
    );
    assert.deepEqual(
      states({ ...absent, periodIndex: 15, outcome: 4, observationOutcome: 2 }),
      ["done", "done", "skipped", "skipped", "done", "current", "todo"],
    );
  });

  it("pays the observation quarter and the rest, then waits for maturity and redeems", () => {
    const cranked = { ...observing, clock: 141, hasOnTimeReport: true, auditRequired: true, audited: true, outcome: 6 };
    assert.deepEqual(states(cranked), ["done", "done", "done", "done", "done", "current", "todo"]);
    assert.equal(demoFlow(cranked).current, "late");
    assert.isNull(demoFlow(cranked).wait);

    // Later quarters keep the audit mark and read the observation outcome.
    const later = {
      ...cranked,
      periodIndex: 16,
      outcome: 4,
      hasOnTimeReport: false,
      observationOutcome: 6,
      cash: { couponsPaid: 16, matured: false, redeemed: false },
    };
    assert.deepEqual(states(later), ["done", "done", "done", "done", "done", "current", "todo"]);
    // The last quarter is closed and its coupon is still out.
    const lastUnpaid = { ...later, periodIndex: 19, cash: { couponsPaid: 19, matured: true, redeemed: false } };
    assert.equal(demoFlow(lastUnpaid).current, "late");

    const waiting = demoFlow({ ...later, periodIndex: 19, cash: paidUp });
    assert.equal(waiting.current, "close");
    assert.equal(waiting.wait, "maturity");
    assert.isFalse(waiting.finished);

    const matured = demoFlow({ ...later, periodIndex: 19, cash: { ...paidUp, matured: true } });
    assert.equal(matured.current, "close");
    assert.isNull(matured.wait);

    const redeemed = demoFlow({ ...later, periodIndex: 19, cash: { ...paidUp, matured: true, redeemed: true } });
    assert.isTrue(redeemed.finished);
    assert.deepEqual(
      redeemed.steps.map((step) => step.state),
      ["done", "done", "done", "done", "done", "done", "done"],
    );
  });

  it("says what a share does to the coupon, before and after the one step-up", () => {
    assert.deepEqual(couponEffect(true, false, 500, 25), { met: true, fromBps: 500, toBps: 500 });
    assert.deepEqual(couponEffect(false, false, 500, 25), { met: false, fromBps: 500, toBps: 525 });
    // Already stepped: a met or a missed period leaves it at 525.
    assert.deepEqual(couponEffect(true, true, 500, 25), { met: true, fromBps: 525, toBps: 525 });
    assert.deepEqual(couponEffect(false, true, 500, 25), { met: false, fromBps: 525, toBps: 525 });

    assert.equal(annualPercent(500), "연 5.00%");
    assert.equal(annualPercent(525), "연 5.25%");
    assert.equal(couponEffectLabel(couponEffect(true, false, 500, 25)), "달성 · 연 5.00% 유지");
    assert.equal(couponEffectLabel(couponEffect(false, false, 500, 25)), "미달 · 다음 분기부터 연 5.25%");
    assert.equal(couponEffectLabel(couponEffect(true, true, 500, 25)), "달성 · 연 5.25% 유지");
    assert.equal(couponEffectLabel(couponEffect(false, true, 500, 25)), "미달 · 연 5.25% 유지");
  });

  it("keeps one step on screen, with its transactions and a way forward", () => {
    const app = fs.readFileSync(path.join(ROOT, "frontend/src/App.tsx"), "utf8");
    const steps = fs.readFileSync(path.join(ROOT, "frontend/src/Steps.tsx"), "utf8");
    const ledger = fs.readFileSync(path.join(ROOT, "frontend/src/Ledger.tsx"), "utf8");
    // The rail marks the step on screen, and each step is a real button.
    assert.include(steps, 'aria-current={step.id === shown ? "step" : undefined}');
    assert.include(steps, 'className="rail-button"');
    // After a click the page stays on that step. The first coupon run ends with the
    // report window already open, so that one click follows the flow to the report.
    assert.include(app, 'setPinned(next !== undefined && id !== "early" ? step : null)');
    // Both coupon steps are one click on payQuarters, which reports one transaction per quarter.
    assert.equal(app.split("payQuarters(await openDemoConnection(), report)").length - 1, 2);
    assert.include(app, "period: tx.actsOn ?? quarter");
    // The suggested report is the miss.
    assert.match(app, /case "report":[\s\S]{0,80}return "miss";/);
    // The audit mark is the chain's, so a reload keeps it. Nothing in the tab remembers a hash check.
    assert.notInclude(app, "auditedReport");
    assert.include(app, "audited: view.audit !== null && view.audit.fresh");
    assert.include(app, "crankBlock: view.crankBlock");
    // The verdict and the ruling go through the same runner as every other click, on the quarter on screen.
    assert.include(app, 'run("audit", "audit", "submit_audit"');
    assert.include(app, 'run(uphold ? "uphold" : "overturn", "crank", "resolve_audit"');
    assert.include(app, 'step === "report" || step === "audit" || step === "crank"');
    // With a mismatch and no ruling, the ruling is the filled button, not the crank.
    assert.include(app, 'return flow.provisional ? "uphold" : "crank";');
    const panel = fs.readFileSync(path.join(ROOT, "frontend/src/AuditorPanel.tsx"), "utf8");
    assert.notInclude(panel, "onAudited");
    assert.include(panel, "감사 결과 제출 · ");
    assert.include(panel, "재감사 필요");
    assert.include(panel, "<TxList entries={txs} />");
    // A provisional miss is said in words on both halves, and the two rulings wait for the deadline.
    for (const text of ["잠정 미달", "감사 대기", "감사 인정 · 미달 확정", "감사 기각 · 보고 수치로 판정", "감사 불일치 인정", "감사 불일치 기각", "감사 일치"]) {
      assert.include(steps, text);
    }
    assert.equal(steps.split("disabled={busy || !pastDeadline}").length - 1, 2);
    assert.include(steps, 'export const AUDITOR_ROLE = "회계법인·채권평가사 역할";');
    assert.include(steps, 'export const RESOLVER_ROLE = "사채관리회사 역할";');
    const stage = fs.readFileSync(path.join(ROOT, "frontend/src/StagePane.tsx"), "utf8");
    assert.include(stage, '{ tone: "provisional", word: "잠정 미달", note: "확정 대기" }');
    assert.include(stage, '{ tone: "none", word: "감사 대기", note: "확정 전" }');
    assert.include(app, '{behind ? "다음" : "현재 단계"}: {titles[flow.current]}');
    // Every transaction a click sends reaches the log, and the log is on every step.
    assert.include(app, "record({ label, signature, layer: \"l1\" })");
    assert.include(app, "<TxLog entries={txs} />");
    assert.include(ledger, 'aria-label={`${name} 복사`}');
    // A wait is a countdown on the step that waits.
    assert.include(steps, '<Countdown id="crank-wait" label="보고 기한까지"');
    assert.include(steps, '<Countdown id="maturity-wait" label="만기까지"');
  });

  it("issues the next bond for a second run, on the same validator", () => {
    const chain = fs.readFileSync(path.join(ROOT, "frontend/src/chain.ts"), "utf8");
    const app = fs.readFileSync(path.join(ROOT, "frontend/src/App.tsx"), "utf8");
    const steps = fs.readFileSync(path.join(ROOT, "frontend/src/Steps.tsx"), "utf8");
    // The button is on the redemption step, and only after the redemption.
    assert.match(steps, /settlement\.redeemed \? \([\s\S]{0,400}새 채권으로 다시 시작/);
    assert.include(app, "await moveToNextBond(await openDemoConnection())");
    // It takes the first number with no bond account, and sends nothing itself.
    const body = chain.slice(chain.indexOf("export async function moveToNextBond"), chain.indexOf("export async function startDemo"));
    assert.include(body, "let next = activeBondId + 1;");
    assert.include(body, "!== null) {\n    next += 1;");
    assert.include(body, "selectBond(next);");
    // A tab that remembers a later number on a new validator goes back to the first bond.
    assert.include(chain, "if ((await connection.getAccountInfo(before)) === null) {\n      selectBond(FIRST_BOND_ID);");
    assert.notInclude(body, ".rpc(");
    assert.notInclude(body, "sendTransaction");
    // No instruction is built with a fixed bond number any more.
    assert.notMatch(chain, /\bBOND_ID\b/);
    assert.isAtLeast(chain.split("new BN(activeBondId)").length - 1, 10);
    const runbook = fs.readFileSync(path.join(ROOT, "docs/DEMO_RUNBOOK.md"), "utf8");
    assert.include(runbook, "## Both paths in one sitting");
  });

  it("retries a missing blockhash by signing again on the connection that sends", () => {
    const chain = fs.readFileSync(path.join(ROOT, "frontend/src/chain.ts"), "utf8");
    const rpc = fs.readFileSync(path.join(ROOT, "frontend/src/rpcRead.ts"), "utf8");
    const sendFn = chain.slice(chain.indexOf("async function send("), chain.indexOf("\nfunction bondPda("));
    const fetchAt = sendFn.indexOf('getLatestBlockhashAndContext("confirmed")');
    const signAt = sendFn.indexOf("tx.sign(");
    const checkAt = sendFn.indexOf("settledSignature", fetchAt);
    assert.isAbove(fetchAt, 0);
    assert.isAbove(checkAt, fetchAt);
    assert.isBelow(checkAt, signAt);
    assert.include(sendFn, "endpoint.sendRawTransaction");
    assert.include(sendFn, 'preflightCommitment: "confirmed"');
    assert.include(sendFn, "lastValidBlockHeight: latest.lastValidBlockHeight");
    assert.include(rpc, "isBlockhashRetryable(err) || isRetryableRpcError(err)");
    assert.include(rpc, "isHaltSend(err)");
    assert.include(rpc, "FRESH_BLOCKHASH_ATTEMPTS");
    assert.include(rpc, "DEVNET_GENESIS_HASH");
    assert.include(chain, "await prepareDemoRpcs()");
    assert.notMatch(chain, /console\.(log|debug|info|warn|error)\(/);
    assert.notMatch(rpc, /console\.(log|debug|info|warn|error)\(/);
  });
});
