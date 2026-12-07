import { createPublicKey, verify as cryptoVerify } from "crypto";
import { Ed25519Program, PublicKey } from "@solana/web3.js";
import { encodeKpiMessage } from "./message";

const RATING_LETTERS: Record<string, number> = {
  A: 1,
  B: 2,
  C: 3,
  D: 4,
  E: 5,
};

/** Class letter A through E, stored on-chain as 1 through 5. */
export function ratingByte(letter: string): number {
  const byte = RATING_LETTERS[letter.toUpperCase()];
  if (byte === undefined) {
    throw new Error("rating must be A, B, C, D, or E");
  }
  return byte;
}

export function signReport(fields: {
  secretKey: Uint8Array;
  bond: PublicKey;
  vesselImo: number;
  periodIndex: number;
  attainedScaled: number;
  rating: number;
  dataCommitment: Uint8Array;
  channelSignature: Uint8Array;
}): { message: Buffer; signature: Buffer } {
  const message = encodeKpiMessage({
    bond: fields.bond,
    vesselImo: fields.vesselImo,
    periodIndex: fields.periodIndex,
    attainedScaled: fields.attainedScaled,
    rating: fields.rating,
    dataCommitment: fields.dataCommitment,
    channelSignature: fields.channelSignature,
  });
  return { message, signature: signMessage(fields.secretKey, message) };
}

/** 64-byte ed25519 signature over the 161-byte message. */
export function signMessage(secretKey: Uint8Array, message: Buffer): Buffer {
  const instruction = Ed25519Program.createInstructionWithPrivateKey({
    privateKey: secretKey,
    message,
  });
  const signatureOffset = instruction.data.readUInt16LE(2);
  return Buffer.from(instruction.data.subarray(signatureOffset, signatureOffset + 64));
}

export function verifySignature(
  publicKey: Uint8Array,
  message: Buffer,
  signature: Buffer,
): boolean {
  if (publicKey.length !== 32 || signature.length !== 64) {
    return false;
  }
  const spki = Buffer.concat([
    Buffer.from("302a300506032b6570032100", "hex"),
    Buffer.from(publicKey),
  ]);
  const key = createPublicKey({ key: spki, format: "der", type: "spki" });
  return cryptoVerify(null, message, key, signature);
}
