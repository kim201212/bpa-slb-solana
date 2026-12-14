import * as fs from "fs";
import * as path from "path";
import { assert } from "chai";
import {
  DEVNET_GENESIS_HASH,
  PUBLIC_DEVNET_RPC_URLS,
  accountInfoAcross,
  FRESH_BLOCKHASH_ATTEMPTS,
  FRESH_BLOCKHASH_BACKOFF_MS,
  haltSend,
  isBlockhashRetryable,
  isRetryableRpcError,
  judgeSignature,
  keepSnapshot,
  maxBalanceAcross,
  maySignFreshBlockhash,
  mergeSignatureOutcomes,
  publicRpcError,
  readRpcUrls,
  selectDevnetRpcUrls,
  readWithFallback,
  rpcHost,
  SEND_MAX_RETRIES,
  sendWithFreshBlockhash,
  signatureStatusesAcross,
  withRpcRetry,
} from "../frontend/src/rpcRead";

/** The body Ankr returned: HTTP 200, JSON-RPC error, `id: null`. web3.js cannot parse it. */
const NULL_ID_BODY = {
  jsonrpc: "2.0",
  error: {
    code: -32000,
    message: "Unauthorized: You must authenticate your request with an API key",
  },
  id: null,
};

const STRUCT_ERROR =
  "failed to get recent blockhash: PA: Expected the value to satisfy a union of `type | type`, but received: [object Object]";

const ROOT = path.join(__dirname, "..");

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

