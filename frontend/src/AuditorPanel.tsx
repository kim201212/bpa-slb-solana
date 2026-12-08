import { useEffect, useRef, useState, type ReactNode } from "react";
import matchingFixture from "../../fixtures/auditor/matching.json";
import tamperedFixture from "../../fixtures/auditor/tampered.json";
import { canonicalJson } from "../../services/verifier/src/canonical";
import { fetchDisclosure } from "../../services/verifier/src/channel";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "../../services/verifier/src/commitment";
import { auditReport, type AuditKind } from "./auditReport";
import { quarterName } from "./bondTerms";
import { channelClient, signatureBase58 } from "./chain";
import { Kv, KvRow, Sig } from "./Ledger";
import { disclosedDocumentFor } from "./periodCommitment";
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
  onAudited,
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
  /** A document was compared with the on-chain commitment of the report on screen. */
  onAudited: () => void;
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
      const audit = auditReport(document, salt, Buffer.from(onChainHex, "hex"), onChainAttained);
      setVerdict({ ...audit, slot });
      onAudited();
    } catch (err) {
      setVerdict({ kind: "error", message: errorMessage(err) });
    }
  }

  const hasText = kpiText.trim() !== "";
  const slotLabel = slot === "on-time" ? "기한 내" : "지연";

  return (
    <section className="step auditor" id="auditor-check" aria-label="해시 대조">
      <header className="step-head">
        <h2>
          감사 · 해시 대조
          {periodIndex === null ? null : <span className="step-period">{quarterName(periodIndex)}</span>}
        </h2>
        <div className="step-side">
          <p className="step-status">{onChainHex === null || slot === null ? "대조할 보고 없음" : `${slotLabel} 보고`}</p>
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
          채널 토큰 · 로컬 stub은 비움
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
