import { useCallback, useEffect, useState } from "react";
import { AuditorPanel } from "./AuditorPanel";
import { BondTimeline } from "./BondTimeline";
import {
  DEMO_WINDOW_SECONDS,
  MINT_AMOUNT,
  POLL_MS,
  RPC_URL,
  crankPeriod,
  demoConnection,
  errorText,
  loadDemo,
  openNextPeriod,
  startDemo,
  submitReport,
  type DemoView,
} from "./chain";

export function App() {
  const [view, setView] = useState<DemoView | null>(null);
  const [rpcError, setRpcError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setActionError(null);
    try {
      const signature = await action();
      setLastSignature(signature);
      await refresh();
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const clockPastDeadline =
    view !== null && view.clock > view.reportDeadline
      ? `Clock sysvar ${view.clock} is past report_deadline ${view.reportDeadline}.`
      : view === null
        ? "Clock sysvar is unread."
        : `Clock sysvar ${view.clock} is still at or before report_deadline ${view.reportDeadline}.`;

  return (
    <main>
      <p className="issuer">BPA</p>
      <h1>부산항 벙커링 지속가능연계채권 (demo)</h1>
      <p className="step-up">
        비청정 연료 비중이 목표(%) 이하면 500bp를 유지합니다. 목표를 넘거나 기한까지 보고가
        없으면 525bp로 한 번 오르고, 그 뒤에는 내려가지 않습니다.
      </p>
      <p className="side-note">
        Issuer: Busan Port Authority (부산항만공사). KPI: non-clean-fuel share of Busan port
        bunkering supply. Lower is better. An external verifier signs the figure.
      </p>
      <p className="side-note">
        The Token-2022 UI amount compounds continuously and is not a cash payment. It scales the
        public balance by exp(rate_bps / 10_000 × seconds / 31_556_736). At 500 bp for one year
        that is about ×1.0513.
      </p>
      <p className="disclaimer">
        Local demonstration only. This screen is not a legal verification. The demo signer is
        not a legal verification.
      </p>

      <section className="panel">
        <p>
          Polls <code>{RPC_URL}</code> every 2 seconds. Each new period stores a report deadline
          about {DEMO_WINDOW_SECONDS} seconds ahead. Crank stays off until the Clock sysvar is
          past that deadline.
        </p>
        <p className="clock">{clockPastDeadline}</p>
        {rpcError !== null ? (
          <p className="error" role="alert">
            {rpcError}
          </p>
        ) : null}
      </section>

      {view === null ? (
        <section className="panel">
          <p>No demo bond on this validator yet.</p>
          <button type="button" disabled={busy} onClick={() => void run(() => startDemo(demoConnection()))}>
            Start local demo
          </button>
        </section>
      ) : (
        <>
          <section className={view.ratesDiffer ? "rate rate-error" : "rate"}>
            <p className="rate-label">Coupon</p>
            <p className="rate-figure" aria-label="coupon basis points">
              {view.currentRateBps}
              <span> bp</span>
            </p>
            <p>
              Bond.current_rate_bps {view.currentRateBps} · mint current_rate {view.mintRate}
              {view.steppedUp ? " · stepped_up" : ""}
            </p>
            {view.ratesDiffer ? (
              <p className="error" role="alert">
                Bond current_rate_bps and the mint current_rate differ.
              </p>
            ) : null}
          </section>

          <section className="panel facts">
            <p>
              <span>Supply ID</span> {view.vesselImo}
            </p>
            <p>
              <span>Target</span> {view.targetLabel}
            </p>
            <p>
              <span>Deadline</span> {formatUnix(view.reportDeadline)} (unix {view.reportDeadline})
            </p>
            <p>
              <span>Period</span> {view.periodIndex} · {view.outcomeLabel}
            </p>
            <p>
              <span>Bond</span> <code>{view.bond}</code>
            </p>
            <div className="hint">
              Supply ID is the account field <code>vessel_imo</code>, a numeric ID. Target and
              attained are percent. Whether LNG counts as clean is undecided.
            </div>
          </section>

          <section className="panel">
            <h2>On-time report</h2>
            {view.onTime === null ? <p>None</p> : <ReportLine slot={view.onTime} />}
            <h2>Late report</h2>
            {view.late === null ? <p>None</p> : <ReportLine slot={view.late} />}
          </section>

          <section className="panel">
            <h2>Wallets</h2>
            <WalletLine
              title="Allowlisted wallet"
              wallet={view.investor}
              detail={view.investor.exists && !view.investor.frozen ? `holds ${view.investor.amount} units` : "no thawed balance"}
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
            <p className="hint">
              The allowlisted wallet is minted {MINT_AMOUNT} units. The second wallet is never
              allowlisted, so its token account stays frozen.
            </p>
          </section>

          <section className="actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => submitReport(demoConnection(), "met"))}
            >
              Submit met
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => submitReport(demoConnection(), "miss"))}
            >
              Submit miss
            </button>
            <button
              type="button"
              disabled={busy || !view.crankEnabled}
              onClick={() => void run(() => crankPeriod(demoConnection()))}
            >
              Crank
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => openNextPeriod(demoConnection()))}
            >
              Open next period
            </button>
          </section>
        </>
      )}

      <AuditorPanel
        onTimeHex={view?.onTime?.commitmentHex ?? null}
        lateHex={view?.late?.commitmentHex ?? null}
      />

      {actionError !== null ? (
        <p className="error" role="alert">
          {actionError}
        </p>
      ) : null}
      {lastSignature !== null ? (
        <p className="hint">
          Last signature <code>{lastSignature}</code>
        </p>
      ) : null}
      <BondTimeline />
    </main>
  );
}

function ReportLine({ slot }: { slot: { attainedLabel: string; ratingLetter: string; verifier: string; submittedAt: number } }) {
  return (
    <p>
      {slot.attainedLabel}, rating {slot.ratingLetter}, external verifier{" "}
      <code>{slot.verifier}</code>,{" "}
      {formatUnix(slot.submittedAt)}
    </p>
  );
}

function WalletLine({
  title,
  wallet,
  detail,
}: {
  title: string;
  wallet: { pubkey: string; exists: boolean; amount: string; frozen: boolean };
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

function formatUnix(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
}
