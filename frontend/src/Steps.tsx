import { useEffect, useState, type ReactNode } from "react";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "../../services/verifier/src/commitment";
import {
  BASE_RATE_BPS,
  DEMO_MATURITY_SECONDS,
  DEMO_WINDOW_SECONDS,
  FACE_VALUE,
  MINT_AMOUNT,
  RPC_URL,
  STEP_UP_BPS,
  TARGET_SCALED,
  formatCash,
  formatKpi,
  signatureBase58,
  type DemoView,
  type ReportSlot,
  type SettlementView,
  type WalletBeat,
} from "./chain";
import { couponEffect, couponEffectLabel, type FlowStep, type FlowStepId, type FlowView } from "./demoFlow";
import { Countdown, Icon, Kv, KvRow, Sig, TxList, formatRemaining, formatUnix, type TxEntry } from "./Ledger";
import type { DemoReportKind } from "./periodCommitment";
import { demoDocument, disclosedDocumentFor } from "./periodCommitment";
import { scaledToPercent, supplyBreakdown } from "./supplyBreakdown";
import type { PeriodRow } from "./timelineModel";

export type ActionId = "start" | "met" | "miss" | "misreport" | "crank" | "coupon" | "next" | "redeem";

const PERIOD_OPEN = 0;

const STATE_TEXT: Record<FlowStep["state"], string> = {
  done: "완료",
  current: "진행 중",
  todo: "대기",
  skipped: "건너뜀",
};

