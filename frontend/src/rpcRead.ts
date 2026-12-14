import { Connection } from "@solana/web3.js";

/**
 * Public devnet RPCs used after an env-provided URL. They contain no API key.
 * The env URL, when set, stays first and is never written to a log.
 */
export const PUBLIC_DEVNET_RPC_URLS = [
  "https://api.devnet.solana.com",
  "https://solana-devnet.api.onfinality.io/public",
] as const;

/** Transaction sends: five tries, then 0.5s, 1s, 2s, and 4s. Any error is tried again. */
export const RPC_SEND_ATTEMPTS = 5;
export const RPC_SEND_BACKOFF_MS = [500, 1000, 2000, 4000] as const;

const READ_METHODS = new Set<string>([
  "getAccountInfo",
  "getAccountInfoAndContext",
  "getMultipleAccountsInfo",
  "getMultipleAccountsInfoAndContext",
  "getProgramAccounts",
  "getParsedProgramAccounts",
  "getBalance",
  "getBalanceAndContext",
  "getMinimumBalanceForRentExemption",
  "getFeeForMessage",
  "getRecentPrioritizationFees",
  "getSlot",
  "getBlockHeight",
  "getEpochInfo",
  "getVersion",
  "getTransaction",
  "getParsedAccountInfo",
  "getParsedTransaction",
]);

/** Blockhash, send, and confirm. These retry any error and rotate endpoints. */
const TX_METHODS = new Set<string>([
  "getLatestBlockhash",
  "getLatestBlockhashAndContext",
  "sendRawTransaction",
  "sendTransaction",
  "confirmTransaction",
  "getSignatureStatuses",
  "getSignatureStatus",
]);

export function readRpcUrls(configured: string): string[] {
  if (isLoopback(configured)) {
    return [configured];
  }
  const urls = [configured];
  for (const url of PUBLIC_DEVNET_RPC_URLS) {
    if (!urls.includes(url)) {
      urls.push(url);
    }
  }
  return urls;
}

function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

/**
 * A JSON-RPC error object, including `{ id: null }`, which web3.js rejects
 * as a struct error instead of reading `error`.
 */
export function isJsonRpcErrorBody(value: unknown): boolean {
  if (value === null || typeof value !== "object" || !("error" in value)) {
    return false;
  }
  const error = (value as { error: unknown }).error;
  return error !== null && typeof error === "object" && ("code" in error || "message" in error);
}

export function isRetryableRpcError(err: unknown): boolean {
  if (isJsonRpcErrorBody(err)) {
    return true;
  }
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  if (/\b429\b/.test(text) || /too many requests/i.test(text)) {
    return true;
  }
  if (/unauthorized|api key/i.test(text)) {
    return true;
  }
  // web3.js throws this when the body is neither a result nor an error it accepts.
  if (/union of|\[object Object\]/.test(text)) {
    return true;
  }
  if (/\b5\d\d\b/.test(text) || /bad gateway|service unavailable|gateway timeout/i.test(text)) {
    return true;
  }
  return /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|failed to fetch|network error|socket hang up/i.test(
    text,
  );
}

/**
 * The text `errorText` already showed (the message, then the last six logs),
 * with URLs and query secrets removed so a rate-limit message can be shown.
 */
function rpcFailureText(err: unknown): string {
  if (isJsonRpcErrorBody(err)) {
    const message = (err as { error: { message?: unknown } }).error.message;
    if (typeof message === "string" && message !== "") {
      return message;
    }
    return "json-rpc error";
  }
  return err instanceof Error ? err.message : String(err);
}

export function publicRpcError(err: unknown): string {
  const message = rpcFailureText(err);
  const logs = err instanceof Error ? ((err as Error & { logs?: string[] }).logs ?? []) : [];
  const tail = logs.slice(-6).join("\n");
  const raw = tail === "" ? message : `${message}\n${tail}`;
  return raw
    .replace(/https?:\/\/\S+/gi, "[rpc]")
    .replace(/wss?:\/\/\S+/gi, "[rpc]")
    .replace(/api[-_]?key=[^\s&]+/gi, "[redacted]");
}

