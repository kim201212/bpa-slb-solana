import { useEffect, useState } from "react";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "../../services/verifier/src/commitment";
import { BASE_RATE_BPS, STEP_UP_BPS, type DemoView } from "./chain";
import { couponEffect, demoFlow } from "./demoFlow";
import { demoDocument, disclosedDocumentFor } from "./periodCommitment";
import { scaledToPercent, supplyBreakdown } from "./supplyBreakdown";
import "./DemoGuide.css";

type Kind = "met" | "miss";

const STATE_WORD = { done: "완료", current: "지금", todo: "대기", skipped: "건너뜀" } as const;

/** The five steps of one period, with the current one marked and one line on what to press. */
export function FlowStrip({ view }: { view: DemoView | null }) {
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
    <section className="flow" aria-label="Demo flow" lang="ko">
      <h2>
        데모 흐름 <span className="en">How one period runs</span>
        {view !== null ? <span className="flow-period">Period {view.periodIndex}</span> : null}
      </h2>
      <ol className="flow-steps">
        {flow.steps.map((step, index) => (
          <li
            key={step.id}
            className={`flow-step flow-${step.state}`}
            aria-current={step.state === "current" ? "step" : undefined}
          >
            <span className="flow-num" aria-hidden="true">
              {step.state === "done" ? "✓" : index + 1}
            </span>
            <span className="flow-title">{step.title}</span>
            <span className="flow-gloss" lang="en">
              {step.gloss}
            </span>
            <span className="flow-state">{STATE_WORD[step.state]}</span>
          </li>
        ))}
      </ol>
      <p className="flow-now" role="status">
        <b>지금</b> {flow.now}
      </p>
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

  // Follow the chain: a new period or a new report moves the tab to that document.
  useEffect(() => {
    setKind(suggested);
  }, [suggested, periodIndex, onChainHex]);

  const document = demoDocument(kind, periodIndex);
  const breakdown = supplyBreakdown(document);
  const commitment = commitDocument(document, parseSalt(DEMO_SALT_HEX)).commitment.toString("hex");
  const target = parsePercent(view?.targetLabel) ?? 5;
  const submitted = onChainKind === kind;
  const slot = onTimeHex !== null ? "on-time" : "late";
  // The number stored in the same slot as the commitment.
  const signedScaled =
    onTimeHex !== null ? (view?.onTime?.attainedScaled ?? null) : (view?.late?.attainedScaled ?? null);
  const misreported =
    submitted && breakdown !== null && signedScaled !== null && signedScaled !== breakdown.attainedScaled;

  return (
    <section className="supply" aria-label="Supply data" lang="ko">
      <h2>
        제출 데이터 <span className="en">What the verifier signs</span>
      </h2>
      <p className="supply-lead">
        부산항 벙커링 공급량(오프체인 문서)입니다. 검증기관이 이 표에서 비청정 연료 비중을 계산해
        서명하고, 체인에는 그 숫자와 문서의 해시만 올라갑니다.
      </p>

      <div className="supply-tabs" role="group" aria-label="문서 선택">
        <button
          type="button"
          className={kind === "met" ? "supply-tab supply-tab-on" : "supply-tab"}
          aria-pressed={kind === "met"}
          onClick={() => setKind("met")}
        >
          Met 문서
        </button>
        <button
          type="button"
          className={kind === "miss" ? "supply-tab supply-tab-on" : "supply-tab"}
          aria-pressed={kind === "miss"}
          onClick={() => setKind("miss")}
        >
          Miss 문서
        </button>
        <span
          className={
            misreported ? "supply-chip supply-chip-bad" : submitted ? "supply-chip supply-chip-on" : "supply-chip"
          }
        >
          {misreported
            ? `Period ${periodIndex}에 제출됨 · 숫자 불일치`
            : submitted
              ? `Period ${periodIndex}에 제출됨 · ${slot}`
              : `Submit ${kind}를 누르면 이 문서가 제출됩니다`}
        </span>
      </div>

      {breakdown === null ? (
        <p className="hint">이 문서는 표로 풀어 보여 줄 수 없습니다.</p>
      ) : (
        <>
          <table className="supply-table">
            <thead>
              <tr>
                <th scope="col">연료</th>
                <th scope="col" className="num">
                  공급량 (t)
                </th>
                <th scope="col">구분</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.rows.map((row) => (
                <tr key={row.fuel} className={row.clean ? undefined : "supply-nonclean"}>
                  <th scope="row">{row.fuel}</th>
                  <td className="num">{formatTonnes(row.tonnes)}</td>
                  <td>
                    <span className={row.clean ? "supply-tag supply-tag-clean" : "supply-tag supply-tag-non"}>
                      {row.clean ? "청정" : "비청정"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">합계</th>
                <td className="num">{formatTonnes(breakdown.totalTonnes)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
          <p className="supply-clean">
            청정 연료 기준: {breakdown.cleanFuels.join(", ")}.
            {breakdown.cleanFuels.some((name) => name.toLowerCase() === "lng")
              ? ""
              : " LNG는 청정으로 세지 않습니다."}
          </p>

          <Verdict
            nonClean={breakdown.nonCleanTonnes}
            total={breakdown.totalTonnes}
            attainedScaled={breakdown.attainedScaled}
            target={target}
            steppedUp={view?.steppedUp ?? false}
            documentOnly={misreported}
          />

          {misreported && signedScaled !== null ? (
            <p className="supply-warning" role="alert">
              <b>서명된 숫자가 이 문서와 다릅니다.</b> 이 문서의 비중은{" "}
              {scaledToPercent(breakdown.attainedScaled)}%인데, 체인에 서명된 attained는{" "}
              {scaledToPercent(signedScaled)}%입니다. 체인은 서명된 숫자로 판정합니다. 아래 해시 대조에서
              확인할 수 있습니다.
            </p>
          ) : null}

          <div className="supply-split">
            <div className="supply-side supply-on">
              <h3>
                체인에 올라가는 것 <span className="en">On chain</span>
              </h3>
              <dl>
                <dt>attained</dt>
                <dd>
                  {misreported && signedScaled !== null ? (
                    <>
                      <code>{signedScaled}</code> = {scaledToPercent(signedScaled)}%{" "}
                      <b className="supply-bad">서명된 값. 이 문서의 비중이 아닙니다</b>
                    </>
                  ) : (
                    <>
                      <code>{breakdown.attainedScaled}</code> = {scaledToPercent(breakdown.attainedScaled)}%
                    </>
                  )}
                </dd>
                <dt>commitment</dt>
                <dd>
                  <code title={commitment}>
                    {commitment.slice(0, 8)}…{commitment.slice(-4)}
                  </code>{" "}
                  SHA-256(문서 + salt)
                </dd>
                <dt>signature</dt>
                <dd>검증기관의 ed25519 서명 64바이트</dd>
              </dl>
            </div>
            <div className="supply-side supply-off">
              <h3>
                올라가지 않는 것 <span className="en">Off chain</span>
              </h3>
              <dl>
                <dt>공급 내역</dt>
                <dd>위 표의 연료별 톤수</dd>
                <dt>salt</dt>
                <dd>해시에 섞는 32바이트</dd>
              </dl>
              <p>나중에 문서와 salt를 공개하면 해시를 다시 계산해 체인의 기록과 대조합니다.</p>
              <a className="supply-jump" href="#auditor-check">
                해시 대조로 이동 ↓
              </a>
            </div>
          </div>
        </>
      )}
      <p className="supply-note">공급량은 데모용 예시 데이터이며 부산항만공사 통계가 아닙니다.</p>
    </section>
  );
}

function Verdict({
  nonClean,
  total,
  attainedScaled,
  target,
  steppedUp,
  documentOnly,
}: {
  nonClean: number;
  total: number;
  attainedScaled: number;
  target: number;
  /** The bond already took its one step-up. The coupon never steps down. */
  steppedUp: boolean;
  /**
   * The chain holds a different number for this document, so the crank will
   * not follow this result. Say what the document alone would give.
   */
  documentOnly: boolean;
}) {
  const percent = scaledToPercent(attainedScaled);
  // Compare the scaled integers, the way the program does, not the rounded labels.
  const met = attainedScaled <= Math.round(target * 1_000_000);
  return (
    <div className={met ? "supply-verdict supply-verdict-met" : "supply-verdict supply-verdict-miss"}>
      <p className="supply-calc">
        비청정 <b>{formatTonnes(nonClean)} t</b> ÷ 전체 <b>{formatTonnes(total)} t</b> ={" "}
        <b className="supply-share">{percent}%</b>
      </p>
      <p className="supply-result">
        목표 {target.toFixed(3)}% {met ? "이하" : "초과"} →{" "}
        {documentOnly
          ? `이 문서대로라면 ${met ? "Met" : "Missed"}입니다`
          : couponEffect(met, steppedUp, BASE_RATE_BPS, STEP_UP_BPS)}
      </p>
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
