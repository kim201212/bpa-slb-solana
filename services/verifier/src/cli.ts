import { PublicKey } from "@solana/web3.js";
import { auditFromChannel } from "./audit";
import { CHANNEL_TOKEN_ENV, base58Decode } from "./channel";
import { formatCliError } from "./cli-error";
import { commitDocument, parseSalt } from "./commitment";
import { DEFAULT_VERIFIER_KEYPAIR, loadKeypair } from "./keypair";
import { bindCleanFuels, prepareReport } from "./report";
import { ratingByte, signReport, verifySignature } from "./sign";
import { DEVNET_PROGRAM_ID, rpcUrlFrom, runKeylessCheck } from "./check";
import { DEFAULT_IDL, defaultPayerPath, defaultRpcUrl, submitKpiReport } from "./submit";
import {
  isBunkeringSupply,
  parseCleanFuelList,
  readFixture,
  validateBunkeringSupply,
  validateVoyage,
} from "./voyage";

const USAGE = `usage:
  verifier commit --fixture <file> --salt <hex>
  verifier sign --fixture <file> --salt <hex> --rating <A-E> --bond <pubkey> [--attained-scaled <u64>] [--allow-mismatch] [--period <u64>] [--clean-fuels <csv>] [--keypair <file>] --channel-signature <hex|base58>
  verifier submit --fixture <file> --salt <hex> --rating <A-E> --bond <pubkey> [--attained-scaled <u64>] [--allow-mismatch] [--period <u64>] [--clean-fuels <csv>] [--keypair <file>] [--url <rpc>] [--payer <file>] [--idl <file>] [--channel-url <gateway>]
  verifier audit --bond <pubkey> --period <u64> [--slot <on-time|late>] [--url <rpc>] [--idl <file>] [--channel-url <gateway>]
  verifier verify-local --pubkey <base58> --message <hex> --signature <hex>
  verifier check --bond <pubkey> [--url <rpc>] [--program <pubkey>] [--fixtures <repo>]

The private-channel gateway is --channel-url or SLB_CHANNEL_URL. Its token is read from SLB_CHANNEL_TOKEN.
check reads the cluster from --url, ANCHOR_PROVIDER_URL, or DEVNET_RPC_URL. It prints no URL and uses no keypair.
`;

const CHANNEL_URL_ENV = "SLB_CHANNEL_URL";

const SIGN_FLAGS = [
  "fixture",
  "salt",
  "attained-scaled",
  "rating",
  "bond",
  "period",
  "keypair",
  "allow-mismatch",
  "clean-fuels",
];

const COMMANDS: Record<string, { flags: Set<string>; booleanFlags: Set<string> }> = {
  commit: { flags: new Set(["fixture", "salt"]), booleanFlags: new Set() },
  sign: {
    flags: new Set([...SIGN_FLAGS, "channel-signature"]),
    booleanFlags: new Set(["allow-mismatch"]),
  },
  submit: {
    flags: new Set([...SIGN_FLAGS, "url", "payer", "idl", "channel-url"]),
    booleanFlags: new Set(["allow-mismatch"]),
  },
  audit: {
    flags: new Set(["bond", "period", "slot", "url", "idl", "channel-url"]),
    booleanFlags: new Set(),
  },
  "verify-local": {
    flags: new Set(["pubkey", "message", "signature"]),
    booleanFlags: new Set(),
  },
  check: {
    flags: new Set(["bond", "url", "program", "fixtures"]),
    booleanFlags: new Set(),
  },
};

