import * as fs from "fs";
import * as path from "path";
import { assert } from "chai";

const ROOT = path.join(__dirname, "..");

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

describe("devnet demo page", () => {
  it("keeps the local airdrop and funds a per-visitor key from the documented secret", () => {
    const chain = read("frontend/src/chain.ts");
    const mode = read("frontend/src/demoMode.ts");
    assert.include(chain, "await airdrop(connection, admin.publicKey)");
    assert.include(chain, "await airdrop(connection, investor)");
    assert.include(chain, "connection.requestAirdrop(pubkey, 2_000_000_000)");
    const fund = chain.slice(chain.indexOf("async function fundFromDemoWallet"), chain.indexOf("async function airdrop"));
    assert.include(fund, "SystemProgram.transfer");
    assert.notInclude(fund, "requestAirdrop");
    assert.include(fund, "FUNDER_SECRET_NAME");
    assert.include(mode, 'export const FUNDER_SECRET_NAME = "DEVNET_DEMO_FUNDER_KEYPAIR"');
    assert.include(mode, "VITE_RPC_URL");
    assert.include(chain, 'VISITOR_STORE = "slb-devnet-visitor"');
    assert.notInclude(chain, "DEVNET_DEPLOYER_KEYPAIR");
  });

  it("runs ChannelStub in the browser and labels that stand-in on the page", () => {
    const browser = read("frontend/src/browserChannel.ts");
    const stage = read("frontend/src/StagePane.tsx");
    const panel = read("frontend/src/AuditorPanel.tsx");
    assert.include(browser, "new ChannelStub()");
    assert.include(browser, "browserChannelClient");
    assert.match(stage, /stand-in/);
    assert.match(panel, /stand-in/);
    assert.include(panel, "채널 토큰 · 로컬 stub은 비움");
    assert.include(stage, "데모 · 로컬넷");
    assert.include(read("frontend/src/Steps.tsx"), "로컬 데모 시작");
  });

  it("publishes GitHub Pages from main only, and offers a Vercel config", () => {
    const workflow = read(".github/workflows/pages.yml");
    assert.include(workflow, "DEVNET_DEMO_FUNDER_KEYPAIR");
    assert.include(workflow, "DEVNET_DEMO_RPC_URL");
    assert.include(workflow, "VITE_RPC_URL: ${{ secrets.DEVNET_DEMO_RPC_URL }}");
    assert.include(workflow, "20261215");
    assert.notMatch(workflow, /pull_request:/);
    assert.match(workflow, /branches: \[main\]/);
    assert.notInclude(workflow, "echo \"${VITE_DEMO_FUNDER_KEYPAIR}\"");
    assert.notInclude(workflow, "echo $VITE_DEMO_FUNDER_KEYPAIR");
    const vercel = read("vercel.json");
    assert.include(vercel, "frontend/dist");
    assert.include(read("frontend/vercel.json"), '"outputDirectory": "dist"');
    const doc = read("docs/DEMO_PAGES.md");
    assert.include(doc, "DEVNET_DEMO_FUNDER_KEYPAIR");
    assert.include(doc, "VITE_DEMO_FUNDER_KEYPAIR");
    assert.include(doc, "DEVNET_DEMO_RPC_URL");
    assert.match(doc, /do not reuse `DEVNET_DEPLOYER_KEYPAIR`/i);
    assert.include(read("scripts/stage.sh"), "npm run stage");
    const stage = read("scripts/stage.sh");
    assert.notInclude(stage, "VITE_DEMO_FUNDER_KEYPAIR");
    assert.notInclude(stage, "VITE_RPC_URL");
  });

  it("checks genesis before a send and warns with the host when the primary is not devnet", () => {
    const chain = read("frontend/src/chain.ts");
    const mode = read("frontend/src/demoMode.ts");
    const app = read("frontend/src/App.tsx");
    const rpc = read("frontend/src/rpcRead.ts");
    const sendFn = chain.slice(chain.indexOf("async function send("), chain.indexOf("\nfunction bondPda("));
    assert.isBelow(sendFn.indexOf("await prepareDemoRpcs()"), sendFn.indexOf("sendWithFreshBlockhash(demoRpcUrls()"));
    assert.include(mode, "selectDevnetRpcUrls");
    assert.include(mode, "getGenesisHash()");
    assert.include(rpc, 'DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"');
    assert.include(app, "droppedRpcHost");
    assert.include(app, "devnet이 아닙니다");
    assert.notInclude(app, "api-key=");
    assert.notMatch(mode, /console\.(log|debug|info|warn|error)\(/);
  });

  it("sends the start transfer with a confirmed blockhash from the same connection", () => {
    const chain = read("frontend/src/chain.ts");
    const rpc = read("frontend/src/rpcRead.ts");
    const sendFn = chain.slice(chain.indexOf("async function send("), chain.indexOf("\nfunction bondPda("));
    const fund = chain.slice(chain.indexOf("async function fundFromDemoWallet"), chain.indexOf("function client("));
    assert.include(fund, "demoFunder()");
    assert.include(fund, "send(connection, funder,");
    assert.include(fund, "maySignFreshBlockhash");
    assert.include(sendFn, "sendWithFreshBlockhash(demoRpcUrls()");
    assert.include(sendFn, 'getLatestBlockhashAndContext("confirmed")');
    assert.include(sendFn, 'preflightCommitment: "confirmed"');
    assert.include(sendFn, "maxRetries: SEND_MAX_RETRIES");
    assert.include(sendFn, "endpoint.confirmTransaction");
    assert.include(rpc, "isBlockhashRetryable");
    assert.include(rpc, "blockhash not found");
    assert.notMatch(sendFn, /console\.(log|debug|info|warn|error)\(/);
    assert.notMatch(fund, /console\.(log|debug|info|warn|error)\(/);
    const provider = chain.slice(chain.indexOf("function client("), chain.indexOf("export function demoConnection"));
    assert.include(provider, "sendAndConfirm");
    assert.include(provider, "send(connection, admin, tx.instructions");
  });
});
