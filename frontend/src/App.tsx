import { useCallback, useEffect, useRef, useState } from "react";
import { AuditorPanel } from "./AuditorPanel";
import { useBondTimelines } from "./BondTimeline";
import { quarterName, scheduleCells, type BondTerms, type QuarterCell } from "./bondTerms";
import { Icon, TxLog, formatRemaining, useChainNow, type TxEntry } from "./Ledger";
import { StagePane } from "./StagePane";
import { CloseStep, CouponRunStep, CrankStep, ReportStep, StartStep, StepRail, type ActionId } from "./Steps";
import {
  BASE_RATE_BPS,
  COUPONS_PER_YEAR,
  FACE_VALUE,
  OBSERVATION_PERIOD,
  POLL_MS,
  STEP_UP_BPS,
  TOTAL_PERIODS,
  couponPerUnit,
  crankPeriod,
  openDemoConnection,
  errorText,
  loadDemo,
  loadPeriodReport,
  payQuarters,
  moveToNextBond,
  redeemPrincipal,
  resolveAudit,
  startDemo,
  submitAudit,
  submitReport,
  type DemoView,
  type PeriodReport,
  type TxReport,
} from "./chain";
import { demoFlow, type FlowInput, type FlowStepId, type FlowView } from "./demoFlow";
import { demoRpcUrls, droppedPrimaryRpcHost, prepareDemoRpcs } from "./demoMode";
import { observationOf, type ObservationView } from "./observation";
import { keepSnapshot, publicRpcError, rpcHost } from "./rpcRead";
import "./Desk.css";

const TX_LOG_KEY = "slb-demo-tx-log";
const STEP_ORDER: FlowStepId[] = ["start", "early", "report", "audit", "crank", "late", "close"];

