import { useEffect, useState } from "react";
import matchingFixture from "../../fixtures/auditor/matching.json";
import tamperedFixture from "../../fixtures/auditor/tampered.json";
import { canonicalJson } from "../../services/verifier/src/canonical";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "../../services/verifier/src/commitment";
import { auditReport, type AuditKind } from "./auditReport";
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
  periodIndex,
  onTimeHex,
  lateHex,
  onTimeAttained,
  lateAttained,
}: {
  periodIndex: number | null;
  onTimeHex: string | null;
  lateHex: string | null;
  /** `attained_scaled` of the on-time slot, or `null` when that slot is empty. */
  onTimeAttained: number | null;
  /** `attained_scaled` of the late slot, or `null` when that slot is empty. */
  lateAttained: number | null;
}) {
  const onChainHex = onTimeHex ?? lateHex;
  // The number comes from the same slot as the commitment.
  const onChainAttained = onTimeHex !== null ? onTimeAttained : lateAttained;
  const slot = onTimeHex !== null ? "on-time" : lateHex !== null ? "late" : null;
  const [kpiText, setKpiText] = useState(MATCHING_TEXT);
  const [saltHex, setSaltHex] = useState(DEMO_SALT_HEX);
  const [verdict, setVerdict] = useState<Verdict | null>(null);

  useEffect(() => {
    setVerdict(null);
  }, [onChainHex, slot]);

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
      <p>고정된 데모 문서입니다. 원본은 체인 밖에 있고, 해시와 서명만 체인에 있습니다.</p>
      <p>
        KPI JSON과 salt는 체인 밖에 있습니다. 이 확인은 외부 검증기관과 같은 코드로 소금 친 SHA-256을
        다시 계산해, 이 기간의 KpiReport commitment와 비교합니다. 기한 내 슬롯이 채워져 있으면 그것을
        쓰고, 아니면 지연 슬롯을 씁니다.
      </p>
      <ol className="auditor-how">
        <li>공개된 문서와 salt를 아래에 넣습니다.</li>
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
      <div className="row">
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
