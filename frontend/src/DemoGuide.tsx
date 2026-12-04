import { useEffect, useState, type ReactNode } from "react";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "../../services/verifier/src/commitment";
import { BASE_RATE_BPS, STEP_UP_BPS, type DemoView } from "./chain";
import { couponEffect, demoFlow } from "./demoFlow";
import { demoDocument, disclosedDocumentFor } from "./periodCommitment";
import { DEFAULT_CLEAN_FUELS, scaledToPercent, supplyBreakdown } from "./supplyBreakdown";
import "./DemoGuide.css";

type Kind = "met" | "miss";

/**
 * The #76 example-data sentence. The stage and the supply rows each show it
 * once. The Korean half is that fixed sentence, not a heading gloss.
 */
export function ExampleDataNote({ where = "stage" }: { where?: "stage" | "desk" }) {
  return (
    <p className={where === "desk" ? "example-note example-note-desk" : "example-note"}>
      <span lang="ko">공급량 수치는 데모용 예시 데이터이며 부산항만공사 통계가 아닙니다.</span>
      {" · "}
      Supply figures are example data for this demo, not a BPA statistic.
    </p>
  );
}

/**
 * One reporting period as a single line of names. The current step is marked.
 * The sentence sits above whatever actions the page passes in.
 */
export function FlowStrip({ view, children }: { view: DemoView | null; children?: ReactNode }) {
  const flow = demoFlow(
    view === null
      ? null
      : {
          periodIndex: view.periodIndex,
          outcome: view.outcome,
          outcomeLabel: view.outcomeLabel,
          clock: view.clock,
          reportDeadline: view.reportDeadline,
          hasOnTimeReport: view.onTime !== null,
          currentRateBps: view.currentRateBps,
        },
  );
  return (
    <section className="flow" aria-label="Demo steps">
      <ol className="flow-steps">
        {flow.steps.map((step) => (
          <li
            key={step.id}
            className={`flow-step flow-${step.state}`}
            aria-current={step.state === "current" ? "step" : undefined}
          >
            <span className="flow-name" lang="ko">
              {step.title}
            </span>
            {step.state === "skipped" ? <span className="sr-only"> skipped</span> : null}
          </li>
        ))}
      </ol>
      <p className="flow-now" role="status">
        {flow.now}
      </p>
      {children}
    </section>
  );
}

/**
 * The supply document a Submit button sends, as rows: fuel, tonnes, clean or
 * not, the share that comes out, and which parts go on chain.
 */
