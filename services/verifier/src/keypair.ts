import * as fs from "fs";
import { Keypair } from "@solana/web3.js";

export const DEFAULT_VERIFIER_KEYPAIR = "fixtures/keys/verifier.json";

/** Solana CLI keypair file: a JSON array of 64 secret-key bytes. */
export function loadKeypair(file: string): Keypair {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`cannot read keypair ${file}: ${message}`);
  }
  if (!Array.isArray(parsed) || parsed.length !== 64) {
    throw new Error(`${file} must be a JSON array of 64 bytes`);
  }
  const bytes = new Uint8Array(64);
  for (let i = 0; i < parsed.length; i++) {
    const byte = parsed[i];
    if (typeof byte !== "number" || !Number.isInteger(byte) || byte < 0 || byte > 255) {
      throw new Error(`${file} must contain byte values 0 through 255`);
    }
    bytes[i] = byte;
  }
  return Keypair.fromSecretKey(bytes);
}
