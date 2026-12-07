// The disclosure against a real Solana Private Channels gateway.
//
// Skipped unless SLB_SPC_URL is set, so `npm test` and CI stay on the stub.
// To run it: `npm run spc -- up`, then the suite the way CI runs it, which
// starts the validator the second half needs:
//   SLB_SPC_URL=http://127.0.0.1:38899 NO_DNA=1 anchor test --validator legacy
// The tokens are read from target/spc-local/*.token, or from the files
// SLB_SPC_OPERATOR_TOKEN_FILE and SLB_SPC_USER_TOKEN_FILE name.
import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert } from "chai";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, PublicKey, SYSVAR_CLOCK_PUBKEY, SystemProgram } from "@solana/web3.js";
import {
  ChannelClient,
  ChannelRpcError,
  auditDisclosure,
  base58Encode,
  buildDisclosureTransaction,
  encodeDisclosure,
  fetchDisclosure,
  postDisclosure,
} from "../services/verifier/src/channel";
import { parseSalt } from "../services/verifier/src/commitment";
import { loadKeypair } from "../services/verifier/src/keypair";
import { MET_ATTAINED_SCALED } from "../services/verifier/src/message";
import { SlbBond } from "../target/types/slb_bond";

const ROOT = path.join(__dirname, "..");
const SPC_URL = process.env.SLB_SPC_URL ?? "";
const DEMO_SALT = "a5".repeat(32);
const MET_FIXTURE = "fixtures/bunkering/share-met.json";
const MET_COMMITMENT_HEX = "13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574";

function token(envName: string, fallback: string): string {
  const file = process.env[envName] ?? path.join(ROOT, "target", "spc-local", fallback);
  return fs.readFileSync(file, "utf8").trim();
}

async function rejection(pending: Promise<unknown>): Promise<Error> {
  try {
    await pending;
  } catch (err) {
    return err as Error;
  }
  throw new Error("expected a rejection");
}

describe("private-channel disclosure on a real gateway", function () {
  const verifier = Keypair.generate();
  const bond = Keypair.generate().publicKey;
  const disclosure = () => ({
    bond: bond.toBase58(),
    periodIndex: 0,
    document: JSON.parse(fs.readFileSync(path.join(ROOT, MET_FIXTURE), "utf8")),
    salt: parseSalt(DEMO_SALT),
  });
  let operator = "";
  let user = "";

  before(function () {
    if (SPC_URL === "") {
      this.skip();
    }
    operator = token("SLB_SPC_OPERATOR_TOKEN_FILE", "operator.token");
    user = token("SLB_SPC_USER_TOKEN_FILE", "user.token");
  });

  it("takes the memo from a key the channel has never seen, with no token", async () => {
    const posted = await postDisclosure({
      client: new ChannelClient(SPC_URL),
      verifier,
      disclosure: disclosure(),
    });
    assert.equal(posted.signature.length, 64);

    const fetched = await fetchDisclosure(new ChannelClient(SPC_URL, operator), posted.signature);
    assert.equal(fetched.signer.toBase58(), verifier.publicKey.toBase58());
    const audit = auditDisclosure({
      fetched,
      bond,
      periodIndex: 0,
      slotVerifier: verifier.publicKey,
      onChainCommitment: Buffer.from(MET_COMMITMENT_HEX, "hex"),
    });
    assert.equal(audit.recomputed, MET_COMMITMENT_HEX);
    assert.equal(audit.match, true);
  });

  it("reads a transaction back for an operator token only", async () => {
    const posted = await postDisclosure({
      client: new ChannelClient(SPC_URL),
      verifier,
      disclosure: { ...disclosure(), periodIndex: 1 },
    });
    const anonymous = (await rejection(
      fetchDisclosure(new ChannelClient(SPC_URL), posted.signature),
    )) as ChannelRpcError;
    assert.deepEqual([anonymous.httpStatus, anonymous.code], [401, -32001]);
    const asUser = (await rejection(
      fetchDisclosure(new ChannelClient(SPC_URL, user), posted.signature),
    )) as ChannelRpcError;
    assert.deepEqual([asUser.httpStatus, asUser.code], [403, -32003]);
    const forged = (await rejection(
      fetchDisclosure(new ChannelClient(SPC_URL, `${operator.slice(0, -4)}AAAA`), posted.signature),
    )) as ChannelRpcError;
    assert.deepEqual([forged.httpStatus, forged.code], [401, -32001]);
    const fetched = await fetchDisclosure(new ChannelClient(SPC_URL, operator), posted.signature);
    assert.equal(fetched.disclosure.periodIndex, 1);
  });

  it("drops a transaction whose signature does not verify, without an error", async () => {
    const client = new ChannelClient(SPC_URL);
    const transaction = buildDisclosureTransaction({
      verifier,
      memo: encodeDisclosure({ ...disclosure(), periodIndex: 2 }),
      blockhash: await client.latestBlockhash(),
    });
    const wire = Buffer.from(transaction.serialize());
    // Byte 0 is the signature count. The signature is the next 64 bytes.
    wire[1] ^= 0xff;
    const answer = await rejectionOrValue(client.call("sendTransaction", [wire.toString("base64"), { encoding: "base64" }]));
    // The gateway may refuse it outright. Only its own JSON-RPC error counts:
    // a gateway that is down or a wrong URL is not a refusal.
    if (answer instanceof Error) {
      assert.instanceOf(answer, ChannelRpcError, answer.message);
      assert.notEqual((answer as ChannelRpcError).code, 0, answer.message);
    }
    // Refused or accepted, it must never land. A good one gets 30 s in postDisclosure.
    const signature = base58Encode(wire.subarray(1, 65));
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      assert.isNull(await client.signatureStatus(signature));
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  });
});

