import { useEffect, useRef, useState, type ReactNode } from "react";
import matchingFixture from "../../fixtures/auditor/matching.json";
import tamperedFixture from "../../fixtures/auditor/tampered.json";
import { canonicalJson } from "../../services/verifier/src/canonical";
import { fetchDisclosure } from "../../services/verifier/src/channel";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "../../services/verifier/src/commitment";
import { auditReport, type AuditKind } from "./auditReport";
import { quarterName } from "./bondTerms";
import { channelClient, signatureBase58, type AuditPolicyView, type AuditView } from "./chain";
import { usesBrowserChannel } from "./demoMode";
import { Kv, KvRow, Sig, TxList, formatUnix, type TxEntry } from "./Ledger";
import { auditFigures, auditStanding, type AuditStanding } from "./observation";
import { disclosedDocumentFor } from "./periodCommitment";
import { AUDITOR_ROLE, RESOLVER_ROLE } from "./Steps";
import { scaledToPercent } from "./supplyBreakdown";

const MATCHING_TEXT = canonicalJson(matchingFixture);
const TAMPERED_TEXT = canonicalJson(tamperedFixture);

type Verdict =
  | {
      kind: AuditKind;
      slot: string;
      recomputed: string;
      onChain: string;
      computedScaled: number | null;
      attainedScaled: number;
      numberChecked: boolean;
    }
  | { kind: "absent"; recomputed: string }
  | { kind: "error"; message: string };

/**
 * Text the Matching fixture button loads: the disclosed demo document for the
 * report this period holds. With no report, or a commitment that is not a
 * demo document, it is the period-0 met fixture.
 */
function matchingTextFor(periodIndex: number | null, onChainHex: string | null): string {
  if (periodIndex === null || onChainHex === null) {
    return MATCHING_TEXT;
  }
  const document = disclosedDocumentFor(periodIndex, onChainHex);
  return document === null ? MATCHING_TEXT : canonicalJson(document);
}

/** The state word in the panel heading, once the bond has an audit policy and an on-time report. */
const STANDING_STATUS: Record<AuditStanding, string> = {
  none: "감사 미제출",
  stale: "재감사 필요",
  match: "감사 일치",
  disputed: "감사 불일치",
  upheld: "감사 불일치 인정",
  overturned: "감사 불일치 기각",
};

const STANDING_TONE: Record<AuditStanding, "met" | "step" | undefined> = {
  none: undefined,
  stale: undefined,
  match: "met",
  disputed: "step",
  upheld: "step",
  overturned: undefined,
};

