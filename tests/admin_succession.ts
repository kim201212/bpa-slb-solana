import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert } from "chai";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getAccount,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Keypair, PublicKey, SYSVAR_CLOCK_PUBKEY, SystemProgram } from "@solana/web3.js";
import { SlbBond } from "../target/types/slb_bond";

const DEMO_BASE_RATE_BPS = 500;
const DEMO_STEP_UP_BPS = 25;
const DEMO_VESSEL_IMO = new anchor.BN(1_234_567);
const DEMO_TARGET_SCALED = new anchor.BN(5_000_000);

describe("admin succession", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.slbBond as Program<SlbBond>;
  const admin = provider.wallet;

  const bondPda = (owner: PublicKey, bondId: number): PublicKey =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("bond"), owner.toBuffer(), new anchor.BN(bondId).toArrayLike(Buffer, "le", 8)],
      program.programId,
    )[0];

  const mintPda = (bond: PublicKey): PublicKey =>
    PublicKey.findProgramAddressSync([Buffer.from("mint"), bond.toBuffer()], program.programId)[0];

  const periodPda = (bond: PublicKey): PublicKey =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("period"), bond.toBuffer(), new anchor.BN(0).toArrayLike(Buffer, "le", 8)],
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

  it("propose_admin then accept_admin moves control and leaves the bond PDA on the original admin", async () => {
    const bondId = 240;
    const successor = Keypair.generate();
    await fund(successor.publicKey);
    const bond = await initBond(bondId);

    let account = await program.account.bond.fetch(bond);
    assert.ok(account.originalAdmin.equals(admin.publicKey));
    assert.ok(account.currentAdmin.equals(admin.publicKey));
    assert.ok(account.pendingAdmin.equals(PublicKey.default));

    await propose(bondId, bond, successor.publicKey);
    account = await program.account.bond.fetch(bond);
    assert.ok(account.pendingAdmin.equals(successor.publicKey));
    assert.ok(account.currentAdmin.equals(admin.publicKey));
    assert.ok(account.originalAdmin.equals(admin.publicKey));

    // The proposal alone does not move control.
    const earlyVerifier = Keypair.generate().publicKey;
    await expectCode(addVerifier(bondId, bond, earlyVerifier, successor), "Unauthorized");
    await addVerifier(bondId, bond, earlyVerifier);

    await accept(bondId, bond, successor);
    account = await program.account.bond.fetch(bond);
    assert.ok(account.currentAdmin.equals(successor.publicKey));
    assert.ok(account.originalAdmin.equals(admin.publicKey));
    assert.ok(account.pendingAdmin.equals(PublicKey.default));
    assert.ok(bond.equals(bondPda(admin.publicKey, bondId)));

    const laterVerifier = Keypair.generate().publicKey;
    await expectCode(addVerifier(bondId, bond, laterVerifier), "Unauthorized");
    await addVerifier(bondId, bond, laterVerifier, successor);

    // Mint signs the bond PDA with original_admin. The successor can, the old admin cannot.
    const investor = Keypair.generate();
    const mint = mintPda(bond);
    const investorToken = getAssociatedTokenAddressSync(
      mint,
      investor.publicKey,
      false,
      TOKEN_2022_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    const kyc = kycPda(bond, investor.publicKey);
    await expectCode(
      program.methods
        .addKyc(new anchor.BN(bondId))
        .accounts({
          admin: admin.publicKey,
          bond,
          investor: investor.publicKey,
          kyc,
          systemProgram: SystemProgram.programId,
        })
        .rpc(),
      "Unauthorized",
    );
    await program.methods
      .addKyc(new anchor.BN(bondId))
      .accounts({
        admin: successor.publicKey,
        bond,
        investor: investor.publicKey,
        kyc,
        systemProgram: SystemProgram.programId,
      })
      .signers([successor])
      .rpc();
    await expectCode(mintTo(bondId, bond, mint, investor.publicKey, investorToken), "Unauthorized");
    await mintTo(bondId, bond, mint, investor.publicKey, investorToken, successor);
    const held = await getAccount(
      provider.connection,
      investorToken,
      provider.connection.commitment,
      TOKEN_2022_PROGRAM_ID,
    );
    assert.isFalse(held.isFrozen);
    assert.equal(held.amount, 1n);

    // Freeze signs the bond PDA with original_admin. The successor can, the old admin cannot.
    await expectCode(
      program.methods
        .deactivateKyc(new anchor.BN(bondId))
        .accounts({
          admin: admin.publicKey,
          bond,
          mint,
          investor: investor.publicKey,
          kyc,
          investorToken,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
        })
        .rpc(),
      "Unauthorized",
    );
    await program.methods
      .deactivateKyc(new anchor.BN(bondId))
      .accounts({
        admin: successor.publicKey,
        bond,
        mint,
        investor: investor.publicKey,
        kyc,
        investorToken,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
      })
      .signers([successor])
      .rpc();
    const frozen = await getAccount(
      provider.connection,
      investorToken,
      provider.connection.commitment,
      TOKEN_2022_PROGRAM_ID,
    );
    assert.isTrue(frozen.isFrozen);
    assert.equal(frozen.amount, 1n);
  });

  it("rejects accept from a key that was not proposed, and propose from anyone but the current admin", async () => {
    const bondId = 241;
    const successor = Keypair.generate();
    const stranger = Keypair.generate();
    await fund(successor.publicKey);
    await fund(stranger.publicKey);
    const bond = await initBond(bondId);

    await expectCode(propose(bondId, bond, successor.publicKey, stranger), "Unauthorized");
    await expectCode(accept(bondId, bond, stranger), "AdminNotProposed");
    await expectCode(propose(bondId, bond, admin.publicKey), "AdminProposalInvalid");
    await expectCode(propose(bondId, bond, PublicKey.default), "AdminProposalInvalid");

    await propose(bondId, bond, stranger.publicKey);
    await expectCode(accept(bondId, bond, successor), "AdminNotProposed");

    // A later proposal replaces the earlier one.
    await propose(bondId, bond, successor.publicKey);
    await expectCode(accept(bondId, bond, stranger), "AdminNotProposed");
    await accept(bondId, bond, successor);

    let account = await program.account.bond.fetch(bond);
    assert.ok(account.currentAdmin.equals(successor.publicKey));
    assert.ok(account.originalAdmin.equals(admin.publicKey));
    assert.ok(account.pendingAdmin.equals(PublicKey.default));
    await expectCode(accept(bondId, bond, successor), "AdminNotProposed");

    const next = Keypair.generate();
    await fund(next.publicKey);
    await expectCode(propose(bondId, bond, next.publicKey), "Unauthorized");
    await propose(bondId, bond, next.publicKey, successor);
    await expectCode(accept(bondId, bond, successor), "AdminNotProposed");
    await accept(bondId, bond, next);
    account = await program.account.bond.fetch(bond);
    assert.ok(account.currentAdmin.equals(next.publicKey));
    assert.ok(account.originalAdmin.equals(admin.publicKey));
    assert.ok(bond.equals(bondPda(admin.publicKey, bondId)));
  });

  it("refuses a successor who is the auditor or the resolver", async () => {
    const bondId = 242;
    const namedLater = Keypair.generate();
    const resolver = Keypair.generate();
    const successor = Keypair.generate();
    await fund(namedLater.publicKey);
    await fund(resolver.publicKey);
    await fund(successor.publicKey);
    const bond = await initBond(bondId);

    // Proposed before the policy exists. Naming that key as auditor blocks accept.
    await propose(bondId, bond, namedLater.publicKey);
    await program.methods
      .setAuditPolicy(
        new anchor.BN(bondId),
        namedLater.publicKey,
        resolver.publicKey,
        new anchor.BN(60),
        new anchor.BN(60),
      )
      .accounts({
        admin: admin.publicKey,
        bond,
        firstPeriod: periodPda(bond),
      })
      .rpc();
    await expectCode(accept(bondId, bond, namedLater), "AdminNotIndependent");
    let account = await program.account.bond.fetch(bond);
    assert.ok(account.currentAdmin.equals(admin.publicKey));
    assert.ok(account.pendingAdmin.equals(namedLater.publicKey));

    await expectCode(propose(bondId, bond, namedLater.publicKey), "AdminNotIndependent");
    await expectCode(propose(bondId, bond, resolver.publicKey), "AdminNotIndependent");

    await propose(bondId, bond, successor.publicKey);
    await accept(bondId, bond, successor);
    account = await program.account.bond.fetch(bond);
    assert.ok(account.currentAdmin.equals(successor.publicKey));
    assert.ok(account.originalAdmin.equals(admin.publicKey));
    assert.ok(account.pendingAdmin.equals(PublicKey.default));
  });

  async function initBond(bondId: number): Promise<PublicKey> {
    const now = await chainUnixTime();
    const verifier = Keypair.generate().publicKey;
    const bond = bondPda(admin.publicKey, bondId);
    await program.methods
      .initializeBond(
        new anchor.BN(bondId),
        DEMO_VESSEL_IMO,
        0,
        verifier,
        DEMO_BASE_RATE_BPS,
        DEMO_STEP_UP_BPS,
        new anchor.BN(now),
        new anchor.BN(now + 150),
        new anchor.BN(now + 210),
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
    return bond;
  }

  function propose(bondId: number, bond: PublicKey, newAdmin: PublicKey, signer?: Keypair) {
    return program.methods
      .proposeAdmin(new anchor.BN(bondId), newAdmin)
      .accounts({
        admin: signer?.publicKey ?? admin.publicKey,
        bond,
      })
      .signers(signer === undefined ? [] : [signer])
      .rpc();
  }

  function accept(bondId: number, bond: PublicKey, signer: Keypair) {
    return program.methods
      .acceptAdmin(new anchor.BN(bondId))
      .accounts({
        newAdmin: signer.publicKey,
        bond,
      })
      .signers([signer])
      .rpc();
  }

  function addVerifier(bondId: number, bond: PublicKey, verifier: PublicKey, signer?: Keypair) {
    return program.methods
      .addVerifier(new anchor.BN(bondId))
      .accounts({
        admin: signer?.publicKey ?? admin.publicKey,
        bond,
        verifier,
        verifierRecord: verifierPda(bond, verifier),
        systemProgram: SystemProgram.programId,
      })
      .signers(signer === undefined ? [] : [signer])
      .rpc();
  }

  function mintTo(
    bondId: number,
    bond: PublicKey,
    mint: PublicKey,
    investor: PublicKey,
    investorToken: PublicKey,
    signer?: Keypair,
  ) {
    return program.methods
      .mintToInvestor(new anchor.BN(bondId), new anchor.BN(1))
      .accounts({
        admin: signer?.publicKey ?? admin.publicKey,
        bond,
        mint,
        investor,
        kyc: kycPda(bond, investor),
        investorToken,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers(signer === undefined ? [] : [signer])
      .rpc();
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

  async function chainUnixTime(): Promise<number> {
    const info = await provider.connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY);
    if (info === null) {
      throw new Error("clock sysvar missing");
    }
    return Number(info.data.readBigInt64LE(32));
  }

  async function expectCode(pending: Promise<string>, code: string) {
    try {
      await pending;
      assert.fail(`instruction should have failed with ${code}`);
    } catch (err) {
      const text = errorText(err);
      assert.include(text, code, text);
    }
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
