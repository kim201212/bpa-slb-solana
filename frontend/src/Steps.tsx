import { useEffect, useState, type ReactNode } from "react";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "../../services/verifier/src/commitment";
import {
  couponGroups,
  paidTotal,
  periodPercent,
  quarterInYear,
  quarterName,
  quarterRange,
  type BondTerms,
  type QuarterCell,
} from "./bondTerms";
import {
  DEMO_MATURITY_SECONDS,
  DEMO_WINDOW_SECONDS,
  FACE_VALUE,
  MINT_AMOUNT,
  RPC_URL,
  rpcHost,
  TARGET_SCALED,
  crankAllowed,
  formatCash,
  formatKpi,
  signatureBase58,
  type DemoView,
  type ReportSlot,
  type SettlementView,
  type WalletBeat,
} from "./chain";
import {
  annualPercent,
  couponEffect,
  couponEffectLabel,
  type FlowStep,
  type FlowStepId,
  type FlowView,
} from "./demoFlow";
import { FUNDER_SECRET_NAME, funderConfigured, isDevnetDemo } from "./demoMode";
import { Countdown, Icon, Kv, KvRow, Sig, TxList, formatUnix, type TxEntry } from "./Ledger";
import { auditFigures, type ObservationView } from "./observation";
import type { DemoReportKind } from "./periodCommitment";
import { demoDocument, disclosedDocumentFor } from "./periodCommitment";
import { scaledToPercent, supplyBreakdown } from "./supplyBreakdown";

export type ActionId =
  | "start"
  | "early"
  | "met"
  | "miss"
  | "misreport"
  | "audit"
  | "uphold"
  | "overturn"
  | "crank"
  | "late"
  | "redeem"
  | "again";

const OUTCOME_MET = 1;
const OUTCOME_MISSED_ABSENT = 2;
const OUTCOME_MISSED_ABOVE_TARGET = 3;
const OUTCOME_MISSED_UNAUDITED = 5;
const OUTCOME_MISSED_AUDIT_MISMATCH = 6;

/** The two demo keys of the audit policy stand for these parties. Neither is a real institution. */
export const AUDITOR_ROLE = "회계법인·채권평가사 역할";
export const RESOLVER_ROLE = "사채관리회사 역할";

const STATE_TEXT: Record<FlowStep["state"], string> = {
  done: "완료",
  current: "진행 중",
  todo: "대기",
  skipped: "건너뜀",
};

/**
 * The seven steps as one row of buttons. `shown` is the step on screen; the
 * flow's own current step keeps a brass ring when the presenter looks elsewhere.
 */
