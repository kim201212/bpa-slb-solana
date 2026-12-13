// Devnet evidence for the seven-step demo.
//
// Drives issuance, the quarters before the KPI, a missed report, an audit,
// the rate step-up, the later coupons, and redemption against the deployed
// program. One crank is sent before the report deadline and must fail.
// Every landed signature is written to docs/DEVNET_RUN.md.
//
// The RPC URL is DEVNET_RPC_URL, or the public devnet endpoint when that is
// unset. Signers are keypair files named by DEVNET_DEPLOYER_KEYPAIR and,
// when the demo should not spend the upgrade authority's SOL,
// DEVNET_DEMO_FUNDER_KEYPAIR. Neither the URL nor the keypair bytes are
// written to the log or the markdown.

import { execFileSync, spawn, type ChildProcess } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { AnchorProvider, BN, Program, Wallet, type Idl } from "@anchor-lang/core";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  MINT_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  type AccountMeta,
  ComputeBudgetProgram,
  Connection,
  Ed25519Program,
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SystemProgram,
  Transaction,
  type TransactionInstruction,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import { ChannelClient, postDisclosure } from "../services/verifier/src/channel";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "../services/verifier/src/commitment";
import { MISS_ATTAINED_SCALED, MISS_RATING, encodeKpiMessage } from "../services/verifier/src/message";

const ROOT = path.resolve(__dirname, "..");
export const PROGRAM_ID_TEXT = "DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo";
export const UPGRADE_AUTHORITY = "PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6";
export const PUBLIC_DEVNET_RPC = "https://api.devnet.solana.com";
export const EVIDENCE_START = "<!-- DEVNET_RUN_EVIDENCE:START -->";
export const EVIDENCE_END = "<!-- DEVNET_RUN_EVIDENCE:END -->";

const PROGRAM_ID = new PublicKey(PROGRAM_ID_TEXT);
const IDL_PATH = path.join(ROOT, "frontend/src/idl/slb_bond.json");
const RUN_DOC = path.join(ROOT, "docs/DEVNET_RUN.md");
const EVIDENCE_DOC = path.join(ROOT, "docs/TEST_EVIDENCE.md");
const MISS_FIXTURE = path.join(ROOT, "fixtures/bunkering/share-miss-period-11.json");

const VESSEL_IMO = 1_234_567;
const TARGET_SCALED = 5_000_000;
const BASE_RATE_BPS = 500;
const STEP_UP_BPS = 25;
const STEPPED_RATE_BPS = BASE_RATE_BPS + STEP_UP_BPS;
const MINT_AMOUNT = 1_000;
const FACE_VALUE = 1_000_000;
const ISSUER_CASH = 2_000_000_000n;
const TOTAL_PERIODS = 20;
const COUPONS_PER_YEAR = 4;
const OBSERVATION_PERIOD = 11;
const AUDIT_WINDOW_SECS = 3_600;
/**
 * Quarter 12's deadline is fixed when that quarter opens. The open transaction
 * has to confirm, and the rejected crank has to land, while the clock is still
 * at or before that deadline. 20 minutes covers a devnet confirmation that
 * burns several blockhashes. The report is sent after that rejection, and it
 * still has to land on time.
 */
export const OBSERVATION_WINDOW_SECS = 1_200;
/**
 * Fixed when settlement is created, before the quarters and the report wait.
 * It has to stay ahead of the report window plus the remaining coupons.
 */
export const MATURITY_AFTER_SECS = 3_000;
/**
 * The bond deployed on 2026-12-08 is 196 bytes. `current_admin` and
 * `pending_admin` were appended later (260 bytes) and do not move the fields
 * below. `program.account.bond.fetch` follows the longer IDL and rejects the
 * account that is on devnet now.
 */
export const DEPLOYED_BOND_LEN = 196;
export const BOND_RATE_OFFSET = 85;
export const BOND_STEPPED_OFFSET = 87;
/** `KpiReport.on_time_present`. Same offset on the deployed program. */
export const ON_TIME_PRESENT_OFFSET = 56;
const OUTCOME_MISSED_ABOVE_TARGET = 3;
const OUTCOME_NOT_OBSERVED = 4;
const AUDIT_VERDICT_MATCH = 1;
const CLOCK_UNIX_TIMESTAMP_OFFSET = 32;
const MIN_PAYER_LAMPORTS = 600_000_000;
const COMPUTE_UNIT_LIMIT = 800_000;
const COMPUTE_UNIT_PRICE = 5_000;

const DEPLOYER_ENV = "DEVNET_DEPLOYER_KEYPAIR";
const FUNDER_ENV = "DEVNET_DEMO_FUNDER_KEYPAIR";
const RPC_ENV = "DEVNET_RPC_URL";

export interface RunRow {
  step: string;
  description: string;
  signature: string;
}

export interface RunRecord {
  timestamp: string;
  programId: string;
  commit: string;
  admin: string;
  bond: string;
  bondId: number;
  rows: RunRow[];
}

interface Built {
  instruction: () => Promise<TransactionInstruction>;
  remainingAccounts: (accounts: AccountMeta[]) => Built;
}

