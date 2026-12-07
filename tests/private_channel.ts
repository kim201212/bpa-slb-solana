import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { assert } from "chai";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import {
  Ed25519Program,
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { startChannelStub } from "../services/channel-stub/src/server";
import {
  CHANNEL_MAX_TRANSACTION_BYTES,
  ChannelClient,
  ChannelRpcError,
  MEMO_PROGRAM_ID,
  auditDisclosure,
  base58Decode,
  base58Encode,
  buildDisclosureTransaction,
  decodeDisclosure,
  encodeDisclosure,
  fetchDisclosure,
  postDisclosure,
} from "../services/verifier/src/channel";
import { commitDocument, parseSalt } from "../services/verifier/src/commitment";
import { loadKeypair } from "../services/verifier/src/keypair";
import {
  MET_ATTAINED_SCALED,
  MET_COMMITMENT,
  MET_RATING,
  VECTOR_CHANNEL_SIGNATURE,
  encodeKpiMessage,
} from "../services/verifier/src/message";
import { signMessage } from "../services/verifier/src/sign";
import { SlbBond } from "../target/types/slb_bond";
import { StubProcess, spawnChannelStub } from "./support/channel_stub";

const ROOT = path.join(__dirname, "..");
const DEMO_SALT = "a5".repeat(32);
const MET_FIXTURE = "fixtures/bunkering/share-met.json";
const MET_COMMITMENT_HEX = "13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574";

function metDocument(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(ROOT, MET_FIXTURE), "utf8"));
}

async function rejection(pending: Promise<unknown>): Promise<Error> {
  try {
    await pending;
  } catch (err) {
    return err as Error;
  }
  throw new Error("expected a rejection");
}

