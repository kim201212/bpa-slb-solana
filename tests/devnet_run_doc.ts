import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { assert } from "chai";
import { Keypair } from "@solana/web3.js";
import {
  BOND_RATE_OFFSET,
  BOND_STEPPED_OFFSET,
  DEPLOYED_BOND_LEN,
  EVIDENCE_END,
  EVIDENCE_START,
  MATURITY_AFTER_SECS,
  OBSERVATION_WINDOW_SECS,
  ON_TIME_PRESENT_OFFSET,
  PROGRAM_ID_TEXT,
  PUBLIC_DEVNET_RPC,
  deadlineRejection,
  readBondRate,
  evidenceBody,
  explorerTxUrl,
  loadKeypairFile,
  pendingDevnetRun,
  pendingEvidenceBody,
  redact,
  renderDevnetRun,
  resolveRpc,
  upsertEvidence,
  type RunRecord,
} from "../scripts/devnet-run";

const ROOT = path.join(__dirname, "..");
const SECRET_RPC = "https://secret.example/devnet-rpc?token=hidden";

function record(): RunRecord {
  return {
    timestamp: "2026-12-13T13:00:00.000Z",
    programId: PROGRAM_ID_TEXT,
    commit: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    admin: "PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6",
    bond: "Bond111111111111111111111111111111111111111",
    bondId: 0,
    rows: [
      {
        step: "Issuance",
        description: "initialize_bond",
        signature: "5sig",
      },
      {
        step: "Rejection",
        description: "crank_period before the report deadline (DeadlineNotReached)",
        signature: "5rej",
      },
    ],
  };
}