/**
 * Try each reader up to three times. Rate limits, network errors, JSON-RPC
 * errors, and unauthorized bodies wait 200ms, then 400ms, and then the next
 * reader. Any other error stops immediately.
 */
export async function readWithFallback<T>(
  readers: readonly (() => Promise<T>)[],
  sleep: (ms: number) => Promise<void> = delay,
): Promise<T> {
  let last: unknown;
  for (const read of readers) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await read();
      } catch (err) {
        last = err;
        if (!isRetryableRpcError(err)) {
          throw new Error(publicRpcError(err));
        }
        if (attempt < 2) {
          await sleep(200 * 2 ** attempt);
        }
      }
    }
  }
  throw new Error(last === undefined ? "rpc read failed" : publicRpcError(last));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Five attempts. Every failure, including a struct error from a null-id body,
 * waits and the next attempt uses the next caller. Callers are the RPC pool,
 * so this rotates endpoints. Re-sending the same signed bytes is the caller's job.
 */
export async function withRpcRetry<T>(
  calls: readonly (() => Promise<T>)[],
  sleep: (ms: number) => Promise<void> = delay,
): Promise<T> {
  if (calls.length === 0) {
    throw new Error("rpc retry has no endpoint");
  }
  let last: unknown;
  for (let attempt = 0; attempt < RPC_SEND_ATTEMPTS; attempt += 1) {
    try {
      return await calls[attempt % calls.length]();
    } catch (err) {
      last = err;
      if (attempt < RPC_SEND_ATTEMPTS - 1) {
        await sleep(RPC_SEND_BACKOFF_MS[Math.min(attempt, RPC_SEND_BACKOFF_MS.length - 1)]);
      }
    }
  }
  throw new Error(last === undefined ? "rpc send failed" : publicRpcError(last));
}

export type SignatureOutcome = "absent" | "landed" | "rejected" | "unchecked";

/** `null` is not on the cluster. `undefined` means the status read itself failed. */
export function judgeSignature(status: { err: unknown } | null | undefined): SignatureOutcome {
  if (status === undefined) {
    return "unchecked";
  }
  if (status === null) {
    return "absent";
  }
  if (status.err) {
    return "rejected";
  }
  return "landed";
}

/**
 * A new blockhash is a new transaction. That is safe only when the previous
 * signature is known not to have landed. An unknown status might still land.
 */
export function maySignFreshBlockhash(outcome: SignatureOutcome): boolean {
  return outcome === "absent" || outcome === "rejected";
}

/** Host only. A keyed URL keeps its path and query out of the page. */
export function rpcHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "rpc";
  }
}

type RpcMethod = (...args: unknown[]) => Promise<unknown>;

/** Reads retry rate limits and bad RPC bodies. Blockhash, send, and confirm retry any error and rotate. */
export function resilientConnection(urls: readonly string[]): Connection {
  const pool = urls.map((url) => new Connection(url, "confirmed"));
  const primary = pool[0];
  return new Proxy(primary, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && (TX_METHODS.has(prop) || READ_METHODS.has(prop))) {
        const run = TX_METHODS.has(prop) ? withRpcRetry : readWithFallback;
        return (...args: unknown[]) => run(pool.map((connection) => () => callMethod(connection, prop, args)));
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value === "function") {
        return (value as RpcMethod).bind(target);
      }
      return value;
    },
  });
}

function callMethod(connection: Connection, method: string, args: unknown[]): Promise<unknown> {
  const fn = (connection as unknown as Record<string, RpcMethod>)[method];
  return fn.apply(connection, args);
}

/**
 * A failed read keeps the previous snapshot and marks it stale. The first
 * failure, with nothing stored yet, stays empty.
 */
export function keepSnapshot<T>(
  previous: T | null,
  failed: boolean,
  next: T | null,
): { snapshot: T | null; stale: boolean } {
  if (!failed) {
    return { snapshot: next, stale: false };
  }
  if (previous !== null) {
    return { snapshot: previous, stale: true };
  }
  return { snapshot: null, stale: false };
}
