import * as fs from "fs";
import * as path from "path";
import { assert } from "chai";
import {
  PUBLIC_DEVNET_RPC_URLS,
  keepSnapshot,
  publicRpcError,
  readRpcUrls,
  readWithFallback,
} from "../frontend/src/rpcRead";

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
    assert.deepEqual(readRpcUrls("http://127.0.0.1:8899"), ["http://127.0.0.1:8899"]);
    assert.deepEqual(readRpcUrls("http://localhost:8899"), ["http://localhost:8899"]);
    const publicFirst = readRpcUrls("https://api.devnet.solana.com");
    assert.equal(publicFirst[0], "https://api.devnet.solana.com");
    assert.equal(publicFirst.filter((url) => url === "https://api.devnet.solana.com").length, 1);
    assert.include(publicFirst, "https://rpc.ankr.com/solana_devnet");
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
    assert.include(app, "stale data");
    assert.include(app, "keepSnapshot");
    assert.include(stage, "stale data");
    assert.include(timeline, "keepSnapshot");
    assert.notInclude(chain, "DEVNET_RPC_URL");
    assert.notInclude(mode, "DEVNET_RPC_URL");
  });
});