describe("devnet run record", () => {
  it("names the public endpoint without putting it in the label", () => {
    const resolved = resolveRpc({});
    assert.equal(resolved.url, PUBLIC_DEVNET_RPC);
    assert.equal(resolved.label, "public devnet endpoint");
    assert.notInclude(resolved.label, "http");
    const secret = resolveRpc({ DEVNET_RPC_URL: SECRET_RPC });
    assert.equal(secret.url, SECRET_RPC);
    assert.equal(secret.label, "DEVNET_RPC_URL");
    assert.notInclude(secret.label, SECRET_RPC);
  });

  it("strips an RPC URL and keeps the explorer link", () => {
    const signature = "5" + "x".repeat(80);
    const explorer = explorerTxUrl(signature);
    const text = redact(`rpc ${SECRET_RPC} tx ${explorer} wss://secret.example/ws`, [SECRET_RPC, PUBLIC_DEVNET_RPC]);
    assert.notInclude(text, SECRET_RPC);
    assert.notInclude(text, "secret.example");
    assert.include(text, explorer);
    assert.notInclude(text, PUBLIC_DEVNET_RPC);
  });

  it("writes a table with the program, commit, timestamp, and explorer link", () => {
    const page = renderDevnetRun(record(), [SECRET_RPC]);
    assert.include(page, "2026-12-13T13:00:00.000Z");
    assert.include(page, PROGRAM_ID_TEXT);
    assert.include(page, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    assert.include(page, explorerTxUrl("5sig"));
    assert.include(page, explorerTxUrl("5rej"));
    assert.include(page, "DeadlineNotReached");
    assert.notInclude(page, SECRET_RPC);
    assert.match(page, /https:\/\/explorer\.solana\.com\/tx\/5sig\?cluster=devnet/);
  });

  it("replaces the evidence section once", () => {
    const original = `before\n\n${EVIDENCE_START}\n${pendingEvidenceBody()}${EVIDENCE_END}\n\nafter\n`;
    const updated = upsertEvidence(original, evidenceBody(record()));
    assert.equal(updated.split(EVIDENCE_START).length, 2);
    assert.include(updated, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    assert.include(updated, "before");
    assert.include(updated, "after");
    assert.notInclude(updated, "Pending first run");
    const again = upsertEvidence(updated, evidenceBody(record()));
    assert.equal(again, updated);
  });

  it("does not put the path or the file text in a keypair error", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devnet-run-"));
    const missing = path.join(dir, "missing.json");
    const bad = path.join(dir, "bad.json");
    const secret = "not-a-byte-and-not-a-path-fragment";
    fs.writeFileSync(bad, `[1, ${secret}]`);
    for (const file of [missing, bad]) {
      try {
        loadKeypairFile(file);
        assert.fail("expected a keypair error");
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        assert.notInclude(message, file);
        assert.notInclude(message, secret);
        assert.notInclude(message, dir);
      }
    }
    const good = path.join(dir, "good.json");
    const key = Keypair.generate();
    fs.writeFileSync(good, JSON.stringify(Array.from(key.secretKey)));
    assert.equal(loadKeypairFile(good).publicKey.toBase58(), key.publicKey.toBase58());
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("reads the coupon fields from the deployed bond and from a longer one", () => {
    const deployed = Buffer.alloc(DEPLOYED_BOND_LEN);
    deployed.writeUInt16LE(500, BOND_RATE_OFFSET);
    deployed[BOND_STEPPED_OFFSET] = 0;
    assert.deepEqual(readBondRate(deployed), { currentRateBps: 500, steppedUp: false });
    const upgraded = Buffer.alloc(DEPLOYED_BOND_LEN + 64);
    upgraded.writeUInt16LE(525, BOND_RATE_OFFSET);
    upgraded[BOND_STEPPED_OFFSET] = 1;
    assert.deepEqual(readBondRate(upgraded), { currentRateBps: 525, steppedUp: true });
    assert.throws(() => readBondRate(Buffer.alloc(DEPLOYED_BOND_LEN - 1)));
    assert.equal(ON_TIME_PRESENT_OFFSET, 56);
    assert.isAtLeast(OBSERVATION_WINDOW_SECS, 600);
    assert.isAtLeast(MATURITY_AFTER_SECS, OBSERVATION_WINDOW_SECS + 1_200);
  });

  it("accepts DeadlineNotReached from the log line or custom code 6022", () => {
    const logged = {
      meta: { err: { InstructionError: [2, { Custom: 1 }] }, logMessages: ["Program log: Error Code: DeadlineNotReached."] },
    } as unknown as Parameters<typeof deadlineRejection>[0];
    assert.isTrue(deadlineRejection(logged));
    const coded = {
      meta: { err: { InstructionError: [3, { Custom: 6022 }] }, logMessages: [] },
    } as unknown as Parameters<typeof deadlineRejection>[0];
    assert.isTrue(deadlineRejection(coded));
    const other = {
      meta: { err: { InstructionError: [3, { Custom: 6023 }] }, logMessages: ["Error Code: PeriodAlreadyClosed"] },
    } as unknown as Parameters<typeof deadlineRejection>[0];
    assert.isFalse(deadlineRejection(other));
    assert.isFalse(deadlineRejection(null));
  });

  it("keeps the committed devnet pages well formed", () => {
    const run = fs.readFileSync(path.join(ROOT, "docs/DEVNET_RUN.md"), "utf8");
    const evidence = fs.readFileSync(path.join(ROOT, "docs/TEST_EVIDENCE.md"), "utf8");
    assert.notMatch(run, /\[[\s\d,]{80,}\]/);
    const urls = run.match(/https?:\/\/\S+|wss?:\/\/\S+/g) ?? [];
    for (const url of urls) {
      assert.match(url, /^https:\/\/explorer\.solana\.com\/tx\/[1-9A-HJ-NP-Za-km-z]+\?cluster=devnet$/);
    }
    assert.include(run, PROGRAM_ID_TEXT);
    const start = evidence.indexOf(EVIDENCE_START);
    const end = evidence.indexOf(EVIDENCE_END);
    assert.isAbove(end, start);
    const marked = evidence.slice(start + EVIDENCE_START.length, end);
    if (run === pendingDevnetRun()) {
      assert.include(evidence, `${EVIDENCE_START}\n${pendingEvidenceBody()}${EVIDENCE_END}`);
    } else {
      assert.notInclude(run, "Pending first run");
      assert.notInclude(run, "pending first run");
      assert.include(run, "DeadlineNotReached");
      assert.include(run, "| Step | Description | Signature | Explorer |");
      const linked = [...run.matchAll(/https:\/\/explorer\.solana\.com\/tx\/([1-9A-HJ-NP-Za-km-z]+)\?cluster=devnet/g)].map(
        (match) => match[1],
      );
      assert.isAtLeast(linked.length, 1);
      for (const signature of linked) {
        assert.include(run, `\`${signature}\``);
      }
      assert.include(marked, "[DEVNET_RUN.md](DEVNET_RUN.md)");
      assert.include(marked, PROGRAM_ID_TEXT);
      assert.notInclude(marked, "Pending first run");
      assert.notMatch(marked, /https?:\/\//);
    }
    assert.include(fs.readFileSync(path.join(ROOT, "README.md"), "utf8"), "docs/DEVNET_RUN.md");
    assert.include(fs.readFileSync(path.join(ROOT, "README.en.md"), "utf8"), "docs/DEVNET_RUN.md");
    assert.include(fs.readFileSync(path.join(ROOT, "docs/INDEX.md"), "utf8"), "DEVNET_RUN.md");
    assert.notInclude(fs.readFileSync(path.join(ROOT, "README.md"), "utf8"), "pending first run");
    assert.notInclude(fs.readFileSync(path.join(ROOT, "README.en.md"), "utf8"), "pending first run");
  });
});
