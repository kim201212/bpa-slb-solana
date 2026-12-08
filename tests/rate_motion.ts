import * as fs from "fs";
import * as path from "path";
import { assert } from "chai";
import {
  COUNT_UP_MS,
  ROW_ENTER_MS,
  ROW_SLIDE_PX,
  countedBps,
  displayFor,
  easeOutCubic,
  enteringStepRows,
  periodMotionKey,
  periodMotionSignature,
  rateStep,
  stepAnnouncement,
  type MotionRow,
} from "../frontend/src/rateMotion";

const ROOT = path.join(__dirname, "..");

function row(overrides: Partial<MotionRow> & Pick<MotionRow, "key" | "signature" | "metOrMissed">): MotionRow {
  return {
    rateBeforeBps: 500,
    rateAfterBps: null,
    ...overrides,
  };
}

describe("coupon step motion", () => {
  it("holds the first sample, including a reload that is already 525", () => {
    assert.deepEqual(rateStep(null, 525), { kind: "hold", display: 525 });
    assert.deepEqual(rateStep(null, 500), { kind: "hold", display: 500 });
  });

  it("does not celebrate a met crank that keeps 500", () => {
    assert.deepEqual(rateStep(500, 500), { kind: "hold", display: 500 });
    assert.equal(stepAnnouncement(rateStep(500, 500)), null);
  });

  it("counts only when the polled rate rises, and a later 525 poll does not replay", () => {
    const step = rateStep(500, 525);
    assert.deepEqual(step, { kind: "step-up", from: 500, to: 525 });
    assert.equal(stepAnnouncement(step), "쿠폰 525 bp");
    assert.deepEqual(rateStep(525, 525), { kind: "hold", display: 525 });
    assert.equal(stepAnnouncement(rateStep(525, 525)), null);
  });

  it("does not count a rate that falls", () => {
    assert.deepEqual(rateStep(525, 500), { kind: "hold", display: 500 });
  });

  it("eases out and lands on the integers 500 and 525", () => {
    assert.isAbove(easeOutCubic(0.25), 0.25);
    assert.equal(easeOutCubic(0), 0);
    assert.equal(easeOutCubic(1), 1);
    assert.equal(countedBps(500, 525, 0), 500);
    assert.equal(countedBps(500, 525, 1), 525);
    assert.equal(countedBps(500, 525, 0.5), 522);
    assert.equal(displayFor(rateStep(500, 525), false, 0), 500);
    assert.equal(displayFor(rateStep(500, 525), true, 0), 525);
    assert.equal(displayFor(rateStep(500, 500), true, 0.4), 500);
  });

  it("keeps the count inside 600–800ms and the row entrance at 250ms over 8px", () => {
    assert.isAtLeast(COUNT_UP_MS, 600);
    assert.isAtMost(COUNT_UP_MS, 800);
    assert.equal(ROW_ENTER_MS, 250);
    assert.equal(ROW_SLIDE_PX, 8);
  });

  it("does not slide a MissedAboveTarget row that was already 525 on the first poll", () => {
    const missed = row({
      key: periodMotionKey("bond", 1),
      signature: periodMotionSignature(3, 525),
      metOrMissed: "missed",
      rateAfterBps: 525,
    });
    assert.equal(periodMotionSignature(3, 525), "3:525");
    assert.deepEqual(enteringStepRows(false, new Map(), [missed]), []);
    const seen = new Map([[missed.key, missed.signature]]);
    assert.deepEqual(enteringStepRows(true, seen, [missed]), []);
  });

  it("slides the row only when a seen period becomes a missed step-up", () => {
    const open = row({
      key: periodMotionKey("bond", 1),
      signature: periodMotionSignature(0, null),
      metOrMissed: "open",
    });
    const missed = row({
      key: open.key,
      signature: periodMotionSignature(3, 525),
      metOrMissed: "missed",
      rateAfterBps: 525,
    });
    const met = row({
      key: periodMotionKey("bond", 0),
      signature: periodMotionSignature(1, 500),
      metOrMissed: "met",
      rateAfterBps: 500,
    });
    const prior = new Map([
      [open.key, open.signature],
      [met.key, periodMotionSignature(0, null)],
    ]);
    assert.deepEqual(enteringStepRows(true, prior, [met, missed]), [missed.key]);
    const after = new Map([
      [missed.key, missed.signature],
      [met.key, met.signature],
    ]);
    assert.deepEqual(enteringStepRows(true, after, [met, missed]), []);
  });

  it("does not slide a new open period or a met row that stays at 500", () => {
    const opened = row({
      key: periodMotionKey("bond", 1),
      signature: periodMotionSignature(0, null),
      metOrMissed: "open",
    });
    const met = row({
      key: periodMotionKey("bond", 0),
      signature: periodMotionSignature(1, 500),
      metOrMissed: "met",
      rateAfterBps: 500,
    });
    assert.deepEqual(enteringStepRows(true, new Map([[met.key, periodMotionSignature(0, null)]]), [met, opened]), []);
  });

  it("styles the count and the period row with the step red for the navy stage", () => {
    const app = fs.readFileSync(path.join(ROOT, "frontend/src/App.css"), "utf8");
    const timeline = fs.readFileSync(path.join(ROOT, "frontend/src/BondTimeline.css"), "utf8");
    // The figure and the period rows both sit on the navy stage.
    const view = fs.readFileSync(path.join(ROOT, "frontend/src/StagePane.tsx"), "utf8");
    assert.include(app, "--color-step: #b3261e");
    assert.include(app, "@keyframes coupon-step");
    assert.match(app, /\.figure-step \.digits[\s\S]*var\(--color-step-on-navy\)/);
    assert.include(timeline, "@keyframes timeline-row-in");
    assert.match(timeline, /translateY\(var\(--enter-shift, 8px\)\)/);
    assert.include(app, "--color-step-on-navy: #ff9c8f");
    assert.match(timeline, /@keyframes coupon-written-hot[\s\S]*var\(--color-step-on-navy\)/);
    assert.match(timeline, /td\.up \{\s*color: var\(--color-step-on-navy\)/);
    assert.include(view, 'className="rate-live" aria-live="polite"');
    assert.notInclude(view, 'aria-label="coupon basis points"');
    assert.notMatch(view, /className=\{coupon\.stepping \? "figure figure-step" : "figure"\}[\s\S]{0,120}aria-live/);
  });
});
