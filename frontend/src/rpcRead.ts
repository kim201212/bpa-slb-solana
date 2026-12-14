import { Connection } from "@solana/web3.js";

/**
 * Public devnet RPCs used after an env-provided URL. They contain no API key.
 * The env URL, when set, stays first and is never written to a log.
 */
export const PUBLIC_DEVNET_RPC_URLS = [
  "https://api.devnet.solana.com",
  "https://solana-devnet.api.onfinality.io/public",
] as const;

/** Genesis hash of Solana devnet. Any other hash is a different cluster. */
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

/** Transaction sends: five tries, then 0.5s, 1s, 2s, and 4s. Any error is tried again. */
export const RPC_SEND_ATTEMPTS = 5;
export const RPC_SEND_BACKOFF_MS = [500, 1000, 2000, 4000] as const;

const READ_METHODS = new Set<string>([
  "getAccountInfoAndContext",
  "getMultipleAccountsInfo",
  "getMultipleAccountsInfoAndContext",
  "getProgramAccounts",
  "getParsedProgramAccounts",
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

/**
 * How many times one endpoint may refetch a blockhash and sign again, and the
 * short waits between those tries. The next URL is a new connection.
 */
export const FRESH_BLOCKHASH_ATTEMPTS = 3;
export const FRESH_BLOCKHASH_BACKOFF_MS = [200, 400] as const;

/** RPC-node resubmits. Finite, so a stuck forward returns and a fresh blockhash can be signed. */
export const SEND_MAX_RETRIES = 2;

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

export interface DevnetRpcChoice {
  urls: string[];
  /** Host of the configured primary when its genesis is not devnet. Never a full URL. */
  droppedPrimaryHost: string | null;
}

/**
 * Keep loopback and URLs whose genesis is devnet. A failed probe stays: it is
 * not proof of another cluster. A primary on another cluster is dropped and
 * named by host only.
 */
export async function selectDevnetRpcUrls(
  urls: readonly string[],
  genesisOf: (url: string) => Promise<string>,
): Promise<DevnetRpcChoice> {
  const found = await Promise.all(
    urls.map(async (url) => {
      if (isLoopback(url)) {
        return "loopback";
      }
      try {
        return await genesisOf(url);
      } catch {
        return "unknown";
      }
    }),
  );
  const kept: string[] = [];
  let droppedPrimaryHost: string | null = null;
  urls.forEach((url, index) => {
    const genesis = found[index];
    if (genesis === "loopback" || genesis === "unknown" || genesis === DEVNET_GENESIS_HASH) {
      kept.push(url);
      return;
    }
    if (index === 0) {
      droppedPrimaryHost = rpcHost(url);
    }
  });
  return { urls: kept, droppedPrimaryHost };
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
 * waits and the next attempt uses the next caller. Re-sending the same signed
 * bytes is the caller's job. A blockhash send does not use this: the blockhash
 * has to be fetched again on the connection that sends.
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

const HALT_SEND = Symbol("haltSend");

/** The previous signature might still land. Do not sign another blockhash. */
export function haltSend(err: Error): Error {
  (err as Error & { [HALT_SEND]?: true })[HALT_SEND] = true;
  return err;
}

export function isHaltSend(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { [HALT_SEND]?: true })[HALT_SEND] === true;
}

/**
 * Simulation or confirmation lost the blockhash. The signed bytes are done:
 * the next try needs a blockhash from the connection that will send them.
 */
export function isBlockhashRetryable(err: unknown): boolean {
  const logs = err instanceof Error ? ((err as Error & { logs?: string[] }).logs ?? []).join("\n") : "";
  const text = `${err instanceof Error ? err.name : ""} ${rpcFailureText(err)}\n${logs}`;
  return /blockhash not found|blockhashnotfound|block height exceeded|blockhash expired|transactionexpiredblockheightexceeded/i.test(
    text,
  );
}

function asPublicError(err: unknown): Error {
  const message = publicRpcError(err);
  const text = message === "" ? "rpc send failed" : message;
  if (err instanceof Error && err.message === text) {
    return err;
  }
  const wrapped = new Error(text);
  if (!(err instanceof Error)) {
    return wrapped;
  }
  const signature = (err as Error & { attemptedSignature?: unknown }).attemptedSignature;
  if (typeof signature === "string" && signature !== "") {
    (wrapped as Error & { attemptedSignature: string }).attemptedSignature = signature;
  }
  if (isHaltSend(err)) {
    haltSend(wrapped);
  }
  return wrapped;
}

/**
 * Try each endpoint a few times. The callback fetches the blockhash and sends
 * on that same URL. A missing blockhash, an expired block height, or a flaky
 * RPC body waits a short time and runs the callback again. Any other error stops.
 */
export async function sendWithFreshBlockhash<T>(
  endpoints: readonly string[],
  attempt: (url: string) => Promise<T>,
  sleep: (ms: number) => Promise<void> = delay,
): Promise<T> {
  if (endpoints.length === 0) {
    throw new Error("rpc send has no endpoint");
  }
  let last: unknown;
  for (let endpointIndex = 0; endpointIndex < endpoints.length; endpointIndex += 1) {
    const url = endpoints[endpointIndex];
    for (let attemptIndex = 0; attemptIndex < FRESH_BLOCKHASH_ATTEMPTS; attemptIndex += 1) {
      try {
        return await attempt(url);
      } catch (err) {
        last = err;
        const retry = isBlockhashRetryable(err) || isRetryableRpcError(err);
        if (isHaltSend(err) || !retry) {
          throw asPublicError(err);
        }
        const moreHere = attemptIndex < FRESH_BLOCKHASH_ATTEMPTS - 1;
        const moreEndpoints = endpointIndex < endpoints.length - 1;
        if (!moreHere && !moreEndpoints) {
          break;
        }
        const pause = moreHere
          ? FRESH_BLOCKHASH_BACKOFF_MS[Math.min(attemptIndex, FRESH_BLOCKHASH_BACKOFF_MS.length - 1)]
          : FRESH_BLOCKHASH_BACKOFF_MS[0];
        await sleep(pause);
      }
    }
  }
  throw asPublicError(last);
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

/** Host only. A keyed URL keeps its userinfo, path, and query out of the page. */
export function rpcHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "rpc";
  }
}

type SigStatus = { err: unknown } | null | undefined;

/**
 * One node reporting the signature beats every node that has not seen it.
 * An error is not proof of absence, so it blocks a fresh signature.
 */
export function mergeSignatureOutcomes(outcomes: readonly SignatureOutcome[]): SignatureOutcome {
  if (outcomes.includes("landed")) {
    return "landed";
  }
  if (outcomes.includes("rejected")) {
    return "rejected";
  }
  if (outcomes.length === 0 || outcomes.includes("unchecked")) {
    return "unchecked";
  }
  return "absent";
}

/** Same rule as `mergeSignatureOutcomes`, keeping a real status object when one exists. */
export function mergeSignatureStatuses(statuses: readonly SigStatus[]): SigStatus {
  const merged = mergeSignatureOutcomes(statuses.map((status) => judgeSignature(status)));
  if (merged === "landed") {
    return statuses.find((status) => status != null && !status.err) ?? { err: null };
  }
  if (merged === "rejected") {
    return statuses.find((status) => status != null && Boolean(status.err)) ?? { err: true };
  }
  if (merged === "absent") {
    return null;
  }
  return undefined;
}

function statusPage(value: unknown): { context?: { slot: number }; value: readonly SigStatus[] } | null {
  if (value === null || typeof value !== "object" || !("value" in value)) {
    return null;
  }
  const page = value as { context?: { slot?: unknown }; value: unknown };
  if (!Array.isArray(page.value)) {
    return null;
  }
  const slot = page.context !== undefined && typeof page.context.slot === "number" ? page.context.slot : undefined;
  return {
    context: slot === undefined ? undefined : { slot },
    value: page.value as readonly SigStatus[],
  };
}

/**
 * Ask every endpoint. The first `{ value: [null] }` is not the answer: that
 * node may simply not have seen a signature another node already confirmed.
 */
export async function signatureStatusesAcross(
  count: number,
  readers: readonly (() => Promise<unknown>)[],
): Promise<{ context: { slot: number }; value: SigStatus[] }> {
  const settled = await Promise.all(
    readers.map(async (read) => {
      try {
        return statusPage(await read());
      } catch {
        return null;
      }
    }),
  );
  const value = Array.from({ length: count }, (_, index) =>
    mergeSignatureStatuses(settled.map((result) => (result === null ? undefined : result.value[index]))),
  );
  const slot = settled.find((result) => result !== null)?.context?.slot ?? 0;
  return { context: { slot }, value };
}

/**
 * A missing account is a successful read. Ask the next endpoint before
 * treating that as proof, so a resume does not repeat a step that already landed.
 * A present account returns immediately and does not call the rest.
 */
export async function accountInfoAcross(
  readers: readonly (() => Promise<unknown>)[],
  sleep: (ms: number) => Promise<void> = delay,
): Promise<unknown> {
  if (readers.length === 0) {
    throw new Error("rpc read has no endpoint");
  }
  let sawNull = false;
  let last: unknown;
  for (const read of readers) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const value = await read();
        if (value !== null && value !== undefined) {
          return value;
        }
        sawNull = true;
        break;
      } catch (err) {
        last = err;
        if (!isRetryableRpcError(err)) {
          if (!sawNull) {
            throw new Error(publicRpcError(err));
          }
          break;
        }
        if (attempt < 2) {
          await sleep(200 * 2 ** attempt);
        }
      }
    }
  }
  if (sawNull) {
    return null;
  }
  throw new Error(last === undefined ? "rpc read failed" : publicRpcError(last));
}