export function AuditorPanel({
  bond,
  periodIndex,
  onTimeHex,
  lateHex,
  onTimeAttained,
  lateAttained,
  channelSignatureHex,
  slotVerifier,
  lead,
  onInteract,
  policy,
  audit,
  canSubmit,
  busy,
  sending,
  onSubmitAudit,
  txs,
  nav,
}: {
  /** Bond address the page shows, base58. */
  bond: string | null;
  periodIndex: number | null;
  onTimeHex: string | null;
  lateHex: string | null;
  /** `attained_scaled` of the on-time slot, or `null` when that slot is empty. */
  onTimeAttained: number | null;
  /** `attained_scaled` of the late slot, or `null` when that slot is empty. */
  lateAttained: number | null;
  /** Channel transaction named by the slot this panel compares against. */
  channelSignatureHex: string | null;
  /** Verifier pubkey of that slot. */
  slotVerifier: string | null;
  /** The audit is the flow's current step, so this panel's next button is the filled one. */
  lead: boolean;
  /** The presenter touched this panel. The page then stays on it when the clock moves the flow on. */
  onInteract: () => void;
  /** The bond's audit policy. `null` on a bond with none: the check then stays off chain. */
  policy: AuditPolicyView | null;
  /** The on-chain audit of this quarter's report. */
  audit: AuditView | null;
  /** The program takes a verdict now: the quarter is open and the resolver has not ruled. */
  canSubmit: boolean;
  /** Another action of the page is in flight. */
  busy: boolean;
  /** This panel's verdict is being sent. */
  sending: boolean;
  /** Send the verdict of the comparison on screen, with the share computed from the document. */
  onSubmitAudit: (verdict: "match" | "mismatch", recomputedScaled: number) => void;
  /** The `submit_audit` transactions of this step. */
  txs: TxEntry[];
  /** The button that leads to the flow's current step, when this is not it. */
  nav: ReactNode;
}) {
  const onChainHex = onTimeHex ?? lateHex;
  // The number comes from the same slot as the commitment.
  const onChainAttained = onTimeHex !== null ? onTimeAttained : lateAttained;
  const slot = onTimeHex !== null ? "on-time" : lateHex !== null ? "late" : null;
  const [kpiText, setKpiText] = useState("");
  const [saltHex, setSaltHex] = useState(DEMO_SALT_HEX);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [channelToken, setChannelToken] = useState("");
  const [channelNote, setChannelNote] = useState<{ ok: boolean; text: string } | null>(null);

  // The channel transaction the panel is on now. A fetch that started for
  // another one is dropped when it returns.
  const currentChannel = useRef(channelSignatureHex);
  currentChannel.current = channelSignatureHex;

  // A new report is a new document. The boxes empty until it is loaded again.
  useEffect(() => {
    setVerdict(null);
    setChannelNote(null);
    setKpiText("");
    setSaltHex(DEMO_SALT_HEX);
  }, [onChainHex, slot, channelSignatureHex]);

  /**
   * Fetch the disclosure the report points at and fill the two fields with
   * it. `fetchDisclosure` checks the transaction signature in the browser,
   * so the gateway is trusted for delivery only.
   */
  async function loadFromChannel() {
    if (channelSignatureHex === null) {
      return;
    }
    const requested = channelSignatureHex;
    setVerdict(null);
    try {
      const fetched = await fetchDisclosure(
        channelClient(channelToken.trim() === "" ? undefined : channelToken.trim()),
        Buffer.from(requested, "hex"),
      );
      if (currentChannel.current !== requested) {
        return;
      }
      setKpiText(canonicalJson(fetched.disclosure.document));
      setSaltHex(Buffer.from(fetched.disclosure.salt).toString("hex"));
      const signer = fetched.signer.toBase58();
      const sameSigner = signer === slotVerifier;
      const samePeriod = fetched.disclosure.periodIndex === periodIndex;
      const sameBond = fetched.disclosure.bond === bond;
      setChannelNote({
        ok: sameSigner && samePeriod && sameBond,
        text: !sameSigner
          ? `채널 TX 서명자 ${signer} ≠ 이 보고의 검증기관`
          : !sameBond
            ? `채널 문서의 채권 ${fetched.disclosure.bond} ≠ 이 채권`
            : !samePeriod
              ? `채널 문서 ${quarterName(fetched.disclosure.periodIndex)} ≠ 이 보고의 분기`
              : "채널에서 불러옴 · 검증기관 서명 확인",
      });
    } catch (err) {
      if (currentChannel.current !== requested) {
        return;
      }
      setChannelNote({ ok: false, text: errorMessage(err) });
    }
  }

  function check() {
    let document: unknown;
    try {
      document = JSON.parse(kpiText) as unknown;
    } catch {
      setVerdict({
        kind: "error",
        message:
          kpiText.trim() === "" ? "KPI JSON이 비어 있습니다. 채널에서 불러오세요." : "KPI JSON이 올바른 JSON이 아닙니다.",
      });
      return;
    }
    let salt: Buffer;
    try {
      salt = parseSalt(saltHex.trim());
    } catch (err) {
      setVerdict({ kind: "error", message: errorMessage(err) });
      return;
    }
    if (onChainHex === null || slot === null || onChainAttained === null) {
      const { commitment } = commitDocument(document, salt);
      setVerdict({ kind: "absent", recomputed: commitment.toString("hex") });
      return;
    }
    try {
      setVerdict({ ...auditReport(document, salt, Buffer.from(onChainHex, "hex"), onChainAttained), slot });
    } catch (err) {
      setVerdict({ kind: "error", message: errorMessage(err) });
    }
  }

  const hasText = kpiText.trim() !== "";
  const slotLabel = slot === "on-time" ? "기한 내" : "지연";
  const standing = auditStanding(audit);
  // The verdict the comparison on screen would put on chain. Only the on-time report is audited.
  const compared = verdict !== null && verdict.kind !== "error" && verdict.kind !== "absent" ? verdict : null;
  const sendable = policy !== null && slot === "on-time" && canSubmit ? compared : null;
  const sendVerdict = sendable === null ? null : sendable.kind === "match" ? "match" : "mismatch";
  // A document that does not hash to the report says nothing about the report's figure.
  const sendRecomputed = sendable === null || sendable.kind === "mismatch" ? 0 : (sendable.computedScaled ?? 0);
  const unaudited = standing === "none" || standing === "stale";
  const status =
    onChainHex === null || slot === null
      ? "대조할 보고 없음"
      : policy === null || slot !== "on-time"
        ? `${slotLabel} 보고`
        : STANDING_STATUS[standing];
  const statusTone = policy === null || slot !== "on-time" ? undefined : STANDING_TONE[standing];

  return (
    <section className="step auditor" id="auditor-check" aria-label="해시 대조">
      <header className="step-head">
        <h2>
          감사 · 해시 대조
          {periodIndex === null ? null : <span className="step-period">{quarterName(periodIndex)}</span>}
        </h2>
        <div className="step-side">
          <p className={statusTone === undefined ? "step-status" : `step-status step-status-${statusTone}`}>{status}</p>
          {nav}
        </div>
      </header>

      <div className="actions">
        <button
          type="button"
          className={lead && !hasText && channelSignatureHex !== null ? "next-action" : undefined}
          disabled={channelSignatureHex === null}
          onClick={() => {
            onInteract();
            void loadFromChannel();
          }}
        >
          채널에서 불러오기
        </button>
        <button
          type="button"
          className={lead && hasText && verdict === null ? "next-action" : undefined}
          onClick={() => {
            onInteract();
            check();
          }}
        >
          해시 확인
        </button>
        {sendVerdict === null ? null : (
          <button
            type="button"
            className={lead && unaudited ? "next-action" : undefined}
            disabled={busy}
            aria-busy={sending}
            aria-describedby="auditor-role-row auditor-role"
            onClick={() => {
              onInteract();
              onSubmitAudit(sendVerdict, sendRecomputed);
            }}
          >
            감사 결과 제출 · {sendVerdict === "match" ? "일치" : "불일치"}
          </button>
        )}
        <span className="actions-quiet">
          <button
            type="button"
            className="quiet"
            onClick={() => {
              onInteract();
              setKpiText(matchingTextFor(periodIndex, onChainHex));
              setSaltHex(DEMO_SALT_HEX);
              setVerdict(null);
            }}
          >
            일치 문서
          </button>
          <button
            type="button"
            className="quiet"
            onClick={() => {
              onInteract();
              setKpiText(TAMPERED_TEXT);
              setSaltHex(DEMO_SALT_HEX);
              setVerdict(null);
            }}
          >
            변조 문서
          </button>
        </span>
      </div>

      {onChainHex === null || channelSignatureHex === null ? null : (
        <Kv label="대조 대상">
          <KvRow k="원문 해시">
            <Sig value={onChainHex} name="온체인 원문 해시" />
          </KvRow>
          <KvRow k="채널 TX">
            <Sig value={signatureBase58(channelSignatureHex)} name="채널 TX" />
          </KvRow>
        </Kv>
      )}

      {policy === null ? null : (
        <Kv label="온체인 감사">
          <KvRow k={<span id="auditor-role-row">감사인</span>}>
            <Sig value={audit?.auditor ?? policy.auditor} name="감사인 주소" />{" "}
            <span id="auditor-role">{AUDITOR_ROLE} · 데모 키</span>
          </KvRow>
          <KvRow k="온체인 감사" tone={STANDING_TONE[standing]}>
            <span data-audit="on-chain">
              {audit === null ? (
                "미제출 · 해시 확인 뒤 제출"
              ) : (
                <>
                  {audit.verdict === "match" ? "일치" : "불일치"} · {auditFigures(audit)}
                  {audit.fresh ? null : (
                    <>
                      {" "}
                      <span className="badge badge-frozen">재감사 필요</span>
                    </>
                  )}
                </>
              )}
            </span>
            {audit === null ? null : (
              <>
                {" "}
                <time>{formatUnix(audit.submittedAt)}</time>
              </>
            )}
          </KvRow>
          {audit === null || audit.resolution === "none" ? null : (
            <KvRow k="확정자 판정">
              {audit.resolution === "upheld" ? "감사 인정 · 미달" : "감사 기각 · 보고 수치로 판정"} · {RESOLVER_ROLE} · 데모
              키 <time>{formatUnix(audit.resolvedAt)}</time>
            </KvRow>
          )}
        </Kv>
      )}

      {usesBrowserChannel() ? (
        <p className="channel-stand-in" role="note">
          비공개 채널은 이 브라우저 안의 대역(stand-in)입니다. 실제 Solana Private Channels 게이트웨이가 아니며, 이 탭을
          닫으면 공급 원문이 사라집니다.
        </p>
      ) : null}
      <div className="auditor-fields">
        <label htmlFor="auditor-kpi" className="auditor-kpi">
          KPI JSON
          <textarea
            id="auditor-kpi"
            value={kpiText}
            spellCheck={false}
            onChange={(event) => {
              onInteract();
              setKpiText(event.target.value);
            }}
          />
        </label>
        <label htmlFor="auditor-salt">
          Salt hex
          <input
            id="auditor-salt"
            value={saltHex}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              onInteract();
              setSaltHex(event.target.value);
            }}
          />
        </label>
        <label htmlFor="auditor-channel-token">
          {usesBrowserChannel() ? "채널 토큰 · 브라우저 대역(stand-in)은 비움" : "채널 토큰 · 로컬 stub은 비움"}
          <input
            id="auditor-channel-token"
            type="password"
            autoComplete="off"
            value={channelToken}
            spellCheck={false}
            onChange={(event) => {
              onInteract();
              setChannelToken(event.target.value);
            }}
          />
        </label>
      </div>

      {channelNote === null ? null : (
        <p
          className={channelNote.ok ? "channel-note" : "channel-note error"}
          role={channelNote.ok ? "status" : "alert"}
        >
          {channelNote.text}
        </p>
      )}
      {verdict === null ? null : <VerdictLine verdict={verdict} />}
      <TxList entries={txs} />
    </section>
  );
}