async function rejectionOrValue(pending: Promise<unknown>): Promise<unknown> {
  try {
    return await pending;
  } catch (err) {
    return err;
  }
}

describe("private-channel report on chain, through a real gateway", function () {
  let provider: anchor.AnchorProvider;
  let program: Program<SlbBond>;
  const verifier = loadKeypair(path.join(ROOT, "fixtures/keys/verifier.json"));
  let operator = "";
  let user = "";

  before(function () {
    if (SPC_URL === "") {
      this.skip();
    }
    provider = anchor.AnchorProvider.env();
    anchor.setProvider(provider);
    program = anchor.workspace.slbBond as Program<SlbBond>;
    operator = token("SLB_SPC_OPERATOR_TOKEN_FILE", "operator.token");
    user = token("SLB_SPC_USER_TOKEN_FILE", "user.token");
  });

  const pda = (seeds: Buffer[]): PublicKey =>
    PublicKey.findProgramAddressSync(seeds, program.programId)[0];
  const le = (value: number): Buffer => new anchor.BN(value).toArrayLike(Buffer, "le", 8);

  function cli(args: string[], env: Record<string, string>) {
    return spawnSync(
      path.join(ROOT, "node_modules/.bin/ts-node"),
      ["-P", "tsconfig.json", "--transpile-only", "services/verifier/src/cli.ts", ...args],
      { cwd: ROOT, encoding: "utf8", env: { ...process.env, SLB_CHANNEL_TOKEN: "", ...env } },
    );
  }

  it("submits through the channel and audits the report back out of it", async () => {
    const admin = provider.wallet;
    const bondId = 180;
    const bond = pda([Buffer.from("bond"), admin.publicKey.toBuffer(), le(bondId)]);
    const clock = await provider.connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY);
    if (clock === null) {
      throw new Error("clock sysvar missing");
    }
    const now = Number(clock.data.readBigInt64LE(32));
    const period = pda([Buffer.from("period"), bond.toBuffer(), le(0)]);
    const verifierRecord = pda([Buffer.from("verifier"), bond.toBuffer(), verifier.publicKey.toBuffer()]);
    const kpi = pda([Buffer.from("kpi"), bond.toBuffer(), le(0)]);
    await program.methods
      .initializeBond(
        new anchor.BN(bondId),
        new anchor.BN(1_234_567),
        0,
        verifier.publicKey,
        500,
        25,
        new anchor.BN(now - 30),
        new anchor.BN(now + 20_000),
        new anchor.BN(now + 20_000),
        new anchor.BN(5_000_000),
      )
      .accounts({
        admin: admin.publicKey,
        bond,
        mint: pda([Buffer.from("mint"), bond.toBuffer()]),
        period,
        verifierRecord,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      } as never)
      .rpc();

    const sent = cli(
      ["submit", "--fixture", MET_FIXTURE, "--salt", DEMO_SALT, "--rating", "A", "--bond", bond.toBase58()],
      { SLB_CHANNEL_URL: SPC_URL },
    );
    assert.equal(sent.status, 0, `${sent.stderr}\n${sent.stdout}`);
    const line = /on_time_channel_signature: (\S+)/.exec(sent.stdout);
    assert.isNotNull(line, sent.stdout);
    const report = await program.account.kpiReport.fetch(kpi);
    assert.equal(base58Encode(Uint8Array.from(report.onTimeChannelSignature)), line?.[1]);
    assert.equal(Buffer.from(report.onTimeCommitment).toString("hex"), MET_COMMITMENT_HEX);

    const auditArgs = ["audit", "--bond", bond.toBase58(), "--period", "0"];
    const audit = cli(auditArgs, { SLB_CHANNEL_URL: SPC_URL, SLB_CHANNEL_TOKEN: operator });
    assert.equal(audit.status, 0, `${audit.stderr}\n${audit.stdout}`);
    assert.include(audit.stdout, `channel_signer: ${verifier.publicKey.toBase58()} match`);
    assert.include(audit.stdout, `commitment_on_chain: ${MET_COMMITMENT_HEX} match`);
    assert.include(audit.stdout, `attained_on_chain: ${MET_ATTAINED_SCALED} match`);
    assert.match(audit.stdout, /result: match\n$/);
    assert.notInclude(audit.stdout + audit.stderr, operator);

    const anonymous = cli(auditArgs, { SLB_CHANNEL_URL: SPC_URL });
    assert.notEqual(anonymous.status, 0);
    assert.match(anonymous.stderr, /getTransaction failed \(-32001\)/);
    const asUser = cli(auditArgs, { SLB_CHANNEL_URL: SPC_URL, SLB_CHANNEL_TOKEN: user });
    assert.notEqual(asUser.status, 0);
    assert.match(asUser.stderr, /getTransaction failed \(-32003\)/);
  });
});