interface MethodBuilder {
  accounts: (accounts: Record<string, PublicKey>) => Built;
}

interface BondAccount {
  currentRateBps: number;
  steppedUp: boolean;
}

interface PeriodAccount {
  outcome: number;
  reportDeadline: { toNumber: () => number };
}

interface SettlementAccount {
  couponsPaid: { toNumber: () => number };
  principalPaid: { toString: () => string };
  maturityTs: { toNumber: () => number };
}

interface DemoProgram {
  programId: PublicKey;
  methods: {
    initializeBond: (
      bondId: BN,
      vesselImo: BN,
      capacityUnit: number,
      verifier: PublicKey,
      baseRateBps: number,
      stepUpBps: number,
      periodStart: BN,
      periodEnd: BN,
      reportDeadline: BN,
      targetScaled: BN,
    ) => MethodBuilder;
    setSchedule: (bondId: BN, totalPeriods: BN, couponsPerYear: number, observationPeriod: BN) => MethodBuilder;
    setAuditPolicy: (
      bondId: BN,
      auditor: PublicKey,
      resolver: PublicKey,
      auditWindowSecs: BN,
      resolveWindowSecs: BN,
    ) => MethodBuilder;
    addKyc: (bondId: BN) => MethodBuilder;
    mintToInvestor: (bondId: BN, amount: BN) => MethodBuilder;
    initSettlement: (bondId: BN, faceValue: BN, maturityTs: BN) => MethodBuilder;
    submitKpiReport: (
      vesselImo: BN,
      periodIndex: BN,
      attainedScaled: BN,
      rating: number,
      dataCommitment: number[],
      channelSignature: number[],
    ) => MethodBuilder;
    submitAudit: (bondId: BN, periodIndex: BN, verdict: number, recomputed: BN) => MethodBuilder;
    crankPeriod: (bondId: BN, periodIndex: BN) => MethodBuilder;
    openNextPeriod: (
      bondId: BN,
      periodIndex: BN,
      periodStart: BN,
      periodEnd: BN,
      reportDeadline: BN,
      targetScaled: BN,
    ) => MethodBuilder;
    payCoupon: (bondId: BN, periodIndex: BN) => MethodBuilder;
    fundPrincipal: (bondId: BN) => MethodBuilder;
    redeemPrincipal: (bondId: BN) => MethodBuilder;
  };
  account: {
    bond: { fetch: (address: PublicKey) => Promise<BondAccount> };
    period: { fetch: (address: PublicKey) => Promise<PeriodAccount> };
    settlement: { fetch: (address: PublicKey) => Promise<SettlementAccount> };
  };
}

interface Window {
  start: number;
  end: number;
  deadline: number;
}

export function resolveRpc(env: NodeJS.ProcessEnv): { url: string; label: string } {
  const raw = env[RPC_ENV]?.trim() ?? "";
  if (raw === "") {
    return { url: PUBLIC_DEVNET_RPC, label: "public devnet endpoint" };
  }
  return { url: raw, label: RPC_ENV };
}

export function redact(text: string, hidden: readonly string[]): string {
  let out = text;
  for (const secret of hidden) {
    if (secret.length >= 8) {
      out = out.split(secret).join("[redacted]");
    }
  }
  out = out.replace(/wss?:\/\/\S+/g, "[url]");
  out = out.replace(/https?:\/\/\S+/g, (url) => (url.startsWith("https://explorer.solana.com/") ? url : "[url]"));
  out = out.replace(/\[[\s\d,]{80,}\]/g, "[redacted]");
  return out;
}

export function explorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export function pendingDevnetRun(): string {
  return [
    "# Devnet run",
    "",
    "Pending first run.",
    "",
    "`scripts/devnet-run.ts` writes this page when the seven-step demo finishes on devnet. Until then there is no transaction table.",
    "",
    "| | |",
    "| --- | --- |",
    `| Program | \`${PROGRAM_ID_TEXT}\` |`,
    "| Status | pending first run |",
    "",
  ].join("\n");
}

export function renderDevnetRun(record: RunRecord, hidden: readonly string[] = []): string {
  const lines = [
    "# Devnet run",
    "",
    "| | |",
    "| --- | --- |",
    `| Timestamp | ${record.timestamp} |`,
    `| Program | \`${record.programId}\` |`,
    `| Commit | \`${record.commit}\` |`,
    `| Admin | \`${record.admin}\` |`,
    `| Bond | \`${record.bond}\` |`,
    `| Bond id | ${record.bondId} |`,
    "",
    "The run follows the demo's seven steps on devnet: issuance and mint, coupons for quarters 1–11, a missed KPI report for quarter 12, an audit that matches that report, the step-up from 500 bp to 525 bp, coupons for quarters 12–20, and redemption. One transaction is an expected rejection: `crank_period` before the report deadline (`DeadlineNotReached`).",
    "",
    "| Step | Description | Signature | Explorer |",
    "| --- | --- | --- | --- |",
  ];
  for (const row of record.rows) {
    lines.push(`| ${row.step} | ${row.description} | \`${row.signature}\` | ${explorerTxUrl(row.signature)} |`);
  }
  lines.push("");
  return redact(lines.join("\n"), hidden);
}

