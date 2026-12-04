import { useEffect, useRef, useState, type CSSProperties } from "react";
import { demoConnection, errorText, formatKpi, POLL_MS } from "./chain";
import { loadBondTimelines, type BondTimelineData } from "./loadBondTimeline";
import {
  COUNT_UP_MS,
  ROW_ENTER_MS,
  ROW_SLIDE_PX,
  enteringStepRows,
  periodMotionKey,
  periodMotionSignature,
  type MotionRow,
} from "./rateMotion";
import { outcomeLabel, type PeriodRow } from "./timelineModel";
import { usePrefersReducedMotion } from "./usePrefersReducedMotion";
import "./BondTimeline.css";

/**
 * Read-only period list for every bond on the validator.
 * The rest of the page keeps its own admin key. This panel does not.
 */
export function BondTimeline() {
  const [bonds, setBonds] = useState<BondTimelineData[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [entering, setEntering] = useState<ReadonlySet<string>>(new Set());
  const reduced = usePrefersReducedMotion();
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const known = useRef(false);
  const previous = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    const tick = async () => {
      const mine = ++generation;
      try {
        const next = await loadBondTimelines(demoConnection());
        if (!cancelled && mine === generation) {
          const rows = motionRows(next);
          const entered = reducedRef.current
            ? []
            : enteringStepRows(known.current, previous.current, rows);
          known.current = true;
          previous.current = new Map(rows.map((row) => [row.key, row.signature]));
          if (entered.length > 0) {
            setEntering((current) => {
              const merged = new Set(current);
              for (const key of entered) {
                merged.add(key);
              }
              return merged;
            });
          }
          setBonds(next);
          setError(null);
        }
      } catch (err) {
        if (!cancelled && mine === generation) {
          setError(errorText(err));
        }
      }
    };
    void tick();
    const timer = setInterval(() => {
      void tick();
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  return (
    <section className="panel bond-timeline" aria-label="Bond timeline" data-testid="bond-timeline">
      <h2>Bond timeline</h2>
      <details className="disclosure timeline-fixture">
        <summary>Demo fixture files</summary>
        <p className="hint">
          Read-only. Each row is a period account: target against the attained non-clean-fuel share
          (%), met or missed, the coupon carried in, the coupon written at crank, and the coupon
          record. Lower is better. The demo command submits{" "}
          <code className="timeline-path">fixtures/bunkering/share-met.json</code> then{" "}
          <code className="timeline-path">fixtures/bunkering/share-miss-period-1.json</code> (
          <code className="timeline-path">busan-port-bunkering-supply/v1</code>, provisional default
          clean set: ammonia, biofuel, hydrogen, methanol; LNG excluded). Those attained integers are
          labeled as percent: 3.114% stays 500 bp, and 6.228% steps to 525 bp. Supply ID is the account
          field <code>vessel_imo</code>. This screen is not a legal verification.
        </p>
      </details>
      {error !== null ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {bonds === null && error === null ? <p>Reading bond accounts.</p> : null}
      {bonds !== null && bonds.length === 0 ? <p>No bond accounts on this validator.</p> : null}
      {bonds?.map((bond) => (
        <article key={bond.address} className="timeline-bond" data-testid="timeline-bond">
          <p className="timeline-coupon-line">
            base {bond.baseRateBps} bp · step {bond.stepUpBps} bp · current {bond.currentRateBps} bp
            {bond.steppedUp ? " · stepped_up" : ""}
          </p>
          {bond.ratesDiffer ? (
            <p className="error" role="alert">
              Bond current_rate_bps {bond.currentRateBps} does not match the period records (
              {bond.carriedRateBps} bp).
            </p>
          ) : null}
          <table>
            <thead>
              <tr>
                <th scope="col">Period</th>
                <th scope="col">Outcome</th>
                <th className="r" scope="col">
                  Attained
                </th>
                <th className="r" scope="col">
                  Coupon written
                </th>
              </tr>
            </thead>
            <tbody>
              {bond.periods.map((period) => (
                <PeriodRowView
                  key={period.index}
                  period={period}
                  entering={entering.has(periodMotionKey(bond.address, period.index))}
                />
              ))}
            </tbody>
          </table>
        </article>
      ))}
    </section>
  );
}

function PeriodRowView({ period, entering }: { period: PeriodRow; entering: boolean }) {
  const outcome = period.outcome === null ? "account missing" : outcomeLabel(period.outcome);
  const outcomeClass =
    period.metOrMissed === "met" ? "out-met" : period.metOrMissed === "missed" ? "out-miss" : "out-open";
  const stepped =
    period.rateAfterBps !== null &&
    period.rateBeforeBps !== null &&
    period.rateAfterBps > period.rateBeforeBps;
  const enterStyle = {
    "--enter-ms": `${ROW_ENTER_MS}ms`,
    "--enter-shift": `${ROW_SLIDE_PX}px`,
    "--hot-ms": `${COUNT_UP_MS}ms`,
  } as CSSProperties;
  return (
    <>
      <tr
        className={entering ? "timeline-summary timeline-enter" : "timeline-summary"}
        data-testid={`timeline-period-${period.index}`}
        style={entering ? enterStyle : undefined}
      >
        <th scope="row">{period.index}</th>
        <td className={outcomeClass} data-testid="timeline-outcome" data-label="Outcome">
          {outcome}
        </td>
        <td className="r" data-label="Attained">
          {summaryAttained(period)}
        </td>
        <td
          className={couponCellClass(stepped, entering)}
          data-label="Coupon written"
        >
          {period.missing ? "not written" : bps(period.rateAfterBps)}
        </td>
      </tr>
      <tr className="timeline-more">
        <td colSpan={4}>
          {period.missing ? (
            <p>Period account missing.</p>
          ) : (
            <details className="timeline-record disclosure" data-testid="timeline-record">
              <summary>Coupon record</summary>
              <p data-testid="timeline-cii">
                <span className="timeline-k">Target</span> {share(period.targetScaled)}
                {" · "}
                <span className="timeline-k">Attained</span> {attainedText(period)}
              </p>
              {period.lateAttainedScaled !== null ? (
                <p className="hint">
                  Late report {share(period.lateAttainedScaled)}. Crank leaves it off the coupon record.
                </p>
              ) : null}
              <p className="timeline-coupon" data-testid="timeline-coupon">
                <span className="timeline-k">before</span> {bps(period.rateBeforeBps)}
                <span className="timeline-arrow" aria-hidden="true">
                  →
                </span>
                <span className="timeline-k">after</span> {bps(period.rateAfterBps)}
              </p>
              {period.record === null ? null : (
                <>
                  <p>
                    rate_after_bps {period.record.rateAfterBps}
                    {period.record.settled ? "" : " (open, not a coupon)"}
                  </p>
                  <p>cranked_at {crankedAt(period.record.crankedAt, period.record.settled)}</p>
                  <p>on_time_attained_scaled {period.record.onTimeAttainedScaled}</p>
                  <p>on_time_commitment</p>
                  <p>{commitmentText(period.record.commitmentHex)}</p>
                </>
              )}
            </details>
          )}
        </td>
      </tr>
    </>
  );
}

function motionRows(bonds: readonly BondTimelineData[]): MotionRow[] {
  const rows: MotionRow[] = [];
  for (const bond of bonds) {
    for (const period of bond.periods) {
      rows.push({
        key: periodMotionKey(bond.address, period.index),
        signature: periodMotionSignature(period.outcome, period.rateAfterBps),
        metOrMissed: period.metOrMissed,
        rateBeforeBps: period.rateBeforeBps,
        rateAfterBps: period.rateAfterBps,
      });
    }
  }
  return rows;
}

function couponCellClass(stepped: boolean, entering: boolean): string {
  const names = ["r", "coupon-cell"];
  if (stepped) {
    names.push("up");
  }
  if (entering && stepped) {
    names.push("coupon-hot");
  }
  return names.join(" ");
}

function summaryAttained(period: PeriodRow): string {
  if (period.missing) {
    return "none";
  }
  if (period.attainedScaled === null) {
    return attainedText(period);
  }
  return share(period.attainedScaled).replace(/ \(.+\)$/, "");
}

function share(scaled: number | null): string {
  if (scaled === null) {
    return "none";
  }
  return `${formatKpi(scaled)} (${scaled})`;
}

function attainedText(period: PeriodRow): string {
  if (period.attainedScaled === null) {
    return period.metOrMissed === "open" ? "no report yet" : "no on-time report";
  }
  const figure = share(period.attainedScaled);
  if (period.attainedFrom === "on-time") {
    return `${figure}, on-time report not copied yet`;
  }
  if (period.attainedFrom === "late") {
    return `${figure}, late report only`;
  }
  return figure;
}

function bps(rate: number | null): string {
  return rate === null ? "not written" : `${rate} bp`;
}

function commitmentText(hex: string): string | JSX.Element {
  if (/^0+$/.test(hex)) {
    return "not used in demo";
  }
  return <code className="timeline-hash">{hex}</code>;
}

function crankedAt(seconds: number, settled: boolean): string {
  if (!settled || seconds === 0) {
    return "0";
  }
  return `${new Date(seconds * 1000).toISOString().replace(".000Z", "Z")} (${seconds})`;
}
