import { type CSSProperties } from "react";
import { PeriodLedger, type BondTimelines } from "./BondTimeline";
import {
  BASE_RATE_BPS,
  DEMO_WINDOW_SECONDS,
  STEP_UP_BPS,
  TARGET_SCALED,
  formatKpi,
  type DemoView,
} from "./chain";
import { Icon, formatRemaining } from "./Ledger";
import { COUNT_UP_MS } from "./rateMotion";
import { useCouponMotion } from "./useCouponMotion";

const PERIOD_OPEN = 0;
const OUTCOME_MET = 1;
const OUTCOME_MISSED_ABSENT = 2;

/**
 * The left half. It stays put while the steps change on the right: the coupon
 * and its one step, the submitted share against the target, and one row per
 * period.
 */
export function StagePane({
  view,
  now,
  timelines,
}: {
  view: DemoView | null;
  /** The chain clock, ticking between polls. */
  now: number | null;
  timelines: BondTimelines;
}) {
  const coupon = useCouponMotion(view?.currentRateBps ?? null);
  const bond = view === null ? null : (timelines.bonds?.find((row) => row.address === view.bond) ?? null);
  const rate = view?.currentRateBps ?? BASE_RATE_BPS;

  return (
    <section className="stage" aria-label="채권 요약">
      <header className="brand">
        <p className="wordmark">부산항만공사</p>
        <p className="demo-tag">데모 · 로컬넷</p>
      </header>
      <h1>BPA 북극항로 연계 지속가능연계채권</h1>

      <div className="rate">
        <div className={view?.ratesDiffer ? "coupon rate-error" : "coupon"}>
          <p className="label" id="coupon-label">
            {view === null ? "쿠폰 · 발행 조건" : "쿠폰"}
          </p>
          <p className="rate-live" aria-live="polite">
            {coupon.announcement}
          </p>
          <p
            className={coupon.stepping ? "figure figure-step" : "figure"}
            aria-describedby="coupon-label"
            style={coupon.stepping ? ({ "--count-ms": `${COUNT_UP_MS}ms` } as CSSProperties) : undefined}
          >
            <span className="digits">{coupon.display ?? rate}</span>
            <span className="unit">bp</span>
          </p>
        </div>
        <RateStair steppedUp={view?.steppedUp ?? false} />
        {view === null ? null : (
          <p className="mono-caption">
            Bond.current_rate_bps {view.currentRateBps} · mint current_rate {view.mintRate}
            {view.steppedUp ? " · stepped_up" : ""}
          </p>
        )}
        {view?.ratesDiffer ? (
          <p className="error" role="alert">
            Bond.current_rate_bps ≠ mint current_rate
          </p>
        ) : null}
      </div>

      <ShareRead view={view} now={now} />

      {view === null ? (
        <p className="empty-lead">이 검증기에는 아직 데모 채권이 없습니다.</p>
      ) : (
        <PeriodLedger
          bond={bond}
          entering={timelines.entering}
          settlement={view.settlement}
          investorUnits={Number(view.investor.amount)}
          now={now}
        />
      )}
      {timelines.error !== null && view !== null ? (
        <p className="error" role="alert">
          {timelines.error}
        </p>
      ) : null}

      <p className="disclaimer">로컬 시연 · 공급량은 예시 데이터 · 법적 검증 아님</p>
    </section>
  );
}

/**
 * The coupon rule as a stair: a tread at the base rate, one riser, a tread at
 * the stepped rate. The tread the bond stands on is solid.
 */
function RateStair({ steppedUp }: { steppedUp: boolean }) {
  const stepped = BASE_RATE_BPS + STEP_UP_BPS;
  const label = steppedUp
    ? `쿠폰 단계: 기본 ${BASE_RATE_BPS} bp에서 ${stepped} bp로 한 번 올랐습니다.`
    : `쿠폰 단계: 지금 기본 ${BASE_RATE_BPS} bp. 목표 초과나 미제출이면 ${stepped} bp로 한 번 오릅니다.`;
  return (
    <svg
      className={steppedUp ? "stair stair-up" : "stair"}
      viewBox="0 0 264 116"
      width="264"
      height="116"
      role="img"
      aria-label={label}
    >
      <path className="stair-ahead" d="M104 84V40H260" />
      <path className="stair-base" d="M4 84H104" />
      <circle className="stair-mark" cx="54" cy="84" r="6" />
      <text x="4" y="108">
        <tspan className="stair-rate">{BASE_RATE_BPS} bp</tspan>
        <tspan className="stair-note" dx="8">
          기본
        </tspan>
      </text>
      <text x="116" y="28">
        <tspan className="stair-rate stair-rate-up">{stepped} bp</tspan>
        <tspan className="stair-note" dx="8">
          초과 · 미제출
        </tspan>
      </text>
      <text className="stair-note" x="116" y="62">
        +{STEP_UP_BPS} bp · 한 번만
      </text>
    </svg>
  );
}