export function pendingEvidenceBody(): string {
  return [
    "## Devnet demo run",
    "",
    "Pending first run. The transaction table is [DEVNET_RUN.md](DEVNET_RUN.md). `scripts/devnet-run.ts` writes it, and the `devnet-run` workflow opens a pull request with this section filled in.",
    "",
  ].join("\n");
}

export function evidenceBody(record: RunRecord): string {
  return [
    "## Devnet demo run",
    "",
    `Recorded in [DEVNET_RUN.md](DEVNET_RUN.md). Program \`${record.programId}\`, commit \`${record.commit}\`, ${record.timestamp}.`,
    "",
  ].join("\n");
}

export function upsertEvidence(markdown: string, body: string): string {
  const block = `${EVIDENCE_START}\n${body}${EVIDENCE_END}\n`;
  const start = markdown.indexOf(EVIDENCE_START);
  const end = markdown.indexOf(EVIDENCE_END);
  if (start !== -1 && end > start) {
    const after = markdown.slice(end + EVIDENCE_END.length).replace(/^\n/, "");
    return markdown.slice(0, start) + block + after;
  }
  return `${markdown.trimEnd()}\n\n${block}`;
}

export function loadKeypairFile(file: string): Keypair {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    throw new Error("keypair file is missing or unreadable");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("keypair file must be a JSON array of 64 bytes");
  }
  if (!Array.isArray(parsed) || parsed.length !== 64) {
    throw new Error("keypair file must be a JSON array of 64 bytes");
  }
  const bytes = new Uint8Array(64);
  for (let i = 0; i < parsed.length; i += 1) {
    const byte = parsed[i];
    if (typeof byte !== "number" || !Number.isInteger(byte) || byte < 0 || byte > 255) {
      throw new Error("keypair file must be a JSON array of 64 bytes");
    }
    bytes[i] = byte;
  }
  try {
    return Keypair.fromSecretKey(bytes);
  } catch {
    throw new Error("keypair file is not a solana keypair");
  }
}

function keypairPath(env: NodeJS.ProcessEnv, name: string): string | null {
  const value = env[name];
  if (value === undefined || value.trim() === "") {
    return null;
  }
  return value.trim();
}

function installRedaction(hidden: readonly string[]): void {
  const wrap = (stream: NodeJS.WriteStream): void => {
    const write = stream.write.bind(stream) as NodeJS.WriteStream["write"];
    stream.write = ((chunk: unknown, encoding?: unknown, callback?: unknown) => {
      const text =
        typeof chunk === "string" ? chunk : Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
      const clean = redact(text, hidden);
      if (typeof encoding === "function") {
        return write(clean, encoding as (err?: Error | null) => void);
      }
      return write(clean, encoding as BufferEncoding, callback as (err?: Error | null) => void);
    }) as NodeJS.WriteStream["write"];
  };
  wrap(process.stdout);
  wrap(process.stderr);
}

function log(line: string): void {
  process.stdout.write(`${line}\n`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function bondPda(admin: PublicKey, bondId: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bond"), admin.toBuffer(), new BN(bondId).toArrayLike(Buffer, "le", 8)],
    PROGRAM_ID,
  )[0];
}

function mintPda(bond: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("mint"), bond.toBuffer()], PROGRAM_ID)[0];
}

function periodPda(bond: PublicKey, index: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("period"), bond.toBuffer(), new BN(index).toArrayLike(Buffer, "le", 8)],
    PROGRAM_ID,
  )[0];
}

function verifierPda(bond: PublicKey, verifier: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("verifier"), bond.toBuffer(), verifier.toBuffer()],
    PROGRAM_ID,
  )[0];
}

function kycPda(bond: PublicKey, investor: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("kyc"), bond.toBuffer(), investor.toBuffer()], PROGRAM_ID)[0];
}

function kpiPda(bond: PublicKey, index: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("kpi"), bond.toBuffer(), new BN(index).toArrayLike(Buffer, "le", 8)],
    PROGRAM_ID,
  )[0];
}

function auditPda(bond: PublicKey, index: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("audit"), bond.toBuffer(), new BN(index).toArrayLike(Buffer, "le", 8)],
    PROGRAM_ID,
  )[0];
}

function settlementPda(bond: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("settlement"), bond.toBuffer()], PROGRAM_ID)[0];
}

function couponPda(bond: PublicKey, index: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("coupon"), bond.toBuffer(), new BN(index).toArrayLike(Buffer, "le", 8)],
    PROGRAM_ID,
  )[0];
}

function cashAccount(mint: PublicKey, owner: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, true, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
}

function tokenAccount(mint: PublicKey, owner: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, false, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
}

function pastWindow(clock: number): Window {
  return { start: clock - 300, end: clock - 200, deadline: clock - 100 };
}

function liveWindow(clock: number): Window {
  return {
    start: clock - 60,
    end: clock + OBSERVATION_WINDOW_SECS,
    deadline: clock + OBSERVATION_WINDOW_SECS,
  };
}

async function clockUnixTime(connection: Connection): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  if (info === null) {
    throw new Error("clock sysvar missing");
  }
  return Number(info.data.readBigInt64LE(CLOCK_UNIX_TIMESTAMP_OFFSET));
}