/**
 * The six steps as one row of buttons. `shown` is the step on screen; the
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

/** The heading of a step panel: its name, the period, and a state word. */
function StepHead({
  title,
  period,
  status,
  tone,
  nav,
}: {
  title: string;
  period?: number | null;
  status?: string;
  tone?: "met" | "step";
  nav?: ReactNode;
}) {
  return (
    <header className="step-head">
      <h2>
        {title}
        {period === undefined || period === null ? null : <span className="step-period">기간 {period}</span>}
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
  view: DemoView | null;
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

export function StartStep({ view, busy, pending, next, txs, nav, onStart }: StepProps & { onStart: () => void }) {
  if (view === null) {
    return (
      <section className="step">
        <StepHead title="시작" nav={nav} />
        <div className="actions">
          <button
            type="button"
            className={buttonClass(next, "start")}
            disabled={busy}
            aria-busy={pending === "start"}
            onClick={onStart}
          >
            로컬 데모 시작
          </button>
        </div>
        <Kv label="발행 조건">
          <KvRow k="목표">비청정 연료 비중 {formatKpi(TARGET_SCALED)} 이하</KvRow>
          <KvRow k="쿠폰">
            {BASE_RATE_BPS} bp · 미달 시 +{STEP_UP_BPS} bp
          </KvRow>
          <KvRow k="발행">
            {MINT_AMOUNT.toLocaleString("ko-KR")} 단위 · 액면 {formatCash(FACE_VALUE)}
          </KvRow>
          <KvRow k="보고 기한">시작 + {DEMO_WINDOW_SECONDS}초</KvRow>
          <KvRow k="만기">시작 + {DEMO_MATURITY_SECONDS}초</KvRow>
          <KvRow k="RPC">
            <code>{RPC_URL}</code>
          </KvRow>
        </Kv>
        <TxList entries={txs} />
      </section>
    );
  }
  const settlement = view.settlement;
  return (
    <section className="step">
      <StepHead title="시작" status="발행 완료" tone="met" nav={nav} />
      <Kv label="발행 결과">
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

type Kind = "met" | "miss";

/** The repo file whose bytes a demo document is, when there is one. */
function fixturePath(kind: Kind, periodIndex: number): string | null {
  if (kind === "met" && periodIndex === 0) {
    return "fixtures/bunkering/share-met.json";
  }
  if (kind === "miss" && periodIndex === 1) {
    return "fixtures/bunkering/share-miss-period-1.json";
  }
  return null;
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
 * transaction that carries the document.
 */
export function ReportStep({
  view,
  busy,
  pending,
  next,
  txs,
  nav,
  row,
  onSubmit,
}: StepProps & {
  view: DemoView;
  /** This period's row from the period accounts. It has the coupon carried in. */
  row: PeriodRow | null;
  onSubmit: (kind: DemoReportKind) => void;
}) {
  const periodIndex = view.periodIndex;
  const slot: ReportSlot | null = view.onTime ?? view.late;
  const slotLabel = view.onTime !== null ? "기한 내" : "지연";
  const onChainKind = slot === null ? null : kindOf(periodIndex, slot.commitmentHex);
  const suggested: Kind = onChainKind ?? (periodIndex === 1 ? "miss" : "met");
  const [kind, setKind] = useState<Kind>(suggested);

  // Follow the chain: a new period or a new report moves the preview to that document.
  useEffect(() => {
    setKind(suggested);
  }, [suggested, periodIndex, slot?.commitmentHex]);

  const breakdown = supplyBreakdown(demoDocument(kind, periodIndex));
  const held = onChainKind === kind;
  const misreported =
    held && breakdown !== null && slot !== null && slot.attainedScaled !== breakdown.attainedScaled;
  const fixture = fixturePath(kind, periodIndex);
  const status = slot === null ? "미제출" : misreported ? `${slotLabel} · 수치 불일치` : `${slotLabel} 제출`;
  // What the report does to the coupon depends on the bond before this period's
  // crank. After the crank, `stepped_up` may be this report's own doing.
  const carried = row?.rateBeforeBps ?? null;
  const steppedBefore =
    view.outcome === PERIOD_OPEN ? view.steppedUp : carried === null ? null : carried > BASE_RATE_BPS;

  return (
    <section className="step">
      <StepHead
        title="보고 제출"
        period={periodIndex}
        status={status}
        tone={slot === null ? undefined : misreported ? "step" : "met"}
        nav={nav}
      />
      <div className="actions">
        <button
          type="button"
          className={buttonClass(next, "met")}
          disabled={busy}
          aria-busy={pending === "met"}
          onClick={() => onSubmit("met")}
        >
          달성 제출
        </button>
        <button
          type="button"
          className={buttonClass(next, "miss")}
          disabled={busy}
          aria-busy={pending === "miss"}
          onClick={() => onSubmit("miss")}
        >
          미달 제출
        </button>
        <button
          type="button"
          className="misreport"
          disabled={busy}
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
          {fixture === null ? null : (
            <>
              {" · "}
              <code title={fixture}>{fixture.slice(fixture.lastIndexOf("/") + 1)}</code>
            </>
          )}
          {" · 예시 데이터 · BPA 통계 아님"}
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
            nonClean={breakdown.nonCleanTonnes}
            total={breakdown.totalTonnes}
            attainedScaled={breakdown.attainedScaled}
            targetScaled={view.targetScaled}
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
              {slot.attainedLabel} <code>{slot.attainedScaled}</code> · {slotLabel}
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
          {view.onTime !== null && view.late !== null ? (
            <KvRow k="지연 보고">
              <span data-report="late">
                {view.late.attainedLabel} · <Sig value={view.late.commitmentHex} name="지연 보고 원문 해시" />
              </span>
            </KvRow>
          ) : null}
        </Kv>
      )}
      <TxList entries={txs} />
    </section>
  );
}

/** `비청정 3,114 t ÷ 100,000 t = 3.114%`, the target, and what that does to the coupon. */
function ShareLine({
  nonClean,
  total,
  attainedScaled,
  targetScaled,
  steppedUp,
  documentOnly,
}: {
  nonClean: number;
  total: number;
  attainedScaled: number;
  targetScaled: number;
  /** The bond took its one step-up before this period. `null` when the page cannot tell. */
  steppedUp: boolean | null;
  /** The chain holds a different number for this document, so crank will not follow this result. */
  documentOnly: boolean;
}) {
  // Compare the scaled integers, the way the program does, not the rounded labels.
  const met = attainedScaled <= targetScaled;
  const effect = steppedUp === null ? null : couponEffect(met, steppedUp, BASE_RATE_BPS, STEP_UP_BPS);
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
        {documentOnly
          ? `문서 기준 ${met ? "달성" : "미달"}`
          : effect === null
            ? met
              ? "달성"
              : "미달"
            : couponEffectLabel(effect)}
      </span>
    </p>
  );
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

/**
 * Crank closes the period after the report deadline. Before that the panel
 * is a countdown; after it, the outcome and the coupon the program wrote.
 */
export function CrankStep({
  view,
  busy,
  pending,
  next,
  txs,
  nav,
  now,
  row,
  onCrank,
}: StepProps & {
  view: DemoView;
  now: number | null;
  /** This period's row from the period accounts. It has the coupon carried in. */
  row: PeriodRow | null;
  onCrank: () => void;
}) {
  const open = view.outcome === PERIOD_OPEN;
  const remaining = now === null ? 0 : view.reportDeadline - now + 1;
  const waiting = open && !view.crankEnabled;
  const onTime = view.onTime;
  const met = onTime !== null && onTime.attainedScaled <= view.targetScaled;
  const expected = couponEffect(met, view.steppedUp, BASE_RATE_BPS, STEP_UP_BPS);
  const before = row?.rateBeforeBps ?? null;
  const after = row?.rateAfterBps ?? null;
  const stepped = before !== null && after !== null && after > before;

  return (
    <section className="step">
      <StepHead
        title="기간 확정"
        period={view.periodIndex}
        status={open ? (waiting ? "기한 대기" : "실행 가능") : outcomeKo(view.outcomeLabel)}
        tone={open ? undefined : view.outcomeLabel === "Met" ? "met" : "step"}
        nav={nav}
      />
      {waiting ? (
        <Countdown id="crank-wait" label="보고 기한까지" remaining={remaining} total={DEMO_WINDOW_SECONDS} />
      ) : null}
      <div className="actions">
        <button
          type="button"
          className={buttonClass(next, "crank")}
          disabled={busy || !view.crankEnabled}
          aria-busy={pending === "crank"}
          aria-describedby={waiting ? "crank-wait" : undefined}
          onClick={onCrank}
        >
          기간 확정
        </button>
      </div>

      {open ? (
        <Kv label="확정 조건">
          <KvRow k="기한 내 보고">{onTime === null ? "없음" : `${onTime.attainedLabel}`}</KvRow>
          <KvRow k="목표">{view.targetLabel} 이하</KvRow>
          <KvRow k="예상" tone={onTime !== null && met ? "met" : "step"}>
            {onTime === null
              ? `미제출 · ${expected.fromBps === expected.toBps ? `${expected.toBps} bp 유지` : `${expected.fromBps} → ${expected.toBps} bp`}`
              : couponEffectLabel(expected)}
          </KvRow>
          <KvRow k="보고 기한">
            <time>{formatUnix(view.reportDeadline)}</time> <code>{view.reportDeadline}</code>
          </KvRow>
          <KvRow k="현재 시각">
            <code>{now ?? view.clock}</code>
          </KvRow>
        </Kv>
      ) : (
        <>
          <p className={stepped ? "result result-step" : "result"} role="status">
            <span className="result-k">쿠폰</span>
            <b>
              {before === null || after === null ? `${view.currentRateBps} bp` : `${before} → ${after} bp`}
            </b>
            {before === null || after === null ? null : stepped ? (
              <span className="result-delta">
                <Icon name="up" />+{after - before} bp · 다음 기간 이자부터
              </span>
            ) : (
              <span className="result-delta">유지</span>
            )}
          </p>
          <Kv label="확정 결과">
            <KvRow k="결과" tone={view.outcomeLabel === "Met" ? "met" : "step"}>
              {outcomeKo(view.outcomeLabel)}
            </KvRow>
            {before === null ? null : <KvRow k="이 기간 이자">{before} bp</KvRow>}
            <KvRow k="기한 내 보고">{onTime === null ? "없음" : onTime.attainedLabel}</KvRow>
            <KvRow k="목표">{view.targetLabel} 이하</KvRow>
            <KvRow k="채권 쿠폰">
              {view.currentRateBps} bp{view.steppedUp ? " · 스텝업 적용" : ""}
            </KvRow>
            <KvRow k="토큰 표시 금리">{view.mintRate} bp</KvRow>
          </Kv>
        </>
      )}
      <TxList entries={txs} />
    </section>
  );
}

/** One coupon per cranked period, paid to every holder at the rate crank wrote. */
export function CouponStep({
  view,
  busy,
  pending,
  next,
  txs,
  nav,
  onPay,
}: StepProps & { view: DemoView; onPay: () => void }) {
  const settlement = view.settlement;
  if (settlement === null) {
    return (
      <section className="step">
        <StepHead title="이자 지급" period={view.periodIndex} status="결제 계정 없음" nav={nav} />
      </section>
    );
  }
  const due = settlement.couponDue;
  return (
    <section className="step">
      <StepHead
        title="이자 지급"
        period={due ?? view.periodIndex}
        status={due !== null ? "지급 대기" : settlement.currentCouponPaid ? "지급 완료" : "대상 없음"}
        tone={due === null && settlement.currentCouponPaid ? "met" : undefined}
        nav={nav}
      />
      <div className="actions">
        <button
          type="button"
          className={buttonClass(next, "coupon")}
          disabled={busy || due === null}
          aria-busy={pending === "coupon"}
          onClick={onPay}
        >
          이자 지급
        </button>
      </div>
      <Received settlement={settlement} />
      <table className="data-table cash-table">
        <thead>
          <tr>
            <th scope="col">항목</th>
            <th scope="col" className="num">
              금리
            </th>
            <th scope="col" className="num">
              단위당
            </th>
            <th scope="col" className="num">
              금액
            </th>
            <th scope="col">상태</th>
          </tr>
        </thead>
        <tbody>
          {settlement.coupons.map((coupon) => (
            <tr key={coupon.periodIndex}>
              <th scope="row">기간 {coupon.periodIndex} 이자</th>
              <td className="num">{coupon.rateBps} bp</td>
              <td className="num">{formatCash(coupon.perUnit)}</td>
              <td className="num">{formatCash(coupon.amount)}</td>
              <td>지급 완료</td>
            </tr>
          ))}
          {due === null || settlement.coupons.some((coupon) => coupon.periodIndex === due) ? null : (
            <tr className="cash-due">
              <th scope="row">기간 {due} 이자</th>
              <td className="num">—</td>
              <td className="num">—</td>
              <td className="num">
                {settlement.couponDueAmount === null ? "—" : formatCash(settlement.couponDueAmount)}
              </td>
              <td>지급 대기</td>
            </tr>
          )}
        </tbody>
      </table>
      <Kv label="지급 조건">
        <KvRow k="보유">
          {Number(view.investor.amount).toLocaleString("ko-KR")} 단위 · 액면 {formatCash(settlement.faceValue)}
        </KvRow>
        <KvRow k="지급 토큰">
          <Sig value={settlement.paymentMint} name="지급 토큰 mint 주소" /> 데모용 원화 대역
        </KvRow>
      </Kv>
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

/**
 * The last step of a period: open the next one, or redeem the principal once
 * the clock reaches maturity. The flow picks which button is filled.
 */
export function CloseStep({
  view,
  busy,
  pending,
  next,
  txs,
  nav,
  now,
  flow,
  onNext,
  onRedeem,
}: StepProps & {
  view: DemoView;
  now: number | null;
  flow: FlowView;
  onNext: () => void;
  onRedeem: () => void;
}) {
  const settlement = view.settlement;
  const closed = view.outcome !== PERIOD_OPEN;
  const redeemFirst = flow.closeAction === "redeem";
  const units = Number(view.investor.amount);
  const toMaturity = settlement === null || now === null ? null : settlement.maturity - now;
  const waitingMaturity = settlement !== null && !settlement.matured && !settlement.redeemed;

  const nextButton = (
    <button
      key="next"
      type="button"
      className={buttonClass(next, "next")}
      // A redeemed bond has no units left. A new period would have nobody to pay.
      disabled={busy || !closed || settlement?.redeemed === true}
      aria-busy={pending === "next"}
      onClick={onNext}
    >
      다음 기간 열기
    </button>
  );
  const redeemButton =
    settlement === null ? null : (
      <button
        key="redeem"
        type="button"
        className={buttonClass(next, "redeem")}
        disabled={busy || !settlement.redeemable}
        aria-busy={pending === "redeem"}
        aria-describedby={redeemFirst && waitingMaturity ? "maturity-wait" : undefined}
        onClick={onRedeem}
      >
        만기 상환
      </button>
    );

  const status =
    settlement?.redeemed === true
      ? "상환 완료 · 채권 소각"
      : redeemFirst
        ? settlement?.matured
          ? "만기 경과"
          : "만기 대기"
        : `다음: 기간 ${view.periodIndex + 1}`;

  return (
    <section className="step">
      <StepHead
        title={redeemFirst ? "만기 상환" : "다음 기간"}
        period={view.periodIndex}
        status={status}
        tone={settlement?.redeemed === true ? "met" : undefined}
        nav={nav}
      />
      {redeemFirst && waitingMaturity && toMaturity !== null ? (
        <Countdown id="maturity-wait" label="만기까지" remaining={toMaturity} total={DEMO_MATURITY_SECONDS} />
      ) : null}
      <div className="actions">{redeemFirst ? [redeemButton, nextButton] : [nextButton, redeemButton]}</div>

      {settlement !== null && (redeemFirst || settlement.redeemed) ? (
        <>
          <Received settlement={settlement} />
          <Kv label="원금">
            <KvRow k="원금" tone={settlement.redeemed ? "met" : undefined}>
              {formatCash(settlement.redeemed ? settlement.principalPaid : settlement.faceValue * units)}
              {settlement.redeemed ? " · 상환 완료" : ` · 액면 ${formatCash(settlement.faceValue)} × ${units.toLocaleString("ko-KR")} 단위`}
            </KvRow>
            <KvRow k="이자 합계">
              {formatCash(settlement.coupons.reduce((sum, coupon) => sum + coupon.amount, 0))} ·{" "}
              {settlement.coupons.length}회
            </KvRow>
            <KvRow k="보유 단위">
              {units.toLocaleString("ko-KR")}
              {settlement.redeemed ? " · 소각" : ""}
            </KvRow>
            <KvRow k="만기">
              <time>{formatUnix(settlement.maturity)}</time> <code>{settlement.maturity}</code>
            </KvRow>
          </Kv>
        </>
      ) : (
        <Kv label="다음 기간">
          <KvRow k="새 기간">{view.periodIndex + 1}</KvRow>
          <KvRow k="보고 기한">열기 + {DEMO_WINDOW_SECONDS}초</KvRow>
          <KvRow k="목표">{formatKpi(TARGET_SCALED)} 이하</KvRow>
          <KvRow k="쿠폰">
            {view.currentRateBps} bp{view.steppedUp ? " · 스텝업 적용" : ""}
          </KvRow>
          {settlement === null ? null : (
            <KvRow k="만기">
              {settlement.matured || toMaturity === null || toMaturity <= 0
                ? "경과"
                : `${formatRemaining(toMaturity)} 남음`}
            </KvRow>
          )}
        </Kv>
      )}
      <TxList entries={txs} />
    </section>
  );
}
