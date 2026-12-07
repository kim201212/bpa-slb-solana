import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { AuditorPanel } from "./AuditorPanel";
import { BondTimeline } from "./BondTimeline";
import { FlowStrip, SupplyPanel } from "./DemoGuide";
import { SettlementPanel } from "./SettlementPanel";
import { COUNT_UP_MS } from "./rateMotion";
import { useCouponMotion } from "./useCouponMotion";
import { MET_ATTAINED_SCALED, MISS_ATTAINED_SCALED } from "../../services/verifier/src/message";
import {
  DEMO_MATURITY_SECONDS,
  DEMO_WINDOW_SECONDS,
  MINT_AMOUNT,
  POLL_MS,
  RPC_URL,
  crankPeriod,
  demoConnection,
  errorText,
  formatKpi,
  loadDemo,
  openNextPeriod,
  payCoupon,
  redeemPrincipal,
  startDemo,
  submitReport,
  type DemoView,
  type WalletBeat,
} from "./chain";

const PERIOD_OPEN = 0;
const RAIL_SCALE = 8;

type ActionId = "start" | "met" | "miss" | "misreport" | "crank" | "coupon" | "next" | "redeem";

export function App() {
  const [view, setView] = useState<DemoView | null>(null);
  const [rpcError, setRpcError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<ActionId | null>(null);
  const [lastSignature, setLastSignature] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await loadDemo(demoConnection());
      setView(next);
      setRpcError(null);
    } catch (err) {
      setRpcError(errorText(err));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const next = await loadDemo(demoConnection());
        if (!cancelled) {
          setView(next);
          setRpcError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setRpcError(errorText(err));
        }
      }
    };
    if (busy) {
      return () => {
        cancelled = true;
      };
    }
    void tick();
    const timer = setInterval(() => {
      void tick();
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [busy]);

  async function run(id: ActionId, action: () => Promise<string>) {
    setBusy(true);
    setPending(id);
    setActionError(null);
    try {
      const signature = await action();
      setLastSignature(signature);
      await refresh();
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  const clockPastDeadline =
    view !== null && view.clock > view.reportDeadline
      ? `Clock sysvar ${view.clock}이 report_deadline ${view.reportDeadline}을 지났습니다.`
      : view === null
        ? "Clock sysvar를 아직 읽지 못했습니다."
        : `Clock sysvar ${view.clock}은 report_deadline ${view.reportDeadline} 이전입니다.`;

  const remaining = useCountdown(view?.clock ?? null, view?.reportDeadline ?? null);
  const next = nextAction(view);
  const showCrankHint = view !== null && crankWaiting(view);
  const showRedeemHint = view !== null && redeemWaiting(view);
  const coupon = useCouponMotion(view?.currentRateBps ?? null);

  return (
    <main className="screen" lang="ko" aria-busy={busy}>
      <section className="stage" aria-label="채권 요약">
        <p className="context-strip">부산항, 북극항로 출발항 · 비청정 연료 비중</p>
        <header className="brand">
          <p className="wordmark">부산항만공사</p>
          <p className="demo-tag">데모 · 로컬넷</p>
        </header>

        <div className="title">
          <h1>BPA 북극항로 연계 지속가능연계채권</h1>
          <p className="deck">Solana Token-2022</p>
          <p className="clause">
            비청정 연료 비중이 목표 이하면 쿠폰은 500 bp를 유지합니다. 목표를 넘거나 기한까지 보고가
            없으면 525 bp로 한 번 오르고, 이후에는 내려가지 않습니다.
          </p>
        </div>

        {view === null ? (
          <>
            <p className="side-note">
              부산항 벙커링 공급의 비청정 연료 비중입니다. 낮을수록 좋습니다. 외부 검증기관이 수치에
              서명합니다.
            </p>
            <p className="empty-lead">이 검증기에는 아직 데모 채권이 없습니다.</p>
            <p className="mono-caption">{clockPastDeadline}</p>
          </>
        ) : (
          <>
            <div className={view.ratesDiffer ? "coupon rate-error" : "coupon"}>
              <p className="label" id="coupon-label">
                쿠폰
              </p>
              <p className="rate-live" aria-live="polite">
                {coupon.announcement}
              </p>
              <p
                className={coupon.stepping ? "figure figure-step" : "figure"}
                aria-describedby="coupon-label"
                style={
                  coupon.stepping ? ({ "--count-ms": `${COUNT_UP_MS}ms` } as CSSProperties) : undefined
                }
              >
                <span className="digits">{coupon.display ?? view.currentRateBps}</span>
                <span className="unit">bp</span>
              </p>
              <p className="note">{rateNote(view)}</p>
              <p className="fine">
                기간이 확정되면 이 금리로 그 기간의 이자를 지급합니다. 지급 토큰은 데모용 원화 대역
                토큰입니다.
              </p>
              <p className="mono-caption">
                Bond.current_rate_bps {view.currentRateBps} · mint current_rate {view.mintRate}
                {view.steppedUp ? " · stepped_up" : ""}
              </p>
              {view.ratesDiffer ? (
                <p className="error" role="alert">
                  Bond.current_rate_bps와 mint current_rate가 다릅니다.
                </p>
              ) : null}
              <details className="disclosure">
                <summary>복리 산식</summary>
                <p>
                  이자 지급과 별개로, Token-2022 UI 금액은 연속 복리로 불어나며 현금 지급이 아닙니다. 공개 잔액을 exp(rate_bps
                  / 10_000 × seconds / 31_556_736)로 확대합니다. 500 bp를 1년 두면 약 ×1.0513입니다.
                </p>
              </details>
            </div>

            <div className="kpi">
              <div>
                <ShareRail view={view} />
                <p className="kpi-caption">
                  부산항 벙커링 공급의 비청정 연료 비중입니다. 낮을수록 좋습니다. 외부 검증기관이 수치에
                  서명합니다.
                </p>
                <p className="period-line">{periodStatus(view)}</p>
              </div>
              <ClockRemaining remaining={remaining} />
            </div>
            <p className="mono-caption">{clockPastDeadline}</p>
          </>
        )}

        <footer className="restrict">
          {view !== null ? (
            <>
              <div className="inner">
                <p>새 토큰 계정은 동결로 시작합니다. 허용된 지갑만 해제됩니다.</p>
                <p className="who">
                  허용 지갑 <WalletBadge wallet={view.investor} />
                </p>
                <p className="who">
                  두 번째 지갑 <WalletBadge wallet={view.outsider} />
                </p>
              </div>
              <details className="disclosure">
                <summary>지갑</summary>
                <WalletLine
                  title="허용 지갑"
                  wallet={view.investor}
                  detail={
                    view.investor.exists && !view.investor.frozen
                      ? `${view.investor.amount} 단위 보유`
                      : "해제된 잔액 없음"
                  }
                />
                <WalletLine
                  title="두 번째 지갑"
                  wallet={view.outsider}
                  detail={
                    view.outsider.exists && view.outsider.frozen && view.outsider.amount === "0"
                      ? "계정이 동결된 채로 남습니다"
                      : "동결된 0 잔액을 기대했습니다"
                  }
                />
                <p>
                  허용 지갑에 {MINT_AMOUNT} 단위를 발행합니다. 두 번째 지갑은 허용 목록에 없으므로 토큰
                  계정이 동결된 채로 남습니다.
                </p>
              </details>
            </>
          ) : null}
          <p className="disclaimer">
            로컬 시연입니다. 이 화면은 법적 검증이 아니며, 데모 서명자도 법적 검증기관이 아닙니다.
          </p>
        </footer>
      </section>

      <section className="desk" aria-label="데모 조작과 기록">
        <FlowStrip view={view}>
          {view === null ? (
            <div className="steps steps-start">
              <button
                type="button"
                className={next === "start" ? "next-action" : undefined}
                disabled={busy}
                aria-busy={pending === "start"}
                onClick={() => void run("start", () => startDemo(demoConnection()))}
              >
                로컬 데모 시작
              </button>
            </div>
          ) : (
            <div className="steps" aria-busy={busy}>
              <button
                type="button"
                className={next === "met" ? "next-action" : undefined}
                disabled={busy}
                aria-busy={pending === "met"}
                onClick={() => void run("met", () => submitReport(demoConnection(), "met"))}
              >
                달성 제출
              </button>
              <button
                type="button"
                className={next === "miss" ? "next-action" : undefined}
                disabled={busy}
                aria-busy={pending === "miss"}
                onClick={() => void run("miss", () => submitReport(demoConnection(), "miss"))}
              >
                미달 제출
              </button>
              <button
                type="button"
                className={next === "crank" ? "next-action" : undefined}
                disabled={busy || !view.crankEnabled}
                aria-busy={pending === "crank"}
                aria-describedby={showCrankHint ? "crank-hint" : undefined}
                onClick={() => void run("crank", () => crankPeriod(demoConnection()))}
              >
                Crank
              </button>
              <button
                type="button"
                className={next === "coupon" ? "next-action" : undefined}
                disabled={busy || view.settlement === null || view.settlement.couponDue === null}
                aria-busy={pending === "coupon"}
                onClick={() => void run("coupon", () => payCoupon(demoConnection()))}
              >
                이자 지급
              </button>
              <button
                type="button"
                className={next === "next" ? "next-action" : undefined}
                disabled={busy}
                aria-busy={pending === "next"}
                onClick={() => void run("next", () => openNextPeriod(demoConnection()))}
              >
                다음 기간 열기
              </button>
              <button
                type="button"
                className={next === "redeem" ? "next-action" : undefined}
                disabled={busy || view.settlement === null || !view.settlement.redeemable}
                aria-busy={pending === "redeem"}
                aria-describedby={showRedeemHint ? "redeem-hint" : undefined}
                onClick={() => void run("redeem", () => redeemPrincipal(demoConnection()))}
              >
                만기 상환
              </button>
            </div>
          )}
          {view !== null ? (
            <div className="steps-audit" lang="ko">
              <button
                type="button"
                className="misreport"
                disabled={busy}
                aria-busy={pending === "misreport"}
                aria-describedby="misreport-note"
                onClick={() => void run("misreport", () => submitReport(demoConnection(), "misreport"))}
              >
                잘못된 보고 제출
              </button>
              <p id="misreport-note">
                <b>감사 시연용.</b> 미달 문서({formatKpi(MISS_ATTAINED_SCALED)})를 commit하면서 수치는{" "}
                {formatKpi(MET_ATTAINED_SCALED)}로 서명해 보냅니다. 체인은
                서명된 수치를 그대로 받고, 해시 대조에서 <code>수치 불일치</code>로 드러납니다.
              </p>
            </div>
          ) : null}
          {showCrankHint ? (
            <p id="crank-hint" className="hint">
              기한이 지나야 Crank를 누를 수 있습니다.
            </p>
          ) : null}
          {showRedeemHint ? (
            <p id="redeem-hint" className="hint">
              만기 상환은 만기가 지나고, 확정된 기간의 이자를 모두 지급한 뒤에 누를 수 있습니다.
            </p>
          ) : null}
          {actionError !== null ? (
            <p className="error" role="alert">
              {actionError}
            </p>
          ) : null}
        </FlowStrip>

        {rpcError !== null ? (
          <p className="error" role="alert">
            {rpcError}
          </p>
        ) : null}

        {view !== null ? (
          <div>
            <div className="facts facts-compact">
              <p>
                <span>기한</span> {formatUnix(view.reportDeadline)} (unix {view.reportDeadline})
              </p>
              <p>
                <span>공급 ID</span> {view.vesselImo}
              </p>
              <p>
                <span>채권</span> <code title={view.bond}>{shortenKey(view.bond)}</code>
              </p>
            </div>
            <details className="disclosure">
              <summary>공급 ID 필드</summary>
              <p className="hint">
                공급 ID는 계정 필드 <code>vessel_imo</code>이며 숫자 ID입니다. 목표와 달성은 퍼센트입니다.
              </p>
            </details>
          </div>
        ) : null}

        <SettlementPanel view={view} />

        <SupplyPanel view={view} />

        <AuditorPanel
          bond={view?.bond ?? null}
          periodIndex={view?.periodIndex ?? null}
          onTimeHex={view?.onTime?.commitmentHex ?? null}
          lateHex={view?.late?.commitmentHex ?? null}
          onTimeAttained={view?.onTime?.attainedScaled ?? null}
          lateAttained={view?.late?.attainedScaled ?? null}
          channelSignatureHex={(view?.onTime ?? view?.late)?.channelSignatureHex ?? null}
          slotVerifier={(view?.onTime ?? view?.late)?.verifier ?? null}
        />

        <BondTimeline />

        {view !== null ? (
          <section className="reports" aria-label="보고">
            <h2>보고</h2>
            <p className="report-line">
              <span data-report="on-time">
                <span className="k">기한 내</span> {view.onTime === null ? "없음" : <ReportText slot={view.onTime} />}
              </span>
              <span data-report="late">
                <span className="k">지연</span> {view.late === null ? "없음" : <ReportText slot={view.late} />}
              </span>
            </p>
          </section>
        ) : null}

        {lastSignature !== null ? (
          <p className="hint">
            마지막 서명 <code>{lastSignature}</code>
          </p>
        ) : null}

        <p className="footer-note">
          <code>{RPC_URL}</code>을 2초마다 조회합니다. 새 기간의 보고 기한은 약 {DEMO_WINDOW_SECONDS}초
          뒤입니다. Clock sysvar가 그 기한을 지나야 Crank를 누를 수 있습니다. 만기는 데모 시작 약{" "}
          {DEMO_MATURITY_SECONDS}초 뒤입니다.
        </p>
      </section>
    </main>
  );
}

function ShareRail({ view }: { view: DemoView }) {
  const attainedLabel = attainedNow(view);
  const attained = parsePercent(attainedLabel);
  const target = parsePercent(view.targetLabel) ?? 5;
  const scale = Math.max(RAIL_SCALE, target * 1.15, attained === null ? 0 : attained * 1.15);
  const targetLeft = `${(target / scale) * 100}%`;
  const attainedLeft = attained === null ? "0%" : `${(attained / scale) * 100}%`;
  const over = attained !== null && attained > target;
  const aria =
    attained === null
      ? `목표 ${view.targetLabel}. 보고 없음.`
      : `목표 ${view.targetLabel}. 달성 ${attainedLabel}${over ? ", 목표 초과" : ""}.`;
  return (
    <div className="rail" role="img" aria-label={aria}>
      <div className="line" />
      {attained !== null ? (
        <div className={over ? "fill fill-over" : "fill"} style={{ width: attainedLeft }} />
      ) : null}
      <div className="tick" style={{ left: targetLeft }} />
      {attained !== null ? (
        <div className={over ? "pin pin-over" : "pin"} style={{ left: attainedLeft }} />
      ) : null}
      <div className="tag tag-target" style={{ left: targetLeft }}>
        <b>{view.targetLabel}</b>
        목표
      </div>
      {attained === null ? (
        <div className="tag tag-empty">
          <span>보고 없음</span>
        </div>
      ) : (
        <div className={over ? "tag tag-att tag-att-over" : "tag tag-att"} style={{ left: attainedLeft }}>
          <b>{attainedLabel}</b>
          달성
        </div>
      )}
    </div>
  );
}

function ClockRemaining({ remaining }: { remaining: number | null }) {
  if (remaining === null) {
    return null;
  }
  if (remaining < 0) {
    return (
      <div className="clock" role="status">
        <p className="k">보고 기한</p>
        <p className="v v-passed">기한 경과</p>
      </div>
    );
  }
  const fraction = Math.max(0, Math.min(1, remaining / DEMO_WINDOW_SECONDS));
  return (
    <div className="clock" role="status">
      <p className="k">남은 시간</p>
      <p className="v">{formatRemaining(remaining)}</p>
      <div className="bar" aria-hidden="true">
        <i style={{ transform: `scaleX(${fraction})` }} />
      </div>
    </div>
  );
}

function ReportText({
  slot,
}: {
  slot: { attainedLabel: string; verifier: string; submittedAt: number };
}) {
  return (
    <>
      {slot.attainedLabel}, 외부 검증기관 <code title={slot.verifier}>{shortenKey(slot.verifier)}</code>,{" "}
      {formatUnix(slot.submittedAt)}
    </>
  );
}

function WalletBadge({ wallet }: { wallet: WalletBeat }) {
  const allowed = wallet.exists && !wallet.frozen;
  const status = !wallet.exists ? "없음" : wallet.frozen ? "동결" : "해제";
  return <span className={allowed ? "badge badge-ok" : "badge badge-frozen"}>{status}</span>;
}

function WalletLine({
  title,
  wallet,
  detail,
}: {
  title: string;
  wallet: WalletBeat;
  detail: string;
}) {
  return (
    <p>
      <strong>{title}.</strong> <code>{wallet.pubkey}</code>
      {wallet.exists
        ? ` · 잔액 ${wallet.amount} · ${wallet.frozen ? "동결" : "해제"}`
        : " · 토큰 계정 없음"}
      . {detail}.
    </p>
  );
}

function periodStatus(view: DemoView): string {
  const when = view.onTime !== null ? "기한 내" : view.late !== null ? "지연" : "보고 없음";
  return `기간 ${view.periodIndex} · ${outcomeKo(view.outcomeLabel)} · ${when}`;
}

function outcomeKo(label: string): string {
  switch (label) {
    case "Open":
      return "진행";
    case "Met":
      return "달성";
    case "MissedAbsent":
      return "미제출";
    case "MissedAboveTarget":
      return "미달";
    default:
      return label;
  }
}

function rateNote(view: DemoView): string {
  if (!view.steppedUp) {
    return "기본 금리입니다. 목표를 달성하는 동안 유지됩니다.";
  }
  if (view.outcomeLabel === "MissedAboveTarget") {
    return "목표 미달 뒤 500 bp에서 올랐습니다. 다시 내려가지 않습니다.";
  }
  return "500 bp에서 올랐습니다. 다시 내려가지 않습니다.";
}

function nextAction(view: DemoView | null): ActionId | null {
  if (view === null) {
    return "start";
  }
  if (view.outcome !== PERIOD_OPEN) {
    if (view.settlement !== null && view.settlement.couponDue !== null) {
      return "coupon";
    }
    // The first period leads to the second, so the demo shows both rates before the principal.
    if (view.periodIndex === 0) {
      return "next";
    }
    return view.settlement !== null && view.settlement.redeemable ? "redeem" : null;
  }
  if (view.crankEnabled || view.onTime !== null) {
    return "crank";
  }
  return view.periodIndex === 0 ? "met" : "miss";
}

function crankWaiting(view: DemoView): boolean {
  return view.outcome === PERIOD_OPEN && !view.crankEnabled && view.clock <= view.reportDeadline;
}

/** The second period is closed and paid, and only the maturity is still ahead. */
function redeemWaiting(view: DemoView): boolean {
  const settlement = view.settlement;
  return (
    settlement !== null &&
    !settlement.redeemed &&
    !settlement.redeemable &&
    view.periodIndex > 0 &&
    view.outcome !== PERIOD_OPEN
  );
}

function attainedNow(view: DemoView): string {
  if (view.onTime !== null) {
    return view.onTime.attainedLabel;
  }
  if (view.late !== null) {
    return view.late.attainedLabel;
  }
  return "no report yet";
}

function parsePercent(label: string): number | null {
  const match = /^(-?\d+(?:\.\d+)?)%$/.exec(label.trim());
  if (match === null) {
    return null;
  }
  return Number(match[1]);
}

function shortenKey(value: string): string {
  if (value.length <= 8) {
    return value;
  }
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function formatRemaining(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function useCountdown(clock: number | null, deadline: number | null): number | null {
  const [now, setNow] = useState<number | null>(clock);

  useEffect(() => {
    if (clock === null) {
      setNow(null);
      return;
    }
    const sampledAt = Date.now();
    const tick = () => {
      const elapsed = Math.floor((Date.now() - sampledAt) / 1000);
      const next = clock + elapsed;
      setNow((current) => (current === next ? current : next));
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [clock]);

  if (now === null || deadline === null) {
    return null;
  }
  return deadline - now;
}

function formatUnix(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
}