export async function main(argv: string[]): Promise<void> {
  const { command, flags } = parseArgs(argv);
  if (command === "commit") {
    let document = readFixture(required(flags, "fixture"));
    if (isBunkeringSupply(document)) {
      validateBunkeringSupply(document, true);
      // Same bytes `sign` hashes: the clean set is always in the document.
      document = bindCleanFuels(document as Record<string, unknown>);
    } else {
      validateVoyage(document, true);
    }
    const { canonical, commitment } = commitDocument(document, parseSalt(required(flags, "salt")));
    process.stdout.write(`${canonical}\n${commitment.toString("hex")}\n`);
    return;
  }
  if (command === "sign") {
    const prepared = prepareFromFlags(flags);
    const keypair = loadKeypair(flags.keypair ?? DEFAULT_VERIFIER_KEYPAIR);
    const signed = signReport({
      secretKey: keypair.secretKey,
      bond: parsePubkey(required(flags, "bond"), "bond"),
      vesselImo: prepared.imo,
      periodIndex: prepared.periodIndex,
      attainedScaled: prepared.attainedScaled,
      rating: prepared.rating,
      dataCommitment: prepared.commitment,
      channelSignature: parseChannelSignature(required(flags, "channel-signature")),
    });
    process.stdout.write(
      `message: ${signed.message.toString("hex")}\nsignature: ${signed.signature.toString("hex")}\n`,
    );
    return;
  }
  if (command === "submit") {
    const url = flags.url ?? defaultRpcUrl();
    if (/mainnet/i.test(url)) {
      throw new Error(
        "refusing mainnet: the demo verifier key is public and must not be funded on mainnet",
      );
    }
    const sent = await submitKpiReport({
      fixturePath: required(flags, "fixture"),
      salt: parseSalt(required(flags, "salt")),
      attainedScaled: flag(flags, "attained-scaled"),
      allowMismatch: flags["allow-mismatch"] === "true",
      rating: ratingByte(required(flags, "rating")),
      bond: parsePubkey(required(flags, "bond"), "bond"),
      cleanFuels: cleanFuelsFlag(flags),
      periodIndex: flags.period === undefined ? undefined : parseU64(flags.period, "period"),
      keypairPath: flags.keypair ?? DEFAULT_VERIFIER_KEYPAIR,
      url,
      payerPath: flags.payer ?? defaultPayerPath(),
      idlPath: flags.idl ?? DEFAULT_IDL,
      channelUrl: channelUrl(flags),
      channelToken: process.env[CHANNEL_TOKEN_ENV],
    });
    // The field prefix names the slot the program wrote.
    const prefix = sent.slot === "on-time" ? "on_time" : "late";
    process.stdout.write(
      [
        `transaction: ${sent.transaction}`,
        `${prefix}_attained_scaled: ${sent.attainedScaled}`,
        `${prefix}_commitment: ${sent.commitment.toString("hex")}`,
        `${prefix}_channel_signature: ${sent.channelSignatureBase58}`,
        `${prefix}_signature: ${sent.signature.toString("hex")}`,
        "",
      ].join("\n"),
    );
    if (sent.slot === "late") {
      process.stderr.write(
        "report_deadline has passed: the report is in the late slot. The crank does not read it.\n",
      );
    }
    return;
  }
  if (command === "audit") {
    const slot = flags.slot;
    if (slot !== undefined && slot !== "on-time" && slot !== "late") {
      throw new Error("slot must be on-time or late");
    }
    const audit = await auditFromChannel({
      bond: parsePubkey(required(flags, "bond"), "bond"),
      periodIndex: parseU64(required(flags, "period"), "period"),
      slot,
      url: flags.url ?? defaultRpcUrl(),
      idlPath: flags.idl ?? DEFAULT_IDL,
      channelUrl: channelUrl(flags),
      channelToken: process.env[CHANNEL_TOKEN_ENV],
    });
    process.stdout.write(
      [
        `slot: ${audit.slot}`,
        `channel_signature: ${audit.channelSignature}`,
        `channel_signer: ${audit.signer} ${verdict(audit.signerMatches)}`,
        `bond: ${verdict(audit.bondMatches)}`,
        `period: ${verdict(audit.periodMatches)}`,
        `document: ${audit.canonical}`,
        `commitment_recomputed: ${audit.recomputed}`,
        `commitment_on_chain: ${audit.onChain} ${verdict(audit.commitmentMatches)}`,
        `attained_recomputed: ${audit.recomputedAttainedScaled}`,
        `attained_on_chain: ${audit.onChainAttainedScaled} ${verdict(audit.attainedMatches)}`,
        `result: ${verdict(audit.match)}`,
        "",
      ].join("\n"),
    );
    if (!audit.match) {
      throw new Error("the channel disclosure does not match the on-chain report");
    }
    return;
  }
  if (command === "check") {
    const checked = await runKeylessCheck({
      bond: parsePubkey(required(flags, "bond"), "bond"),
      programId:
        flags.program === undefined ? DEVNET_PROGRAM_ID : parsePubkey(flags.program, "program"),
      rpcUrl: rpcUrlFrom(flags.url, process.env),
      fixturesRoot: flags.fixtures ?? process.cwd(),
    });
    process.stdout.write(checked.table);
    if (!checked.ok) {
      throw new Error("on-chain state does not match the fixtures");
    }
    return;
  }
  if (command === "verify-local") {
    const pubkey = parsePubkey(required(flags, "pubkey"), "pubkey");
    const message = parseHex(required(flags, "message"), "message", 161);
    const signature = parseHex(required(flags, "signature"), "signature", 64);
    if (!verifySignature(pubkey.toBytes(), message, signature)) {
      throw new Error("signature does not match this pubkey and message");
    }
    process.stdout.write("ok\n");
    return;
  }
  throw new Error(USAGE.trim());
}

