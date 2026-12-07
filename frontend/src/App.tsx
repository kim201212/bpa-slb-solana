import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { AuditorPanel } from "./AuditorPanel";
import { BondTimeline } from "./BondTimeline";
import { FlowStrip, SupplyPanel } from "./DemoGuide";
import { COUNT_UP_MS } from "./rateMotion";
import { useCouponMotion } from "./useCouponMotion";
import { MET_ATTAINED_SCALED, MISS_ATTAINED_SCALED } from "../../services/verifier/src/message";
import {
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
  startDemo,
  submitReport,
  type DemoView,
  type WalletBeat,
} from "./chain";

const PERIOD_OPEN = 0;
const RAIL_SCALE = 8;

type ActionId = "start" | "met" | "miss" | "misreport" | "crank" | "next";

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
      ? `Clock sysvar ${view.clock} is past report_deadline ${view.reportDeadline}.`
      : view === null
        ? "Clock sysvar is unread."
        : `Clock sysvar ${view.clock} is still at or before report_deadline ${view.reportDeadline}.`;

  const remaining = useCountdown(view?.clock ?? null, view?.reportDeadline ?? null);
  const next = nextAction(view);
  const showCrankHint = view !== null && crankWaiting(view);
  const coupon = useCouponMotion(view?.currentRateBps ?? null);

  return (
    <main className="screen" aria-busy={busy}>
      <section className="stage" aria-label="Bond summary">
        <p className="context-strip" lang="ko">
          부산항 → 북극항로 출발항 · 비청정연료 공급 비중 KPI
        </p>
        <header className="brand">
          <p className="wordmark">
            Busan Port Authority <span lang="ko">부산항만공사</span>
          </p>
          <p className="demo-tag">Demo, localnet</p>
        </header>

        <div className="title">
          <h1 lang="ko">BPA 친환경 북극항로 연계 SLB</h1>
          <p className="deck">Sustainability-linked bond, Token-2022 on Solana</p>
          <p className="clause" lang="ko">
            비청정 연료 비중이 목표(%) 이하면 500bp를 유지합니다. 목표를 넘거나 기한까지 보고가
            없으면 525bp로 한 번 오르고, 그 뒤에는 내려가지 않습니다.
          </p>
        </div>

        {view === null ? (
          <>
            <p className="side-note">
              KPI: non-clean-fuel share of Busan port bunkering supply. Lower is better. An external
              verifier signs the figure.
            </p>
            <ExampleDataNote />
            <p className="empty-lead">No demo bond on this validator yet.</p>
            <p className="mono-caption">{clockPastDeadline}</p>
          </>
        ) : (
          <>
            <div className={view.ratesDiffer ? "coupon rate-error" : "coupon"}>
              <p className="label" id="coupon-label">
                Coupon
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
              <p className="fine">Display rate only. No coupon is paid in this demo.</p>
              <p className="mono-caption">
                Bond.current_rate_bps {view.currentRateBps} · mint current_rate {view.mintRate}
                {view.steppedUp ? " · stepped_up" : ""}
              </p>
              {view.ratesDiffer ? (
                <p className="error" role="alert">
                  Bond current_rate_bps and the mint current_rate differ.
                </p>
              ) : null}
              <details className="disclosure">
                <summary>Compounding formula</summary>
                <p>
                  The Token-2022 UI amount compounds continuously and is not a cash payment. It scales the
                  public balance by exp(rate_bps / 10_000 × seconds / 31_556_736). At 500 bp for one year
                  that is about ×1.0513.
                </p>
              </details>
            </div>

            <div className="kpi">
              <div>
                <ShareRail view={view} />
                <p className="kpi-caption">
                  Non-clean-fuel share of Busan port bunkering supply. Lower is better. An external
                  verifier signs the figure. Period {view.periodIndex} · {view.outcomeLabel}.
                </p>
              </div>
              <ClockRemaining remaining={remaining} />
            </div>
            <ExampleDataNote />
            <p className="mono-caption">{clockPastDeadline}</p>
          </>
        )}

        <footer className="restrict">
          {view !== null ? (
            <>
              <div className="inner">
                <p>New token accounts start frozen. Only allowlisted wallets are thawed.</p>
                <p className="who">
                  Allowlisted wallet <WalletBadge wallet={view.investor} />
                </p>
                <p className="who">
                  Second wallet <WalletBadge wallet={view.outsider} />
                </p>
              </div>
              <details className="disclosure">
                <summary>Wallet accounts</summary>
                <WalletLine
                  title="Allowlisted wallet"
                  wallet={view.investor}
                  detail={
                    view.investor.exists && !view.investor.frozen
                      ? `holds ${view.investor.amount} units`
                      : "no thawed balance"
                  }
                />
                <WalletLine
                  title="Second wallet"
                  wallet={view.outsider}
                  detail={
                    view.outsider.exists && view.outsider.frozen && view.outsider.amount === "0"
                      ? "account stays frozen"
                      : "expected a frozen zero balance"
                  }
                />
                <p>
                  The allowlisted wallet is minted {MINT_AMOUNT} units. The second wallet is never
                  allowlisted, so its token account stays frozen.
                </p>
              </details>
            </>
          ) : null}
          <p className="disclaimer">
            Local demonstration only. This screen is not a legal verification. The demo signer is not a
            legal verification.
          </p>
        </footer>
      </section>

      <section className="desk" aria-label="Demo controls and records">
        <FlowStrip view={view} />

        <div>
          <h2>Demo steps</h2>
          {view === null ? (
            <div className="steps steps-start">
              <button
                type="button"
                className={next === "start" ? "next-action" : undefined}
                disabled={busy}
                aria-busy={pending === "start"}
                onClick={() => void run("start", () => startDemo(demoConnection()))}
              >
                Start local demo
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
                Submit met
              </button>
              <button
                type="button"
                className={next === "miss" ? "next-action" : undefined}
                disabled={busy}
                aria-busy={pending === "miss"}
                onClick={() => void run("miss", () => submitReport(demoConnection(), "miss"))}
              >
                Submit miss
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
                className={next === "next" ? "next-action" : undefined}
                disabled={busy}
                aria-busy={pending === "next"}
                onClick={() => void run("next", () => openNextPeriod(demoConnection()))}
              >
                Open next period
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
                <b>감사 시연용.</b> Miss 문서({formatKpi(MISS_ATTAINED_SCALED)})를 commit하면서 숫자는{" "}
                {formatKpi(MET_ATTAINED_SCALED)}로 서명해 보냅니다. 체인은
                서명된 숫자를 그대로 받고, 해시 대조에서 <code>number mismatch</code>로 드러납니다.
              </p>
            </div>
          ) : null}
          {showCrankHint ? (
            <p id="crank-hint" className="hint">
              Crank stays off until the deadline passes.
            </p>
          ) : null}
          {actionError !== null ? (
            <p className="error" role="alert">
              {actionError}
            </p>
          ) : null}
        </div>

        {rpcError !== null ? (
          <p className="error" role="alert">
            {rpcError}
          </p>
        ) : null}

        {view !== null ? (
          <div>
            <div className="facts facts-compact">
              <p>
                <span>Deadline</span> {formatUnix(view.reportDeadline)} (unix {view.reportDeadline})
              </p>
              <p>
                <span>Supply ID</span> {view.vesselImo}
              </p>
              <p>
                <span>Bond</span> <code title={view.bond}>{shortenKey(view.bond)}</code>
              </p>
            </div>
            <details className="disclosure">
              <summary>Supply ID field</summary>
              <p className="hint">
                Supply ID is the account field <code>vessel_imo</code>, a numeric ID. Target and attained
                are percent.
              </p>
            </details>
          </div>
        ) : null}

        <SupplyPanel view={view} />

        <AuditorPanel
          periodIndex={view?.periodIndex ?? null}
          onTimeHex={view?.onTime?.commitmentHex ?? null}
          lateHex={view?.late?.commitmentHex ?? null}
          onTimeAttained={view?.onTime?.attainedScaled ?? null}
          lateAttained={view?.late?.attainedScaled ?? null}
        />

        <BondTimeline />

        {view !== null ? (
          <section className="reports" aria-label="Reports">
            <h2>Reports</h2>
            <p className="report-line">
              <span data-report="on-time">
                <span className="k">On-time</span> {view.onTime === null ? "None" : <ReportText slot={view.onTime} />}
              </span>
              <span data-report="late">
                <span className="k">Late</span> {view.late === null ? "None" : <ReportText slot={view.late} />}
              </span>
            </p>
          </section>
        ) : null}

        {lastSignature !== null ? (
          <p className="hint">
            Last signature <code>{lastSignature}</code>
          </p>
        ) : null}

        <p className="footer-note">
          Polls <code>{RPC_URL}</code> every 2 seconds. Each new period stores a report deadline about{" "}
          {DEMO_WINDOW_SECONDS} seconds ahead. Crank stays off until the Clock sysvar is past that
          deadline.
        </p>
      </section>
    </main>
  );
}

