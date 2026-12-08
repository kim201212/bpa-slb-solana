import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { assert } from "chai";
import { Keypair, PublicKey } from "@solana/web3.js";
import { ATTAINED_SCALE, DEFAULT_CLEAN_FUELS, computeNonCleanShare } from "../services/verifier/src/cii";
import { canonicalJson, commitDocument, parseSalt } from "../services/verifier/src/commitment";
import { KPI_MESSAGE_LEN } from "../services/verifier/src/message";
import {
  BUNKERING_SCHEMA,
  BunkeringSupply,
  canonicalFuelType,
  parseCleanFuelList,
  validateBunkeringSupply,
} from "../services/verifier/src/voyage";

const ROOT = path.join(__dirname, "..");
const EXAMPLE = "fixtures/bunkering/busan-supply.example.json";
const DEMO_SALT = "a5".repeat(32);
const VECTOR_BOND = Buffer.alloc(32, 0x11);
/** 950 / 1000 = 95%, times 1_000_000. Methanol is the only default-clean line. */
const EXAMPLE_ATTAINED = 95_000_000;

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

function supply(
  lines: { fuel_type: string; tonnes: string }[],
  extra: Record<string, unknown> = {},
): BunkeringSupply {
  return validateBunkeringSupply(
    {
      schema: BUNKERING_SCHEMA,
      port: "Busan",
      imo: 1234567,
      period_index: 0,
      supplies: lines,
      ...extra,
    },
    false,
  );
}

function share(lines: { fuel_type: string; tonnes: string }[], extra: Record<string, unknown> = {}): number {
  return computeNonCleanShare(supply(lines, extra)).attainedScaled;
}

