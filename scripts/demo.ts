// One-command localnet run of the PLAN.md demo script.
//
// Starts a clean Solana CLI 4.1.2 solana-test-validator, deploys the built
// program, and drives initialize / allowlist / mint with the Anchor client.
// The met and miss reports go through the verifier CLI as
// busan-port-bunkering-supply/v1. The fixtures state clean_fuels as the
// default set (ammonia, biofuel, hydrogen, methanol; LNG excluded).
// Both cranks go through the keeper CLI.
//
// The cash leg uses a payment mint this runner creates (a stand-in for a
// KRW stablecoin). After each crank the admin funds that period's coupon and
// the runner distributes it. At maturity the admin funds the principal and
// the investor redeems.

import { spawn, spawnSync, type ChildProcess } from "child_process";
import { randomBytes } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { AnchorProvider, BN, Idl, Program, Wallet } from "@anchor-lang/core";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccount,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  getInterestBearingMintConfigState,
  getMint,
  mintTo,
  unpackMint,
} from "@solana/spl-token";
import {
  AccountMeta,
  Connection,
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { commitDocument, DEMO_SALT_HEX, parseSalt } from "../services/verifier/src/commitment";
import { loadKeypair } from "../services/verifier/src/keypair";
import { MET_ATTAINED_SCALED, MISS_ATTAINED_SCALED } from "../services/verifier/src/message";
import { BUNKERING_SCHEMA } from "../services/verifier/src/voyage";

const ROOT = path.resolve(__dirname, "..");
const PROGRAM_ID = new PublicKey("DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo");
const BPF_LOADER_ID = new PublicKey("BPFLoader2111111111111111111111111111111111");
const BPF_UPGRADEABLE_LOADER_ID = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const EXPECTED_SOLANA = "4.1.2";
const BOND_ID = 0;
const VESSEL_IMO = 1_234_567;
const CAPACITY_UNIT_DWT = 0;
const TARGET_SCALED = 5_000_000;
const BASE_RATE_BPS = 500;
const STEP_UP_BPS = 25;
const STEPPED_RATE_BPS = BASE_RATE_BPS + STEP_UP_BPS;
const MINT_AMOUNT = 1_000;
/** Payment-token base units repaid per bond unit. The payment mint has 0 decimals. */
const FACE_VALUE = 1_000_000;
const BPS_DENOMINATOR = 10_000;
/** Cash the issuer starts with: twenty coupons and the principal, with room to spare. */
const ISSUER_CASH = 2_000_000_000n;
/** Maturity sits this many seconds after the observation quarter's window, so its report comes first. */
const MATURITY_MARGIN_SECS = 20;
const OUTCOME_MET = 1;
const OUTCOME_MISSED_ABSENT = 2;
const OUTCOME_MISSED_ABOVE_TARGET = 3;
const OUTCOME_NOT_OBSERVED = 4;
/** `Audit.verdict`: the disclosed document matches the report. */
const AUDIT_VERDICT_MATCH = 1;
/** Both audit windows. Long: the audit moves the run, not a clock. */
const AUDIT_WINDOW_SECS = 3_600;
const DEFAULT_PERIOD_SECS = 150;
const DEFAULT_REPORT_WINDOW_SECS = 60;
const DEFAULT_RPC_PORT = 8899;
const CLOCK_UNIX_TIMESTAMP_OFFSET = 32;
const VERIFIER_KEYPAIR = "fixtures/keys/verifier.json";
const MET_FIXTURE = "fixtures/bunkering/share-met.json";
// The miss document for the observation quarter, `period_index` 11.
const MISS_FIXTURE = "fixtures/bunkering/share-miss-period-11.json";
/** Five years of quarterly coupons, tested once at the end of year three. */
const TOTAL_PERIODS = 20;
const COUPONS_PER_YEAR = 4;
const OBSERVATION_PERIOD = 11;
const PROGRAM_SO = "target/deploy/slb_bond.so";
const IDL_PATH = "target/idl/slb_bond.json";

const USAGE = `usage:
  npm run demo -- [--period-secs <seconds>] [--report-window-secs <seconds>] [--rpc-port <port>] [--channel-url <gateway>]

Defaults: --period-secs ${DEFAULT_PERIOD_SECS} --report-window-secs ${DEFAULT_REPORT_WINDOW_SECS} --rpc-port ${DEFAULT_RPC_PORT}.
period-secs is period_end - period_start (minimum 1).
report-window-secs is report_deadline - period_end (minimum 0).
channel-url is a Solana Private Channels gateway. Its token is read from SLB_CHANNEL_TOKEN.
Without it the runner starts services/channel-stub, an in-memory fake.
`;

interface Args {
  periodSecs: number;
  reportWindowSecs: number;
  rpcPort: number;
  /** A real gateway. Omitted: the runner starts the in-memory stub. */
  channelUrl?: string;
}

interface Session {
  url: string;
  payer: Keypair;
  payerPath: string;
  connection: Connection;
  provider: AnchorProvider;
  /** Private-channel gateway the verifier writes disclosures to. */
  channelUrl: string;
  /** Operator token for `getTransaction`. Passed by environment, never logged. */
  channelToken: string;
}

interface MethodBuilder {
  accounts: (accounts: Record<string, PublicKey>) => {
    rpc: () => Promise<string>;
    signers: (signers: Keypair[]) => { rpc: () => Promise<string> };
    remainingAccounts: (accounts: AccountMeta[]) => { rpc: () => Promise<string> };
  };
}

interface BondAccount {
  originalAdmin: PublicKey;
  currentAdmin: PublicKey;
  pendingAdmin: PublicKey;
  currentRateBps: number;
  baseRateBps: number;
  stepUpBps: number;
  steppedUp: boolean;
  mint: PublicKey;
}

interface PeriodAccount {
  outcome: number;
  rateAfterBps: number;
  targetScaled: { toString(): string };
  reportDeadline: { toNumber(): number };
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
    addKyc: (bondId: BN) => MethodBuilder;
    setSchedule: (bondId: BN, totalPeriods: BN, couponsPerYear: number, observationPeriod: BN) => MethodBuilder;
    setAuditPolicy: (
      bondId: BN,
      auditor: PublicKey,
      resolver: PublicKey,
      auditWindowSecs: BN,
      resolveWindowSecs: BN,
    ) => MethodBuilder;
    submitAudit: (bondId: BN, periodIndex: BN, verdict: number, recomputedAttainedScaled: BN) => MethodBuilder;
    mintToInvestor: (bondId: BN, amount: BN) => MethodBuilder;
    openNextPeriod: (
      bondId: BN,
      periodIndex: BN,
      periodStart: BN,
      periodEnd: BN,
      reportDeadline: BN,
      targetScaled: BN,
    ) => MethodBuilder;
    initSettlement: (bondId: BN, faceValue: BN, maturityTs: BN) => MethodBuilder;
    payCoupon: (bondId: BN, periodIndex: BN) => MethodBuilder;
    fundPrincipal: (bondId: BN) => MethodBuilder;
    redeemPrincipal: (bondId: BN) => MethodBuilder;
    proposeAdmin: (bondId: BN, newAdmin: PublicKey) => MethodBuilder;
    acceptAdmin: (bondId: BN) => MethodBuilder;
  };
  account: {
    bond: { fetch: (address: PublicKey) => Promise<BondAccount> };
    period: { fetch: (address: PublicKey) => Promise<PeriodAccount> };
    settlement: { fetch: (address: PublicKey) => Promise<SettlementAccount> };
    couponPayment: { fetch: (address: PublicKey) => Promise<CouponPaymentAccount> };
  };
}

