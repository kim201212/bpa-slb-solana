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
      setVerdict({ kind: "error", message: "KPI JSON is not valid JSON" });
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
    <section className="panel auditor" id="auditor-check" aria-label="Auditor check">
      <h2>Auditor check</h2>
      <p className="auditor-target">
        {onChainHex === null || slot === null ? (
          "Nothing on chain to compare yet. After a report is submitted, this check uses that commitment."
        ) : (
          <>
            Comparing period {periodIndex ?? 0} {slot} commitment{" "}
            <code title={onChainHex}>
              {onChainHex.slice(0, 8)}…{onChainHex.slice(-4)}
            </code>
            .
          </>
        )}
      </p>
      <p>Fixed demo document. Raw data stays off-chain; only its hash and signature are on-chain.</p>
      <p>
        Raw KPI JSON and the salt stay off-chain. This check recomputes the salted SHA-256 with
        the external verifier commitment code and compares it to the KpiReport commitment on this
        period.
        The on-time slot is used when it is filled. Otherwise the late slot is used.
      </p>
      <ol className="auditor-how">
        <li>Paste the disclosed document and the salt below.</li>
        <li>
          <b>Check commitment</b> recomputes SHA-256 of the document and the salt.
        </li>
        <li>The same hash is a match. Any difference is a mismatch.</li>
        <li>When the hash matches, the page recomputes the share and compares it with the signed number.</li>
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
          Matching fixture
        </button>
        <button
          type="button"
          onClick={() => {
            setKpiText(TAMPERED_TEXT);
            setVerdict(null);
          }}
        >
          Tampered fixture
        </button>
        <button type="button" className="auditor-primary" onClick={check}>
          Check commitment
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
        This period has no KpiReport commitment to compare. Recomputed{" "}
        <code>{verdict.recomputed}</code>.
      </p>
    );
  }
  return (
    <div className={`auditor-verdict auditor-verdict-${verdict.kind}`}>
      <p className={verdict.kind} role={verdict.kind === "match" ? "status" : "alert"}>
        {verdict.kind === "number-mismatch" ? "number mismatch" : verdict.kind}
      </p>
      <p className="auditor-explain">
        {verdict.kind === "match"
          ? "The disclosed document hashes to the on-chain record. It has not changed since it was submitted."
          : verdict.kind === "mismatch"
            ? "The disclosed document does not hash to the on-chain record. The document or the salt differs from what was submitted."
            : "The document is the one that was submitted. The signed number is not the share this document produces."}
      </p>
      <NumberLine verdict={verdict} />
      <p>
        {verdict.slot} on-chain <code>{verdict.onChain}</code>
      </p>
      <p>
        recomputed <code>{verdict.recomputed}</code>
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
        This document cannot be scored here, so only the hash was checked. On-chain attained is {attained}.
      </p>
    );
  }
  const computed = `${scaledToPercent(verdict.computedScaled)}%`;
  const relation = verdict.kind === "match" ? "=" : "≠";
  return (
    <p className="auditor-number">
      Share from the document <b>{computed}</b> {relation} on-chain attained <b>{attained}</b>.
    </p>
  );
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
