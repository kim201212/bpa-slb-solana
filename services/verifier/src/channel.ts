// Private-channel side of a KPI report.
//
// The verifier writes the disclosure (the hashed document and its salt) into
// a Solana Private Channel as one SPL Memo transaction. The L1 report stores
// that transaction's signature. An auditor with channel read access fetches
// the transaction and checks it locally: the channel gateway is trusted to
// return bytes, not to vouch for them.
//
// The channel runs Memo, Token-2022, and ATA only, so `slb_bond` stays on L1.
// This file uses `fetch` and web3.js and no Node-only module, so the page
// imports it too.

import { Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { canonicalJson } from "./canonical";
import { commitDocument } from "./commitment";

/** SPL Memo, the only memo program the channel loads. */
export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export const DISCLOSURE_VERSION = "slb-disclosure/1";

/** The channel refuses a larger transaction. Same limit as L1. */
export const CHANNEL_MAX_TRANSACTION_BYTES = 1232;

export const CHANNEL_SIGNATURE_LEN = 64;

/** Environment variable that holds the gateway JWT. It is never a flag. */
export const CHANNEL_TOKEN_ENV = "SLB_CHANNEL_TOKEN";

export interface Disclosure {
  bond: string;
  periodIndex: number;
  document: unknown;
  salt: Uint8Array;
}

/** Canonical JSON memo text. `doc` is the document the commitment hashes. */
export function encodeDisclosure(disclosure: Disclosure): string {
  if (disclosure.salt.length !== 32) {
    throw new Error("salt must be 32 bytes");
  }
  return canonicalJson({
    bond: disclosure.bond,
    doc: disclosure.document,
    period_index: disclosure.periodIndex,
    salt: toHex(disclosure.salt),
    v: DISCLOSURE_VERSION,
  });
}

export function decodeDisclosure(memo: string): Disclosure {
  let parsed: unknown;
  try {
    parsed = JSON.parse(memo);
  } catch {
    throw new Error("channel memo is not JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("channel memo is not a JSON object");
  }
  const fields = parsed as Record<string, unknown>;
  if (fields.v !== DISCLOSURE_VERSION) {
    throw new Error(`channel memo is not ${DISCLOSURE_VERSION}`);
  }
  if (typeof fields.bond !== "string") {
    throw new Error("channel memo has no bond");
  }
  const periodIndex = fields.period_index;
  if (typeof periodIndex !== "number" || !Number.isSafeInteger(periodIndex) || periodIndex < 0) {
    throw new Error("channel memo has no period_index");
  }
  if (typeof fields.salt !== "string" || !/^[0-9a-f]{64}$/.test(fields.salt)) {
    throw new Error("channel memo salt must be 64 lowercase hex characters");
  }
  if (typeof fields.doc !== "object" || fields.doc === null || Array.isArray(fields.doc)) {
    throw new Error("channel memo has no doc object");
  }
  return {
    bond: fields.bond,
    periodIndex,
    document: fields.doc,
    salt: fromHex(fields.salt),
  };
}

/**
 * One memo instruction, fee payer and only signer the verifier. The channel
 * synthesizes the fee payer, so the key needs no balance there.
 */
export function buildDisclosureTransaction(options: {
  verifier: Keypair;
  memo: string;
  blockhash: string;
}): Transaction {
  const tx = new Transaction({
    feePayer: options.verifier.publicKey,
    recentBlockhash: options.blockhash,
  });
  tx.add(
    new TransactionInstruction({
      programId: MEMO_PROGRAM_ID,
      keys: [],
      data: Buffer.from(options.memo, "utf8"),
    }),
  );
  tx.sign(options.verifier);
  // Compiled size: one signature, three header bytes, two keys, the
  // blockhash, and the memo. `serialize` itself throws past the L1 limit,
  // with a message that does not name the channel.
  const size = tx.serializeMessage().length + 1 + 64;
  if (size > CHANNEL_MAX_TRANSACTION_BYTES) {
    throw new Error(
      `disclosure transaction is ${size} bytes and the channel accepts ${CHANNEL_MAX_TRANSACTION_BYTES}: the document does not fit one memo`,
    );
  }
  return tx;
}

export class ChannelRpcError extends Error {
  constructor(
    readonly method: string,
    readonly code: number,
    readonly httpStatus: number,
    detail: string,
  ) {
    super(`channel ${method} failed (${code}): ${detail}`);
  }
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number; text(): Promise<string> }>;

/** JSON-RPC over HTTP to a channel gateway. The gateway has no WebSocket. */
export class ChannelClient {
  private nextId = 1;

  constructor(
    readonly url: string,
    private readonly token?: string,
    /** In-process stand-in. When set, `call` does not use `globalThis.fetch`. */
    private readonly fetchImpl?: FetchLike,
  ) {}

  async call(method: string, params: unknown[]): Promise<unknown> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.token !== undefined && this.token !== "") {
      headers.authorization = `Bearer ${this.token}`;
    }
    const doFetch = this.fetchImpl ?? (globalThis as unknown as { fetch?: FetchLike }).fetch;
    if (doFetch === undefined) {
      throw new Error("fetch is not available in this runtime");
    }
    let status: number;
    let text: string;
    try {
      const response = await doFetch(this.url, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params }),
      });
      status = response.status;
      text = await response.text();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`cannot reach the channel gateway at ${this.url}: ${detail}`);
    }
    let body: { result?: unknown; error?: { code?: number; message?: string } } | null = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    if (body !== null && typeof body === "object" && body.error !== undefined) {
      throw new ChannelRpcError(
        method,
        body.error.code ?? 0,
        status,
        body.error.message ?? "no message",
      );
    }
    if (status < 200 || status >= 300 || body === null || typeof body !== "object") {
      // Not JSON-RPC: the URL is something other than a channel gateway.
      throw new ChannelRpcError(
        method,
        0,
        status,
        `HTTP ${status} from ${this.url}, which did not answer as a channel gateway`,
      );
    }
    return body.result;
  }

  async latestBlockhash(): Promise<string> {
    const result = (await this.call("getLatestBlockhash", [])) as {
      value?: { blockhash?: string };
    } | null;
    const blockhash = result?.value?.blockhash;
    if (typeof blockhash !== "string") {
      throw new Error("channel getLatestBlockhash returned no blockhash");
    }
    return blockhash;
  }

  /** `null` while the read node has not seen the signature. */
  async signatureStatus(signature: string): Promise<{ err: unknown } | null> {
    const result = (await this.call("getSignatureStatuses", [[signature]])) as {
      value?: Array<{ err?: unknown } | null>;
    } | null;
    const status = result?.value?.[0];
    if (status === undefined || status === null) {
      return null;
    }
    return { err: status.err ?? null };
  }

  /** Raw transaction bytes, or `null` when the channel has no such signature. */
  async transaction(signature: string): Promise<{ raw: Buffer; err: unknown } | null> {
    const result = (await this.call("getTransaction", [
      signature,
      { encoding: "base64", maxSupportedTransactionVersion: 0 },
    ])) as { transaction?: unknown; meta?: { err?: unknown } | null } | null;
    if (result === null || result === undefined) {
      return null;
    }
    const encoded = result.transaction;
    if (!Array.isArray(encoded) || typeof encoded[0] !== "string" || encoded[1] !== "base64") {
      throw new Error("channel getTransaction did not return a base64 transaction");
    }
    return { raw: Buffer.from(encoded[0], "base64"), err: result.meta?.err ?? null };
  }
}

