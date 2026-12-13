import { createHash } from "crypto";
import * as path from "path";
import { BN } from "@anchor-lang/core";
import { Keypair, PublicKey } from "@solana/web3.js";
import { assert } from "chai";
import { main } from "../services/verifier/src/cli";
import {
  DEVNET_PROGRAM_ID,
  auditAddress,
  compareSnapshot,
  kpiAddress,
  loadChainSnapshot,
  loadFixtures,
  periodAddress,
  rpcUrlFrom,
  runKeylessCheck,
  type AccountData,
  type ChainSnapshot,
  type CheckRow,
} from "../services/verifier/src/check";

const ROOT = path.join(__dirname, "..");
const PERIOD_11_HASH = "a0ed3cc4ba7750216cf2e4e38dd02a124e7243f219e3b2edc3a7bd0149548033";
const MET_HASH = "13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574";
const MISS_ATTAINED = 6_228_000;
const MET_ATTAINED = 3_114_000;
const TARGET = 5_000_000;
const BASE = 500;
const STEP = 25;
/** THETIS ship whose published CO2-per-distance cell is not a number. */
const BLANK_THETIS_IMO = 1_013_664;

function disc(name: string): Buffer {
  return createHash("sha256").update(`account:${name}`).digest().subarray(0, 8);
}

class Writer {
  private readonly parts: Buffer[] = [];

  bytes(value: Buffer): this {
    this.parts.push(value);
    return this;
  }

  u8(value: number): this {
    this.parts.push(Buffer.from([value]));
    return this;
  }

  bool(value: boolean): this {
    return this.u8(value ? 1 : 0);
  }

  u16(value: number): this {
    const buf = Buffer.alloc(2);
    buf.writeUInt16LE(value);
    return this.bytes(buf);
  }

  u32(value: number): this {
    const buf = Buffer.alloc(4);
    buf.writeUInt32LE(value);
    return this.bytes(buf);
  }

  u64(value: number): this {
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64LE(BigInt(value));
    return this.bytes(buf);
  }

  i64(value: number): this {
    const buf = Buffer.alloc(8);
    buf.writeBigInt64LE(BigInt(value));
    return this.bytes(buf);
  }

  pubkey(value: PublicKey): this {
    return this.bytes(value.toBuffer());
  }

  out(): Buffer {
    return Buffer.concat(this.parts);
  }
}

function encodeBond(fields: {
  admin: PublicKey;
  mint: PublicKey;
  auditor: PublicKey;
  resolver: PublicKey;
  vesselImo: number;
  currentRate: number;
  steppedUp: boolean;
}): Buffer {
  const pending = new PublicKey(Buffer.alloc(32));
  return new Writer()
    .bytes(disc("Bond"))
    .pubkey(fields.admin)
    .pubkey(fields.mint)
    .u64(fields.vesselImo)
    .u8(0)
    .u16(BASE)
    .u16(STEP)
    .u16(fields.currentRate)
    .bool(fields.steppedUp)
    .u64(12)
    .u8(255)
    .bool(true)
    .u64(20)
    .u8(4)
    .u64(11)
    .bool(true)
    .pubkey(fields.auditor)
    .pubkey(fields.resolver)
    .i64(3_600)
    .i64(3_600)
    .pubkey(fields.admin)
    .pubkey(pending)
    .out();
}

function encodePeriod(fields: {
  bond: PublicKey;
  outcome: number;
  rateAfter: number;
  coupon: number;
  attained: number;
  commitment: Buffer;
  target?: number;
}): Buffer {
  return new Writer()
    .bytes(disc("Period"))
    .pubkey(fields.bond)
    .u64(11)
    .i64(1)
    .i64(2)
    .i64(3)
    .u64(fields.target ?? TARGET)
    .u8(fields.outcome)
    .u16(fields.rateAfter)
    .i64(1_700_000_000)
    .u64(fields.attained)
    .bytes(fields.commitment)
    .u8(254)
    .u16(fields.coupon)
    .out();
}

