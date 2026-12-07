import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert, AssertionError } from "chai";
import {
  TOKEN_2022_PROGRAM_ID,
  getInterestBearingMintConfigState,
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

// Issue 46. Already covered, and not repeated here:
//
// (a) No on-time report, then crank_period steps 500 to 525 (MissedAbsent).
//     crank_period.ts "cranks a period with no report to MissedAbsent and steps once".
// (b) A late-only met report still cranks to MissedAbsent at 525
//     ("treats a late slot alone as MissedAbsent"), and a report after that
//     crank leaves the outcome and both rates
//     ("stores a late report after the crank without changing the outcome or the rates").
//     Neither test fills the on-time slot first. The cure test below does.
// (c) Before the deadline the later report from the same verifier replaces
//     the on-time slot and increments on_time_revision. Latest wins. The
//     replacement needs the verifier as the payer signer. A
//     different registered verifier is rejected with OnTimeSlotTaken.
//     submit_kpi_report.ts
//     "stores the on-time commitment and signature, then lets only that verifier replace it".
// (d) A valid signature from a key that is not the registered verifier is
//     rejected with VerifierPubkeyMismatch
//     ("fails when a different key signs a valid message"). The CLI rejects
//     a signer with no verifier record
//     (verifier_cli_chain.ts "rejects a signer that is not the registered verifier").
//     Those tests use a signature that verifies. The test below flips a byte.

const DEMO_BASE_RATE_BPS = 500;
const DEMO_STEP_UP_BPS = 25;
const STEPPED_RATE_BPS = DEMO_BASE_RATE_BPS + DEMO_STEP_UP_BPS;
const DEMO_VESSEL_IMO = new anchor.BN(1_234_567);
const DEMO_TARGET_SCALED = new anchor.BN(5_000_000);
const CAPACITY_UNIT_DWT = 0;

const OUTCOME_OPEN = 0;
const OUTCOME_MISSED_ABOVE_TARGET = 3;

describe("missed and late report edge cases", () => {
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

  // The suites above never fill the on-time slot and then submit again after
  // the deadline. This is the cure attempt: an above-target on-time report,
  // then a met report once the deadline has passed.
  it("does not let a met report after the deadline cure an on-time miss", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(140, verifier.publicKey);
    const beforeClock = await chainUnixTime();
    assert.isAtMost(beforeClock, opened.deadline);

    const onTime = await submitReport(
      opened,
      verifier,
      MISS_ATTAINED_SCALED,
      MISS_RATING,
      MISS_COMMITMENT,
    );
    const onTimeSlot = onTimeBytes(await program.account.kpiReport.fetch(opened.kpi));
    assert.equal(onTimeSlot.present, true);
    assert.equal(onTimeSlot.attained, String(MISS_ATTAINED_SCALED));
    assert.equal(onTimeSlot.revision, "0");
    assert.equal(onTimeSlot.signature, onTime.signature.toString("hex"));
    assert.isAtMost(Number(onTimeSlot.submittedAt), opened.deadline);
    let period = await program.account.period.fetch(opened.period);
    assert.equal(period.outcome, OUTCOME_OPEN);
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, DEMO_BASE_RATE_BPS);

    await waitUntilClockAfter(opened.deadline);
    const late = await submitReport(
      opened,
      verifier,
      MET_ATTAINED_SCALED,
      MET_RATING,
      MET_COMMITMENT,
    );
    const report = await program.account.kpiReport.fetch(opened.kpi);
    assert.deepEqual(onTimeBytes(report), onTimeSlot);
    assert.equal(report.latePresent, true);
    assert.ok(report.lateVerifier.equals(verifier.publicKey));
    assert.ok(report.lateAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));
    assert.equal(report.lateRating, MET_RATING);
    assert.equal(
      Buffer.from(report.lateCommitment).toString("hex"),
      MET_COMMITMENT.toString("hex"),
    );
    assert.equal(Buffer.from(report.lateSignature).toString("hex"), late.signature.toString("hex"));
    assert.equal(asNumber(report.lateRevision), 0);
    assert.isAbove(report.lateSubmittedAt.toNumber(), opened.deadline);

    period = await program.account.period.fetch(opened.period);
    assert.equal(period.outcome, OUTCOME_OPEN);
    assert.equal(period.rateAfterBps, 0);
    assert.ok(period.crankedAt.eq(new anchor.BN(0)));
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, DEMO_BASE_RATE_BPS);
    assert.equal((await program.account.bond.fetch(opened.bond)).steppedUp, false);
    assert.equal(await mintRate(opened.mint), DEMO_BASE_RATE_BPS);

    await crank(opened);
    period = await program.account.period.fetch(opened.period);
    assert.equal(period.outcome, OUTCOME_MISSED_ABOVE_TARGET);
    assert.equal(period.rateAfterBps, STEPPED_RATE_BPS);
    assert.ok(period.onTimeAttainedScaled.eq(new anchor.BN(MISS_ATTAINED_SCALED)));
    assert.equal(
      Buffer.from(period.onTimeCommitment).toString("hex"),
      MISS_COMMITMENT.toString("hex"),
    );
    const afterCrank = await program.account.kpiReport.fetch(opened.kpi);
    assert.deepEqual(onTimeBytes(afterCrank), onTimeSlot);
    assert.equal(
      Buffer.from(afterCrank.lateCommitment).toString("hex"),
      MET_COMMITMENT.toString("hex"),
    );
    const bond = await program.account.bond.fetch(opened.bond);
    assert.equal(bond.currentRateBps, STEPPED_RATE_BPS);
    assert.equal(bond.steppedUp, true);
    assert.equal(await mintRate(opened.mint), STEPPED_RATE_BPS);
  });

  // submit_kpi_report copies the precompile signature and does not verify it.
  // A wrong signature has to die in the ed25519 precompile, before the program
  // can store a report.
  it("rejects a registered verifier signature that does not verify", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(141, verifier.publicKey);
    const signed = signReport({
      secretKey: verifier.secretKey,
      bond: opened.bond,
      vesselImo: DEMO_VESSEL_IMO.toNumber(),
      periodIndex: 0,
      attainedScaled: MET_ATTAINED_SCALED,
      rating: MET_RATING,
      dataCommitment: MET_COMMITMENT,
      channelSignature: VECTOR_CHANNEL_SIGNATURE,
    });
    const signature = Buffer.from(signed.signature);
    signature[0] ^= 0xff;
    const ed25519 = Ed25519Program.createInstructionWithPublicKey({
      publicKey: verifier.publicKey.toBytes(),
      message: signed.message,
      signature,
    });
    const submitIx = await program.methods
      .submitKpiReport(
        DEMO_VESSEL_IMO,
        new anchor.BN(0),
        new anchor.BN(MET_ATTAINED_SCALED),
        MET_RATING,
        Array.from(MET_COMMITMENT),
        Array.from(VECTOR_CHANNEL_SIGNATURE),
      )
      .accounts({
        payer: admin.publicKey,
        bond: opened.bond,
        period: opened.period,
        verifierRecord: opened.verifierRecord,
        kpiReport: opened.kpi,
        ixSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    try {
      await provider.sendAndConfirm(new Transaction().add(ed25519, submitIx));
      assert.fail("a signature that does not verify should have been rejected");
    } catch (err) {
      if (err instanceof AssertionError) {
        throw err;
      }
      const text = errorText(err);
      // Instruction 0 is the ed25519 precompile. Custom error 0x2 is
      // PrecompileError::InvalidSignature. submit_kpi_report is instruction 1
      // and does not run.
      assert.match(text, /Error processing Instruction 0: custom program error: 0x2/, text);
      assert.notInclude(text, "SubmitKpiReport", text);
    }

    assert.isNull(await provider.connection.getAccountInfo(opened.kpi));
    const period = await program.account.period.fetch(opened.period);
    assert.equal(period.outcome, OUTCOME_OPEN);
    assert.equal((await program.account.bond.fetch(opened.bond)).currentRateBps, DEMO_BASE_RATE_BPS);
    assert.equal((await program.account.bond.fetch(opened.bond)).steppedUp, false);
    assert.equal(await mintRate(opened.mint), DEMO_BASE_RATE_BPS);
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

  async function openBond(bondId: number, verifier: PublicKey): Promise<Opened> {
    const now = await chainUnixTime();
    const deadline = now + 20;
    const bond = bondPda(bondId);
    await program.methods
      .initializeBond(
        new anchor.BN(bondId),
        DEMO_VESSEL_IMO,
        CAPACITY_UNIT_DWT,
        verifier,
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

  async function submitReport(
    opened: Opened,
    verifier: Keypair,
    attained: number,
    rating: number,
    commitment: Buffer,
  ): Promise<{ signature: Buffer }> {
    const signed = signReport({
      secretKey: verifier.secretKey,
      bond: opened.bond,
      vesselImo: DEMO_VESSEL_IMO.toNumber(),
      periodIndex: 0,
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
        new anchor.BN(0),
        new anchor.BN(attained),
        rating,
        Array.from(commitment),
        Array.from(VECTOR_CHANNEL_SIGNATURE),
      )
      .accounts({
        payer: admin.publicKey,
        bond: opened.bond,
        period: opened.period,
        verifierRecord: opened.verifierRecord,
        kpiReport: opened.kpi,
        ixSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    await provider.sendAndConfirm(new Transaction().add(ed25519, submitIx));
    return { signature: signed.signature };
  }

  function crank(opened: Opened): Promise<string> {
    return program.methods
      .crankPeriod(new anchor.BN(opened.bondId), new anchor.BN(0))
      .accounts({
        payer: admin.publicKey,
        bond: opened.bond,
        period: opened.period,
        kpiReport: opened.kpi,
        mint: opened.mint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
      })
      .rpc();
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
});

function onTimeBytes(report: {
  onTimePresent: boolean;
  onTimeVerifier: PublicKey;
  onTimeAttainedScaled: anchor.BN;
  onTimeRating: number;
  onTimeCommitment: number[] | Buffer | Uint8Array;
  onTimeSignature: number[] | Buffer | Uint8Array;
  onTimeSubmittedAt: anchor.BN;
  onTimeRevision: number | anchor.BN;
}): {
  present: boolean;
  verifier: string;
  attained: string;
  rating: string;
  commitment: string;
  signature: string;
  submittedAt: string;
  revision: string;
} {
  return {
    present: report.onTimePresent,
    verifier: report.onTimeVerifier.toBase58(),
    attained: report.onTimeAttainedScaled.toString(),
    rating: String(report.onTimeRating),
    commitment: Buffer.from(report.onTimeCommitment).toString("hex"),
    signature: Buffer.from(report.onTimeSignature).toString("hex"),
    submittedAt: report.onTimeSubmittedAt.toString(),
    revision: asNumber(report.onTimeRevision).toString(),
  };
}

function asNumber(value: number | anchor.BN): number {
  return typeof value === "number" ? value : value.toNumber();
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