interface SettlementAccount {
  faceValue: { toString(): string };
  maturityTs: { toNumber(): number };
  principalFunded: { toString(): string };
  principalPaid: { toString(): string };
}

interface CouponPaymentAccount {
  rateBps: number;
  perUnit: { toString(): string };
  units: { toString(): string };
  amount: { toString(): string };
}

/** The payment token and the accounts the cash leg moves it between. */
interface Cash {
  mint: PublicKey;
  issuer: PublicKey;
  vault: PublicKey;
  investor: PublicKey;
  maturity: number;
}

class DemoFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DemoFailure";
  }
}

interface Window {
  start: number;
  end: number;
  deadline: number;
}

let validator: ChildProcess | null = null;
let validatorDied: string | null = null;
let logFd: number | null = null;
let stopping: Promise<void> | null = null;

function log(message: string): void {
  fs.writeSync(1, `demo: ${message}\n`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseArgs(argv: string[]): Args {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    process.exit(0);
  }
  const flags = new Set(["period-secs", "report-window-secs", "rpc-port", "channel-url"]);
  const values: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--") || token.length < 3) {
      throw new DemoFailure(`unexpected argument ${token}\n${USAGE}`);
    }
    const body = token.slice(2);
    const eq = body.indexOf("=");
    const name = eq === -1 ? body : body.slice(0, eq);
    if (!flags.has(name)) {
      throw new DemoFailure(`unknown flag --${name}\n${USAGE}`);
    }
    if (values[name] !== undefined) {
      throw new DemoFailure(`duplicate flag --${name}`);
    }
    if (eq !== -1) {
      values[name] = body.slice(eq + 1);
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new DemoFailure(`missing value for --${name}`);
    }
    values[name] = value;
    i += 1;
  }
  return {
    periodSecs: parseIntInRange(
      values["period-secs"] ?? String(DEFAULT_PERIOD_SECS),
      "period-secs",
      1,
      86_400,
    ),
    reportWindowSecs: parseIntInRange(
      values["report-window-secs"] ?? String(DEFAULT_REPORT_WINDOW_SECS),
      "report-window-secs",
      0,
      86_400,
    ),
    rpcPort: parseIntInRange(values["rpc-port"] ?? String(DEFAULT_RPC_PORT), "rpc-port", 1024, 65_000),
    channelUrl: values["channel-url"],
  };
}

function parseIntInRange(text: string, name: string, min: number, max: number): number {
  if (!/^[0-9]+$/.test(text)) {
    throw new DemoFailure(`${name} must be an integer`);
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new DemoFailure(`${name} must be from ${min} through ${max}`);
  }
  return value;
}

function run(command: string, args: string[]): { stdout: string; stderr: string } {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    env: process.env,
  });
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  if (result.error) {
    throw new DemoFailure(`cannot run ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new DemoFailure(`${command} exited ${result.status ?? "null"}\n${stderr}${stdout}`.trim());
  }
  return { stdout, stderr };
}

function assertSolana412(): void {
  for (const command of ["solana", "solana-test-validator"]) {
    const result = spawnSync(command, ["--version"], { encoding: "utf8" });
    const text = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    if (result.status !== 0 || !text.includes(EXPECTED_SOLANA)) {
      throw new DemoFailure(
        `need Solana CLI ${EXPECTED_SOLANA} on PATH (got ${command}: ${text || "not found"}). ` +
          "This demo uses that release's solana-test-validator, not surfpool.",
      );
    }
  }
}

function ensureArtifacts(): void {
  const missing = [PROGRAM_SO, IDL_PATH].filter((file) => !fs.existsSync(path.join(ROOT, file)));
  if (missing.length === 0) {
    return;
  }
  log(`building program; missing ${missing.join(", ")}`);
  // `--ignore-keys` skips the keypair comparison. That comparison creates
  // target/deploy/slb_bond-keypair.json when the file is missing.
  run("anchor", ["build", "--ignore-keys"]);
}

function rpcUrl(port: number): string {
  return `http://127.0.0.1:${port}`;
}

async function assertPortFree(url: string): Promise<void> {
  try {
    const response = await fetch(`${url}/health`);
    if (response) {
      throw new DemoFailure(
        `${url} is already serving. Stop that solana-test-validator, or pass --rpc-port.`,
      );
    }
  } catch (err) {
    if (err instanceof DemoFailure) {
      throw err;
    }
  }
}

function validatorLogPath(): string {
  return path.join(ROOT, "target", "demo-validator.log");
}

function tailLog(): string {
  try {
    const lines = fs.readFileSync(validatorLogPath(), "utf8").trim().split("\n");
    return lines.slice(-30).join("\n");
  } catch {
    return "";
  }
}

async function startValidator(args: Args, payer: Keypair): Promise<void> {
  const url = rpcUrl(args.rpcPort);
  await assertPortFree(url);
  fs.mkdirSync(path.join(ROOT, "target"), { recursive: true });
  const ledger = path.join(ROOT, "target", "demo-ledger");
  logFd = fs.openSync(validatorLogPath(), "w");
  const rpc = args.rpcPort;
  validatorDied = null;
  validator = spawn(
    "solana-test-validator",
    [
      "--reset",
      "--quiet",
      "--ledger",
      ledger,
      "--bind-address",
      "127.0.0.1",
      "--rpc-port",
      String(rpc),
      "--faucet-port",
      String(rpc + 101),
      "--gossip-port",
      String(rpc + 102),
      "--dynamic-port-range",
      `${rpc + 110}-${rpc + 180}`,
      "--mint",
      payer.publicKey.toBase58(),
      "--limit-ledger-size",
      "10000",
      "--bpf-program",
      PROGRAM_ID.toBase58(),
      path.join(ROOT, PROGRAM_SO),
    ],
    { cwd: ROOT, detached: true, stdio: ["ignore", logFd, logFd] },
  );
  validator.on("exit", (code, signal) => {
    if (!validatorDied) {
      validatorDied = `solana-test-validator exited code=${code} signal=${signal}`;
    }
  });
  const started = Date.now();
  while (Date.now() - started < 60_000) {
    if (validatorDied) {
      throw new DemoFailure(`${validatorDied}\n${tailLog()}`);
    }
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) {
        log(`validator ready ${url} (solana-test-validator ${EXPECTED_SOLANA})`);
        return;
      }
    } catch {
      // still booting
    }
    await sleep(250);
  }
  throw new DemoFailure(`validator did not become healthy at ${url}\n${tailLog()}`);
}

