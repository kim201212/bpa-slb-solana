// The only TypeScript encoder of the 161-byte KPI message.
// Issue 7 adds the CLI on top of this file. Anchor tests import it.

import { PublicKey } from "@solana/web3.js";

export const KPI_MESSAGE_LEN = 161;
export const KPI_DOMAIN = Buffer.from("SLBKPI_2", "ascii");
/** Signature of the private-channel transaction that carries the disclosure. */
export const KPI_CHANNEL_SIGNATURE_LEN = 64;

/** Shared integer, scaled by 1_000_000. Bunkering met share and the voyage met vector, not 1,000 t HFO only. */
export const MET_ATTAINED_SCALED = 3_114_000;
/** Shared integer, scaled by 1_000_000. Bunkering miss share and the voyage miss vector, not 2,000 t HFO only. */
export const MISS_ATTAINED_SCALED = 6_228_000;

/** Class letter A. The bond stores the letter; the crank ignores it. */
export const MET_RATING = 1;
/** Class letter E. */
export const MISS_RATING = 5;

export const MET_COMMITMENT_HEX =
  "3dcaa9a655dbf97e34fedb0f8b7eb58274641f1586fb690b8c53ab421757c43b";
export const MISS_COMMITMENT_HEX =
  "4dfeb54ed7c81516a341f20883fbce3092822d26ed245c26735bed9e28db7870";

/**
 * Channel signature for program tests that do not run a channel: 64 bytes of
 * `0xC5`, the value in `fixtures/kpi/message-vector.json`. The program stores
 * the bytes and cannot check them.
 */
export const VECTOR_CHANNEL_SIGNATURE = Buffer.alloc(64, 0xc5);

export const MET_COMMITMENT = Buffer.from(MET_COMMITMENT_HEX, "hex");
export const MISS_COMMITMENT = Buffer.from(MISS_COMMITMENT_HEX, "hex");

export function encodeKpiMessage(fields: {
  bond: PublicKey | Uint8Array;
  vesselImo: number;
  periodIndex: number;
  attainedScaled: number;
  rating: number;
  dataCommitment: Uint8Array;
  channelSignature: Uint8Array;
}): Buffer {
  // Rebuild with this module's PublicKey. A key from another bundled copy
  // of @solana/web3.js is not `instanceof PublicKey`, and Buffer.from then
  // throws "Received type object".
  const bond = Buffer.from(new PublicKey(fields.bond).toBytes());
  const commitment = Buffer.from(fields.dataCommitment);
  if (bond.length !== 32) {
    throw new Error("bond must be 32 bytes");
  }
  if (commitment.length !== 32) {
    throw new Error("data commitment must be 32 bytes");
  }
  const channel = Buffer.from(fields.channelSignature);
  if (channel.length !== KPI_CHANNEL_SIGNATURE_LEN) {
    throw new Error("channel signature must be 64 bytes");
  }
  if (channel.every((byte) => byte === 0)) {
    throw new Error("channel signature is all zeros");
  }
  const out = Buffer.alloc(KPI_MESSAGE_LEN);
  KPI_DOMAIN.copy(out, 0);
  bond.copy(out, 8);
  writeU64LE(out, fields.vesselImo, 40);
  writeU64LE(out, fields.periodIndex, 48);
  writeU64LE(out, fields.attainedScaled, 56);
  out.writeUInt8(fields.rating, 64);
  commitment.copy(out, 65);
  channel.copy(out, 97);
  return out;
}

function writeU64LE(buf: Buffer, value: number, offset: number) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("u64 must be a non-negative safe integer");
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const low = value >>> 0;
  const high = Math.floor(value / 0x100000000);
  view.setUint32(offset, low, true);
  view.setUint32(offset + 4, high, true);
}
