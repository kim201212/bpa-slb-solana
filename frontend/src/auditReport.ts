/**
 * The auditor's two comparisons for one disclosed document:
 *   1. hash: SHA-256(canonical document + salt) against the on-chain commitment
 *   2. number: the share the document's rows give against the on-chain attained
 *
 * A hash match alone does not show the signed figure came from the document.
 * A verifier could commit one document and sign another number. The second
 * comparison catches that. This is the off-chain check only: it sends nothing
 * and it changes nothing on chain.
 */
import { auditCommitment } from "../../services/verifier/src/commitment";
import { supplyBreakdown } from "./supplyBreakdown";

export type AuditKind =
  /** The hash matches, and the number matches or could not be recomputed here. */
  | "match"
  /** The hash differs. The document or the salt is not what was committed. */
  | "mismatch"
  /** The hash matches, and the document's share is not the signed number. */
  | "number-mismatch";

export interface AuditReport {
  kind: AuditKind;
  recomputed: string;
  onChain: string;
  /** Share from the document's rows, scaled. `null` when this page cannot compute it. */
  computedScaled: number | null;
  /** `attained_scaled` stored in the slot the commitment came from. */
  attainedScaled: number;
  /** True when both numbers were available and compared. */
  numberChecked: boolean;
}

export function auditReport(
  document: unknown,
  salt: Buffer,
  onChainCommitment: Uint8Array,
  attainedScaled: number,
): AuditReport {
  const hash = auditCommitment(document, salt, onChainCommitment);
  const breakdown =
    typeof document === "object" && document !== null && !Array.isArray(document)
      ? supplyBreakdown(document as Record<string, unknown>)
      : null;
  const computedScaled = breakdown === null ? null : breakdown.attainedScaled;
  const base = {
    recomputed: hash.recomputed,
    onChain: hash.onChain,
    computedScaled,
    attainedScaled,
  };
  if (!hash.match) {
    // The document is not the committed one, so its number says nothing about the report.
    return { ...base, kind: "mismatch", numberChecked: false };
  }
  if (computedScaled === null) {
    return { ...base, kind: "match", numberChecked: false };
  }
  return {
    ...base,
    kind: computedScaled === attainedScaled ? "match" : "number-mismatch",
    numberChecked: true,
  };
}