export function App() {
  const [view, setView] = useState<DemoView | null>(null);
  const [rpcError, setRpcError] = useState<string | null>(null);
  /** The last successful read is still on screen after a later read failed. */
  const [stale, setStale] = useState(false);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<ActionId | null>(null);
  const [txs, setTxs] = useState<TxEntry[]>([]);
  /** The step the presenter chose to look at. `null` follows the flow. */
  const [pinned, setPinned] = useState<FlowStepId | null>(null);
  /** The run the log and the pinned step belong to. */
  const [logRun, setLogRun] = useState<string | null>(null);
  /** Bumped after each action, so the period records reload with the click. */
  const [pulse, setPulse] = useState(0);
  const [droppedRpcHost, setDroppedRpcHost] = useState<string | null>(null);
  const [clusterHost, setClusterHost] = useState("rpc");

  const applyRead = useCallback((next: DemoView | null): DemoView | null => {
    viewRef.current = next;
    setView(next);
    setStale(false);
    setRpcError(null);
    return next;
  }, []);

  const applyReadFailure = useCallback((err: unknown): void => {
    const kept = keepSnapshot(viewRef.current, true, null);
    viewRef.current = kept.snapshot;
    setView(kept.snapshot);
    setStale(kept.stale);
    setRpcError(kept.stale ? null : publicRpcError(err));
  }, []);

  const refresh = useCallback(async (): Promise<DemoView | null | undefined> => {
    try {
      return applyRead(await loadDemo(await openDemoConnection()));
    } catch (err) {
      applyReadFailure(err);
      return undefined;
    }
  }, [applyRead, applyReadFailure]);

  useEffect(() => {
    let cancelled = false;
    void prepareDemoRpcs().then(() => {
      if (cancelled) {
        return;
      }
      setDroppedRpcHost(droppedPrimaryRpcHost());
      const urls = demoRpcUrls();
      if (urls[0] !== undefined) {
        setClusterHost(rpcHost(urls[0]));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const next = await loadDemo(await openDemoConnection());
        if (!cancelled) {
          applyRead(next);
        }
      } catch (err) {
        if (!cancelled) {
          applyReadFailure(err);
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
  }, [applyRead, applyReadFailure, busy]);

  // The payment mint is new on every start, so it names one run of the demo.
  // The log survives a reload of that run and is dropped on a fresh validator.
  const runId = view?.settlement?.paymentMint ?? null;
  // Reset while rendering, so no effect ever sees one run's log under another run's id.
  if (view === null && logRun !== null) {
    setLogRun(null);
    setTxs([]);
    setPinned(null);
  } else if (runId !== null && runId !== logRun) {
    setLogRun(runId);
    if (logRun === null) {
      // The start click logged its transactions before the mint was on screen. They are this run's.
      setTxs((current) => (current.length > 0 ? current : storedLog(runId)));
    } else {
      // Another run replaced this one between two polls. Nothing of the old one carries over.
      setTxs(storedLog(runId));
      setPinned(null);
    }
  }
  useEffect(() => {
    if (logRun !== null && txs.length > 0) {
      window.sessionStorage.setItem(TX_LOG_KEY, JSON.stringify({ run: logRun, entries: txs }));
    }
  }, [logRun, txs]);

  const terms = termsOf(view);
  const timelines = useBondTimelines(pulse);
  const now = useChainNow(view?.clock ?? null);
  const observedReport = useObservationReport(view, terms.observationPeriod, runId, pulse);
  const observedRow =
    view === null
      ? null
      : (timelines.bonds
          ?.find((bond) => bond.address === view.bond)
          ?.periods.find((period) => period.index === terms.observationPeriod) ?? null);
  const observation =
    view === null ? null : observationOf(view, terms.observationPeriod, terms.baseRateBps, observedReport, observedRow);

  // The audit mark is the chain's: a reload, or another tab, reads the same verdict.
  const flow = demoFlow(flowInput(view, terms, observation));
  const shown = pinned ?? flow.current;
  const cells = view === null || observation === null ? [] : cellsOf(view, terms, observation, txs);

  /** Leave the redeemed bond and show 발행 for the next bond number. Nothing is sent. */
  async function again() {
    setBusy(true);
    setPending("again");
    setActionError(null);
    try {
      await moveToNextBond(await openDemoConnection());
      await refresh();
      setPulse((value) => value + 1);
      setPinned(null);
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  async function run(
    id: ActionId,
    step: FlowStepId,
    label: string | null,
    action: (report: TxReport) => Promise<string>,
  ) {
    // A report, an audit, a ruling and a crank act on the quarter on screen. A coupon names its own quarter.
    const quarter =
      step === "report" || step === "audit" || step === "crank" ? (view?.periodIndex ?? null) : null;
    const stepTitle = flow.steps.find((item) => item.id === step)?.title ?? step;
    const record: TxReport = (tx) => {
      setTxs((list) => [...list, { ...tx, id: list.length + 1, step, stepTitle, period: tx.actsOn ?? quarter }]);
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
      // The first coupon run ends with the report window already open: follow the flow to the report.
      setPinned(next !== undefined && id !== "early" ? step : null);
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  const next = busy ? pending : nextAction(view, flow);
  const titles = Object.fromEntries(flow.steps.map((step) => [step.id, step.title])) as Record<FlowStepId, string>;
  const stepTxs = (step: FlowStepId) => txs.filter((entry) => entry.step === step);
  // Behind the flow, the way forward is the filled button. At the end there is no forward.
  const behind = !flow.finished && STEP_ORDER.indexOf(shown) < STEP_ORDER.indexOf(flow.current);
  // The crank step with no audit on chain has nothing to press: the audit is the way forward from it.
  const held = shown === "crank" && flow.current === "audit";
  const nav =
    shown === flow.current ? null : (
      <button
        type="button"
        className={(behind || held) && !busy ? "step-nav next-action" : "step-nav quiet"}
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
  const common = { terms, busy, pending, next: behind ? null : next, nav };
  const slot = observation?.onTime ?? observation?.late ?? null;
  const observationIndex = terms.observationPeriod;

  return (
    <main className="screen" lang="ko" aria-busy={busy}>
      <StagePane
        runId={runId}
        view={view}
        now={now}
        timelines={timelines}
        terms={terms}
        observation={observation}
        cells={cells}
      />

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
          {stale ? (
            <p className="stale-data" role="status">
              stale data
            </p>
          ) : null}
          {droppedRpcHost !== null ? (
            <p className="error" role="alert">
              설정 RPC {droppedRpcHost}는 devnet이 아닙니다. devnet으로만 진행합니다.
            </p>
          ) : null}
          {rpcError !== null ? (
            <p className="error" role="alert">
              {rpcError}
            </p>
          ) : null}
          {shown === "start" || view === null ? (
            <StartStep
              {...common}
              title={titles.start}
              view={view}
              txs={stepTxs("start")}
              clusterHost={clusterHost}
              onStart={() => void run("start", "start", null, async (report) => startDemo(await openDemoConnection(), report))}
            />
          ) : null}
          {view !== null && shown === "early" ? (
            <CouponRunStep
              {...common}
              id="early"
              title={titles.early}
              first={0}
              last={observationIndex - 1}
              cells={cells}
              blocked={view.schedule === null ? "이자 일정 없음" : null}
              txs={stepTxs("early")}
              // One transaction per quarter. Each reports itself, with its quarter.
              onPay={() => void run("early", "early", null, async (report) => payQuarters(await openDemoConnection(), report))}
            />
          ) : null}
          {view !== null && observation !== null && shown === "report" ? (
            <ReportStep
              {...common}
              title={titles.report}
              observation={observation}
              auditRequired={view.auditPolicy !== null}
              now={now}
              txs={stepTxs("report")}
              onSubmit={(kind) =>
                void run(kind, "report", "submit_kpi_report", async (report) =>
                  submitReport(await openDemoConnection(), kind, report),
                )
              }
            />
          ) : null}
          <div hidden={view === null || shown !== "audit"}>
            <AuditorPanel
              bond={view?.bond ?? null}
              periodIndex={view === null ? null : observationIndex}
              onTimeHex={observation?.onTime?.commitmentHex ?? null}
              lateHex={observation?.late?.commitmentHex ?? null}
              onTimeAttained={observation?.onTime?.attainedScaled ?? null}
              lateAttained={observation?.late?.attainedScaled ?? null}
              channelSignatureHex={slot?.channelSignatureHex ?? null}
              slotVerifier={slot?.verifier ?? null}
              lead={flow.current === "audit"}
              onInteract={() => setPinned("audit")}
              policy={view?.auditPolicy ?? null}
              audit={view?.audit ?? null}
              // The program takes a verdict while the quarter is open and the resolver has not ruled.
              canSubmit={observation?.phase === "open" && (view?.audit?.resolution ?? "none") === "none"}
              busy={busy}
              sending={pending === "audit"}
              onSubmitAudit={(verdict, recomputedScaled) =>
                void run("audit", "audit", "submit_audit", async () =>
                  submitAudit(await openDemoConnection(), verdict, recomputedScaled),
                )
              }
              txs={stepTxs("audit")}
              nav={nav}
            />
          </div>
          {view !== null && observation !== null && shown === "crank" ? (
            <CrankStep
              {...common}
              title={titles.crank}
              view={view}
              observation={observation}
              cells={cells}
              now={now}
              txs={stepTxs("crank")}
              onCrank={() => void run("crank", "crank", "crank_period", async () => crankPeriod(await openDemoConnection()))}
              onResolve={(uphold) =>
                void run(uphold ? "uphold" : "overturn", "crank", "resolve_audit", async () =>
                  resolveAudit(await openDemoConnection(), uphold),
                )
              }
            />
          ) : null}
          {view !== null && observation !== null && shown === "late" ? (
            <CouponRunStep
              {...common}
              id="late"
              title={titles.late}
              first={observationIndex}
              last={terms.totalPeriods - 1}
              cells={cells}
              blocked={observation.phase === "closed" ? null : `${quarterName(observationIndex)} KPI 확정 후`}
              txs={stepTxs("late")}
              onPay={() => void run("late", "late", null, async (report) => payQuarters(await openDemoConnection(), report))}
            />
          ) : null}
          {view !== null && shown === "close" ? (
            <CloseStep
              {...common}
              title={titles.close}
              view={view}
              now={now}
              txs={stepTxs("close")}
              onAgain={() => void again()}
              onRedeem={() =>
                // It funds the vault only when the vault is short, so it names its own transaction.
                void run("redeem", "close", null, async (report) => redeemPrincipal(await openDemoConnection(), report))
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

/** The schedule the bond stores. Before the bond exists, the one the start click will set. */
function termsOf(view: DemoView | null): BondTerms {
  return {
    totalPeriods: view?.schedule?.totalPeriods ?? TOTAL_PERIODS,
    couponsPerYear: view?.schedule?.couponsPerYear ?? COUPONS_PER_YEAR,
    observationPeriod: view?.schedule?.observationPeriod ?? OBSERVATION_PERIOD,
    baseRateBps: BASE_RATE_BPS,
    stepUpBps: STEP_UP_BPS,
  };
}

/**
 * The report slots of the KPI quarter. The polled view has them while the bond
 * is on that quarter. Later quarters hold no report, so the last slots seen
 * are kept, and read once from the chain after a reload.
 */
function useObservationReport(
  view: DemoView | null,
  observationPeriod: number,
  runId: string | null,
  pulse: number,
): PeriodReport | null {
  const [held, setHeld] = useState<{ run: string; report: PeriodReport } | null>(null);
  const onQuarter = view !== null && view.periodIndex === observationPeriod;
  const live: PeriodReport | null = onQuarter
    ? { periodIndex: observationPeriod, onTime: view.onTime, late: view.late }
    : null;
  const liveKey = live === null ? null : JSON.stringify(live);
  useEffect(() => {
    if (runId !== null && liveKey !== null) {
      setHeld({ run: runId, report: JSON.parse(liveKey) as PeriodReport });
    }
  }, [runId, liveKey]);

  const past = view !== null && view.periodIndex > observationPeriod;
  const have = held !== null && held.run === runId;
  useEffect(() => {
    if (!past || have || runId === null) {
      return undefined;
    }
    let cancelled = false;
    void openDemoConnection()
      .then((connection) => loadPeriodReport(connection, observationPeriod))
      .then((report) => {
        if (!cancelled) {
          setHeld({ run: runId, report });
        }
      })
      .catch(() => {
        // The next action bumps `pulse` and this reads again. The steps show no report until then.
      });
    return () => {
      cancelled = true;
    };
  }, [past, have, runId, observationPeriod, pulse]);

  return live ?? (have ? held.report : null);
}

function flowInput(
  view: DemoView | null,
  terms: BondTerms,
  observation: ObservationView | null,
): FlowInput | null {
  if (view === null) {
    return null;
  }
  return {
    periodIndex: view.periodIndex,
    outcome: view.outcome,
    clock: view.clock,
    reportDeadline: view.reportDeadline,
    hasOnTimeReport: view.onTime !== null,
    auditRequired: view.auditPolicy !== null,
    audited: view.audit !== null && view.audit.fresh,
    crankBlock: view.crankBlock,
    totalPeriods: terms.totalPeriods,
    observationPeriod: terms.observationPeriod,
    observationOutcome: view.periodIndex > terms.observationPeriod ? (observation?.outcome ?? null) : null,
    cash:
      view.settlement === null
        ? null
        : {
            couponsPaid: view.settlement.coupons.length,
            matured: view.settlement.matured,
            redeemed: view.settlement.redeemed,
          },
  };
}

/**
 * One cell per quarter. While a coupon run is sending, the polled view stands
 * still, so the count of confirmed `pay_coupon` transactions runs ahead of it.
 */
function cellsOf(
  view: DemoView,
  terms: BondTerms,
  observation: ObservationView,
  txs: readonly TxEntry[],
): QuarterCell[] {
  const faceValue = view.settlement?.faceValue ?? FACE_VALUE;
  const confirmed = txs.reduce(
    (count, tx) => (tx.period !== null && tx.label.includes("pay_coupon") ? Math.max(count, tx.period + 1) : count),
    0,
  );
  return scheduleCells({
    totalPeriods: terms.totalPeriods,
    observationPeriod: terms.observationPeriod,
    baseRateBps: terms.baseRateBps,
    currentRateBps: view.currentRateBps,
    observationClosed: observation.phase === "closed",
    units: Number(view.investor.amount),
    coupons: view.settlement?.coupons ?? [],
    paidCount: view.settlement === null ? 0 : confirmed,
    perUnit: (rateBps) => couponPerUnit(faceValue, rateBps, terms.couponsPerYear),
  });
}

/** The button the flow asks for. `null` while it waits on the clock, or at the end. */
function nextAction(view: DemoView | null, flow: FlowView): ActionId | null {
  if (view === null || view.settlement === null) {
    return "start";
  }
  if (flow.finished) {
    return null;
  }
  switch (flow.current) {
    case "early":
      return "early";
    case "report":
      // The miss is the story the demo tells.
      return "miss";
    case "crank":
      // A mismatch with no ruling: the ruling comes before the crank, and the miss is the story.
      return flow.provisional ? "uphold" : "crank";
    case "late":
      return "late";
    case "close":
      // Before maturity the redeem button is disabled. Nothing is the next thing to press.
      return flow.wait === null ? "redeem" : null;
    default:
      // The audit panel fills its own buttons: load, check, then send the verdict.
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