async function waitUntil(connection: Connection, target: number, inclusive: boolean): Promise<number> {
  const started = Date.now();
  for (;;) {
    const clock = await clockUnixTime(connection);
    if (inclusive ? clock >= target : clock > target) {
      return clock;
    }
    // One wait. The report window and maturity do not stack into this cap.
    if (Date.now() - started > 65 * 60 * 1000) {
      throw new Error(`clock stayed at ${clock}; waiting for ${target}`);
    }
    log(`clock ${clock}; waiting for ${target}`);
    await sleep(5_000);
  }
}

/** `current_rate_bps` and `stepped_up` from either bond layout. */
export function readBondRate(data: Uint8Array): { currentRateBps: number; steppedUp: boolean } {
  if (data.length < DEPLOYED_BOND_LEN) {
    throw new Error(`bond account is ${data.length} bytes; the deployed layout is ${DEPLOYED_BOND_LEN}`);
  }
  const view = Buffer.isBuffer(data) ? data : Buffer.from(data);
  return {
    currentRateBps: view.readUInt16LE(BOND_RATE_OFFSET),
    steppedUp: view[BOND_STEPPED_OFFSET] === 1,
  };
}

async function fetchBondRate(
  connection: Connection,
  bond: PublicKey,
): Promise<{ currentRateBps: number; steppedUp: boolean }> {
  const info = await connection.getAccountInfo(bond, "confirmed");
  if (info === null || info.owner.toBase58() !== PROGRAM_ID_TEXT) {
    throw new Error("bond account is missing");
  }
  return readBondRate(info.data);
}

async function pollTx(
  connection: Connection,
  signature: string,
  timeoutMs: number,
): Promise<VersionedTransactionResponse | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const info = await connection.getTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (info !== null) {
      return info;
    }
    if (Date.now() >= deadline) {
      return null;
    }
    await sleep(1_000);
  }
}

function failureLine(info: VersionedTransactionResponse): string {
  const logs = info.meta?.logMessages ?? [];
  const code = logs.map((line) => /Error Code: (\w+)/.exec(line)?.[1]).find((item) => item !== undefined);
  return code !== undefined ? `transaction failed on chain (${code})` : "transaction failed on chain";
}

/** Anchor logs the name. The deployed program's custom code is 6022. */
export function deadlineRejection(info: VersionedTransactionResponse | null): boolean {
  const logs = info?.meta?.logMessages ?? [];
  if (logs.some((line) => line.includes("DeadlineNotReached"))) {
    return true;
  }
  const err = info?.meta?.err;
  if (err === null || err === undefined || typeof err !== "object") {
    return false;
  }
  const instruction = (err as { InstructionError?: unknown }).InstructionError;
  if (!Array.isArray(instruction) || instruction.length < 2) {
    return false;
  }
  const detail = instruction[1];
  return (
    typeof detail === "object" &&
    detail !== null &&
    (detail as { Custom?: unknown }).Custom === 6022
  );
}

function outcomeError(info: VersionedTransactionResponse, mode: "ok" | "fail"): string | null {
  const failed = info.meta?.err != null;
  if ((mode === "ok" && !failed) || (mode === "fail" && failed)) {
    return null;
  }
  return mode === "ok" ? failureLine(info) : "expected the transaction to fail on chain";
}

function isChainOutcome(message: string): boolean {
  return message.startsWith("transaction failed on chain") || message === "expected the transaction to fail on chain";
}

async function land(
  connection: Connection,
  payer: Keypair,
  instructions: TransactionInstruction[],
  extra: Keypair[],
  hidden: readonly string[],
  mode: "ok" | "fail",
): Promise<string> {
  const prior: string[] = [];
  let last = "transaction was not confirmed";

  // A retry must not replace a signature that already landed. Devnet often
  // confirms after getTransaction has already given up.
  const take = async (signature: string, timeoutMs: number): Promise<string | null> => {
    const info = await pollTx(connection, signature, timeoutMs);
    if (info === null) {
      return null;
    }
    const problem = outcomeError(info, mode);
    if (problem === null) {
      return signature;
    }
    for (const earlier of prior) {
      if (earlier === signature) {
        continue;
      }
      const previous = await pollTx(connection, earlier, 30_000);
      if (previous !== null && outcomeError(previous, mode) === null) {
        return earlier;
      }
    }
    throw new Error(problem);
  };

  const finish = async (signature: string, timeoutMs: number): Promise<string | null> => {
    try {
      return await take(signature, timeoutMs);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isChainOutcome(message)) {
        throw new Error(redact(message, hidden));
      }
      last = redact(message, hidden);
      return null;
    }
  };

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    for (const signature of prior) {
      const found = await finish(signature, 5_000);
      if (found !== null) {
        return found;
      }
    }
    try {
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
      const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: blockhash }).add(
        ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNIT_LIMIT }),
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: COMPUTE_UNIT_PRICE }),
        ...instructions,
      );
      tx.sign(payer, ...extra);
      const signature = await connection.sendRawTransaction(tx.serialize(), {
        skipPreflight: mode === "fail",
        maxRetries: 3,
      });
      prior.push(signature);
      try {
        await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
      } catch (err) {
        last = redact(err instanceof Error ? err.message : String(err), hidden);
      }
      const found = await finish(signature, 60_000);
      if (found !== null) {
        return found;
      }
      await sleep(1_000 * attempt);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isChainOutcome(message)) {
        throw new Error(redact(message, hidden));
      }
      last = redact(message, hidden);
      await sleep(1_000 * attempt);
    }
  }
  for (const signature of prior) {
    const found = await finish(signature, 15_000);
    if (found !== null) {
      return found;
    }
  }
  throw new Error(last);
}