function stopValidator(): Promise<void> {
  if (stopping !== null) {
    return stopping;
  }
  stopping = stopValidatorOnce();
  return stopping;
}

// A signal death leaves exitCode null and sets signalCode. Watching exitCode
// alone treats that child as still alive and burns both stop waits.
function childHasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

async function stopValidatorOnce(): Promise<void> {
  const child = validator;
  validator = null;
  if (child !== null && child.pid !== undefined && !childHasExited(child)) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      try {
        child.kill("SIGTERM");
      } catch {
        // already gone
      }
    }
    const started = Date.now();
    while (!childHasExited(child) && Date.now() - started < 5_000) {
      await sleep(100);
    }
    if (!childHasExited(child) && child.pid !== undefined) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // already gone
      }
      const killed = Date.now();
      while (!childHasExited(child) && Date.now() - killed < 2_000) {
        await sleep(50);
      }
    }
    child.unref();
  }
  if (logFd !== null) {
    try {
      fs.closeSync(logFd);
    } catch {
      // already closed
    }
    logFd = null;
  }
}

async function waitForSlot(connection: Connection): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 30_000) {
    if (validatorDied) {
      throw new DemoFailure(`${validatorDied}\n${tailLog()}`);
    }
    try {
      const slot = await connection.getSlot("confirmed");
      if (slot > 0) {
        return;
      }
    } catch {
      // RPC is up and still finishing genesis
    }
    await sleep(200);
  }
  throw new DemoFailure(`validator produced no confirmed slot\n${tailLog()}`);
}

async function clockUnixTime(connection: Connection): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  if (info === null) {
    throw new DemoFailure("clock sysvar missing");
  }
  return Number(info.data.readBigInt64LE(CLOCK_UNIX_TIMESTAMP_OFFSET));
}

async function waitUntilClockAfter(connection: Connection, deadline: number): Promise<number> {
  const started = Date.now();
  const now = await clockUnixTime(connection);
  const limit = started + Math.max(30_000, (deadline - now + 45) * 1000);
  for (;;) {
    if (validatorDied) {
      throw new DemoFailure(`${validatorDied}\n${tailLog()}`);
    }
    const clock = await clockUnixTime(connection);
    if (clock > deadline) {
      return clock;
    }
    if (Date.now() > limit) {
      throw new DemoFailure(
        `clock stayed at ${clock}; report_deadline is ${deadline} (waited ${Date.now() - started} ms)`,
      );
    }
    await sleep(250);
  }
}

function windowFrom(now: number, args: Args): Window {
  const start = now;
  const end = now + args.periodSecs;
  return { start, end, deadline: end + args.reportWindowSecs };
}

/** A window that is already over, for a quarter that tests nothing. */
function pastWindow(now: number): Window {
  return { start: now - 300, end: now - 200, deadline: now - 100 };
}

function requireFuture(now: number, deadline: number): void {
  if (now >= deadline) {
    throw new DemoFailure(
      `report deadline ${deadline} is not ahead of clock ${now}. Use a larger --period-secs or --report-window-secs.`,
    );
  }
}

async function mintCurrentRate(connection: Connection, mint: PublicKey): Promise<number> {
  const info = await connection.getAccountInfo(mint, "confirmed");
  if (info === null) {
    throw new DemoFailure("mint account missing");
  }
  const state = unpackMint(mint, info, TOKEN_2022_PROGRAM_ID);
  const interest = getInterestBearingMintConfigState(state);
  if (interest === null) {
    throw new DemoFailure("InterestBearingConfig extension missing");
  }
  return interest.currentRate;
}

function pda(programId: PublicKey, seeds: Buffer[]): PublicKey {
  return PublicKey.findProgramAddressSync(seeds, programId)[0];
}

function leU64(value: number): Buffer {
  return new BN(value).toArrayLike(Buffer, "le", 8);
}

function bondAddress(programId: PublicKey, admin: PublicKey): PublicKey {
  return pda(programId, [Buffer.from("bond"), admin.toBuffer(), leU64(BOND_ID)]);
}

function mintAddress(programId: PublicKey, bond: PublicKey): PublicKey {
  return pda(programId, [Buffer.from("mint"), bond.toBuffer()]);
}

function periodAddress(programId: PublicKey, bond: PublicKey, index: number): PublicKey {
  return pda(programId, [Buffer.from("period"), bond.toBuffer(), leU64(index)]);
}

function kpiAddress(programId: PublicKey, bond: PublicKey, index: number): PublicKey {
  return pda(programId, [Buffer.from("kpi"), bond.toBuffer(), leU64(index)]);
}

function auditAddress(programId: PublicKey, bond: PublicKey, index: number): PublicKey {
  return pda(programId, [Buffer.from("audit"), bond.toBuffer(), leU64(index)]);
}

function verifierAddress(programId: PublicKey, bond: PublicKey, verifier: PublicKey): PublicKey {
  return pda(programId, [Buffer.from("verifier"), bond.toBuffer(), verifier.toBuffer()]);
}

function kycAddress(programId: PublicKey, bond: PublicKey, investor: PublicKey): PublicKey {
  return pda(programId, [Buffer.from("kyc"), bond.toBuffer(), investor.toBuffer()]);
}

function settlementAddress(programId: PublicKey, bond: PublicKey): PublicKey {
  return pda(programId, [Buffer.from("settlement"), bond.toBuffer()]);
}

function couponAddress(programId: PublicKey, bond: PublicKey, index: number): PublicKey {
  return pda(programId, [Buffer.from("coupon"), bond.toBuffer(), leU64(index)]);
}

/** Payment-token account. The owner may be the bond PDA, which is off-curve. */
function cashAta(mint: PublicKey, owner: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, true, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
}