describe("devnet read fallback", () => {
  it("keeps an env url first and then the public devnet endpoints", () => {
    const configured = "https://rpc.example.test/secret-token";
    const urls = readRpcUrls(configured);
    assert.equal(urls[0], configured);
    assert.deepEqual(urls.slice(1), [...PUBLIC_DEVNET_RPC_URLS]);
    assert.equal(new Set(urls).size, urls.length);
    assert.include(PUBLIC_DEVNET_RPC_URLS, "https://api.devnet.solana.com");
    assert.notInclude([...PUBLIC_DEVNET_RPC_URLS], "https://rpc.ankr.com/solana_devnet");
    assert.include([...PUBLIC_DEVNET_RPC_URLS], "https://solana-devnet.api.onfinality.io/public");
    assert.deepEqual(readRpcUrls("http://127.0.0.1:8899"), ["http://127.0.0.1:8899"]);
    assert.deepEqual(readRpcUrls("http://localhost:8899"), ["http://localhost:8899"]);
    const publicFirst = readRpcUrls("https://api.devnet.solana.com");
    assert.equal(publicFirst[0], "https://api.devnet.solana.com");
    assert.equal(publicFirst.filter((url) => url === "https://api.devnet.solana.com").length, 1);
    assert.notInclude(publicFirst, "https://rpc.ankr.com/solana_devnet");
    assert.include(publicFirst, "https://solana-devnet.api.onfinality.io/public");
  });

  it("retries a 429 and a network error on the same endpoint", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const value = await readWithFallback(
      [
        async () => {
          calls += 1;
          if (calls === 1) {
            throw new Error("429 Too Many Requests");
          }
          if (calls === 2) {
            throw new Error("fetch failed");
          }
          return "ok";
        },
      ],
      async (ms) => {
        sleeps.push(ms);
      },
    );
    assert.equal(value, "ok");
    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [200, 400]);
  });

  it("tries the next endpoint after retryable failures and stops on other errors", async () => {
    const order: string[] = [];
    const value = await readWithFallback(
      [
        async () => {
          order.push("primary");
          throw new Error("429 Too Many Requests");
        },
        async () => {
          order.push("fallback");
          return "fallback-ok";
        },
      ],
      async () => {},
    );
    assert.deepEqual(order, ["primary", "primary", "primary", "fallback"]);
    assert.equal(value, "fallback-ok");

    const stopped: string[] = [];
    try {
      await readWithFallback(
        [
          async () => {
            stopped.push("primary");
            throw new Error("account decode failed at https://rpc.example.test/secret-token");
          },
          async () => {
            stopped.push("fallback");
            return "no";
          },
        ],
        async () => {},
      );
      assert.fail("expected a non-retryable error");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      assert.deepEqual(stopped, ["primary"]);
      assert.include(message, "account decode failed");
      assert.notInclude(message, "secret-token");
      assert.notInclude(message, "https://");
    }
  });

  it("strips urls from an error the page can show", () => {
    const text = publicRpcError(new Error("429 from https://rpc.example.test/secret-token?api-key=hidden"));
    assert.notInclude(text, "secret-token");
    assert.notInclude(text, "hidden");
    assert.notInclude(text, "https://");
    assert.match(text, /429/);

    const logged = new Error("Account not found");
    (logged as Error & { logs?: string[] }).logs = [
      "Program log: left",
      "Program log: https://rpc.example.test/secret-token",
    ];
    const withLogs = publicRpcError(logged);
    assert.equal(withLogs, "Account not found\nProgram log: left\nProgram log: [rpc]");
    assert.notInclude(withLogs, "secret-token");
  });

  it("retries a json-rpc error whose id is null, then the next endpoint", async () => {
    assert.isTrue(isRetryableRpcError(NULL_ID_BODY));
    assert.isTrue(isRetryableRpcError(new Error(STRUCT_ERROR)));
    const order: string[] = [];
    const value = await readWithFallback(
      [
        async () => {
          order.push("primary");
          throw NULL_ID_BODY;
        },
        async () => {
          order.push("fallback");
          return "ok";
        },
      ],
      async () => {},
    );
    assert.equal(value, "ok");
    assert.deepEqual(order, ["primary", "primary", "primary", "fallback"]);
    const shown = publicRpcError(NULL_ID_BODY);
    assert.include(shown, "Unauthorized");
    assert.notInclude(shown, "https://");
  });

  it("retries a blockhash struct error twice and then returns the blockhash", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const connection = {
      async getLatestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }> {
        calls += 1;
        if (calls <= 2) {
          throw new Error(STRUCT_ERROR);
        }
        return { blockhash: "ok", lastValidBlockHeight: 9 };
      },
    };
    const value = await withRpcRetry([() => connection.getLatestBlockhash()], async (ms) => {
      sleeps.push(ms);
    });
    assert.deepEqual(value, { blockhash: "ok", lastValidBlockHeight: 9 });
    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [500, 1000]);
  });

  it("rotates endpoints between transaction attempts, including a null-id body", async () => {
    const order: string[] = [];
    let fallbacks = 0;
    const value = await withRpcRetry(
      [
        async () => {
          order.push("primary");
          throw new Error(STRUCT_ERROR);
        },
        async () => {
          order.push("fallback");
          fallbacks += 1;
          if (fallbacks === 1) {
            throw NULL_ID_BODY;
          }
          return "sent";
        },
      ],
      async () => {},
    );
    assert.equal(value, "sent");
    assert.deepEqual(order, ["primary", "fallback", "primary", "fallback"]);
  });

  it("does not sign a fresh blockhash when the old signature may have landed", () => {
    assert.equal(judgeSignature(null), "absent");
    assert.equal(judgeSignature(undefined), "unchecked");
    assert.equal(judgeSignature({ err: null }), "landed");
    assert.equal(judgeSignature({ err: { InstructionError: [0, "Custom"] } }), "rejected");
    assert.isTrue(maySignFreshBlockhash("absent"));
    assert.isTrue(maySignFreshBlockhash("rejected"));
    assert.isFalse(maySignFreshBlockhash("landed"));
    assert.isFalse(maySignFreshBlockhash("unchecked"));
  });

  it("shows the rpc host and not the path or the key", () => {
    const host = rpcHost("https://rpc.example.test/v2/secret-token?api-key=hidden");
    assert.equal(host, "rpc.example.test");
    assert.notInclude(host, "secret-token");
    assert.notInclude(host, "hidden");
    assert.equal(rpcHost("not a url"), "rpc");
    const keyed = rpcHost("https://token:secret-key@rpc.example.test/v2/path?api-key=hidden");
    assert.equal(keyed, "rpc.example.test");
    assert.notInclude(keyed, "secret-key");
    assert.notInclude(keyed, "token");
    const steps = read("frontend/src/Steps.tsx");
    assert.include(steps, "rpcHost(RPC_URL)");
    assert.notInclude(steps, "<code>{RPC_URL}</code>");
    assert.include(steps, "이 단계 다시 시도");
    const chain = read("frontend/src/chain.ts");
    assert.include(chain, "maySignFreshBlockhash");
    assert.include(chain, "STEP_PACE_MS = 400");
    assert.include(chain, "searchTransactionHistory: true");
    assert.include(chain, "return publicRpcError(err)");
    assert.include(chain, "paymentMintFor");
    const sendFn = chain.slice(chain.indexOf("async function send("), chain.indexOf("\nfunction bondPda("));
    const fetchAt = sendFn.indexOf("getLatestBlockhash");
    const signAt = sendFn.indexOf("tx.sign(");
    const checkAt = sendFn.indexOf("settledSignature", fetchAt);
    assert.isAbove(checkAt, fetchAt);
    assert.isBelow(checkAt, signAt);
    assert.include(sendFn, 'getLatestBlockhashAndContext("confirmed")');
    assert.include(sendFn, "endpoint.sendRawTransaction");
    assert.include(sendFn, "endpoint.confirmTransaction");
    assert.include(sendFn, 'preflightCommitment: "confirmed"');
    assert.include(sendFn, "maxRetries: SEND_MAX_RETRIES");
    assert.include(sendFn, "lastValidBlockHeight: latest.lastValidBlockHeight");
    assert.include(sendFn, "minContextSlot: fetched.context.slot");
    assert.include(sendFn, "sendWithFreshBlockhash(demoRpcUrls()");
    assert.equal(SEND_MAX_RETRIES, 2);
    const rpc = read("frontend/src/rpcRead.ts");
    assert.notInclude(rpc, "ankr");
    assert.include(rpc, "signatureStatusesAcross");
    assert.include(rpc, "sendWithFreshBlockhash");
    assert.include(rpc, "isBlockhashRetryable");
    assert.notInclude(rpc, "TX_METHODS");
    assert.include(rpc, "accountInfoAcross");
    assert.include(rpc, "maxBalanceAcross");
    assert.notMatch(read("frontend/src/App.tsx"), /console\.(log|debug|info|warn|error)\(/);
    assert.notMatch(steps, /console\.(log|debug|info|warn|error)\(/);
    assert.notInclude(read("frontend/src/App.tsx"), "RPC_URL");
  });

  it("does not treat one node's silence as an absent signature or a missing account", async () => {
    assert.equal(mergeSignatureOutcomes(["absent", "landed"]), "landed");
    assert.equal(mergeSignatureOutcomes(["absent", "unchecked"]), "unchecked");
    assert.equal(mergeSignatureOutcomes(["rejected", "absent"]), "rejected");
    assert.equal(mergeSignatureOutcomes(["absent", "absent"]), "absent");
    assert.isFalse(maySignFreshBlockhash("unchecked"));
    const found = await signatureStatusesAcross(1, [
      async () => ({ value: [null] }),
      async () => ({ value: [{ err: null }] }),
    ]);
    assert.equal(judgeSignature(found.value[0]), "landed");
    assert.isFalse(maySignFreshBlockhash(judgeSignature(found.value[0])));

    let skipped = 0;
    const present = await accountInfoAcross([
      async () => ({ lamports: 2 }),
      async () => {
        skipped += 1;
        return { lamports: 9 };
      },
    ]);
    assert.deepEqual(present, { lamports: 2 });
    assert.equal(skipped, 0);
    const recovered = await accountInfoAcross([async () => null, async () => ({ lamports: 4 })]);
    assert.deepEqual(recovered, { lamports: 4 });
    assert.isNull(await accountInfoAcross([async () => null, async () => null]));

    const balance = await maxBalanceAcross([
      async () => 1,
      async () => {
        throw new Error("429 from https://rpc.example.test/secret-token");
      },
      async () => 8,
    ]);
    assert.equal(balance, 8);
  });

  it("refetches a blockhash when simulation reports Blockhash not found", async () => {
    const missing =
      "Simulation failed. Message: Transaction simulation failed: Blockhash not found. Logs: []. Catch the `SendTransactionError` and call `getLogs()` on it";
    assert.isTrue(isBlockhashRetryable(new Error(missing)));
    assert.isTrue(isBlockhashRetryable(new Error("BlockhashNotFound")));
    assert.isTrue(isBlockhashRetryable(new Error("Signature has expired: block height exceeded.")));
    assert.isFalse(isBlockhashRetryable(new Error("custom program error: 0x1")));

    const sleeps: number[] = [];
    let calls = 0;
    const value = await sendWithFreshBlockhash(
      ["https://primary.example/secret-token"],
      async () => {
        calls += 1;
        if (calls < FRESH_BLOCKHASH_ATTEMPTS) {
          throw new Error(missing);
        }
        return "fresh-signature";
      },
      async (ms) => {
        sleeps.push(ms);
      },
    );
    assert.equal(value, "fresh-signature");
    assert.equal(calls, FRESH_BLOCKHASH_ATTEMPTS);
    assert.deepEqual(sleeps, [FRESH_BLOCKHASH_BACKOFF_MS[0], FRESH_BLOCKHASH_BACKOFF_MS[1]]);

    const hosts: string[] = [];
    const moved = await sendWithFreshBlockhash(
      ["https://primary.example/secret-token?api-key=hidden", "https://api.devnet.solana.com"],
      async (url) => {
        hosts.push(new URL(url).host);
        if (hosts.length <= FRESH_BLOCKHASH_ATTEMPTS) {
          throw new Error("block height exceeded");
        }
        return "fallback-signature";
      },
      async () => {},
    );
    assert.equal(moved, "fallback-signature");
    assert.deepEqual(hosts, [
      "primary.example",
      "primary.example",
      "primary.example",
      "api.devnet.solana.com",
    ]);

    let stopped = 0;
    try {
      await sendWithFreshBlockhash(
        ["https://primary.example/secret-token", "https://api.devnet.solana.com"],
        async () => {
          stopped += 1;
          throw new Error("custom program error at https://primary.example/secret-token");
        },
        async () => {},
      );
      assert.fail("expected a non-retryable send error");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      assert.equal(stopped, 1);
      assert.include(message, "custom program error");
      assert.notInclude(message, "secret-token");
      assert.notInclude(message, "https://");
    }

    let halted = 0;
    try {
      await sendWithFreshBlockhash(
        ["https://primary.example/secret-token", "https://api.devnet.solana.com"],
        async () => {
          halted += 1;
          const pending = new Error(`${missing} https://primary.example/secret-token?api-key=hidden`);
          (pending as Error & { attemptedSignature?: string }).attemptedSignature = "sig-unchecked";
          throw haltSend(pending);
        },
        async () => {},
      );
      assert.fail("expected the unchecked signature to stop the send");
    } catch (err) {
      const marked = err as Error & { attemptedSignature?: string };
      assert.equal(halted, 1);
      assert.equal(marked.attemptedSignature, "sig-unchecked");
      assert.notInclude(marked.message, "secret-token");
      assert.notInclude(marked.message, "hidden");
      assert.notInclude(marked.message, "https://");
      assert.match(marked.message, /Blockhash not found/);
    }
  });

  it("drops an rpc whose genesis is not devnet and names only the host", async () => {
    const devnet = DEVNET_GENESIS_HASH;
    const other = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
    assert.equal(devnet, "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
    const primary = "https://rpc.example.test/v2/secret-token?api-key=hidden";
    let probes = 0;
    const choice = await selectDevnetRpcUrls(
      [primary, "https://api.devnet.solana.com", "http://127.0.0.1:8899"],
      async (url) => {
        probes += 1;
        if (url === primary) {
          return other;
        }
        return devnet;
      },
    );
    assert.equal(probes, 2);
    assert.deepEqual(choice.urls, ["https://api.devnet.solana.com", "http://127.0.0.1:8899"]);
    assert.equal(choice.droppedPrimaryHost, "rpc.example.test");
    assert.notInclude(choice.droppedPrimaryHost ?? "", "secret-token");
    assert.notInclude(choice.droppedPrimaryHost ?? "", "hidden");
    assert.notInclude(choice.droppedPrimaryHost ?? "", "https://");

    const kept = await selectDevnetRpcUrls([primary], async () => devnet);
    assert.deepEqual(kept.urls, [primary]);
    assert.isNull(kept.droppedPrimaryHost);

    const unknown = await selectDevnetRpcUrls([primary], async () => {
      throw new Error(`down ${primary}`);
    });
    assert.deepEqual(unknown.urls, [primary]);
    assert.isNull(unknown.droppedPrimaryHost);

    const chain = read("frontend/src/chain.ts");
    const sendFn = chain.slice(chain.indexOf("async function send("), chain.indexOf("\nfunction bondPda("));
    const prepareAt = sendFn.indexOf("await prepareDemoRpcs()");
    const sendAt = sendFn.indexOf("sendWithFreshBlockhash(demoRpcUrls()");
    assert.isAbove(prepareAt, 0);
    assert.isBelow(prepareAt, sendAt);
    const app = read("frontend/src/App.tsx");
    assert.include(app, "설정 RPC {droppedRpcHost}는 devnet이 아닙니다. devnet으로만 진행합니다.");
    assert.notInclude(app, primary);
    assert.notMatch(app, /console\.(log|debug|info|warn|error)\(/);
    assert.notMatch(read("frontend/src/demoMode.ts"), /console\.(log|debug|info|warn|error)\(/);
  });

  it("keeps the last snapshot and marks it stale when a later read fails", () => {
    const kept = keepSnapshot({ bond: "earlier" }, true, null);
    assert.deepEqual(kept, { snapshot: { bond: "earlier" }, stale: true });
    const fresh = keepSnapshot({ bond: "earlier" }, false, { bond: "now" });
    assert.deepEqual(fresh, { snapshot: { bond: "now" }, stale: false });
    const empty = keepSnapshot(null, true, null);
    assert.deepEqual(empty, { snapshot: null, stale: false });
  });

  it("wires the fallback into the page without logging the env url", () => {
    const chain = read("frontend/src/chain.ts");
    const mode = read("frontend/src/demoMode.ts");
    const app = read("frontend/src/App.tsx");
    const stage = read("frontend/src/StagePane.tsx");
    const timeline = read("frontend/src/BondTimeline.tsx");
    assert.include(chain, "resilientConnection");
    assert.include(chain, "demoRpcUrls");
    assert.include(mode, "demoRpcUrls");
    assert.notMatch(chain, /console\.(log|debug|info|warn|error)\(/);
    assert.notMatch(mode, /console\.(log|debug|info|warn|error)\(/);
    assert.notMatch(app, /console\.(log|debug|info|warn|error)\(/);
    assert.notMatch(read("frontend/src/Steps.tsx"), /console\.(log|debug|info|warn|error)\(/);
    assert.include(app, "stale data");
    assert.include(app, "keepSnapshot");
    assert.include(stage, "stale data");
    assert.include(timeline, "keepSnapshot");
    assert.notInclude(chain, "DEVNET_RPC_URL");
    assert.notInclude(mode, "DEVNET_RPC_URL");
  });
});
