import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { AnchorProvider, BN, Idl, Program, Wallet } from "@anchor-lang/core";
import { Connection, PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { loadKeypair } from "../../verifier/src/keypair";

export const DEFAULT_IDL = "target/idl/slb_bond.json";

/** Token-2022. Crank rejects every other token program. */
export const TOKEN_2022_PROGRAM_ID = new PublicKey(
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
);

const CLOCK_UNIX_TIMESTAMP_OFFSET = 32;

export class CrankTooEarlyError extends Error {
  readonly clock: number;
  readonly reportDeadline: number;

  constructor(clock: number, reportDeadline: number) {
    super(
      `crank refused: clock ${clock} has not passed report_deadline ${reportDeadline} (DeadlineNotReached 6022)`,
    );
    this.name = "CrankTooEarlyError";
    this.clock = clock;
    this.reportDeadline = reportDeadline;
  }
}

export interface CrankResult {
  transaction: string;
  outcome: number;
  currentRateBps: number;
}

interface PeriodView {
  reportDeadline: { toNumber(): number };
  outcome: number;
}

interface BondView {
  mint: PublicKey;
  currentRateBps: number;
}

interface CrankClient {
  programId: PublicKey;
  methods: {
    crankPeriod: (
      bondId: BN,
      periodIndex: BN,
    ) => {
      accounts: (accounts: Record<string, PublicKey>) => {
        rpc: () => Promise<string>;
      };
    };
  };
  account: {
    period: { fetch: (address: PublicKey) => Promise<PeriodView> };
    bond: { fetch: (address: PublicKey) => Promise<BondView> };
  };
}

/**
 * One-shot `crank_period`. Reads the period deadline and the Clock sysvar
 * first, and refuses to send while the clock is still at or before it.
 */
export async function crankPeriod(options: {
  bond: PublicKey;
  periodIndex: number;
  bondId?: number;
  url: string;
  payerPath: string;
  idlPath: string;
}): Promise<CrankResult> {
  const idl = JSON.parse(fs.readFileSync(options.idlPath, "utf8")) as Idl;
  const payer = loadKeypair(options.payerPath);
  const provider = new AnchorProvider(
    new Connection(options.url, "confirmed"),
    new Wallet(payer),
    { commitment: "confirmed", preflightCommitment: "confirmed" },
  );
  const program = new Program(idl, provider) as unknown as CrankClient;
  const periodIndex = options.periodIndex;
  const bondId = options.bondId ?? 0;
  const period = derive(program.programId, [
    Buffer.from("period"),
    options.bond.toBuffer(),
    new BN(periodIndex).toArrayLike(Buffer, "le", 8),
  ]);
  const kpiReport = derive(program.programId, [
    Buffer.from("kpi"),
    options.bond.toBuffer(),
    new BN(periodIndex).toArrayLike(Buffer, "le", 8),
  ]);

  const periodAccount = await program.account.period.fetch(period);
  const deadline = periodAccount.reportDeadline.toNumber();
  const clock = await clockUnixTime(provider.connection);
  if (clock <= deadline) {
    throw new CrankTooEarlyError(clock, deadline);
  }

  const bondAccount = await program.account.bond.fetch(options.bond);
  const transaction = await program.methods
    .crankPeriod(new BN(bondId), new BN(periodIndex))
    .accounts({
      payer: payer.publicKey,
      bond: options.bond,
      period,
      kpiReport,
      mint: bondAccount.mint,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
    })
    .rpc();

  const after = await program.account.period.fetch(period);
  const bondAfter = await program.account.bond.fetch(options.bond);
  return {
    transaction,
    outcome: after.outcome,
    currentRateBps: bondAfter.currentRateBps,
  };
}

export function defaultPayerPath(): string {
  const fromEnv = process.env.ANCHOR_WALLET;
  if (fromEnv !== undefined && fromEnv !== "") {
    return expandHome(fromEnv);
  }
  return path.join(os.homedir(), ".config", "solana", "id.json");
}

export function defaultRpcUrl(): string {
  return process.env.ANCHOR_PROVIDER_URL ?? "http://127.0.0.1:8899";
}

async function clockUnixTime(connection: Connection): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY);
  if (info === null) {
    throw new Error("clock sysvar missing");
  }
  return Number(info.data.readBigInt64LE(CLOCK_UNIX_TIMESTAMP_OFFSET));
}

function derive(programId: PublicKey, seeds: Buffer[]): PublicKey {
  return PublicKey.findProgramAddressSync(seeds, programId)[0];
}

function expandHome(file: string): string {
  if (file === "~") {
    return os.homedir();
  }
  if (file.startsWith("~/")) {
    return path.join(os.homedir(), file.slice(2));
  }
  return file;
}
