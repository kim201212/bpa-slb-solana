import { useEffect, useState } from "react";
import matchingFixture from "../../fixtures/auditor/matching.json";
import tamperedFixture from "../../fixtures/auditor/tampered.json";
import { canonicalJson } from "../../services/verifier/src/canonical";
import {
  DEMO_SALT_HEX,
  auditCommitment,
  commitDocument,
  parseSalt,
} from "../../services/verifier/src/commitment";
import { disclosedDocumentFor } from "./periodCommitment";

const MATCHING_TEXT = canonicalJson(matchingFixture);
const TAMPERED_TEXT = canonicalJson(tamperedFixture);

type Verdict =
  | { kind: "match" | "mismatch"; slot: string; recomputed: string; onChain: string }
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
}: {
  periodIndex: number | null;
  onTimeHex: string | null;
  lateHex: string | null;
}) {
  const onChainHex = onTimeHex ?? lateHex;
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
    if (onChainHex === null || slot === null) {
      const { commitment } = commitDocument(document, salt);
      setVerdict({ kind: "absent", recomputed: commitment.toString("hex") });
      return;
    }
    try {
      const audit = auditCommitment(document, salt, Buffer.from(onChainHex, "hex"));
      setVerdict({
        kind: audit.match ? "match" : "mismatch",
        slot,
        recomputed: audit.recomputed,
        onChain: audit.onChain,
      });
    } catch (err) {
      setVerdict({ kind: "error", message: errorMessage(err) });
    }
  }

  return (
    <section className="panel auditor">
      <h2>Auditor check</h2>
      <p>Fixed demo document. Raw data stays off-chain; only its hash and signature are on-chain.</p>
      <p>
        Raw KPI JSON and the salt stay off-chain. This check recomputes the salted SHA-256 with
        the external verifier commitment code and compares it to the KpiReport commitment on this
        period.
        The on-time slot is used when it is filled. Otherwise the late slot is used.
      </p>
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
        <button type="button" onClick={check}>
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
    <div>
      <p className={verdict.kind} role={verdict.kind === "mismatch" ? "alert" : "status"}>
        {verdict.kind}
      </p>
      <p>
        {verdict.slot} on-chain <code>{verdict.onChain}</code>
      </p>
      <p>
        recomputed <code>{verdict.recomputed}</code>
      </p>
    </div>
  );
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
