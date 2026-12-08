import { useEffect, useRef, useState, type CSSProperties } from "react";
import { demoConnection, errorText, formatCash, formatKpi, POLL_MS, type SettlementView } from "./chain";
import { Icon, formatRemaining } from "./Ledger";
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
import { type PeriodRow } from "./timelineModel";
import { usePrefersReducedMotion } from "./usePrefersReducedMotion";
import "./BondTimeline.css";

export interface BondTimelines {
  bonds: BondTimelineData[] | null;
  error: string | null;
  /** Rows that just became a missed step-up, by `periodMotionKey`. */
  entering: ReadonlySet<string>;
}

/**
 * Read-only period accounts for every bond on the validator, polled.
 * `pulse` changes when the page has just sent something, so the rows follow
 * the click instead of the next poll.
 */
export function useBondTimelines(pulse: number): BondTimelines {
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
  }, [pulse]);

  return { bonds, error, entering };
}

/**
 * One row per period of the demo bond: the share against the target, the
 * outcome, the coupon crank wrote, and the cash paid. The last row is the
 * principal.
 */
export function PeriodLedger({
  bond,
  entering,
  settlement,
  investorUnits,
  now,
}: {
  bond: BondTimelineData | null;
  entering: ReadonlySet<string>;
  settlement: SettlementView | null;
  investorUnits: number;
  /** The chain clock, ticking between polls. */
  now: number | null;
}) {
  if (bond === null) {
    return null;
  }
  return (
    <section className="bond-timeline" aria-label="기간별 기록" data-testid="bond-timeline">
      <div className="timeline-head">
        <h2>기간별 기록</h2>
        {settlement === null ? null : (
          <p className="cash-received" aria-live="polite">
            <span className="k">투자자 누적 수령액</span>
            <b>{formatCash(settlement.investorCash)}</b>
          </p>
        )}
      </div>
      {bond.ratesDiffer ? (
        <p className="error" role="alert">
          채권 쿠폰 {bond.currentRateBps} bp ≠ 기간 기록 {bond.carriedRateBps} bp
        </p>
      ) : null}
      <table>
        <thead>
          <tr>
            <th scope="col">기간</th>
            <th scope="col">제출</th>
            <th scope="col">결과</th>
            <th scope="col">이자 금리</th>
            <th className="r" scope="col">
              지급
            </th>
          </tr>
        </thead>
        <tbody>
          {bond.periods.map((period) => (
            <PeriodRowView
              key={period.index}
              period={period}
              entering={entering.has(periodMotionKey(bond.address, period.index))}
              settlement={settlement}
            />
          ))}
        </tbody>
        {settlement === null ? null : (
          <tfoot>
            <tr data-testid="timeline-principal">
              <th scope="row">원금</th>
              <td colSpan={2}>{principalStatus(settlement, now)}</td>
              <td />
              <td className="r">
                {formatCash(
                  settlement.redeemed ? settlement.principalPaid : settlement.faceValue * investorUnits,
                )}
              </td>
            </tr>
          </tfoot>
        )}
      </table>
    </section>
  );
}

function PeriodRowView({
  period,
  entering,
  settlement,
}: {
  period: PeriodRow;
  entering: boolean;
  settlement: SettlementView | null;
}) {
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
    <tr
      className={entering ? "timeline-summary timeline-enter" : "timeline-summary"}
      data-testid={`timeline-period-${period.index}`}
      style={entering ? enterStyle : undefined}
    >
      <th scope="row">{period.index}</th>
      <td data-label="제출">
        <ShareCell period={period} />
      </td>
      <td data-testid="timeline-outcome" data-label="결과">
        <Outcome period={period} />
      </td>
      <td className={couponCellClass(stepped, entering)} data-testid="timeline-coupon" data-label="이자 금리">
        {couponText(period, stepped)}
      </td>
      <td className="r" data-label="지급">
        {paidText(period.index, settlement)}
      </td>
    </tr>
  );
}

/** The share as a figure and as a dot on a short track with the target tick. */
function ShareCell({ period }: { period: PeriodRow }) {
  if (period.missing) {
    return <>계정 없음</>;
  }
  const scaled = period.attainedScaled;
  if (scaled === null || period.targetScaled === null) {
    return (
      <span className="share-none">
        {period.lateAttainedScaled === null ? "—" : `지연 ${formatKpi(period.lateAttainedScaled)}`}
      </span>
    );
  }
  const scale = Math.max(period.targetScaled * 1.6, scaled * 1.15);
  const over = scaled > period.targetScaled;
  const style = {
    "--at": `${(scaled / scale) * 100}%`,
    "--target": `${(period.targetScaled / scale) * 100}%`,
  } as CSSProperties;
  return (
    <span className="share">
      <b>{formatKpi(scaled)}</b>
      <span className={over ? "mini mini-over" : "mini"} style={style} aria-hidden="true">
        <i className="mini-tick" />
        <i className="mini-dot" />
      </span>
    </span>
  );
}

function Outcome({ period }: { period: PeriodRow }) {
  const text = outcomeText(period.outcome);
  if (period.metOrMissed === "met") {
    return (
      <span className="out out-met">
        <Icon name="check" />
        {text}
      </span>
    );
  }
  if (period.metOrMissed === "missed") {
    return (
      <span className="out out-miss">
        <Icon name="cross" />
        {text}
      </span>
    );
  }
  return <span className="out out-open">{text}</span>;
}

function couponText(period: PeriodRow, stepped: boolean) {
  if (period.missing || period.rateAfterBps === null) {
    return <span className="share-none">—</span>;
  }
  // The rate this period's coupon is paid at. A step shows as the next period's rate.
  if (stepped) {
    return (
      <>
        {period.rateBeforeBps} bp <span className="coupon-next">다음 {period.rateAfterBps} bp</span>
        <Icon name="up" />
      </>
    );
  }
  return <>{period.rateBeforeBps ?? period.rateAfterBps} bp</>;
}

function paidText(index: number, settlement: SettlementView | null) {
  if (settlement === null) {
    return "—";
  }
  const paid = settlement.coupons.find((coupon) => coupon.periodIndex === index);
  if (paid !== undefined) {
    return formatCash(paid.amount);
  }
  if (settlement.couponDue === index && settlement.couponDueAmount !== null) {
    return <span className="share-none">대기 {formatCash(settlement.couponDueAmount)}</span>;
  }
  return <span className="share-none">—</span>;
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

function couponCellClass(stepped: boolean, entering: boolean): string {
  const names = ["coupon-cell"];
  if (stepped) {
    names.push("up");
  }
  if (entering && stepped) {
    names.push("coupon-hot");
  }
  return names.join(" ");
}

function outcomeText(outcome: number | null): string {
  switch (outcome) {
    case 0:
      return "진행";
    case 1:
      return "달성";
    case 2:
      return "미제출";
    case 3:
      return "미달";
    case null:
      return "계정 없음";
    default:
      return `결과 ${outcome}`;
  }
}
