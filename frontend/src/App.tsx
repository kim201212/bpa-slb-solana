import { useCallback, useEffect, useState } from "react";
import { AuditorPanel } from "./AuditorPanel";
import { useBondTimelines } from "./BondTimeline";
import { Icon, TxLog, formatRemaining, useChainNow, type TxEntry } from "./Ledger";
import { StagePane } from "./StagePane";
import { CloseStep, CouponStep, CrankStep, ReportStep, StartStep, StepRail, type ActionId } from "./Steps";
import {
  POLL_MS,
  crankPeriod,
  demoConnection,
  errorText,
  loadDemo,
  openNextPeriod,
  payCoupon,
  redeemPrincipal,
  startDemo,
  submitReport,
  type DemoView,
  type TxReport,
} from "./chain";
import { demoFlow, type FlowInput, type FlowStepId, type FlowView } from "./demoFlow";
import "./Desk.css";

const TX_LOG_KEY = "slb-demo-tx-log";
const STEP_ORDER: FlowStepId[] = ["start", "report", "audit", "crank", "coupon", "close"];

export function App() {
  const [view, setView] = useState<DemoView | null>(null);
  const [rpcError, setRpcError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<ActionId | null>(null);
  const [txs, setTxs] = useState<TxEntry[]>([]);
  /** The step the presenter chose to look at. `null` follows the flow. */
  const [pinned, setPinned] = useState<FlowStepId | null>(null);
  /** The period whose report went through the hash check in this tab. */
  const [auditedPeriod, setAuditedPeriod] = useState<number | null>(null);
  /** Bumped after each action, so the period rows reload with the click. */
  const [pulse, setPulse] = useState(0);

  const refresh = useCallback(async (): Promise<DemoView | null | undefined> => {
    try {
      const next = await loadDemo(demoConnection());
      setView(next);
      setRpcError(null);
      return next;
    } catch (err) {
      setRpcError(errorText(err));
      return undefined;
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

  // The payment mint is new on every start, so it names one run of the demo.
  // The log survives a reload of that run and is dropped on a fresh validator.
  const runId = view?.settlement?.paymentMint ?? null;
  useEffect(() => {
    if (runId !== null) {
      setTxs((current) => (current.length > 0 ? current : storedLog(runId)));
    }
  }, [runId]);
  useEffect(() => {
    if (runId !== null && txs.length > 0) {
      window.sessionStorage.setItem(TX_LOG_KEY, JSON.stringify({ run: runId, entries: txs }));
    }
  }, [runId, txs]);

  const bondGone = view === null;
  useEffect(() => {
    if (bondGone) {
      setTxs([]);
      setPinned(null);
      setAuditedPeriod(null);
    }
  }, [bondGone]);

  const flow = demoFlow(flowInput(view, auditedPeriod));
  const shown = pinned ?? flow.current;
  const timelines = useBondTimelines(pulse);
  const now = useChainNow(view?.clock ?? null);

  async function run(
    id: ActionId,
    step: FlowStepId,
    label: string | null,
    action: (report: TxReport) => Promise<string>,
  ) {
    const period = step === "start" ? null : (view?.periodIndex ?? null);
    // The last step is named for what it does this period. The click knows which it was.
    const stepTitle =
      id === "next" ? "다음 기간" : id === "redeem" ? "만기 상환" : (flow.steps.find((item) => item.id === step)?.title ?? step);
    const record: TxReport = (tx) => {
      setTxs((list) => [...list, { ...tx, id: list.length + 1, step, stepTitle, period }]);
    };
    setBusy(true);
    setPending(id);
    setActionError(null);
    try {
      const signature = await action(record);
      if (label !== null) {
        record({ label, signature, layer: "l1" });
      }
      const next = await refresh();
      setPulse((value) => value + 1);
      // Stay on the step that just ran, so its result and its TX are on screen.
      // A new period has nothing to show for this step: go to its first one.
      setPinned(next !== undefined && id !== "next" ? step : null);
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  const next = busy ? pending : nextAction(view, flow);
  const titles = Object.fromEntries(flow.steps.map((step) => [step.id, step.title])) as Record<FlowStepId, string>;
  const stepTxs = (step: FlowStepId) =>
    txs.filter((entry) => entry.step === step && (step === "start" || entry.period === (view?.periodIndex ?? null)));
  // Behind the flow, the way forward is the filled button. At the end there is no forward.
  const behind = !flow.finished && STEP_ORDER.indexOf(shown) < STEP_ORDER.indexOf(flow.current);
  const nav =
    shown === flow.current ? null : (
      <button
        type="button"
        className={behind && !busy ? "step-nav next-action" : "step-nav quiet"}
        onClick={() => {
          setActionError(null);
          setPinned(null);
        }}
      >
        {behind ? "다음" : "현재 단계"}: {titles[flow.current]}
        {waitText(view, flow, now)}
        <Icon name="arrow" />
      </button>
    );
  // One filled button per view: the step's own action, or the way forward.
  const common = { busy, pending, next: behind ? null : next, nav };
  const slot = view?.onTime ?? view?.late ?? null;

  return (
    <main className="screen" lang="ko" aria-busy={busy}>
      <StagePane view={view} now={now} timelines={timelines} />

      <section className="desk" aria-label="데모 조작과 기록">
        <StepRail
          flow={flow}
          shown={shown}
          onSelect={(id) => {
            setActionError(null);
            setPinned(id === flow.current ? null : id);
          }}
        />

        <div className="desk-body">
          {rpcError !== null ? (
            <p className="error" role="alert">
              {rpcError}
            </p>
          ) : null}
          {shown === "start" || view === null ? (
            <StartStep
              {...common}
              view={view}
              txs={stepTxs("start")}
              onStart={() => void run("start", "start", null, (report) => startDemo(demoConnection(), report))}
            />
          ) : null}
          {view !== null && shown === "report" ? (
            <ReportStep
              {...common}
              view={view}
              txs={stepTxs("report")}
              onSubmit={(kind) =>
                void run(kind, "report", "submit_kpi_report", (report) =>
                  submitReport(demoConnection(), kind, report),
                )
              }
            />
          ) : null}
          <div hidden={view === null || shown !== "audit"}>
            <AuditorPanel
              bond={view?.bond ?? null}
              periodIndex={view?.periodIndex ?? null}
              onTimeHex={view?.onTime?.commitmentHex ?? null}
              lateHex={view?.late?.commitmentHex ?? null}
              onTimeAttained={view?.onTime?.attainedScaled ?? null}
              lateAttained={view?.late?.attainedScaled ?? null}
              channelSignatureHex={slot?.channelSignatureHex ?? null}
              slotVerifier={slot?.verifier ?? null}
              onInteract={() => setPinned("audit")}
              onAudited={setAuditedPeriod}
              nav={nav}
            />
          </div>
          {view !== null && shown === "crank" ? (
            <CrankStep
              {...common}
              view={view}
              now={now}
              row={
                timelines.bonds
                  ?.find((bond) => bond.address === view.bond)
                  ?.periods.find((period) => period.index === view.periodIndex) ?? null
              }
              txs={stepTxs("crank")}
              onCrank={() => void run("crank", "crank", "crank_period", () => crankPeriod(demoConnection()))}
            />
          ) : null}
          {view !== null && shown === "coupon" ? (
            <CouponStep
              {...common}
              view={view}
              txs={stepTxs("coupon")}
              onPay={() => void run("coupon", "coupon", "pay_coupon", () => payCoupon(demoConnection()))}
            />
          ) : null}
          {view !== null && shown === "close" ? (
            <CloseStep
              {...common}
              view={view}
              now={now}
              flow={flow}
              txs={stepTxs("close")}
              onNext={() => void run("next", "close", "open_next_period", () => openNextPeriod(demoConnection()))}
              onRedeem={() =>
                void run("redeem", "close", "fund_principal + redeem_principal", () =>
                  redeemPrincipal(demoConnection()),
                )
              }
            />
          ) : null}

          {actionError !== null ? (
            <p className="error" role="alert">
              {actionError}
            </p>
          ) : null}
        </div>

        <TxLog entries={txs} />
      </section>
    </main>
  );
}

function flowInput(view: DemoView | null | undefined, auditedPeriod: number | null): FlowInput | null {
  if (view === null || view === undefined) {
    return null;
  }
  return {
    periodIndex: view.periodIndex,
    outcome: view.outcome,
    clock: view.clock,
    reportDeadline: view.reportDeadline,
    hasOnTimeReport: view.onTime !== null,
    audited: auditedPeriod === view.periodIndex,
    cash:
      view.settlement === null
        ? null
        : {
            couponPaid: view.settlement.currentCouponPaid,
            couponDuePeriod: view.settlement.couponDue,
            matured: view.settlement.matured,
            redeemed: view.settlement.redeemed,
          },
  };
}

/** The button the flow asks for. `null` while it waits on the clock, or at the end. */
function nextAction(view: DemoView | null, flow: FlowView): ActionId | null {
  if (view === null) {
    return "start";
  }
  if (flow.finished) {
    return null;
  }
  switch (flow.current) {
    case "report":
      return view.periodIndex === 0 ? "met" : "miss";
    case "audit":
    case "crank":
      return "crank";
    case "coupon":
      return "coupon";
    case "close":
      return flow.closeAction;
    default:
      return null;
  }
}

/** ` · 0:21` while the current step waits on the clock. */
function waitText(view: DemoView | null, flow: FlowView, now: number | null): string {
  if (view === null || now === null || flow.wait === null) {
    return "";
  }
  const until = flow.wait === "deadline" ? view.reportDeadline + 1 : (view.settlement?.maturity ?? now);
  const remaining = until - now;
  return remaining > 0 ? ` · ${formatRemaining(remaining)}` : "";
}

function storedLog(runId: string): TxEntry[] {
  try {
    const raw = window.sessionStorage.getItem(TX_LOG_KEY);
    if (raw === null) {
      return [];
    }
    const stored = JSON.parse(raw) as { run?: unknown; entries?: unknown };
    return stored.run === runId && Array.isArray(stored.entries) ? (stored.entries as TxEntry[]) : [];
  } catch {
    return [];
  }
}
