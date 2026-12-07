import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert } from "chai";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  TOKEN_2022_PROGRAM_ID,
  getInterestBearingMintConfigState,
  unpackMint,
} from "@solana/spl-token";
import { Keypair, PublicKey, SYSVAR_CLOCK_PUBKEY, SystemProgram } from "@solana/web3.js";
import { loadKeypair } from "../services/verifier/src/keypair";
import { MISS_ATTAINED_SCALED, MET_ATTAINED_SCALED } from "../services/verifier/src/message";
import { SlbBond } from "../target/types/slb_bond";
import { StubProcess, spawnChannelStub } from "./support/channel_stub";

const ROOT = path.join(__dirname, "..");
const DEMO_SALT = "a5".repeat(32);
const DEMO_BASE_RATE_BPS = 500;
const DEMO_STEP_UP_BPS = 25;
const STEPPED_RATE_BPS = DEMO_BASE_RATE_BPS + DEMO_STEP_UP_BPS;
const DEMO_VESSEL_IMO = new anchor.BN(1_234_567);
const DEMO_TARGET_SCALED = new anchor.BN(5_000_000);
const CAPACITY_UNIT_DWT = 0;
const OUTCOME_MET = 1;
const OUTCOME_MISSED_ABOVE_TARGET = 3;

