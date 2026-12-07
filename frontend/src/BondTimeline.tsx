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
import { type PeriodRow } from "./timelineModel";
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
    <section className="panel bond-timeline" aria-label="채권 타임라인" data-testid="bond-timeline">
      <h2>채권 타임라인</h2>
      <details className="disclosure timeline-fixture">
        <summary>데모 문서</summary>
        <p className="hint">
          읽기 전용입니다. 각 행은 기간 계정입니다. 목표와 달성된 비청정 연료 비중(%), 달성 또는 미달,
          이월된 쿠폰, Crank 때 기록된 쿠폰, 쿠폰 기록을 보여 줍니다. 낮을수록 좋습니다. 데모는{" "}
          <code className="timeline-path">fixtures/bunkering/share-met.json</code> 다음{" "}
          <code className="timeline-path">fixtures/bunkering/share-miss-period-1.json</code>을
          제출합니다 (<code className="timeline-path">busan-port-bunkering-supply/v1</code>, 청정
          연료: 암모니아, 바이오연료, 수소, 메탄올. LNG는 빠집니다). 달성 정수는 퍼센트로 표시됩니다.
          3.114%는 500 bp, 6.228%는 525 bp입니다. 공급 ID는 계정 필드 <code>vessel_imo</code>입니다.
          이 화면은 법적 검증이 아닙니다.
        </p>
      </details>
      {error !== null ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {bonds === null && error === null ? <p>채권 계정을 읽는 중입니다.</p> : null}
      {bonds !== null && bonds.length === 0 ? <p>이 검증기에는 채권 계정이 없습니다.</p> : null}
      {bonds?.map((bond) => (
        <article key={bond.address} className="timeline-bond" data-testid="timeline-bond">
          <p className="timeline-coupon-line">
            기준 {bond.baseRateBps} bp · 가산 {bond.stepUpBps} bp · 현재 {bond.currentRateBps} bp
            {bond.steppedUp ? " · stepped_up" : ""}
          </p>
          {bond.ratesDiffer ? (
            <p className="error" role="alert">
              Bond current_rate_bps {bond.currentRateBps}이 기간 기록({bond.carriedRateBps} bp)과
              다릅니다.
            </p>
          ) : null}
          <table>
            <thead>
              <tr>
                <th scope="col">기간</th>
                <th scope="col">결과</th>
                <th className="r" scope="col">
                  달성
                </th>
                <th className="r" scope="col">
                  기록된 쿠폰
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
  const outcome = outcomeText(period.outcome);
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
        <td className={outcomeClass} data-testid="timeline-outcome" data-label="결과">
          {outcome}
        </td>
        <td className="r" data-label="달성">
          {summaryAttained(period)}
        </td>
        <td
          className={couponCellClass(stepped, entering)}
          data-label="기록된 쿠폰"
        >
          {period.missing ? "미기록" : bps(period.rateAfterBps)}
        </td>
      </tr>
      <tr className="timeline-more">
        <td colSpan={4}>
          {period.missing ? (
            <p>기간 계정이 없습니다.</p>
          ) : (
            <details className="timeline-record disclosure" data-testid="timeline-record">
              <summary>쿠폰 기록</summary>
              <p data-testid="timeline-cii">
                <span className="timeline-k">목표</span> {share(period.targetScaled)}
                {" · "}
                <span className="timeline-k">달성</span> {attainedText(period)}
              </p>
              {period.lateAttainedScaled !== null ? (
                <p className="hint">
                  지연 보고 {share(period.lateAttainedScaled)}. Crank는 쿠폰 기록에 넣지 않습니다.
                </p>
              ) : null}
              <p className="timeline-coupon" data-testid="timeline-coupon">
                <span className="timeline-k">이전</span> {bps(period.rateBeforeBps)}
                <span className="timeline-arrow" aria-hidden="true">
                  →
                </span>
                <span className="timeline-k">이후</span> {bps(period.rateAfterBps)}
              </p>
              {period.record === null ? null : (
                <>
                  <p>
                    rate_after_bps {period.record.rateAfterBps}
                    {period.record.settled ? "" : " (진행 중, 쿠폰 아님)"}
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

function summaryAttained(period: PeriodRow): string {
  if (period.missing) {
    return "없음";
  }
  if (period.attainedScaled === null) {
    return attainedText(period);
  }
  return share(period.attainedScaled).replace(/ \(.+\)$/, "");
}

function share(scaled: number | null): string {
  if (scaled === null) {
    return "없음";
  }
  return `${formatKpi(scaled)} (${scaled})`;
}

function attainedText(period: PeriodRow): string {
  if (period.attainedScaled === null) {
    return period.metOrMissed === "open" ? "보고 없음" : "기한 내 보고 없음";
  }
  const figure = share(period.attainedScaled);
  if (period.attainedFrom === "on-time") {
    return `${figure}, 기한 내 보고, 아직 복사 전`;
  }
  if (period.attainedFrom === "late") {
    return `${figure}, 지연 보고만`;
  }
  return figure;
}

function bps(rate: number | null): string {
  return rate === null ? "미기록" : `${rate} bp`;
}

function commitmentText(hex: string): string | JSX.Element {
  if (/^0+$/.test(hex)) {
    return "데모에서 쓰지 않음";
  }
  return <code className="timeline-hash">{hex}</code>;
}

function crankedAt(seconds: number, settled: boolean): string {
  if (!settled || seconds === 0) {
    return "0";
  }
  return `${new Date(seconds * 1000).toISOString().replace(".000Z", "Z")} (${seconds})`;
}
