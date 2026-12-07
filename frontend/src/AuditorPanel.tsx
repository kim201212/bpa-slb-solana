import { useEffect, useRef, useState } from "react";
import matchingFixture from "../../fixtures/auditor/matching.json";
import tamperedFixture from "../../fixtures/auditor/tampered.json";
import { canonicalJson } from "../../services/verifier/src/canonical";
import { fetchDisclosure } from "../../services/verifier/src/channel";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "../../services/verifier/src/commitment";
import { auditReport, type AuditKind } from "./auditReport";
import { channelClient } from "./chain";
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
}) {
  const onChainHex = onTimeHex ?? lateHex;
  // The number comes from the same slot as the commitment.
  const onChainAttained = onTimeHex !== null ? onTimeAttained : lateAttained;
  const slot = onTimeHex !== null ? "on-time" : lateHex !== null ? "late" : null;
  const [kpiText, setKpiText] = useState(MATCHING_TEXT);
  const [saltHex, setSaltHex] = useState(DEMO_SALT_HEX);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [channelToken, setChannelToken] = useState("");
  const [channelNote, setChannelNote] = useState<{ ok: boolean; text: string } | null>(null);

  // The channel transaction the panel is on now. A fetch that started for
  // another one is dropped when it returns.
  const currentChannel = useRef(channelSignatureHex);
  currentChannel.current = channelSignatureHex;

  useEffect(() => {
    setVerdict(null);
    setChannelNote(null);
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
          ? `채널 트랜잭션의 서명자 ${signer}가 이 보고의 검증기관이 아닙니다.`
          : !sameBond
            ? `채널 문서가 이 채권이 아닌 ${fetched.disclosure.bond}을 가리킵니다.`
            : !samePeriod
              ? `채널 문서가 이 기간이 아닌 기간 ${fetched.disclosure.periodIndex}을 가리킵니다.`
              : `프라이빗 채널에서 불러왔습니다. 이 보고의 검증기관 ${signer}가 서명했습니다.`,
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
      setVerdict({ kind: "error", message: "KPI JSON이 올바른 JSON이 아닙니다." });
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
    } catch (err) {
      setVerdict({ kind: "error", message: errorMessage(err) });
    }
  }

  return (
    <section className="panel auditor" id="auditor-check" aria-label="해시 대조">
      <h2>해시 대조</h2>
      <p className="auditor-target">
        {onChainHex === null || slot === null ? (
          "아직 체인에 비교할 보고가 없습니다. 보고를 제출하면 그 commitment와 대조합니다."
        ) : (
          <>
            기간 {periodIndex ?? 0} {slot === "on-time" ? "기한 내" : "지연"} commitment{" "}
            <code title={onChainHex}>
              {onChainHex.slice(0, 8)}…{onChainHex.slice(-4)}
            </code>
            와 대조합니다.
          </>
        )}
      </p>
      <p>
        고정된 데모 문서입니다. 원본은 공개 체인 밖에 있고, 체인에는 해시와 서명, 그리고 원본을 실은
        프라이빗 채널 트랜잭션의 서명만 있습니다.
      </p>
      <p>
        KPI JSON과 salt는 Solana Private Channel의 메모에 있습니다. 이 확인은 외부 검증기관과 같은
        코드로 소금 친 SHA-256을 다시 계산해, 이 기간의 KpiReport commitment와 비교합니다. 기한 내
        슬롯이 채워져 있으면 그것을 쓰고, 아니면 지연 슬롯을 씁니다.
      </p>
      <ol className="auditor-how">
        <li>
          <b>채널에서 불러오기</b>로 프라이빗 채널의 문서와 salt를 아래에 채웁니다. 직접 넣어도 됩니다.
        </li>
        <li>
          <b>해시 확인</b>을 누르면 문서와 salt의 SHA-256을 다시 계산합니다.
        </li>
        <li>같으면 일치, 다르면 불일치입니다.</li>
        <li>해시가 같으면 문서에서 비중을 다시 계산해 서명된 수치와 비교합니다.</li>
      </ol>
      <label htmlFor="auditor-kpi">
        KPI JSON
        <textarea
          id="auditor-kpi"
          value={kpiText}
          spellCheck={false}
          onChange={(event) => setKpiText(event.target.value)}
        />
      </label>
      <label htmlFor="auditor-salt">
        Salt hex
        <input
          id="auditor-salt"
          value={saltHex}
          spellCheck={false}
          onChange={(event) => setSaltHex(event.target.value)}
        />
      </label>
      <label htmlFor="auditor-channel-token">
        채널 게이트웨이 토큰(operator). 로컬 stub에서는 비워 둡니다.
        <input
          id="auditor-channel-token"
          type="password"
          autoComplete="off"
          value={channelToken}
          spellCheck={false}
          onChange={(event) => setChannelToken(event.target.value)}
        />
      </label>
      <div className="row">
        <button
          type="button"
          disabled={channelSignatureHex === null}
          onClick={() => void loadFromChannel()}
        >
          채널에서 불러오기
        </button>
        <button
          type="button"
          onClick={() => {
            setKpiText(matchingTextFor(periodIndex, onChainHex));
            setVerdict(null);
          }}
        >
          일치 문서
        </button>
        <button
          type="button"
          onClick={() => {
            setKpiText(TAMPERED_TEXT);
            setVerdict(null);
          }}
        >
          변조 문서
        </button>
        <button type="button" className="auditor-primary" onClick={check}>
          해시 확인
        </button>
      </div>
      {channelNote === null ? null : (
        <p className={channelNote.ok ? undefined : "error"} role={channelNote.ok ? "status" : "alert"}>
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
      <p>
        이 기간에는 비교할 KpiReport commitment가 없습니다. 다시 계산한 값{" "}
        <code>{verdict.recomputed}</code>.
      </p>
    );
  }
  return (
    <div className={`auditor-verdict auditor-verdict-${verdict.kind}`}>
      <p className={verdict.kind} role={verdict.kind === "match" ? "status" : "alert"}>
        {verdict.kind === "number-mismatch" ? "수치 불일치" : verdict.kind === "match" ? "일치" : "불일치"}
      </p>
      <p className="auditor-explain">
        {verdict.kind === "match"
          ? "공개된 문서의 해시가 체인의 기록과 같습니다. 제출된 뒤 바뀌지 않았습니다."
          : verdict.kind === "mismatch"
            ? "공개된 문서의 해시가 체인의 기록과 다릅니다. 문서나 salt가 제출 때와 다릅니다."
            : "문서는 제출된 것과 같습니다. 서명된 수치가 이 문서의 비중이 아닙니다."}
      </p>
      <NumberLine verdict={verdict} />
      <p>
        {verdict.slot === "on-time" ? "기한 내" : "지연"} 체인 <code>{verdict.onChain}</code>
      </p>
      <p>
        재계산 <code>{verdict.recomputed}</code>
      </p>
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
    return null;
  }
  const attained = `${scaledToPercent(verdict.attainedScaled)}%`;
  if (!verdict.numberChecked || verdict.computedScaled === null) {
    return (
      <p className="auditor-number">
        이 문서는 여기서 비중을 다시 계산할 수 없어 해시만 확인했습니다. 체인의 attained는 {attained}입니다.
      </p>
    );
  }
  const computed = `${scaledToPercent(verdict.computedScaled)}%`;
  const relation = verdict.kind === "match" ? "=" : "≠";
  return (
    <p className="auditor-number">
      문서에서 계산한 비중 <b>{computed}</b> {relation} 체인의 attained <b>{attained}</b>.
    </p>
  );
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
