import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { spawnSync } from "child_process";
import {
  ComputeBudgetProgram,
  Ed25519Program,
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { loadKeypair } from "../services/verifier/src/keypair";
import { signReport } from "../services/verifier/src/sign";
import { SlbBond } from "../target/types/slb_bond";
import { spawnChannelStub } from "./support/channel_stub";
import {
  encodeKpiMessage,
  KPI_MESSAGE_LEN,
  MET_ATTAINED_SCALED,
  MET_COMMITMENT,
  MET_COMMITMENT_HEX,
  MET_RATING,
  MISS_ATTAINED_SCALED,
  MISS_COMMITMENT,
  MISS_RATING,
  VECTOR_CHANNEL_SIGNATURE,
} from "../services/verifier/src/message";

const DEMO_BASE_RATE_BPS = 500;
const DEMO_STEP_UP_BPS = 25;
const DEMO_VESSEL_IMO = new anchor.BN(1_234_567);
const DEMO_TARGET_SCALED = new anchor.BN(5_000_000);
const CAPACITY_UNIT_DWT = 0;

describe("submit_kpi_report", () => {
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

  it("pins the instructions sysvar and the crank kpi account the way issue 3 specifies", () => {
    const source = readSources(path.join(__dirname, "../programs/slb_bond/src"));
    const cargo = fs.readFileSync(
      path.join(__dirname, "../programs/slb_bond/Cargo.toml"),
      "utf8",
    );
    assert.include(
      source,
      "/// CHECK: The address constraint pins this to the instructions sysvar. The program does not deserialize the account. It calls get_instruction_relative(-1, ...) and checks the previous instruction's program id, signature count, u16::MAX indexes, pubkey, and 161-byte message.",
    );
    assert.include(source, "address = solana_instructions_sysvar::id()");
    assert.match(source, /pub ix_sysvar: UncheckedAccount<'info>/);
    assert.notMatch(source, /pub ix_sysvar: AccountInfo/);
    assert.notInclude(source, "Sysvar<'info, Instructions>");
    assert.match(
      source,
      /solana_instructions_sysvar::get_instruction_relative\(\s*-1/,
    );
    assert.include(source, "Ed25519SigVerify111111111111111111111111111");
    assert.match(cargo, /solana-instructions-sysvar = "3\.0\.0"/);
    assert.notMatch(cargo, /solana-instructions-sysvar\s*=\s*"4/);

    assert.include(
      source,
      "/// CHECK: The seeds and canonical bump pin this to the kpi PDA, including when its data is empty. Empty data at that address means no report. The handler deserializes a non-empty account as KpiReport. Any other address fails the seeds constraint before the handler.",
    );
    assert.include(
      source,
      'seeds = [b"kpi", bond.key().as_ref(), &period_index.to_le_bytes()],',
    );
    assert.match(source, /pub kpi_report: UncheckedAccount<'info>/);
    assert.notMatch(source, /pub kpi_report: AccountInfo/);
  });

  it("encodes the met vector the same way message.rs does", () => {
    const vector = JSON.parse(
      fs.readFileSync(
        path.join(__dirname, "../fixtures/kpi/message-vector.json"),
        "utf8",
      ),
    ) as {
      bond_hex: string;
      vessel_imo: number;
      period_index: number;
      attained_scaled: number;
      rating: number;
      commitment_hex: string;
      channel_signature_hex: string;
      message_hex: string;
    };
    assert.equal(vector.commitment_hex, MET_COMMITMENT_HEX);
    assert.equal(vector.attained_scaled, MET_ATTAINED_SCALED);
    const message = encodeKpiMessage({
      bond: Buffer.from(vector.bond_hex, "hex"),
      vesselImo: vector.vessel_imo,
      periodIndex: vector.period_index,
      attainedScaled: vector.attained_scaled,
      rating: vector.rating,
      dataCommitment: Buffer.from(vector.commitment_hex, "hex"),
      channelSignature: Buffer.from(vector.channel_signature_hex, "hex"),
    });
    assert.equal(message.length, KPI_MESSAGE_LEN);
    assert.equal(message.toString("hex"), vector.message_hex);
    assert.equal(message.subarray(0, 8).toString("ascii"), "SLBKPI_2");
  });

  it("fails when the ed25519 precompile is omitted", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(30, verifier.publicKey, "future");
    await expectCode(
      sendReport(opened, verifier, { shape: "omit" }),
      "MissingEd25519Instruction",
    );
  });

  it("fails when the ed25519 precompile comes after submit_kpi_report", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(31, verifier.publicKey, "future");
    await expectCode(
      sendReport(opened, verifier, { shape: "after" }),
      "MissingEd25519Instruction",
    );
  });

  it("fails when the previous instruction is not the ed25519 program", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(32, verifier.publicKey, "future");
    await expectCode(
      sendReport(opened, verifier, { shape: "wrong-program" }),
      "Ed25519ProgramMismatch",
    );
  });

  it("fails when the ed25519 instruction has a signature count other than 1", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(33, verifier.publicKey, "future");
    await expectCode(
      sendReport(opened, verifier, { shape: "zero-signatures" }),
      "Ed25519SignatureCount",
    );
  });

  it("fails when an ed25519 offset points at another instruction index", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(34, verifier.publicKey, "future");
    await expectCode(
      sendReport(opened, verifier, { shape: "not-max" }),
      "Ed25519IndexNotCurrent",
    );
  });

  it("fails when the signed message is not 161 bytes", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(35, verifier.publicKey, "future");
    await expectCode(
      sendReport(opened, verifier, { shape: "short-message" }),
      "Ed25519PayloadLength",
    );
  });

  it("fails when a different key signs a valid message", async () => {
    const verifier = Keypair.generate();
    const stranger = Keypair.generate();
    const opened = await openBond(36, verifier.publicKey, "future");
    await expectCode(
      sendReport(opened, stranger, {}),
      "VerifierPubkeyMismatch",
    );
    const info = await provider.connection.getAccountInfo(opened.kpi);
    assert.isNull(info);
  });

  it("fails when the registered key signs a message with one flipped attained byte", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(37, verifier.publicKey, "future");
    const message = canonicalMessage(opened.bond);
    message[56] ^= 0x01;
    await expectCode(
      sendReport(opened, verifier, { signedMessage: message }),
      "MessageMismatch",
    );
  });

  it("stores the on-time commitment and signature, then lets only that verifier replace it", async () => {
    const verifier = Keypair.generate();
    const other = Keypair.generate();
    const opened = await openBond(38, verifier.publicKey, "future");
    const now = await chainUnixTime();
    const period = await program.account.period.fetch(opened.period);
    assert.isAbove(period.reportDeadline.toNumber(), now);

    const first = await sendReport(opened, verifier, {});
    const firstParts = ed25519Parts(first.ed25519.data);
    assert.equal(firstParts.message.length, KPI_MESSAGE_LEN);
    assert.deepEqual(
      firstParts.message,
      canonicalMessage(opened.bond),
    );
    let report = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(report.onTimePresent, true);
    assert.ok(report.onTimeVerifier.equals(verifier.publicKey));
    assert.ok(report.onTimeAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));
    assert.equal(report.onTimeRating, MET_RATING);
    assert.equal(
      Buffer.from(report.onTimeCommitment).toString("hex"),
      MET_COMMITMENT_HEX,
    );
    assert.equal(Buffer.from(report.onTimeSignature).length, 64);
    assert.deepEqual(Buffer.from(report.onTimeSignature), firstParts.signature);
    assert.equal(asNumber(report.onTimeRevision), 0);
    assert.equal(report.latePresent, false);
    assert.deepEqual(Buffer.from(report.lateSignature), Buffer.alloc(64));

    // A relayer holds a valid signature from the same verifier, but only the
    // verifier itself, as the payer signer, may replace its on-time report.
    await expectCode(
      sendReport(opened, verifier, {
        attained: MISS_ATTAINED_SCALED,
        rating: MISS_RATING,
        commitment: MISS_COMMITMENT,
      }),
      "OnTimeReplaceNotVerifier",
    );
    report = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(asNumber(report.onTimeRevision), 0);
    assert.ok(report.onTimeAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));

    const second = await sendReport(opened, verifier, {
      attained: MISS_ATTAINED_SCALED,
      rating: MISS_RATING,
      commitment: MISS_COMMITMENT,
      payer: verifier,
    });
    report = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(asNumber(report.onTimeRevision), 1);
    assert.ok(report.onTimeAttainedScaled.eq(new anchor.BN(MISS_ATTAINED_SCALED)));
    assert.equal(report.onTimeRating, MISS_RATING);
    assert.equal(
      Buffer.from(report.onTimeCommitment).toString("hex"),
      MISS_COMMITMENT.toString("hex"),
    );
    assert.deepEqual(
      Buffer.from(report.onTimeSignature),
      ed25519Parts(second.ed25519.data).signature,
    );
    assert.equal(report.latePresent, false);

    // Replay: anyone resends the superseded first report, signature and all.
    // The slot keeps the correction.
    const corrected = onTimeBytes(report);
    await expectCode(sendReport(opened, verifier, {}), "OnTimeReplaceNotVerifier");
    report = await program.account.kpiReport.fetch(opened.kpi);
    assert.deepEqual(onTimeBytes(report), corrected);
    assert.equal(asNumber(report.onTimeRevision), 1);

    await program.methods
      .addVerifier(new anchor.BN(38))
      .accounts({
        admin: admin.publicKey,
        bond: opened.bond,
        verifier: other.publicKey,
        verifierRecord: verifierPda(opened.bond, other.publicKey),
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    const before = onTimeBytes(report);
    await expectCode(
      sendReport(
        { ...opened, verifierRecord: verifierPda(opened.bond, other.publicKey) },
        other,
        { attained: MET_ATTAINED_SCALED, rating: MET_RATING, commitment: MET_COMMITMENT },
      ),
      "OnTimeSlotTaken",
    );
    report = await program.account.kpiReport.fetch(opened.kpi);
    assert.deepEqual(onTimeBytes(report), before);
  });

  it("rejects a deactivated verifier and keeps the on-time report", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(39, verifier.publicKey, "future");
    await sendReport(opened, verifier, {});
    const before = onTimeBytes(await program.account.kpiReport.fetch(opened.kpi));

    await program.methods
      .deactivateVerifier(new anchor.BN(39))
      .accounts({
        admin: admin.publicKey,
        bond: opened.bond,
        verifier: verifier.publicKey,
        verifierRecord: opened.verifierRecord,
      })
      .rpc();

    await expectCode(sendReport(opened, verifier, {}), "VerifierInactive");
    const after = onTimeBytes(await program.account.kpiReport.fetch(opened.kpi));
    assert.deepEqual(after, before);
  });

  it("writes the late slot after a past deadline and leaves the on-time slot unchanged", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(40, verifier.publicKey, "past");
    const now = await chainUnixTime();
    const period = await program.account.period.fetch(opened.period);
    assert.isBelow(period.reportDeadline.toNumber(), now);

    const first = await sendReport(opened, verifier, {});
    let report = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(report.onTimePresent, false);
    assert.deepEqual(Buffer.from(report.onTimeSignature), Buffer.alloc(64));
    assert.deepEqual(Buffer.from(report.onTimeCommitment), Buffer.alloc(32));
    assert.equal(report.latePresent, true);
    assert.equal(Buffer.from(report.lateSignature).length, 64);
    assert.deepEqual(
      Buffer.from(report.lateSignature),
      ed25519Parts(first.ed25519.data).signature,
    );
    assert.equal(
      Buffer.from(report.lateCommitment).toString("hex"),
      MET_COMMITMENT_HEX,
    );
    const onTime = onTimeBytes(report);

    const second = await sendReport(opened, verifier, {
      attained: MISS_ATTAINED_SCALED,
      rating: MISS_RATING,
      commitment: MISS_COMMITMENT,
    });
    report = await program.account.kpiReport.fetch(opened.kpi);
    assert.deepEqual(onTimeBytes(report), onTime);
    assert.equal(report.latePresent, true);
    assert.equal(asNumber(report.lateRevision), 1);
    assert.deepEqual(
      Buffer.from(report.lateSignature),
      ed25519Parts(second.ed25519.data).signature,
    );
    assert.equal(
      Buffer.from(report.lateCommitment).toString("hex"),
      MISS_COMMITMENT.toString("hex"),
    );
    assert.deepEqual(Buffer.from(report.onTimeSignature), Buffer.alloc(64));
  });

  it("fails when vessel_imo does not match the bond", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(41, verifier.publicKey, "future");
    const wrongImo = new anchor.BN(1_234_568);
    await expectCode(
      sendReport(opened, verifier, { vesselImo: wrongImo }),
      "VesselImoMismatch",
    );
  });

  it("fails when period_index does not match the period account", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(42, verifier.publicKey, "future");
    try {
      await sendReport(opened, verifier, {
        periodIndex: 1,
        period: opened.period,
      });
      assert.fail("period_index 1 against period 0 should fail");
    } catch (err) {
      const text = errorText(err);
      assert.match(text, /ConstraintSeeds|seeds constraint/i, text);
    }
  });

  it("submits the signature sign writes for the demo verifier key", async () => {
    const verifier = loadKeypair(path.join(__dirname, "../fixtures/keys/verifier.json"));
    const opened = await openBond(50, verifier.publicKey, "future");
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
    const ed25519 = Ed25519Program.createInstructionWithPublicKey({
      publicKey: verifier.publicKey.toBytes(),
      message: signed.message,
      signature: signed.signature,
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
    const tx = new Transaction().add(ed25519, submitIx);
    assert.equal(tx.instructions.length, 2);
    assert.ok(tx.instructions[0].programId.equals(Ed25519Program.programId));
    await provider.sendAndConfirm(tx);
    const report = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(report.onTimePresent, true);
    assert.ok(report.onTimeVerifier.equals(verifier.publicKey));
    assert.ok(report.onTimeAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));
    assert.equal(report.onTimeRating, MET_RATING);
    assert.equal(Buffer.from(report.onTimeCommitment).toString("hex"), MET_COMMITMENT_HEX);
    assert.deepEqual(Buffer.from(report.onTimeSignature), signed.signature);
  });

  it("submit sends the two-instruction transaction and the on-time slot matches", async () => {
    const verifier = loadKeypair(path.join(__dirname, "../fixtures/keys/verifier.json"));
    const opened = await openBond(51, verifier.publicKey, "future");
    const channel = await spawnChannelStub();
    const result = spawnSync(
      path.join(__dirname, "../node_modules/.bin/ts-node"),
      [
        "-P",
        "tsconfig.json",
        "--transpile-only",
        "services/verifier/src/cli.ts",
        "submit",
        "--fixture",
        "fixtures/dcs/container-met.json",
        "--salt",
        "a5".repeat(32),
        "--attained-scaled",
        String(MET_ATTAINED_SCALED),
        "--rating",
        "A",
        "--bond",
        opened.bond.toBase58(),
      ],
      {
        cwd: path.join(__dirname, ".."),
        encoding: "utf8",
        env: { ...process.env, SLB_CHANNEL_URL: channel.url },
      },
    );
    channel.stop();
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
    const txLine = result.stdout.split("\n").find((line) => line.startsWith("transaction: "));
    assert.isString(txLine);
    const signature = txLine?.slice("transaction: ".length) ?? "";
    const sent = await provider.connection.getTransaction(signature, {
      commitment: "confirmed",
    });
    if (sent === null) {
      assert.fail(`missing transaction ${signature}`);
    }
    const instructions = sent.transaction.message.instructions;
    assert.equal(instructions.length, 2);
    const keys = sent.transaction.message.accountKeys;
    assert.ok(keys[instructions[0].programIdIndex].equals(Ed25519Program.programId));
    assert.ok(keys[instructions[1].programIdIndex].equals(program.programId));
    const report = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(report.onTimePresent, true);
    assert.ok(report.onTimeVerifier.equals(verifier.publicKey));
    assert.ok(report.onTimeAttainedScaled.eq(new anchor.BN(MET_ATTAINED_SCALED)));
    assert.equal(report.onTimeRating, MET_RATING);
    assert.equal(Buffer.from(report.onTimeCommitment).toString("hex"), MET_COMMITMENT_HEX);
    assert.equal(Buffer.from(report.onTimeSignature).length, 64);
  });

  it("fails when the rating is outside 1 through 5", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(43, verifier.publicKey, "future");
    await expectCode(sendReport(opened, verifier, { rating: 0 }), "RatingOutOfRange");
    await expectCode(sendReport(opened, verifier, { rating: 6 }), "RatingOutOfRange");
  });

  interface Opened {
    bondId: number;
    bond: PublicKey;
    period: PublicKey;
    verifierRecord: PublicKey;
    kpi: PublicKey;
  }

  async function openBond(
    bondId: number,
    verifier: PublicKey,
    when: "future" | "past",
  ): Promise<Opened> {
    const now = await chainUnixTime();
    const start = new anchor.BN(when === "future" ? now : now - 500);
    const end = new anchor.BN(when === "future" ? now + 10_000 : now - 200);
    const deadline = new anchor.BN(when === "future" ? now + 20_000 : now - 100);
    const bond = bondPda(bondId);
    await program.methods
      .initializeBond(
        new anchor.BN(bondId),
        DEMO_VESSEL_IMO,
        CAPACITY_UNIT_DWT,
        verifier,
        DEMO_BASE_RATE_BPS,
        DEMO_STEP_UP_BPS,
        start,
        end,
        deadline,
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
      period: periodPda(bond),
      verifierRecord: verifierPda(bond, verifier),
      kpi: kpiPda(bond),
    };
  }

  function canonicalMessage(
    bond: PublicKey,
    fields: {
      vesselImo?: number;
      periodIndex?: number;
      attained?: number;
      rating?: number;
      commitment?: Buffer;
    } = {},
  ): Buffer {
    return encodeKpiMessage({
      bond,
      vesselImo: fields.vesselImo ?? DEMO_VESSEL_IMO.toNumber(),
      periodIndex: fields.periodIndex ?? 0,
      attainedScaled: fields.attained ?? MET_ATTAINED_SCALED,
      rating: fields.rating ?? MET_RATING,
      dataCommitment: fields.commitment ?? MET_COMMITMENT,
      channelSignature: VECTOR_CHANNEL_SIGNATURE,
    });
  }

  async function sendReport(
    opened: Opened,
    signer: Keypair,
    opts: {
      shape?:
        | "ok"
        | "omit"
        | "after"
        | "wrong-program"
        | "zero-signatures"
        | "not-max"
        | "short-message";
      vesselImo?: anchor.BN;
      periodIndex?: number;
      period?: PublicKey;
      attained?: number;
      rating?: number;
      commitment?: Buffer;
      signedMessage?: Buffer;
      /** The `payer` account. Defaults to the admin wallet, which always pays the fee. */
      payer?: Keypair;
    },
  ): Promise<{ ed25519: TransactionInstruction }> {
    const vesselImo = opts.vesselImo ?? DEMO_VESSEL_IMO;
    const periodIndex = opts.periodIndex ?? 0;
    const attained = opts.attained ?? MET_ATTAINED_SCALED;
    const rating = opts.rating ?? MET_RATING;
    const commitment = opts.commitment ?? MET_COMMITMENT;
    const message =
      opts.signedMessage ??
      canonicalMessage(opened.bond, {
        vesselImo: vesselImo.toNumber(),
        periodIndex,
        attained,
        rating,
        commitment,
      });
    const submitIx = await program.methods
      .submitKpiReport(
        vesselImo,
        new anchor.BN(periodIndex),
        new anchor.BN(attained),
        rating,
        Array.from(commitment),
        Array.from(VECTOR_CHANNEL_SIGNATURE),
      )
      .accounts({
        payer: opts.payer?.publicKey ?? admin.publicKey,
        bond: opened.bond,
        period: opts.period ?? periodPda(opened.bond, periodIndex),
        verifierRecord: opened.verifierRecord,
        kpiReport: kpiPda(opened.bond, periodIndex),
        ixSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    const shape = opts.shape ?? "ok";
    let ed25519 = Ed25519Program.createInstructionWithPrivateKey({
      privateKey: signer.secretKey,
      message: shape === "short-message" ? message.subarray(0, 160) : message,
    });
    const tx = new Transaction();
    if (shape === "wrong-program") {
      tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }));
    } else if (shape === "zero-signatures") {
      ed25519 = new TransactionInstruction({
        keys: [],
        programId: Ed25519Program.programId,
        data: Buffer.from([0, 0]),
      });
      tx.add(ed25519);
    } else if (shape === "not-max") {
      const data = Buffer.from(ed25519.data);
      data.writeUInt16LE(0, 4);
      data.writeUInt16LE(0, 8);
      data.writeUInt16LE(0, 14);
      ed25519 = new TransactionInstruction({
        keys: [],
        programId: Ed25519Program.programId,
        data,
      });
      tx.add(ed25519);
    } else if (shape === "after") {
      tx.add(submitIx, ed25519);
    } else if (shape === "omit") {
      tx.add(submitIx);
    } else {
      tx.add(ed25519);
    }
    if (shape !== "after" && shape !== "omit") {
      tx.add(submitIx);
    }
    await provider.sendAndConfirm(tx, opts.payer === undefined ? [] : [opts.payer]);
    return { ed25519 };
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

