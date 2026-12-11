import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";
import {
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createInitializeInterestBearingMintInstruction,
  createInitializeMint2Instruction,
  getInterestBearingMintConfigState,
  getMintLen,
  unpackMint,
} from "@solana/spl-token";
import {
  Ed25519Program,
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { signReport } from "../services/verifier/src/sign";
import {
  MET_ATTAINED_SCALED,
  MET_COMMITMENT,
  MET_RATING,
  MISS_ATTAINED_SCALED,
  MISS_COMMITMENT,
  MISS_RATING,
  VECTOR_CHANNEL_SIGNATURE,
} from "../services/verifier/src/message";
import { SlbBond } from "../target/types/slb_bond";

const DEMO_BASE_RATE_BPS = 500;
const DEMO_STEP_UP_BPS = 25;
const STEPPED_RATE_BPS = DEMO_BASE_RATE_BPS + DEMO_STEP_UP_BPS;
const DEMO_VESSEL_IMO = new anchor.BN(1_234_567);
const DEMO_TARGET_SCALED = new anchor.BN(5_000_000);
const CAPACITY_UNIT_DWT = 0;

const OUTCOME_OPEN = 0;
const OUTCOME_MET = 1;
const OUTCOME_MISSED_ABSENT = 2;
const OUTCOME_MISSED_ABOVE_TARGET = 3;

const KPI_CHECK =
  "/// CHECK: The seeds and canonical bump pin this to the kpi PDA, including when its data is empty. Empty data at that address means no report. The handler deserializes a non-empty account as KpiReport. Any other address fails the seeds constraint before the handler.";

describe("crank_period", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.slbBond as Program<SlbBond>;
  const admin = provider.wallet;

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
    PublicKey.findProgramAddressSync(
      [Buffer.from("mint"), bond.toBuffer()],
      program.programId,
    )[0];

  const periodPda = (bond: PublicKey, index = 0): PublicKey =>
    PublicKey.findProgramAddressSync(
      [
        Buffer.from("period"),
        bond.toBuffer(),
        new anchor.BN(index).toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    )[0];

  const verifierPda = (bond: PublicKey, verifier: PublicKey): PublicKey =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("verifier"), bond.toBuffer(), verifier.toBuffer()],
      program.programId,
    )[0];

  const kpiPda = (bond: PublicKey, index = 0): PublicKey =>
    PublicKey.findProgramAddressSync(
      [
        Buffer.from("kpi"),
        bond.toBuffer(),
        new anchor.BN(index).toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    )[0];

  it("reads Clock::get and signs UpdateRate with the bond seeds", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "../programs/slb_bond/src/instructions/crank_period.rs"),
      "utf8",
    );
    assert.include(source, "Clock::get()");
    assert.notInclude(source, "Sysvar<'info, Clock>");
    assert.notInclude(source, "AccountInfo");
    assert.include(source, KPI_CHECK);
    assert.include(
      source,
      'seeds = [b"kpi", bond.key().as_ref(), &period_index.to_le_bytes()],',
    );
    assert.match(source, /pub kpi_report: UncheckedAccount<'info>/);
    assert.include(source, "interest_bearing_mint_update_rate");
    assert.include(source, 'b"bond"');
    assert.include(source, "bond_id.to_le_bytes()");
    assert.include(source, "rate_authority: ctx.accounts.bond.to_account_info()");
    const accounts = source.slice(source.indexOf("pub struct CrankPeriod"));
    const bondFields = accounts.match(/pub bond:/g) ?? [];
    assert.equal(bondFields.length, 1);
  });

  it("fails while the clock is at or before a future deadline", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(80, verifier.publicKey, "future");
    const now = await chainUnixTime();
    const period = await program.account.period.fetch(opened.period);
    assert.isAtLeast(period.reportDeadline.toNumber(), now);

    await expectCode(crank(opened, 0, opened.mint, opened.kpi), "DeadlineNotReached");
    await assertStillOpen(opened, DEMO_BASE_RATE_BPS);
  });

  it("rejects an empty account that is not the kpi PDA and then cranks an on-time met report once", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(81, verifier.publicKey, "soon");
    await submitReport(opened, verifier, 0, MET_ATTAINED_SCALED, MET_RATING, MET_COMMITMENT);
    const report = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(report.onTimePresent, true);
    assert.ok(report.onTimeAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));

    await waitUntilClockAfter(opened.deadline);
    const forged = Keypair.generate().publicKey;
    try {
      await crank(opened, 0, opened.mint, forged);
      assert.fail("crank with a non-pda kpi account should fail");
    } catch (err) {
      const text = errorText(err);
      assert.match(text, /ConstraintSeeds|seeds constraint/i, text);
    }
    await assertStillOpen(opened, DEMO_BASE_RATE_BPS);
    const untouched = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(untouched.onTimePresent, true);
    assert.ok(untouched.onTimeAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));

    const ix = await crankBuilder(opened, 0, admin.publicKey, opened.mint, opened.kpi).instruction();
    const bondMetas = ix.keys.filter((meta) => meta.pubkey.equals(opened.bond));
    assert.equal(bondMetas.length, 1);
    assert.equal(bondMetas[0].isWritable, true);

    await crank(opened, 0, opened.mint, opened.kpi);
    const period = await program.account.period.fetch(opened.period);
    assert.equal(period.outcome, OUTCOME_MET);
    assert.equal(period.rateAfterBps, DEMO_BASE_RATE_BPS);
    assert.ok(period.onTimeAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));
    assert.equal(Buffer.from(period.onTimeCommitment).toString("hex"), MET_COMMITMENT.toString("hex"));
    assert.isAbove(period.crankedAt.toNumber(), opened.deadline);
    const bond = await program.account.bond.fetch(opened.bond);
    assert.equal(bond.currentRateBps, DEMO_BASE_RATE_BPS);
    assert.equal(bond.steppedUp, false);
    assert.equal(await mintRate(opened.mint), DEMO_BASE_RATE_BPS);

    await expectCode(crank(opened, 0, opened.mint, opened.kpi), "PeriodAlreadyClosed");
    assert.equal((await program.account.period.fetch(opened.period)).outcome, OUTCOME_MET);
    assert.equal(await mintRate(opened.mint), DEMO_BASE_RATE_BPS);
  });

  it("fails for a mint other than bond.mint and leaves that mint at 500", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(82, verifier.publicKey, "past");
    const rogue = await createRogueMint(opened.bond);
    assert.equal(await mintRate(rogue), DEMO_BASE_RATE_BPS);

    await expectCode(crank(opened, 0, rogue, opened.kpi), "MintMismatch");
    await assertStillOpen(opened, DEMO_BASE_RATE_BPS);
    const bond = await program.account.bond.fetch(opened.bond);
    assert.equal(bond.steppedUp, false);
    assert.equal(await mintRate(rogue), DEMO_BASE_RATE_BPS);
  });

  it("fails when the token program is not Token-2022 and leaves the rate at 500", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(83, verifier.publicKey, "past");
    try {
      await crankBuilder(
        opened,
        0,
        admin.publicKey,
        opened.mint,
        opened.kpi,
        TOKEN_PROGRAM_ID,
      ).rpc();
      assert.fail("legacy token program should have been rejected");
    } catch (err) {
      const text = errorText(err);
      assert.include(text, "InvalidProgramId", text);
    }
    await assertStillOpen(opened, DEMO_BASE_RATE_BPS);
  });

  it("cranks an on-time miss to 525", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(84, verifier.publicKey, "soon");
    await submitReport(opened, verifier, 0, MISS_ATTAINED_SCALED, MISS_RATING, MISS_COMMITMENT);
    await waitUntilClockAfter(opened.deadline);

    await crank(opened, 0, opened.mint, opened.kpi);
    const period = await program.account.period.fetch(opened.period);
    assert.equal(period.outcome, OUTCOME_MISSED_ABOVE_TARGET);
    assert.equal(period.rateAfterBps, STEPPED_RATE_BPS);
    assert.ok(period.onTimeAttainedScaled.eq(new anchor.BN(MISS_ATTAINED_SCALED)));
    assert.equal(
      Buffer.from(period.onTimeCommitment).toString("hex"),
      MISS_COMMITMENT.toString("hex"),
    );
    const bond = await program.account.bond.fetch(opened.bond);
    assert.equal(bond.currentRateBps, STEPPED_RATE_BPS);
    assert.equal(bond.steppedUp, true);
    assert.equal(await mintRate(opened.mint), STEPPED_RATE_BPS);
  });

  it("cranks a period with no report to MissedAbsent and steps once", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(85, verifier.publicKey, "past");
    const info = await provider.connection.getAccountInfo(opened.kpi);
    assert.isNull(info);

    const stranger = Keypair.generate();
    const drop = await provider.connection.requestAirdrop(stranger.publicKey, 1_000_000_000);
    await provider.connection.confirmTransaction(drop);
    const signature = await crankBuilder(opened, 0, stranger.publicKey, opened.mint, opened.kpi)
      .signers([stranger])
      .rpc();
    assert.ok(signature.length > 0);

    const period = await program.account.period.fetch(opened.period);
    assert.equal(period.outcome, OUTCOME_MISSED_ABSENT);
    assert.equal(period.rateAfterBps, STEPPED_RATE_BPS);
    assert.ok(period.onTimeAttainedScaled.eq(new anchor.BN(0)));
    assert.deepEqual(Array.from(period.onTimeCommitment), new Array(32).fill(0));
    const bond = await program.account.bond.fetch(opened.bond);
    assert.equal(bond.currentRateBps, STEPPED_RATE_BPS);
    assert.equal(bond.steppedUp, true);
    assert.equal(await mintRate(opened.mint), STEPPED_RATE_BPS);

    await expectCode(crank(opened, 0, opened.mint, opened.kpi), "PeriodAlreadyClosed");
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, STEPPED_RATE_BPS);
    assert.equal(await mintRate(opened.mint), STEPPED_RATE_BPS);
  });

  it("treats a late slot alone as MissedAbsent", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(86, verifier.publicKey, "past");
    await submitReport(opened, verifier, 0, MET_ATTAINED_SCALED, MET_RATING, MET_COMMITMENT);
    const report = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(report.onTimePresent, false);
    assert.equal(report.latePresent, true);
    assert.ok(report.lateAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));

    await crank(opened, 0, opened.mint, opened.kpi);
    const period = await program.account.period.fetch(opened.period);
    assert.equal(period.outcome, OUTCOME_MISSED_ABSENT);
    assert.equal(period.rateAfterBps, STEPPED_RATE_BPS);
    assert.ok(period.onTimeAttainedScaled.eq(new anchor.BN(0)));
    assert.deepEqual(Array.from(period.onTimeCommitment), new Array(32).fill(0));
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, STEPPED_RATE_BPS);
    assert.equal(await mintRate(opened.mint), STEPPED_RATE_BPS);
  });

  it("keeps 525 after a later met period and a later missed period", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(87, verifier.publicKey, "past");
    await crank(opened, 0, opened.mint, opened.kpi);
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, STEPPED_RATE_BPS);

    const soon = await chainUnixTime();
    const metDeadline = soon + 15;
    await openNext(opened, 1, soon - 10, metDeadline, metDeadline);
    await submitReport(opened, verifier, 1, MET_ATTAINED_SCALED, MET_RATING, MET_COMMITMENT);
    await waitUntilClockAfter(metDeadline);

    await crank(opened, 1, opened.mint, kpiPda(opened.bond, 1));
    const metPeriod = await program.account.period.fetch(periodPda(opened.bond, 1));
    assert.equal(metPeriod.outcome, OUTCOME_MET);
    assert.equal(metPeriod.rateAfterBps, STEPPED_RATE_BPS);
    assert.equal((await program.account.bond.fetch(opened.bond)).steppedUp, true);
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, STEPPED_RATE_BPS);
    assert.equal(await mintRate(opened.mint), STEPPED_RATE_BPS);

    const past = await chainUnixTime();
    const missedDeadline = past - 50;
    await openNext(opened, 2, past - 400, past - 100, missedDeadline);
    await crank(opened, 2, opened.mint, kpiPda(opened.bond, 2));
    const missed = await program.account.period.fetch(periodPda(opened.bond, 2));
    assert.equal(missed.outcome, OUTCOME_MISSED_ABSENT);
    assert.equal(missed.rateAfterBps, STEPPED_RATE_BPS);
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, STEPPED_RATE_BPS);
    assert.equal(await mintRate(opened.mint), STEPPED_RATE_BPS);
  });

  it("stores a late report after the crank without changing the outcome or the rates", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(88, verifier.publicKey, "past");
    await crank(opened, 0, opened.mint, opened.kpi);
    const before = await program.account.period.fetch(opened.period);
    assert.equal(before.outcome, OUTCOME_MISSED_ABSENT);

    await submitReport(opened, verifier, 0, MET_ATTAINED_SCALED, MET_RATING, MET_COMMITMENT);
    const report = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(report.latePresent, true);
    assert.equal(report.onTimePresent, false);
    assert.ok(report.lateAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));

    const period = await program.account.period.fetch(opened.period);
    assert.equal(period.outcome, before.outcome);
    assert.equal(period.rateAfterBps, before.rateAfterBps);
    assert.ok(period.crankedAt.eq(before.crankedAt));
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, STEPPED_RATE_BPS);
    assert.equal(await mintRate(opened.mint), STEPPED_RATE_BPS);
  });

  it("refuses open_next_period from anyone but the admin, and before the previous period is cranked", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(89, verifier.publicKey, "past");
    const now = await chainUnixTime();
    try {
      await openNext(opened, 1, now - 10, now + 20, now + 20);
      assert.fail("open_next_period should require a cranked previous period");
    } catch (err) {
      const text = errorText(err);
      assert.include(text, "PreviousPeriodNotCranked", text);
    }
    assert.equal((await program.account.bond.fetch(opened.bond)).nextPeriodIndex.toNumber(), 1);

    // `init` pays the new period's rent from the admin signer before the
    // admin constraint runs. An empty key fails that transfer first.
    const stranger = Keypair.generate();
    await provider.sendAndConfirm(
      new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: admin.publicKey,
          toPubkey: stranger.publicKey,
          lamports: 100_000_000,
        }),
      ),
    );
    await crankBuilder(opened, 0, admin.publicKey, opened.mint, opened.kpi).rpc();
    await expectCode(
      openNext(opened, 1, now - 10, now + 20, now + 20, stranger),
      "Unauthorized",
    );
    assert.equal((await program.account.bond.fetch(opened.bond)).nextPeriodIndex.toNumber(), 1);
    assert.isNull(await provider.connection.getAccountInfo(periodPda(opened.bond, 1)));
  });

  it("keeper crank sends the instruction and refuses a deadline still ahead", async () => {
    const earlyVerifier = Keypair.generate();
    const early = await openBond(90, earlyVerifier.publicKey, "future");
    const refused = runKeeper([
      "crank",
      "--bond",
      early.bond.toBase58(),
      "--period",
      "0",
      "--bond-id",
      "90",
    ]);
    assert.notEqual(refused.status, 0, refused.stdout);
    assert.include(refused.stderr, "has not passed report_deadline");
    assert.include(refused.stderr, "DeadlineNotReached");
    assert.include(refused.stderr, "6022");
    assert.include(refused.stderr, String(early.deadline));
    assert.notInclude(refused.stdout, "transaction:");
    await assertStillOpen(early, DEMO_BASE_RATE_BPS);

    const verifier = Keypair.generate();
    const opened = await openBond(91, verifier.publicKey, "past");
    const sent = runKeeper([
      "crank",
      "--bond",
      opened.bond.toBase58(),
      "--period",
      "0",
      "--bond-id",
      "91",
    ]);
    assert.equal(sent.status, 0, `${sent.stderr}\n${sent.stdout}`);
    assert.match(sent.stdout, /transaction: \S+/);
    const period = await program.account.period.fetch(opened.period);
    assert.equal(period.outcome, OUTCOME_MISSED_ABSENT);
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, STEPPED_RATE_BPS);
    assert.equal(await mintRate(opened.mint), STEPPED_RATE_BPS);

    const again = runKeeper([
      "crank",
      "--bond",
      opened.bond.toBase58(),
      "--period",
      "0",
      "--bond-id",
      "91",
    ]);
    assert.notEqual(again.status, 0, again.stdout);
    assert.match(again.stderr, /PeriodAlreadyClosed/);
    assert.match(again.stderr, /6023/);
    assert.equal((await program.account.period.fetch(opened.period)).outcome, OUTCOME_MISSED_ABSENT);
  });

  interface Opened {
    bondId: number;
    bond: PublicKey;
    mint: PublicKey;
    period: PublicKey;
    verifierRecord: PublicKey;
    kpi: PublicKey;
    deadline: number;
  }

  async function openBond(
    bondId: number,
    verifier: PublicKey,
    when: "future" | "past" | "soon",
  ): Promise<Opened> {
    const now = await chainUnixTime();
    const deadline =
      when === "future" ? now + 20_000 : when === "past" ? now - 100 : now + 15;
    const start = when === "past" ? now - 500 : now - 30;
    const end = when === "past" ? now - 200 : deadline;
    const bond = bondPda(bondId);
    await program.methods
      .initializeBond(
        new anchor.BN(bondId),
        DEMO_VESSEL_IMO,
        CAPACITY_UNIT_DWT,
        verifier,
        DEMO_BASE_RATE_BPS,
        DEMO_STEP_UP_BPS,
        new anchor.BN(start),
        new anchor.BN(end),
        new anchor.BN(deadline),
        DEMO_TARGET_SCALED,
      )
      .accounts({
        admin: admin.publicKey,
        bond,
        mint: mintPda(bond),
        period: periodPda(bond),
        verifierRecord: verifierPda(bond, verifier),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    return {
      bondId,
      bond,
      mint: mintPda(bond),
      period: periodPda(bond),
      verifierRecord: verifierPda(bond, verifier),
      kpi: kpiPda(bond),
      deadline,
    };
  }

  function openNext(
    opened: Opened,
    periodIndex: number,
    start: number,
    end: number,
    deadline: number,
    signer?: Keypair,
  ) {
    const builder = program.methods
      .openNextPeriod(
        new anchor.BN(opened.bondId),
        new anchor.BN(periodIndex),
        new anchor.BN(start),
        new anchor.BN(end),
        new anchor.BN(deadline),
        DEMO_TARGET_SCALED,
      )
      .accounts({
        admin: signer?.publicKey ?? admin.publicKey,
        bond: opened.bond,
        previousPeriod: periodPda(opened.bond, periodIndex - 1),
        period: periodPda(opened.bond, periodIndex),
        systemProgram: SystemProgram.programId,
      });
    if (signer) {
      return builder.signers([signer]).rpc();
    }
    return builder.rpc();
  }

  function crankBuilder(
    opened: Opened,
    periodIndex: number,
    payer: PublicKey,
    mint: PublicKey,
    kpi: PublicKey,
    tokenProgram: PublicKey = TOKEN_2022_PROGRAM_ID,
  ) {
    return program.methods
      .crankPeriod(new anchor.BN(opened.bondId), new anchor.BN(periodIndex))
      .accounts({
        payer,
        bond: opened.bond,
        period: periodPda(opened.bond, periodIndex),
        kpiReport: kpi,
        mint,
        tokenProgram,
      });
  }

  function crank(
    opened: Opened,
    periodIndex: number,
    mint: PublicKey,
    kpi: PublicKey,
  ): Promise<string> {
    return crankBuilder(opened, periodIndex, admin.publicKey, mint, kpi).rpc();
  }

  async function submitReport(
    opened: Opened,
    verifier: Keypair,
    periodIndex: number,
    attained: number,
    rating: number,
    commitment: Buffer,
  ) {
    const signed = signReport({
      secretKey: verifier.secretKey,
      bond: opened.bond,
      vesselImo: DEMO_VESSEL_IMO.toNumber(),
      periodIndex,
      attainedScaled: attained,
      rating,
      dataCommitment: commitment,
      channelSignature: VECTOR_CHANNEL_SIGNATURE,
    });
    const ed25519 = Ed25519Program.createInstructionWithPublicKey({
      publicKey: verifier.publicKey.toBytes(),
      message: signed.message,
      signature: signed.signature,
    });
    const submitIx = await program.methods
      .submitKpiReport(
        DEMO_VESSEL_IMO,
        new anchor.BN(periodIndex),
        new anchor.BN(attained),
        rating,
        Array.from(commitment),
        Array.from(VECTOR_CHANNEL_SIGNATURE),
      )
      .accounts({
        payer: admin.publicKey,
        bond: opened.bond,
        period: periodPda(opened.bond, periodIndex),
        verifierRecord: opened.verifierRecord,
        kpiReport: kpiPda(opened.bond, periodIndex),
        ixSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    await provider.sendAndConfirm(new Transaction().add(ed25519, submitIx));
  }

  async function createRogueMint(rateAuthority: PublicKey): Promise<PublicKey> {
    const mintKp = Keypair.generate();
    const space = getMintLen([ExtensionType.InterestBearingConfig]);
    const lamports = await provider.connection.getMinimumBalanceForRentExemption(space);
    const tx = new Transaction().add(
      SystemProgram.createAccount({
        fromPubkey: admin.publicKey,
        newAccountPubkey: mintKp.publicKey,
        lamports,
        space,
        programId: TOKEN_2022_PROGRAM_ID,
      }),
      createInitializeInterestBearingMintInstruction(
        mintKp.publicKey,
        rateAuthority,
        DEMO_BASE_RATE_BPS,
        TOKEN_2022_PROGRAM_ID,
      ),
      createInitializeMint2Instruction(
        mintKp.publicKey,
        0,
        admin.publicKey,
        admin.publicKey,
        TOKEN_2022_PROGRAM_ID,
      ),
    );
    await provider.sendAndConfirm(tx, [mintKp]);
    return mintKp.publicKey;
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

  async function assertStillOpen(opened: Opened, rate: number) {
    const period = await program.account.period.fetch(opened.period);
    assert.equal(period.outcome, OUTCOME_OPEN);
    assert.equal(period.rateAfterBps, 0);
    const bond = await program.account.bond.fetch(opened.bond);
    assert.equal(bond.currentRateBps, rate);
    assert.equal(bond.steppedUp, false);
    assert.equal(await mintRate(opened.mint), rate);
  }

  // On-time submit requires clock <= deadline and crank requires clock > deadline,
  // so those two calls cannot share a timestamp. This polls the Clock sysvar.
  // It does not warp slots and it does not sleep out a demo-length period.
  async function waitUntilClockAfter(deadline: number): Promise<number> {
    const started = Date.now();
    for (;;) {
      const now = await chainUnixTime();
      if (now > deadline) {
        return now;
      }
      if (Date.now() - started > 30_000) {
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

  async function expectCode(pending: Promise<unknown>, code: string) {
    try {
      await pending;
      assert.fail(`instruction should have failed with ${code}`);
    } catch (err) {
      const text = errorText(err);
      assert.include(text, code, text);
    }
  }
});

function runKeeper(args: string[]) {
  return spawnSync(
    path.join(__dirname, "../node_modules/.bin/ts-node"),
    ["-P", "tsconfig.json", "--transpile-only", "services/keeper/src/cli.ts", ...args],
    { cwd: path.join(__dirname, ".."), encoding: "utf8" },
  );
}

function errorText(err: unknown): string {
  if (err instanceof anchor.AnchorError) {
    return `${err.error.errorCode.code}\n${err.logs.join("\n")}`;
  }
  if (err instanceof Error) {
    const logs = (err as Error & { logs?: string[] }).logs ?? [];
    return `${err.message}\n${logs.join("\n")}`;
  }
  return String(err);
}
