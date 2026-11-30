import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";
import {
  AccountState,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  createInitializeDefaultAccountStateInstruction,
  createInitializeInterestBearingMintInstruction,
  createInitializeMint2Instruction,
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
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { SlbBond } from "../target/types/slb_bond";

// Demo coupon from the architecture doc. The program does not read an IMO
// reduction factor; these two numbers are the init arguments.
const DEMO_BASE_RATE_BPS = 500;
const DEMO_STEP_UP_BPS = 25;
const DEMO_VESSEL_IMO = new anchor.BN(1_234_567);
const CAPACITY_UNIT_DWT = 0;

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

  it("initializes a Token-2022 mint frozen by default with the bond PDA as every authority", async () => {
    const bondId = 0;
    const bond = bondPda(bondId);
    const mint = mintPda(bond);
    const helperLen = getMintLen(MINT_EXTENSIONS);

    await program.methods
      .initializeBond(
        new anchor.BN(bondId),
        DEMO_VESSEL_IMO,
        CAPACITY_UNIT_DWT,
        DEMO_BASE_RATE_BPS,
        DEMO_STEP_UP_BPS,
      )
      .accounts({
        admin: admin.publicKey,
        bond,
        mint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const bondAccount = await program.account.bond.fetch(bond);
    assert.ok(bondAccount.admin.equals(admin.publicKey));
    assert.ok(bondAccount.mint.equals(mint));
    assert.ok(bondAccount.vesselImo.eq(DEMO_VESSEL_IMO));
    assert.equal(bondAccount.capacityUnit, CAPACITY_UNIT_DWT);
    assert.equal(bondAccount.baseRateBps, DEMO_BASE_RATE_BPS);
    assert.equal(bondAccount.stepUpBps, DEMO_STEP_UP_BPS);
    assert.equal(bondAccount.currentRateBps, DEMO_BASE_RATE_BPS);
    assert.equal(bondAccount.steppedUp, false);
    assert.ok(bondAccount.nextPeriodIndex.eq(new anchor.BN(0)));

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

  it("does not hard-code a MEPC reduction factor in the program", () => {
    const source = readProgramSources();
    assert.include(source, "try_calculate_account_len::<PodMint>");
    assert.notMatch(source, /MEPC/);
    assert.notMatch(source, /1984/);
    assert.notMatch(source, /0\.489/);
  });

  async function expectInitRejects(
    bondId: number,
    baseRateBps: number,
    stepUpBps: number,
    capacityUnit: number,
    code: string,
  ) {
    const bond = bondPda(bondId);
    const mint = mintPda(bond);
    try {
      await program.methods
        .initializeBond(
          new anchor.BN(bondId),
          DEMO_VESSEL_IMO,
          capacityUnit,
          baseRateBps,
          stepUpBps,
        )
        .accounts({
          admin: admin.publicKey,
          bond,
          mint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      assert.fail(`initialize_bond should have failed with ${code}`);
    } catch (err) {
      const text = errorText(err);
      assert.include(text, code, text);
    }
  }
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
