import { canonicalJson } from "../../services/verifier/src/canonical";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "../../services/verifier/src/commitment";

/**
 * The clean set every demo document states, sorted. It is the verifier's
 * `DEFAULT_CLEAN_FUELS` (LNG is not in it). The set is part of the hashed
 * bytes, so the commitment covers the definition of "clean".
 */
const DEMO_CLEAN_FUELS = ["ammonia", "biofuel", "hydrogen", "methanol"];

/** Demo salt: 32 bytes of 0xA5. The hash appends these raw bytes, not the hex text. */
const DEMO_SALT = new Uint8Array(32).fill(0xa5);

interface SubtleDigest {
  digest(algorithm: string, data: BufferSource): Promise<ArrayBuffer>;
}

/**
 * Bunkering met document (`fixtures/bunkering/share-met.json`, the same
 * bytes as `fixtures/auditor/matching.json`) with `period_index` set to the
 * open on-chain period. Supplies stay VLSFO 2000 t, LNG 1114 t, and
 * methanol 96886 t. Period 0 commits `13bf0474…9574`.
 */
export function metVoyage(periodIndex: number): Record<string, unknown> {
  return {
    clean_fuels: [...DEMO_CLEAN_FUELS],
    example_data: true,
    imo: 1234567,
    period_index: periodIndex,
    port: "Busan",
    schema: "busan-port-bunkering-supply/v1",
    supplies: [
      { fuel_type: "VLSFO", tonnes: "2000" },
      { fuel_type: "LNG", tonnes: "1114" },
      { fuel_type: "methanol", tonnes: "96886" },
    ],
    vessel_name: "BUSAN DEMO",
  };
}

/**
 * Bunkering miss document (`fixtures/bunkering/share-miss.json`) with
 * `period_index` set to the open on-chain period. Supplies stay VLSFO 4000 t,
 * LNG 2228 t, and methanol 93772 t. Period 1 is `share-miss-period-1.json`.
 */
export function missVoyage(periodIndex: number): Record<string, unknown> {
  return {
    clean_fuels: [...DEMO_CLEAN_FUELS],
    example_data: true,
    imo: 1234567,
    period_index: periodIndex,
    port: "Busan",
    schema: "busan-port-bunkering-supply/v1",
    supplies: [
      { fuel_type: "VLSFO", tonnes: "4000" },
      { fuel_type: "LNG", tonnes: "2228" },
      { fuel_type: "methanol", tonnes: "93772" },
    ],
    vessel_name: "BUSAN DEMO",
  };
}

/** The three demo reports. `misreport` is the one an auditor is meant to catch. */
export type DemoReportKind = "met" | "miss" | "misreport";

/**
 * The document a button commits and the number it signs. Met and miss sign
 * their own document's share. A misreport commits the miss document and
 * signs the met number: the hash will match on audit and the number will not.
 */
export function demoReportParts(kind: DemoReportKind): {
  document: "met" | "miss";
  number: "met" | "miss";
} {
  if (kind === "misreport") {
    return { document: "miss", number: "met" };
  }
  return { document: kind, number: kind };
}

/** The document a demo button commits for this period. */
export function demoDocument(
  kind: "met" | "miss",
  periodIndex: number,
): Record<string, unknown> {
  return kind === "met" ? metVoyage(periodIndex) : missVoyage(periodIndex);
}

/**
 * The demo document whose commitment is `onChainHex` on this period: the met
 * one or the miss one, hashed with the demo salt by the verifier's
 * `commitDocument`. `null` when the commitment is neither.
 */
export function disclosedDocumentFor(
  periodIndex: number,
  onChainHex: string,
): Record<string, unknown> | null {
  const salt = parseSalt(DEMO_SALT_HEX);
  for (const kind of ["met", "miss"] as const) {
    const document = demoDocument(kind, periodIndex);
    if (commitDocument(document, salt).commitment.toString("hex") === onChainHex.toLowerCase()) {
      return document;
    }
  }
  return null;
}

/** SHA-256 of the canonical bunkering miss document for this period, then the demo salt. */
export async function missCommitmentForPeriod(periodIndex: number): Promise<Uint8Array> {
  return commitmentFor(missVoyage(periodIndex));
}

/**
 * Both buttons hash their document at the period the bond is actually on,
 * so the 161-byte message's period_index and the commitment preimage name
 * the same period. `services/verifier` does the same with `--period`.
 * Met on period 0 commits `13bf0474…9574`. Miss on period 1 commits
 * `db9bc977…aa3d`.
 */
export async function demoDataCommitment(
  kind: "met" | "miss",
  periodIndex: number,
): Promise<Uint8Array> {
  return commitmentFor(demoDocument(kind, periodIndex));
}

async function commitmentFor(document: Record<string, unknown>): Promise<Uint8Array> {
  const body = new TextEncoder().encode(canonicalJson(document));
  const payload = new Uint8Array(body.length + DEMO_SALT.length);
  payload.set(body, 0);
  payload.set(DEMO_SALT, body.length);
  const digest = await subtleDigest().digest("SHA-256", payload);
  return new Uint8Array(digest);
}

function subtleDigest(): SubtleDigest {
  const host = globalThis as unknown as { crypto?: { subtle?: SubtleDigest } };
  if (host.crypto?.subtle === undefined) {
    throw new Error("SHA-256 is not available in this runtime");
  }
  return host.crypto.subtle;
}
