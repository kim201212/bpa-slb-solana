import { createHash } from "crypto";
import { canonicalJson } from "./canonical";

export { canonicalJson };

/** Demo salt: 32 bytes of 0xA5. Hex is display-only; the hash appends the raw bytes. */
export const DEMO_SALT_HEX = "a5".repeat(32);

export function parseSalt(hex: string): Buffer {
  const cleaned = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]{64}$/.test(cleaned)) {
    throw new Error("salt must be 32 bytes (64 hex characters)");
  }
  return Buffer.from(cleaned, "hex");
}

export function commitDocument(
  value: unknown,
  salt: Buffer,
): { canonical: string; commitment: Buffer } {
  const canonical = canonicalJson(value);
  const commitment = createHash("sha256")
    .update(Buffer.concat([Buffer.from(canonical, "utf8"), salt]))
    .digest();
  return { canonical, commitment };
}

export interface AuditResult {
  canonical: string;
  recomputed: string;
  onChain: string;
  match: boolean;
}

/**
 * Recompute the verifier commitment and compare it to one KpiReport slot.
 * The hash is `commitDocument`; this function does not hash on its own.
 */
export function auditCommitment(
  value: unknown,
  salt: Buffer,
  onChainCommitment: Uint8Array,
): AuditResult {
  if (onChainCommitment.length !== 32) {
    throw new Error("on-chain commitment must be 32 bytes");
  }
  const { canonical, commitment } = commitDocument(value, salt);
  const onChain = Buffer.from(onChainCommitment);
  return {
    canonical,
    recomputed: commitment.toString("hex"),
    onChain: onChain.toString("hex"),
    match: sameBytes(commitment, onChain),
  };
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}

export function fixtureReport(value: unknown): { imo: number; periodIndex: number } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("fixture must be a JSON object");
  }
  const doc = value as Record<string, unknown>;
  return {
    imo: requiredInt(doc.imo, "imo"),
    periodIndex: requiredInt(doc.period_index, "period_index"),
  };
}

function requiredInt(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`fixture ${name} must be a non-negative integer`);
  }
  if (!Number.isSafeInteger(value)) {
    throw new Error(`fixture ${name} exceeds Number.MAX_SAFE_INTEGER`);
  }
  return value;
}