describe("bunkering supply parsing and non-clean share", () => {
  it("labels the Busan fixture as example data and keeps it canonical", () => {
    const text = fs.readFileSync(path.join(ROOT, EXAMPLE), "utf8").trim();
    const parsed = JSON.parse(text) as { example_data: boolean; schema: string };
    assert.equal(parsed.example_data, true);
    assert.equal(parsed.schema, BUNKERING_SCHEMA);
    assert.equal(canonicalJson(JSON.parse(text)), text);
    const readme = fs.readFileSync(path.join(ROOT, "fixtures/bunkering/README.md"), "utf8");
    assert.match(readme, /example data/i);
    assert.match(readme, /busan-supply\.example\.json/);
    assert.match(readme, /not a Busan Port Authority/i);
  });

  it("uses the documented default clean set and does not special-case LNG in the formula", () => {
    assert.equal(ATTAINED_SCALE, 1_000_000);
    assert.deepEqual(DEFAULT_CLEAN_FUELS, ["ammonia", "biofuel", "hydrogen", "methanol"]);
    assert.notInclude(DEFAULT_CLEAN_FUELS, "LNG");
    const source = fs.readFileSync(path.join(ROOT, "services/verifier/src/cii.ts"), "utf8");
    const start = source.indexOf("export function computeNonCleanShare");
    const end = source.indexOf("function parseTonnes");
    assert.notInclude(source.slice(start, end), "LNG");
    assert.equal(canonicalFuelType("LNG"), "LNG");
    assert.equal(canonicalFuelType("liquefied natural gas"), "LNG");
  });

  it("computes 95% for the example supply under the default clean set", () => {
    const document = JSON.parse(fs.readFileSync(path.join(ROOT, EXAMPLE), "utf8"));
    const parsed = validateBunkeringSupply(document, false);
    assert.deepEqual(parsed.cleanFuels, DEFAULT_CLEAN_FUELS);
    assert.equal(computeNonCleanShare(parsed).attainedScaled, EXAMPLE_ATTAINED);
    assert.equal(
      share([
        { fuel_type: "VLSFO", tonnes: "700" },
        { fuel_type: "MGO", tonnes: "200" },
        { fuel_type: "LNG", tonnes: "50" },
        { fuel_type: "methanol", tonnes: "50" },
      ]),
      EXAMPLE_ATTAINED,
    );
  });

  it("treats LNG as clean only when the set says so", () => {
    const lng = [{ fuel_type: "LNG", tonnes: "1000" }];
    assert.equal(share(lng), 100_000_000);
    assert.equal(share(lng, { clean_fuels: ["LNG"] }), 0);
    assert.equal(share([{ fuel_type: "liquefied natural gas", tonnes: "1000" }], { clean_fuels: ["lng"] }), 0);
    assert.equal(
      share(
        [
          { fuel_type: "HSFO", tonnes: "50" },
          { fuel_type: "MeOH", tonnes: "50" },
        ],
      ),
      50_000_000,
    );
    assert.equal(share([{ fuel_type: "LSMGO", tonnes: "1.0" }, { fuel_type: "ammonia", tonnes: "1.0" }]), 50_000_000);
  });

  it("rounds the scaled percentage half away from zero", () => {
    assert.equal(share([{ fuel_type: "VLSFO", tonnes: "1" }, { fuel_type: "methanol", tonnes: "2" }]), 33_333_333);
    assert.equal(share([{ fuel_type: "VLSFO", tonnes: "1.0" }, { fuel_type: "methanol", tonnes: "2.0" }]), 33_333_333);
    assert.equal(share([{ fuel_type: "VLSFO", tonnes: "2" }, { fuel_type: "methanol", tonnes: "1" }]), 66_666_667);
    assert.equal(share([{ fuel_type: "VLSFO", tonnes: "1" }, { fuel_type: "methanol", tonnes: "1" }]), 50_000_000);
    assert.equal(share([{ fuel_type: "VLSFO", tonnes: "0.5" }, { fuel_type: "methanol", tonnes: "0.5" }]), 50_000_000);
    // 1 / 200_000_000 * 100 * 1_000_000 = 0.5, which rounds away from zero to 1.
    assert.equal(
      share([{ fuel_type: "VLSFO", tonnes: "1" }, { fuel_type: "methanol", tonnes: "199999999" }]),
      1,
    );
    assert.equal(share([{ fuel_type: "methanol", tonnes: "5" }]), 0);
    assert.equal(share([{ fuel_type: "VLSFO", tonnes: "5" }]), 100_000_000);
    assert.equal(
      share(
        [
          { fuel_type: "VLSFO", tonnes: "1" },
          { fuel_type: "methanol", tonnes: "1" },
        ],
        { clean_fuels: [] },
      ),
      100_000_000,
    );
  });

  it("rejects a zero total, an unknown fuel type, and a malformed document", () => {
    assert.throws(
      () => share([{ fuel_type: "VLSFO", tonnes: "0" }, { fuel_type: "methanol", tonnes: "0.000" }]),
      /bunkering supply total is zero/,
    );
    assert.throws(() => share([{ fuel_type: "VLSFO", tonnes: "0" }]), /bunkering supply total is zero/);
    assert.throws(() => share([{ fuel_type: "nuclear", tonnes: "1" }]), /unknown fuel type "nuclear"/);
    assert.throws(() => share([{ fuel_type: "biodiesel", tonnes: "1" }]), /unknown fuel type "biodiesel"/);
    assert.throws(
      () => share([{ fuel_type: "VLSFO", tonnes: "1" }], { clean_fuels: ["nuclear"] }),
      /unknown fuel type "nuclear"/,
    );
    assert.throws(
      () => share([{ fuel_type: "VLSFO", tonnes: "1" }], { clean_fuels: ["LNG", "liquefied natural gas"] }),
      /duplicate clean fuel LNG/,
    );

    const badTonnes = {
      schema: BUNKERING_SCHEMA,
      port: "Busan",
      imo: 1234567,
      period_index: 0,
      supplies: [{ fuel_type: "VLSFO", tonnes: 1 }],
    };
    assert.throws(() => validateBunkeringSupply(badTonnes, false), /tonnes must be a decimal string/);

    const extra = {
      schema: BUNKERING_SCHEMA,
      port: "Busan",
      imo: 1234567,
      period_index: 0,
      supplies: [{ fuel_type: "VLSFO", tonnes: "1", note: "x" }],
    };
    assert.throws(
      () => validateBunkeringSupply(extra, false),
      /supplies\[0\] only accepts fuel_type and tonnes; unknown field note\./,
    );

    const city = {
      schema: BUNKERING_SCHEMA,
      port: "busan",
      imo: 1234567,
      period_index: 0,
      supplies: [{ fuel_type: "VLSFO", tonnes: "1" }],
    };
    assert.throws(() => validateBunkeringSupply(city, false), /fixture port must be Busan/);

    const empty = {
      schema: BUNKERING_SCHEMA,
      port: "Busan",
      imo: 1234567,
      period_index: 0,
      supplies: [],
    };
    assert.throws(() => validateBunkeringSupply(empty, false), /supplies must be a non-empty list/);

    assert.throws(() => parseCleanFuelList("methanol,,LNG"), /--clean-fuels has an empty entry/);
    assert.deepEqual(parseCleanFuelList(""), []);
    assert.deepEqual(parseCleanFuelList(" MeOH , LNG "), ["methanol", "LNG"]);
  });
});

