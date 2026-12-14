import { useEffect, useRef, useState, type CSSProperties } from "react";
import { paidTotal, quarterName, type BondTerms, type QuarterCell } from "./bondTerms";
import { formatCash, openDemoConnection, POLL_MS, type SettlementView } from "./chain";
import { keepSnapshot, publicRpcError } from "./rpcRead";
import { annualPercent } from "./demoFlow";
import { Icon, formatRemaining } from "./Ledger";
import { loadBondTimelines, type BondTimelineData } from "./loadBondTimeline";
import type { ObservationView } from "./observation";
import {
  COUNT_UP_MS,
  ROW_ENTER_MS,
  ROW_SLIDE_PX,
  enteringStepRows,
  periodMotionKey,
  periodMotionSignature,
  type MotionRow,
} from "./rateMotion";

import { usePrefersReducedMotion } from "./usePrefersReducedMotion";
import "./BondTimeline.css";

export interface BondTimelines {
  bonds: BondTimelineData[] | null;
  error: string | null;
  /** The last successful read is still shown after a later read failed. */
  stale: boolean;
  /** Periods that just became a missed step-up, by `periodMotionKey`. */
  entering: ReadonlySet<string>;
}

/**
 * Read-only period accounts for every bond on the validator, polled.
 * `pulse` changes when the page has just sent something, so the records follow
 * the click instead of the next poll.
 */
export function useBondTimelines(pulse: number): BondTimelines {
  const [bonds, setBonds] = useState<BondTimelineData[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [entering, setEntering] = useState<ReadonlySet<string>>(new Set());
  const bondsRef = useRef(bonds);
  bondsRef.current = bonds;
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
        const next = await loadBondTimelines(await openDemoConnection());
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
          bondsRef.current = next;
          setBonds(next);
          setError(null);
          setStale(false);
        }
      } catch (err) {
        if (!cancelled && mine === generation) {
          const kept = keepSnapshot(bondsRef.current, true, null);
          bondsRef.current = kept.snapshot;
          setBonds(kept.snapshot);
          setStale(kept.stale);
          setError(kept.stale ? null : publicRpcError(err));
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
  }, [pulse]);

  return { bonds, error, stale, entering };
}

const OUTCOME_MET = 1;
const OUTCOME_MISSED_ABSENT = 2;

/**
 * The coupon schedule on the stage: one row per year, one cell per quarter.
 * A paid quarter shows its amount; the KPI quarter is boxed and carries its
 * result; quarters paid above the base rate are marked. The principal is the
 * last line.
 */