function loadProgram(connection: Connection, admin: Keypair): DemoProgram {
  const idl = JSON.parse(fs.readFileSync(IDL_PATH, "utf8")) as Idl & { address?: string };
  if (idl.address !== PROGRAM_ID_TEXT) {
    throw new Error("checked-in IDL address is not the devnet program id");
  }
  const provider = new AnchorProvider(connection, new Wallet(admin), {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return new Program(idl, provider) as unknown as DemoProgram;
}

async function ix(builder: MethodBuilder, accounts: Record<string, PublicKey>, remaining?: AccountMeta[]): Promise<TransactionInstruction> {
  let built = builder.accounts(accounts);
  if (remaining !== undefined) {
    built = built.remainingAccounts(remaining);
  }
  return built.instruction();
}

let channelStub: ChildProcess | null = null;

function stopChannel(): void {
  if (channelStub !== null) {
    channelStub.kill("SIGTERM");
    channelStub = null;
  }
}

async function startChannel(): Promise<{ url: string; token: string }> {
  const token = Keypair.generate().publicKey.toBase58();
  const child = spawn(
    path.join(ROOT, "node_modules", ".bin", "ts-node"),
    ["-P", "tsconfig.json", "--transpile-only", "services/channel-stub/src/cli.ts"],
    {
      cwd: ROOT,
      env: { ...process.env, CHANNEL_STUB_OPERATOR_TOKEN: token },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  channelStub = child;
  child.stderr?.on("data", () => undefined);
  const url = await new Promise<string>((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("channel stub did not start"));
    }, 30_000);
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
      const match = /channel-stub listening (\S+)/.exec(out);
      if (match !== null) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.once("error", () => {
      clearTimeout(timer);
      reject(new Error("channel stub did not start"));
    });
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error("channel stub did not start"));
    });
  });
  log("private channel stub is up");
  return { url, token };
}

async function firstFreeBondId(connection: Connection, admin: PublicKey): Promise<number> {
  for (let id = 0; id < 64; id += 1) {
    const info = await connection.getAccountInfo(bondPda(admin, id), "confirmed");
    if (info === null) {
      return id;
    }
  }
  throw new Error("no free bond id for this admin");
}