/** Highest balance any endpoint currently reports. A stale low reading must not send the top-up twice. */
export async function maxBalanceAcross(
  readers: readonly (() => Promise<unknown>)[],
  sleep: (ms: number) => Promise<void> = delay,
): Promise<number> {
  if (readers.length === 0) {
    throw new Error("rpc read has no endpoint");
  }
  const readings = await Promise.all(readers.map((read) => balanceReading(read, sleep)));
  const balances = readings.flatMap((reading) => (reading.balance === undefined ? [] : [reading.balance]));
  if (balances.length === 0) {
    throw new Error(readings[0]?.error === undefined ? "rpc read failed" : publicRpcError(readings[0].error));
  }
  return Math.max(...balances);
}

async function balanceReading(
  read: () => Promise<unknown>,
  sleep: (ms: number) => Promise<void>,
): Promise<{ balance?: number; error?: unknown }> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const value = await read();
      return typeof value === "number" ? { balance: value } : { error: new Error("rpc read failed") };
    } catch (err) {
      last = err;
      if (!isRetryableRpcError(err) || attempt === 2) {
        return { error: err };
      }
      await sleep(200 * 2 ** attempt);
    }
  }
  return { error: last };
}

type RpcMethod = (...args: unknown[]) => Promise<unknown>;