describe("verifier CLI on-chain failures and the period-1 miss", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.slbBond as Program<SlbBond>;
  const admin = provider.wallet;
  const verifier = loadKeypair(path.join(ROOT, "fixtures/keys/verifier.json"));

  before(async () => {
    channel = await spawnChannelStub();
  });

  after(() => {
    channel?.stop();
  });

  const bondPda = (bondId: number): PublicKey =>
    PublicKey.findProgramAddressSync(
      [
        Buffer.from("bond"),
        admin.publicKey.toBuffer(),
        new anchor.BN(bondId).toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    )[0];

  const mintPda = (bond: PublicKey): PublicKey =>
    PublicKey.findProgramAddressSync([Buffer.from("mint"), bond.toBuffer()], program.programId)[0];

  const periodPda = (bond: PublicKey, index = 0): PublicKey =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("period"), bond.toBuffer(), new anchor.BN(index).toArrayLike(Buffer, "le", 8)],
      program.programId,
    )[0];

  const verifierPda = (bond: PublicKey, key: PublicKey): PublicKey =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("verifier"), bond.toBuffer(), key.toBuffer()],
      program.programId,
    )[0];

  const kpiPda = (bond: PublicKey, index = 0): PublicKey =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("kpi"), bond.toBuffer(), new anchor.BN(index).toArrayLike(Buffer, "le", 8)],
      program.programId,
    )[0];

  it("rejects a signer that is not the registered verifier", async () => {
    const opened = await openBond(121, "future");
    const stranger = Keypair.generate();
    const keyFile = path.join(os.tmpdir(), `slb-stranger-${process.pid}.json`);
    fs.writeFileSync(keyFile, JSON.stringify(Array.from(stranger.secretKey)));
    const result = runVerifier([
      "submit",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
      "--rating",
      "A",
      "--bond",
      opened.bond.toBase58(),
      "--keypair",
      keyFile,
    ]);
    assert.notEqual(result.status, 0, result.stdout);
    assert.notMatch(result.stdout, /transaction:/);
    assert.match(result.stderr, /AccountNotInitialized|ConstraintSeeds/i, result.stderr);
    // The L1 preflight fails before the document goes into the channel.
    assert.match(result.stderr, /nothing was written to the channel/, result.stderr);
    const kpi = await provider.connection.getAccountInfo(opened.kpi);
    assert.equal(kpi, null);
  });

  it("rejects a period that is not the open period account", async () => {
    const opened = await openBond(122, "future");
    const result = runVerifier([
      "submit",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
      "--rating",
      "A",
      "--bond",
      opened.bond.toBase58(),
      "--period",
      "1",
    ]);
    assert.notEqual(result.status, 0, result.stdout);
    assert.notMatch(result.stdout, /transaction:/);
    assert.match(result.stderr, /AccountNotInitialized|ConstraintSeeds|error|period/i, result.stderr);
    const periodOne = await provider.connection.getAccountInfo(periodPda(opened.bond, 1));
    assert.equal(periodOne, null);
    const kpi = await provider.connection.getAccountInfo(opened.kpi);
    assert.equal(kpi, null);
  });

  it("steps the coupon from 500 to 525 with the period-1 miss fixture", async () => {
    const opened = await openBond(120, "soon");
    const met = runVerifier([
      "submit",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
      "--rating",
      "A",
      "--bond",
      opened.bond.toBase58(),
    ]);
    assert.equal(met.status, 0, `${met.stderr}\n${met.stdout}`);
    const metReport = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(metReport.onTimePresent, true);
    assert.ok(metReport.onTimeAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));

    await waitUntilClockAfter(opened.deadline);
    const metCrank = runKeeper(opened, 0);
    assert.equal(metCrank.status, 0, `${metCrank.stderr}\n${metCrank.stdout}`);
    assert.equal((await program.account.period.fetch(opened.period)).outcome, OUTCOME_MET);
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, DEMO_BASE_RATE_BPS);
    assert.equal(await mintRate(opened.mint), DEMO_BASE_RATE_BPS);

    const now = await chainUnixTime();
    const nextDeadline = now + 15;
    await program.methods
      .openNextPeriod(
        new anchor.BN(opened.bondId),
        new anchor.BN(1),
        new anchor.BN(now - 5),
        new anchor.BN(now + 8),
        new anchor.BN(nextDeadline),
        DEMO_TARGET_SCALED,
      )
      .accounts({
        admin: admin.publicKey,
        bond: opened.bond,
        previousPeriod: opened.period,
        period: periodPda(opened.bond, 1),
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const miss = runVerifier([
      "submit",
      "--fixture",
      "fixtures/dcs/container-miss-period-1.json",
      "--salt",
      DEMO_SALT,
      "--rating",
      "E",
      "--bond",
      opened.bond.toBase58(),
    ]);
    assert.equal(miss.status, 0, `${miss.stderr}\n${miss.stdout}`);
    const missReport = await program.account.kpiReport.fetch(kpiPda(opened.bond, 1));
    assert.equal(missReport.onTimePresent, true);
    assert.ok(missReport.onTimeAttainedScaled.eq(new anchor.BN(MISS_ATTAINED_SCALED)));

    await waitUntilClockAfter(nextDeadline);
    const missCrank = runKeeper(opened, 1);
    assert.equal(missCrank.status, 0, `${missCrank.stderr}\n${missCrank.stdout}`);
    const period = await program.account.period.fetch(periodPda(opened.bond, 1));
    assert.equal(period.outcome, OUTCOME_MISSED_ABOVE_TARGET);
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, STEPPED_RATE_BPS);
    assert.equal(await mintRate(opened.mint), STEPPED_RATE_BPS);
  });

  it("reports the late slot when the deadline has passed, with and without an on-time report", async () => {
    const args = (bond: PublicKey) => [
      "submit",
      "--fixture",
      "fixtures/dcs/container-met.json",
      "--salt",
      DEMO_SALT,
      "--rating",
      "A",
      "--bond",
      bond.toBase58(),
    ];

    // Same report on time, then again after the deadline. Each submit writes
    // its own channel transaction, so the two signed messages differ.
    const opened = await openBond(123, "soon");
    const onTime = runVerifier(args(opened.bond));
    assert.equal(onTime.status, 0, `${onTime.stderr}\n${onTime.stdout}`);
    assert.match(onTime.stdout, /on_time_attained_scaled: \d+/);
    assert.notMatch(onTime.stdout, /late_/);
    const before = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(before.latePresent, false);

    await waitUntilClockAfter(opened.deadline);
    const late = runVerifier(args(opened.bond));
    assert.equal(late.status, 0, `${late.stderr}\n${late.stdout}`);
    assert.match(late.stdout, /transaction: /);
    assert.match(late.stdout, /late_attained_scaled: \d+/);
    assert.match(late.stdout, /late_commitment: [0-9a-f]{64}/);
    assert.notMatch(late.stdout, /on_time_/);
    assert.match(late.stderr, /late slot/);
    const after = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(after.latePresent, true);
    assert.ok(after.lateAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));
    assert.equal(after.onTimeRevision, before.onTimeRevision);
    assert.deepEqual(Buffer.from(after.onTimeSignature), Buffer.from(before.onTimeSignature));
    assert.notDeepEqual(Buffer.from(after.lateSignature), Buffer.from(after.onTimeSignature));
    assert.deepEqual(
      Buffer.from(after.onTimeChannelSignature),
      Buffer.from(before.onTimeChannelSignature),
    );
    assert.notDeepEqual(
      Buffer.from(after.lateChannelSignature),
      Buffer.from(after.onTimeChannelSignature),
    );

    // No on-time report at all: the late write still succeeds and is named.
    const empty = await openBond(124, "soon");
    await waitUntilClockAfter(empty.deadline);
    const onlyLate = runVerifier(args(empty.bond));
    assert.equal(onlyLate.status, 0, `${onlyLate.stderr}\n${onlyLate.stdout}`);
    assert.match(onlyLate.stdout, /late_attained_scaled: \d+/);
    assert.notMatch(onlyLate.stdout, /on_time_/);
    const report = await program.account.kpiReport.fetch(empty.kpi);
    assert.equal(report.onTimePresent, false);
    assert.equal(report.latePresent, true);
  });

  interface Opened {
    bondId: number;
    bond: PublicKey;
    mint: PublicKey;
    period: PublicKey;
    kpi: PublicKey;
    deadline: number;
  }

  async function openBond(bondId: number, when: "future" | "soon"): Promise<Opened> {
    const now = await chainUnixTime();
    const deadline = when === "future" ? now + 20_000 : now + 15;
    const bond = bondPda(bondId);
    await program.methods
      .initializeBond(
        new anchor.BN(bondId),
        DEMO_VESSEL_IMO,
        CAPACITY_UNIT_DWT,
        verifier.publicKey,
        DEMO_BASE_RATE_BPS,
        DEMO_STEP_UP_BPS,
        new anchor.BN(now - 30),
        new anchor.BN(deadline),
        new anchor.BN(deadline),
        DEMO_TARGET_SCALED,
      )
      .accounts({
        admin: admin.publicKey,
        bond,
        mint: mintPda(bond),
        period: periodPda(bond),
        verifierRecord: verifierPda(bond, verifier.publicKey),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    return { bondId, bond, mint: mintPda(bond), period: periodPda(bond), kpi: kpiPda(bond), deadline };
  }

  async function mintRate(mint: PublicKey): Promise<number> {
    const info = await provider.connection.getAccountInfo(mint);
    if (info === null) {
      throw new Error("mint account missing");
    }
    const state = unpackMint(mint, info, TOKEN_2022_PROGRAM_ID);
    const interest = getInterestBearingMintConfigState(state);
    if (interest === null) {
      throw new Error("InterestBearingConfig extension missing");
    }
    return interest.currentRate;
  }

  async function waitUntilClockAfter(deadline: number): Promise<number> {
    const started = Date.now();
    for (;;) {
      const now = await chainUnixTime();
      if (now > deadline) {
        return now;
      }
      if (Date.now() - started > 60_000) {
        throw new Error(`clock stayed at ${now}; report_deadline is ${deadline}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  async function chainUnixTime(): Promise<number> {
    const info = await provider.connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY);
    if (info === null) {
      throw new Error("clock sysvar missing");
    }
    return Number(info.data.readBigInt64LE(32));
  }
});

/** The gateway stub every `submit` in this file writes its disclosure to. */
let channel: StubProcess | undefined;

function runVerifier(args: string[]) {
  return spawnSync(
    path.join(ROOT, "node_modules/.bin/ts-node"),
    ["-P", "tsconfig.json", "--transpile-only", "services/verifier/src/cli.ts", ...args],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, SLB_CHANNEL_URL: channel?.url ?? "" },
    },
  );
}

function runKeeper(opened: { bond: PublicKey; bondId: number }, period: number) {
  return spawnSync(
    path.join(ROOT, "node_modules/.bin/ts-node"),
    [
      "-P",
      "tsconfig.json",
      "--transpile-only",
      "services/keeper/src/cli.ts",
      "crank",
      "--bond",
      opened.bond.toBase58(),
      "--period",
      String(period),
      "--bond-id",
      String(opened.bondId),
    ],
    { cwd: ROOT, encoding: "utf8" },
  );
}
