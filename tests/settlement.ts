import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert } from "chai";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccount,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  mintTo,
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
  VECTOR_CHANNEL_SIGNATURE,
} from "../services/verifier/src/message";
import { SlbBond } from "../target/types/slb_bond";

const BASE_RATE_BPS = 500;
const STEP_UP_BPS = 25;
const STEPPED_RATE_BPS = BASE_RATE_BPS + STEP_UP_BPS;
const VESSEL_IMO = new anchor.BN(1_234_567);
const TARGET_SCALED = new anchor.BN(5_000_000);
const CAPACITY_UNIT_DWT = 0;
const OUTCOME_MET = 1;
const OUTCOME_MISSED_ABSENT = 2;

/** Payment-token base units repaid per bond unit. */
const FACE_VALUE = 1_000_000;
const COUPON_PER_UNIT_BASE = 50_000;
const COUPON_PER_UNIT_STEPPED = 52_500;
const ADMIN_CASH = 10_000_000_000n;

type When = "past" | "soon" | "future";

interface Opened {
  bondId: number;
  bond: PublicKey;
  mint: PublicKey;
  verifierRecord: PublicKey;
  deadline: number;
}

interface Cash {
  mint: PublicKey;
  program: PublicKey;
  adminAccount: PublicKey;
  vault: PublicKey;
}