async function runScenario(
  connection: Connection,
  admin: Keypair,
  hidden: readonly string[],
): Promise<{ rows: RunRow[]; bond: PublicKey; bondId: number }> {
  const program = loadProgram(connection, admin);
  const programInfo = await connection.getAccountInfo(PROGRAM_ID, "confirmed");
  if (programInfo === null || !programInfo.executable) {
    throw new Error(`program ${PROGRAM_ID_TEXT} is not executable on this cluster`);
  }
  const balance = await connection.getBalance(admin.publicKey, "confirmed");
  log(`payer ${admin.publicKey.toBase58()} lamports=${balance}`);
  if (balance < MIN_PAYER_LAMPORTS) {
    throw new Error(`payer has ${balance} lamports; this run needs ${MIN_PAYER_LAMPORTS}`);
  }

  const verifier = Keypair.generate();
  const investor = Keypair.generate();
  const auditor = Keypair.generate();
  const resolver = Keypair.generate();
  const bondId = await firstFreeBondId(connection, admin.publicKey);
  const bond = bondPda(admin.publicKey, bondId);
  const mint = mintPda(bond);
  const rows: RunRow[] = [];

  const record = async (step: string, description: string, signature: string): Promise<void> => {
    rows.push({ step, description, signature });
    log(`${step}: ${description}`);
    log(signature);
    log(explorerTxUrl(signature));
  };

  const send = async (
    step: string,
    description: string,
    instructions: TransactionInstruction[],
    extra: Keypair[] = [],
    mode: "ok" | "fail" = "ok",
  ): Promise<string> => {
    const signature = await land(connection, admin, instructions, extra, hidden, mode);
    await record(step, description, signature);
    return signature;
  };

  const channel = await startChannel();
  const channelClient = new ChannelClient(channel.url, channel.token);
  const clock = await clockUnixTime(connection);
  const first = pastWindow(clock);

  await send("Issuance", "initialize_bond", [
    await ix(
      program.methods.initializeBond(
        new BN(bondId),
        new BN(VESSEL_IMO),
        0,
        verifier.publicKey,
        BASE_RATE_BPS,
        STEP_UP_BPS,
        new BN(first.start),
        new BN(first.end),
        new BN(first.deadline),
        new BN(TARGET_SCALED),
      ),
      {
        admin: admin.publicKey,
        bond,
        mint,
        period: periodPda(bond, 0),
        verifierRecord: verifierPda(bond, verifier.publicKey),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      },
    ),
  ]);

  await send("Issuance", "set_schedule (20 quarters, observation quarter 12)", [
    await ix(program.methods.setSchedule(new BN(bondId), new BN(TOTAL_PERIODS), COUPONS_PER_YEAR, new BN(OBSERVATION_PERIOD)), {
      admin: admin.publicKey,
      bond,
      firstPeriod: periodPda(bond, 0),
    }),
  ]);

  await send("Issuance", "set_audit_policy", [
    await ix(
      program.methods.setAuditPolicy(
        new BN(bondId),
        auditor.publicKey,
        resolver.publicKey,
        new BN(AUDIT_WINDOW_SECS),
        new BN(AUDIT_WINDOW_SECS),
      ),
      {
        admin: admin.publicKey,
        bond,
        firstPeriod: periodPda(bond, 0),
      },
    ),
  ]);

  await send("Issuance", "add_kyc", [
    await ix(program.methods.addKyc(new BN(bondId)), {
      admin: admin.publicKey,
      bond,
      investor: investor.publicKey,
      kyc: kycPda(bond, investor.publicKey),
      systemProgram: SystemProgram.programId,
    }),
  ]);

  await send("Issuance", "mint_to_investor (1000 units)", [
    await ix(program.methods.mintToInvestor(new BN(bondId), new BN(MINT_AMOUNT)), {
      admin: admin.publicKey,
      bond,
      mint,
      investor: investor.publicKey,
      kyc: kycPda(bond, investor.publicKey),
      investorToken: tokenAccount(mint, investor.publicKey),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    }),
  ]);

  const paymentMint = Keypair.generate();
  const issuerCash = cashAccount(paymentMint.publicKey, admin.publicKey);
  const rent = await connection.getMinimumBalanceForRentExemption(MINT_SIZE);
  await send(
    "Issuance",
    "create payment mint",
    [
      SystemProgram.createAccount({
        fromPubkey: admin.publicKey,
        newAccountPubkey: paymentMint.publicKey,
        lamports: rent,
        space: MINT_SIZE,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeMint2Instruction(paymentMint.publicKey, 0, admin.publicKey, null, TOKEN_PROGRAM_ID),
      createAssociatedTokenAccountIdempotentInstruction(
        admin.publicKey,
        issuerCash,
        admin.publicKey,
        paymentMint.publicKey,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
      createMintToInstruction(paymentMint.publicKey, issuerCash, admin.publicKey, ISSUER_CASH, [], TOKEN_PROGRAM_ID),
    ],
    [paymentMint],
  );

  const maturityClock = await clockUnixTime(connection);
  const maturityTs = maturityClock + MATURITY_AFTER_SECS;
  await send("Issuance", "init_settlement", [
    await ix(program.methods.initSettlement(new BN(bondId), new BN(FACE_VALUE), new BN(maturityTs)), {
      admin: admin.publicKey,
      bond,
      settlement: settlementPda(bond),
      paymentMint: paymentMint.publicKey,
      vault: cashAccount(paymentMint.publicKey, bond),
      paymentTokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    }),
  ]);

  const investorCash = cashAccount(paymentMint.publicKey, investor.publicKey);
  const investorBond = tokenAccount(mint, investor.publicKey);

  const payInstructions = async (index: number): Promise<TransactionInstruction[]> => {
    const payment = await ix(
      program.methods.payCoupon(new BN(bondId), new BN(index)),
      {
        admin: admin.publicKey,
        bond,
        settlement: settlementPda(bond),
        period: periodPda(bond, index),
        coupon: couponPda(bond, index),
        bondMint: mint,
        paymentMint: paymentMint.publicKey,
        adminPayment: issuerCash,
        paymentTokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      },
      [
        { pubkey: investorBond, isSigner: false, isWritable: false },
        { pubkey: investorCash, isSigner: false, isWritable: true },
      ],
    );
    return [
      createAssociatedTokenAccountIdempotentInstruction(
        admin.publicKey,
        investorCash,
        investor.publicKey,
        paymentMint.publicKey,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
      payment,
    ];
  };

  const crankIx = (index: number) =>
    ix(program.methods.crankPeriod(new BN(bondId), new BN(index)), {
      payer: admin.publicKey,
      bond,
      period: periodPda(bond, index),
      kpiReport: kpiPda(bond, index),
      mint,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      audit: auditPda(bond, index),
    });

  const openIx = (index: number, window: Window) =>
    ix(
      program.methods.openNextPeriod(
        new BN(bondId),
        new BN(index),
        new BN(window.start),
        new BN(window.end),
        new BN(window.deadline),
        new BN(TARGET_SCALED),
      ),
      {
        admin: admin.publicKey,
        bond,
        previousPeriod: periodPda(bond, index - 1),
        period: periodPda(bond, index),
        systemProgram: SystemProgram.programId,
      },
    );

  for (let index = 0; index < OBSERVATION_PERIOD; index += 1) {
    const next = index + 1;
    const window = next === OBSERVATION_PERIOD ? liveWindow(await clockUnixTime(connection)) : pastWindow(await clockUnixTime(connection));
    const quarter = index + 1;
    await send(`Early coupons`, `quarter ${quarter}: crank_period, pay_coupon, open quarter ${quarter + 1}`, [
      await crankIx(index),
      ...(await payInstructions(index)),
      await openIx(next, window),
    ]);
  }

  const afterEarly = await fetchBondRate(connection, bond);
  const closed = await program.account.period.fetch(periodPda(bond, 0));
  if (closed.outcome !== OUTCOME_NOT_OBSERVED || afterEarly.currentRateBps !== BASE_RATE_BPS || afterEarly.steppedUp) {
    throw new Error("early quarters changed the coupon; the schedule did not hold the rate at 500 bp");
  }

  // DeadlineNotReached is the first check in crank_period, before it reads a
  // report. Send it now, while the open transaction's confirmation is the only
  // time that has passed since the deadline was stored.
  const opened = await program.account.period.fetch(periodPda(bond, OBSERVATION_PERIOD));
  const openedDeadline = opened.reportDeadline.toNumber();
  const beforeReject = await clockUnixTime(connection);
  if (beforeReject > openedDeadline) {
    throw new Error(
      `clock ${beforeReject} is already past the quarter 12 deadline ${openedDeadline}; the rejected crank would not be DeadlineNotReached`,
    );
  }
  const rejected = await land(connection, admin, [await crankIx(OBSERVATION_PERIOD)], [], hidden, "fail");
  const rejectedInfo = await pollTx(connection, rejected, 45_000);
  if (!deadlineRejection(rejectedInfo)) {
    throw new Error("early crank did not fail with DeadlineNotReached");
  }
  await record("Rejection", "crank_period before the report deadline (DeadlineNotReached)", rejected);

  const document = JSON.parse(fs.readFileSync(MISS_FIXTURE, "utf8")) as unknown;
  const commitment = commitDocument(document, parseSalt(DEMO_SALT_HEX)).commitment;
  const posted = await postDisclosure({
    client: channelClient,
    verifier,
    disclosure: {
      bond: bond.toBase58(),
      periodIndex: OBSERVATION_PERIOD,
      document,
      salt: parseSalt(DEMO_SALT_HEX),
    },
  });
  const message = encodeKpiMessage({
    bond,
    vesselImo: VESSEL_IMO,
    periodIndex: OBSERVATION_PERIOD,
    attainedScaled: MISS_ATTAINED_SCALED,
    rating: MISS_RATING,
    dataCommitment: commitment,
    channelSignature: posted.signature,
  });
  const ed25519 = Ed25519Program.createInstructionWithPrivateKey({
    privateKey: verifier.secretKey,
    message,
  });
  const reportIx = await ix(
    program.methods.submitKpiReport(
      new BN(VESSEL_IMO),
      new BN(OBSERVATION_PERIOD),
      new BN(MISS_ATTAINED_SCALED),
      MISS_RATING,
      Array.from(commitment),
      Array.from(posted.signature),
    ),
    {
      payer: admin.publicKey,
      bond,
      period: periodPda(bond, OBSERVATION_PERIOD),
      verifierRecord: verifierPda(bond, verifier.publicKey),
      kpiReport: kpiPda(bond, OBSERVATION_PERIOD),
      ixSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
      systemProgram: SystemProgram.programId,
    },
  );
  await send("KPI report", "submit_kpi_report quarter 12 miss (6.228%)", [ed25519, reportIx]);
  const reportAccount = await connection.getAccountInfo(kpiPda(bond, OBSERVATION_PERIOD), "confirmed");
  const onTime =
    reportAccount !== null &&
    reportAccount.data.length > ON_TIME_PRESENT_OFFSET &&
    reportAccount.data[ON_TIME_PRESENT_OFFSET] === 1;
  if (!onTime) {
    throw new Error("quarter 12 report is not in the on-time slot; the deadline passed before it landed");
  }

  await send(
    "Audit",
    "submit_audit match on the quarter 12 miss",
    [
      await ix(
        program.methods.submitAudit(
          new BN(bondId),
          new BN(OBSERVATION_PERIOD),
          AUDIT_VERDICT_MATCH,
          new BN(MISS_ATTAINED_SCALED),
        ),
        {
          payer: admin.publicKey,
          auditor: auditor.publicKey,
          bond,
          period: periodPda(bond, OBSERVATION_PERIOD),
          kpiReport: kpiPda(bond, OBSERVATION_PERIOD),
          audit: auditPda(bond, OBSERVATION_PERIOD),
          systemProgram: SystemProgram.programId,
        },
      ),
    ],
    [auditor],
  );

  const observation = await program.account.period.fetch(periodPda(bond, OBSERVATION_PERIOD));
  await waitUntil(connection, observation.reportDeadline.toNumber(), false);

  await send("Rate step-up", "crank_period quarter 12 steps the coupon from 500 bp to 525 bp", [
    await crankIx(OBSERVATION_PERIOD),
  ]);
  const stepped = await fetchBondRate(connection, bond);
  const observed = await program.account.period.fetch(periodPda(bond, OBSERVATION_PERIOD));
  if (
    !stepped.steppedUp ||
    stepped.currentRateBps !== STEPPED_RATE_BPS ||
    observed.outcome !== OUTCOME_MISSED_ABOVE_TARGET
  ) {
    throw new Error("quarter 12 did not step the coupon to 525 bp");
  }

  await send("Coupon", "quarter 12 pay_coupon at 500 bp, then open quarter 13", [
    ...(await payInstructions(OBSERVATION_PERIOD)),
    await openIx(OBSERVATION_PERIOD + 1, pastWindow(await clockUnixTime(connection))),
  ]);

  for (let index = OBSERVATION_PERIOD + 1; index < TOTAL_PERIODS; index += 1) {
    const quarter = index + 1;
    const instructions = [await crankIx(index), ...(await payInstructions(index))];
    const opensNext = index + 1 < TOTAL_PERIODS;
    if (opensNext) {
      instructions.push(await openIx(index + 1, pastWindow(await clockUnixTime(connection))));
    }
    const description = opensNext
      ? `quarter ${quarter}: crank_period, pay_coupon at 525 bp, open quarter ${quarter + 1}`
      : `quarter ${quarter}: crank_period and pay_coupon at 525 bp`;
    await send("Coupon", description, instructions);
  }

  log(`waiting until maturity ${maturityTs}`);
  await waitUntil(connection, maturityTs, true);
  const settlement = await program.account.settlement.fetch(settlementPda(bond));
  await send(
    "Redeem",
    "fund_principal and redeem_principal",
    [
      await ix(program.methods.fundPrincipal(new BN(bondId)), {
        admin: admin.publicKey,
        bond,
        settlement: settlementPda(bond),
        bondMint: mint,
        paymentMint: paymentMint.publicKey,
        adminPayment: issuerCash,
        vault: cashAccount(paymentMint.publicKey, bond),
        paymentTokenProgram: TOKEN_PROGRAM_ID,
      }),
      await ix(program.methods.redeemPrincipal(new BN(bondId)), {
        investor: investor.publicKey,
        bond,
        settlement: settlementPda(bond),
        nextCouponPeriod: periodPda(bond, settlement.couponsPaid.toNumber()),
        bondMint: mint,
        investorBondToken: investorBond,
        paymentMint: paymentMint.publicKey,
        investorPayment: investorCash,
        vault: cashAccount(paymentMint.publicKey, bond),
        bondTokenProgram: TOKEN_2022_PROGRAM_ID,
        paymentTokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      }),
    ],
    [investor],
  );

  const paid = await program.account.settlement.fetch(settlementPda(bond));
  if (paid.principalPaid.toString() === "0") {
    throw new Error("redeem did not pay principal");
  }
  return { rows, bond, bondId };
}

function headCommit(): string {
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error("git rev-parse HEAD did not return a commit");
  }
  return sha;
}

async function main(): Promise<void> {
  const rpc = resolveRpc(process.env);
  const hidden = [rpc.url, PUBLIC_DEVNET_RPC];
  installRedaction(hidden);
  log(`RPC: ${rpc.label}`);
  const deployerPath = keypairPath(process.env, DEPLOYER_ENV);
  if (deployerPath === null) {
    throw new Error(`${DEPLOYER_ENV} is not set (path to a keypair file)`);
  }
  const deployer = loadKeypairFile(deployerPath);
  if (deployer.publicKey.toBase58() !== UPGRADE_AUTHORITY) {
    throw new Error(
      `${DEPLOYER_ENV} pubkey is ${deployer.publicKey.toBase58()}, expected ${UPGRADE_AUTHORITY}`,
    );
  }
  const funderPath = keypairPath(process.env, FUNDER_ENV);
  const funder = funderPath === null ? null : loadKeypairFile(funderPath);
  const admin = funder ?? deployer;
  log(funder === null ? "payer is the upgrade authority" : "payer is the demo funder");
  const connection = new Connection(rpc.url, "confirmed");
  try {
    const result = await runScenario(connection, admin, hidden);
    const record: RunRecord = {
      timestamp: new Date().toISOString(),
      programId: PROGRAM_ID_TEXT,
      commit: headCommit(),
      admin: admin.publicKey.toBase58(),
      bond: result.bond.toBase58(),
      bondId: result.bondId,
      rows: result.rows,
    };
    fs.writeFileSync(RUN_DOC, renderDevnetRun(record, hidden));
    const evidence = fs.readFileSync(EVIDENCE_DOC, "utf8");
    fs.writeFileSync(EVIDENCE_DOC, upsertEvidence(evidence, evidenceBody(record)));
    log("wrote docs/DEVNET_RUN.md");
  } finally {
    stopChannel();
  }
}

if (require.main === module) {
  process.once("SIGINT", () => {
    stopChannel();
    process.exit(1);
  });
  process.once("SIGTERM", () => {
    stopChannel();
    process.exit(1);
  });
  main().then(
    () => process.exit(0),
    (err: unknown) => {
      const rpc = resolveRpc(process.env);
      const message = redact(err instanceof Error ? err.message : String(err), [rpc.url, PUBLIC_DEVNET_RPC]);
      process.stderr.write(`devnet-run: ${message}\n`);
      stopChannel();
      process.exit(1);
    },
  );
}