function encodeKpi(fields: { bond: PublicKey; verifier: PublicKey; attained: number; commitment: Buffer }): Buffer {
  const zeros32 = Buffer.alloc(32);
  const zeros64 = Buffer.alloc(64);
  return new Writer()
    .bytes(disc("KpiReport"))
    .pubkey(fields.bond)
    .u64(11)
    .u64(1_234_567)
    .bool(true)
    .pubkey(fields.verifier)
    .u64(fields.attained)
    .u8(1)
    .bytes(fields.commitment)
    .bytes(Buffer.alloc(64, 7))
    .i64(1_700_000_000)
    .u32(1)
    .bool(false)
    .pubkey(new PublicKey(zeros32))
    .u64(0)
    .u8(0)
    .bytes(zeros32)
    .bytes(zeros64)
    .i64(0)
    .u32(0)
    .u8(253)
    .bytes(Buffer.alloc(64, 3))
    .bytes(zeros64)
    .out();
}

function encodeAudit(fields: {
  bond: PublicKey;
  auditor: PublicKey;
  verdict: number;
  reported: number;
  recomputed: number;
  commitment: Buffer;
  resolution?: number;
}): Buffer {
  return new Writer()
    .bytes(disc("Audit"))
    .pubkey(fields.bond)
    .u64(11)
    .pubkey(fields.auditor)
    .u8(fields.verdict)
    .u32(1)
    .bytes(fields.commitment)
    .u64(fields.reported)
    .u64(fields.recomputed)
    .i64(1_700_000_000)
    .u8(fields.resolution ?? 0)
    .i64(0)
    .u8(252)
    .out();
}

interface Built {
  bond: PublicKey;
  programId: PublicKey;
  accounts: Map<string, Buffer>;
}

function buildMissBond(overrides?: {
  vesselImo?: number;
  currentRate?: number;
  steppedUp?: boolean;
  outcome?: number;
  rateAfter?: number;
  coupon?: number;
  commitment?: Buffer;
  auditVerdict?: number;
  auditRecomputed?: number;
  auditResolution?: number;
  target?: number;
}): Built {
  const bond = Keypair.generate().publicKey;
  const admin = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  const auditor = Keypair.generate().publicKey;
  const resolver = Keypair.generate().publicKey;
  const verifier = Keypair.generate().publicKey;
  const commitment = overrides?.commitment ?? Buffer.from(PERIOD_11_HASH, "hex");
  const programId = DEVNET_PROGRAM_ID;
  const accounts = new Map<string, Buffer>();
  accounts.set(
    bond.toBase58(),
    encodeBond({
      admin,
      mint,
      auditor,
      resolver,
      vesselImo: overrides?.vesselImo ?? 1_234_567,
      currentRate: overrides?.currentRate ?? BASE + STEP,
      steppedUp: overrides?.steppedUp ?? true,
    }),
  );
  accounts.set(
    periodAddress(programId, bond, 11).toBase58(),
    encodePeriod({
      bond,
      outcome: overrides?.outcome ?? 3,
      rateAfter: overrides?.rateAfter ?? BASE + STEP,
      coupon: overrides?.coupon ?? BASE,
      attained: MISS_ATTAINED,
      commitment,
      target: overrides?.target,
    }),
  );
  accounts.set(
    kpiAddress(programId, bond, 11).toBase58(),
    encodeKpi({ bond, verifier, attained: MISS_ATTAINED, commitment }),
  );
  accounts.set(
    auditAddress(programId, bond, 11).toBase58(),
    encodeAudit({
      bond,
      auditor,
      verdict: overrides?.auditVerdict ?? 1,
      reported: MISS_ATTAINED,
      recomputed: overrides?.auditRecomputed ?? MISS_ATTAINED,
      commitment,
      resolution: overrides?.auditResolution,
    }),
  );
  return { bond, programId, accounts };
}

function reader(built: Built, owner = built.programId): (address: PublicKey) => Promise<AccountData | null> {
  return async (address) => {
    const data = built.accounts.get(address.toBase58());
    if (data === undefined) {
      return null;
    }
    return { data, owner };
  };
}

function row(rows: CheckRow[], item: string): CheckRow {
  const found = rows.find((entry) => entry.item === item);
  assert.isDefined(found, item);
  return found as CheckRow;
}