describe("settlement", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.slbBond as Program<SlbBond>;
  const admin = provider.wallet;
  const payer = (admin as anchor.Wallet).payer;
  const connection = provider.connection;
  const COMMITMENT = provider.opts.commitment ?? "processed";

  const le = (value: number): Buffer => new anchor.BN(value).toArrayLike(Buffer, "le", 8);
  const pda = (seeds: Buffer[]): PublicKey =>
    PublicKey.findProgramAddressSync(seeds, program.programId)[0];
  const bondPda = (bondId: number) =>
    pda([Buffer.from("bond"), admin.publicKey.toBuffer(), le(bondId)]);
  const mintPda = (bond: PublicKey) => pda([Buffer.from("mint"), bond.toBuffer()]);
  const periodPda = (bond: PublicKey, index: number) =>
    pda([Buffer.from("period"), bond.toBuffer(), le(index)]);
  const kpiPda = (bond: PublicKey, index: number) =>
    pda([Buffer.from("kpi"), bond.toBuffer(), le(index)]);
  const verifierPda = (bond: PublicKey, verifier: PublicKey) =>
    pda([Buffer.from("verifier"), bond.toBuffer(), verifier.toBuffer()]);
  const kycPda = (bond: PublicKey, investor: PublicKey) =>
    pda([Buffer.from("kyc"), bond.toBuffer(), investor.toBuffer()]);
  const settlementPda = (bond: PublicKey) => pda([Buffer.from("settlement"), bond.toBuffer()]);
  const couponPda = (bond: PublicKey, index: number) =>
    pda([Buffer.from("coupon"), bond.toBuffer(), le(index)]);
  const receiptPda = (bond: PublicKey, index: number, investor: PublicKey) =>
    pda([Buffer.from("receipt"), bond.toBuffer(), le(index), investor.toBuffer()]);
  const bondToken = (mint: PublicKey, owner: PublicKey) =>
    getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
  const cashToken = (cash: Pick<Cash, "mint" | "program">, owner: PublicKey) =>
    getAssociatedTokenAddressSync(cash.mint, owner, true, cash.program, ASSOCIATED_TOKEN_PROGRAM_ID);

  it("pays 500 bp then 525 bp coupons and redeems the principal at maturity", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(200, verifier.publicKey, "soon");
    const alice = await fundedInvestor();
    const bob = await fundedInvestor();
    await mintUnits(opened, alice.publicKey, 1_000);
    await mintUnits(opened, bob.publicKey, 500);
    await submitMet(opened, verifier);

    const cash = await createCash(opened.bond, TOKEN_PROGRAM_ID);
    const maturity = (await chainUnixTime()) + 12;
    await initSettlement(opened, cash, FACE_VALUE, maturity);

    const settlement = await program.account.settlement.fetch(settlementPda(opened.bond));
    assert.ok(settlement.bond.equals(opened.bond));
    assert.ok(settlement.paymentMint.equals(cash.mint));
    assert.ok(settlement.vault.equals(cash.vault));
    assert.equal(settlement.faceValue.toNumber(), FACE_VALUE);
    assert.equal(settlement.maturityTs.toNumber(), maturity);
    assert.equal(settlement.principalFunded.toNumber(), 0);
    assert.equal(settlement.principalPaid.toNumber(), 0);
    assert.equal(await balance(cash.vault, cash.program), 0n);

    // Before the crank there is no rate to pay.
    await expectCode(fundCoupon(opened, cash, 0), "PeriodNotCranked");
    // Before maturity nobody redeems.
    await expectCode(redeem(opened, cash, alice), "NotMatured");

    await waitUntilClockAfter(opened.deadline);
    await crank(opened, 0);
    const period0 = await program.account.period.fetch(periodPda(opened.bond, 0));
    assert.equal(period0.outcome, OUTCOME_MET);
    assert.equal(period0.rateAfterBps, BASE_RATE_BPS);

    // A pool that does not exist yet cannot pay.
    await expectText(distribute(opened, cash, 0, alice.publicKey), /AccountNotInitialized/);

    await fundCoupon(opened, cash, 0);
    const pool0 = await program.account.couponPool.fetch(couponPda(opened.bond, 0));
    assert.equal(pool0.rateBps, BASE_RATE_BPS);
    assert.equal(pool0.perUnit.toNumber(), COUPON_PER_UNIT_BASE);
    assert.equal(pool0.units.toNumber(), 1_500);
    assert.equal(pool0.funded.toNumber(), 75_000_000);
    assert.equal(pool0.paid.toNumber(), 0);
    assert.equal(await balance(cash.vault, cash.program), 75_000_000n);
    assert.equal(await balance(cash.adminAccount, cash.program), ADMIN_CASH - 75_000_000n);
    // One pool per period.
    await expectText(fundCoupon(opened, cash, 0), /already in use/);

    await distribute(opened, cash, 0, alice.publicKey);
    assert.equal(await balance(cashToken(cash, alice.publicKey), cash.program), 50_000_000n);
    const receipt = await program.account.couponReceipt.fetch(
      receiptPda(opened.bond, 0, alice.publicKey),
    );
    assert.ok(receipt.investor.equals(alice.publicKey));
    assert.equal(receipt.periodIndex.toNumber(), 0);
    assert.equal(receipt.units.toNumber(), 1_000);
    assert.equal(receipt.amount.toNumber(), 50_000_000);

    // The receipt already exists, so the same investor is not paid twice.
    await expectText(distribute(opened, cash, 0, alice.publicKey), /already in use/);
    assert.equal(await balance(cashToken(cash, alice.publicKey), cash.program), 50_000_000n);

    await distribute(opened, cash, 0, bob.publicKey);
    assert.equal(await balance(cashToken(cash, bob.publicKey), cash.program), 25_000_000n);
    const paid0 = await program.account.couponPool.fetch(couponPda(opened.bond, 0));
    assert.equal(paid0.paid.toNumber(), 75_000_000);
    assert.equal(await balance(cash.vault, cash.program), 0n);

    // Period 1 opens already past its deadline: no report, MissedAbsent, 525 bp.
    await openNextPeriod(opened, 1, "past");
    await crank(opened, 1);
    const period1 = await program.account.period.fetch(periodPda(opened.bond, 1));
    assert.equal(period1.outcome, OUTCOME_MISSED_ABSENT);
    assert.equal(period1.rateAfterBps, STEPPED_RATE_BPS);

    await fundCoupon(opened, cash, 1);
    const pool1 = await program.account.couponPool.fetch(couponPda(opened.bond, 1));
    assert.equal(pool1.rateBps, STEPPED_RATE_BPS);
    assert.equal(pool1.perUnit.toNumber(), COUPON_PER_UNIT_STEPPED);
    assert.equal(pool1.funded.toNumber(), 78_750_000);
    await distribute(opened, cash, 1, alice.publicKey);
    assert.equal(
      await balance(cashToken(cash, alice.publicKey), cash.program),
      50_000_000n + 52_500_000n,
    );
    // Bob's period 1 coupon stays in the vault for now.
    assert.equal(await balance(cash.vault, cash.program), 26_250_000n);

    await waitUntilClockAtLeast(maturity);
    await expectCode(redeem(opened, cash, alice), "PrincipalNotFunded");

    await fundPrincipal(opened, cash);
    const funded = await program.account.settlement.fetch(settlementPda(opened.bond));
    assert.equal(funded.principalFunded.toNumber(), 1_500_000_000);
    assert.equal(await balance(cash.vault, cash.program), 26_250_000n + 1_500_000_000n);
    await expectCode(fundPrincipal(opened, cash), "PrincipalAlreadyFunded");

    await redeem(opened, cash, alice);
    assert.equal(await balance(bondToken(opened.mint, alice.publicKey), TOKEN_2022_PROGRAM_ID), 0n);
    assert.equal(
      await balance(cashToken(cash, alice.publicKey), cash.program),
      50_000_000n + 52_500_000n + 1_000_000_000n,
    );
    assert.equal((await getMint(connection, opened.mint, COMMITMENT, TOKEN_2022_PROGRAM_ID)).supply, 500n);
    await expectCode(redeem(opened, cash, alice), "NothingToPay");

    // Redeeming first costs Bob the period 1 coupon nobody distributed to him.
    await redeem(opened, cash, bob);
    assert.equal(
      await balance(cashToken(cash, bob.publicKey), cash.program),
      25_000_000n + 500_000_000n,
    );
    await expectCode(distribute(opened, cash, 1, bob.publicKey), "NothingToPay");

    const closed = await program.account.settlement.fetch(settlementPda(opened.bond));
    assert.equal(closed.principalPaid.toNumber(), 1_500_000_000);
    assert.equal((await getMint(connection, opened.mint, COMMITMENT, TOKEN_2022_PROGRAM_ID)).supply, 0n);
    // Principal cash is gone. Only the unpaid coupon is left.
    assert.equal(await balance(cash.vault, cash.program), 26_250_000n);
    await expectCode(fundPrincipal(opened, cash), "PrincipalAlreadyFunded");
  });

  it("refuses bad settlement terms, a second settlement, and a signer who is not the admin", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(201, verifier.publicKey, "future");
    const cash = await createCash(opened.bond, TOKEN_PROGRAM_ID);
    const now = await chainUnixTime();

    await expectCode(initSettlement(opened, cash, 0, now + 600), "FaceValueZero");
    await expectCode(initSettlement(opened, cash, FACE_VALUE, now - 1), "MaturityNotInFuture");

    // The bond's own mint is not a payment token.
    const ownMint = { mint: opened.mint, program: TOKEN_2022_PROGRAM_ID };
    await expectCode(
      initSettlementBuilder(opened, ownMint, cashToken(ownMint, opened.bond), FACE_VALUE, now + 600).rpc(),
      "PaymentMintMismatch",
    );

    const stranger = await fundedInvestor();
    await expectCode(
      initSettlementBuilder(opened, cash, cash.vault, FACE_VALUE, now + 600, stranger.publicKey)
        .signers([stranger])
        .rpc(),
      "Unauthorized",
    );
    assert.isNull(await connection.getAccountInfo(settlementPda(opened.bond)));

    await initSettlement(opened, cash, FACE_VALUE, now + 600);
    await expectText(initSettlement(opened, cash, FACE_VALUE, now + 900), /already in use/);
    const settlement = await program.account.settlement.fetch(settlementPda(opened.bond));
    assert.equal(settlement.maturityTs.toNumber(), now + 600);

    // The period is still open.
    await expectCode(fundCoupon(opened, cash, 0), "PeriodNotCranked");
  });

  it("takes a Token-2022 payment mint and rejects a wrong mint, vault, or funder", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(202, verifier.publicKey, "past");
    const investor = await fundedInvestor();
    await mintUnits(opened, investor.publicKey, 10);
    const cash = await createCash(opened.bond, TOKEN_2022_PROGRAM_ID);
    const other = await createCash(opened.bond, TOKEN_PROGRAM_ID);
    await initSettlement(opened, cash, FACE_VALUE, (await chainUnixTime()) + 600);
    await crank(opened, 0);

    const stranger = await fundedInvestor();
    await expectCode(
      fundCouponBuilder(opened, cash, 0, stranger.publicKey).signers([stranger]).rpc(),
      "Unauthorized",
    );
    // Another mint, with the admin's account and a vault for that mint.
    await createAssociatedTokenAccount(
      connection, payer, other.mint, opened.bond, { commitment: "confirmed" },
      other.program, ASSOCIATED_TOKEN_PROGRAM_ID, true,
    );
    await expectCode(fundCoupon(opened, other, 0), "PaymentMintMismatch");
    assert.isNull(await connection.getAccountInfo(couponPda(opened.bond, 0)));

    await fundCoupon(opened, cash, 0);
    const pool = await program.account.couponPool.fetch(couponPda(opened.bond, 0));
    assert.equal(pool.rateBps, STEPPED_RATE_BPS);
    assert.equal(pool.funded.toNumber(), 10 * COUPON_PER_UNIT_STEPPED);

    // The admin's own token account is not the vault.
    await expectCode(
      distributeBuilder(opened, cash, 0, investor.publicKey, cash.adminAccount).rpc(),
      "VaultMismatch",
    );
    // Someone else's bond units do not stand in for the investor's.
    await expectCode(
      distributeBuilder(opened, cash, 0, stranger.publicKey, cash.vault)
        .accounts({ investorBondToken: bondToken(opened.mint, investor.publicKey) })
        .rpc(),
      "InvestorTokenNotAta",
    );

    // Anyone can pay the investor. The investor does not sign.
    await distributeBuilder(opened, cash, 0, investor.publicKey, cash.vault, stranger.publicKey)
      .signers([stranger])
      .rpc();
    assert.equal(
      await balance(cashToken(cash, investor.publicKey), cash.program),
      BigInt(10 * COUPON_PER_UNIT_STEPPED),
    );
    await expectCode(redeem(opened, cash, investor), "NotMatured");
  });

  async function openBond(bondId: number, verifier: PublicKey, when: When): Promise<Opened> {
    const bond = bondPda(bondId);
    const mint = mintPda(bond);
    const window = await windowFor(when);
    await program.methods
      .initializeBond(
        new anchor.BN(bondId),
        VESSEL_IMO,
        CAPACITY_UNIT_DWT,
        verifier,
        BASE_RATE_BPS,
        STEP_UP_BPS,
        new anchor.BN(window.start),
        new anchor.BN(window.end),
        new anchor.BN(window.deadline),
        TARGET_SCALED,
      )
      .accounts({
        admin: admin.publicKey,
        bond,
        mint,
        period: periodPda(bond, 0),
        verifierRecord: verifierPda(bond, verifier),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    return { bondId, bond, mint, verifierRecord: verifierPda(bond, verifier), deadline: window.deadline };
  }

  async function windowFor(when: When): Promise<{ start: number; end: number; deadline: number }> {
    const now = await chainUnixTime();
    if (when === "past") {
      return { start: now - 300, end: now - 200, deadline: now - 100 };
    }
    const ahead = when === "soon" ? 4 : 3_600;
    return { start: now - 60, end: now + ahead, deadline: now + ahead };
  }

  async function openNextPeriod(opened: Opened, index: number, when: When) {
    const window = await windowFor(when);
    await program.methods
      .openNextPeriod(
        new anchor.BN(opened.bondId),
        new anchor.BN(index),
        new anchor.BN(window.start),
        new anchor.BN(window.end),
        new anchor.BN(window.deadline),
        TARGET_SCALED,
      )
      .accounts({
        admin: admin.publicKey,
        bond: opened.bond,
        previousPeriod: periodPda(opened.bond, index - 1),
        period: periodPda(opened.bond, index),
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  }

  async function fundedInvestor(): Promise<Keypair> {
    const investor = Keypair.generate();
    await provider.sendAndConfirm(
      new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: admin.publicKey,
          toPubkey: investor.publicKey,
          lamports: 100_000_000,
        }),
      ),
    );
    return investor;
  }

  async function mintUnits(opened: Opened, investor: PublicKey, amount: number) {
    const kyc = kycPda(opened.bond, investor);
    await program.methods
      .addKyc(new anchor.BN(opened.bondId))
      .accounts({
        admin: admin.publicKey,
        bond: opened.bond,
        investor,
        kyc,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    await program.methods
      .mintToInvestor(new anchor.BN(opened.bondId), new anchor.BN(amount))
      .accounts({
        admin: admin.publicKey,
        bond: opened.bond,
        mint: opened.mint,
        investor,
        kyc,
        investorToken: bondToken(opened.mint, investor),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  }

  async function submitMet(opened: Opened, verifier: Keypair) {
    const signed = signReport({
      secretKey: verifier.secretKey,
      bond: opened.bond,
      vesselImo: VESSEL_IMO.toNumber(),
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
        VESSEL_IMO,
        new anchor.BN(0),
        new anchor.BN(MET_ATTAINED_SCALED),
        MET_RATING,
        Array.from(MET_COMMITMENT),
        Array.from(VECTOR_CHANNEL_SIGNATURE),
      )
      .accounts({
        payer: admin.publicKey,
        bond: opened.bond,
        period: periodPda(opened.bond, 0),
        verifierRecord: opened.verifierRecord,
        kpiReport: kpiPda(opened.bond, 0),
        ixSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    await provider.sendAndConfirm(new Transaction().add(ed25519, submitIx));
  }

  function crank(opened: Opened, index: number): Promise<string> {
    return program.methods
      .crankPeriod(new anchor.BN(opened.bondId), new anchor.BN(index))
      .accounts({
        payer: admin.publicKey,
        bond: opened.bond,
        period: periodPda(opened.bond, index),
        kpiReport: kpiPda(opened.bond, index),
        mint: opened.mint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
      })
      .rpc();
  }

  /** A payment mint with decimals 0, and cash in the admin's account. */
  async function createCash(bond: PublicKey, tokenProgram: PublicKey): Promise<Cash> {
    const mint = await createMint(
      connection, payer, admin.publicKey, null, 0, undefined, { commitment: "confirmed" }, tokenProgram,
    );
    const adminAccount = await createAssociatedTokenAccount(
      connection, payer, mint, admin.publicKey, { commitment: "confirmed" },
      tokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    await mintTo(
      connection, payer, mint, adminAccount, payer, ADMIN_CASH, [], { commitment: "confirmed" }, tokenProgram,
    );
    const cash = { mint, program: tokenProgram };
    return { ...cash, adminAccount, vault: cashToken(cash, bond) };
  }

  function initSettlementBuilder(
    opened: Opened,
    cash: Pick<Cash, "mint" | "program">,
    vault: PublicKey,
    faceValue: number,
    maturity: number,
    signer: PublicKey = admin.publicKey,
  ) {
    return program.methods
      .initSettlement(new anchor.BN(opened.bondId), new anchor.BN(faceValue), new anchor.BN(maturity))
      .accounts({
        admin: signer,
        bond: opened.bond,
        settlement: settlementPda(opened.bond),
        paymentMint: cash.mint,
        vault,
        paymentTokenProgram: cash.program,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      });
  }

  function initSettlement(opened: Opened, cash: Cash, faceValue: number, maturity: number) {
    return initSettlementBuilder(opened, cash, cash.vault, faceValue, maturity).rpc();
  }

  function fundCouponBuilder(
    opened: Opened,
    cash: Cash,
    index: number,
    signer: PublicKey = admin.publicKey,
  ) {
    return program.methods
      .fundCoupon(new anchor.BN(opened.bondId), new anchor.BN(index))
      .accounts({
        admin: signer,
        bond: opened.bond,
        settlement: settlementPda(opened.bond),
        period: periodPda(opened.bond, index),
        couponPool: couponPda(opened.bond, index),
        bondMint: opened.mint,
        paymentMint: cash.mint,
        adminPayment: cash.adminAccount,
        vault: cash.vault,
        paymentTokenProgram: cash.program,
        systemProgram: SystemProgram.programId,
      });
  }

  function fundCoupon(opened: Opened, cash: Cash, index: number) {
    return fundCouponBuilder(opened, cash, index).rpc();
  }

  function distributeBuilder(
    opened: Opened,
    cash: Cash,
    index: number,
    investor: PublicKey,
    vault: PublicKey,
    signer: PublicKey = admin.publicKey,
  ) {
    return program.methods
      .distributeCoupon(new anchor.BN(opened.bondId), new anchor.BN(index))
      .accounts({
        payer: signer,
        bond: opened.bond,
        settlement: settlementPda(opened.bond),
        couponPool: couponPda(opened.bond, index),
        investor,
        investorBondToken: bondToken(opened.mint, investor),
        receipt: receiptPda(opened.bond, index, investor),
        paymentMint: cash.mint,
        investorPayment: cashToken(cash, investor),
        vault,
        paymentTokenProgram: cash.program,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      });
  }

  function distribute(opened: Opened, cash: Cash, index: number, investor: PublicKey) {
    return distributeBuilder(opened, cash, index, investor, cash.vault).rpc();
  }

  function fundPrincipal(opened: Opened, cash: Cash) {
    return program.methods
      .fundPrincipal(new anchor.BN(opened.bondId))
      .accounts({
        admin: admin.publicKey,
        bond: opened.bond,
        settlement: settlementPda(opened.bond),
        bondMint: opened.mint,
        paymentMint: cash.mint,
        adminPayment: cash.adminAccount,
        vault: cash.vault,
        paymentTokenProgram: cash.program,
      })
      .rpc();
  }

  function redeem(opened: Opened, cash: Cash, investor: Keypair) {
    return program.methods
      .redeemPrincipal(new anchor.BN(opened.bondId))
      .accounts({
        investor: investor.publicKey,
        bond: opened.bond,
        settlement: settlementPda(opened.bond),
        bondMint: opened.mint,
        investorBondToken: bondToken(opened.mint, investor.publicKey),
        paymentMint: cash.mint,
        investorPayment: cashToken(cash, investor.publicKey),
        vault: cash.vault,
        bondTokenProgram: TOKEN_2022_PROGRAM_ID,
        paymentTokenProgram: cash.program,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([investor])
      .rpc();
  }

  async function balance(account: PublicKey, tokenProgram: PublicKey): Promise<bigint> {
    // `rpc()` returns at the provider commitment, so read at that level too.
    return (await getAccount(connection, account, COMMITMENT, tokenProgram)).amount;
  }

  async function chainUnixTime(): Promise<number> {
    const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY);
    if (info === null) {
      throw new Error("clock sysvar missing");
    }
    return Number(info.data.readBigInt64LE(32));
  }

  async function waitUntilClockAtLeast(target: number): Promise<number> {
    const started = Date.now();
    for (;;) {
      const now = await chainUnixTime();
      if (now >= target) {
        return now;
      }
      if (Date.now() - started > 60_000) {
        throw new Error(`clock stayed at ${now}; waiting for ${target}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  function waitUntilClockAfter(deadline: number): Promise<number> {
    return waitUntilClockAtLeast(deadline + 1);
  }

  async function expectCode(pending: Promise<unknown>, code: string) {
    await expectText(pending, new RegExp(`\\b${code}\\b`));
  }

  async function expectText(pending: Promise<unknown>, pattern: RegExp) {
    let text: string;
    try {
      await pending;
    } catch (err) {
      text = errorText(err);
      assert.match(text, pattern, text);
      return;
    }
    assert.fail(`instruction should have failed with ${pattern}`);
  }
});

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