function VerdictLine({ verdict }: { verdict: Verdict }) {
  if (verdict.kind === "error") {
    return (
      <p className="error" role="alert">
        {verdict.message}
      </p>
    );
  }
  if (verdict.kind === "absent") {
    return (
      <Kv label="재계산" stacked>
        <KvRow k="체인">보고된 원문 해시 없음</KvRow>
        <KvRow k="재계산">
          <Sig value={verdict.recomputed} name="재계산 해시" full />
        </KvRow>
      </Kv>
    );
  }
  return (
    <div className={`auditor-verdict auditor-verdict-${verdict.kind}`}>
      <p className={verdict.kind} role={verdict.kind === "match" ? "status" : "alert"}>
        {verdict.kind === "number-mismatch" ? "수치 불일치" : verdict.kind === "match" ? "일치" : "불일치"}
      </p>
      <NumberLine verdict={verdict} />
      <Kv label="해시" stacked>
        <KvRow k={`체인 · ${verdict.slot === "on-time" ? "기한 내" : "지연"}`}>
          <Sig value={verdict.onChain} name="온체인 해시" full />
        </KvRow>
        <KvRow k="재계산" tone={verdict.kind === "mismatch" ? "step" : undefined}>
          <Sig value={verdict.recomputed} name="재계산 해시" full />
        </KvRow>
      </Kv>
    </div>
  );
}

/** The second comparison: the share the document gives against the signed number. */
function NumberLine({
  verdict,
}: {
  verdict: { kind: AuditKind; computedScaled: number | null; attainedScaled: number; numberChecked: boolean };
}) {
  if (verdict.kind === "mismatch") {
    return <p className="auditor-number">해시 ≠ · 문서 또는 salt가 제출본과 다름</p>;
  }
  const attained = `${scaledToPercent(verdict.attainedScaled)}%`;
  if (!verdict.numberChecked || verdict.computedScaled === null) {
    return <p className="auditor-number">해시 = · 비중 재계산 불가 · 보고 수치 {attained}</p>;
  }
  const computed = `${scaledToPercent(verdict.computedScaled)}%`;
  const relation = verdict.kind === "match" ? "=" : "≠";
  return (
    <p className="auditor-number">
      해시 = · 문서 비중 <b>{computed}</b> {relation} 보고 수치 <b>{attained}</b>
    </p>
  );
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
