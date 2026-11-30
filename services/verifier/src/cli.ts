import * as fs from "fs";
import { PublicKey } from "@solana/web3.js";
import { commitDocument, fixtureReport, parseSalt } from "./commitment";
import { DEFAULT_VERIFIER_KEYPAIR, loadKeypair } from "./keypair";
import { ratingByte, signReport, verifySignature } from "./sign";
import { DEFAULT_IDL, defaultPayerPath, defaultRpcUrl, submitKpiReport } from "./submit";

const USAGE = `usage:
  verifier commit --fixture <file> --salt <hex>
  verifier sign --fixture <file> --salt <hex> --attained-scaled <u64> --rating <A-E> --bond <pubkey> [--period <u64>] [--keypair <file>]
  verifier submit --fixture <file> --salt <hex> --attained-scaled <u64> --rating <A-E> --bond <pubkey> [--period <u64>] [--keypair <file>] [--url <rpc>] [--payer <file>] [--idl <file>]
  verifier verify-local --pubkey <base58> --message <hex> --signature <hex>
`;

export async function main(argv: string[]): Promise<void> {
  const { command, flags } = parseArgs(argv);
  if (command === "commit") {
    const document = readFixture(required(flags, "fixture"));
    const { canonical, commitment } = commitDocument(document, parseSalt(required(flags, "salt")));
    process.stdout.write(`${canonical}\n${commitment.toString("hex")}\n`);
    return;
  }
  if (command === "sign") {
    const document = readFixture(required(flags, "fixture"));
    const voyage = fixtureReport(document);
    const { commitment } = commitDocument(document, parseSalt(required(flags, "salt")));
    const attainedScaled = parseU64(required(flags, "attained-scaled"), "attained-scaled");
    const rating = ratingByte(required(flags, "rating"));
    const bond = new PublicKey(required(flags, "bond"));
    const periodIndex =
      flags.period === undefined ? voyage.periodIndex : parseU64(flags.period, "period");
    const keypair = loadKeypair(flags.keypair ?? DEFAULT_VERIFIER_KEYPAIR);
    const signed = signReport({
      secretKey: keypair.secretKey,
      bond,
      vesselImo: voyage.imo,
      periodIndex,
      attainedScaled,
      rating,
      dataCommitment: commitment,
    });
    process.stdout.write(
      `message: ${signed.message.toString("hex")}\nsignature: ${signed.signature.toString("hex")}\n`,
    );
    return;
  }
  if (command === "submit") {
    const attainedScaled = parseU64(required(flags, "attained-scaled"), "attained-scaled");
    const rating = ratingByte(required(flags, "rating"));
    const sent = await submitKpiReport({
      fixturePath: required(flags, "fixture"),
      salt: parseSalt(required(flags, "salt")),
      attainedScaled,
      rating,
      bond: new PublicKey(required(flags, "bond")),
      periodIndex: flags.period === undefined ? undefined : parseU64(flags.period, "period"),
      keypairPath: flags.keypair ?? DEFAULT_VERIFIER_KEYPAIR,
      url: flags.url ?? defaultRpcUrl(),
      payerPath: flags.payer ?? defaultPayerPath(),
      idlPath: flags.idl ?? DEFAULT_IDL,
    });
    process.stdout.write(
      [
        `transaction: ${sent.transaction}`,
        `on_time_attained_scaled: ${sent.attainedScaled}`,
        `on_time_commitment: ${sent.commitment.toString("hex")}`,
        `on_time_signature: ${sent.signature.toString("hex")}`,
        "",
      ].join("\n"),
    );
    return;
  }
  if (command === "verify-local") {
    const pubkey = new PublicKey(required(flags, "pubkey"));
    const message = parseHex(required(flags, "message"), "message", 97);
    const signature = parseHex(required(flags, "signature"), "signature", 64);
    if (!verifySignature(pubkey.toBytes(), message, signature)) {
      throw new Error("bad signature");
    }
    process.stdout.write("ok\n");
    return;
  }
  throw new Error(USAGE.trim());
}

function readFixture(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
}

function parseArgs(argv: string[]): { command: string; flags: Record<string, string> } {
  const [command, ...rest] = argv;
  if (command === undefined || command.startsWith("-")) {
    throw new Error(USAGE.trim());
  }
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith("--") || token.length < 3) {
      throw new Error(`unexpected argument ${token}`);
    }
    const body = token.slice(2);
    const eq = body.indexOf("=");
    if (eq !== -1) {
      flags[body.slice(0, eq)] = body.slice(eq + 1);
      continue;
    }
    const value = rest[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`missing value for --${body}`);
    }
    flags[body] = value;
    i += 1;
  }
  return { command, flags };
}

function required(flags: Record<string, string>, name: string): string {
  const value = flags[name];
  if (value === undefined || value === "") {
    throw new Error(`missing --${name}`);
  }
  return value;
}

function parseU64(text: string, name: string): number {
  if (!/^[0-9]+$/.test(text)) {
    throw new Error(`${name} must be a non-negative integer`);
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${name} exceeds Number.MAX_SAFE_INTEGER`);
  }
  return value;
}

function parseHex(text: string, name: string, bytes: number): Buffer {
  const cleaned = text.startsWith("0x") || text.startsWith("0X") ? text.slice(2) : text;
  if (!/^[0-9a-fA-F]+$/.test(cleaned) || cleaned.length !== bytes * 2) {
    throw new Error(`${name} must be ${bytes} bytes of hex`);
  }
  return Buffer.from(cleaned, "hex");
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    process.exit(1);
  });
}