function verdict(ok: boolean): string {
  return ok ? "match" : "mismatch";
}

function channelUrl(flags: Record<string, string>): string {
  const url = flags["channel-url"] ?? process.env[CHANNEL_URL_ENV];
  if (url === undefined || url === "") {
    throw new Error(`missing --channel-url (or ${CHANNEL_URL_ENV}): the private-channel gateway`);
  }
  return url;
}

function prepareFromFlags(flags: Record<string, string>) {
  return prepareReport({
    document: readFixture(required(flags, "fixture")),
    salt: parseSalt(required(flags, "salt")),
    period: flags.period === undefined ? undefined : parseU64(flags.period, "period"),
    attainedScaled: flag(flags, "attained-scaled"),
    allowMismatch: flags["allow-mismatch"] === "true",
    rating: ratingByte(required(flags, "rating")),
    cleanFuels: cleanFuelsFlag(flags),
  });
}

function cleanFuelsFlag(flags: Record<string, string>): string[] | undefined {
  if (flags["clean-fuels"] === undefined) {
    return undefined;
  }
  return parseCleanFuelList(flags["clean-fuels"]);
}

function flag(flags: Record<string, string>, name: string): number | undefined {
  if (flags[name] === undefined) {
    return undefined;
  }
  return parseU64(flags[name], name);
}

function parseArgs(argv: string[]): { command: string; flags: Record<string, string> } {
  const [command, ...rest] = argv;
  // Own keys only, so `constructor` and `toString` are unknown commands.
  if (
    command === undefined ||
    command.startsWith("-") ||
    !Object.prototype.hasOwnProperty.call(COMMANDS, command)
  ) {
    throw new Error(USAGE.trim());
  }
  const spec = COMMANDS[command];
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith("--") || token.length < 3) {
      throw new Error(`unexpected argument ${token}`);
    }
    const body = token.slice(2);
    const eq = body.indexOf("=");
    const name = eq === -1 ? body : body.slice(0, eq);
    if (name === "" || !spec.flags.has(name)) {
      throw new Error(`unknown flag --${name}`);
    }
    if (flags[name] !== undefined) {
      throw new Error(`duplicate flag --${name}`);
    }
    if (spec.booleanFlags.has(name)) {
      const value = eq === -1 ? "true" : body.slice(eq + 1);
      if (value !== "true") {
        throw new Error(`--${name} is a flag and does not take a value`);
      }
      flags[name] = "true";
      continue;
    }
    if (eq !== -1) {
      flags[name] = body.slice(eq + 1);
      continue;
    }
    const value = rest[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`missing value for --${name}`);
    }
    flags[name] = value;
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

function parsePubkey(text: string, name: string): PublicKey {
  try {
    return new PublicKey(text);
  } catch {
    throw new Error(`${name} must be a base58 public key`);
  }
}

/**
 * 64 bytes as hex, or as the base58 text `submit` and `audit` print.
 * Base58 of 64 bytes is at most 88 characters, so 128 hex digits are hex.
 */
function parseChannelSignature(text: string): Buffer {
  const cleaned = text.startsWith("0x") || text.startsWith("0X") ? text.slice(2) : text;
  if (/^[0-9a-fA-F]+$/.test(cleaned) && cleaned.length === 128) {
    return Buffer.from(cleaned, "hex");
  }
  let decoded: Uint8Array | null = null;
  try {
    decoded = base58Decode(text);
  } catch {
    decoded = null;
  }
  if (decoded === null || decoded.length !== 64) {
    throw new Error("channel-signature must be 64 bytes of hex or base58");
  }
  return Buffer.from(decoded);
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
    process.stderr.write(`${formatCliError(err)}\n`);
    process.exit(1);
  });
}