describe("bunkering supply CLI", () => {
  const bond = new PublicKey(VECTOR_BOND).toBase58();

  it("commits the example file unchanged and signs the 95% share on SLBKPI_2", () => {
    const committed = run(["commit", "--fixture", EXAMPLE, "--salt", DEMO_SALT]);
    assert.equal(committed.status, 0, committed.stderr);
    const text = fs.readFileSync(path.join(ROOT, EXAMPLE), "utf8").trim();
    const expected = commitDocument(JSON.parse(text), parseSalt(DEMO_SALT));
    assert.equal(committed.stdout, `${text}\n${expected.commitment.toString("hex")}\n`);

    const signed = run([
      "sign",
      "--fixture",
      EXAMPLE,
      "--salt",
      DEMO_SALT,
      "--rating",
      "A",
      "--bond",
      bond,
    ]);
    assert.equal(signed.status, 0, signed.stderr);
    const message = messageHex(signed.stdout);
    assert.equal(message.slice(0, 16), Buffer.from("SLBKPI_2", "ascii").toString("hex"));
    assert.equal(message.length, KPI_MESSAGE_LEN * 2);
    assert.equal(readU64(message, 40), 1234567);
    assert.equal(readU64(message, 48), 0);
    assert.equal(readU64(message, 56), EXAMPLE_ATTAINED);
    assert.equal(message.slice(65 * 2, 97 * 2), expected.commitment.toString("hex"));

    const pubkey = Keypair.fromSecretKey(
      Uint8Array.from(JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures/keys/verifier.json"), "utf8"))),
    ).publicKey.toBase58();
    const verified = run([
      "verify-local",
      "--pubkey",
      pubkey,
      "--message",
      message,
      "--signature",
      signed.stdout.trim().split("\n")[1].slice("signature: ".length),
    ]);
    assert.equal(verified.status, 0, verified.stderr);
  });

  it("keeps the voyage sign path on compute_cii when the new flag is absent", () => {
    const signed = run([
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
    assert.equal(signed.status, 0, signed.stderr);
    assert.equal(readU64(messageHex(signed.stdout), 56), 3_114_000);

    const flagged = run([
      "sign",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
      "--rating",
      "A",
      "--bond",
      bond,
      "--clean-fuels",
      "methanol",
    ]);
    assert.notEqual(flagged.status, 0);
    assert.match(flagged.stderr, /--clean-fuels applies to a busan-port-bunkering-supply fixture/);
    assert.equal(flagged.stdout, "");
  });

  it("replaces the clean set from --clean-fuels and binds that set into the commitment", () => {
    const first = run(signArgs(["--clean-fuels", "LNG,methanol"]));
    const second = run(signArgs(["--clean-fuels", "methanol, LNG"]));
    assert.equal(first.status, 0, first.stderr);
    assert.equal(second.status, 0, second.stderr);
    assert.equal(readU64(messageHex(first.stdout), 56), 90_000_000);
    assert.equal(messageHex(first.stdout).slice(65 * 2, 97 * 2), messageHex(second.stdout).slice(65 * 2, 97 * 2));

    const document = JSON.parse(fs.readFileSync(path.join(ROOT, EXAMPLE), "utf8")) as Record<string, unknown>;
    document.clean_fuels = ["LNG", "methanol"];
    const expected = commitDocument(document, parseSalt(DEMO_SALT));
    assert.equal(messageHex(first.stdout).slice(65 * 2, 97 * 2), expected.commitment.toString("hex"));
    assert.equal(canonicalJson(document).includes('"clean_fuels":["LNG","methanol"]'), true);

    const empty = run(signArgs(["--clean-fuels="]));
    assert.equal(empty.status, 0, empty.stderr);
    assert.equal(readU64(messageHex(empty.stdout), 56), 100_000_000);

    const refused = run(signArgs(["--attained-scaled", "1"]));
    assert.match(refused.stderr, /does not match non-clean-fuel share 95000000/);
    assert.match(refused.stderr, /--allow-mismatch/);
    const allowed = run(signArgs(["--attained-scaled", "1", "--allow-mismatch"]));
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.equal(readU64(messageHex(allowed.stdout), 56), 1);

    const shifted = run(signArgs(["--period", "2"]));
    assert.equal(shifted.status, 0, shifted.stderr);
    assert.equal(readU64(messageHex(shifted.stdout), 48), 2);
    assert.equal(readU64(messageHex(shifted.stdout), 56), EXAMPLE_ATTAINED);
  });

  it("rejects unknown fuels and a zero total from the CLI", () => {
    const unknown = writeTemp({
      schema: BUNKERING_SCHEMA,
      port: "Busan",
      imo: 1234567,
      period_index: 0,
      supplies: [{ fuel_type: "nuclear", tonnes: "10" }],
    });
    const unknownResult = run(signArgs([], unknown));
    assert.notEqual(unknownResult.status, 0);
    assert.match(unknownResult.stderr, /unknown fuel type "nuclear"/);
    const unknownCommit = run(["commit", "--fixture", unknown, "--salt", DEMO_SALT]);
    assert.notEqual(unknownCommit.status, 0);
    assert.match(unknownCommit.stderr, /unknown fuel type "nuclear"/);

    // Names inherited from Object.prototype are not fuel aliases.
    for (const inherited of ["constructor", "toString", "__proto__"]) {
      assert.throws(
        () => canonicalFuelType(inherited),
        new RegExp(`unknown fuel type "${inherited}"`),
      );
      const file = writeTemp({
        schema: BUNKERING_SCHEMA,
        port: "Busan",
        imo: 1234567,
        period_index: 0,
        supplies: [{ fuel_type: inherited, tonnes: "10" }],
      });
      const commit = run(["commit", "--fixture", file, "--salt", DEMO_SALT]);
      assert.notEqual(commit.status, 0);
      assert.match(commit.stderr, new RegExp(`unknown fuel type "${inherited}"`));
    }

    const zero = writeTemp({
      schema: BUNKERING_SCHEMA,
      port: "Busan",
      imo: 1234567,
      period_index: 0,
      supplies: [{ fuel_type: "VLSFO", tonnes: "0" }],
    });
    const zeroResult = run(["commit", "--fixture", zero, "--salt", DEMO_SALT]);
    assert.equal(zeroResult.status, 0, zeroResult.stderr);
    const zeroSign = run(signArgs([], zero));
    assert.notEqual(zeroSign.status, 0);
    assert.match(zeroSign.stderr, /bunkering supply total is zero/);

    const onCommit = run(["commit", "--fixture", EXAMPLE, "--salt", DEMO_SALT, "--clean-fuels", "LNG"]);
    assert.notEqual(onCommit.status, 0);
    assert.match(onCommit.stderr, /unknown flag --clean-fuels/);
  });

  it("writes the default clean set into the hashed copy when the file omits it", () => {
    const stated = JSON.parse(fs.readFileSync(path.join(ROOT, EXAMPLE), "utf8")) as Record<string, unknown>;
    const { clean_fuels: _omitted, ...bare } = stated;
    assert.deepEqual(_omitted, DEFAULT_CLEAN_FUELS);
    const omitting = writeTemp(bare);

    // commit and sign hash the same bytes as the file that states the default set.
    const expected = commitDocument(stated, parseSalt(DEMO_SALT));
    const committed = run(["commit", "--fixture", omitting, "--salt", DEMO_SALT]);
    assert.equal(committed.status, 0, committed.stderr);
    assert.equal(committed.stdout, `${expected.canonical}\n${expected.commitment.toString("hex")}\n`);
    assert.include(committed.stdout, '"clean_fuels":["ammonia","biofuel","hydrogen","methanol"]');
    const signed = run(signArgs([], omitting));
    assert.equal(signed.status, 0, signed.stderr);
    assert.equal(messageHex(signed.stdout).slice(65 * 2, 97 * 2), expected.commitment.toString("hex"));
    assert.equal(readU64(messageHex(signed.stdout), 56), EXAMPLE_ATTAINED);

    // The bare file's own hash is not what gets committed.
    const raw = commitDocument(bare, parseSalt(DEMO_SALT)).commitment.toString("hex");
    assert.notEqual(raw, expected.commitment.toString("hex"));

    // A different clean set is a different commitment, not only a different share.
    const withLng = run(signArgs(["--clean-fuels", "ammonia,biofuel,hydrogen,methanol,LNG"], omitting));
    assert.equal(withLng.status, 0, withLng.stderr);
    assert.equal(readU64(messageHex(withLng.stdout), 56), 90_000_000);
    assert.notEqual(messageHex(withLng.stdout).slice(65 * 2, 97 * 2), expected.commitment.toString("hex"));
  });

  it("signs the demo share files at 3114000 and 6228000 under the default clean set", () => {
    const metPath = "fixtures/bunkering/share-met.json";
    // The observation quarter is period 11: the miss document `npm run demo` submits names it.
    const missPath = "fixtures/bunkering/share-miss-period-11.json";
    const metText = fs.readFileSync(path.join(ROOT, metPath), "utf8").trim();
    const missText = fs.readFileSync(path.join(ROOT, missPath), "utf8").trim();
    const metDoc = JSON.parse(metText) as { schema: string; period_index: number; clean_fuels?: unknown };
    const missDoc = JSON.parse(missText) as { schema: string; period_index: number; clean_fuels?: unknown };
    assert.equal(metDoc.schema, BUNKERING_SCHEMA);
    assert.equal(missDoc.schema, BUNKERING_SCHEMA);
    assert.equal(metDoc.period_index, 0);
    assert.equal(missDoc.period_index, 11);
    // The files state the set, so the commitment covers the definition of "clean".
    assert.deepEqual(metDoc.clean_fuels, DEFAULT_CLEAN_FUELS);
    assert.deepEqual(missDoc.clean_fuels, DEFAULT_CLEAN_FUELS);

    const metCommitment = commitDocument(JSON.parse(metText), parseSalt(DEMO_SALT)).commitment.toString("hex");
    const missCommitment = commitDocument(JSON.parse(missText), parseSalt(DEMO_SALT)).commitment.toString("hex");
    assert.equal(metCommitment, "13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574");
    assert.equal(missCommitment, "a0ed3cc4ba7750216cf2e4e38dd02a124e7243f219e3b2edc3a7bd0149548033");
    // The DCS voyage vector stays the 1,000 t HFO commitment. The demo no longer submits it.
    assert.notEqual(metCommitment, "3dcaa9a655dbf97e34fedb0f8b7eb58274641f1586fb690b8c53ab421757c43b");

    const metSigned = run(signArgs([], metPath));
    assert.equal(metSigned.status, 0, metSigned.stderr);
    assert.equal(readU64(messageHex(metSigned.stdout), 48), 0);
    assert.equal(readU64(messageHex(metSigned.stdout), 56), 3_114_000);
    assert.equal(messageHex(metSigned.stdout).slice(65 * 2, 97 * 2), metCommitment);

    const missSigned = run(signArgs([], missPath));
    assert.equal(missSigned.status, 0, missSigned.stderr);
    assert.equal(readU64(messageHex(missSigned.stdout), 48), 11);
    assert.equal(readU64(messageHex(missSigned.stdout), 56), 6_228_000);
    assert.equal(messageHex(missSigned.stdout).slice(65 * 2, 97 * 2), missCommitment);

    const demo = fs.readFileSync(path.join(ROOT, "scripts/demo.ts"), "utf8");
    assert.include(demo, metPath);
    assert.include(demo, missPath);
    assert.notInclude(demo, "fixtures/dcs/container-met.json");
    assert.notInclude(demo, "fixtures/dcs/container-miss-period-1.json");
    assert.notInclude(demo, "--clean-fuels");

    const runbook = fs.readFileSync(path.join(ROOT, "docs/DEMO_RUNBOOK.md"), "utf8");
    assert.include(runbook, "The files state `clean_fuels`");
    assert.notInclude(runbook, "The files omit `clean_fuels`");
    const plan = fs.readFileSync(path.join(ROOT, "docs/PLAN.md"), "utf8");
    assert.include(plan, "Whether LNG counts as clean was decided 2026-12-04 (#86)");
    assert.notInclude(plan, "Still open, and not decided by this document");
    // The met document is sent to a quarter that tests nothing, and the program refuses it.
    assert.include(runbook, "demo: report on period 0 refused (NotObservationPeriod)");
    assert.include(demo, "NotObservationPeriod");
    assert.include(
      runbook,
      "demo: submitted fixtures/bunkering/share-miss-period-11.json attained=6228000 rating=E",
    );
    assert.notInclude(runbook, "demo: submitted fixtures/dcs/");

    // The report step names the fixture file a demo document takes its supply rows from.
    // The page reports on the KPI quarter, so it sets period_index itself and names the
    // base miss file, not the period-1 copy.
    const timeline = fs.readFileSync(path.join(ROOT, "frontend/src/Steps.tsx"), "utf8");
    assert.include(timeline, metPath);
    assert.include(timeline, "fixtures/bunkering/share-miss.json");
    assert.notInclude(timeline, missPath);
    assert.notInclude(timeline, "fixtures/dcs/container-met.json");
  });

  it("documents the schema, the default clean set, and the CLI knob", () => {
    // The README is the short introduction. The input reference it used to hold is docs/REFERENCE.md.
    const reference = fs.readFileSync(path.join(ROOT, "docs/REFERENCE.md"), "utf8");
    const architecture = fs.readFileSync(path.join(ROOT, "docs/ARCHITECTURE.md"), "utf8");
    for (const doc of [reference, architecture]) {
      assert.include(doc, BUNKERING_SCHEMA);
      assert.include(doc, "--clean-fuels");
      assert.include(doc, "ammonia, biofuel, hydrogen, methanol");
      assert.include(doc, "LNG");
      assert.include(doc, "LNG stays out of the default by decision (2026-12-04, #86)");
      assert.include(doc, "The hashed document always states `clean_fuels`");
      assert.include(doc, "file's `clean_fuels` or with `--clean-fuels`");
      assert.include(doc, "does not take the flag");
      assert.match(doc, /half away from zero/);
      assert.include(doc, "fixtures/bunkering/busan-supply.example.json");
      assert.match(doc, /example data/i);
    }
    assert.match(architecture, /attained <= target|lower is better/);
    assert.include(reference, "95000000");
    // The introduction points at it.
    assert.include(fs.readFileSync(path.join(ROOT, "README.md"), "utf8"), "docs/REFERENCE.md");
  });
});

function signArgs(extra: string[] = [], fixture = EXAMPLE): string[] {
  return [
    "sign",
    "--fixture",
    fixture,
    "--salt",
    DEMO_SALT,
    "--rating",
    "A",
    "--bond",
    new PublicKey(VECTOR_BOND).toBase58(),
    ...extra,
  ];
}

function writeTemp(value: unknown): string {
  const file = path.join(os.tmpdir(), `slb-bunkering-${process.pid}-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify(value));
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