export function CouponSchedule({
  bond,
  entering,
  settlement,
  investorUnits,
  now,
  terms,
  cells,
  observation,
}: {
  bond: BondTimelineData | null;
  entering: ReadonlySet<string>;
  settlement: SettlementView | null;
  investorUnits: number;
  /** The chain clock, ticking between polls. */
  now: number | null;
  terms: BondTerms;
  cells: readonly QuarterCell[];
  observation: ObservationView;
}) {
  const paid = cells.filter((cell) => cell.paid).length;
  // Quarters already paid when the page opened do not animate in.
  const [paidAtMount] = useState(paid);
  const perYear = Math.max(1, terms.couponsPerYear);
  const years: QuarterCell[][] = [];
  for (let start = 0; start < cells.length; start += perYear) {
    years.push(cells.slice(start, start + perYear));
  }
  // While a coupon run is sending, the cells run ahead of the polled balance.
  const received =
    settlement === null ? 0 : Math.max(settlement.investorCash, paidTotal(cells) + settlement.principalPaid);
  const stepJustWritten = bond !== null && entering.has(periodMotionKey(bond.address, observation.index));
  const motion = {
    "--enter-ms": `${ROW_ENTER_MS}ms`,
    "--enter-shift": `${ROW_SLIDE_PX}px`,
    "--hot-ms": `${COUNT_UP_MS}ms`,
  } as CSSProperties;

  return (
    <section className="bond-timeline" aria-label="이자 지급 일정" data-testid="bond-timeline" style={motion}>
      <div className="timeline-head">
        <h2>
          이자 지급 일정
          <span className="timeline-count">
            {paid}/{cells.length}회 · 단위 원
          </span>
        </h2>
        {settlement === null ? null : (
          <p className="cash-received" aria-live="polite">
            <span className="k">투자자 누적 수령액</span>
            <b>{formatCash(received)}</b>
          </p>
        )}
      </div>
      {bond?.ratesDiffer ? (
        <p className="error" role="alert">
          채권 쿠폰 {annualPercent(bond.currentRateBps)} ≠ 분기 기록{" "}
          {bond.carriedRateBps === null ? "—" : annualPercent(bond.carriedRateBps)}
        </p>
      ) : null}
      <table className="schedule">
        <colgroup>
          <col className="schedule-year" />
          <col span={perYear} />
        </colgroup>
        <thead className="sr-only">
          <tr>
            <th scope="col">연차</th>
            {Array.from({ length: perYear }, (_, slot) => (
              <th key={slot} scope="col">
                {slot + 1}번째 분기
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {years.map((year, yearIndex) => (
            <tr key={yearIndex}>
              <th scope="row">{yearIndex + 1}년차</th>
              {year.map((cell) => (
                <QuarterCellView
                  key={cell.index}
                  cell={cell}
                  observation={cell.observation ? observation : null}
                  fresh={cell.index >= paidAtMount}
                  hot={cell.observation && stepJustWritten}
                />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ScheduleKey terms={terms} observation={observation} />
      {settlement === null ? null : (
        <p className="principal" data-testid="timeline-principal">
          <span className="principal-k">원금</span>
          <span className="principal-status">{principalStatus(settlement, now)}</span>
          <b>{formatCash(settlement.redeemed ? settlement.principalPaid : settlement.faceValue * investorUnits)}</b>
        </p>
      )}
    </section>
  );
}

function outcomeWord(outcome: number | null): string {
  return outcome === OUTCOME_MET ? "달성" : outcome === OUTCOME_MISSED_ABSENT ? "미제출" : "미달";
}

function QuarterCellView({
  cell,
  observation,
  fresh,
  hot,
}: {
  cell: QuarterCell;
  /** Set on the KPI quarter only. */
  observation: ObservationView | null;
  /** Paid while the page was open, so the amount slides in. */
  fresh: boolean;
  /** The step-up was written a moment ago. */
  hot: boolean;
}) {
  const closed = observation !== null && observation.phase === "closed";
  const met = closed && observation.outcome === OUTCOME_MET;
  const names = ["q"];
  if (cell.paid) {
    names.push("q-paid");
  }
  if (cell.paid && cell.stepped) {
    names.push("up");
  }
  if (observation !== null) {
    names.push("q-kpi");
  }
  if (hot) {
    names.push("coupon-hot");
  }
  const spoken = [
    quarterName(cell.index),
    observation === null ? null : closed ? `KPI 판정 ${outcomeWord(observation.outcome)}` : "KPI 판정 분기",
    cell.paid && cell.amount !== null
      ? `이자 ${formatCash(cell.amount)} 지급${cell.stepped && cell.rateBps !== null ? `, ${annualPercent(cell.rateBps)}` : ""}`
      : "이자 미지급",
  ]
    .filter((part) => part !== null)
    .join(", ");
  return (
    <td className={names.join(" ")} data-testid={`timeline-period-${cell.index}`}>
      <span className="q-box" aria-hidden="true">
        <span className="q-n">{cell.index + 1}</span>
        {observation === null ? null : (
          <span className={closed ? (met ? "q-mark out-met" : "q-mark out-miss") : "q-mark"}>
            <Icon name={closed ? (met ? "check" : "cross") : "mark"} />
          </span>
        )}
        <span className={cell.paid && fresh ? "q-amount timeline-enter" : "q-amount"}>
          {cell.paid && cell.amount !== null ? cell.amount.toLocaleString("ko-KR") : "—"}
          {cell.paid && cell.stepped ? <Icon name="up" /> : null}
        </span>
      </span>
      <span className="sr-only">{spoken}</span>
    </td>
  );
}

/** One line under the grid: what the boxed quarter decided, and what the arrow means. */
function ScheduleKey({ terms, observation }: { terms: BondTerms; observation: ObservationView }) {
  const quarter = quarterName(observation.index);
  const following = quarterName(observation.index + 1);
  const stepped = terms.baseRateBps + terms.stepUpBps;
  if (observation.crankBlock === "audit-disputed") {
    return (
      <p className="schedule-key">
        <Icon name="mark" />
        <span>
          {quarter} KPI 잠정 미달 · 확정 대기 · 인정 시 {following}부터 {annualPercent(stepped)}
        </span>
      </p>
    );
  }
  if (observation.phase !== "closed") {
    return (
      <p className="schedule-key">
        <Icon name="mark" />
        <span>
          {quarter} KPI 판정{observation.phase === "open" ? " 중" : ""} · 미달 시 {following}부터 {annualPercent(stepped)}
        </span>
      </p>
    );
  }
  const met = observation.outcome === OUTCOME_MET;
  const after = observation.rateAfterBps;
  const raised = after !== null && after > observation.rateBeforeBps;
  return (
    <p className={met ? "schedule-key out-met" : "schedule-key out-miss"}>
      <Icon name={met ? "check" : "cross"} />
      <span>
        {quarter} KPI {outcomeWord(observation.outcome)}
        {after === null ? "" : raised ? ` · ${following}부터 ${annualPercent(after)}` : ` · ${annualPercent(after)} 유지`}
      </span>
      {raised ? (
        <span className="schedule-key-up">
          <Icon name="up" />
          {annualPercent(after)} 지급분
        </span>
      ) : null}
    </p>
  );
}

function principalStatus(settlement: SettlementView, now: number | null): string {
  if (settlement.redeemed) {
    return "상환 완료 · 채권 소각";
  }
  if (settlement.matured) {
    return "만기 경과 · 상환 대기";
  }
  const remaining = now === null ? null : settlement.maturity - now;
  return remaining === null || remaining <= 0 ? "만기 전" : `만기까지 ${formatRemaining(remaining)}`;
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
