import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { assert } from "chai";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  KPI_MESSAGE_LEN,
  MET_COMMITMENT_HEX,
  MISS_COMMITMENT_HEX,
} from "../services/verifier/src/message";

const ROOT = path.join(__dirname, "..");
const MET_CANONICAL =
  '{"capacity_dwt":100000,"distance_nm":10000,"fuels":[{"cf_tco2_per_t":"3.114","tonnes":"1000","type":"HFO"}],"imo":1234567,"period_index":0,"ship_type":"container","vessel_name":"BUSAN DEMO"}';
const MISS_CANONICAL =
  '{"capacity_dwt":100000,"distance_nm":10000,"fuels":[{"cf_tco2_per_t":"3.114","tonnes":"2000","type":"HFO"}],"imo":1234567,"period_index":0,"ship_type":"container","vessel_name":"BUSAN DEMO"}';
const DEMO_SALT = "a5".repeat(32);
const VECTOR_BOND = Buffer.alloc(32, 0x11);

function run(args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(
    path.join(ROOT, "node_modules/.bin/ts-node"),
    ["-P", "tsconfig.json", "--transpile-only", "services/verifier/src/cli.ts", ...args],
    { cwd: ROOT, encoding: "utf8" },
  );
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

describe("verifier fixtures", () => {
  it("keeps the container files as the canonical documents and labels them synthetic", () => {
    const met = fs.readFileSync(path.join(ROOT, "fixtures/dcs/container-met.json"), "utf8").trim();
    const miss = fs
      .readFileSync(path.join(ROOT, "fixtures/dcs/container-miss.json"), "utf8")
      .trim();
    assert.equal(met, MET_CANONICAL);
    assert.equal(miss, MISS_CANONICAL);
    const label = fs.readFileSync(path.join(ROOT, "fixtures/dcs/README.md"), "utf8");
    assert.match(label, /container-met\.json/);
    assert.match(label, /container-miss\.json/);
    assert.match(label, /synthetic/i);
  });

  it("records the calendar-year / 30 Jun Y+1 profile and the demo command does not send it", () => {
    const profile = JSON.parse(
      fs.readFileSync(path.join(ROOT, "fixtures/profiles/annual.json"), "utf8"),
    ) as { shape: string; sent_by_demo_command: boolean };
    assert.equal(profile.sent_by_demo_command, false);
    assert.equal(profile.shape, "calendar-year / 30 Jun Y+1");
    const source = verifierSource();
    assert.notInclude(source, "profiles/annual.json");
    assert.notInclude(source, "annual.json");
    assert.notInclude(source, "compute_cii");
  });

  it("publishes the demo verifier key and warns that mainnet funding is forbidden", () => {
    const file = path.join(ROOT, "fixtures/keys/verifier.json");
    const secret = Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8")) as number[]);
    const verifier = Keypair.fromSecretKey(secret);
    assert.equal(secret.length, 64);
    assert.equal(verifier.publicKey.toBytes().length, 32);
    const readme = fs.readFileSync(path.join(ROOT, "fixtures/keys/README.md"), "utf8");
    assert.match(readme, /public/i);
    assert.match(readme, /must not be funded on mainnet/i);
    assert.match(readme, /devnet/i);
    assert.match(readme, /gitignored/i);
    const ignore = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
    assert.match(ignore, /fixtures\/keys\/devnet\.json/);
  });
});

function verifierSource(): string {
  const dir = path.join(ROOT, "services/verifier/src");
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => fs.readFileSync(path.join(dir, name), "utf8"))
    .join("\n");
}

describe("verifier commit and sign", () => {
  it("prints the met canonical JSON and SHA-256(json || salt)", () => {
    const result = run([
      "commit",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${MET_CANONICAL}\n${MET_COMMITMENT_HEX}\n`);
  });

  it("prints the 2,000 t commitment", () => {
    const result = run([
      "commit",
      "--fixture",
      "fixtures/dcs/container-miss.json",
      "--salt",
      DEMO_SALT,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${MISS_CANONICAL}\n${MISS_COMMITMENT_HEX}\n`);
  });

  it("refuses sign without an explicit attained-scaled", () => {
    const result = run([
      "sign",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
      "--rating",
      "A",
      "--bond",
      new PublicKey(VECTOR_BOND).toBase58(),
    ]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /attained-scaled/);
  });

  it("signs the met fixture over the same 97 bytes message.rs locks", () => {
    const vector = JSON.parse(
      fs.readFileSync(path.join(ROOT, "fixtures/kpi/message-vector.json"), "utf8"),
    ) as { message_hex: string };
    const bond = new PublicKey(VECTOR_BOND).toBase58();
    const result = run([
      "sign",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
      "--attained-scaled",
      "3114000",
      "--rating",
      "A",
      "--bond",
      bond,
    ]);
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.trim().split("\n");
    assert.equal(lines.length, 2);
    assert.equal(lines[0], `message: ${vector.message_hex}`);
    assert.match(lines[1], /^signature: [0-9a-f]{128}$/);
    assert.equal(vector.message_hex.length, KPI_MESSAGE_LEN * 2);

    const verified = run([
      "verify-local",
      "--pubkey",
      Keypair.fromSecretKey(
        Uint8Array.from(
          JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures/keys/verifier.json"), "utf8")),
        ),
      ).publicKey.toBase58(),
      "--message",
      vector.message_hex,
      "--signature",
      lines[1].slice("signature: ".length),
    ]);
    assert.equal(verified.status, 0, verified.stderr);
    assert.equal(verified.stdout, "ok\n");
  });
});
