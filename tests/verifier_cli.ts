import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { assert } from "chai";
import { Keypair, PublicKey } from "@solana/web3.js";
import { base58Encode } from "../services/verifier/src/channel";
import { commitDocument, parseSalt } from "../services/verifier/src/commitment";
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

/** `sign` is offline, so it is told which channel transaction to name. */
const CHANNEL_SIGNATURE_HEX = "c5".repeat(64);

function withChannel(args: string[]): string[] {
  if (args[0] !== "sign" || args.includes("--channel-signature")) {
    return args;
  }
  return [...args, "--channel-signature", CHANNEL_SIGNATURE_HEX];
}

function run(args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(
    path.join(ROOT, "node_modules/.bin/ts-node"),
    ["-P", "tsconfig.json", "--transpile-only", "services/verifier/src/cli.ts", ...withChannel(args)],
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
    assert.match(source, /compute_cii/);
    const frontend = fs.readFileSync(path.join(ROOT, "frontend/src/chain.ts"), "utf8");
    assert.notInclude(frontend, "allow-mismatch");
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

  it("derives attained-scaled from compute_cii when the flag is omitted", () => {
    const bond = new PublicKey(VECTOR_BOND).toBase58();
    const result = run([
      "sign",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
      "--rating",
      "A",
      "--bond",
      bond,
    ]);
    assert.equal(result.status, 0, result.stderr);
    const message = messageHex(result.stdout);
    assert.equal(readU64(message, 56), 3_114_000);
    assert.equal(message.length, KPI_MESSAGE_LEN * 2);
  });

  it("signs the met fixture over the same 161 bytes message.rs locks", () => {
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

  it("takes --channel-signature as the base58 text submit and audit print", () => {
    const bond = new PublicKey(VECTOR_BOND).toBase58();
    const sign = (channelSignature: string) =>
      run([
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
        "--channel-signature",
        channelSignature,
      ]);
    const hex = sign(CHANNEL_SIGNATURE_HEX);
    const base58 = sign(base58Encode(Buffer.from(CHANNEL_SIGNATURE_HEX, "hex")));
    assert.equal(hex.status, 0, hex.stderr);
    assert.equal(base58.status, 0, base58.stderr);
    assert.equal(base58.stdout, hex.stdout);

    const short = sign(base58Encode(Buffer.alloc(63, 0xc5)));
    assert.notEqual(short.status, 0);
    assert.match(short.stderr, /channel-signature must be 64 bytes of hex or base58/);
    const junk = sign("not a signature");
    assert.notEqual(junk.status, 0);
    assert.match(junk.stderr, /channel-signature must be 64 bytes of hex or base58/);
  });
});

const PERIOD_1_CANONICAL =
  '{"capacity_dwt":100000,"distance_nm":10000,"fuels":[{"cf_tco2_per_t":"3.114","tonnes":"2000","type":"HFO"}],"imo":1234567,"period_index":1,"ship_type":"container","vessel_name":"BUSAN DEMO"}';

describe("verifier CLI failure paths and validation", () => {
  const bond = new PublicKey(VECTOR_BOND).toBase58();

  it("rejects a missing command, a missing flag, an unknown flag, and a duplicate flag", () => {
    const missingCommand = run([]);
    assert.notEqual(missingCommand.status, 0);
    assert.match(missingCommand.stderr, /usage/);

    // A name inherited from Object.prototype is not a command.
    for (const inherited of ["constructor", "toString"]) {
      const result = run([inherited, "--fixture", "x"]);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /usage/);
    }

    const missingFixture = run(["commit", "--salt", DEMO_SALT]);
    assert.notEqual(missingFixture.status, 0);
    assert.match(missingFixture.stderr, /missing --fixture/);

    const unknown = run([
      "commit",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
      "--period",
      "1",
    ]);
    assert.notEqual(unknown.status, 0);
    assert.match(unknown.stderr, /unknown flag --period/);

    const duplicate = run([
      "commit",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
      "--salt",
      DEMO_SALT,
    ]);
    assert.notEqual(duplicate.status, 0);
    assert.match(duplicate.stderr, /duplicate flag --salt/);
  });

  it("rejects a bad fixture file, a bad pubkey, a bad rating, and a numeric range", () => {
    const missingFile = run(["commit", "--fixture", "fixtures/dcs/no-such.json", "--salt", DEMO_SALT]);
    assert.notEqual(missingFile.status, 0);
    assert.match(missingFile.stderr, /cannot read fixture/);

    const badJson = writeTemp("not-json", "{");
    const parsed = run(["commit", "--fixture", badJson, "--salt", DEMO_SALT]);
    assert.notEqual(parsed.status, 0);
    assert.match(parsed.stderr, /not valid JSON/);

    const arrayDoc = writeTemp("array", [1, 2, 3]);
    const arrayResult = run(["commit", "--fixture", arrayDoc, "--salt", DEMO_SALT]);
    assert.notEqual(arrayResult.status, 0);
    assert.match(arrayResult.stderr, /JSON object/);

    const badBond = run(signArgs({ bond: "not-a-key" }));
    assert.notEqual(badBond.status, 0);
    assert.match(badBond.stderr, /bond must be a base58 public key/);

    const badRating = run(signArgs({ rating: "Q" }));
    assert.notEqual(badRating.status, 0);
    assert.match(badRating.stderr, /rating must be A, B, C, D, or E/);

    const negative = run(signArgs({ attained: "-1" }));
    assert.notEqual(negative.status, 0);
    assert.match(negative.stderr, /attained-scaled must be a non-negative integer/);

    const huge = run(signArgs({ attained: "99999999999999999999" }));
    assert.notEqual(huge.status, 0);
    assert.match(huge.stderr, /exceeds Number\.MAX_SAFE_INTEGER/);

    const badPeriod = run(signArgs({ period: "-3" }));
    assert.notEqual(badPeriod.status, 0);
    assert.match(badPeriod.stderr, /period must be a non-negative integer/);
  });

  it("rejects a bad period_index, imo, fuel line, and capacity_unit", () => {
    const badPeriod = writeVoyage({ period_index: -1 });
    const period = run(signArgs({ fixture: badPeriod }));
    assert.notEqual(period.status, 0);
    assert.match(period.stderr, /period_index must be a non-negative integer/);

    const fractional = writeVoyage({ period_index: 1.5 });
    const fraction = run(signArgs({ fixture: fractional }));
    assert.notEqual(fraction.status, 0);
    assert.match(fraction.stderr, /period_index must be a non-negative integer/);

    const badImo = writeVoyage({ imo: 1234568 });
    const imo = run(signArgs({ fixture: badImo }));
    assert.notEqual(imo.status, 0);
    assert.match(imo.stderr, /imo check digit/);

    const tonnes = writeVoyage({
      fuels: [{ cf_tco2_per_t: "3.114", tonnes: 1000, type: "HFO" }],
    });
    const fuel = run(signArgs({ fixture: tonnes }));
    assert.notEqual(fuel.status, 0);
    assert.match(fuel.stderr, /tonnes must be a decimal string/);

    const noted = writeVoyage({
      fuels: [{ cf_tco2_per_t: "3.114", note: "extra", tonnes: "1000", type: "HFO" }],
    });
    const unknown = run(signArgs({ fixture: noted }));
    assert.equal(unknown.status, 1);
    assert.match(
      unknown.stderr,
      /fuels\[0\] only accepts type, tonnes, and an optional cf_tco2_per_t; unknown field note\./,
    );
    assert.equal(unknown.stdout, "");

    const committed = run(["commit", "--fixture", noted, "--salt", DEMO_SALT]);
    assert.equal(committed.status, 1);
    assert.match(committed.stderr, /unknown field note/);

    const both = writeVoyage({
      fuels: [{ note: "x", source: "log", tonnes: "1000", type: "HFO" }],
    });
    const extras = run(signArgs({ fixture: both }));
    assert.equal(extras.status, 1);
    assert.match(extras.stderr, /unknown field note, source\./);

    const wrongCf = writeVoyage({
      fuels: [{ cf_tco2_per_t: "3.000", tonnes: "1000", type: "HFO" }],
    });
    const cf = run(signArgs({ fixture: wrongCf }));
    assert.notEqual(cf.status, 0);
    assert.match(cf.stderr, /cf_tco2_per_t/);

    const teu = writeVoyage({ capacity_unit: "TEU" });
    const unit = run(signArgs({ fixture: teu }));
    assert.notEqual(unit.status, 0);
    assert.match(unit.stderr, /capacity_unit must be DWT or GT/);

    const gt = writeTemp("gt-container", {
      capacity_gt: 50000,
      capacity_unit: "GT",
      distance_nm: 10000,
      fuels: [{ cf_tco2_per_t: "3.114", tonnes: "1000", type: "HFO" }],
      imo: 1234567,
      period_index: 0,
      ship_type: "container",
      vessel_name: "BUSAN DEMO",
    });
    const mismatch = run(signArgs({ fixture: gt }));
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stderr, /capacity_unit/);
    assert.match(mismatch.stderr, /DWT/);
  });

  it("refuses an attained-scaled override that disagrees with compute_cii", () => {
    const refused = run(signArgs({ attained: "1" }));
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /does not match compute_cii value 3114000/);
    assert.match(refused.stderr, /--allow-mismatch/);

    const bare = run([...signArgs(), "--allow-mismatch"]);
    assert.notEqual(bare.status, 0);
    assert.match(bare.stderr, /--allow-mismatch requires --attained-scaled/);

    const allowed = run([...signArgs({ attained: "1" }), "--allow-mismatch"]);
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.equal(readU64(messageHex(allowed.stdout), 56), 1);
  });

  it("rewrites period_index in the generated message when --period is set", () => {
    const result = run(signArgs({ period: "1" }));
    assert.equal(result.status, 0, result.stderr);
    const message = messageHex(result.stdout);
    assert.equal(message.slice(0, 16), Buffer.from("SLBKPI_2", "ascii").toString("hex"));
    assert.equal(message.length, KPI_MESSAGE_LEN * 2);
    assert.equal(readU64(message, 48), 1);
    assert.equal(readU64(message, 56), 3_114_000);
    const vector = JSON.parse(
      fs.readFileSync(path.join(ROOT, "fixtures/kpi/message-vector.json"), "utf8"),
    ) as { message_hex: string; commitment_hex: string };
    assert.notEqual(message, vector.message_hex);
    const rewritten = JSON.parse(MET_CANONICAL) as Record<string, unknown>;
    rewritten.period_index = 1;
    const expected = commitDocument(rewritten, parseSalt(DEMO_SALT));
    assert.equal(message.slice(65 * 2, 97 * 2), expected.commitment.toString("hex"));
    assert.notEqual(expected.commitment.toString("hex"), vector.commitment_hex);
  });

  it("signs the period-1 miss fixture at 6228000 so the 525 bp path has a document", () => {
    const text = fs.readFileSync(path.join(ROOT, "fixtures/dcs/container-miss-period-1.json"), "utf8");
    assert.equal(text.trim(), PERIOD_1_CANONICAL);
    const readme = fs.readFileSync(path.join(ROOT, "fixtures/dcs/README.md"), "utf8");
    assert.match(readme, /container-miss-period-1\.json/);
    assert.match(readme, /525/);
    assert.match(readme, /synthetic/i);

    const result = run([
      "sign",
      "--fixture",
      "fixtures/dcs/container-miss-period-1.json",
      "--salt",
      DEMO_SALT,
      "--rating",
      "E",
      "--bond",
      bond,
    ]);
    assert.equal(result.status, 0, result.stderr);
    const message = messageHex(result.stdout);
    assert.equal(readU64(message, 48), 1);
    assert.equal(readU64(message, 56), 6_228_000);
    assert.equal(message.length, KPI_MESSAGE_LEN * 2);
  });

  it("rejects a wrong signer, a tampered message, and a message that is not the golden vector", () => {
    const signed = run(signArgs({ attained: "3114000" }));
    assert.equal(signed.status, 0, signed.stderr);
    const signature = signed.stdout.trim().split("\n")[1].slice("signature: ".length);
    const vector = JSON.parse(
      fs.readFileSync(path.join(ROOT, "fixtures/kpi/message-vector.json"), "utf8"),
    ) as { message_hex: string };
    const pubkey = Keypair.fromSecretKey(
      Uint8Array.from(JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures/keys/verifier.json"), "utf8"))),
    ).publicKey.toBase58();

    const wrongSigner = run([
      "verify-local",
      "--pubkey",
      Keypair.generate().publicKey.toBase58(),
      "--message",
      vector.message_hex,
      "--signature",
      signature,
    ]);
    assert.notEqual(wrongSigner.status, 0);
    assert.match(wrongSigner.stderr, /signature does not match/);

    const tampered = flipHexByte(vector.message_hex, 70);
    assert.notEqual(tampered, vector.message_hex);
    const tamperedResult = run([
      "verify-local",
      "--pubkey",
      pubkey,
      "--message",
      tampered,
      "--signature",
      signature,
    ]);
    assert.notEqual(tamperedResult.status, 0);
    assert.match(tamperedResult.stderr, /signature does not match/);

    const shortMessage = run([
      "verify-local",
      "--pubkey",
      pubkey,
      "--message",
      "abcd",
      "--signature",
      signature,
    ]);
    assert.notEqual(shortMessage.status, 0);
    assert.match(shortMessage.stderr, /message must be 161 bytes of hex/);

    const matched = run([
      "verify-local",
      "--pubkey",
      pubkey,
      "--message",
      vector.message_hex,
      "--signature",
      signature,
    ]);
    assert.equal(matched.status, 0, matched.stderr);
  });

  it("documents the CLI flags, verify-local, capacity_unit, and the message vector", () => {
    const doc = fs.readFileSync(path.join(ROOT, "docs/ARCHITECTURE.md"), "utf8");
    assert.notInclude(doc, "golden.json");
    assert.include(doc, "fixtures/kpi/message-vector.json");
    assert.include(doc, "sign --fixture <file> --salt <hex> --rating <A-E> --bond <pubkey>");
    assert.include(doc, "submit --fixture <file> --salt <hex> --rating <A-E> --bond <pubkey>");
    assert.include(doc, "verify-local --pubkey <base58> --message <hex> --signature <hex>");
    assert.match(doc, /does not rebuild the message/);
    assert.match(doc, /capacity_unit` on a voyage file is the string `DWT` or `GT`/);
    assert.include(doc, "container-miss-period-1.json");
  });

  it("refuses a mainnet submit before it sends", () => {
    const result = run([
      "submit",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
      "--rating",
      "A",
      "--bond",
      bond,
      "--url",
      "https://api.mainnet-beta.solana.com",
    ]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /refusing mainnet/);
  });
});

function signArgs(overrides: { fixture?: string; bond?: string; rating?: string; attained?: string; period?: string } = {}): string[] {
  const args = [
    "sign",
    "--fixture",
    overrides.fixture ?? "fixtures/dcs/container-met.json",
    "--salt",
    DEMO_SALT,
    "--rating",
    overrides.rating ?? "A",
    "--bond",
    overrides.bond ?? new PublicKey(VECTOR_BOND).toBase58(),
  ];
  if (overrides.attained !== undefined) {
    args.push("--attained-scaled", overrides.attained);
  }
  if (overrides.period !== undefined) {
    args.push("--period", overrides.period);
  }
  return args;
}

function writeVoyage(overrides: Record<string, unknown>): string {
  const base = JSON.parse(MET_CANONICAL) as Record<string, unknown>;
  return writeTemp("voyage", { ...base, ...overrides });
}

function writeTemp(name: string, value: unknown): string {
  const file = path.join(os.tmpdir(), `slb-verifier-${process.pid}-${name}.json`);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

function messageHex(stdout: string): string {
  const line = stdout.trim().split("\n").find((item) => item.startsWith("message: "));
  if (line === undefined) {
    throw new Error(`no message line in ${stdout}`);
  }
  return line.slice("message: ".length);
}

function readU64(hex: string, offset: number): number {
  return Number(Buffer.from(hex, "hex").readBigUInt64LE(offset));
}

function flipHexByte(hex: string, byteIndex: number): string {
  const bytes = Buffer.from(hex, "hex");
  bytes[byteIndex] ^= 0xff;
  return bytes.toString("hex");
}
