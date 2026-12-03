import { assert } from "chai";
import { MET_ATTAINED_SCALED, MET_COMMITMENT } from "../services/verifier/src/message";
import {
  OUTCOME_MET,
  OUTCOME_MISSED_ABOVE_TARGET,
  OUTCOME_MISSED_ABSENT,
  OUTCOME_OPEN,
  buildTimeline,
  type PeriodSnapshot,
} from "../frontend/src/timelineModel";

const TARGET_SCALED = 5_000_000;
const BASE_RATE_BPS = 500;
const STEPPED_RATE_BPS = 525;
const MISS_ATTAINED_SCALED = 6_228_000;

const ZERO_COMMITMENT = new Uint8Array(32);
const PERIOD1_COMMITMENT = new Uint8Array(32).fill(0x11);

function period(
  overrides: Partial<PeriodSnapshot> & Pick<PeriodSnapshot, "index" | "outcome">,
): PeriodSnapshot {
  return {
    targetScaled: TARGET_SCALED,
    rateAfterBps: 0,
    crankedAt: 0,
    onTimeAttainedScaled: 0,
    commitment: ZERO_COMMITMENT,
    liveOnTimeAttainedScaled: null,
    liveLateAttainedScaled: null,
    ...overrides,
  };
}

describe("bond timeline view", () => {
  it("shows the container-ship met period at 500 bp and the miss period stepping to 525 bp", () => {
    const built = buildTimeline(BASE_RATE_BPS, 2, [
      period({
        index: 0,
        outcome: OUTCOME_MET,
        rateAfterBps: BASE_RATE_BPS,
        crankedAt: 1_700_000_100,
        onTimeAttainedScaled: MET_ATTAINED_SCALED,
        commitment: MET_COMMITMENT,
      }),
      period({
        index: 1,
        outcome: OUTCOME_MISSED_ABOVE_TARGET,
        rateAfterBps: STEPPED_RATE_BPS,
        crankedAt: 1_700_000_200,
        onTimeAttainedScaled: MISS_ATTAINED_SCALED,
        commitment: PERIOD1_COMMITMENT,
      }),
    ]);

    assert.equal(built.carriedRateBps, STEPPED_RATE_BPS);
    assert.lengthOf(built.rows, 2);

    const met = built.rows[0];
    assert.equal(met.metOrMissed, "met");
    assert.equal(met.targetScaled, TARGET_SCALED);
    assert.equal(met.attainedScaled, MET_ATTAINED_SCALED);
    assert.equal(met.attainedFrom, "period");
    assert.equal(met.rateBeforeBps, BASE_RATE_BPS);
    assert.equal(met.rateAfterBps, BASE_RATE_BPS);
    assert.equal(met.record?.settled, true);
    assert.equal(met.record?.rateAfterBps, BASE_RATE_BPS);
    assert.equal(met.record?.onTimeAttainedScaled, MET_ATTAINED_SCALED);
    assert.equal(met.record?.commitmentHex, Buffer.from(MET_COMMITMENT).toString("hex"));

    const missed = built.rows[1];
    assert.equal(missed.metOrMissed, "missed");
    assert.equal(missed.outcome, OUTCOME_MISSED_ABOVE_TARGET);
    assert.equal(missed.attainedScaled, MISS_ATTAINED_SCALED);
    assert.equal(missed.rateBeforeBps, BASE_RATE_BPS);
    assert.equal(missed.rateAfterBps, STEPPED_RATE_BPS);
    assert.equal(missed.record?.commitmentHex, "11".repeat(32));
  });

  it("keeps an open period at the carried coupon and does not treat rate_after 0 as the new coupon", () => {
    const built = buildTimeline(BASE_RATE_BPS, 1, [
      period({
        index: 0,
        outcome: OUTCOME_OPEN,
        liveOnTimeAttainedScaled: MET_ATTAINED_SCALED,
      }),
    ]);

    assert.equal(built.carriedRateBps, BASE_RATE_BPS);
    const open = built.rows[0];
    assert.equal(open.metOrMissed, "open");
    assert.equal(open.attainedScaled, MET_ATTAINED_SCALED);
    assert.equal(open.attainedFrom, "on-time");
    assert.equal(open.rateBeforeBps, BASE_RATE_BPS);
    assert.equal(open.rateAfterBps, null);
    assert.equal(open.record?.settled, false);
    assert.equal(open.record?.rateAfterBps, 0);
  });

  it("records a missed-absent period as a step with no on-time CII, and resumes after a gap", () => {
    const absent = buildTimeline(BASE_RATE_BPS, 1, [
      period({
        index: 0,
        outcome: OUTCOME_MISSED_ABSENT,
        rateAfterBps: STEPPED_RATE_BPS,
        crankedAt: 1_700_000_300,
        liveLateAttainedScaled: MISS_ATTAINED_SCALED,
      }),
    ]);
    const row = absent.rows[0];
    assert.equal(row.metOrMissed, "missed");
    assert.equal(row.attainedScaled, null);
    assert.equal(row.attainedFrom, "none");
    assert.equal(row.lateAttainedScaled, MISS_ATTAINED_SCALED);
    assert.equal(row.rateBeforeBps, BASE_RATE_BPS);
    assert.equal(row.rateAfterBps, STEPPED_RATE_BPS);
    assert.equal(row.record?.onTimeAttainedScaled, 0);
    assert.equal(absent.carriedRateBps, STEPPED_RATE_BPS);

    const gapped = buildTimeline(BASE_RATE_BPS, 2, [
      period({
        index: 1,
        outcome: OUTCOME_MET,
        rateAfterBps: STEPPED_RATE_BPS,
        crankedAt: 1_700_000_400,
        onTimeAttainedScaled: MET_ATTAINED_SCALED,
        commitment: MET_COMMITMENT,
      }),
    ]);
    assert.equal(gapped.rows[0].missing, true);
    assert.equal(gapped.rows[1].rateBeforeBps, null);
    assert.equal(gapped.rows[1].rateAfterBps, STEPPED_RATE_BPS);
    assert.equal(gapped.carriedRateBps, STEPPED_RATE_BPS);
  });
});