export interface PostedDisclosure {
  /** 64 bytes. This is what the L1 report stores. */
  signature: Buffer;
  signatureBase58: string;
  memo: string;
}

/**
 * Send the disclosure and wait until the channel reports it. The gateway does
 * no preflight and drops a refused transaction without an error, so a
 * signature that never appears is a failure here, not a retry.
 */
export async function postDisclosure(options: {
  client: ChannelClient;
  verifier: Keypair;
  disclosure: Disclosure;
  timeoutMs?: number;
  pollMs?: number;
}): Promise<PostedDisclosure> {
  const memo = encodeDisclosure(options.disclosure);
  const blockhash = await options.client.latestBlockhash();
  const tx = buildDisclosureTransaction({ verifier: options.verifier, memo, blockhash });
  const signature = tx.signature;
  if (signature === null) {
    throw new Error("disclosure transaction is not signed");
  }
  const signatureBase58 = base58Encode(signature);
  const returned = await options.client.call("sendTransaction", [
    tx.serialize().toString("base64"),
    { encoding: "base64" },
  ]);
  if (returned !== signatureBase58) {
    throw new Error("channel sendTransaction returned a different signature");
  }
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);
  for (;;) {
    const status = await options.client.signatureStatus(signatureBase58);
    if (status !== null) {
      if (status.err !== null) {
        throw new Error(
          `channel executed the disclosure with an error: ${JSON.stringify(status.err)}`,
        );
      }
      return { signature: Buffer.from(signature), signatureBase58, memo };
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `channel did not report disclosure ${signatureBase58}. Nothing was sent to L1`,
      );
    }
    await sleep(options.pollMs ?? 250);
  }
}