describe("keyless fixture check", () => {
  it("recomputes bunkering report hashes and the THETIS snapshot from the fixtures", () => {
    const fixtures = loadFixtures(ROOT);
    const period11 = fixtures.bunkering.find((entry) => entry.file === "share-miss-period-11.json");
    const met = fixtures.bunkering.find((entry) => entry.file === "share-met.json");
    assert.isDefined(period11);
    assert.isDefined(met);
    assert.equal(period11?.periodIndex, 11);
    assert.equal(period11?.commitment, PERIOD_11_HASH);
    assert.equal(period11?.attainedScaled, MISS_ATTAINED);
    assert.equal(met?.commitment, MET_HASH);
    assert.equal(met?.attainedScaled, MET_ATTAINED);
    assert.match(fixtures.thetis.hash, /^[0-9a-f]{64}$/);
    assert.isAtLeast(fixtures.thetis.ships.length, 1);
    assert.equal(loadFixtures(ROOT).thetis.hash, fixtures.thetis.hash);
    const blank = fixtures.thetis.ships.find((ship) => ship.imo === BLANK_THETIS_IMO);
    assert.isDefined(blank);
    assert.equal(blank?.co2PerDistance, null);
  });

  it("derives period, kpi, and audit addresses from the bond account", () => {
    const bond = Keypair.generate().publicKey;
    const index = new BN(11).toArrayLike(Buffer, "le", 8);
    const [period] = PublicKey.findProgramAddressSync(
      [Buffer.from("period"), bond.toBuffer(), index],
      DEVNET_PROGRAM_ID,
    );
    const [kpi] = PublicKey.findProgramAddressSync(
      [Buffer.from("kpi"), bond.toBuffer(), index],
      DEVNET_PROGRAM_ID,
    );
    const [audit] = PublicKey.findProgramAddressSync(
      [Buffer.from("audit"), bond.toBuffer(), index],
      DEVNET_PROGRAM_ID,
    );
    assert.equal(periodAddress(DEVNET_PROGRAM_ID, bond, 11).toBase58(), period.toBase58());
    assert.equal(kpiAddress(DEVNET_PROGRAM_ID, bond, 11).toBase58(), kpi.toBase58());
    assert.equal(auditAddress(DEVNET_PROGRAM_ID, bond, 11).toBase58(), audit.toBase58());
    assert.equal(DEVNET_PROGRAM_ID.toBase58(), "DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo");
  });

  it("prints MATCH when mocked accounts follow the period-11 miss fixture", async () => {
    const built = buildMissBond();
    const chain = await loadChainSnapshot(built.bond, built.programId, reader(built));
    const rows = compareSnapshot(chain, loadFixtures(ROOT));
    assert.deepEqual(
      rows.map((entry) => entry.item),
      [
        "report hash",
        "attained",
        "audit verdict",
        "audit figure",
        "outcome",
        "observation coupon",
        "bond rate",
        "rate after",
        "thetis snapshot hash",
        "thetis vessel",
      ],
    );
    assert.deepEqual(
      rows.map((entry) => entry.result),
      rows.map(() => "MATCH"),
    );
    const hash = row(rows, "report hash");
    assert.equal(hash.chain, PERIOD_11_HASH);
    assert.include(hash.recomputed, PERIOD_11_HASH);
    assert.include(hash.recomputed, "share-miss-period-11.json");
    assert.equal(row(rows, "attained").chain, String(MISS_ATTAINED));
    assert.equal(row(rows, "audit verdict").chain, "match");
    assert.equal(row(rows, "outcome").chain, "MissedAboveTarget");
    assert.equal(row(rows, "observation coupon").chain, String(BASE));
    assert.equal(row(rows, "bond rate").chain, String(BASE + STEP));
    assert.equal(row(rows, "rate after").chain, String(BASE + STEP));
    assert.include(row(rows, "thetis vessel").recomputed, "not in THETIS extract");
    const checked = await runKeylessCheck({
      bond: built.bond,
      programId: built.programId,
      rpcUrl: "https://rpc.example.test/secret-token",
      fixturesRoot: ROOT,
      getAccount: reader(built),
    });
    assert.equal(checked.ok, true);
    assert.include(checked.table, "MATCH");
    assert.notInclude(checked.table, "secret-token");
    assert.notInclude(checked.table, "rpc.example");
  });

  it("keeps the base rate while the observation period is still open", async () => {
    const built = buildMissBond({
      currentRate: BASE,
      steppedUp: false,
      outcome: 0,
      rateAfter: 0,
      coupon: 0,
    });
    const rows = compareSnapshot(await loadChainSnapshot(built.bond, built.programId, reader(built)), loadFixtures(ROOT));
    assert.equal(row(rows, "outcome").result, "MATCH");
    assert.equal(row(rows, "outcome").chain, "Open");
    assert.equal(row(rows, "bond rate").result, "MATCH");
    assert.equal(row(rows, "bond rate").chain, String(BASE));
    assert.equal(row(rows, "observation coupon").chain, "0");
    assert.equal(row(rows, "rate after").chain, "0");
    assert.equal(row(rows, "report hash").result, "MATCH");
  });

  it("keeps a stepped bond rate while the period is still open", async () => {
    const built = buildMissBond({
      currentRate: BASE + STEP,
      steppedUp: true,
      outcome: 0,
      rateAfter: 0,
      coupon: 0,
    });
    const rows = compareSnapshot(await loadChainSnapshot(built.bond, built.programId, reader(built)), loadFixtures(ROOT));
    assert.equal(row(rows, "outcome").result, "MATCH");
    assert.equal(row(rows, "outcome").chain, "Open");
    assert.equal(row(rows, "bond rate").result, "MATCH");
    assert.equal(row(rows, "bond rate").chain, String(BASE + STEP));
    assert.equal(row(rows, "bond rate").recomputed, String(BASE + STEP));
    assert.equal(row(rows, "observation coupon").chain, "0");
    assert.equal(row(rows, "observation coupon").result, "MATCH");
    assert.equal(row(rows, "rate after").chain, "0");
    assert.equal(row(rows, "rate after").result, "MATCH");
  });

  it("steps a met figure only when the upheld audit says mismatch", async () => {
    const matched = buildMissBond({
      target: 7_000_000,
      currentRate: BASE,
      steppedUp: false,
      outcome: 1,
      rateAfter: BASE,
      coupon: BASE,
      auditVerdict: 1,
    });
    const metRows = compareSnapshot(
      await loadChainSnapshot(matched.bond, matched.programId, reader(matched)),
      loadFixtures(ROOT),
    );
    assert.equal(row(metRows, "attained").result, "MATCH");
    assert.equal(row(metRows, "outcome").chain, "Met");
    assert.equal(row(metRows, "outcome").result, "MATCH");
    assert.equal(row(metRows, "bond rate").recomputed, String(BASE));
    assert.equal(row(metRows, "bond rate").result, "MATCH");
    assert.equal(row(metRows, "observation coupon").recomputed, String(BASE));
    assert.equal(row(metRows, "rate after").recomputed, String(BASE));

    const upheld = buildMissBond({
      target: 7_000_000,
      currentRate: BASE + STEP,
      steppedUp: true,
      outcome: 6,
      rateAfter: BASE + STEP,
      coupon: BASE,
      auditVerdict: 2,
      auditResolution: 1,
    });
    const rows = compareSnapshot(
      await loadChainSnapshot(upheld.bond, upheld.programId, reader(upheld)),
      loadFixtures(ROOT),
    );
    assert.equal(row(rows, "attained").result, "MATCH");
    assert.equal(row(rows, "outcome").chain, "MissedAuditMismatch");
    assert.equal(row(rows, "outcome").result, "MATCH");
    assert.equal(row(rows, "bond rate").recomputed, String(BASE + STEP));
    assert.equal(row(rows, "bond rate").result, "MATCH");
    assert.equal(row(rows, "observation coupon").recomputed, String(BASE));
    assert.equal(row(rows, "observation coupon").result, "MATCH");
    assert.equal(row(rows, "rate after").recomputed, String(BASE + STEP));
    assert.equal(row(rows, "rate after").result, "MATCH");

    const overturned = buildMissBond({
      target: 7_000_000,
      currentRate: BASE,
      steppedUp: false,
      outcome: 1,
      rateAfter: BASE,
      coupon: BASE,
      auditVerdict: 2,
      auditResolution: 2,
    });
    const turned = compareSnapshot(
      await loadChainSnapshot(overturned.bond, overturned.programId, reader(overturned)),
      loadFixtures(ROOT),
    );
    assert.equal(row(turned, "outcome").chain, "Met");
    assert.equal(row(turned, "outcome").result, "MATCH");
    assert.equal(row(turned, "bond rate").recomputed, String(BASE));
    assert.equal(row(turned, "bond rate").result, "MATCH");
    assert.equal(row(turned, "observation coupon").recomputed, String(BASE));
  });

  it("pays a later miss at the rate an earlier period already stepped", () => {
    const fixtures = loadFixtures(ROOT);
    const period1 = fixtures.bunkering.find((entry) => entry.file === "share-miss-period-1.json");
    assert.isDefined(period1);
    assert.isAbove(period1?.attainedScaled, TARGET);
    const commitment = Buffer.from(period1?.commitment ?? "", "hex");
    const chain: ChainSnapshot = {
      bond: {
        vesselImo: 1_234_567,
        baseRateBps: BASE,
        stepUpBps: STEP,
        currentRateBps: BASE + STEP,
        steppedUp: true,
        nextPeriodIndex: 2,
        scheduleSet: false,
        observationPeriod: 0,
        auditSet: false,
      },
      periods: [
        {
          index: 0,
          targetScaled: TARGET,
          outcome: 3,
          rateAfterBps: BASE + STEP,
          couponRateBps: BASE,
          onTimeAttainedScaled: MISS_ATTAINED,
          onTimeCommitment: Buffer.alloc(32),
        },
        {
          index: 1,
          targetScaled: TARGET,
          outcome: 3,
          rateAfterBps: BASE + STEP,
          couponRateBps: BASE + STEP,
          onTimeAttainedScaled: period1?.attainedScaled ?? 0,
          onTimeCommitment: commitment,
        },
      ],
      reports: [
        {
          periodIndex: 1,
          onTimePresent: true,
          onTimeAttainedScaled: period1?.attainedScaled ?? 0,
          onTimeCommitment: commitment,
          onTimeRevision: 1,
        },
      ],
      audits: [],
    };
    const rows = compareSnapshot(chain, fixtures);
    assert.equal(row(rows, "report hash").result, "MATCH");
    assert.equal(row(rows, "outcome").result, "MATCH");
    assert.equal(row(rows, "outcome").chain, "MissedAboveTarget");
    assert.equal(row(rows, "observation coupon").result, "MATCH");
    assert.equal(row(rows, "observation coupon").recomputed, String(BASE + STEP));
    assert.equal(row(rows, "bond rate").result, "MATCH");
    assert.equal(row(rows, "bond rate").recomputed, String(BASE + STEP));
    assert.equal(row(rows, "rate after").recomputed, String(BASE + STEP));
    assert.equal(row(rows, "rate after").result, "MATCH");
  });

  it("prints MISMATCH when the on-chain report hash is not the fixture hash", async () => {
    const commitment = Buffer.from(PERIOD_11_HASH, "hex");
    commitment[31] ^= 0xff;
    const built = buildMissBond({ commitment });
    const rows = compareSnapshot(await loadChainSnapshot(built.bond, built.programId, reader(built)), loadFixtures(ROOT));
    assert.equal(row(rows, "report hash").result, "MISMATCH");
    assert.notEqual(row(rows, "report hash").chain, PERIOD_11_HASH);
    assert.include(row(rows, "report hash").recomputed, PERIOD_11_HASH);
    const checked = await runKeylessCheck({
      bond: built.bond,
      programId: built.programId,
      rpcUrl: "http://127.0.0.1:8899",
      fixturesRoot: ROOT,
      getAccount: reader(built),
    });
    assert.equal(checked.ok, false);
    assert.include(checked.table, "MISMATCH");
  });

  it("prints MISMATCH when a cranked miss did not step the coupon rate", async () => {
    const built = buildMissBond({ currentRate: BASE, steppedUp: false, rateAfter: BASE });
    const rows = compareSnapshot(await loadChainSnapshot(built.bond, built.programId, reader(built)), loadFixtures(ROOT));
    assert.equal(row(rows, "bond rate").result, "MISMATCH");
    assert.equal(row(rows, "bond rate").chain, String(BASE));
    assert.equal(row(rows, "bond rate").recomputed, String(BASE + STEP));
    assert.equal(row(rows, "rate after").result, "MISMATCH");
    assert.equal(row(rows, "observation coupon").result, "MATCH");
    assert.equal(row(rows, "report hash").result, "MATCH");
  });

  it("prints MISMATCH when the audit figure is not the fixture share", async () => {
    const built = buildMissBond({ auditRecomputed: MET_ATTAINED });
    const rows = compareSnapshot(await loadChainSnapshot(built.bond, built.programId, reader(built)), loadFixtures(ROOT));
    assert.equal(row(rows, "audit figure").result, "MISMATCH");
    assert.equal(row(rows, "audit figure").chain, String(MET_ATTAINED));
    assert.equal(row(rows, "audit figure").recomputed, String(MISS_ATTAINED));
    assert.equal(row(rows, "audit verdict").result, "MATCH");
  });

  it("prints MISMATCH when the bond imo is a THETIS row with a blank distance cell", async () => {
    const built = buildMissBond({ vesselImo: BLANK_THETIS_IMO });
    const rows = compareSnapshot(await loadChainSnapshot(built.bond, built.programId, reader(built)), loadFixtures(ROOT));
    assert.equal(row(rows, "thetis vessel").result, "MISMATCH");
    assert.equal(row(rows, "thetis vessel").chain, String(BLANK_THETIS_IMO));
    assert.include(row(rows, "thetis vessel").recomputed, "blank");
    assert.equal(row(rows, "report hash").result, "MATCH");
  });

  it("rejects a bond account that is not owned by the program", async () => {
    const built = buildMissBond();
    try {
      await loadChainSnapshot(built.bond, built.programId, reader(built, Keypair.generate().publicKey));
      assert.fail("expected owner mismatch");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      assert.match(message, /not owned by the slb_bond program/);
    }
  });

  it("reads the cluster url from a flag or env and never returns it in an error", async () => {
    const flag = "https://flag.example/one";
    const anchor = "https://anchor.example/two";
    const devnet = "https://devnet.example/secret-token";
    assert.equal(rpcUrlFrom(flag, { ANCHOR_PROVIDER_URL: anchor, DEVNET_RPC_URL: devnet }), flag);
    assert.equal(rpcUrlFrom(undefined, { ANCHOR_PROVIDER_URL: anchor, DEVNET_RPC_URL: devnet }), anchor);
    assert.equal(rpcUrlFrom(undefined, { DEVNET_RPC_URL: devnet }), devnet);
    assert.throws(() => rpcUrlFrom(undefined, {}), /missing --url/);

    const built = buildMissBond();
    try {
      await runKeylessCheck({
        bond: built.bond,
        programId: built.programId,
        rpcUrl: devnet,
        fixturesRoot: ROOT,
        getAccount: async () => {
          throw new Error(`request to ${devnet} failed: 429`);
        },
      });
      assert.fail("expected rpc failure");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      assert.notInclude(message, "secret-token");
      assert.notInclude(message, "devnet.example");
      assert.notInclude(message, devnet);
    }
  });

  it("does not ask for a keypair", async () => {
    const saved = {
      anchor: process.env.ANCHOR_PROVIDER_URL,
      devnet: process.env.DEVNET_RPC_URL,
    };
    delete process.env.ANCHOR_PROVIDER_URL;
    delete process.env.DEVNET_RPC_URL;
    try {
      await main(["check", "--bond", Keypair.generate().publicKey.toBase58()]);
      assert.fail("expected missing url");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      assert.match(message, /missing --url/);
      assert.notMatch(message, /keypair/i);
      assert.notMatch(message, /secret/i);
    } finally {
      if (saved.anchor === undefined) {
        delete process.env.ANCHOR_PROVIDER_URL;
      } else {
        process.env.ANCHOR_PROVIDER_URL = saved.anchor;
      }
      if (saved.devnet === undefined) {
        delete process.env.DEVNET_RPC_URL;
      } else {
        process.env.DEVNET_RPC_URL = saved.devnet;
      }
    }
  });
});
