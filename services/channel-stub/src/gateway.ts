// In-memory stand-in for a Solana Private Channels gateway. A FAKE.
//
// It answers the handful of JSON-RPC methods `services/verifier` uses, with
// the rules read from solana-foundation/solana-private-channels at d1953d0
// (docs/RPC_COMPATIBILITY_ANALYSIS.md, docs/CORE.md, gateway/src/auth.rs):
//
// - `sendTransaction` takes base64 only, runs no preflight, and refuses a
//   program outside the allowlist with -32602. This stub admits Memo only.
// - A transaction that fails signature verification is dropped without an
//   error. The caller gets a signature that never lands.
// - With auth on, `getTransaction` is operator-only: 401 / -32001 with no
//   token, 403 / -32003 for a `user` token.
// - Everything else is -32601.
//
// It keeps transactions in a Map. It is not the channel: no Postgres, no
// sequencer, no escrow. It exists so tests, `npm run demo`, the Vite dev
// server, and the static demo page exercise the same client code without
// Docker. The page imports this file and calls `handle` in the browser.
//
// No Node-only import here, so the Vite config can bundle this file.

import { Keypair, Transaction } from "@solana/web3.js";
import {
  CHANNEL_MAX_TRANSACTION_BYTES,
  MEMO_PROGRAM_ID,
  base58Decode,
  base58Encode,
} from "../../verifier/src/channel";

export type StubRole = "operator" | "user";

export interface StubOptions {
  /**
   * Bearer token to role. Omitted means auth is off and every method is open,
   * which is how the real gateway runs without `JWT_PUBLIC_KEY`.
   */
  tokens?: Record<string, StubRole>;
}

interface Stored {
  slot: number;
  raw: Buffer;
}

export interface StubReply {
  status: number;
  body: unknown;
}

const ALLOWLIST_MESSAGE =
  "Only Token-2022 (classic token instructions), ATA, Memo, Withdraw, and Swap program transactions are accepted";

export class ChannelStub {
  private readonly transactions = new Map<string, Stored>();
  private readonly blockhashes: string[] = [];
  private slot = 1;

  constructor(private readonly options: StubOptions = {}) {}

  /** One JSON-RPC request. `authorization` is the raw header value. */
  handle(request: unknown, authorization?: string): StubReply {
    const call = (request ?? {}) as { id?: unknown; method?: unknown; params?: unknown };
    const id = call.id ?? null;
    if (typeof call.method !== "string") {
      return fail(400, id, -32600, "Invalid request");
    }
    const params = Array.isArray(call.params) ? call.params : [];
    this.slot += 1;
    switch (call.method) {
      case "getLatestBlockhash":
        return ok(id, {
          context: { slot: this.slot },
          value: { blockhash: this.newBlockhash(), lastValidBlockHeight: this.slot + 149 },
        });
      case "getSlot":
      case "getBlockHeight":
        return ok(id, this.slot);
      case "sendTransaction":
        return this.send(id, params);
      case "getSignatureStatuses":
        return this.statuses(id, params);
      case "getTransaction":
        return this.transaction(id, params, authorization);
      default:
        return fail(200, id, -32601, "Method not found");
    }
  }

  private send(id: unknown, params: unknown[]): StubReply {
    if (typeof params[0] !== "string") {
      return fail(200, id, -32602, "Invalid base64 encoding");
    }
    const raw = Buffer.from(params[0], "base64");
    if (raw.length === 0 || raw.toString("base64") !== params[0]) {
      return fail(200, id, -32602, "Invalid base64 encoding");
    }
    if (raw.length > CHANNEL_MAX_TRANSACTION_BYTES) {
      return fail(200, id, -32602, "Transaction too large");
    }
    let tx: Transaction;
    try {
      tx = Transaction.from(raw);
    } catch {
      return fail(200, id, -32602, "Failed to deserialize transaction");
    }
    if (tx.instructions.length === 0 || tx.signature === null) {
      return fail(200, id, -32602, "Failed to deserialize transaction");
    }
    for (const instruction of tx.instructions) {
      if (!instruction.programId.equals(MEMO_PROGRAM_ID)) {
        return fail(200, id, -32602, ALLOWLIST_MESSAGE);
      }
    }
    const signature = base58Encode(tx.signature);
    const live =
      tx.recentBlockhash !== undefined && this.blockhashes.includes(tx.recentBlockhash);
    // Dropped without an error, as the write node does after SigVerify.
    if (live && tx.verifySignatures() && !this.transactions.has(signature)) {
      this.transactions.set(signature, { slot: this.slot, raw });
    }
    return ok(id, signature);
  }

  private statuses(id: unknown, params: unknown[]): StubReply {
    const signatures = params[0];
    if (!Array.isArray(signatures) || signatures.length > 256) {
      return fail(200, id, -32602, "Invalid params");
    }
    const value = [];
    for (const signature of signatures) {
      if (!isSignature(signature)) {
        return fail(200, id, -32602, "Invalid signature");
      }
      const stored = this.transactions.get(signature);
      value.push(
        stored === undefined
          ? null
          : {
              slot: stored.slot,
              confirmations: null,
              err: null,
              status: { Ok: null },
              confirmationStatus: "finalized",
            },
      );
    }
    return ok(id, { context: { slot: this.slot }, value });
  }

  private transaction(id: unknown, params: unknown[], authorization?: string): StubReply {
    if (this.options.tokens !== undefined) {
      const role = this.role(authorization);
      if (role === null) {
        return fail(401, id, -32001, "Authentication required");
      }
      if (role !== "operator") {
        return fail(403, id, -32003, "Operator role required");
      }
    }
    const signature = params[0];
    if (!isSignature(signature)) {
      return fail(200, id, -32602, "Invalid signature");
    }
    const config = (params[1] ?? {}) as { encoding?: unknown };
    if (config.encoding !== "base64") {
      return fail(200, id, -32602, "this stub serves getTransaction in base64 only");
    }
    const stored = this.transactions.get(signature);
    if (stored === undefined) {
      return ok(id, null);
    }
    return ok(id, {
      slot: stored.slot,
      blockTime: null,
      version: "legacy",
      transaction: [stored.raw.toString("base64"), "base64"],
      // The channel records no logs.
      meta: { err: null, fee: 0, logMessages: null, status: { Ok: null } },
    });
  }

  private role(authorization?: string): StubRole | null {
    const tokens = this.options.tokens ?? {};
    const match = /^Bearer (.+)$/.exec(authorization ?? "");
    if (match === null || !Object.prototype.hasOwnProperty.call(tokens, match[1])) {
      return null;
    }
    return tokens[match[1]];
  }

  private newBlockhash(): string {
    // 32 random bytes in base58. A fresh public key is exactly that.
    const blockhash = Keypair.generate().publicKey.toBase58();
    this.blockhashes.push(blockhash);
    if (this.blockhashes.length > 150) {
      this.blockhashes.shift();
    }
    return blockhash;
  }
}

function isSignature(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  try {
    return base58Decode(value).length === 64;
  } catch {
    return false;
  }
}

function ok(id: unknown, result: unknown): StubReply {
  return { status: 200, body: { jsonrpc: "2.0", id, result } };
}

function fail(status: number, id: unknown, code: number, message: string): StubReply {
  return { status, body: { jsonrpc: "2.0", id, error: { code, message } } };
}
