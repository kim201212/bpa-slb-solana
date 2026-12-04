import { canonicalJson } from "../../services/verifier/src/canonical";

/** Demo salt: 32 bytes of 0xA5. The hash appends these raw bytes, not the hex text. */
const DEMO_SALT = new Uint8Array(32).fill(0xa5);

/**
 * SHA-256 of the canonical `fixtures/auditor/matching.json` bytes
 * concatenated with 32 bytes of 0xA5. That file is the disclosed met
 * document (`fixtures/bunkering/share-met.json`).
 */
const AUDITOR_MET_COMMITMENT = Buffer.from(
  "3d237e9dc479bec35030b9bec1e19ad9a0446f92d89b12aef8f0c363a2d5d996",
  "hex",
);

interface SubtleDigest {
  digest(algorithm: string, data: BufferSource): Promise<ArrayBuffer>;
}

/**
 * Bunkering miss document (`fixtures/bunkering/share-miss.json`) with
 * `period_index` set to the open on-chain period. Supplies stay VLSFO 4000 t,
 * LNG 2228 t, and methanol 93772 t. Period 1 is `share-miss-period-1.json`.
 */
export function missVoyage(periodIndex: number): Record<string, unknown> {
  return {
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

/** SHA-256 of the canonical bunkering miss document for this period, then the demo salt. */
export async function missCommitmentForPeriod(periodIndex: number): Promise<Uint8Array> {
  const canonical = canonicalJson(missVoyage(periodIndex));
  const body = new TextEncoder().encode(canonical);
  const payload = new Uint8Array(body.length + DEMO_SALT.length);
  payload.set(body, 0);
  payload.set(DEMO_SALT, body.length);
  const digest = await subtleDigest().digest("SHA-256", payload);
  return new Uint8Array(digest);
}

/**
 * Met stays the disclosed period-0 bunkering document (Submit met sends it
 * on period 0 and again into the late slot). Submit miss hashes
 * `fixtures/bunkering/share-miss.json` at the period the bond is actually on,
 * so the 97-byte message's period_index and commitment preimage name the
 * same period. Period 1 commits `652f9e93…fec3`.
 */
export async function demoDataCommitment(
  kind: "met" | "miss",
  periodIndex: number,
): Promise<Uint8Array> {
  if (kind === "met") {
    return AUDITOR_MET_COMMITMENT;
  }
  return missCommitmentForPeriod(periodIndex);
}

function subtleDigest(): SubtleDigest {
  const host = globalThis as unknown as { crypto?: { subtle?: SubtleDigest } };
  if (host.crypto?.subtle === undefined) {
    throw new Error("SHA-256 is not available in this runtime");
  }
  return host.crypto.subtle;
}
