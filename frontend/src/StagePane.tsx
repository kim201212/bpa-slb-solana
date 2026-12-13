import { type CSSProperties } from "react";
import { CouponSchedule, type BondTimelines } from "./BondTimeline";
import { periodPercent, quarterInYear, quarterName, type BondTerms, type QuarterCell } from "./bondTerms";
import { DEMO_WINDOW_SECONDS, TARGET_SCALED, formatCash, formatKpi, type DemoView } from "./chain";
import { isDevnetDemo, usesBrowserChannel } from "./demoMode";
import { annualPercent } from "./demoFlow";
import { Icon, formatRemaining } from "./Ledger";
import type { ObservationView } from "./observation";
import { COUNT_UP_MS } from "./rateMotion";
import { useCouponMotion } from "./useCouponMotion";

const OUTCOME_MET = 1;
const OUTCOME_MISSED_ABSENT = 2;

/**
 * The left half. It stays put while the steps change on the right: the coupon
 * as an annual rate and its one step, the KPI quarter's share against the
 * target, and the schedule of every quarter's coupon.
 */
export function StagePane({
  runId,
  view,
  now,
  timelines,
  terms,
  observation,
  cells,
}: {
  /** Names one run of the demo. The schedule starts over with it. */
  runId: string | null;
  view: DemoView | null;
  /** The chain clock, ticking between polls. */
  now: number | null;
  timelines: BondTimelines;
  terms: BondTerms;
  /** The KPI quarter. `null` before the bond exists. */
  observation: ObservationView | null;
  cells: readonly QuarterCell[];
}) {
  const coupon = useCouponMotion(view?.currentRateBps ?? null);
  const bond = view === null ? null : (timelines.bonds?.find((row) => row.address === view.bond) ?? null);
  const rate = view?.currentRateBps ?? terms.baseRateBps;
  const stepped = terms.baseRateBps + terms.stepUpBps;
  const following = quarterName(terms.observationPeriod + 1);
  const perUnit = cells.find((cell) => cell.rateBps === rate)?.perUnit ?? null;
  // The KPI quarter closed without a step: the one chance to step up has passed.
  const held = observation?.phase === "closed" && view?.steppedUp === false;

  return (
    <section className="stage" aria-label="채권 요약">
      <header className="brand">
        <p className="wordmark">부산항만공사</p>
        <p className="demo-tag">{isDevnetDemo() ? "데모 · devnet" : "데모 · 로컬넷"}</p>
      </header>
      <h1>BPA 북극항로 연계 지속가능연계채권</h1>

      <div className="rate">
        <div className={view?.ratesDiffer ? "coupon rate-error" : "coupon"}>
          <p className="label" id="coupon-label">
            {view === null ? "쿠폰 · 발행 조건" : "쿠폰"}
          </p>
          <p className="rate-live" aria-live="polite">
            {coupon.announcement === "" ? "" : `쿠폰 ${annualPercent(rate)}`}
          </p>
          <p
            className={coupon.stepping ? "figure figure-step" : "figure"}
            aria-describedby="coupon-label"
            style={coupon.stepping ? ({ "--count-ms": `${COUNT_UP_MS}ms` } as CSSProperties) : undefined}
          >
            <span className="unit">연</span>
            <span className="digits">{((coupon.display ?? rate) / 100).toFixed(2)}</span>
            <span className="unit">%</span>
          </p>
        </div>
        <RateStair terms={terms} steppedUp={view?.steppedUp ?? false} held={held} />
        <p className="rate-caption">
          분기 {periodPercent(rate, terms.couponsPerYear)} · {rate} bp
          {perUnit === null ? "" : ` · 단위당 ${formatCash(perUnit)}`}
          {view?.steppedUp
            ? ` · ${following} 이자부터 적용`
            : held
              ? ` · ${quarterName(terms.observationPeriod)} 달성 · 만기까지 유지`
              : ` · 미달 시 ${following}부터 ${annualPercent(stepped)}`}
        </p>
        {view?.ratesDiffer ? (
          <p className="error" role="alert">
            채권 쿠폰 {annualPercent(view.currentRateBps)} ≠ 토큰 표시 금리 {annualPercent(view.mintRate)}
          </p>
        ) : null}
      </div>

      <ShareRead view={view} terms={terms} observation={observation} now={now} />

      {view === null || observation === null ? (
        <p className="empty-lead">이 검증기에는 아직 데모 채권이 없습니다.</p>
      ) : (
        <CouponSchedule
          key={runId ?? "none"}
          bond={bond}
          entering={timelines.entering}
          settlement={view.settlement}
          investorUnits={Number(view.investor.amount)}
          now={now}
          terms={terms}
          cells={cells}
          observation={observation}
        />
      )}
      {timelines.stale ? (
        <p className="stale-data" role="status">
          stale data
        </p>
      ) : timelines.error !== null && view !== null ? (
        <p className="error" role="alert">
          {timelines.error}
        </p>
      ) : null}

      <p className="disclaimer">
        {isDevnetDemo() ? "devnet 시연" : "로컬 시연"} · 공급량은 예시 데이터 · 법적 검증 아님
        {usesBrowserChannel()
          ? " · 비공개 채널은 이 브라우저 안의 대역(stand-in)입니다. 실제 게이트웨이가 아니며, 이 탭을 닫으면 원문이 사라집니다."
          : ""}
      </p>
    </section>
  );
}