describe("private-channel disclosure", () => {
  const verifier = Keypair.generate();
  const bond = Keypair.generate().publicKey;
  const salt = parseSalt(DEMO_SALT);
  const disclosure = () => ({
    bond: bond.toBase58(),
    periodIndex: 0,
    document: metDocument(),
    salt,
  });

  it("round-trips base58 for a 64-byte signature, with leading zeros", () => {
    const bytes = Buffer.alloc(64, 0xc5);
    bytes[0] = 0;
    bytes[1] = 0;
    const text = base58Encode(bytes);
    assert.match(text, /^11[1-9A-HJ-NP-Za-km-z]+$/);
    assert.deepEqual(Buffer.from(base58Decode(text)), bytes);
    const key = Keypair.generate().publicKey;
    assert.equal(base58Encode(key.toBytes()), key.toBase58());
    assert.deepEqual(Buffer.from(base58Decode(key.toBase58())), key.toBuffer());
  });

  it("writes the memo as canonical JSON that carries the hashed document and the salt", () => {
    const memo = encodeDisclosure(disclosure());
    assert.match(memo, /^\{"bond":"[^"]+","doc":\{"clean_fuels":/);
    assert.include(memo, `"salt":"${DEMO_SALT}","v":"slb-disclosure/1"}`);
    const decoded = decodeDisclosure(memo);
    assert.equal(decoded.bond, bond.toBase58());
    assert.equal(decoded.periodIndex, 0);
    assert.equal(
      commitDocument(decoded.document, Buffer.from(decoded.salt)).commitment.toString("hex"),
      MET_COMMITMENT_HEX,
    );
    assert.throws(() => decodeDisclosure("not json"), /not JSON/);
    assert.throws(() => decodeDisclosure('{"v":"other/1"}'), /slb-disclosure\/1/);
    assert.throws(
      () => decodeDisclosure(memo.replace(DEMO_SALT, DEMO_SALT.toUpperCase())),
      /salt must be 64 lowercase hex/,
    );
  });

  it("refuses a document that does not fit one channel transaction", () => {
    const blockhash = Keypair.generate().publicKey.toBase58();
    const fits = buildDisclosureTransaction({
      verifier,
      memo: encodeDisclosure(disclosure()),
      blockhash,
    });
    assert.isAtMost(fits.serialize().length, CHANNEL_MAX_TRANSACTION_BYTES);
    assert.throws(
      () => buildDisclosureTransaction({ verifier, memo: "x".repeat(1200), blockhash }),
      /does not fit one memo/,
    );
  });

  it("posts to the gateway, fetches by signature, and matches the commitment", async () => {
    const gateway = await startChannelStub();
    try {
      const client = new ChannelClient(gateway.url);
      const posted = await postDisclosure({ client, verifier, disclosure: disclosure() });
      assert.equal(posted.signature.length, 64);
      const fetched = await fetchDisclosure(client, posted.signature);
      assert.equal(fetched.signer.toBase58(), verifier.publicKey.toBase58());
      const audit = auditDisclosure({
        fetched,
        bond,
        periodIndex: 0,
        slotVerifier: verifier.publicKey,
        onChainCommitment: Buffer.from(MET_COMMITMENT_HEX, "hex"),
      });
      assert.equal(audit.match, true);
      assert.equal(audit.recomputed, MET_COMMITMENT_HEX);

      // Each check fails on its own.
      const other = Keypair.generate().publicKey;
      const wrongSigner = auditDisclosure({
        fetched,
        bond,
        periodIndex: 0,
        slotVerifier: other,
        onChainCommitment: Buffer.from(MET_COMMITMENT_HEX, "hex"),
      });
      assert.deepEqual(
        [wrongSigner.signerMatches, wrongSigner.commitmentMatches, wrongSigner.match],
        [false, true, false],
      );
      const wrongBond = auditDisclosure({
        fetched,
        bond: other,
        periodIndex: 0,
        slotVerifier: verifier.publicKey,
        onChainCommitment: Buffer.from(MET_COMMITMENT_HEX, "hex"),
      });
      assert.deepEqual([wrongBond.bondMatches, wrongBond.match], [false, false]);
      const wrongPeriod = auditDisclosure({
        fetched,
        bond,
        periodIndex: 1,
        slotVerifier: verifier.publicKey,
        onChainCommitment: Buffer.from(MET_COMMITMENT_HEX, "hex"),
      });
      assert.deepEqual([wrongPeriod.periodMatches, wrongPeriod.match], [false, false]);
    } finally {
      await gateway.close();
    }
  });

  it("reports a mismatch when the disclosed tonnes differ from the committed document", async () => {
    const gateway = await startChannelStub();
    try {
      const client = new ChannelClient(gateway.url);
      const tampered = JSON.parse(
        fs.readFileSync(path.join(ROOT, "fixtures/auditor/tampered.json"), "utf8"),
      );
      const posted = await postDisclosure({
        client,
        verifier,
        disclosure: { ...disclosure(), document: tampered },
      });
      const audit = auditDisclosure({
        fetched: await fetchDisclosure(client, posted.signature),
        bond,
        periodIndex: 0,
        slotVerifier: verifier.publicKey,
        onChainCommitment: Buffer.from(MET_COMMITMENT_HEX, "hex"),
      });
      assert.equal(audit.signerMatches, true);
      assert.equal(audit.commitmentMatches, false);
      assert.equal(audit.match, false);
    } finally {
      await gateway.close();
    }
  });

  it("does not trust the gateway: a returned transaction with other bytes is rejected", async () => {
    const gateway = await startChannelStub();
    try {
      const client = new ChannelClient(gateway.url);
      const first = await postDisclosure({ client, verifier, disclosure: disclosure() });
      const second = await postDisclosure({
        client,
        verifier,
        disclosure: { ...disclosure(), periodIndex: 1 },
      });
      // A gateway that answers the first signature with the second transaction.
      const swapped = new ChannelClient(gateway.url);
      swapped.transaction = async () => client.transaction(second.signatureBase58);
      const err = await rejection(fetchDisclosure(swapped, first.signature));
      assert.match(err.message, /different signature/);

      const none = await rejection(fetchDisclosure(client, VECTOR_CHANNEL_SIGNATURE));
      assert.match(none.message, /channel has no transaction/);
    } finally {
      await gateway.close();
    }
  });

  it("the gateway admits Memo only and drops a transaction whose signature does not verify", async () => {
    const gateway = await startChannelStub();
    try {
      const client = new ChannelClient(gateway.url);
      const blockhash = await client.latestBlockhash();
      const transfer = new Transaction({ feePayer: verifier.publicKey, recentBlockhash: blockhash });
      transfer.add(
        SystemProgram.transfer({
          fromPubkey: verifier.publicKey,
          toPubkey: bond,
          lamports: 1,
        }),
      );
      transfer.sign(verifier);
      const refused = (await rejection(
        client.call("sendTransaction", [transfer.serialize().toString("base64")]),
      )) as ChannelRpcError;
      assert.equal(refused.code, -32602);
      assert.match(refused.message, /Memo/);

      const memo = new Transaction({ feePayer: verifier.publicKey, recentBlockhash: blockhash });
      memo.add(
        new TransactionInstruction({
          programId: MEMO_PROGRAM_ID,
          keys: [],
          data: Buffer.from("x", "utf8"),
        }),
      );
      memo.sign(verifier);
      const raw = memo.serialize();
      raw[1] ^= 0xff;
      const signature = (await client.call("sendTransaction", [raw.toString("base64")])) as string;
      assert.equal(await client.signatureStatus(signature), null);

      const missing = (await rejection(client.call("getBalance", [bond.toBase58()]))) as ChannelRpcError;
      assert.equal(missing.code, -32601);

      // No blockhash from this gateway: sent, never lands, and the caller is told.
      const stale = await rejection(
        postDisclosure({
          client: Object.assign(new ChannelClient(gateway.url), {
            latestBlockhash: async () => Keypair.generate().publicKey.toBase58(),
          }),
          verifier,
          disclosure: disclosure(),
          timeoutMs: 300,
          pollMs: 50,
        }),
      );
      assert.match(stale.message, /did not report disclosure .* Nothing was sent to L1/);
    } finally {
      await gateway.close();
    }
  });

  it("with auth on, only an operator token reads a transaction", async () => {
    const gateway = await startChannelStub({ tokens: { "op-token": "operator", "user-token": "user" } });
    try {
      // sendTransaction and getSignatureStatuses need no token.
      const posted = await postDisclosure({
        client: new ChannelClient(gateway.url),
        verifier,
        disclosure: disclosure(),
      });
      const anonymous = (await rejection(
        fetchDisclosure(new ChannelClient(gateway.url), posted.signature),
      )) as ChannelRpcError;
      assert.deepEqual([anonymous.httpStatus, anonymous.code], [401, -32001]);
      const user = (await rejection(
        fetchDisclosure(new ChannelClient(gateway.url, "user-token"), posted.signature),
      )) as ChannelRpcError;
      assert.deepEqual([user.httpStatus, user.code], [403, -32003]);
      const fetched = await fetchDisclosure(
        new ChannelClient(gateway.url, "op-token"),
        posted.signature,
      );
      assert.equal(fetched.disclosure.bond, bond.toBase58());
    } finally {
      await gateway.close();
    }
  });
});

describe("private-channel report on chain", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.slbBond as Program<SlbBond>;
  const admin = provider.wallet;
  const verifier = loadKeypair(path.join(ROOT, "fixtures/keys/verifier.json"));
  const OPERATOR = "test-operator-token";
  const USER = "test-user-token";
  let channel: StubProcess;

  before(async () => {
    channel = await spawnChannelStub({
      CHANNEL_STUB_OPERATOR_TOKEN: OPERATOR,
      CHANNEL_STUB_USER_TOKEN: USER,
    });
  });

  after(() => {
    channel?.stop();
  });

  const pda = (seeds: Buffer[]): PublicKey =>
    PublicKey.findProgramAddressSync(seeds, program.programId)[0];
  const le = (value: number): Buffer => new anchor.BN(value).toArrayLike(Buffer, "le", 8);

  async function openBond(bondId: number) {
    const bond = pda([Buffer.from("bond"), admin.publicKey.toBuffer(), le(bondId)]);
    const clock = await provider.connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY);
    if (clock === null) {
      throw new Error("clock sysvar missing");
    }
    const now = Number(clock.data.readBigInt64LE(32));
    const accounts = {
      bond,
      period: pda([Buffer.from("period"), bond.toBuffer(), le(0)]),
      verifierRecord: pda([Buffer.from("verifier"), bond.toBuffer(), verifier.publicKey.toBuffer()]),
      kpi: pda([Buffer.from("kpi"), bond.toBuffer(), le(0)]),
    };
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
        period: accounts.period,
        verifierRecord: accounts.verifierRecord,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    return accounts;
  }

  function cli(args: string[], env: Record<string, string>) {
    return spawnSync(
      path.join(ROOT, "node_modules/.bin/ts-node"),
      ["-P", "tsconfig.json", "--transpile-only", "services/verifier/src/cli.ts", ...args],
      { cwd: ROOT, encoding: "utf8", env: { ...process.env, SLB_CHANNEL_TOKEN: "", ...env } },
    );
  }

  it("stores the channel signature and audits the disclosure back out of the channel", async () => {
    const opened = await openBond(160);
    const sent = cli(
      [
        "submit",
        "--fixture",
        MET_FIXTURE,
        "--salt",
        DEMO_SALT,
        "--rating",
        "A",
        "--bond",
        opened.bond.toBase58(),
        "--channel-url",
        channel.url,
      ],
      {},
    );
    assert.equal(sent.status, 0, `${sent.stderr}\n${sent.stdout}`);
    const line = /on_time_channel_signature: (\S+)/.exec(sent.stdout);
    assert.isNotNull(line, sent.stdout);
    const report = await program.account.kpiReport.fetch(opened.kpi);
    assert.equal(base58Encode(Uint8Array.from(report.onTimeChannelSignature)), line?.[1]);
    assert.deepEqual(Array.from(report.lateChannelSignature), new Array(64).fill(0));
    assert.equal(Buffer.from(report.onTimeCommitment).toString("hex"), MET_COMMITMENT_HEX);

    const auditArgs = ["audit", "--bond", opened.bond.toBase58(), "--period", "0"];
    const audit = cli(auditArgs, { SLB_CHANNEL_URL: channel.url, SLB_CHANNEL_TOKEN: OPERATOR });
    assert.equal(audit.status, 0, `${audit.stderr}\n${audit.stdout}`);
    assert.include(audit.stdout, `channel_signer: ${verifier.publicKey.toBase58()} match`);
    assert.include(audit.stdout, `commitment_on_chain: ${MET_COMMITMENT_HEX} match`);
    assert.include(audit.stdout, `attained_on_chain: ${MET_ATTAINED_SCALED} match`);
    assert.match(audit.stdout, /result: match\n$/);
    // The token is a credential. It is read from the environment and not echoed.
    assert.notInclude(audit.stdout + audit.stderr, OPERATOR);

    const anonymous = cli(auditArgs, { SLB_CHANNEL_URL: channel.url });
    assert.notEqual(anonymous.status, 0);
    assert.match(anonymous.stderr, /getTransaction failed \(-32001\)/);
    const user = cli(auditArgs, { SLB_CHANNEL_URL: channel.url, SLB_CHANNEL_TOKEN: USER });
    assert.notEqual(user.status, 0);
    assert.match(user.stderr, /getTransaction failed \(-32003\)/);

    const noGateway = cli(auditArgs, { SLB_CHANNEL_URL: "" });
    assert.notEqual(noGateway.status, 0);
    assert.match(noGateway.stderr, /missing --channel-url/);
  });

  it("fails the audit when the signed integer is not the one the disclosed document yields", async () => {
    const opened = await openBond(161);
    const sent = cli(
      [
        "submit",
        "--fixture",
        MET_FIXTURE,
        "--salt",
        DEMO_SALT,
        "--rating",
        "A",
        "--bond",
        opened.bond.toBase58(),
        "--attained-scaled",
        "1",
        "--allow-mismatch",
      ],
      { SLB_CHANNEL_URL: channel.url },
    );
    assert.equal(sent.status, 0, `${sent.stderr}\n${sent.stdout}`);
    const audit = cli(["audit", "--bond", opened.bond.toBase58(), "--period", "0"], {
      SLB_CHANNEL_URL: channel.url,
      SLB_CHANNEL_TOKEN: OPERATOR,
    });
    assert.notEqual(audit.status, 0, audit.stdout);
    assert.include(audit.stdout, `commitment_on_chain: ${MET_COMMITMENT_HEX} match`);
    assert.include(audit.stdout, "attained_recomputed: 3114000");
    assert.include(audit.stdout, "attained_on_chain: 1 mismatch");
    assert.match(audit.stdout, /result: mismatch\n$/);
  });

  it("rejects a report whose channel signature is all zeros", async () => {
    const opened = await openBond(162);
    const zero = Buffer.alloc(64);
    // The TypeScript encoder refuses zeros, so the last 64 bytes are cleared by hand.
    const message = encodeKpiMessage({
      bond: opened.bond,
      vesselImo: 1_234_567,
      periodIndex: 0,
      attainedScaled: MET_ATTAINED_SCALED,
      rating: MET_RATING,
      dataCommitment: MET_COMMITMENT,
      channelSignature: VECTOR_CHANNEL_SIGNATURE,
    });
    message.fill(0, 97);
    assert.throws(
      () =>
        encodeKpiMessage({
          bond: opened.bond,
          vesselImo: 1_234_567,
          periodIndex: 0,
          attainedScaled: MET_ATTAINED_SCALED,
          rating: MET_RATING,
          dataCommitment: MET_COMMITMENT,
          channelSignature: zero,
        }),
      /all zeros/,
    );
    const ed25519 = Ed25519Program.createInstructionWithPublicKey({
      publicKey: verifier.publicKey.toBytes(),
      message,
      signature: signMessage(verifier.secretKey, message),
    });
    const submit = await program.methods
      .submitKpiReport(
        new anchor.BN(1_234_567),
        new anchor.BN(0),
        new anchor.BN(MET_ATTAINED_SCALED),
        MET_RATING,
        Array.from(MET_COMMITMENT),
        Array.from(zero),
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
    const err = await rejection(provider.sendAndConfirm(new Transaction().add(ed25519, submit)));
    assert.match(String(err), /ChannelSignatureMissing|0x178c|6028/);
    assert.isNull(await provider.connection.getAccountInfo(opened.kpi));
  });
});
