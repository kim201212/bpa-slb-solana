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
 * Miss voyage with `period_index` set to the open on-chain period.
 * Fuel, distance, and capacity stay the 2,000 t HFO document.
 */
export function missVoyage(periodIndex: number): Record<string, unknown> {
  return {
    capacity_dwt: 100000,
    distance_nm: 10000,
    fuels: [{ cf_tco2_per_t: "3.114", tonnes: "2000", type: "HFO" }],
    imo: 1234567,
    period_index: periodIndex,
    ship_type: "container",
    vessel_name: "BUSAN DEMO",
  };
}

/** SHA-256 of the canonical miss document for this period, then the demo salt. */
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
 * on period 0 and again into the late slot). Miss is hashed at the period
 * the bond is actually on, so the 97-byte message's period_index and
 * commitment preimage name the same period.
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
