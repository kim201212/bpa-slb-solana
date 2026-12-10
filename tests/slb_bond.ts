import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  AccountState,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createInitializeDefaultAccountStateInstruction,
  createTransferCheckedInstruction,
  createInitializeInterestBearingMintInstruction,
  createInitializeMint2Instruction,
  createThawAccountInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getDefaultAccountState,
  getExtensionData,
  getExtensionTypes,
  getInterestBearingMintConfigState,
  getMintLen,
  unpackMint,
} from "@solana/spl-token";
import {
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { SlbBond } from "../target/types/slb_bond";
import { loadKeypair } from "../services/verifier/src/keypair";
import { encodeKpiMessage, KPI_MESSAGE_LEN } from "../services/verifier/src/message";

// Demo coupon and target from the architecture doc. The program does not read
// an IMO reduction factor; these numbers are the init arguments.
const DEMO_BASE_RATE_BPS = 500;
const DEMO_STEP_UP_BPS = 25;
const DEMO_VESSEL_IMO = new anchor.BN(1_234_567);
const DEMO_TARGET_SCALED = new anchor.BN(5_000_000);
const CAPACITY_UNIT_DWT = 0;
const MINT_AMOUNT = new anchor.BN(42);
const SECOND_MINT_AMOUNT = new anchor.BN(8);

// `getMintLen` is the client of `ExtensionType::try_calculate_account_len`:
// TLV length + Account::LEN (165) + the account-type byte, plus 2 only when
// that sum is Multisig::LEN (355). The program allocates with the Rust helper
// on `PodMint`. For this non-empty list the two agree.
const MINT_EXTENSIONS = [
  ExtensionType.DefaultAccountState,
  ExtensionType.InterestBearingConfig,
];

describe("slb_bond", () => {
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

  const kycPda = (bond: PublicKey, investor: PublicKey): PublicKey =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("kyc"), bond.toBuffer(), investor.toBuffer()],
      program.programId,
    )[0];

  const investorAta = (mint: PublicKey, investor: PublicKey): PublicKey =>
    getAssociatedTokenAddressSync(
      mint,
      investor,
      false,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

  it("initializes the mint, period 0, and the first verifier, and reads the demo terms back", async () => {
    const bondId = 0;
    const now = await chainUnixTime();
    const verifier = loadKeypair(
      path.join(__dirname, "../fixtures/keys/verifier.json"),
    ).publicKey;
    const window = demoWindow(now, verifier);
    const bond = bondPda(bondId);
    const mint = mintPda(bond);
    const period = periodPda(bond);
    const verifierRecord = verifierPda(bond, verifier);
    const helperLen = getMintLen(MINT_EXTENSIONS);

    await sendInitialize(
      bondId,
      DEMO_BASE_RATE_BPS,
      DEMO_STEP_UP_BPS,
      CAPACITY_UNIT_DWT,
      window,
    );

    const bondAccount = await program.account.bond.fetch(bond);
    assert.ok(bondAccount.originalAdmin.equals(admin.publicKey));
    assert.ok(bondAccount.currentAdmin.equals(admin.publicKey));
    assert.ok(bondAccount.pendingAdmin.equals(PublicKey.default));
    assert.ok(bondAccount.mint.equals(mint));
    assert.ok(bondAccount.vesselImo.eq(DEMO_VESSEL_IMO));
    assert.equal(bondAccount.capacityUnit, CAPACITY_UNIT_DWT);
    assert.equal(bondAccount.baseRateBps, DEMO_BASE_RATE_BPS);
    assert.equal(bondAccount.stepUpBps, DEMO_STEP_UP_BPS);
    assert.equal(bondAccount.currentRateBps, DEMO_BASE_RATE_BPS);
    assert.equal(bondAccount.steppedUp, false);
    assert.ok(bondAccount.nextPeriodIndex.eq(new anchor.BN(1)));

    const info = await provider.connection.getAccountInfo(mint);
    if (info === null) {
      throw new Error("mint account missing after initialize_bond");
    }
    assert.ok(info.owner.equals(TOKEN_2022_PROGRAM_ID));
    assert.equal(info.data.length, helperLen);
    const rent = await provider.connection.getMinimumBalanceForRentExemption(
      info.data.length,
    );
    assert.ok(info.lamports >= rent);

    const mintState = unpackMint(mint, info, TOKEN_2022_PROGRAM_ID);
    if (mintState.mintAuthority === null || mintState.freezeAuthority === null) {
      throw new Error("mint is missing a bond PDA authority");
    }
    assert.ok(mintState.mintAuthority.equals(bond));
    assert.ok(mintState.freezeAuthority.equals(bond));
    assert.equal(mintState.decimals, 0);

    assert.deepEqual(getExtensionTypes(mintState.tlvData), MINT_EXTENSIONS);
    const defaultState = getDefaultAccountState(mintState);
    if (defaultState === null) {
      throw new Error("DefaultAccountState extension missing");
    }
    assert.equal(defaultState.state, AccountState.Frozen);

    const interest = getInterestBearingMintConfigState(mintState);
    if (interest === null) {
      throw new Error("InterestBearingConfig extension missing");
    }
    assert.ok(interest.rateAuthority.equals(bond));
    assert.equal(interest.currentRate, DEMO_BASE_RATE_BPS);
    assert.isNull(
      getExtensionData(ExtensionType.ConfidentialTransferMint, mintState.tlvData),
    );

    const periodAccount = await program.account.period.fetch(period);
    assert.ok(periodAccount.bond.equals(bond));
    assert.ok(periodAccount.index.eq(new anchor.BN(0)));
    assert.ok(periodAccount.periodStart.eq(window.start));
    assert.ok(periodAccount.periodEnd.eq(window.end));
    assert.ok(periodAccount.reportDeadline.eq(window.deadline));
    assert.ok(periodAccount.targetScaled.eq(DEMO_TARGET_SCALED));
    assert.equal(periodAccount.outcome, 0);
    assert.equal(periodAccount.rateAfterBps, 0);
    assert.ok(periodAccount.crankedAt.eq(new anchor.BN(0)));
    assert.ok(periodAccount.onTimeAttainedScaled.eq(new anchor.BN(0)));
    assert.deepEqual(Array.from(periodAccount.onTimeCommitment), new Array(32).fill(0));

    const after = await chainUnixTime();
    assert.isAbove(
      periodAccount.reportDeadline.toNumber(),
      after,
      "report deadline must still be in the future",
    );

    const record = await program.account.verifierRecord.fetch(verifierRecord);
    assert.ok(record.bond.equals(bond));
    assert.ok(record.verifier.equals(verifier));
    assert.equal(record.active, true);
  });

  it("rejects a period window that is empty or whose deadline precedes period end", async () => {
    await expectWindowRejects(
      10,
      new anchor.BN(1_000),
      new anchor.BN(1_000),
      new anchor.BN(2_000),
      "PeriodStartNotBeforeEnd",
    );
    await expectWindowRejects(
      11,
      new anchor.BN(1_500),
      new anchor.BN(1_000),
      new anchor.BN(2_000),
      "PeriodStartNotBeforeEnd",
    );
    await expectWindowRejects(
      12,
      new anchor.BN(1_000),
      new anchor.BN(2_000),
      new anchor.BN(1_999),
      "PeriodEndAfterDeadline",
    );
  });

  it("accepts a report deadline equal to period end", async () => {
    const now = await chainUnixTime();
    const bondId = 4;
    const verifier = Keypair.generate().publicKey;
    const window = demoWindow(now, verifier, 150);
    await sendInitialize(
      bondId,
      DEMO_BASE_RATE_BPS,
      DEMO_STEP_UP_BPS,
      CAPACITY_UNIT_DWT,
      window,
    );
    const period = await program.account.period.fetch(periodPda(bondPda(bondId)));
    assert.ok(period.periodEnd.eq(period.reportDeadline));
    assert.ok(period.periodStart.lt(period.periodEnd));
    assert.ok(period.targetScaled.eq(DEMO_TARGET_SCALED));
  });

  it("rejects a Token-2022 init of the same two extensions at helper-1 and helper+1", async () => {
    const helperLen = getMintLen(MINT_EXTENSIONS);
    for (const space of [helperLen - 1, helperLen + 1]) {
      const mintKp = Keypair.generate();
      const lamports = await provider.connection.getMinimumBalanceForRentExemption(
        space,
      );
      const tx = new Transaction().add(
        SystemProgram.createAccount({
          fromPubkey: admin.publicKey,
          newAccountPubkey: mintKp.publicKey,
          lamports,
          space,
          programId: TOKEN_2022_PROGRAM_ID,
        }),
        createInitializeDefaultAccountStateInstruction(
          mintKp.publicKey,
          AccountState.Frozen,
          TOKEN_2022_PROGRAM_ID,
        ),
        createInitializeInterestBearingMintInstruction(
          mintKp.publicKey,
          admin.publicKey,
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
      try {
        await provider.sendAndConfirm(tx, [mintKp]);
        assert.fail(`Token-2022 init of ${space} bytes should have failed`);
      } catch (err) {
        const text = errorText(err);
        assert.match(
          text,
          /invalid account data/i,
          `expected InvalidAccountData for ${space} bytes, got: ${text}`,
        );
      }
    }
  });

  it("rejects a stepped rate that does not fit in i16", async () => {
    // 32767 is i16::MAX. One more basis point does not fit.
    await expectInitRejects(1, 32_767, 1, CAPACITY_UNIT_DWT, "RateDoesNotFitI16");
    // The sum also overflows u16. It still does not fit in i16.
    await expectInitRejects(2, 40_000, 40_000, CAPACITY_UNIT_DWT, "RateDoesNotFitI16");
  });

  it("rejects a capacity unit other than DWT", async () => {
    await expectInitRejects(
      3,
      DEMO_BASE_RATE_BPS,
      DEMO_STEP_UP_BPS,
      1,
      "CapacityUnitNotDwt",
    );
  });

  it("lets only the bond admin add and deactivate verifiers and KYC records", async () => {
    const bondId = 5;
    const now = await chainUnixTime();
    const firstVerifier = Keypair.generate().publicKey;
    await sendInitialize(
      bondId,
      DEMO_BASE_RATE_BPS,
      DEMO_STEP_UP_BPS,
      CAPACITY_UNIT_DWT,
      demoWindow(now, firstVerifier),
    );
    const bond = bondPda(bondId);
    const stranger = Keypair.generate();
    await fund(stranger.publicKey);

    const verifier = Keypair.generate().publicKey;
    const verifierRecord = verifierPda(bond, verifier);
    await expectUnauthorized(
      program.methods
        .addVerifier(new anchor.BN(bondId))
        .accounts({
          admin: stranger.publicKey,
          bond,
          verifier,
          verifierRecord,
          systemProgram: SystemProgram.programId,
        })
        .signers([stranger])
        .rpc(),
    );

    await program.methods
      .addVerifier(new anchor.BN(bondId))
      .accounts({
        admin: admin.publicKey,
        bond,
        verifier,
        verifierRecord,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    let record = await program.account.verifierRecord.fetch(verifierRecord);
    assert.equal(record.active, true);
    assert.ok(record.verifier.equals(verifier));
    assert.ok(record.bond.equals(bond));

    await expectUnauthorized(
      program.methods
        .deactivateVerifier(new anchor.BN(bondId))
        .accounts({
          admin: stranger.publicKey,
          bond,
          verifier,
          verifierRecord,
        })
        .signers([stranger])
        .rpc(),
    );
    record = await program.account.verifierRecord.fetch(verifierRecord);
    assert.equal(record.active, true);

    await program.methods
      .deactivateVerifier(new anchor.BN(bondId))
      .accounts({
        admin: admin.publicKey,
        bond,
        verifier,
        verifierRecord,
      })
      .rpc();
    record = await program.account.verifierRecord.fetch(verifierRecord);
    assert.equal(record.active, false);

    const investor = Keypair.generate().publicKey;
    const kyc = kycPda(bond, investor);
    await expectUnauthorized(
      program.methods
        .addKyc(new anchor.BN(bondId))
        .accounts({
          admin: stranger.publicKey,
          bond,
          investor,
          kyc,
          systemProgram: SystemProgram.programId,
        })
        .signers([stranger])
        .rpc(),
    );

    await program.methods
      .addKyc(new anchor.BN(bondId))
      .accounts({
        admin: admin.publicKey,
        bond,
        investor,
        kyc,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    let kycAccount = await program.account.kycRecord.fetch(kyc);
    assert.equal(kycAccount.active, true);
    assert.ok(kycAccount.investor.equals(investor));
    assert.ok(kycAccount.bond.equals(bond));

    await expectUnauthorized(deactivateKyc(bondId, investor, stranger));
    kycAccount = await program.account.kycRecord.fetch(kyc);
    assert.equal(kycAccount.active, true);

    await deactivateKyc(bondId, investor);
    kycAccount = await program.account.kycRecord.fetch(kyc);
    assert.equal(kycAccount.active, false);
  });

  it("deactivates KYC when the associated token account exists and is still frozen", async () => {
    const bondId = 7;
    const now = await chainUnixTime();
    await sendInitialize(
      bondId,
      DEMO_BASE_RATE_BPS,
      DEMO_STEP_UP_BPS,
      CAPACITY_UNIT_DWT,
      demoWindow(now, Keypair.generate().publicKey),
    );
    const bond = bondPda(bondId);
    const mint = mintPda(bond);
    const investor = Keypair.generate().publicKey;
    const tokenAccount = investorAta(mint, investor);
    await provider.sendAndConfirm(
      new Transaction().add(
        createAssociatedTokenAccountInstruction(
          admin.publicKey,
          tokenAccount,
          investor,
          mint,
          TOKEN_2022_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        ),
      ),
    );
    await assertFrozenZero(tokenAccount, "before deactivate");

    const kyc = kycPda(bond, investor);
    await program.methods
      .addKyc(new anchor.BN(bondId))
      .accounts({
        admin: admin.publicKey,
        bond,
        investor,
        kyc,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    await deactivateKyc(bondId, investor);

    const kycAccount = await program.account.kycRecord.fetch(kyc);
    assert.equal(kycAccount.active, false);
    await assertFrozenZero(tokenAccount, "after deactivate of a never-minted account");
  });

  it("thaws and mints only for an active KYC record, freezes that account on deactivate, and a direct admin thaw fails", async () => {
    const bondId = 6;
    const now = await chainUnixTime();
    const verifier = Keypair.generate().publicKey;
    await sendInitialize(
      bondId,
      DEMO_BASE_RATE_BPS,
      DEMO_STEP_UP_BPS,
      CAPACITY_UNIT_DWT,
      demoWindow(now, verifier),
    );
    const bond = bondPda(bondId);
    const mint = mintPda(bond);

    const outsider = Keypair.generate();
    const outsiderAta = investorAta(mint, outsider.publicKey);
    await provider.sendAndConfirm(
      new Transaction().add(
        createAssociatedTokenAccountInstruction(
          admin.publicKey,
          outsiderAta,
          outsider.publicKey,
          mint,
          TOKEN_2022_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        ),
      ),
    );
    await assertFrozenZero(outsiderAta, "after create");

    try {
      await provider.sendAndConfirm(
        new Transaction().add(
          createThawAccountInstruction(
            outsiderAta,
            mint,
            admin.publicKey,
            [],
            TOKEN_2022_PROGRAM_ID,
          ),
        ),
      );
      assert.fail("Token-2022 thaw with the admin key should fail");
    } catch (err) {
      const text = errorText(err);
      assert.match(
        text,
        /owner does not match|OwnerMismatch|custom program error: 0x4/i,
        text,
      );
    }
    await assertFrozenZero(outsiderAta, "after admin thaw");

    try {
      await mintToInvestor(bondId, outsider.publicKey, outsiderAta, MINT_AMOUNT);
      assert.fail("mint without a KYC record should fail");
    } catch (err) {
      const text = errorText(err);
      assert.match(text, /AccountNotInitialized/, text);
    }
    await assertFrozenZero(outsiderAta, "after mint without kyc");

    const investor = Keypair.generate();
    const investorToken = investorAta(mint, investor.publicKey);
    const kyc = kycPda(bond, investor.publicKey);
    await program.methods
      .addKyc(new anchor.BN(bondId))
      .accounts({
        admin: admin.publicKey,
        bond,
        investor: investor.publicKey,
        kyc,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const stranger = Keypair.generate();
    await fund(stranger.publicKey);
    await expectUnauthorized(
      mintToInvestor(
        bondId,
        investor.publicKey,
        investorToken,
        MINT_AMOUNT,
        stranger,
      ),
    );

    await mintToInvestor(bondId, investor.publicKey, investorToken, MINT_AMOUNT);
    let held = await readToken(investorToken, "after first mint");
    assert.isFalse(held.isFrozen);
    assert.equal(held.amount, BigInt(MINT_AMOUNT.toString()));

    await mintToInvestor(
      bondId,
      investor.publicKey,
      investorToken,
      SECOND_MINT_AMOUNT,
    );
    held = await readToken(investorToken, "after second mint");
    assert.equal(
      held.amount,
      BigInt(MINT_AMOUNT.add(SECOND_MINT_AMOUNT).toString()),
    );

    const recipient = Keypair.generate();
    const recipientToken = investorAta(mint, recipient.publicKey);
    await program.methods
      .addKyc(new anchor.BN(bondId))
      .accounts({
        admin: admin.publicKey,
        bond,
        investor: recipient.publicKey,
        kyc: kycPda(bond, recipient.publicKey),
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    await mintToInvestor(bondId, recipient.publicKey, recipientToken, new anchor.BN(1));

    await deactivateKyc(bondId, investor.publicKey);
    try {
      await mintToInvestor(bondId, investor.publicKey, investorToken, new anchor.BN(1));
      assert.fail("mint with an inactive KYC record should fail");
    } catch (err) {
      assert.include(errorText(err), "KycNotActive", errorText(err));
    }
    try {
      await provider.sendAndConfirm(
        new Transaction().add(
          createTransferCheckedInstruction(
            investorToken,
            mint,
            recipientToken,
            investor.publicKey,
            1,
            0,
            [],
            TOKEN_2022_PROGRAM_ID,
          ),
        ),
        [investor],
      );
      assert.fail("transfer from a deactivated investor should fail");
    } catch (err) {
      const text = errorText(err);
      assert.match(text, /frozen|AccountFrozen|custom program error: 0x11/i, text);
    }
    held = await readToken(investorToken, "after deactivated kyc");
    assert.isTrue(held.isFrozen, "deactivated investor token account should be frozen");
    assert.equal(
      held.amount,
      BigInt(MINT_AMOUNT.add(SECOND_MINT_AMOUNT).toString()),
    );

    await assertFrozenZero(outsiderAta, "outsider at end");
  });

  it("does not hard-code a MEPC reduction factor in the program", () => {
    const source = readProgramSources();
    assert.include(source, "try_calculate_account_len::<PodMint>");
    assert.notMatch(source, /MEPC/);
    assert.notMatch(source, /1984/);
    assert.notMatch(source, /0\.489/);
  });

  async function chainUnixTime(): Promise<number> {
    const info = await provider.connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY);
    if (info === null) {
      throw new Error("clock sysvar missing");
    }
    return Number(info.data.readBigInt64LE(32));
  }

  function demoWindow(
    now: number,
    verifier: PublicKey,
    deadlineOffset = 210,
  ): {
    start: anchor.BN;
    end: anchor.BN;
    deadline: anchor.BN;
    target: anchor.BN;
    verifier: PublicKey;
  } {
    return {
      start: new anchor.BN(now),
      end: new anchor.BN(now + 150),
      deadline: new anchor.BN(now + deadlineOffset),
      target: DEMO_TARGET_SCALED,
      verifier,
    };
  }

  async function sendInitialize(
    bondId: number,
    baseRateBps: number,
    stepUpBps: number,
    capacityUnit: number,
    window: {
      start: anchor.BN;
      end: anchor.BN;
      deadline: anchor.BN;
      target: anchor.BN;
      verifier: PublicKey;
    },
  ) {
    const bond = bondPda(bondId);
    const mint = mintPda(bond);
    await program.methods
      .initializeBond(
        new anchor.BN(bondId),
        DEMO_VESSEL_IMO,
        capacityUnit,
        window.verifier,
        baseRateBps,
        stepUpBps,
        window.start,
        window.end,
        window.deadline,
        window.target,
      )
      .accounts({
        admin: admin.publicKey,
        bond,
        mint,
        period: periodPda(bond),
        verifierRecord: verifierPda(bond, window.verifier),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  }

  async function expectInitRejects(
    bondId: number,
    baseRateBps: number,
    stepUpBps: number,
    capacityUnit: number,
    code: string,
  ) {
    const verifier = Keypair.generate().publicKey;
    try {
      await sendInitialize(
        bondId,
        baseRateBps,
        stepUpBps,
        capacityUnit,
        {
          start: new anchor.BN(1_000),
          end: new anchor.BN(2_000),
          deadline: new anchor.BN(3_000),
          target: DEMO_TARGET_SCALED,
          verifier,
        },
      );
      assert.fail(`initialize_bond should have failed with ${code}`);
    } catch (err) {
      const text = errorText(err);
      assert.include(text, code, text);
    }
  }

  async function expectWindowRejects(
    bondId: number,
    start: anchor.BN,
    end: anchor.BN,
    deadline: anchor.BN,
    code: string,
  ) {
    try {
      await sendInitialize(bondId, DEMO_BASE_RATE_BPS, DEMO_STEP_UP_BPS, CAPACITY_UNIT_DWT, {
        start,
        end,
        deadline,
        target: DEMO_TARGET_SCALED,
        verifier: Keypair.generate().publicKey,
      });
      assert.fail(`initialize_bond should have failed with ${code}`);
    } catch (err) {
      const text = errorText(err);
      assert.include(text, code, text);
    }
  }

  async function deactivateKyc(
    bondId: number,
    investor: PublicKey,
    signer: Keypair | null = null,
  ) {
    const bond = bondPda(bondId);
    const mint = mintPda(bond);
    const builder = program.methods
      .deactivateKyc(new anchor.BN(bondId))
      .accounts({
        admin: signer === null ? admin.publicKey : signer.publicKey,
        bond,
        mint,
        investor,
        kyc: kycPda(bond, investor),
        investorToken: investorAta(mint, investor),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
      });
    if (signer !== null) {
      builder.signers([signer]);
    }
    await builder.rpc();
  }

  async function mintToInvestor(
    bondId: number,
    investor: PublicKey,
    tokenAccount: PublicKey,
    amount: anchor.BN,
    signer: Keypair | null = null,
  ) {
    const bond = bondPda(bondId);
    const builder = program.methods
      .mintToInvestor(new anchor.BN(bondId), amount)
      .accounts({
        admin: signer === null ? admin.publicKey : signer.publicKey,
        bond,
        mint: mintPda(bond),
        investor,
        kyc: kycPda(bond, investor),
        investorToken: tokenAccount,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      });
    if (signer !== null) {
      builder.signers([signer]);
    }
    await builder.rpc();
  }

  async function readToken(tokenAccount: PublicKey, label: string) {
    // Match the provider commitment. A stricter commitment than the one
    // `sendAndConfirm` waited for can miss an account that already landed.
    const info = await provider.connection.getAccountInfo(tokenAccount);
    if (info === null) {
      throw new Error(`missing token account (${label}): ${tokenAccount.toBase58()}`);
    }
    return getAccount(
      provider.connection,
      tokenAccount,
      provider.connection.commitment,
      TOKEN_2022_PROGRAM_ID,
    );
  }

  async function assertFrozenZero(tokenAccount: PublicKey, label: string) {
    const account = await readToken(tokenAccount, label);
    assert.isTrue(account.isFrozen, "token account should stay frozen");
    assert.equal(account.amount, 0n);
  }

  async function fund(pubkey: PublicKey) {
    const signature = await provider.connection.requestAirdrop(pubkey, 1_000_000_000);
    const latest = await provider.connection.getLatestBlockhash();
    await provider.connection.confirmTransaction({
      signature,
      blockhash: latest.blockhash,
      lastValidBlockHeight: latest.lastValidBlockHeight,
    });
  }

  async function expectUnauthorized(pending: Promise<string>) {
    try {
      await pending;
      assert.fail("instruction should have failed with Unauthorized");
    } catch (err) {
      const text = errorText(err);
      assert.include(text, "Unauthorized", text);
    }
  }
});

describe("kpi message", () => {
  it("matches the Rust encoder on the met fixture", () => {
    const vector = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../fixtures/kpi/message-vector.json"), "utf8"),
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
  });
});

function readProgramSources(): string {
  const root = path.join(__dirname, "../programs");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith(".rs")) {
        files.push(fs.readFileSync(full, "utf8"));
      }
    }
  };
  walk(root);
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