/**
 * The coupon rule as a stair: a tread at the base rate, one riser, a tread at
 * the stepped rate. The tread the bond stands on is solid.
 */
function RateStair({
  terms,
  steppedUp,
  held,
}: {
  terms: BondTerms;
  steppedUp: boolean;
  /** The KPI was met, so the upper tread will not be taken. */
  held: boolean;
}) {
  const base = annualPercent(terms.baseRateBps);
  const stepped = annualPercent(terms.baseRateBps + terms.stepUpBps);
  const label = steppedUp
    ? `쿠폰 단계: 기본 ${base}에서 ${stepped}로 한 번 올랐습니다.`
    : held
      ? `쿠폰 단계: 기본 ${base} 유지. KPI를 달성해 ${stepped}로 오르지 않습니다.`
      : `쿠폰 단계: 지금 기본 ${base}. 목표 초과나 미제출이면 다음 분기부터 ${stepped}로 한 번 오릅니다.`;
  return (
    <svg
      className={steppedUp ? "stair stair-up" : held ? "stair stair-held" : "stair"}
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
        <tspan className="stair-rate">{base}</tspan>
        <tspan className="stair-note" dx="8">
          기본
        </tspan>
      </text>
      <text x="116" y="28">
        <tspan className="stair-rate stair-rate-up">{stepped}</tspan>
        <tspan className="stair-note" dx="8">
          한 번만
        </tspan>
      </text>
      <text className="stair-note" x="116" y="62">
        미달 · 미제출 시 +{terms.stepUpBps} bp
      </text>
    </svg>
  );
}

/** `provisional`: an audit mismatch with no ruling. A miss that is not final, so it is not drawn as one. */
type Verdict = { tone: "met" | "miss" | "provisional" | "none"; word: string; note: string };