export function StepRail({
  flow,
  shown,
  onSelect,
}: {
  flow: FlowView;
  shown: FlowStepId;
  onSelect: (id: FlowStepId) => void;
}) {
  return (
    <nav className="rail-nav" aria-label="데모 단계">
      <ol className="rail-steps">
        {flow.steps.map((step, index) => (
          <li key={step.id} className={`rail-step rail-${step.state}`}>
            <button
              type="button"
              className="rail-button"
              aria-current={step.id === shown ? "step" : undefined}
              onClick={() => onSelect(step.id)}
            >
              <span className="rail-mark" aria-hidden="true">
                {step.state === "done" ? (
                  <Icon name="check" />
                ) : step.state === "skipped" ? (
                  <Icon name="dash" />
                ) : (
                  index + 1
                )}
              </span>
              <span className="rail-title">{step.title}</span>
              <span className="sr-only"> {STATE_TEXT[step.state]}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** The heading of a step panel: its name, the quarter it acts on, and a state word. */
function StepHead({
  title,
  quarter,
  status,
  tone,
  nav,
}: {
  title: string;
  quarter?: string;
  status?: string;
  tone?: "met" | "step";
  nav?: ReactNode;
}) {
  return (
    <header className="step-head">
      <h2>
        {title}
        {quarter === undefined ? null : <span className="step-period">{quarter}</span>}
      </h2>
      <div className="step-side">
        {status === undefined ? null : (
          <p className={tone === undefined ? "step-status" : `step-status step-status-${tone}`}>{status}</p>
        )}
        {nav}
      </div>
    </header>
  );
}

interface StepProps {
  /** The step's name on the rail. */
  title: string;
  terms: BondTerms;
  busy: boolean;
  pending: ActionId | null;
  /** The action the flow asks for next. It gets the filled button. */
  next: ActionId | null;
  txs: TxEntry[];
  /** The button that leads to the flow's current step, when this is not it. */
  nav: ReactNode;
}

function buttonClass(next: ActionId | null, id: ActionId, extra?: string): string | undefined {
  const names = [extra, next === id ? "next-action" : undefined].filter((name) => name !== undefined);
  return names.length === 0 ? undefined : names.join(" ");
}

/** `연 5.00% (분기 1.25%)`. */
function rateBoth(rateBps: number, terms: BondTerms): string {
  return `${annualPercent(rateBps)} (분기 ${periodPercent(rateBps, terms.couponsPerYear)})`;
}

function units(count: number): string {
  return `${count.toLocaleString("ko-KR")}단위`;
}

export function StartStep({
  title,
  terms,
  view,
  busy,
  pending,
  next,
  txs,
  nav,
  onStart,
  clusterHost = rpcHost(RPC_URL),
}: StepProps & { view: DemoView | null; onStart: () => void; clusterHost?: string }) {
  const observation = terms.observationPeriod;
  const stepped = terms.baseRateBps + terms.stepUpBps;
  const years = terms.totalPeriods / terms.couponsPerYear;
  if (view === null || view.settlement === null) {
    const devnet = isDevnetDemo();
    const resume = view !== null;
    const missingFunder = devnet && !funderConfigured();
    return (
      <section className="step">
        <StepHead title={title} nav={nav} />
        {missingFunder ? (
          <p className="error" role="alert">
            빌드에 데모 지갑 키가 없습니다. GitHub Actions 시크릿 {FUNDER_SECRET_NAME}를 넣고 다시 배포해야 합니다.
          </p>
        ) : null}
        <div className="actions">
          <button
            type="button"
            className={buttonClass(next, "start")}
            disabled={busy || missingFunder}
            aria-busy={pending === "start"}
            onClick={onStart}
          >
            {resume ? "이 단계 다시 시도" : devnet ? "devnet 데모 시작" : "로컬 데모 시작"}
          </button>
          {resume ? (
            <p className="hint">이미 반영된 거래는 다시 보내지 않습니다. 멈춘 단계부터 이어갑니다.</p>
          ) : null}
        </div>
        <Kv label="발행 조건">
          <KvRow k="만기">
            {years}년 · 분기 이자 {terms.totalPeriods}회
          </KvRow>
          <KvRow k="쿠폰">
            {annualPercent(terms.baseRateBps)} · 분기 {periodPercent(terms.baseRateBps, terms.couponsPerYear)}
          </KvRow>
          <KvRow k="KPI 판정">
            {quarterName(observation)} ({quarterInYear(observation, terms.couponsPerYear)}) · 비청정 연료 비중{" "}
            {formatKpi(TARGET_SCALED)} 이하
          </KvRow>
          <KvRow k="미달 시">
            {quarterName(observation + 1)}부터 {annualPercent(stepped)}
          </KvRow>
          <KvRow k="KPI 감사">
            감사인({AUDITOR_ROLE}) 감사 후 확정 · 불일치 시 확정자({RESOLVER_ROLE}) 판정
          </KvRow>
          <KvRow k="발행">
            {units(MINT_AMOUNT)} × 액면 {formatCash(FACE_VALUE)}
          </KvRow>
          <KvRow k="데모 시간">
            {quarterName(observation)} 보고 기한 {DEMO_WINDOW_SECONDS}초 · 만기 {DEMO_MATURITY_SECONDS}초
          </KvRow>
          {devnet ? (
            <KvRow k="방문 키">
              이 탭만의 발행 키입니다. 다른 방문자는 다른 채권을 만듭니다. SOL은 미리 충전된 데모 지갑이 보냅니다.
            </KvRow>
          ) : null}
          <KvRow k="RPC">
            <code>{clusterHost}</code>
          </KvRow>
        </Kv>
        <TxList entries={txs} />
      </section>
    );
  }
  const settlement = view.settlement;
  return (
    <section className="step">
      <StepHead title={title} status="발행 완료" tone="met" nav={nav} />
      <Kv label="발행 결과">
        <KvRow k="조건">
          {years}년 · 분기 이자 {terms.totalPeriods}회 · {annualPercent(terms.baseRateBps)} · KPI 판정{" "}
          {quarterName(observation)}
        </KvRow>
        <KvRow k="채권">
          <Sig value={view.bond} name="채권 주소" />
        </KvRow>
        <KvRow k="채권 mint">
          <Sig value={view.mint} name="채권 mint 주소" />
        </KvRow>
        {settlement === null ? null : (
          <KvRow k="지급 토큰">
            <Sig value={settlement.paymentMint} name="지급 토큰 mint 주소" /> 데모용 원화 대역
          </KvRow>
        )}
        <KvRow k="허용 지갑">
          <WalletValue wallet={view.investor} />
        </KvRow>
        <KvRow k="두 번째 지갑">
          <WalletValue wallet={view.outsider} />
        </KvRow>
        {view.auditPolicy === null ? null : (
          <>
            <KvRow k="감사인">
              <Sig value={view.auditPolicy.auditor} name="감사인 주소" /> {AUDITOR_ROLE} · 데모 키
            </KvRow>
            <KvRow k="확정자">
              <Sig value={view.auditPolicy.resolver} name="확정자 주소" /> {RESOLVER_ROLE} · 데모 키
            </KvRow>
          </>
        )}
        <KvRow k="공급 ID">
          <code>{view.vesselImo}</code>
        </KvRow>
        {settlement === null ? null : (
          <KvRow k="액면 · 만기">
            {formatCash(settlement.faceValue)} · <time>{formatUnix(settlement.maturity)}</time>
          </KvRow>
        )}
      </Kv>
      <TxList entries={txs} />
    </section>
  );
}

function WalletValue({ wallet }: { wallet: WalletBeat }) {
  const thawed = wallet.exists && !wallet.frozen;
  const status = !wallet.exists ? "계정 없음" : wallet.frozen ? "동결" : "해제";
  return (
    <>
      <Sig value={wallet.pubkey} name="지갑 주소" /> 잔액 {wallet.amount}{" "}
      <span className={thawed ? "badge badge-ok" : "badge badge-frozen"}>{status}</span>
    </>
  );
}

/**
 * One click pays a run of quarters: `1~11분기` before the KPI quarter, then
 * `12~20분기` after its result. While the click runs, the count follows the
 * transactions as they confirm.
 */
export function CouponRunStep({
  id,
  title,
  terms,
  first,
  last,
  cells,
  blocked,
  busy,
  pending,
  next,
  txs,
  nav,
  onPay,
}: StepProps & {
  id: "early" | "late";
  /** Zero-based first and last quarter this step pays. */
  first: number;
  last: number;
  /** Every quarter of the schedule. */
  cells: readonly QuarterCell[];
  /** Why the button cannot be pressed yet. `null` when it can. */
  blocked: string | null;
  onPay: () => void;
}) {
  const range = cells.slice(first, last + 1);
  const count = range.length;
  const paid = range.filter((cell) => cell.paid).length;
  const done = count > 0 && paid === count;
  const running = pending === id;
  const groups = couponGroups(range);
  const paidGroups = groups.filter((group) => group.paid);
  const total = paidTotal(range);
  const known = range.every((cell) => cell.amount !== null);
  const status = running
    ? `지급 중 ${paid}/${count}`
    : done
      ? "지급 완료"
      : blocked !== null
        ? blocked
        : paid > 0
          ? `${paid}/${count}회 지급`
          : "지급 대기";

  return (
    <section className="step">
      <StepHead title={title} status={status} tone={done ? "met" : undefined} nav={nav} />
      <div className="actions">
        <button
          type="button"
          className={buttonClass(next, id)}
          disabled={busy || blocked !== null || done}
          aria-busy={running}
          onClick={onPay}
        >
          {quarterRange(first, last)} 이자 지급
        </button>
      </div>

      {running || (paid > 0 && !done) ? (
        <div
          className="countdown progress"
          role="progressbar"
          aria-label={`${quarterRange(first, last)} 이자 지급`}
          aria-valuemin={0}
          aria-valuemax={count}
          aria-valuenow={paid}
        >
          <p className="countdown-k">{running ? `${quarterName(first + Math.min(paid, count - 1))} 지급 중` : "지급 중단"}</p>
          <p className="countdown-v">
            {paid} / {count}
          </p>
          <div className="countdown-bar" aria-hidden="true">
            <i style={{ transform: `scaleX(${count === 0 ? 0 : paid / count})` }} />
          </div>
        </div>
      ) : null}

      {paid > 0 ? (
        <p className="result" aria-live="polite">
          <span className="result-k">{done ? `${quarterRange(first, last)} 이자` : "지급한 이자"}</span>
          <b className="cash-total">{formatCash(total)}</b>
          <span className="result-delta">
            {paidGroups
              .map((group) => `${group.count}회 × ${group.amount === null ? "—" : formatCash(group.amount)}`)
              .join(" + ")}
            {paidGroups.length === 1 && paidGroups[0]?.rateBps != null
              ? ` · ${annualPercent(paidGroups[0].rateBps)}`
              : ""}
          </span>
        </p>
      ) : null}

      {known ? (
        <table className="data-table cash-table">
          <thead>
            <tr>
              <th scope="col">분기</th>
              <th scope="col">쿠폰</th>
              <th scope="col" className="num">
                단위당
              </th>
              <th scope="col" className="num">
                분기 지급액
              </th>
              <th scope="col" className="num">
                합계
              </th>
              <th scope="col">상태</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <tr
                key={group.first}
                className={[group.paid ? "" : "cash-due", group.stepped ? "cash-stepped" : ""].join(" ").trim() || undefined}
              >
                <th scope="row">{quarterRange(group.first, group.last)}</th>
                <td>
                  {group.rateBps === null ? "—" : annualPercent(group.rateBps)}
                  {group.stepped ? <Icon name="up" /> : null}
                </td>
                <td className="num">{group.perUnit === null ? "—" : formatCash(group.perUnit)}</td>
                <td className="num">
                  {group.amount === null ? "—" : formatCash(group.amount)}
                  {group.count > 1 ? ` × ${group.count}` : ""}
                </td>
                <td className="num">{group.total === null ? "—" : formatCash(group.total)}</td>
                <td>{group.paid ? "지급 완료" : "예정"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="hint">
          {quarterName(terms.observationPeriod + 1)}부터의 쿠폰은 {quarterName(terms.observationPeriod)} KPI 확정에서
          정해집니다.
        </p>
      )}
      <TxList entries={txs} />
    </section>
  );
}

type Kind = "met" | "miss";

/**
 * The repo file a demo document takes its supply rows from. The page sets
 * `period_index` to the KPI quarter, so the hashed bytes differ from the file's.
 */
function fixturePath(kind: Kind): string {
  return kind === "met" ? "fixtures/bunkering/share-met.json" : "fixtures/bunkering/share-miss.json";
}

function kindOf(periodIndex: number, onChainHex: string): Kind | null {
  const document = disclosedDocumentFor(periodIndex, onChainHex);
  if (document === null) {
    return null;
  }
  const met = commitDocument(demoDocument("met", periodIndex), parseSalt(DEMO_SALT_HEX));
  return met.commitment.toString("hex") === onChainHex.toLowerCase() ? "met" : "miss";
}

function formatTonnes(value: number): string {
  return value.toLocaleString("en-US");
}

/**
 * The supply document as rows, the share that comes out of them, and what the
 * report put on chain: the signed number, the commitment, and the channel
 * transaction that carries the document. Only the KPI quarter takes a report.
 */
export function ReportStep({
  title,
  terms,
  observation,
  auditRequired,
  now,
  busy,
  pending,
  next,
  txs,
  nav,
  onSubmit,
}: StepProps & {
  observation: ObservationView;
  /** The bond has an audit policy: the report alone does not close the quarter. */
  auditRequired: boolean;
  now: number | null;
  onSubmit: (kind: DemoReportKind) => void;
}) {
  const periodIndex = observation.index;
  const slot: ReportSlot | null = observation.onTime ?? observation.late;
  const slotLabel = observation.onTime !== null ? "기한 내" : "지연";
  const onChainKind = slot === null ? null : kindOf(periodIndex, slot.commitmentHex);
  // The miss is the story the demo tells.
  const suggested: Kind = onChainKind ?? "miss";
  const [kind, setKind] = useState<Kind>(suggested);

  // Follow the chain: a new report moves the preview to that document.
  useEffect(() => {
    setKind(suggested);
  }, [suggested, slot?.commitmentHex]);

  const breakdown = supplyBreakdown(demoDocument(kind, periodIndex));
  const held = onChainKind === kind;
  const misreported =
    held && breakdown !== null && slot !== null && slot.attainedScaled !== breakdown.attainedScaled;
  const fixture = fixturePath(kind);
  const pastDeadline =
    observation.phase === "open" &&
    observation.reportDeadline !== null &&
    now !== null &&
    now > observation.reportDeadline;
  const status =
    observation.phase === "ahead"
      ? `${quarterName(periodIndex)}에 제출`
      : slot === null
        ? pastDeadline || observation.phase === "closed"
          ? "미제출 · 기한 경과"
          : "미제출"
        : misreported
          ? `${slotLabel} · 수치 불일치`
          : `${slotLabel} 제출`;
  const steppedBefore = observation.rateBeforeBps > terms.baseRateBps;
  const closedNote =
    observation.phase === "ahead"
      ? `${quarterRange(0, periodIndex - 1)} 이자 지급 뒤 ${quarterName(periodIndex)}에 보고합니다.`
      : observation.current
        ? null
        : `${quarterName(periodIndex)} 보고는 마감됐습니다.`;

  return (
    <section className="step">
      <StepHead
        title={title}
        quarter={quarterName(periodIndex)}
        status={status}
        tone={slot === null ? undefined : misreported ? "step" : "met"}
        nav={nav}
      />
      <div className="actions">
        <button
          type="button"
          className={buttonClass(next, "met")}
          disabled={busy || !observation.current}
          aria-busy={pending === "met"}
          onClick={() => onSubmit("met")}
        >
          달성 제출
        </button>
        <button
          type="button"
          className={buttonClass(next, "miss")}
          disabled={busy || !observation.current}
          aria-busy={pending === "miss"}
          onClick={() => onSubmit("miss")}
        >
          미달 제출
        </button>
        <button
          type="button"
          className="misreport"
          disabled={busy || !observation.current}
          aria-busy={pending === "misreport"}
          aria-describedby="misreport-note"
          title="감사 시연용 · 미달 문서 + 달성 수치"
          onClick={() => onSubmit("misreport")}
        >
          잘못된 보고 제출
        </button>
        <span id="misreport-note" className="sr-only">
          감사 시연용. 미달 문서의 해시를 올리고 달성 수치로 서명합니다.
        </span>
      </div>
      {closedNote === null ? null : <p className="hint">{closedNote}</p>}
      {auditRequired && observation.phase !== "closed" ? (
        <p className="hint">보고만으로는 확정되지 않습니다. 감사 결과가 체인에 올라와야 KPI를 확정할 수 있습니다.</p>
      ) : null}

      <div className="supply-pick">
        <div className="supply-toggle" role="group" aria-label="문서">
          <button type="button" className="supply-tab" aria-pressed={kind === "met"} onClick={() => setKind("met")}>
            달성 문서
          </button>
          <button type="button" className="supply-tab" aria-pressed={kind === "miss"} onClick={() => setKind("miss")}>
            미달 문서
          </button>
        </div>
        <p className="supply-source">
          {held ? `${slotLabel} 보유` : "미전송"}
          {" · "}
          <code title={`${fixture}의 공급량 · period_index ${periodIndex}`}>
            {fixture.slice(fixture.lastIndexOf("/") + 1)}
          </code>
          {" 공급량 · 예시 데이터 · BPA 통계 아님"}
        </p>
      </div>

      {breakdown === null ? (
        <p className="hint">이 문서는 표로 풀 수 없습니다.</p>
      ) : (
        <>
          <table className="data-table supply-table">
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
                <tr key={row.fuel} className={row.clean ? undefined : "supply-nonclean"}>
                  <th scope="row">{row.fuel}</th>
                  <td className="num">{formatTonnes(row.tonnes)}</td>
                  <td>{row.clean ? "청정" : "비청정"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ShareLine
            terms={terms}
            nonClean={breakdown.nonCleanTonnes}
            total={breakdown.totalTonnes}
            attainedScaled={breakdown.attainedScaled}
            targetScaled={observation.targetScaled}
            steppedUp={steppedBefore}
            documentOnly={misreported}
          />
          {misreported && slot !== null ? (
            <p className="supply-warning" role="alert">
              수치 불일치 · 문서 {scaledToPercent(breakdown.attainedScaled)}% ≠ 서명{" "}
              {scaledToPercent(slot.attainedScaled)}%
            </p>
          ) : null}
        </>
      )}

      {slot === null ? null : (
        <Kv label="온체인 보고">
          <KvRow k="보고 수치">
            <span data-report="on-chain">
              {slot.attainedLabel} · {slotLabel}
            </span>
          </KvRow>
          <KvRow k="원문 해시">
            <Sig value={slot.commitmentHex} name="원문 해시" />
          </KvRow>
          <KvRow k="채널 TX">
            <Sig value={signatureBase58(slot.channelSignatureHex)} name="채널 TX" />
          </KvRow>
          <KvRow k="검증기관">
            <Sig value={slot.verifier} name="검증기관 주소" /> <time>{formatUnix(slot.submittedAt)}</time>
          </KvRow>
          {observation.onTime !== null && observation.late !== null ? (
            <KvRow k="지연 보고">
              <span data-report="late">
                {observation.late.attainedLabel} ·{" "}
                <Sig value={observation.late.commitmentHex} name="지연 보고 원문 해시" />
              </span>
            </KvRow>
          ) : null}
        </Kv>
      )}
      <TxList entries={txs} />
    </section>
  );
}

/** `비청정 6,228 t ÷ 100,000 t = 6.228%`, the target, and what that does to the coupon. */
function ShareLine({
  terms,
  nonClean,
  total,
  attainedScaled,
  targetScaled,
  steppedUp,
  documentOnly,
}: {
  terms: BondTerms;
  nonClean: number;
  total: number;
  attainedScaled: number;
  targetScaled: number;
  /** The bond took its one step-up before this quarter. */
  steppedUp: boolean;
  /** The chain holds a different number for this document, so the result will not follow this line. */
  documentOnly: boolean;
}) {
  // Compare the scaled integers, the way the program does, not the rounded labels.
  const met = attainedScaled <= targetScaled;
  const effect = couponEffect(met, steppedUp, terms.baseRateBps, terms.stepUpBps);
  return (
    <p className="share-line">
      <span>
        비청정 {formatTonnes(nonClean)} t ÷ {formatTonnes(total)} t ={" "}
        <b className="share-figure">{scaledToPercent(attainedScaled)}%</b>
      </span>
      <span className="share-cmp">
        {met ? "≤" : ">"} 목표 {formatKpi(targetScaled)}
      </span>
      <span className={met ? "share-effect share-met" : "share-effect share-miss"}>
        <Icon name={met ? "check" : "cross"} />
        {documentOnly ? `문서 기준 ${met ? "달성" : "미달"}` : couponEffectLabel(effect)}
      </span>
    </p>
  );
}

function outcomeKo(outcome: number | null): string {
  switch (outcome) {
    case OUTCOME_MET:
      return "달성";
    case OUTCOME_MISSED_ABSENT:
      return "미제출";
    case OUTCOME_MISSED_ABOVE_TARGET:
    case OUTCOME_MISSED_UNAUDITED:
    case OUTCOME_MISSED_AUDIT_MISMATCH:
      return "미달";
    default:
      return "확정";
  }
}

/** The audit row of the crank step, before the quarter is closed. */
const STANDING_OPEN: Record<ObservationView["standing"], string> = {
  none: "미제출",
  stale: "재감사 필요 · 보고가 교체됨",
  match: "일치",
  disputed: "불일치 · 확정 대기",
  upheld: "불일치 · 확정자 인정",
  overturned: "불일치 · 확정자 기각",
};

/** The same row once the quarter is closed. `null` when no audit stood behind the result. */
function closedAuditText(observation: ObservationView): string | null {
  const audit = observation.audit;
  if (audit === null) {
    return null;
  }
  switch (observation.standing) {
    case "match":
      return "감사 일치";
    case "upheld":
      return `감사 불일치 인정 · ${auditFigures(audit)}`;
    case "overturned":
      return `감사 불일치 기각 · ${auditFigures(audit)}`;
    default:
      return null;
  }
}

/**
 * The KPI quarter closes after its report deadline. Before that the panel is
 * a countdown; after it, the result and the coupon of this quarter and the next.
 *
 * On a bond with an audit policy the crank also waits on the audit: with no
 * verdict it is refused, and a mismatch is a provisional miss that the
 * resolver upholds or overturns before the quarter can close.
 */
export function CrankStep({
  title,
  terms,
  view,
  observation,
  cells,
  busy,
  pending,
  next,
  txs,
  nav,
  now,
  onCrank,
  onResolve,
}: StepProps & {
  view: DemoView;
  observation: ObservationView;
  cells: readonly QuarterCell[];
  now: number | null;
  onCrank: () => void;
  /** The resolver's ruling on a mismatch: uphold it, or overturn it. */
  onResolve: (uphold: boolean) => void;
}) {
  const index = observation.index;
  const open = observation.phase === "open";
  const deadline = observation.reportDeadline;
  const remaining = now === null || deadline === null ? 0 : deadline - now + 1;
  const pastDeadline = open && crankAllowed(view.clock, view.reportDeadline, view.outcome);
  const canCrank = open && view.crankEnabled;
  const waiting = open && !pastDeadline;
  const auditPending = open && observation.crankBlock === "audit-pending";
  const disputed = open && observation.crankBlock === "audit-disputed";
  const standing = observation.standing;
  const audit = observation.audit;
  const onTime = observation.onTime;
  const met = observation.attainedScaled !== null && observation.attainedScaled <= observation.targetScaled;
  // With an audit policy the reported figure decides only behind a match or an overturned mismatch.
  const auditStands = !observation.auditRequired || standing === "match" || standing === "overturned";
  const expected = couponEffect(
    onTime !== null && met && auditStands,
    observation.rateBeforeBps > terms.baseRateBps,
    terms.baseRateBps,
    terms.stepUpBps,
  );
  const before = observation.rateBeforeBps;
  const after = observation.rateAfterBps;
  const stepped = after !== null && after > before;
  const ownAmount = cells[index]?.amount ?? null;
  const nextAmount = cells[index + 1]?.amount ?? null;
  const hasNext = index + 1 < terms.totalPeriods;
  const status =
    observation.phase === "ahead"
      ? `${quarterName(index)} 대기`
      : open
        ? disputed
          ? "잠정 미달"
          : waiting
            ? "기한 대기"
            : auditPending
              ? "감사 대기"
              : "확정 가능"
        : outcomeKo(observation.outcome);
  const auditRow = closedAuditText(observation);
  const describedBy = [waiting ? "crank-wait" : null, auditPending ? "audit-wait-note" : null, disputed ? "dispute-note" : null]
    .filter((id) => id !== null)
    .join(" ");

  return (
    <section className="step">
      <StepHead
        title={title}
        quarter={quarterName(index)}
        status={status}
        tone={observation.phase !== "closed" ? undefined : observation.outcome === OUTCOME_MET ? "met" : "step"}
        nav={nav}
      />
      {waiting ? (
        <Countdown id="crank-wait" label="보고 기한까지" remaining={remaining} total={DEMO_WINDOW_SECONDS} />
      ) : null}
      <div className="actions">
        {disputed ? (
          <>
            <button
              type="button"
              className={buttonClass(next, "uphold")}
              disabled={busy || !pastDeadline}
              aria-busy={pending === "uphold"}
              aria-describedby={describedBy}
              onClick={() => onResolve(true)}
            >
              감사 인정 · 미달 확정
            </button>
            <button
              type="button"
              className={buttonClass(next, "overturn")}
              disabled={busy || !pastDeadline}
              aria-busy={pending === "overturn"}
              aria-describedby={describedBy}
              onClick={() => onResolve(false)}
            >
              감사 기각 · 보고 수치로 판정
            </button>
          </>
        ) : null}
        <button
          type="button"
          className={buttonClass(next, "crank")}
          disabled={busy || !canCrank}
          aria-busy={pending === "crank"}
          aria-describedby={describedBy === "" ? undefined : describedBy}
          onClick={onCrank}
        >
          KPI 확정
        </button>
      </div>
      {auditPending ? (
        <p id="audit-wait-note" className="hint">
          감사 결과가 체인에 올라와야 확정할 수 있습니다. 감사 단계에서 제출하세요.
        </p>
      ) : null}
      {disputed && audit !== null ? (
        <div id="dispute-note" className="dispute" role="status">
          <p className="dispute-lead">감사 불일치 · {auditFigures(audit)}</p>
          <p>
            잠정 미달입니다. 쿠폰은 아직 {annualPercent(view.currentRateBps)}이고, 확정자({RESOLVER_ROLE} · 데모 키)가
            인정하거나 기각해야 {quarterName(index)}를 확정할 수 있습니다.
            {waiting ? " 판정은 보고 기한이 지난 뒤에 보낼 수 있습니다." : ""}
          </p>
        </div>
      ) : null}

      {observation.phase === "closed" ? (
        <>
          <p className={stepped ? "result result-step" : "result"} role="status">
            <span className="result-k">쿠폰</span>
            <b>{after === null || !stepped ? annualPercent(after ?? before) : `${annualPercent(before)} → ${annualPercent(after)}`}</b>
            {after === null ? null : stepped ? (
              <span className="result-delta">
                <Icon name="up" />+{after - before} bp{hasNext ? ` · ${quarterName(index + 1)}부터` : ""}
              </span>
            ) : (
              <span className="result-delta">유지</span>
            )}
          </p>
          <Kv label="확정 결과">
            <KvRow k="결과" tone={observation.outcome === OUTCOME_MET ? "met" : "step"}>
              {outcomeKo(observation.outcome)}
              {observation.outcome === OUTCOME_MISSED_AUDIT_MISMATCH
                ? " · 감사 불일치 인정"
                : observation.outcome === OUTCOME_MISSED_UNAUDITED
                  ? " · 감사 기한 내 감사 없음"
                  : observation.attainedScaled === null || observation.outcome === OUTCOME_MISSED_ABSENT
                    ? " · 기한 내 보고 없음"
                    : ` · ${formatKpi(observation.attainedScaled)} ${met ? "≤" : ">"} 목표 ${formatKpi(observation.targetScaled)}`}
            </KvRow>
            {auditRow === null ? null : <KvRow k="감사">{auditRow}</KvRow>}
            <KvRow k={`${quarterName(index)} 이자`}>
              {rateBoth(before, terms)}
              {ownAmount === null ? "" : ` · ${formatCash(ownAmount)}`}
            </KvRow>
            {after === null || !hasNext ? null : (
              <KvRow k={`${quarterName(index + 1)}부터`} tone={stepped ? "step" : undefined}>
                {rateBoth(after, terms)}
                {stepped ? (nextAmount === null ? "" : ` · ${formatCash(nextAmount)}`) : " 유지"}
              </KvRow>
            )}
            <KvRow k="토큰 표시 금리">{annualPercent(view.mintRate)}</KvRow>
          </Kv>
        </>
      ) : (
        <Kv label="확정 조건">
          <KvRow k="기한 내 보고">{onTime === null ? "없음" : onTime.attainedLabel}</KvRow>
          <KvRow k="목표">{formatKpi(observation.targetScaled)} 이하</KvRow>
          {observation.auditRequired && open && onTime !== null ? (
            <KvRow k="감사" tone={standing === "match" ? "met" : standing === "upheld" ? "step" : undefined}>
              {STANDING_OPEN[standing]}
            </KvRow>
          ) : null}
          {observation.phase === "ahead" ? (
            <KvRow k="미달 시">
              {quarterName(index + 1)}부터 {annualPercent(terms.baseRateBps + terms.stepUpBps)}
            </KvRow>
          ) : auditPending ? (
            <KvRow k="예상">감사 결과에 따라 판정</KvRow>
          ) : disputed ? (
            <KvRow k="예상">잠정 미달 · 확정자 판정 대기 · 쿠폰 {annualPercent(view.currentRateBps)}</KvRow>
          ) : (
            <KvRow k="예상" tone={expected.met ? "met" : "step"}>
              {onTime === null
                ? couponEffectLabel(expected).replace(/^미달/, "미제출")
                : couponEffectLabel(expected)}
            </KvRow>
          )}
          {deadline === null ? null : (
            <KvRow k="보고 기한">
              <time>{formatUnix(deadline)}</time>
            </KvRow>
          )}
        </Kv>
      )}
      <TxList entries={txs} />
    </section>
  );
}

/** Everything the investor has been paid so far: every coupon, and the principal once redeemed. */
function Received({ settlement }: { settlement: SettlementView }) {
  const interest = settlement.coupons.reduce((sum, coupon) => sum + coupon.amount, 0);
  return (
    <p className="result" aria-live="polite">
      <span className="result-k">투자자 누적 수령액</span>
      <b className="cash-total">{formatCash(settlement.investorCash)}</b>
      {settlement.redeemed ? (
        <span className="result-delta">
          원금 {formatCash(settlement.principalPaid)} + 이자 {formatCash(interest)}
        </span>
      ) : null}
    </p>
  );
}

/** The principal at maturity: a countdown while it is ahead, then the redemption and the totals. */
export function CloseStep({
  title,
  terms,
  view,
  busy,
  pending,
  next,
  txs,
  nav,
  now,
  onRedeem,
  onAgain,
}: StepProps & {
  view: DemoView;
  now: number | null;
  onRedeem: () => void;
  /** Leave this bond as it is and issue the next one. */
  onAgain: () => void;
}) {
  const settlement = view.settlement;
  if (settlement === null) {
    return (
      <section className="step">
        <StepHead title={title} status="결제 계정 없음" nav={nav} />
      </section>
    );
  }
  const held = Number(view.investor.amount);
  const couponsLeft = terms.totalPeriods - settlement.coupons.length;
  const toMaturity = now === null ? null : settlement.maturity - now;
  const waitingMaturity = !settlement.matured && !settlement.redeemed;
  const interest = settlement.coupons.reduce((sum, coupon) => sum + coupon.amount, 0);
  const status = settlement.redeemed
    ? "상환 완료 · 채권 소각"
    : couponsLeft > 0
      ? `이자 ${couponsLeft}회 남음`
      : settlement.matured
        ? "만기 경과"
        : "만기 대기";

  return (
    <section className="step">
      <StepHead title={title} status={status} tone={settlement.redeemed ? "met" : undefined} nav={nav} />
      {waitingMaturity && toMaturity !== null ? (
        <Countdown id="maturity-wait" label="만기까지" remaining={toMaturity} total={DEMO_MATURITY_SECONDS} />
      ) : null}
      {settlement.redeemed ? (
        <div className="actions">
          <button
            type="button"
            disabled={busy}
            aria-busy={pending === "again"}
            aria-describedby="again-note"
            onClick={onAgain}
          >
            새 채권으로 다시 시작
          </button>
          <p id="again-note" className="hint">
            이 채권은 체인에 그대로 남고, 다음 번호의 채권을 새로 발행합니다.
          </p>
        </div>
      ) : (
        <div className="actions">
          <button
            type="button"
            className={buttonClass(next, "redeem")}
            disabled={busy || !settlement.redeemable || couponsLeft > 0}
            aria-busy={pending === "redeem"}
            aria-describedby={waitingMaturity ? "maturity-wait" : undefined}
            onClick={onRedeem}
          >
            만기 상환
          </button>
        </div>
      )}

      <Received settlement={settlement} />
      <Kv label="상환">
        <KvRow k="원금" tone={settlement.redeemed ? "met" : undefined}>
          {formatCash(settlement.redeemed ? settlement.principalPaid : settlement.faceValue * held)}
          {settlement.redeemed
            ? " · 상환 완료"
            : ` · 액면 ${formatCash(settlement.faceValue)} × ${units(held)}`}
        </KvRow>
        <KvRow k={`이자 합계 (${settlement.coupons.length}회)`}>{formatCash(interest)}</KvRow>
        <KvRow k="보유 단위">
          {held.toLocaleString("ko-KR")}
          {settlement.redeemed ? " · 소각" : ""}
        </KvRow>
        <KvRow k="만기">
          <time>{formatUnix(settlement.maturity)}</time>
        </KvRow>
      </Kv>
      <TxList entries={txs} />
    </section>
  );
}