export function SupplyPanel({ view }: { view: DemoView | null }) {
  const periodIndex = view?.periodIndex ?? 0;
  const onTimeHex = view?.onTime?.commitmentHex ?? null;
  const lateHex = view?.late?.commitmentHex ?? null;
  const onChainHex = onTimeHex ?? lateHex;
  const onChainKind = onChainHex === null ? null : kindOf(periodIndex, onChainHex);
  const suggested: Kind = onChainKind ?? (periodIndex === 0 ? "met" : "miss");
  const [kind, setKind] = useState<Kind>(suggested);

  // Follow the chain: a new period or a new report moves the preview to that document.
  useEffect(() => {
    setKind(suggested);
  }, [suggested, periodIndex, onChainHex]);

  const document = demoDocument(kind, periodIndex);
  const breakdown = supplyBreakdown(document);
  const commitment = commitDocument(document, parseSalt(DEMO_SALT_HEX)).commitment.toString("hex");
  const target = parsePercent(view?.targetLabel) ?? 5;
  const submitted = onChainKind === kind;
  const slot = onTimeHex !== null ? "on-time" : "late";
  const holds = submitted
    ? `Period ${periodIndex} holds this document (${slot}).`
    : `Submit ${kind} will send this document.`;

  return (
    <section className="supply" aria-label="Supply data">
      <h2>Supply</h2>
      <div className="supply-preview">
        <div className="supply-toggle" role="group" aria-label="Preview a document">
          <button
            type="button"
            className="supply-tab"
            aria-pressed={kind === "met"}
            onClick={() => setKind("met")}
          >
            Met
          </button>
          <button
            type="button"
            className="supply-tab"
            aria-pressed={kind === "miss"}
            onClick={() => setKind("miss")}
          >
            Miss
          </button>
        </div>
        <p className="supply-holds">{holds}</p>
      </div>

      {breakdown === null ? (
        <p className="hint">This document cannot be shown as a table.</p>
      ) : (
        <>
          <ExampleDataNote where="desk" />
          <table className="supply-table">
            <thead>
              <tr>
                <th scope="col">Fuel</th>
                <th scope="col" className="num">
                  Tonnes
                </th>
                <th scope="col">Clean</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.rows.map((row) => (
                <tr key={row.fuel}>
                  <th scope="row">{row.fuel}</th>
                  <td className="num">{formatTonnes(row.tonnes)}</td>
                  <td>{row.clean ? "clean" : "not clean"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td className="num">{formatTonnes(breakdown.totalTonnes)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
          <p className="supply-footnote">{cleanFootnote(breakdown.cleanFuels)}</p>

          <Verdict
            nonClean={breakdown.nonCleanTonnes}
            total={breakdown.totalTonnes}
            attainedScaled={breakdown.attainedScaled}
            target={target}
            steppedUp={view?.steppedUp ?? false}
          />

          <p className="supply-custody">
            The attained share and the commitment hash go on chain. The rows and the salt stay off
            chain. The auditor re-hashes the disclosed document.
          </p>
          <details className="disclosure">
            <summary>On-chain and off-chain values</summary>
            <dl className="supply-values">
              <dt>attained</dt>
              <dd>
                <code>{breakdown.attainedScaled}</code> = {scaledToPercent(breakdown.attainedScaled)}%, on
                chain
              </dd>
              <dt>commitment</dt>
              <dd>
                <code title={commitment}>
                  {commitment.slice(0, 8)}…{commitment.slice(-4)}
                </code>
                , SHA-256 of the document and the salt, on chain
              </dd>
              <dt>signature</dt>
              <dd>64-byte ed25519 signature from the external verifier, on chain</dd>
              <dt>rows</dt>
              <dd>the tonnes in the table, off chain</dd>
              <dt>salt</dt>
              <dd>32 bytes mixed into the hash, off chain</dd>
            </dl>
          </details>
          <p className="supply-jump-line">
            <a className="supply-jump" href="#auditor-check">
              Auditor check
            </a>
          </p>
        </>
      )}
    </section>
  );
}

function Verdict({
  nonClean,
  total,
  attainedScaled,
  target,
  steppedUp,
}: {
  nonClean: number;
  total: number;
  attainedScaled: number;
  target: number;
  /** The bond already took its one step-up. The coupon never steps down. */
  steppedUp: boolean;
}) {
  const percent = scaledToPercent(attainedScaled);
  // Compare the scaled integers, the way the program does, not the rounded labels.
  const met = attainedScaled <= Math.round(target * 1_000_000);
  return (
    <div className="supply-hero">
      <p className="supply-calc">
        non-clean {formatTonnes(nonClean)} t ÷ total {formatTonnes(total)} t ={" "}
        <span className="supply-share">{percent}%</span>
      </p>
      <p className="supply-vs">vs {target.toFixed(3)}% target</p>
      <p className="supply-effect">{couponEffect(met, steppedUp, BASE_RATE_BPS, STEP_UP_BPS)}</p>
    </div>
  );
}

function kindOf(periodIndex: number, onChainHex: string): Kind | null {
  const document = disclosedDocumentFor(periodIndex, onChainHex);
  if (document === null) {
    return null;
  }
  const met = commitDocument(demoDocument("met", periodIndex), parseSalt(DEMO_SALT_HEX));
  return met.commitment.toString("hex") === onChainHex.toLowerCase() ? "met" : "miss";
}

function parsePercent(label: string | undefined): number | null {
  if (label === undefined) {
    return null;
  }
  const match = /^(\d+(?:\.\d+)?)%$/.exec(label.trim());
  return match === null ? null : Number(match[1]);
}

function formatTonnes(value: number): string {
  return value.toLocaleString("en-US");
}

function cleanFootnote(fuels: string[]): string {
  const got = [...fuels].map((name) => name.toLowerCase()).sort();
  const expected = [...DEFAULT_CLEAN_FUELS].map((name) => name.toLowerCase()).sort();
  const isDefault = got.length === expected.length && got.every((name, index) => name === expected[index]);
  if (isDefault) {
    return "The clean set is ammonia, biofuel, hydrogen and methanol, and LNG is not counted as clean.";
  }
  return `The clean set in this document is ${fuels.join(", ")}.`;
}
