import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert } from "chai";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccount,
  createInitializeMintInstruction,
  createTransferCheckedInstruction,
  createInitializeTransferFeeConfigInstruction,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getMintLen,
  mintTo,
} from "@solana/spl-token";
import {
  AccountMeta,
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
const OUTCOME_NOT_OBSERVED = 4;
const OUTCOME_MISSED_UNAUDITED = 5;
const OUTCOME_MISSED_AUDIT_MISMATCH = 6;
const AUDIT_MATCH = 1;
const AUDIT_MISMATCH = 2;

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
  const auditPda = (bond: PublicKey, index: number) =>
    pda([Buffer.from("audit"), bond.toBuffer(), le(index)]);
  const couponPda = (bond: PublicKey, index: number) =>
    pda([Buffer.from("coupon"), bond.toBuffer(), le(index)]);
  const bondToken = (mint: PublicKey, owner: PublicKey) =>
    getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
  const cashToken = (cash: Pick<Cash, "mint" | "program">, owner: PublicKey) =>
    getAssociatedTokenAddressSync(cash.mint, owner, true, cash.program, ASSOCIATED_TOKEN_PROGRAM_ID);

  it("pays the missed period at 500 bp and the next one at 525 bp, and redeems the principal at maturity", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(200, verifier.publicKey, "soon");
    const alice = await fundedInvestor();
    const bob = await fundedInvestor();
    await mintUnits(opened, alice.publicKey, 1_000);
    await mintUnits(opened, bob.publicKey, 500);
    await submitMet(opened, verifier);

    const cash = await createCash(opened.bond, TOKEN_PROGRAM_ID);
    await openCashAccount(cash, alice.publicKey);
    await openCashAccount(cash, bob.publicKey);
    const maturity = (await chainUnixTime()) + 25;
    await initSettlement(opened, cash, FACE_VALUE, maturity);

    const settlement = await program.account.settlement.fetch(settlementPda(opened.bond));
    assert.ok(settlement.bond.equals(opened.bond));
    assert.ok(settlement.paymentMint.equals(cash.mint));
    assert.ok(settlement.vault.equals(cash.vault));
    assert.equal(settlement.faceValue.toNumber(), FACE_VALUE);
    assert.equal(settlement.maturityTs.toNumber(), maturity);
    assert.equal(settlement.principalFunded.toNumber(), 0);
    assert.equal(settlement.principalPaid.toNumber(), 0);
    assert.equal(settlement.couponsPaid.toNumber(), 0);
    assert.equal(await balance(cash.vault, cash.program), 0n);

    const both = [alice.publicKey, bob.publicKey];
    // Before the crank there is no rate to pay.
    await expectCode(payCoupon(opened, cash, 0, both), "PeriodNotCranked");
    // Before maturity nobody redeems.
    await expectCode(redeem(opened, cash, alice), "NotMatured");

    await waitUntilClockAfter(opened.deadline);
    await crank(opened, 0);
    const period0 = await program.account.period.fetch(periodPda(opened.bond, 0));
    assert.equal(period0.outcome, OUTCOME_MET);
    assert.equal(period0.rateAfterBps, BASE_RATE_BPS);
    assert.equal(period0.couponRateBps, BASE_RATE_BPS);

    // A holder left out: the balances do not reach the supply.
    await expectCode(payCoupon(opened, cash, 0, [alice.publicKey]), "HoldersIncomplete");
    // A holder listed twice, which would otherwise stand in for the one left out.
    const alicePair = holderPairs(opened, cash, [alice.publicKey]);
    await expectCode(
      payCouponBuilder(opened, cash, 0).remainingAccounts([...alicePair, ...alicePair]).rpc(),
      "HoldersUnordered",
    );
    // Descending order.
    const ordered = holderPairs(opened, cash, both);
    await expectCode(
      payCouponBuilder(opened, cash, 0)
        .remainingAccounts([...ordered.slice(2), ...ordered.slice(0, 2)])
        .rpc(),
      "HoldersUnordered",
    );
    // One holder's units with the other holder's payment account.
    await expectCode(
      payCouponBuilder(opened, cash, 0)
        .remainingAccounts([ordered[0], ordered[3], ordered[2], ordered[1]])
        .rpc(),
      "HolderAccountInvalid",
    );
    // A pair cut in half.
    await expectCode(
      payCouponBuilder(opened, cash, 0).remainingAccounts(ordered.slice(0, 3)).rpc(),
      "HolderAccountInvalid",
    );
    assert.isNull(await connection.getAccountInfo(couponPda(opened.bond, 0)));

    await payCoupon(opened, cash, 0, both);
    const coupon0 = await program.account.couponPayment.fetch(couponPda(opened.bond, 0));
    assert.equal(coupon0.rateBps, BASE_RATE_BPS);
    assert.equal(coupon0.perUnit.toNumber(), COUPON_PER_UNIT_BASE);
    assert.equal(coupon0.units.toNumber(), 1_500);
    assert.equal(coupon0.amount.toNumber(), 75_000_000);
    assert.equal(coupon0.holders, 2);
    assert.equal(await balance(cashToken(cash, alice.publicKey), cash.program), 50_000_000n);
    assert.equal(await balance(cashToken(cash, bob.publicKey), cash.program), 25_000_000n);
    assert.equal(await balance(cash.adminAccount, cash.program), ADMIN_CASH - 75_000_000n);
    // Coupons go straight to the holders. The vault holds principal only.
    assert.equal(await balance(cash.vault, cash.program), 0n);
    assert.equal((await program.account.settlement.fetch(settlementPda(opened.bond))).couponsPaid.toNumber(), 1);
    // One payment per period.
    await expectText(payCoupon(opened, cash, 0, both), /already in use/);

    // Period 1 opens already past its deadline: no report, MissedAbsent, 525 bp.
    await openNextPeriod(opened, 1, "past");
    await crank(opened, 1);
    const period1 = await program.account.period.fetch(periodPda(opened.bond, 1));
    assert.equal(period1.outcome, OUTCOME_MISSED_ABSENT);
    assert.equal(period1.rateAfterBps, STEPPED_RATE_BPS);
    // The step is for the next period. The period that missed pays at the rate it opened with.
    assert.equal(period1.couponRateBps, BASE_RATE_BPS);

    assert.isBelow(period1.crankedAt.toNumber(), maturity);
    await waitUntilClockAtLeast(maturity);
    // Period 1 was cranked before maturity and is unpaid, so the units stay until its coupon is out.
    await expectCode(redeem(opened, cash, alice), "CouponUnpaid");

    await payCoupon(opened, cash, 1, both);
    const coupon1 = await program.account.couponPayment.fetch(couponPda(opened.bond, 1));
    assert.equal(coupon1.rateBps, BASE_RATE_BPS);
    assert.equal(coupon1.perUnit.toNumber(), COUPON_PER_UNIT_BASE);
    assert.equal(coupon1.amount.toNumber(), 75_000_000);
    assert.equal(
      await balance(cashToken(cash, alice.publicKey), cash.program),
      50_000_000n + 50_000_000n,
    );
    assert.equal(
      await balance(cashToken(cash, bob.publicKey), cash.program),
      25_000_000n + 25_000_000n,
    );

    await expectCode(redeem(opened, cash, alice), "PrincipalNotFunded");
    const stranger = await fundedInvestor();
    await expectCode(fundPrincipal(opened, cash, stranger), "Unauthorized");
    assert.equal(
      (await program.account.settlement.fetch(settlementPda(opened.bond))).principalFunded.toNumber(),
      0,
    );
    await fundPrincipal(opened, cash);
    const funded = await program.account.settlement.fetch(settlementPda(opened.bond));
    assert.equal(funded.principalFunded.toNumber(), 1_500_000_000);
    assert.equal(await balance(cash.vault, cash.program), 1_500_000_000n);
    await expectCode(fundPrincipal(opened, cash), "PrincipalAlreadyFunded");

    // No period 2 exists yet. Nothing is owed.
    await redeem(opened, cash, alice);
    assert.equal(await balance(bondToken(opened.mint, alice.publicKey), TOKEN_2022_PROGRAM_ID), 0n);
    assert.equal(
      await balance(cashToken(cash, alice.publicKey), cash.program),
      50_000_000n + 50_000_000n + 1_000_000_000n,
    );
    assert.equal((await getMint(connection, opened.mint, COMMITMENT, TOKEN_2022_PROGRAM_ID)).supply, 500n);
    await expectCode(redeem(opened, cash, alice), "NothingToPay");

    // Period 2 is cranked after maturity. Anyone can crank, so it does not hold the principal back.
    await openNextPeriod(opened, 2, "past");
    await crank(opened, 2);
    const period2 = await program.account.period.fetch(periodPda(opened.bond, 2));
    assert.equal(period2.couponRateBps, STEPPED_RATE_BPS);
    // The period after the miss pays the stepped coupon, to the units still out.
    await payCoupon(opened, cash, 2, [bob.publicKey]);
    const coupon2 = await program.account.couponPayment.fetch(couponPda(opened.bond, 2));
    assert.equal(coupon2.rateBps, STEPPED_RATE_BPS);
    assert.equal(coupon2.perUnit.toNumber(), COUPON_PER_UNIT_STEPPED);
    assert.equal(coupon2.units.toNumber(), 500);
    assert.equal(coupon2.amount.toNumber(), 26_250_000);
    await redeem(opened, cash, bob);
    assert.equal(
      await balance(cashToken(cash, bob.publicKey), cash.program),
      25_000_000n + 25_000_000n + 26_250_000n + 500_000_000n,
    );

    // No units are left. The period is recorded as paid, with nothing to pay.
    await openNextPeriod(opened, 3, "past");
    await crank(opened, 3);
    await payCoupon(opened, cash, 3, []);
    const coupon3 = await program.account.couponPayment.fetch(couponPda(opened.bond, 3));
    assert.equal(coupon3.units.toNumber(), 0);
    assert.equal(coupon3.amount.toNumber(), 0);
    assert.equal(coupon3.holders, 0);

    const closed = await program.account.settlement.fetch(settlementPda(opened.bond));
    assert.equal(closed.principalPaid.toNumber(), 1_500_000_000);
    assert.equal(closed.couponsPaid.toNumber(), 4);
    assert.equal((await getMint(connection, opened.mint, COMMITMENT, TOKEN_2022_PROGRAM_ID)).supply, 0n);
    // Nothing is left behind.
    assert.equal(await balance(cash.vault, cash.program), 0n);
    await expectCode(fundPrincipal(opened, cash), "PrincipalAlreadyFunded");
  });

  it("refuses bad settlement terms, a fee-bearing mint, a second settlement, and a signer who is not the admin", async () => {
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

    // A transfer fee would leave a receiver short of the recorded amount.
    const feeMint = { mint: await createFeeMint(), program: TOKEN_2022_PROGRAM_ID };
    await expectCode(
      initSettlementBuilder(opened, feeMint, cashToken(feeMint, opened.bond), FACE_VALUE, now + 600).rpc(),
      "PaymentMintHasExtensions",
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
    await expectCode(payCoupon(opened, cash, 0, []), "PeriodNotCranked");
  });

  it("takes a Token-2022 payment mint, pays in period order, and rejects a wrong mint, holder account, or payer", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(202, verifier.publicKey, "past");
    const investor = await fundedInvestor();
    await mintUnits(opened, investor.publicKey, 10);
    const cash = await createCash(opened.bond, TOKEN_2022_PROGRAM_ID);
    const other = await createCash(opened.bond, TOKEN_PROGRAM_ID);
    await openCashAccount(cash, investor.publicKey);
    await openCashAccount(other, investor.publicKey);
    await initSettlement(opened, cash, FACE_VALUE, (await chainUnixTime()) + 600);
    await crank(opened, 0);
    const holders = [investor.publicKey];

    const stranger = await fundedInvestor();
    await expectCode(
      payCouponBuilder(opened, cash, 0, stranger.publicKey)
        .remainingAccounts(holderPairs(opened, cash, holders))
        .signers([stranger])
        .rpc(),
      "Unauthorized",
    );
    // Another mint, paid from the admin's account for that mint.
    await expectCode(payCoupon(opened, other, 0, holders), "PaymentMintMismatch");
    // A payment account in the place of the holder's bond units.
    const pair = holderPairs(opened, cash, holders);
    await expectCode(
      payCouponBuilder(opened, cash, 0).remainingAccounts([pair[1], pair[1]]).rpc(),
      "HolderAccountInvalid",
    );
    // The holder's account for another mint in the place of the payment account.
    await expectCode(
      payCouponBuilder(opened, cash, 0)
        .remainingAccounts([pair[0], { ...pair[1], pubkey: cashToken(other, investor.publicKey) }])
        .rpc(),
      "HolderAccountInvalid",
    );
    assert.isNull(await connection.getAccountInfo(couponPda(opened.bond, 0)));

    // Period 1 is cranked too, and it still waits for period 0.
    await openNextPeriod(opened, 1, "past");
    await crank(opened, 1);
    await expectCode(payCoupon(opened, cash, 1, holders), "CouponOutOfOrder");

    await payCoupon(opened, cash, 0, holders);
    const coupon = await program.account.couponPayment.fetch(couponPda(opened.bond, 0));
    // Period 0 missed. Its own coupon is still the base one.
    assert.equal(coupon.rateBps, BASE_RATE_BPS);
    assert.equal(coupon.amount.toNumber(), 10 * COUPON_PER_UNIT_BASE);
    assert.equal(
      await balance(cashToken(cash, investor.publicKey), cash.program),
      BigInt(10 * COUPON_PER_UNIT_BASE),
    );
    await payCoupon(opened, cash, 1, holders);
    await expectCode(redeem(opened, cash, investor), "NotMatured");
  });

  it("runs a quarterly schedule: one observation period, a quarter of the annual rate, and no period past the last", async () => {
    const verifier = Keypair.generate();
    const opened = await openBond(205, verifier.publicKey, "past");
    const alice = await fundedInvestor();
    await mintUnits(opened, alice.publicKey, 1_000);
    const cash = await createCash(opened.bond, TOKEN_PROGRAM_ID);
    await openCashAccount(cash, alice.publicKey);
    await initSettlement(opened, cash, FACE_VALUE, (await chainUnixTime()) + 600);
    const holders = [alice.publicKey];

    const setSchedule = (total: number, perYear: number, observation: number, signer?: Keypair) =>
      program.methods
        .setSchedule(new anchor.BN(opened.bondId), new anchor.BN(total), perYear, new anchor.BN(observation))
        .accounts({
          admin: signer?.publicKey ?? admin.publicKey,
          bond: opened.bond,
          firstPeriod: periodPda(opened.bond, 0),
        })
        .signers(signer === undefined ? [] : [signer])
        .rpc();

    await expectCode(setSchedule(0, 4, 0), "ScheduleInvalid");
    await expectCode(setSchedule(4, 0, 0), "ScheduleInvalid");
    // The observation period has to be one of the four.
    await expectCode(setSchedule(4, 4, 4), "ScheduleInvalid");
    const stranger = await fundedInvestor();
    await expectCode(setSchedule(4, 4, 2, stranger), "Unauthorized");

    // Four quarters. The third one, index 2, is the observation period.
    await setSchedule(4, 4, 2);
    const scheduled = await program.account.bond.fetch(opened.bond);
    assert.isTrue(scheduled.scheduleSet);
    assert.equal(scheduled.totalPeriods.toNumber(), 4);
    assert.equal(scheduled.couponsPerYear, 4);
    assert.equal(scheduled.observationPeriod.toNumber(), 2);
    await expectCode(setSchedule(4, 4, 1), "ScheduleAlreadySet");

    // Period 0 is not the observation period. It takes no report.
    await expectCode(submitMet(opened, verifier), "NotObservationPeriod");

    // It closes with no test, and an empty report slot is not a miss.
    await crank(opened, 0);
    const period0 = await program.account.period.fetch(periodPda(opened.bond, 0));
    assert.equal(period0.outcome, OUTCOME_NOT_OBSERVED);
    assert.equal(period0.rateAfterBps, BASE_RATE_BPS);
    assert.equal(period0.couponRateBps, BASE_RATE_BPS);
    assert.isFalse((await program.account.bond.fetch(opened.bond)).steppedUp);

    // 5.00% a year is 1.25% a quarter.
    await payCoupon(opened, cash, 0, holders);
    const coupon0 = await program.account.couponPayment.fetch(couponPda(opened.bond, 0));
    assert.equal(coupon0.rateBps, BASE_RATE_BPS);
    assert.equal(coupon0.perUnit.toNumber(), 12_500);
    assert.equal(coupon0.amount.toNumber(), 12_500_000);

    await openNextPeriod(opened, 1, "past");
    await crank(opened, 1);
    assert.equal((await program.account.period.fetch(periodPda(opened.bond, 1))).outcome, OUTCOME_NOT_OBSERVED);
    await payCoupon(opened, cash, 1, holders);

    // The observation period with no on-time report is a miss. The rate steps,
    // and this period's own coupon is still the base one.
    await openNextPeriod(opened, 2, "past");
    await crank(opened, 2);
    const period2 = await program.account.period.fetch(periodPda(opened.bond, 2));
    assert.equal(period2.outcome, OUTCOME_MISSED_ABSENT);
    assert.equal(period2.rateAfterBps, STEPPED_RATE_BPS);
    assert.equal(period2.couponRateBps, BASE_RATE_BPS);
    const stepped = await program.account.bond.fetch(opened.bond);
    assert.isTrue(stepped.steppedUp);
    assert.equal(stepped.currentRateBps, STEPPED_RATE_BPS);
    await payCoupon(opened, cash, 2, holders);
    assert.equal(
      (await program.account.couponPayment.fetch(couponPda(opened.bond, 2))).perUnit.toNumber(),
      12_500,
    );

    // The quarter after the miss pays 5.25% a year: 1.3125% a quarter.
    await openNextPeriod(opened, 3, "past");
    await crank(opened, 3);
    const period3 = await program.account.period.fetch(periodPda(opened.bond, 3));
    assert.equal(period3.outcome, OUTCOME_NOT_OBSERVED);
    assert.equal(period3.couponRateBps, STEPPED_RATE_BPS);
    await payCoupon(opened, cash, 3, holders);
    const coupon3 = await program.account.couponPayment.fetch(couponPda(opened.bond, 3));
    assert.equal(coupon3.rateBps, STEPPED_RATE_BPS);
    assert.equal(coupon3.perUnit.toNumber(), 13_125);
    assert.equal(coupon3.amount.toNumber(), 13_125_000);
    assert.equal(
      await balance(cashToken(cash, alice.publicKey), cash.program),
      3n * 12_500_000n + 13_125_000n,
    );

    // The schedule has four periods.
    await expectCode(openNextPeriod(opened, 4, "past"), "ScheduleComplete");

    // A bond whose period 0 is already closed takes no schedule.
    const late = await openBond(206, verifier.publicKey, "past");
    await crank(late, 0);
    await expectCode(
      program.methods
        .setSchedule(new anchor.BN(late.bondId), new anchor.BN(4), 4, new anchor.BN(2))
        .accounts({ admin: admin.publicKey, bond: late.bond, firstPeriod: periodPda(late.bond, 0) })
        .rpc(),
      "ScheduleTooLate",
    );
  });

  it("redeems a frozen account after deactivate_kyc and leaves a zero balance", async () => {
    const opened = await openBond(218, Keypair.generate().publicKey, "future");
    const holder = await fundedInvestor();
    const recipient = await fundedInvestor();
    const units = 4;
    await mintUnits(opened, holder.publicKey, units);
    await mintUnits(opened, recipient.publicKey, 1);

    await program.methods
      .deactivateKyc(new anchor.BN(opened.bondId))
      .accounts({
        admin: admin.publicKey,
        bond: opened.bond,
        mint: opened.mint,
        investor: holder.publicKey,
        kyc: kycPda(opened.bond, holder.publicKey),
        investorToken: bondToken(opened.mint, holder.publicKey),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
      })
      .rpc();
    const frozen = await getAccount(
      connection,
      bondToken(opened.mint, holder.publicKey),
      COMMITMENT,
      TOKEN_2022_PROGRAM_ID,
    );
    assert.isTrue(frozen.isFrozen);
    assert.equal(frozen.amount, BigInt(units));

    await expectText(
      provider.sendAndConfirm(
        new Transaction().add(
          createTransferCheckedInstruction(
            bondToken(opened.mint, holder.publicKey),
            opened.mint,
            bondToken(opened.mint, recipient.publicKey),
            holder.publicKey,
            1,
            0,
            [],
            TOKEN_2022_PROGRAM_ID,
          ),
        ),
        [holder],
      ),
      /frozen|AccountFrozen|custom program error: 0x11/i,
    );
    assert.equal(
      await balance(bondToken(opened.mint, holder.publicKey), TOKEN_2022_PROGRAM_ID),
      BigInt(units),
    );

    const cash = await createCash(opened.bond, TOKEN_PROGRAM_ID);
    const maturity = (await chainUnixTime()) + 5;
    await initSettlement(opened, cash, FACE_VALUE, maturity);
    await fundPrincipal(opened, cash);
    await waitUntilClockAtLeast(maturity);
    const outsider = await fundedInvestor();
    await expectCode(
      redeem(opened, cash, outsider, holder.publicKey),
      "InvestorTokenNotAta",
    );
    await redeem(opened, cash, holder);

    const redeemed = await getAccount(
      connection,
      bondToken(opened.mint, holder.publicKey),
      COMMITMENT,
      TOKEN_2022_PROGRAM_ID,
    );
    assert.equal(redeemed.amount, 0n);
    // Thaw is only so the burn can run. The empty account is left thawed.
    assert.isFalse(redeemed.isFrozen);
    assert.equal(
      await balance(cashToken(cash, holder.publicKey), cash.program),
      BigInt(FACE_VALUE * units),
    );
  });

  describe("audit policy", () => {
    interface Audited {
      opened: Opened;
      auditor: Keypair;
      resolver: Keypair;
    }

    const setPolicy = (
      opened: Opened,
      auditor: PublicKey,
      resolver: PublicKey,
      auditWindow: number,
      resolveWindow: number,
      signer?: Keypair,
    ) =>
      program.methods
        .setAuditPolicy(
          new anchor.BN(opened.bondId),
          auditor,
          resolver,
          new anchor.BN(auditWindow),
          new anchor.BN(resolveWindow),
        )
        .accounts({
          admin: signer?.publicKey ?? admin.publicKey,
          bond: opened.bond,
          firstPeriod: periodPda(opened.bond, 0),
        })
        .signers(signer === undefined ? [] : [signer])
        .rpc();

    const submitAudit = (opened: Opened, auditor: Keypair, verdict: number, recomputed = MET_ATTAINED_SCALED) =>
      program.methods
        .submitAudit(new anchor.BN(opened.bondId), new anchor.BN(0), verdict, new anchor.BN(recomputed))
        .accounts({
          payer: admin.publicKey,
          auditor: auditor.publicKey,
          bond: opened.bond,
          period: periodPda(opened.bond, 0),
          kpiReport: kpiPda(opened.bond, 0),
          audit: auditPda(opened.bond, 0),
          systemProgram: SystemProgram.programId,
        })
        .signers([auditor])
        .rpc();

    const resolveAudit = (opened: Opened, resolver: Keypair, uphold: boolean) =>
      program.methods
        .resolveAudit(new anchor.BN(opened.bondId), new anchor.BN(0), uphold)
        .accounts({
          resolver: resolver.publicKey,
          bond: opened.bond,
          period: periodPda(opened.bond, 0),
          kpiReport: kpiPda(opened.bond, 0),
          audit: auditPda(opened.bond, 0),
        })
        .signers([resolver])
        .rpc();

    /** A bond with a met on-time report and an audit policy. The windows are in seconds. */
    async function reported(bondId: number, auditWindow: number, resolveWindow: number): Promise<Audited> {
      const verifier = Keypair.generate();
      const opened = await openBond(bondId, verifier.publicKey, "soon");
      await submitMet(opened, verifier);
      const auditor = Keypair.generate();
      const resolver = Keypair.generate();
      await setPolicy(opened, auditor.publicKey, resolver.publicKey, auditWindow, resolveWindow);
      return { opened, auditor, resolver };
    }

    const closed = async (opened: Opened) => ({
      period: await program.account.period.fetch(periodPda(opened.bond, 0)),
      bond: await program.account.bond.fetch(opened.bond),
    });

    it("takes one policy, from the admin, with two outside keys", async () => {
      const opened = await openBond(207, Keypair.generate().publicKey, "future");
      const auditor = Keypair.generate().publicKey;
      const resolver = Keypair.generate().publicKey;
      // The issuer gains from an overturned mismatch, so it holds neither role.
      await expectCode(setPolicy(opened, admin.publicKey, resolver, 60, 60), "AuditPolicyInvalid");
      await expectCode(setPolicy(opened, auditor, admin.publicKey, 60, 60), "AuditPolicyInvalid");
      await expectCode(setPolicy(opened, auditor, auditor, 60, 60), "AuditPolicyInvalid");
      await expectCode(setPolicy(opened, auditor, resolver, 0, 60), "AuditPolicyInvalid");
      await expectCode(setPolicy(opened, auditor, resolver, 60, 0), "AuditPolicyInvalid");
      const stranger = await fundedInvestor();
      await expectCode(setPolicy(opened, auditor, resolver, 60, 60, stranger), "Unauthorized");

      await setPolicy(opened, auditor, resolver, 60, 90);
      const bond = await program.account.bond.fetch(opened.bond);
      assert.isTrue(bond.auditSet);
      assert.ok(bond.auditor.equals(auditor));
      assert.ok(bond.resolver.equals(resolver));
      assert.equal(bond.auditWindowSecs.toNumber(), 60);
      assert.equal(bond.resolveWindowSecs.toNumber(), 90);
      await expectCode(setPolicy(opened, auditor, resolver, 60, 60), "AuditPolicyAlreadySet");

      // A bond whose period 0 is closed takes no policy.
      const late = await openBond(208, Keypair.generate().publicKey, "past");
      await crank(late, 0);
      await expectCode(setPolicy(late, auditor, resolver, 60, 60), "AuditPolicyTooLate");
    });

    it("closes on a match, and not before the audit", async () => {
      const { opened, auditor } = await reported(209, 3_600, 3_600);
      await waitUntilClockAfter(opened.deadline);
      // The report is on time and met, but nobody has audited it.
      await expectCode(crank(opened, 0), "AuditPending");
      assert.equal((await closed(opened)).period.outcome, 0);

      const stranger = await fundedInvestor();
      await expectCode(submitAudit(opened, stranger, AUDIT_MATCH), "Unauthorized");
      await expectCode(submitAudit(opened, auditor, 3), "AuditVerdictInvalid");
      await submitAudit(opened, auditor, AUDIT_MATCH);
      const audit = await program.account.audit.fetch(auditPda(opened.bond, 0));
      assert.equal(audit.verdict, AUDIT_MATCH);
      assert.equal(audit.resolution, 0);
      assert.ok(audit.auditor.equals(auditor.publicKey));
      assert.deepEqual(Array.from(audit.commitment), Array.from(MET_COMMITMENT));
      assert.equal(audit.reportedAttainedScaled.toNumber(), MET_ATTAINED_SCALED);

      await crank(opened, 0);
      const after = await closed(opened);
      assert.equal(after.period.outcome, OUTCOME_MET);
      assert.equal(after.bond.currentRateBps, BASE_RATE_BPS);
      assert.isFalse(after.bond.steppedUp);
      // A closed period takes no further verdict.
      await expectCode(submitAudit(opened, auditor, AUDIT_MISMATCH), "PeriodAlreadyClosed");
    });

    it("holds a mismatch as a provisional miss until the resolver upholds it", async () => {
      const { opened, auditor, resolver } = await reported(210, 3_600, 3_600);
      // The verifier signed a met figure. The auditor's document gives another one.
      await submitAudit(opened, auditor, AUDIT_MISMATCH, 6_228_000);
      await expectCode(resolveAudit(opened, resolver, true), "DeadlineNotReached");
      await waitUntilClockAfter(opened.deadline);

      // The rate does not move on a provisional result: the period stays open.
      await expectCode(crank(opened, 0), "AuditDisputed");
      const open = await closed(opened);
      assert.equal(open.period.outcome, 0);
      assert.equal(open.bond.currentRateBps, BASE_RATE_BPS);
      // And the next period cannot open on it.
      await expectCode(openNextPeriod(opened, 1, "past"), "PreviousPeriodNotCranked");

      await expectCode(resolveAudit(opened, auditor, true), "Unauthorized");
      await resolveAudit(opened, resolver, true);
      const audit = await program.account.audit.fetch(auditPda(opened.bond, 0));
      assert.equal(audit.resolution, 1);
      assert.equal(audit.recomputedAttainedScaled.toNumber(), 6_228_000);
      await expectCode(resolveAudit(opened, resolver, false), "AuditAlreadyResolved");

      await crank(opened, 0);
      const after = await closed(opened);
      assert.equal(after.period.outcome, OUTCOME_MISSED_AUDIT_MISMATCH);
      assert.equal(after.period.couponRateBps, BASE_RATE_BPS);
      assert.equal(after.period.rateAfterBps, STEPPED_RATE_BPS);
      assert.equal(after.period.onTimeAttainedScaled.toNumber(), MET_ATTAINED_SCALED);
      assert.isTrue(after.bond.steppedUp);
      assert.equal(after.bond.currentRateBps, STEPPED_RATE_BPS);
    });

    it("lets the reported figure decide when the resolver overturns the mismatch", async () => {
      const { opened, auditor, resolver } = await reported(211, 3_600, 3_600);
      await waitUntilClockAfter(opened.deadline);
      await submitAudit(opened, auditor, AUDIT_MISMATCH);
      // A match cannot be resolved; only a mismatch is in dispute.
      await resolveAudit(opened, resolver, false);
      // The ruling is final for the auditor too.
      await expectCode(submitAudit(opened, auditor, AUDIT_MISMATCH), "AuditAlreadyResolved");
      await crank(opened, 0);
      const after = await closed(opened);
      assert.equal(after.period.outcome, OUTCOME_MET);
      assert.isFalse(after.bond.steppedUp);
    });

    it("refuses to resolve a match", async () => {
      const { opened, auditor, resolver } = await reported(212, 3_600, 3_600);
      await submitAudit(opened, auditor, AUDIT_MATCH);
      await waitUntilClockAfter(opened.deadline);
      await expectCode(resolveAudit(opened, resolver, true), "AuditNotDisputed");
    });

    it("misses a report nobody audited, once the audit window is over", async () => {
      const { opened } = await reported(213, 2, 3_600);
      await waitUntilClockAfter(opened.deadline);
      await expectCode(crank(opened, 0), "AuditPending");
      await waitUntilClockAfter(opened.deadline + 2);
      await crank(opened, 0);
      const after = await closed(opened);
      assert.equal(after.period.outcome, OUTCOME_MISSED_UNAUDITED);
      assert.equal(after.bond.currentRateBps, STEPPED_RATE_BPS);
    });

    it("lets a mismatch stand when the resolver stays silent past its window", async () => {
      const { opened, auditor } = await reported(214, 2, 2);
      await submitAudit(opened, auditor, AUDIT_MISMATCH);
      await waitUntilClockAfter(opened.deadline);
      await expectCode(crank(opened, 0), "AuditDisputed");
      await waitUntilClockAfter(opened.deadline + 4);
      await crank(opened, 0);
      const after = await closed(opened);
      assert.equal(after.period.outcome, OUTCOME_MISSED_AUDIT_MISMATCH);
      assert.isTrue(after.bond.steppedUp);
    });

    it("refuses the report's own verifier as auditor or as resolver", async () => {
      // The verifier that signed the report is named auditor: it cannot audit its own report.
      const verifier = Keypair.generate();
      const selfAudited = await openBond(216, verifier.publicKey, "future");
      await submitMet(selfAudited, verifier);
      await setPolicy(selfAudited, verifier.publicKey, Keypair.generate().publicKey, 3_600, 3_600);
      await provider.sendAndConfirm(
        new Transaction().add(
          SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: verifier.publicKey, lamports: 10_000_000 }),
        ),
      );
      await expectCode(submitAudit(selfAudited, verifier, AUDIT_MATCH), "AuditNotIndependent");

      // Nor can it rule on the audit of its own report.
      const judge = Keypair.generate();
      const selfRuled = await openBond(217, judge.publicKey, "soon");
      await submitMet(selfRuled, judge);
      const auditor = Keypair.generate();
      await setPolicy(selfRuled, auditor.publicKey, judge.publicKey, 3_600, 3_600);
      await submitAudit(selfRuled, auditor, AUDIT_MISMATCH);
      await waitUntilClockAfter(selfRuled.deadline);
      await expectCode(resolveAudit(selfRuled, judge, false), "AuditNotIndependent");
    });

    it("needs no audit when there is no on-time report", async () => {
      const opened = await openBond(215, Keypair.generate().publicKey, "soon");
      await setPolicy(opened, Keypair.generate().publicKey, Keypair.generate().publicKey, 3_600, 3_600);
      await waitUntilClockAfter(opened.deadline);
      await crank(opened, 0);
      assert.equal((await closed(opened)).period.outcome, OUTCOME_MISSED_ABSENT);
    });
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

  /** The remaining accounts of `pay_coupon`: each owner's bond units, then their cash, by ascending unit address. */
  function holderPairs(opened: Opened, cash: Pick<Cash, "mint" | "program">, owners: PublicKey[]): AccountMeta[] {
    return owners
      .map((owner) => ({ units: bondToken(opened.mint, owner), cash: cashToken(cash, owner) }))
      .sort((a, b) => a.units.toBuffer().compare(b.units.toBuffer()))
      .flatMap((holder) => [
        { pubkey: holder.units, isSigner: false, isWritable: false },
        { pubkey: holder.cash, isSigner: false, isWritable: true },
      ]);
  }

  function payCouponBuilder(
    opened: Opened,
    cash: Cash,
    index: number,
    signer: PublicKey = admin.publicKey,
  ) {
    return program.methods
      .payCoupon(new anchor.BN(opened.bondId), new anchor.BN(index))
      .accounts({
        admin: signer,
        bond: opened.bond,
        settlement: settlementPda(opened.bond),
        period: periodPda(opened.bond, index),
        coupon: couponPda(opened.bond, index),
        bondMint: opened.mint,
        paymentMint: cash.mint,
        adminPayment: cash.adminAccount,
        paymentTokenProgram: cash.program,
        systemProgram: SystemProgram.programId,
      });
  }

  function payCoupon(opened: Opened, cash: Cash, index: number, owners: PublicKey[]) {
    return payCouponBuilder(opened, cash, index)
      .remainingAccounts(holderPairs(opened, cash, owners))
      .rpc();
  }

  /** `pay_coupon` does not create a holder's payment account. */
  async function openCashAccount(cash: Pick<Cash, "mint" | "program">, owner: PublicKey) {
    await createAssociatedTokenAccount(
      connection, payer, cash.mint, owner, { commitment: "confirmed" },
      cash.program, ASSOCIATED_TOKEN_PROGRAM_ID,
    );
  }

  /** A Token-2022 mint with a 1% transfer fee. */
  async function createFeeMint(): Promise<PublicKey> {
    const mint = Keypair.generate();
    const space = getMintLen([ExtensionType.TransferFeeConfig]);
    await provider.sendAndConfirm(
      new Transaction().add(
        SystemProgram.createAccount({
          fromPubkey: admin.publicKey,
          newAccountPubkey: mint.publicKey,
          lamports: await connection.getMinimumBalanceForRentExemption(space),
          space,
          programId: TOKEN_2022_PROGRAM_ID,
        }),
        createInitializeTransferFeeConfigInstruction(
          mint.publicKey, admin.publicKey, admin.publicKey, 100, 1_000_000n, TOKEN_2022_PROGRAM_ID,
        ),
        createInitializeMintInstruction(mint.publicKey, 0, admin.publicKey, null, TOKEN_2022_PROGRAM_ID),
      ),
      [mint],
    );
    return mint.publicKey;
  }

  function fundPrincipal(opened: Opened, cash: Cash, signer?: Keypair) {
    const builder = program.methods
      .fundPrincipal(new anchor.BN(opened.bondId))
      .accounts({
        admin: signer?.publicKey ?? admin.publicKey,
        bond: opened.bond,
        settlement: settlementPda(opened.bond),
        bondMint: opened.mint,
        paymentMint: cash.mint,
        adminPayment: cash.adminAccount,
        vault: cash.vault,
        paymentTokenProgram: cash.program,
      });
    if (signer) {
      return builder.signers([signer]).rpc();
    }
    return builder.rpc();
  }

  async function redeem(opened: Opened, cash: Cash, investor: Keypair, tokenOwner?: PublicKey) {
    // The first period whose coupon is not paid. The account may not exist.
    const { couponsPaid } = await program.account.settlement.fetch(settlementPda(opened.bond));
    return program.methods
      .redeemPrincipal(new anchor.BN(opened.bondId))
      .accounts({
        investor: investor.publicKey,
        bond: opened.bond,
        settlement: settlementPda(opened.bond),
        nextCouponPeriod: periodPda(opened.bond, couponsPaid.toNumber()),
        bondMint: opened.mint,
        investorBondToken: bondToken(opened.mint, tokenOwner ?? investor.publicKey),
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