function investorAta(mint: PublicKey, investor: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(
    mint,
    investor,
    false,
    TOKEN_2022_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
}

function errorText(err: unknown): string {
  if (!(err instanceof Error)) {
    return String(err);
  }
  const logs = (err as Error & { logs?: string[] }).logs;
  if (logs === undefined || logs.length === 0) {
    return err.message;
  }
  return `${err.message}\n${logs.join("\n")}`;
}

function loadProgram(session: Session): DemoProgram {
  const idl = JSON.parse(fs.readFileSync(path.join(ROOT, IDL_PATH), "utf8")) as Idl & {
    address?: string;
  };
  if (idl.address !== PROGRAM_ID.toBase58()) {
    throw new DemoFailure(`IDL address ${idl.address} is not ${PROGRAM_ID.toBase58()}`);
  }
  return new Program(idl, session.provider) as unknown as DemoProgram;
}

async function deploy(session: Session): Promise<void> {
  const info = await session.connection.getAccountInfo(PROGRAM_ID, "confirmed");
  if (info === null || !info.executable) {
    throw new DemoFailure(
      `program ${PROGRAM_ID.toBase58()} is not executable. The validator must load it with --bpf-program.`,
    );
  }
  if (!info.owner.equals(BPF_LOADER_ID) && !info.owner.equals(BPF_UPGRADEABLE_LOADER_ID)) {
    throw new DemoFailure(`program owner ${info.owner.toBase58()} is not a BPF loader`);
  }
  log(`deployed ${PROGRAM_ID.toBase58()}`);
}

function runCli(script: string, args: string[], session: Session): { stdout: string; stderr: string } {
  const tsNode = path.join(ROOT, "node_modules", ".bin", "ts-node");
  const result = spawnSync(
    tsNode,
    ["-P", "tsconfig.json", "--transpile-only", script, ...args],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: {
        ...process.env,
        ANCHOR_PROVIDER_URL: session.url,
        ANCHOR_WALLET: session.payerPath,
        SLB_CHANNEL_URL: session.channelUrl,
        SLB_CHANNEL_TOKEN: session.channelToken,
      },
    },
  );
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  if (result.error) {
    throw new DemoFailure(`cannot run ${script}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new DemoFailure(`${path.basename(script)} exited ${result.status}\n${stderr}${stdout}`.trim());
  }
  return { stdout, stderr };
}

/** The clean set every demo supply file states. Same as the verifier's DEFAULT_CLEAN_FUELS. */
const DEMO_CLEAN_FUELS = ["ammonia", "biofuel", "hydrogen", "methanol"];

function loadDemoSupply(fixture: string): Record<string, unknown> {
  const document = JSON.parse(fs.readFileSync(path.join(ROOT, fixture), "utf8")) as Record<string, unknown>;
  if (document.schema !== BUNKERING_SCHEMA) {
    throw new DemoFailure(`${fixture} schema is not ${BUNKERING_SCHEMA}`);
  }
  const stated = JSON.stringify(document.clean_fuels);
  const expected = JSON.stringify(DEMO_CLEAN_FUELS);
  if (stated !== expected) {
    throw new DemoFailure(
      `${fixture} clean_fuels is ${stated}; the demo files state the default set ${expected} ` +
        "(LNG excluded), so the commitment covers it",
    );
  }
  return document;
}

function submitReport(session: Session, fixture: string, rating: string, attained: number): void {
  const document = loadDemoSupply(fixture);
  const expectedCommitment = commitDocument(document, parseSalt(DEMO_SALT_HEX)).commitment.toString("hex");
  const sent = runCli(
    "services/verifier/src/cli.ts",
    [
      "submit",
      "--fixture",
      fixture,
      "--salt",
      DEMO_SALT_HEX,
      "--rating",
      rating,
      "--bond",
      bondAddress(PROGRAM_ID, session.payer.publicKey).toBase58(),
      "--keypair",
      VERIFIER_KEYPAIR,
      "--url",
      session.url,
      "--payer",
      session.payerPath,
      "--idl",
      IDL_PATH,
    ],
    session,
  );
  const line = sent.stdout.match(/on_time_attained_scaled: (\d+)/);
  if (line === null || Number(line[1]) !== attained) {
    throw new DemoFailure(
      `verifier reported attained ${line?.[1] ?? "none"}, expected ${attained}\n${sent.stdout}`,
    );
  }
  const commitmentLine = sent.stdout.match(/on_time_commitment: ([0-9a-f]{64})/);
  if (commitmentLine === null || commitmentLine[1] !== expectedCommitment) {
    throw new DemoFailure(
      `verifier reported commitment ${commitmentLine?.[1] ?? "none"}, expected ${expectedCommitment}\n${sent.stdout}`,
    );
  }
  const channelLine = sent.stdout.match(/on_time_channel_signature: (\S+)/);
  if (channelLine === null) {
    throw new DemoFailure(`verifier reported no channel signature\n${sent.stdout}`);
  }
  log(`submitted ${fixture} attained=${attained} rating=${rating} channel_signature=${channelLine[1]}`);
}

/** Send a report that the program must refuse. Returns what the verifier CLI printed. */
function runCliExpectFailure(session: Session, fixture: string, rating: string): string {
  try {
    runCli(
      "services/verifier/src/cli.ts",
      [
        "submit",
        "--fixture",
        fixture,
        "--salt",
        DEMO_SALT_HEX,
        "--rating",
        rating,
        "--bond",
        bondAddress(PROGRAM_ID, session.payer.publicKey).toBase58(),
        "--keypair",
        VERIFIER_KEYPAIR,
        "--url",
        session.url,
        "--payer",
        session.payerPath,
        "--idl",
        IDL_PATH,
      ],
      session,
    );
  } catch (err) {
    if (err instanceof DemoFailure) {
      return err.message;
    }
    throw err;
  }
  return "the report was accepted";
}

/**
 * The auditor's step: read the KpiReport, fetch the disclosure it points at
 * from the private channel, and compare. The CLI exits non-zero on a mismatch.
 */
function auditFromChannel(session: Session, bond: PublicKey, period: number): void {
  const audit = runCli(
    "services/verifier/src/cli.ts",
    ["audit", "--bond", bond.toBase58(), "--period", String(period), "--url", session.url, "--idl", IDL_PATH],
    session,
  );
  if (!/result: match\n$/.test(audit.stdout)) {
    throw new DemoFailure(`channel audit of period ${period} did not match\n${audit.stdout}`);
  }
  log(`audited period ${period} from the private channel: commitment and attained match`);
}

function crank(session: Session, bond: PublicKey, period: number, outcome: number, rate: number): void {
  const sent = runCli(
    "services/keeper/src/cli.ts",
    [
      "crank",
      "--bond",
      bond.toBase58(),
      "--period",
      String(period),
      "--bond-id",
      String(BOND_ID),
      "--url",
      session.url,
      "--payer",
      session.payerPath,
      "--idl",
      IDL_PATH,
    ],
    session,
  );
  const outcomeLine = sent.stdout.match(/outcome: (\d+)/);
  const rateLine = sent.stdout.match(/current_rate_bps: (\d+)/);
  if (outcomeLine === null || Number(outcomeLine[1]) !== outcome) {
    throw new DemoFailure(`keeper outcome ${outcomeLine?.[1] ?? "none"}, expected ${outcome}\n${sent.stdout}`);
  }
  if (rateLine === null || Number(rateLine[1]) !== rate) {
    throw new DemoFailure(`keeper rate ${rateLine?.[1] ?? "none"}, expected ${rate}\n${sent.stdout}`);
  }
}

const OUTCOME_NAME: Record<number, string> = {
  1: "Met",
  2: "MissedAbsent",
  3: "MissedAboveTarget",
  4: "NotObserved",
  5: "MissedUnaudited",
  6: "MissedAuditMismatch",
};

async function assertRates(
  session: Session,
  program: DemoProgram,
  bond: PublicKey,
  mint: PublicKey,
  period: PublicKey,
  periodIndex: number,
  outcome: number,
  rate: number,
  steppedUp: boolean,
): Promise<void> {
  const bondAccount = await program.account.bond.fetch(bond);
  const periodAccount = await program.account.period.fetch(period);
  const mintRate = await mintCurrentRate(session.connection, mint);
  if (periodAccount.outcome !== outcome) {
    throw new DemoFailure(`period outcome ${periodAccount.outcome}, expected ${outcome} (${OUTCOME_NAME[outcome]})`);
  }
  if (bondAccount.currentRateBps !== rate) {
    throw new DemoFailure(`Bond.current_rate_bps ${bondAccount.currentRateBps}, expected ${rate}`);
  }
  if (mintRate !== rate) {
    throw new DemoFailure(`mint current_rate ${mintRate}, expected ${rate}`);
  }
  if (bondAccount.steppedUp !== steppedUp) {
    throw new DemoFailure(`Bond.stepped_up ${bondAccount.steppedUp}, expected ${steppedUp}`);
  }
  log(
    `cranked period ${periodIndex} outcome=${OUTCOME_NAME[outcome]} ` +
      `current_rate_bps=${bondAccount.currentRateBps} mint_current_rate=${mintRate}`,
  );
}

async function cashBalance(session: Session, account: PublicKey): Promise<bigint> {
  const info = await session.connection.getAccountInfo(account, "confirmed");
  if (info === null) {
    return 0n;
  }
  return (await getAccount(session.connection, account, "confirmed", TOKEN_PROGRAM_ID)).amount;
}

function expectCash(label: string, actual: bigint, expected: bigint): void {
  if (actual !== expected) {
    throw new DemoFailure(`${label} is ${actual}, expected ${expected}`);
  }
}

/**
 * The cash terms: a payment mint made for this run, the face value of a unit,
 * and a maturity after the observation quarter's window. A redemption before maturity must fail.
 */
async function openSettlement(
  session: Session,
  program: DemoProgram,
  bond: PublicKey,
  bondMint: PublicKey,
  investor: Keypair,
  args: Args,
): Promise<Cash> {
  const admin = session.payer.publicKey;
  const mint = await createMint(
    session.connection,
    session.payer,
    admin,
    null,
    0,
    undefined,
    { commitment: "confirmed" },
    TOKEN_PROGRAM_ID,
  );
  const issuer = await createAssociatedTokenAccount(
    session.connection,
    session.payer,
    mint,
    admin,
    { commitment: "confirmed" },
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  await mintTo(session.connection, session.payer, mint, issuer, session.payer, ISSUER_CASH, [], {
    commitment: "confirmed",
  });
  const now = await clockUnixTime(session.connection);
  // One live window, for the observation quarter. Every other quarter closes at once.
  const maturity = now + args.periodSecs + args.reportWindowSecs + MATURITY_MARGIN_SECS;
  const cash: Cash = {
    mint,
    issuer,
    vault: cashAta(mint, bond),
    investor: cashAta(mint, investor.publicKey),
    maturity,
  };
  await program.methods
    .initSettlement(new BN(BOND_ID), new BN(FACE_VALUE), new BN(maturity))
    .accounts({
      admin,
      bond,
      settlement: settlementAddress(program.programId, bond),
      paymentMint: mint,
      vault: cash.vault,
      paymentTokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();
  const stored = await program.account.settlement.fetch(settlementAddress(program.programId, bond));
  if (stored.faceValue.toString() !== String(FACE_VALUE) || stored.maturityTs.toNumber() !== maturity) {
    throw new DemoFailure(
      `settlement face_value ${stored.faceValue.toString()} maturity ${stored.maturityTs.toNumber()}, ` +
        `expected ${FACE_VALUE} and ${maturity}`,
    );
  }
  log(
    `settlement payment_mint=${mint.toBase58()} (demo stand-in for a KRW stablecoin) ` +
      `face_value=${FACE_VALUE} maturity=${maturity} issuer_cash=${ISSUER_CASH}`,
  );

  // `pay_coupon` pays into an account that already exists.
  await createAssociatedTokenAccount(
    session.connection,
    session.payer,
    mint,
    investor.publicKey,
    { commitment: "confirmed" },
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  let early = "";
  try {
    await redeemPrincipal(program, bond, bondMint, investor, cash, 0);
  } catch (err) {
    early = errorText(err);
  }
  if (!/NotMatured/.test(early)) {
    throw new DemoFailure(`redeeming before maturity should fail with NotMatured, got: ${early || "success"}`);
  }
  log("redeem before maturity refused (NotMatured)");
  return cash;
}

/**
 * The admin funds the cranked period's coupon at the rate that crank wrote,
 * and the payer distributes it. The investor does not sign.
 */
async function payCoupon(
  session: Session,
  program: DemoProgram,
  bond: PublicKey,
  bondMint: PublicKey,
  investor: PublicKey,
  cash: Cash,
  periodIndex: number,
  rateBps: number,
): Promise<void> {
  const admin = session.payer.publicKey;
  // The rate is annual. One quarter pays a quarter of it.
  const perUnit = BigInt(Math.floor((FACE_VALUE * rateBps) / (BPS_DENOMINATOR * COUPONS_PER_YEAR)));
  const expected = perUnit * BigInt(MINT_AMOUNT);
  const coupon = couponAddress(program.programId, bond, periodIndex);
  const before = await cashBalance(session, cash.investor);
  const issuerBefore = await cashBalance(session, cash.issuer);
  // One instruction pays every holder. The demo has one: the allowlisted investor.
  // The outsider's frozen account holds no units, so the balances already reach the supply.
  const holders: AccountMeta[] = [
    { pubkey: investorAta(bondMint, investor), isSigner: false, isWritable: false },
    { pubkey: cash.investor, isSigner: false, isWritable: true },
  ];
  await program.methods
    .payCoupon(new BN(BOND_ID), new BN(periodIndex))
    .accounts({
      admin,
      bond,
      settlement: settlementAddress(program.programId, bond),
      period: periodAddress(program.programId, bond, periodIndex),
      coupon,
      bondMint,
      paymentMint: cash.mint,
      adminPayment: cash.issuer,
      paymentTokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .remainingAccounts(holders)
    .rpc();
  const paid = await program.account.couponPayment.fetch(coupon);
  if (paid.rateBps !== rateBps || paid.perUnit.toString() !== perUnit.toString()) {
    throw new DemoFailure(
      `coupon ${periodIndex} rate ${paid.rateBps} per_unit ${paid.perUnit.toString()}, ` +
        `expected ${rateBps} and ${perUnit}`,
    );
  }
  expectCash(`coupon ${periodIndex} units`, BigInt(paid.units.toString()), BigInt(MINT_AMOUNT));
  expectCash(`coupon ${periodIndex} amount`, BigInt(paid.amount.toString()), expected);
  const after = await cashBalance(session, cash.investor);
  expectCash(`period ${periodIndex} coupon received`, after - before, expected);
  expectCash(
    `period ${periodIndex} coupon paid by the issuer`,
    issuerBefore - (await cashBalance(session, cash.issuer)),
    expected,
  );
  log(
    `paid period ${periodIndex} coupon at ${rateBps} bp: ${perUnit} per unit x ${MINT_AMOUNT} units = ` +
      `${expected}; investor cash=${after}`,
  );
}

function redeemPrincipal(
  program: DemoProgram,
  bond: PublicKey,
  bondMint: PublicKey,
  investor: Keypair,
  cash: Cash,
  couponsPaid: number,
): Promise<string> {
  return program.methods
    .redeemPrincipal(new BN(BOND_ID))
    .accounts({
      investor: investor.publicKey,
      bond,
      settlement: settlementAddress(program.programId, bond),
      // The first period whose coupon is not paid. It may not exist yet.
      nextCouponPeriod: periodAddress(program.programId, bond, couponsPaid),
      bondMint,
      investorBondToken: investorAta(bondMint, investor.publicKey),
      paymentMint: cash.mint,
      investorPayment: cash.investor,
      vault: cash.vault,
      bondTokenProgram: TOKEN_2022_PROGRAM_ID,
      paymentTokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .signers([investor])
    .rpc();
}

/** At maturity the admin funds the principal and the investor burns the units for it. */
async function redeemAtMaturity(
  session: Session,
  program: DemoProgram,
  bond: PublicKey,
  bondMint: PublicKey,
  investor: Keypair,
  cash: Cash,
): Promise<void> {
  const clock = await waitUntilClockAfter(session.connection, cash.maturity - 1);
  log(`clock ${clock} reached maturity ${cash.maturity}`);
  const principal = BigInt(FACE_VALUE) * BigInt(MINT_AMOUNT);
  await program.methods
    .fundPrincipal(new BN(BOND_ID))
    .accounts({
      admin: session.payer.publicKey,
      bond,
      settlement: settlementAddress(program.programId, bond),
      bondMint,
      paymentMint: cash.mint,
      adminPayment: cash.issuer,
      vault: cash.vault,
      paymentTokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();
  expectCash("vault after fund_principal", await cashBalance(session, cash.vault), principal);

  const before = await cashBalance(session, cash.investor);
  await redeemPrincipal(program, bond, bondMint, investor, cash, TOTAL_PERIODS);
  const after = await cashBalance(session, cash.investor);
  expectCash("principal received", after - before, principal);
  const units = await getAccount(
    session.connection,
    investorAta(bondMint, investor.publicKey),
    "confirmed",
    TOKEN_2022_PROGRAM_ID,
  );
  const supply = (await getMint(session.connection, bondMint, "confirmed", TOKEN_2022_PROGRAM_ID)).supply;
  if (units.amount !== 0n || supply !== 0n) {
    throw new DemoFailure(`after redemption investor units=${units.amount} supply=${supply}, expected 0 and 0`);
  }
  const settled = await program.account.settlement.fetch(settlementAddress(program.programId, bond));
  if (settled.principalPaid.toString() !== principal.toString()) {
    throw new DemoFailure(`settlement principal_paid ${settled.principalPaid.toString()}, expected ${principal}`);
  }
  expectCash("vault after redemption", await cashBalance(session, cash.vault), 0n);
  log(
    `redeemed ${MINT_AMOUNT} units at maturity: principal ${principal} paid; ` +
      `investor cash=${after} bond units=0 supply=0`,
  );
}

async function runDemo(session: Session, args: Args): Promise<void> {
  const program = loadProgram(session);
  const admin = session.payer.publicKey;
  const verifier = loadKeypair(path.join(ROOT, VERIFIER_KEYPAIR)).publicKey;
  const bond = bondAddress(program.programId, admin);
  const mint = mintAddress(program.programId, bond);
  const period0 = periodAddress(program.programId, bond, 0);
  const now = await clockUnixTime(session.connection);
  // The first quarter tests nothing. Its window is already over, so it can close at once.
  const first = pastWindow(now);

  await program.methods
    .initializeBond(
      new BN(BOND_ID),
      new BN(VESSEL_IMO),
      CAPACITY_UNIT_DWT,
      verifier,
      BASE_RATE_BPS,
      STEP_UP_BPS,
      new BN(first.start),
      new BN(first.end),
      new BN(first.deadline),
      new BN(TARGET_SCALED),
    )
    .accounts({
      admin,
      bond,
      mint,
      period: period0,
      verifierRecord: verifierAddress(program.programId, bond, verifier),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  const opened = await program.account.bond.fetch(bond);
  const openedPeriod = await program.account.period.fetch(period0);
  const openedMintRate = await mintCurrentRate(session.connection, mint);
  if (opened.currentRateBps !== BASE_RATE_BPS || opened.baseRateBps !== BASE_RATE_BPS) {
    throw new DemoFailure(`init rate ${opened.currentRateBps}/${opened.baseRateBps}, expected ${BASE_RATE_BPS}`);
  }
  if (opened.stepUpBps !== STEP_UP_BPS) {
    throw new DemoFailure(`init step_up_bps ${opened.stepUpBps}, expected ${STEP_UP_BPS}`);
  }
  if (openedPeriod.targetScaled.toString() !== String(TARGET_SCALED)) {
    throw new DemoFailure(`init target_scaled ${openedPeriod.targetScaled.toString()}, expected ${TARGET_SCALED}`);
  }
  if (openedPeriod.reportDeadline.toNumber() !== first.deadline) {
    throw new DemoFailure(
      `init report_deadline ${openedPeriod.reportDeadline.toNumber()}, expected ${first.deadline}`,
    );
  }
  if (openedMintRate !== BASE_RATE_BPS) {
    throw new DemoFailure(`init mint current_rate ${openedMintRate}, expected ${BASE_RATE_BPS}`);
  }
  log(
    `initialized bond ${bond.toBase58()} target_scaled=${TARGET_SCALED} rate=${BASE_RATE_BPS} ` +
      `period_secs=${args.periodSecs} report_window_secs=${args.reportWindowSecs} deadline=${first.deadline}`,
  );

  await program.methods
    .setSchedule(new BN(BOND_ID), new BN(TOTAL_PERIODS), COUPONS_PER_YEAR, new BN(OBSERVATION_PERIOD))
    .accounts({ admin, bond, firstPeriod: period0 })
    .rpc();
  log(
    `schedule: ${TOTAL_PERIODS} quarterly coupons, ${COUPONS_PER_YEAR} a year, ` +
      `KPI tested in period ${OBSERVATION_PERIOD} (quarter ${OBSERVATION_PERIOD + 1})`,
  );

  // The auditor stands for the accounting firm or bond pricing agency that audits the KPI,
  // the resolver for the bond trustee. Neither is the issuer.
  const auditor = Keypair.generate();
  const resolver = Keypair.generate();
  await program.methods
    .setAuditPolicy(
      new BN(BOND_ID),
      auditor.publicKey,
      resolver.publicKey,
      new BN(AUDIT_WINDOW_SECS),
      new BN(AUDIT_WINDOW_SECS),
    )
    .accounts({ admin, bond, firstPeriod: period0 })
    .rpc();
  log(
    `audit policy: auditor=${auditor.publicKey.toBase58()} resolver=${resolver.publicKey.toBase58()} ` +
      `(a report closes only on an audit of it)`,
  );

  const investor = Keypair.generate();
  const investorToken = investorAta(mint, investor.publicKey);
  await program.methods
    .addKyc(new BN(BOND_ID))
    .accounts({
      admin,
      bond,
      investor: investor.publicKey,
      kyc: kycAddress(program.programId, bond, investor.publicKey),
      systemProgram: SystemProgram.programId,
    })
    .rpc();
  log(`allowlisted investor ${investor.publicKey.toBase58()}`);

  await program.methods
    .mintToInvestor(new BN(BOND_ID), new BN(MINT_AMOUNT))
    .accounts({
      admin,
      bond,
      mint,
      investor: investor.publicKey,
      kyc: kycAddress(program.programId, bond, investor.publicKey),
      investorToken,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();
  const held = await getAccount(
    session.connection,
    investorToken,
    "confirmed",
    TOKEN_2022_PROGRAM_ID,
  );
  if (held.isFrozen || held.amount !== BigInt(MINT_AMOUNT)) {
    throw new DemoFailure(
      `investor token frozen=${held.isFrozen} amount=${held.amount}, expected thawed ${MINT_AMOUNT}`,
    );
  }
  log(`minted ${MINT_AMOUNT} units to ${investor.publicKey.toBase58()}; amount=${held.amount} thawed`);

  const outsider = Keypair.generate();
  const outsiderToken = await createAssociatedTokenAccount(
    session.connection,
    session.payer,
    mint,
    outsider.publicKey,
    { commitment: "confirmed" },
    TOKEN_2022_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  let outsiderError = "";
  try {
    await program.methods
      .mintToInvestor(new BN(BOND_ID), new BN(MINT_AMOUNT))
      .accounts({
        admin,
        bond,
        mint,
        investor: outsider.publicKey,
        kyc: kycAddress(program.programId, bond, outsider.publicKey),
        investorToken: outsiderToken,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  } catch (err) {
    outsiderError = errorText(err);
  }
  if (outsiderError === "") {
    throw new DemoFailure("mint to a never-allowlisted wallet succeeded");
  }
  if (!/AccountNotInitialized/.test(outsiderError)) {
    throw new DemoFailure(`outsider mint failed with an unexpected error: ${outsiderError}`);
  }
  const frozen = await getAccount(
    session.connection,
    outsiderToken,
    "confirmed",
    TOKEN_2022_PROGRAM_ID,
  );
  if (!frozen.isFrozen || frozen.amount !== 0n) {
    throw new DemoFailure(
      `outsider token frozen=${frozen.isFrozen} amount=${frozen.amount}, expected frozen 0`,
    );
  }
  log(
    `outsider ${outsider.publicKey.toBase58()} cannot receive (AccountNotInitialized); frozen=true amount=0`,
  );

  const cash = await openSettlement(session, program, bond, mint, investor, args);

  const openQuarter = async (index: number, window: Window): Promise<void> => {
    await program.methods
      .openNextPeriod(
        new BN(BOND_ID),
        new BN(index),
        new BN(window.start),
        new BN(window.end),
        new BN(window.deadline),
        new BN(TARGET_SCALED),
      )
      .accounts({
        admin,
        bond,
        previousPeriod: periodAddress(program.programId, bond, index - 1),
        period: periodAddress(program.programId, bond, index),
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  };
  /** Close and pay one quarter that tests nothing, at the rate the bond has now. */
  const closeUntested = async (index: number, rateBps: number, steppedUp: boolean): Promise<void> => {
    crank(session, bond, index, OUTCOME_NOT_OBSERVED, rateBps);
    await assertRates(
      session,
      program,
      bond,
      mint,
      periodAddress(program.programId, bond, index),
      index,
      OUTCOME_NOT_OBSERVED,
      rateBps,
      steppedUp,
    );
    await payCoupon(session, program, bond, mint, investor.publicKey, cash, index, rateBps);
  };

  // Quarters 1 to 11 take no report. A report there is refused.
  const refused = runCliExpectFailure(session, MET_FIXTURE, "A");
  if (!refused.includes("NotObservationPeriod")) {
    throw new DemoFailure(`a report on period 0 should fail with NotObservationPeriod, got: ${refused}`);
  }
  log("report on period 0 refused (NotObservationPeriod): the KPI is tested in the observation quarter only");
  for (let index = 0; index < OBSERVATION_PERIOD; index += 1) {
    if (index > 0) {
      await openQuarter(index, pastWindow(await clockUnixTime(session.connection)));
    }
    await closeUntested(index, BASE_RATE_BPS, false);
  }

  // The observation quarter: the end of year three. Its report decides the step-up.
  const observedNow = await clockUnixTime(session.connection);
  const observed = windowFrom(observedNow, args);
  requireFuture(observedNow, observed.deadline);
  await openQuarter(OBSERVATION_PERIOD, observed);
  log(
    `opened period ${OBSERVATION_PERIOD}, the observation quarter: deadline=${observed.deadline} ` +
      `target_scaled=${TARGET_SCALED}`,
  );
  requireFuture(await clockUnixTime(session.connection), observed.deadline);
  // rating=E is caller-supplied disclosure, not the bunkering KPI.
  submitReport(session, MISS_FIXTURE, "E", MISS_ATTAINED_SCALED);
  auditFromChannel(session, bond, OBSERVATION_PERIOD);
  const afterDeadline = await waitUntilClockAfter(session.connection, observed.deadline);
  log(`clock ${afterDeadline} passed period ${OBSERVATION_PERIOD} deadline ${observed.deadline}`);

  // The report is on chain and the deadline has passed, but the period closes only on an audit.
  let pending = "";
  try {
    crank(session, bond, OBSERVATION_PERIOD, OUTCOME_MISSED_ABOVE_TARGET, STEPPED_RATE_BPS);
  } catch (err) {
    pending = err instanceof Error ? err.message : String(err);
  }
  if (!pending.includes("AuditPending")) {
    throw new DemoFailure(`a crank before the audit should fail with AuditPending, got: ${pending || "success"}`);
  }
  log(`crank of period ${OBSERVATION_PERIOD} refused (AuditPending): the report is not audited yet`);
  // The channel audit above matched, so the auditor signs a match. The figure is the one it recomputed.
  await program.methods
    .submitAudit(
      new BN(BOND_ID),
      new BN(OBSERVATION_PERIOD),
      AUDIT_VERDICT_MATCH,
      new BN(MISS_ATTAINED_SCALED),
    )
    .accounts({
      payer: admin,
      auditor: auditor.publicKey,
      bond,
      period: periodAddress(program.programId, bond, OBSERVATION_PERIOD),
      kpiReport: kpiAddress(program.programId, bond, OBSERVATION_PERIOD),
      audit: auditAddress(program.programId, bond, OBSERVATION_PERIOD),
      systemProgram: SystemProgram.programId,
    })
    .signers([auditor])
    .rpc();
  log(`auditor signed verdict=match for period ${OBSERVATION_PERIOD} (recomputed ${MISS_ATTAINED_SCALED})`);
  crank(session, bond, OBSERVATION_PERIOD, OUTCOME_MISSED_ABOVE_TARGET, STEPPED_RATE_BPS);
  await assertRates(
    session,
    program,
    bond,
    mint,
    periodAddress(program.programId, bond, OBSERVATION_PERIOD),
    OBSERVATION_PERIOD,
    OUTCOME_MISSED_ABOVE_TARGET,
    STEPPED_RATE_BPS,
    true,
  );
  // The step is for the next quarter: the quarter that missed pays its own coupon at the base rate.
  await payCoupon(session, program, bond, mint, investor.publicKey, cash, OBSERVATION_PERIOD, BASE_RATE_BPS);

  // Quarters 13 to 20 pay the stepped rate.
  for (let index = OBSERVATION_PERIOD + 1; index < TOTAL_PERIODS; index += 1) {
    await openQuarter(index, pastWindow(await clockUnixTime(session.connection)));
    await closeUntested(index, STEPPED_RATE_BPS, true);
  }
  // The schedule has no twenty-first quarter.
  let past = "";
  try {
    await openQuarter(TOTAL_PERIODS, pastWindow(await clockUnixTime(session.connection)));
  } catch (err) {
    past = err instanceof Error ? err.message : String(err);
  }
  if (!past.includes("ScheduleComplete")) {
    throw new DemoFailure(`opening period ${TOTAL_PERIODS} should fail with ScheduleComplete, got: ${past || "success"}`);
  }
  log(`opening period ${TOTAL_PERIODS} refused (ScheduleComplete)`);
  await redeemAtMaturity(session, program, bond, mint, investor, cash);
}

let channelStub: ChildProcess | null = null;

function stopChannel(): void {
  if (channelStub !== null) {
    channelStub.kill("SIGTERM");
    channelStub = null;
  }
}

/**
 * With `--channel-url`, use that gateway and the caller's SLB_CHANNEL_TOKEN.
 * Otherwise start the in-memory stub with a token made for this run, so the
 * audit step shows the operator-only read.
 */
async function startChannel(args: Args): Promise<{ url: string; token: string }> {
  if (args.channelUrl !== undefined) {
    log(`private channel gateway ${args.channelUrl}`);
    return { url: args.channelUrl, token: process.env.SLB_CHANNEL_TOKEN ?? "" };
  }
  const token = randomBytes(24).toString("hex");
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
  const url = await new Promise<string>((resolve, reject) => {
    let out = "";
    let err = "";
    // ts-node starts in a second or two. Past this the stub is not coming up.
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new DemoFailure(`channel stub did not start in 30 s\n${err}`.trim()));
    }, 30_000);
    child.stderr?.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
      const match = /channel-stub listening (\S+)/.exec(out);
      if (match !== null) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.once("error", (cause) => {
      clearTimeout(timer);
      reject(new DemoFailure(`cannot start the channel stub: ${cause.message}`));
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new DemoFailure(`channel stub exited ${code}\n${err}`.trim()));
    });
  });
  log(`private channel stub ${url} (in-memory fake, operator token required to read)`);
  return { url, token };
}

async function main(): Promise<void> {
  process.chdir(ROOT);
  const args = parseArgs(process.argv.slice(2));
  assertSolana412();
  ensureArtifacts();
  const payerPath = path.join(ROOT, "target", "demo-payer.json");
  const payer = Keypair.generate();
  fs.mkdirSync(path.join(ROOT, "target"), { recursive: true });
  fs.writeFileSync(payerPath, JSON.stringify(Array.from(payer.secretKey)));
  const url = rpcUrl(args.rpcPort);
  let startedValidator = false;
  try {
    await startValidator(args, payer);
    startedValidator = true;
    const connection = new Connection(url, "confirmed");
    await waitForSlot(connection);
    const lamports = await connection.getBalance(payer.publicKey, "confirmed");
    if (lamports < 5_000_000_000) {
      throw new DemoFailure(`payer balance ${lamports} lamports is too small to deploy`);
    }
    log(`payer ${payer.publicKey.toBase58()} lamports=${lamports}`);
    const channel = await startChannel(args);
    const session: Session = {
      url,
      channelUrl: channel.url,
      channelToken: channel.token,
      payer,
      payerPath,
      connection,
      provider: new AnchorProvider(connection, new Wallet(payer), {
        commitment: "confirmed",
        preflightCommitment: "confirmed",
      }),
    };
    await deploy(session);
    await runDemo(session, args);
    log("ok");
  } finally {
    stopChannel();
    await stopValidator();
    if (startedValidator) {
      log("validator stopped");
    }
  }
}

if (require.main === module) {
  process.once("SIGINT", () => {
    stopChannel();
    void stopValidator().finally(() => process.exit(1));
  });
  process.once("SIGTERM", () => {
    stopChannel();
    void stopValidator().finally(() => process.exit(1));
  });
  main().then(
    // The last transaction lands just before the validator stops, and the
    // RPC client then keeps retrying its websocket. The run is over, so exit.
    () => process.exit(0),
    (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      fs.writeSync(2, `demo: ${message}\n`);
      stopChannel();
      void stopValidator().finally(() => {
        process.exit(1);
      });
    },
  );
}
