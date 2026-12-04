import { useEffect, useState } from "react";
import { demoConnection, errorText, formatKpi, POLL_MS } from "./chain";
import { loadBondTimelines, type BondTimelineData } from "./loadBondTimeline";
import { outcomeLabel, type PeriodRow } from "./timelineModel";
import "./BondTimeline.css";

/**
 * Read-only period list for every bond on the validator.
 * The rest of the page keeps its own admin key. This panel does not.
 */
export function BondTimeline() {
  const [bonds, setBonds] = useState<BondTimelineData[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    const tick = async () => {
      const mine = ++generation;
      try {
        const next = await loadBondTimelines(demoConnection());
        if (!cancelled && mine === generation) {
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
      <p className="hint">
        Read-only. Each row is a period account: target against the attained non-clean-fuel share
        (%), met or missed, the coupon carried in, the coupon written at crank, and the coupon
        record. Lower is better. The demo submits{" "}
        <code className="timeline-path">fixtures/dcs/container-met.json</code> then{" "}
        <code className="timeline-path">fixtures/dcs/container-miss-period-1.json</code>. Those
        attained integers are labeled as percent: 3.114% stays 500 bp, and 6.228% steps to 525 bp.{" "}
        <code className="timeline-path">fixtures/bunkering/share-met.json</code> and{" "}
        <code className="timeline-path">fixtures/bunkering/share-miss.json</code> are example v1
        files the demo command does not submit. Supply ID is the account field <code>vessel_imo</code>.
        This screen is not a legal verification.
      </p>
      {error !== null ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {bonds === null && error === null ? <p>Reading bond accounts.</p> : null}
      {bonds !== null && bonds.length === 0 ? <p>No bond accounts on this validator.</p> : null}
      {bonds?.map((bond) => (
        <article key={bond.address} className="timeline-bond" data-testid="timeline-bond">
          <div className="facts">
            <p>
              <span>Supply ID</span> {bond.vesselImo}
            </p>
            <p>
              <span>Bond</span> <code title={bond.address}>{shortenKey(bond.address)}</code>
            </p>
            <p>
              <span>Coupon</span> base {bond.baseRateBps} bp · step {bond.stepUpBps} bp · current{" "}
              {bond.currentRateBps} bp{bond.steppedUp ? " · stepped_up" : ""}
            </p>
          </div>
          {bond.ratesDiffer ? (
            <p className="error" role="alert">
              Bond current_rate_bps {bond.currentRateBps} does not match the period records (
              {bond.carriedRateBps} bp).
            </p>
          ) : null}
          <ol className="timeline-periods">
            {bond.periods.map((period) => (
              <PeriodRowView key={period.index} period={period} />
            ))}
          </ol>
        </article>
      ))}
    </section>
  );
}

function PeriodRowView({ period }: { period: PeriodRow }) {
  const kind = period.metOrMissed === "missing" ? "timeline-missing" : `timeline-${period.metOrMissed}`;
  return (
    <li className={`timeline-period ${kind}`} data-testid={`timeline-period-${period.index}`}>
      <div className="timeline-period-head">
        <h3>Period {period.index}</h3>
        <p className="timeline-outcome" data-testid="timeline-outcome">
          {period.outcome === null ? "account missing" : outcomeLabel(period.outcome)}
        </p>
      </div>
      {period.missing ? (
        <p>Period account missing.</p>
      ) : (
        <>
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
            <details className="timeline-record disclosure" data-testid="timeline-record">
              <summary>Coupon record</summary>
              <p>
                rate_after_bps {period.record.rateAfterBps}
                {period.record.settled ? "" : " (open, not a coupon)"}
              </p>
              <p>cranked_at {crankedAt(period.record.crankedAt, period.record.settled)}</p>
              <p>on_time_attained_scaled {period.record.onTimeAttainedScaled}</p>
              <p>on_time_commitment</p>
              <p>{commitmentText(period.record.commitmentHex)}</p>
            </details>
          )}
        </>
      )}
    </li>
  );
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

function shortenKey(value: string): string {
  if (value.length <= 8) {
    return value;
  }
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function crankedAt(seconds: number, settled: boolean): string {
  if (!settled || seconds === 0) {
    return "0";
  }
  return `${new Date(seconds * 1000).toISOString().replace(".000Z", "Z")} (${seconds})`;
}