/**
 * Reads retry rate limits and bad RPC bodies. Blockhash, send, and confirm are
 * not rotated here: a blockhash from one node is not valid on another.
 * `sendWithFreshBlockhash` fetches and sends on one connection.
 */
export function resilientConnection(urls: readonly string[]): Connection {
  const pool = urls.map((url) => new Connection(url, "confirmed"));
  const primary = pool[0];
  return new Proxy(primary, {
    get(target, prop, receiver) {
      if (prop === "getSignatureStatuses") {
        return (...args: unknown[]) => {
          const signatures = Array.isArray(args[0]) ? args[0] : [];
          return signatureStatusesAcross(
            signatures.length,
            pool.map((connection) => () => callMethod(connection, prop, args)),
          );
        };
      }
      if (prop === "getAccountInfo") {
        return (...args: unknown[]) =>
          accountInfoAcross(pool.map((connection) => () => callMethod(connection, prop, args)));
      }
      if (prop === "getBalance") {
        return (...args: unknown[]) =>
          maxBalanceAcross(pool.map((connection) => () => callMethod(connection, prop, args)));
      }
      if (typeof prop === "string" && READ_METHODS.has(prop)) {
        return (...args: unknown[]) =>
          readWithFallback(pool.map((connection) => () => callMethod(connection, prop, args)));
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