type Verdict = { tone: "met" | "miss" | "none"; word: string; note: string };

/** What the chain holds for this period, read against the target. */
function verdictOf(view: DemoView, pastDeadline: boolean): Verdict {
  if (view.outcome !== PERIOD_OPEN) {
    if (view.outcome === OUTCOME_MET) {
      return { tone: "met", word: "달성", note: "Crank 확정" };
    }
    return {
      tone: "miss",
      word: view.outcome === OUTCOME_MISSED_ABSENT ? "미제출" : "미달",
      note: "Crank 확정",
    };
  }
  if (view.onTime === null) {
    return pastDeadline
      ? { tone: "miss", word: "미제출", note: "Crank 전" }
      : { tone: "none", word: "보고 없음", note: "기한 전" };
  }
  return view.onTime.attainedScaled <= view.targetScaled
    ? { tone: "met", word: "달성", note: "Crank 전" }
    : { tone: "miss", word: "미달", note: "Crank 전" };
}

/** The submitted share beside the target, the verdict, and both on one track. */
function ShareRead({ view, now }: { view: DemoView | null; now: number | null }) {
  const targetScaled = view?.targetScaled ?? TARGET_SCALED;
  const attainedScaled = view?.onTime?.attainedScaled ?? null;
  const remaining = view === null || now === null ? null : view.reportDeadline - now;
  const pastDeadline = view !== null && (view.clock > view.reportDeadline || (remaining !== null && remaining < 0));
  const verdict: Verdict =
    view === null ? { tone: "none", word: "보고 없음", note: "발행 전" } : verdictOf(view, pastDeadline);
  const over = attainedScaled !== null && attainedScaled > targetScaled;

  return (
    <div className="kpi">
      <div className="kpi-head">
        <p className="label">
          비청정 연료 비중
          {view === null ? null : <span className="kpi-period">기간 {view.periodIndex}</span>}
        </p>
        {view === null || remaining === null || view.outcome !== PERIOD_OPEN ? null : (
          <p className="kpi-clock" role="timer" aria-label="보고 기한">
            <span className="k">보고 기한</span>
            <b>{remaining >= 0 ? formatRemaining(remaining) : "경과"}</b>
            <span className="kpi-clock-bar" aria-hidden="true">
              <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, remaining / DEMO_WINDOW_SECONDS))})` }} />
            </span>
          </p>
        )}
      </div>

      <div className="kpi-read">
        <p className="read">
          <span className="k">제출</span>
          <b className={attainedScaled === null ? "read-none" : over ? "read-over" : "read-met"}>
            {attainedScaled === null ? "—" : formatKpi(attainedScaled)}
          </b>
        </p>
        <p className="read-cmp" aria-hidden="true">
          {attainedScaled === null ? "" : over ? ">" : "≤"}
        </p>
        <p className="read">
          <span className="k">목표 · 이하</span>
          <b>{formatKpi(targetScaled)}</b>
        </p>
        <p className={`verdict verdict-${verdict.tone}`} role="status">
          {verdict.tone === "none" ? null : <Icon name={verdict.tone === "met" ? "check" : "cross"} />}
          <b>{verdict.word}</b>
          <span>{verdict.note}</span>
        </p>
      </div>

      <ShareRail targetScaled={targetScaled} attainedScaled={attainedScaled} />
      {view !== null && view.onTime === null && view.late !== null ? (
        <p className="kpi-late">지연 보고 {view.late.attainedLabel} · 판정 제외</p>
      ) : null}
    </div>
  );
}

function ShareRail({ targetScaled, attainedScaled }: { targetScaled: number; attainedScaled: number | null }) {
  const scale = Math.max(targetScaled * 1.6, attainedScaled === null ? 0 : attainedScaled * 1.15);
  const targetLeft = `${(targetScaled / scale) * 100}%`;
  const attainedLeft = attainedScaled === null ? "0%" : `${(attainedScaled / scale) * 100}%`;
  const over = attainedScaled !== null && attainedScaled > targetScaled;
  // The figures above the track say the same thing in text.
  return (
    <div className="rail" aria-hidden="true">
      <div className="line" />
      <div className="zone" style={{ width: targetLeft }} />
      {attainedScaled !== null ? (
        <div className={over ? "fill fill-over" : "fill"} style={{ transform: `scaleX(${attainedScaled / scale})` }} />
      ) : null}
      <div className="tick" style={{ left: targetLeft }} />
      {attainedScaled !== null ? (
        <div className={over ? "pin pin-over" : "pin"} style={{ left: attainedLeft }} />
      ) : null}
      <span className="rail-zero">0%</span>
      <span className="rail-target" style={{ left: targetLeft }}>
        목표
      </span>
    </div>
  );
}