function ed25519Parts(data: Buffer): { signature: Buffer; message: Buffer } {
  const signatureOffset = data.readUInt16LE(2);
  const messageOffset = data.readUInt16LE(10);
  const messageSize = data.readUInt16LE(12);
  return {
    signature: data.subarray(signatureOffset, signatureOffset + 64),
    message: data.subarray(messageOffset, messageOffset + messageSize),
  };
}

function onTimeBytes(report: {
  onTimePresent: boolean;
  onTimeVerifier: PublicKey;
  onTimeAttainedScaled: anchor.BN;
  onTimeRating: number;
  onTimeCommitment: number[] | Buffer | Uint8Array;
  onTimeSignature: number[] | Buffer | Uint8Array;
  onTimeSubmittedAt: anchor.BN;
  onTimeRevision: number | anchor.BN;
}): string {
  return [
    report.onTimePresent ? "1" : "0",
    report.onTimeVerifier.toBase58(),
    report.onTimeAttainedScaled.toString(),
    String(report.onTimeRating),
    Buffer.from(report.onTimeCommitment).toString("hex"),
    Buffer.from(report.onTimeSignature).toString("hex"),
    report.onTimeSubmittedAt.toString(),
    asNumber(report.onTimeRevision).toString(),
  ].join("|");
}

function asNumber(value: number | anchor.BN): number {
  return typeof value === "number" ? value : value.toNumber();
}

function readSources(dir: string): string {
  const files: string[] = [];
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith(".rs")) {
        files.push(fs.readFileSync(full, "utf8"));
      }
    }
  };
  walk(dir);
  return files.join("\n");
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