export interface FetchedDisclosure {
  signer: PublicKey;
  memo: string;
  disclosure: Disclosure;
}

/**
 * Fetch the transaction the L1 report points at and check it without
 * trusting the gateway: the bytes carry this signature, the signature
 * verifies against the fee payer, and the only instruction is one memo.
 */
export async function fetchDisclosure(
  client: ChannelClient,
  channelSignature: Uint8Array,
): Promise<FetchedDisclosure> {
  if (channelSignature.length !== CHANNEL_SIGNATURE_LEN) {
    throw new Error("channel signature must be 64 bytes");
  }
  const signatureBase58 = base58Encode(channelSignature);
  const found = await client.transaction(signatureBase58);
  if (found === null) {
    throw new Error(`channel has no transaction ${signatureBase58}`);
  }
  if (found.err !== null) {
    throw new Error(`channel transaction ${signatureBase58} failed: ${JSON.stringify(found.err)}`);
  }
  return readDisclosureTransaction(found.raw, channelSignature);
}

export function readDisclosureTransaction(
  raw: Uint8Array,
  channelSignature: Uint8Array,
): FetchedDisclosure {
  let tx: Transaction;
  try {
    tx = Transaction.from(raw);
  } catch {
    throw new Error("channel transaction is not a legacy Solana transaction");
  }
  const first = tx.signatures[0];
  if (
    tx.signatures.length !== 1 ||
    first === undefined ||
    first.signature === null ||
    !sameBytes(first.signature, channelSignature)
  ) {
    throw new Error("channel returned a transaction with a different signature");
  }
  if (!tx.verifySignatures()) {
    throw new Error("channel transaction signature does not verify");
  }
  if (tx.instructions.length !== 1 || !tx.instructions[0].programId.equals(MEMO_PROGRAM_ID)) {
    throw new Error("channel transaction is not a single memo");
  }
  const memo = Buffer.from(tx.instructions[0].data).toString("utf8");
  return { signer: first.publicKey, memo, disclosure: decodeDisclosure(memo) };
}

export interface ChannelAudit {
  signer: string;
  canonical: string;
  salt: string;
  recomputed: string;
  onChain: string;
  signerMatches: boolean;
  bondMatches: boolean;
  periodMatches: boolean;
  commitmentMatches: boolean;
  match: boolean;
}

/** Compare a fetched disclosure with one `KpiReport` slot. */
export function auditDisclosure(options: {
  fetched: FetchedDisclosure;
  bond: PublicKey;
  periodIndex: number;
  slotVerifier: PublicKey;
  onChainCommitment: Uint8Array;
}): ChannelAudit {
  const { fetched } = options;
  const { canonical, commitment } = commitDocument(
    fetched.disclosure.document,
    Buffer.from(fetched.disclosure.salt),
  );
  const signerMatches = fetched.signer.toBase58() === options.slotVerifier.toBase58();
  const bondMatches = fetched.disclosure.bond === options.bond.toBase58();
  const periodMatches = fetched.disclosure.periodIndex === options.periodIndex;
  const commitmentMatches = sameBytes(commitment, options.onChainCommitment);
  return {
    signer: fetched.signer.toBase58(),
    canonical,
    salt: toHex(fetched.disclosure.salt),
    recomputed: toHex(commitment),
    onChain: toHex(options.onChainCommitment),
    signerMatches,
    bondMatches,
    periodMatches,
    commitmentMatches,
    match: signerMatches && bondMatches && periodMatches && commitmentMatches,
  };
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58Encode(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) {
    zeros += 1;
  }
  const digits: number[] = [];
  for (let at = zeros; at < bytes.length; at += 1) {
    let carry = bytes[at];
    for (let i = 0; i < digits.length; i += 1) {
      carry += digits[i] << 8;
      digits[i] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let out = "1".repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    out += BASE58[digits[i]];
  }
  return out;
}

export function base58Decode(text: string): Uint8Array {
  let zeros = 0;
  while (zeros < text.length && text[zeros] === "1") {
    zeros += 1;
  }
  const bytes: number[] = [];
  for (let at = zeros; at < text.length; at += 1) {
    const value = BASE58.indexOf(text[at]);
    if (value === -1) {
      throw new Error("not base58");
    }
    let carry = value;
    for (let i = 0; i < bytes.length; i += 1) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const out = new Uint8Array(zeros + bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    out[zeros + i] = bytes[bytes.length - 1 - i];
  }
  return out;
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(Buffer.from(hex, "hex"));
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