/** What the chain holds for the KPI quarter, read against the target. */
function verdictOf(observation: ObservationView, pastDeadline: boolean): Verdict {
  const quarter = quarterName(observation.index);
  if (observation.phase === "ahead") {
    return { tone: "none", word: `${quarter}에 판정`, note: "판정 전" };
  }
  if (observation.phase === "closed") {
    if (observation.outcome === OUTCOME_MET) {
      return { tone: "met", word: "달성", note: `${quarter} 확정` };
    }
    // Above target, no audit in the audit window, or an upheld audit mismatch: each is a miss.
    return {
      tone: "miss",
      word: observation.outcome === OUTCOME_MISSED_ABSENT ? "미제출" : "미달",
      note: `${quarter} 확정`,
    };
  }
  if (observation.onTime === null) {
    return pastDeadline
      ? { tone: "miss", word: "미제출", note: "확정 전" }
      : { tone: "none", word: "보고 대기", note: "기한 전" };
  }
  if (observation.crankBlock === "audit-disputed") {
    // The coupon has not moved. The resolver's ruling makes it a miss or sets it aside.
    return { tone: "provisional", word: "잠정 미달", note: "확정 대기" };
  }
  if (observation.crankBlock === "audit-pending" && pastDeadline) {
    return { tone: "none", word: "감사 대기", note: "확정 전" };
  }
  const { standing } = observation;
  if (observation.auditRequired && pastDeadline && standing !== "match" && standing !== "overturned") {
    // An upheld mismatch, or a report no audit covered in the audit window.
    return { tone: "miss", word: "미달", note: "확정 전" };
  }
  return observation.onTime.attainedScaled <= observation.targetScaled
    ? { tone: "met", word: "달성", note: "확정 전" }
    : { tone: "miss", word: "미달", note: "확정 전" };
}

/**
 * The KPI is tested once. Before that quarter the block says when; during it,
 * the submitted share beside the target and the deadline; after it, the result.
 */
function ShareRead({
  view,
  terms,
  observation,
  now,
}: {
  view: DemoView | null;
  terms: BondTerms;
  observation: ObservationView | null;
  now: number | null;
}) {
  const targetScaled = observation?.targetScaled ?? TARGET_SCALED;
  const ahead = observation === null || observation.phase === "ahead";
  const attainedScaled = observation?.attainedScaled ?? null;
  const deadline = observation?.phase === "open" ? observation.reportDeadline : null;
  const remaining = deadline === null || now === null ? null : deadline - now;
  const pastDeadline =
    view !== null && deadline !== null && (view.clock > deadline || (remaining !== null && remaining < 0));
  const index = terms.observationPeriod;
  const verdict: Verdict =
    observation === null
      ? { tone: "none", word: `${quarterName(index)}에 판정`, note: "발행 전" }
      : verdictOf(observation, pastDeadline);
  const over = attainedScaled !== null && attainedScaled > targetScaled;

  return (
    <div className="kpi">
      <div className="kpi-head">
        <p className="label">
          비청정 연료 비중
          <span className="kpi-period">
            KPI 판정 {quarterName(index)} · {quarterInYear(index, terms.couponsPerYear)} 1회
          </span>
        </p>
        {remaining === null ? null : (
          <p className="kpi-clock" role="timer" aria-label="보고 기한">
            <span className="k">보고 기한</span>
            <b>{remaining >= 0 ? formatRemaining(remaining) : "경과"}</b>
            <span className="kpi-clock-bar" aria-hidden="true">
              <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, remaining / DEMO_WINDOW_SECONDS))})` }} />
            </span>
          </p>
        )}
      </div>

      <div className={ahead ? "kpi-read kpi-read-ahead" : "kpi-read"}>
        {ahead ? null : (
          <>
            <p className="read">
              <span className="k">제출</span>
              <b className={attainedScaled === null ? "read-none" : over ? "read-over" : "read-met"}>
                {attainedScaled === null ? "—" : formatKpi(attainedScaled)}
              </b>
            </p>
            <p className="read-cmp" aria-hidden="true">
              {attainedScaled === null ? "" : over ? ">" : "≤"}
            </p>
          </>
        )}
        <p className="read">
          <span className="k">목표 · 이하</span>
          <b>{formatKpi(targetScaled)}</b>
        </p>
        <p className={`verdict verdict-${verdict.tone}`} role="status">
          {verdict.tone === "none" ? null : (
            <Icon name={verdict.tone === "met" ? "check" : verdict.tone === "miss" ? "cross" : "mark"} />
          )}
          <b>{verdict.word}</b>
          <span>{verdict.note}</span>
        </p>
      </div>

      <ShareRail targetScaled={targetScaled} attainedScaled={ahead ? null : attainedScaled} />
      {observation !== null && observation.onTime === null && observation.late !== null ? (
        <p className="kpi-late">지연 보고 {observation.late.attainedLabel} · 판정 제외</p>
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
