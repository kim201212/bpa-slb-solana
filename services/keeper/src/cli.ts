import { PublicKey } from "@solana/web3.js";
import { formatCliError } from "../../verifier/src/cli-error";
import { DEFAULT_IDL, crankPeriod, defaultPayerPath, defaultRpcUrl } from "./crank";

const USAGE = `usage:
  keeper crank --bond <pubkey> --period <index> [--bond-id <u64>] [--url <rpc>] [--payer <file>] [--idl <file>]
`;

export async function main(argv: string[]): Promise<void> {
  const { command, flags } = parseArgs(argv);
  if (command !== "crank") {
    throw new Error(USAGE.trim());
  }
  const bond = new PublicKey(required(flags, "bond"));
  const periodIndex = parseU64(required(flags, "period"), "period");
  const bondId = flags["bond-id"] === undefined ? 0 : parseU64(flags["bond-id"], "bond-id");
  const sent = await crankPeriod({
    bond,
    periodIndex,
    bondId,
    url: flags.url ?? defaultRpcUrl(),
    payerPath: flags.payer ?? defaultPayerPath(),
    idlPath: flags.idl ?? DEFAULT_IDL,
  });
  process.stdout.write(
    [
      `transaction: ${sent.transaction}`,
      `outcome: ${sent.outcome}`,
      `current_rate_bps: ${sent.currentRateBps}`,
      "",
    ].join("\n"),
  );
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

if (require.main === module) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    process.stderr.write(`${formatCliError(err)}\n`);
    process.exit(1);
  });
}
