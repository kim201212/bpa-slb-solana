import { Connection } from "@solana/web3.js";

/**
 * Public devnet RPCs used after an env-provided URL. They contain no API key.
 * The env URL, when set, stays first and is never written to a log.
 */
export const PUBLIC_DEVNET_RPC_URLS = [
  "https://api.devnet.solana.com",
  "https://rpc.ankr.com/solana_devnet",
] as const;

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
  "getLatestBlockhash",
  "getLatestBlockhashAndContext",
  "getFeeForMessage",
  "getRecentPrioritizationFees",
  "getSlot",
  "getBlockHeight",
  "getEpochInfo",
  "getVersion",
  "getSignatureStatuses",
  "getSignatureStatus",
  "getTransaction",
  "getParsedAccountInfo",
  "getParsedTransaction",
  "confirmTransaction",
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

export function isRetryableRpcError(err: unknown): boolean {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  if (/\b429\b/.test(text) || /too many requests/i.test(text)) {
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
export function publicRpcError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const logs = err instanceof Error ? ((err as Error & { logs?: string[] }).logs ?? []) : [];
  const tail = logs.slice(-6).join("\n");
  const raw = tail === "" ? message : `${message}\n${tail}`;
  return raw
    .replace(/https?:\/\/\S+/gi, "[rpc]")
    .replace(/wss?:\/\/\S+/gi, "[rpc]")
    .replace(/api[-_]?key=[^\s&]+/gi, "[redacted]");
}

/**
 * Try each reader up to three times. 429 and network errors wait 200ms, then
 * 400ms, and then the next reader. Any other error stops immediately.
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

type RpcMethod = (...args: unknown[]) => Promise<unknown>;

/** A connection whose reads retry and then try the next URL. Sends stay on the first URL. */
export function resilientConnection(urls: readonly string[]): Connection {
  const pool = urls.map((url) => new Connection(url, "confirmed"));
  const primary = pool[0];
  return new Proxy(primary, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && READ_METHODS.has(prop)) {
        return (...args: unknown[]) =>
          readWithFallback(
            pool.map((connection) => () => callMethod(connection, prop, args)),
          );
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
