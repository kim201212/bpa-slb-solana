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
  /** The report that went through the hash check in this tab. A replaced report is a new one. */
  const [auditedReport, setAuditedReport] = useState<string | null>(null);
  /** The run the log and the two marks above belong to. */
  const [logRun, setLogRun] = useState<string | null>(null);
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
  // Reset while rendering, so no effect ever sees one run's log under another run's id.
  if (view === null && logRun !== null) {
    setLogRun(null);
    setTxs([]);
    setPinned(null);
    setAuditedReport(null);
  } else if (runId !== null && runId !== logRun) {
    setLogRun(runId);
    if (logRun === null) {
      // The start click logged its transactions before the mint was on screen. They are this run's.
      setTxs((current) => (current.length > 0 ? current : storedLog(runId)));
    } else {
      // Another run replaced this one between two polls. Nothing of the old one carries over.
      setTxs(storedLog(runId));
      setPinned(null);
      setAuditedReport(null);
    }
  }
  useEffect(() => {
    if (logRun !== null && txs.length > 0) {
      window.sessionStorage.setItem(TX_LOG_KEY, JSON.stringify({ run: logRun, entries: txs }));
    }
  }, [logRun, txs]);

  const flow = demoFlow(flowInput(view, auditedReport));
  const shown = pinned ?? flow.current;
  const timelines = useBondTimelines(pulse);
  const now = useChainNow(view?.clock ?? null);

  async function run(
    id: ActionId,
    step: FlowStepId,
    label: string | null,
    action: (report: TxReport) => Promise<string>,
    /** The period the transaction acts on, when that is not the one on screen. */
    actsOn?: number | null,
  ) {
    const period = step === "start" ? null : (actsOn ?? view?.periodIndex ?? null);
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
  // A coupon can be paid for an earlier period. It still shows on the step that paid it.
  const stepTxs = (step: FlowStepId) =>
    txs.filter(
      (entry) =>
        entry.step === step &&
        (step === "start" ||
          (step === "coupon" && entry.period !== null && view !== null
            ? entry.period <= view.periodIndex
            : entry.period === (view?.periodIndex ?? null))),
    );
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
  const row =
    view === null
      ? null
      : (timelines.bonds
          ?.find((bond) => bond.address === view.bond)
          ?.periods.find((period) => period.index === view.periodIndex) ?? null);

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
              row={row}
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
              onAudited={() => setAuditedReport(reportKey(view))}
              nav={nav}
            />
          </div>
          {view !== null && shown === "crank" ? (
            <CrankStep
              {...common}
              view={view}
              now={now}
              row={row}
              txs={stepTxs("crank")}
              onCrank={() => void run("crank", "crank", "crank_period", () => crankPeriod(demoConnection()))}
            />
          ) : null}
          {view !== null && shown === "coupon" ? (
            <CouponStep
              {...common}
              view={view}
              txs={stepTxs("coupon")}
              onPay={() =>
                void run(
                  "coupon",
                  "coupon",
                  "pay_coupon",
                  () => payCoupon(demoConnection()),
                  view.settlement?.couponDue,
                )
              }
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
                // It funds the vault only when the vault is short, so it names its own transaction.
                void run("redeem", "close", null, (report) => redeemPrincipal(demoConnection(), report))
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

/**
 * Names one report: the period, the slot's commitment, its channel transaction
 * and the signed number. A report sent over an earlier one gets a new name.
 */
function reportKey(view: DemoView | null): string | null {
  const slot = view?.onTime ?? view?.late ?? null;
  if (view === null || slot === null) {
    return null;
  }
  return [view.bond, view.periodIndex, slot.commitmentHex, slot.channelSignatureHex, slot.attainedScaled].join(":");
}

function flowInput(view: DemoView | null | undefined, auditedReport: string | null): FlowInput | null {
  if (view === null || view === undefined) {
    return null;
  }
  return {
    periodIndex: view.periodIndex,
    outcome: view.outcome,
    clock: view.clock,
    reportDeadline: view.reportDeadline,
    hasOnTimeReport: view.onTime !== null,
    audited: auditedReport !== null && auditedReport === reportKey(view),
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
      // Met, missed, then met again at the stepped rate.
      return view.periodIndex === 1 ? "miss" : "met";
    case "audit":
    case "crank":
      return "crank";
    case "coupon":
      return "coupon";
    case "close":
      // Before maturity the redeem button is disabled. Nothing is the next thing to press.
      return flow.wait === null ? flow.closeAction : null;
    default:
      return null;
  }
}

/** ` · 0:21` while the current step's own button waits on the clock. The audit has no such button. */
function waitText(view: DemoView | null, flow: FlowView, now: number | null): string {
  if (view === null || now === null || flow.wait === null) {
    return "";
  }
  if (flow.current !== "crank" && flow.current !== "close") {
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
