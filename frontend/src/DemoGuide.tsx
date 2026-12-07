import { useEffect, useState, type ReactNode } from "react";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "../../services/verifier/src/commitment";
import { BASE_RATE_BPS, STEP_UP_BPS, formatCash, type DemoView } from "./chain";
import { couponEffect, demoFlow } from "./demoFlow";
import { demoDocument, disclosedDocumentFor } from "./periodCommitment";
import { DEFAULT_CLEAN_FUELS, scaledToPercent, supplyBreakdown } from "./supplyBreakdown";
import "./DemoGuide.css";

type Kind = "met" | "miss";

/** The one example-data label, on the supply rows. */
function ExampleDataNote() {
  return <p className="example-note example-note-desk">공급량 수치는 데모용 예시 데이터이며 부산항만공사 통계가 아닙니다.</p>;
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
          cash:
            view.settlement === null
              ? null
              : {
                  couponPaid: view.settlement.currentCouponPaid,
                  couponDueLabel:
                    view.settlement.couponDueAmount === null
                      ? null
                      : formatCash(view.settlement.couponDueAmount),
                  couponDuePeriod: view.settlement.couponDue,
                  matured: view.settlement.matured,
                  redeemed: view.settlement.redeemed,
                },
        },
  );
  return (
    <section className="flow" aria-label="데모 단계">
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
            {step.state === "skipped" ? <span className="sr-only"> 건너뜀</span> : null}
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
  // The number stored in the same slot as the commitment.
  const signedScaled =
    onTimeHex !== null ? (view?.onTime?.attainedScaled ?? null) : (view?.late?.attainedScaled ?? null);
  const misreported =
    submitted && breakdown !== null && signedScaled !== null && signedScaled !== breakdown.attainedScaled;
  const slotLabel = slot === "on-time" ? "기한 내" : "지연";
  const holds = misreported
    ? `기간 ${periodIndex}이 이 문서를 보유합니다 (${slotLabel}) · 수치 불일치.`
    : submitted
      ? `기간 ${periodIndex}이 이 문서를 보유합니다 (${slotLabel}).`
      : `${kind === "met" ? "달성 제출" : "미달 제출"}을 누르면 이 문서가 전송됩니다.`;

  return (
    <section className="supply" aria-label="공급량">
      <h2>공급량</h2>
      <div className="supply-preview">
        <div className="supply-toggle" role="group" aria-label="문서 미리보기">
          <button
            type="button"
            className="supply-tab"
            aria-pressed={kind === "met"}
            onClick={() => setKind("met")}
          >
            달성
          </button>
          <button
            type="button"
            className="supply-tab"
            aria-pressed={kind === "miss"}
            onClick={() => setKind("miss")}
          >
            미달
          </button>
        </div>
        <p className={misreported ? "supply-holds supply-bad" : "supply-holds"}>{holds}</p>
      </div>

      {breakdown === null ? (
        <p className="hint">이 문서는 표로 풀 수 없습니다.</p>
      ) : (
        <>
          <ExampleDataNote />
          <table className="supply-table">
            <thead>
              <tr>
                <th scope="col">연료</th>
                <th scope="col" className="num">
                  톤
                </th>
                <th scope="col">구분</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.rows.map((row) => (
                <tr key={row.fuel}>
                  <th scope="row">{row.fuel}</th>
                  <td className="num">{formatTonnes(row.tonnes)}</td>
                  <td>{row.clean ? "청정" : "비청정"}</td>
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
          <p className="supply-footnote">{cleanFootnote(breakdown.cleanFuels)}</p>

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
              <b>서명된 수치가 이 문서와 다릅니다.</b> 이 문서의 비중은{" "}
              {scaledToPercent(breakdown.attainedScaled)}%인데, 체인에 서명된 attained는{" "}
              {scaledToPercent(signedScaled)}%입니다. 체인은 서명된 수치로 판정합니다. 아래 해시 대조에서
              확인할 수 있습니다.
            </p>
          ) : null}

          <p className="supply-custody">
            달성 비중과 commitment 해시는 체인에 올라갑니다. 공급 행과 salt는 체인 밖에 남습니다.
            감사인은 공개된 문서를 다시 해시합니다.
          </p>
          <details className="disclosure">
            <summary>온체인 · 오프체인 값</summary>
            <dl className="supply-values">
              <dt>attained</dt>
              <dd>
                {misreported && signedScaled !== null ? (
                  <>
                    <code>{signedScaled}</code> = {scaledToPercent(signedScaled)}%, 온체인{" "}
                    <b className="supply-bad">서명된 값. 이 문서의 비중이 아닙니다</b>
                  </>
                ) : (
                  <>
                    <code>{breakdown.attainedScaled}</code> = {scaledToPercent(breakdown.attainedScaled)}%, 온체인
                  </>
                )}
              </dd>
              <dt>commitment</dt>
              <dd>
                <code title={commitment}>
                  {commitment.slice(0, 8)}…{commitment.slice(-4)}
                </code>
                , 문서와 salt의 SHA-256, 온체인
              </dd>
              <dt>서명</dt>
              <dd>외부 검증기관의 ed25519 서명 64바이트, 온체인</dd>
              <dt>공급 행</dt>
              <dd>표의 톤수, 오프체인</dd>
              <dt>salt</dt>
              <dd>해시에 섞는 32바이트, 오프체인</dd>
            </dl>
          </details>
          <p className="supply-jump-line">
            <a className="supply-jump" href="#auditor-check">
              해시 대조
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
    <div className="supply-hero">
      <p className="supply-calc">
        비청정 {formatTonnes(nonClean)} t ÷ 전체 {formatTonnes(total)} t ={" "}
        <span className="supply-share">{percent}%</span>
      </p>
      <p className="supply-vs">목표 {target.toFixed(3)}%와 비교</p>
      <p className="supply-effect">
        {documentOnly
          ? `이 문서대로라면 ${met ? "달성" : "미달"}입니다.`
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

function cleanFootnote(fuels: string[]): string {
  const got = [...fuels].map((name) => name.toLowerCase()).sort();
  const expected = [...DEFAULT_CLEAN_FUELS].map((name) => name.toLowerCase()).sort();
  const isDefault = got.length === expected.length && got.every((name, index) => name === expected[index]);
  if (isDefault) {
    return "청정 연료는 암모니아, 바이오연료, 수소, 메탄올이며, LNG는 청정으로 세지 않습니다.";
  }
  return `이 문서의 청정 연료는 ${fuels.join(", ")}입니다.`;
}
