import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert } from "chai";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey, SYSVAR_CLOCK_PUBKEY, SystemProgram } from "@solana/web3.js";
import { commitDocument, parseSalt } from "../services/verifier/src/commitment";
import { loadKeypair } from "../services/verifier/src/keypair";
import { SlbBond } from "../target/types/slb_bond";
import { spawnChannelStub } from "./support/channel_stub";

const ROOT = path.join(__dirname, "..");
const EXAMPLE = "fixtures/bunkering/busan-supply.example.json";
const DEMO_SALT = "a5".repeat(32);
const DEMO_BASE_RATE_BPS = 500;
const DEMO_STEP_UP_BPS = 25;
const DEMO_VESSEL_IMO = new anchor.BN(1_234_567);
const DEMO_TARGET_SCALED = new anchor.BN(5_000_000);
const CAPACITY_UNIT_DWT = 0;
/** 950 t non-clean / 1,000 t = 95%, times 1_000_000. */
const EXAMPLE_ATTAINED = 95_000_000;

describe("bunkering supply report on localnet", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.slbBond as Program<SlbBond>;
  const admin = provider.wallet;
  const verifier = loadKeypair(path.join(ROOT, "fixtures/keys/verifier.json"));

  it("accepts a report built from the example bunkering JSON", async () => {
    const bondId = 158;
    const bond = PublicKey.findProgramAddressSync(
      [
        Buffer.from("bond"),
        admin.publicKey.toBuffer(),
        new anchor.BN(bondId).toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    )[0];
    const mint = PublicKey.findProgramAddressSync(
      [Buffer.from("mint"), bond.toBuffer()],
      program.programId,
    )[0];
    const period = PublicKey.findProgramAddressSync(
      [Buffer.from("period"), bond.toBuffer(), new anchor.BN(0).toArrayLike(Buffer, "le", 8)],
      program.programId,
    )[0];
    const verifierRecord = PublicKey.findProgramAddressSync(
      [Buffer.from("verifier"), bond.toBuffer(), verifier.publicKey.toBuffer()],
      program.programId,
    )[0];
    const kpi = PublicKey.findProgramAddressSync(
      [Buffer.from("kpi"), bond.toBuffer(), new anchor.BN(0).toArrayLike(Buffer, "le", 8)],
      program.programId,
    )[0];

    const clock = await provider.connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY);
    if (clock === null) {
      throw new Error("clock sysvar missing");
    }
    const now = Number(clock.data.readBigInt64LE(32));
    await program.methods
      .initializeBond(
        new anchor.BN(bondId),
        DEMO_VESSEL_IMO,
        CAPACITY_UNIT_DWT,
        verifier.publicKey,
        DEMO_BASE_RATE_BPS,
        DEMO_STEP_UP_BPS,
        new anchor.BN(now - 30),
        new anchor.BN(now + 20_000),
        new anchor.BN(now + 20_000),
        DEMO_TARGET_SCALED,
      )
      .accounts({
        admin: admin.publicKey,
        bond,
        mint,
        period,
        verifierRecord,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const channel = await spawnChannelStub();
    const result = spawnSync(
      path.join(ROOT, "node_modules/.bin/ts-node"),
      [
        "-P",
        "tsconfig.json",
        "--transpile-only",
        "services/verifier/src/cli.ts",
        "submit",
        "--fixture",
        EXAMPLE,
        "--salt",
        DEMO_SALT,
        "--rating",
        "A",
        "--bond",
        bond.toBase58(),
      ],
      { cwd: ROOT, encoding: "utf8", env: { ...process.env, SLB_CHANNEL_URL: channel.url } },
    );
    channel.stop();
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
    assert.match(result.stdout, new RegExp(`on_time_attained_scaled: ${EXAMPLE_ATTAINED}`));

    const document = JSON.parse(fs.readFileSync(path.join(ROOT, EXAMPLE), "utf8"));
    const expected = commitDocument(document, parseSalt(DEMO_SALT));
    const report = await program.account.kpiReport.fetch(kpi);
    assert.equal(report.onTimePresent, true);
    assert.equal(report.periodIndex.toNumber(), 0);
    assert.equal(report.vesselImo.toNumber(), 1_234_567);
    assert.equal(report.onTimeRating, 1);
    assert.ok(report.onTimeAttainedScaled.eq(new anchor.BN(EXAMPLE_ATTAINED)));
    assert.equal(Buffer.from(report.onTimeCommitment).toString("hex"), expected.commitment.toString("hex"));
    assert.equal(report.onTimeSignature.length, 64);
    assert.match(result.stdout, new RegExp(`on_time_commitment: ${expected.commitment.toString("hex")}`));
  });
});