function ExampleDataNote() {
  return (
    <p className="example-note">
      <span lang="ko">공급량 수치는 데모용 예시 데이터이며 부산항만공사 통계가 아닙니다.</span>
      {" · "}
      Supply figures are example data for this demo, not a BPA statistic.
    </p>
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
      ? `Target ${view.targetLabel}. No report yet.`
      : `Target ${view.targetLabel}. Attained ${attainedLabel}${over ? ", above target" : ""}.`;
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
        Target
      </div>
      {attained === null ? (
        <div className="tag tag-empty">
          <span>No report yet</span>
        </div>
      ) : (
        <div className={over ? "tag tag-att tag-att-over" : "tag tag-att"} style={{ left: attainedLeft }}>
          <b>{attainedLabel}</b>
          Attained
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
        <p className="k">Report deadline</p>
        <p className="v v-passed">Deadline passed</p>
      </div>
    );
  }
  const fraction = Math.max(0, Math.min(1, remaining / DEMO_WINDOW_SECONDS));
  return (
    <div className="clock" role="status">
      <p className="k">Time left</p>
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
      {slot.attainedLabel}, external verifier <code title={slot.verifier}>{shortenKey(slot.verifier)}</code>,{" "}
      {formatUnix(slot.submittedAt)}
    </>
  );
}

function WalletBadge({ wallet }: { wallet: WalletBeat }) {
  const allowed = wallet.exists && !wallet.frozen;
  const status = !wallet.exists ? "missing" : wallet.frozen ? "frozen" : "thawed";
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
        ? ` · balance ${wallet.amount} · ${wallet.frozen ? "frozen" : "thawed"}`
        : " · token account missing"}
      . {detail}.
    </p>
  );
}

function rateNote(view: DemoView): string {
  if (!view.steppedUp) {
    return "Base rate, held while the target is met.";
  }
  if (view.outcomeLabel === "MissedAboveTarget") {
    return "Stepped up from 500 bp after a missed target. It does not step down.";
  }
  return "Stepped up from 500 bp. It does not step down.";
}

function nextAction(view: DemoView | null): ActionId | null {
  if (view === null) {
    return "start";
  }
  if (view.outcome !== PERIOD_OPEN) {
    return view.periodIndex === 0 ? "next" : null;
  }
  if (view.crankEnabled || view.onTime !== null) {
    return "crank";
  }
  return view.periodIndex === 0 ? "met" : "miss";
}

function crankWaiting(view: DemoView): boolean {
  return view.outcome === PERIOD_OPEN && !view.crankEnabled && view.clock <= view.reportDeadline;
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
