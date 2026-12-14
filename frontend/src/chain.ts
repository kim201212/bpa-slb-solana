import {
  AnchorProvider,
  BN,
  Program,
  type Idl,
  Wallet,
  utils,
} from "@anchor-lang/core";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  MINT_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createAssociatedTokenAccountInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getInterestBearingMintConfigState,
  unpackMint,
} from "@solana/spl-token";
import {
  type AccountMeta,
  Connection,
  Ed25519Program,
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SystemProgram,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  MET_ATTAINED_SCALED,
  MET_RATING,
  MISS_ATTAINED_SCALED,
  MISS_RATING,
  encodeKpiMessage,
} from "../../services/verifier/src/message";
import { ChannelClient, postDisclosure } from "../../services/verifier/src/channel";
import { DEMO_SALT_HEX, parseSalt } from "../../services/verifier/src/commitment";
import { browserChannelClient } from "./browserChannel";
import { FUNDER_SECRET_NAME, RPC_URL, demoRpcUrls, isDevnetDemo, usesBrowserChannel } from "./demoMode";
import {
  judgeSignature,
  maySignFreshBlockhash,
  publicRpcError,
  RPC_SEND_ATTEMPTS,
  RPC_SEND_BACKOFF_MS,
  resilientConnection,
  rpcHost,
  type SignatureOutcome,
} from "./rpcRead";
import {
  demoDataCommitment,
  demoDocument,
  demoReportParts,
  type DemoReportKind,
} from "./periodCommitment";
import verifierSecret from "../../fixtures/keys/verifier.json";
import idl from "./idl/slb_bond.json";

export { FUNDER_SECRET_NAME, RPC_URL, demoRpcUrls, isDevnetDemo, rpcHost, usesBrowserChannel };

/** Gap between devnet transactions so a burst does not trip the public RPC. */
const STEP_PACE_MS = 400;

/**
 * Private-channel gateway. With no `VITE_CHANNEL_URL`, the Vite dev server
 * mounts `services/channel-stub` at `/channel`. A production build runs that
 * stub in the browser instead (`usesBrowserChannel`).
 */
export const CHANNEL_URL =
  import.meta.env.VITE_CHANNEL_URL && import.meta.env.VITE_CHANNEL_URL !== ""
    ? import.meta.env.VITE_CHANNEL_URL
    : `${window.location.origin}/channel`;

/** `token` is a gateway JWT typed into the page. It is held in memory only. */
export function channelClient(token?: string): ChannelClient {
  if (usesBrowserChannel()) {
    return browserChannelClient(token);
  }
  return new ChannelClient(CHANNEL_URL, token);
}
export const POLL_MS = 2_000;
/** The first bond the page issues on a fresh validator. */
export const FIRST_BOND_ID = 0;
const BOND_ID_KEY = "slb-demo-bond-id";
/**
 * The bond this tab works on. One run of the demo is one bond; a second run
 * issues the next number. The number is kept for the tab, so a reload stays on it.
 */
let activeBondId = storedBondId();

function storedBondId(): number {
  if (typeof window === "undefined") {
    return FIRST_BOND_ID;
  }
  const raw = Number(window.sessionStorage.getItem(BOND_ID_KEY));
  return Number.isSafeInteger(raw) && raw >= FIRST_BOND_ID ? raw : FIRST_BOND_ID;
}

function selectBond(id: number): void {
  activeBondId = id;
  if (typeof window !== "undefined") {
    window.sessionStorage.setItem(BOND_ID_KEY, String(id));
  }
}
export const VESSEL_IMO = 1_234_567;
export const TARGET_SCALED = 5_000_000;
export const BASE_RATE_BPS = 500;
export const STEP_UP_BPS = 25;
export const MINT_AMOUNT = 1_000;
/** Five years of quarterly coupons. */
export const TOTAL_PERIODS = 20;
export const COUPONS_PER_YEAR = 4;
/** The quarter that ends year three, zero-based: the one period whose report decides the step-up. */
export const OBSERVATION_PERIOD = 11;
/** The report window of the observation quarter. The page reads the stored deadline. */
export const DEMO_WINDOW_SECONDS = 20;
/** Payment-token base units repaid per bond unit. The demo payment mint has 0 decimals. */
export const FACE_VALUE = 1_000_000;
/** About what a full run takes on screen. The page reads the stored maturity. */
export const DEMO_MATURITY_SECONDS = 60;
/** Cash the issuer starts with: several coupons and the principal. */
const ISSUER_CASH = 2_000_000_000n;
/**
 * Devnet SOL the pre-funded wallet sends to this tab's admin, topped up to
 * this figure on each start. One full run rents well under 0.1 SOL; the rest
 * is margin for fees and a second bond in the same tab.
 */
const VISITOR_LAMPORTS = 500_000_000;
/** The verifier pays a fee only when it replaces an on-time report. */
const VERIFIER_FEE_LAMPORTS = 20_000_000;
/**
 * `redeem_principal` can init the investor's payment account with the
 * investor as payer. The coupon step usually creates that account first.
 */
const INVESTOR_LAMPORTS = 50_000_000;
const VISITOR_STORE = "slb-devnet-visitor";
const BPS_DENOMINATOR = 10_000;

const CLOCK_UNIX_TIMESTAMP_OFFSET = 32;
const OUTCOME_OPEN = 0;

const OUTCOME_LABELS = [
  "Open",
  "Met",
  "MissedAbsent",
  "MissedAboveTarget",
  "NotObserved",
  "MissedUnaudited",
  "MissedAuditMismatch",
] as const;
/** `Period.outcome` of a report no audit covered in the audit window. */
export const OUTCOME_MISSED_UNAUDITED = 5;
/** `Period.outcome` of a report whose mismatch verdict stood. */
export const OUTCOME_MISSED_AUDIT_MISMATCH = 6;
const AUDIT_VERDICT_MATCH = 1;
const AUDIT_VERDICT_MISMATCH = 2;
const AUDIT_UPHELD = 1;
const AUDIT_OVERTURNED = 2;
/**
 * Both audit windows on the demo bond, in seconds. Long, so the page never
 * waits on them: the audit and the ruling move the flow, not a clock.
 */
export const DEMO_AUDIT_WINDOW_SECONDS = 3_600;
const RATING_LETTERS = ["", "A", "B", "C", "D", "E"] as const;

/** One transaction a demo action sent: an L1 instruction or the private-channel memo. */
export interface SentTx {
  /** Instruction name, as the program spells it. */
  label: string;
  signature: string;
  layer: "l1" | "channel";
  /** The period the transaction acts on, when the sender knows it. */
  actsOn?: number;
}

/** Called once per confirmed transaction, in send order. The page keeps these in its TX log. */
export type TxReport = (tx: SentTx) => void;

/** A 64-byte transaction signature stored as hex, in the base58 form explorers show. */
export function signatureBase58(hex: string): string {
  return utils.bytes.bs58.encode(Buffer.from(hex, "hex"));
}

export interface ReportSlot {
  attainedLabel: string;
  /** The on-chain `attained_scaled`, before formatting. */
  attainedScaled: number;
  ratingLetter: string;
  verifier: string;
  submittedAt: number;
  commitmentHex: string;
  /** Private-channel transaction that carries the document. 64 bytes, hex. */
  channelSignatureHex: string;
}

export interface WalletBeat {
  pubkey: string;
  exists: boolean;
  amount: string;
  frozen: boolean;
}

/** One period's coupon, as `pay_coupon` recorded it. */
export interface CouponBeat {
  periodIndex: number;
  rateBps: number;
  perUnit: number;
  /** Paid to every holder: `perUnit` times the supply at that moment. */
  amount: number;
}

/** The cash leg: payment token, face value, maturity, and what was paid. */
export interface SettlementView {
  paymentMint: string;
  faceValue: number;
  maturity: number;
  matured: boolean;
  /** The demo investor's payment-token balance. */
  investorCash: number;
  vaultCash: number;
  principalFunded: number;
  principalPaid: number;
  coupons: CouponBeat[];
  /** Lowest cranked period whose coupon has not reached the investor. */
  couponDue: number | null;
  /** What `couponDue` will pay the investor, at that period's rate. */
  couponDueAmount: number | null;
  /** The current period's coupon reached the investor. */
  currentCouponPaid: boolean;
  /** Matured, every cranked coupon paid, current period closed, units still held. */
  redeemable: boolean;
  /** The investor's units were burned for the principal. */
  redeemed: boolean;
}

export interface DemoView {
  bond: string;
  mint: string;
  vesselImo: string;
  currentRateBps: number;
  mintRate: number;
  ratesDiffer: boolean;
  steppedUp: boolean;
  periodIndex: number;
  outcome: number;
  outcomeLabel: string;
  reportDeadline: number;
  targetLabel: string;
  /** The on-chain `target_scaled`, before formatting. */
  targetScaled: number;
  clock: number;
  crankEnabled: boolean;
  onTime: ReportSlot | null;
  late: ReportSlot | null;
  investor: WalletBeat;
  outsider: WalletBeat;
  /** `null` on a bond that has no settlement account. */
  settlement: SettlementView | null;
  /** `null` on a bond with no schedule: every period then tests the KPI. */
  schedule: ScheduleView | null;
  /** `null` on a bond with no audit policy: a period then closes on the reported figure alone. */
  auditPolicy: AuditPolicyView | null;
  /** The audit of the observation period's report. `null` while there is none. */
  audit: AuditView | null;
  /**
   * Why `crank_period` would be refused although the deadline has passed:
   * the report has no audit yet, or its mismatch verdict has no ruling yet.
   */
  crankBlock: "audit-pending" | "audit-disputed" | null;
}

/** The audit policy `set_audit_policy` stored on the bond. */
export interface AuditPolicyView {
  /** Signs `submit_audit`. The accounting firm's or the bond pricing agency's role. */
  auditor: string;
  /** Signs `resolve_audit`. The bond trustee's role. Never the issuer. */
  resolver: string;
  auditWindowSecs: number;
  resolveWindowSecs: number;
}

/** One period's `Audit` account. */
export interface AuditView {
  periodIndex: number;
  verdict: "match" | "mismatch";
  /** The resolver's ruling on a mismatch. `none` on a match, and on a mismatch not ruled on yet. */
  resolution: "none" | "upheld" | "overturned";
  /** The verdict is of the report revision the period holds now. A stale one counts as no audit. */
  fresh: boolean;
  /** The figure of the report the auditor read. */
  reportedScaled: number;
  /** The figure the auditor computed from the disclosed document. */
  recomputedScaled: number;
  auditor: string;
  submittedAt: number;
  resolvedAt: number;
}

/** The coupon schedule `set_schedule` stored on the bond. */
export interface ScheduleView {
  totalPeriods: number;
  couponsPerYear: number;
  /** Zero-based index of the one period that tests the KPI. */
  observationPeriod: number;
}

interface Builder {
  accounts(accounts: Record<string, PublicKey>): Builder;
  signers(signers: Keypair[]): Builder;
  remainingAccounts(accounts: AccountMeta[]): Builder;
  rpc(): Promise<string>;
  instruction(): Promise<TransactionInstruction>;
}

interface BondAccount {
  /** Bond PDA seed. Unchanged by `accept_admin`. */
  originalAdmin: PublicKey;
  /** Key that may sign admin-only instructions. */
  currentAdmin: PublicKey;
  /** Successor named by `propose_admin`. The default pubkey means none. */
  pendingAdmin: PublicKey;
  mint: PublicKey;
  vesselImo: BN;
  currentRateBps: number;
  steppedUp: boolean;
  nextPeriodIndex: BN;
  scheduleSet: boolean;
  totalPeriods: BN;
  couponsPerYear: number;
  observationPeriod: BN;
  auditSet: boolean;
  auditor: PublicKey;
  resolver: PublicKey;
  auditWindowSecs: BN;
  resolveWindowSecs: BN;
}

interface AuditAccount {
  periodIndex: BN;
  auditor: PublicKey;
  verdict: number;
  reportRevision: number;
  reportedAttainedScaled: BN;
  recomputedAttainedScaled: BN;
  submittedAt: BN;
  resolution: number;
  resolvedAt: BN;
}

interface PeriodAccount {
  index: BN;
  reportDeadline: BN;
  targetScaled: BN;
  outcome: number;
  rateAfterBps: number;
  /** The rate this period's coupon is paid at. `0` while open. */
  couponRateBps: number;
}

interface SettlementAccount {
  paymentMint: PublicKey;
  vault: PublicKey;
  faceValue: BN;
  maturityTs: BN;
  principalFunded: BN;
  principalPaid: BN;
  couponsPaid: BN;
}

interface CouponPaymentAccount {
  rateBps: number;
  perUnit: BN;
  amount: BN;
}

interface KpiAccount {
  onTimePresent: boolean;
  onTimeVerifier: PublicKey;
  onTimeAttainedScaled: BN;
  onTimeRating: number;
  onTimeCommitment: number[];
  onTimeChannelSignature: number[];
  onTimeSubmittedAt: BN;
  onTimeRevision: number;
  latePresent: boolean;
  lateVerifier: PublicKey;
  lateAttainedScaled: BN;
  lateRating: number;
  lateCommitment: number[];
  lateChannelSignature: number[];
  lateSubmittedAt: BN;
}

interface SlbMethods {
  initializeBond(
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
  ): Builder;
  addKyc(bondId: BN): Builder;
  setSchedule(bondId: BN, totalPeriods: BN, couponsPerYear: number, observationPeriod: BN): Builder;
  setAuditPolicy(
    bondId: BN,
    auditor: PublicKey,
    resolver: PublicKey,
    auditWindowSecs: BN,
    resolveWindowSecs: BN,
  ): Builder;
  submitAudit(bondId: BN, periodIndex: BN, verdict: number, recomputedAttainedScaled: BN): Builder;
  resolveAudit(bondId: BN, periodIndex: BN, uphold: boolean): Builder;
  mintToInvestor(bondId: BN, amount: BN): Builder;
  submitKpiReport(
    vesselImo: BN,
    periodIndex: BN,
    attainedScaled: BN,
    rating: number,
    dataCommitment: number[],
    channelSignature: number[],
  ): Builder;
  crankPeriod(bondId: BN, periodIndex: BN): Builder;
  openNextPeriod(
    bondId: BN,
    periodIndex: BN,
    periodStart: BN,
    periodEnd: BN,
    reportDeadline: BN,
    targetScaled: BN,
  ): Builder;
  initSettlement(bondId: BN, faceValue: BN, maturityTs: BN): Builder;
  payCoupon(bondId: BN, periodIndex: BN): Builder;
  fundPrincipal(bondId: BN): Builder;
  redeemPrincipal(bondId: BN): Builder;
  proposeAdmin(bondId: BN, newAdmin: PublicKey): Builder;
  acceptAdmin(bondId: BN): Builder;
}

interface SlbProgram {
  programId: PublicKey;
  methods: SlbMethods;
  account: {
    bond: { fetch: (address: PublicKey) => Promise<BondAccount> };
    period: { fetch: (address: PublicKey) => Promise<PeriodAccount> };
    kpiReport: { fetch: (address: PublicKey) => Promise<KpiAccount> };
    audit: { fetch: (address: PublicKey) => Promise<AuditAccount> };
    settlement: { fetch: (address: PublicKey) => Promise<SettlementAccount> };
    couponPayment: { fetch: (address: PublicKey) => Promise<CouponPaymentAccount> };
  };
}

export function demoAdmin(): Keypair {
  return isDevnetDemo() ? visitorKey("admin") : seedKey("slb-demo-admin");
}

export function demoInvestor(): Keypair {
  return isDevnetDemo() ? visitorKey("investor") : seedKey("slb-demo-investor");
}

export function demoOutsider(): Keypair {
  return isDevnetDemo() ? visitorKey("outsider") : seedKey("slb-demo-outsider");
}

/** The demo auditor. It stands for the accounting firm or bond pricing agency that audits the KPI. */
export function demoAuditor(): Keypair {
  return isDevnetDemo() ? visitorKey("auditor") : seedKey("slb-demo-auditor");
}

/** The demo resolver. It stands for the bond trustee that settles a disputed audit. */
export function demoResolver(): Keypair {
  return isDevnetDemo() ? visitorKey("resolver") : seedKey("slb-demo-resolver");
}

export function demoVerifier(): Keypair {
  // The committed verifier key is public. On devnet each visit registers its own.
  return isDevnetDemo() ? visitorKey("verifier") : Keypair.fromSecretKey(Uint8Array.from(verifierSecret));
}

export function formatScaled(scaled: number): string {
  const whole = Math.floor(scaled / 1_000_000);
  const fraction = String(scaled % 1_000_000).padStart(6, "0").slice(0, 3);
  return `${whole}.${fraction}`;
}

/** Non-clean-fuel share of bunkering supply. Scale stays 10^6. */
export function formatKpi(scaled: number): string {
  return `${formatScaled(scaled)}%`;
}

/** Demo payment token, shown as won. It is a mint the demo creates. */
export function formatCash(amount: number): string {
  return `${amount.toLocaleString("ko-KR")}원`;
}

/**
 * One period's coupon per unit: `face_value * rate_bps / (10_000 * coupons_per_year)`,
 * rounded down, as the program computes it. The rate is annual.
 */
export function couponPerUnit(faceValue: number, rateBps: number, couponsPerYear = 1): number {
  return Math.floor((faceValue * rateBps) / (BPS_DENOMINATOR * Math.max(1, couponsPerYear)));
}

export function crankAllowed(clock: number, reportDeadline: number, outcome: number): boolean {
  return clock > reportDeadline && outcome === OUTCOME_OPEN;
}

export async function readClock(connection: Connection): Promise<number> {
  const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY);
  if (info === null) {
    throw new Error("clock sysvar missing");
  }
  return Number(info.data.readBigInt64LE(CLOCK_UNIX_TIMESTAMP_OFFSET));
}

export async function loadDemo(connection: Connection): Promise<DemoView | null> {
  const program = client(connection);
  const admin = demoAdmin();
  let bond = bondPda(program.programId, admin.publicKey, activeBondId);
  let bondInfo = await connection.getAccountInfo(bond);
  if (bondInfo === null && activeBondId > FIRST_BOND_ID) {
    // A later number is reached one bond at a time, so the bond before it is on chain.
    // When it is not, the validator is a new one: start from the first bond again.
    const before = bondPda(program.programId, admin.publicKey, activeBondId - 1);
    if ((await connection.getAccountInfo(before)) === null) {
      selectBond(FIRST_BOND_ID);
      bond = bondPda(program.programId, admin.publicKey, activeBondId);
      bondInfo = await connection.getAccountInfo(bond);
    }
  }
  if (bondInfo === null) {
    return null;
  }
  const bondAccount = await program.account.bond.fetch(bond);
  const periodIndex = bondAccount.nextPeriodIndex.toNumber() - 1;
  const period = periodPda(program.programId, bond, periodIndex);
  const periodAccount = await program.account.period.fetch(period);
  const clock = await readClock(connection);
  const mintRate = await readMintRate(connection, bondAccount.mint);
  const kpi = await readKpi(connection, program, kpiPda(program.programId, bond, periodIndex));
  const investor = demoInvestor().publicKey;
  const outsider = demoOutsider().publicKey;
  const target = periodAccount.targetScaled.toNumber();
  const deadline = periodAccount.reportDeadline.toNumber();
  const outcome = periodAccount.outcome;
  const investorWallet = await readWallet(connection, bondAccount.mint, investor);
  const settlement = await readSettlement(connection, program, bond, {
    periodIndex,
    outcome,
    couponRateBps: periodAccount.couponRateBps,
    couponsPerYear: bondAccount.couponsPerYear,
    clock,
    investor,
    investorUnits: Number(investorWallet.amount),
  });
  const observed = bondAccount.scheduleSet ? bondAccount.observationPeriod.toNumber() : periodIndex;
  const auditPolicy: AuditPolicyView | null = bondAccount.auditSet
    ? {
        auditor: bondAccount.auditor.toBase58(),
        resolver: bondAccount.resolver.toBase58(),
        auditWindowSecs: bondAccount.auditWindowSecs.toNumber(),
        resolveWindowSecs: bondAccount.resolveWindowSecs.toNumber(),
      }
    : null;
  const observedKpi =
    observed === periodIndex ? kpi : observed < periodIndex ? await readKpi(connection, program, kpiPda(program.programId, bond, observed)) : null;
  const audit =
    auditPolicy === null || observed > periodIndex
      ? null
      : await readAudit(connection, program, auditPda(program.programId, bond, observed), observedKpi);
  const crankBlock = crankBlockOf({
    onObserved: observed === periodIndex,
    open: outcome === OUTCOME_OPEN,
    clock,
    deadline,
    reported: kpi?.onTimePresent === true,
    policy: auditPolicy,
    audit,
  });
  return {
    bond: bond.toBase58(),
    mint: bondAccount.mint.toBase58(),
    vesselImo: bondAccount.vesselImo.toString(),
    currentRateBps: bondAccount.currentRateBps,
    mintRate,
    ratesDiffer: bondAccount.currentRateBps !== mintRate,
    steppedUp: bondAccount.steppedUp,
    periodIndex,
    outcome,
    outcomeLabel: OUTCOME_LABELS[outcome] ?? `outcome ${outcome}`,
    reportDeadline: deadline,
    targetLabel: formatKpi(target),
    targetScaled: target,
    clock,
    crankEnabled: crankAllowed(clock, deadline, outcome) && crankBlock === null,
    onTime: kpi?.onTimePresent ? slotFrom(kpi, "onTime") : null,
    late: kpi?.latePresent ? slotFrom(kpi, "late") : null,
    investor: investorWallet,
    outsider: await readWallet(connection, bondAccount.mint, outsider),
    settlement,
    schedule: bondAccount.scheduleSet
      ? {
          totalPeriods: bondAccount.totalPeriods.toNumber(),
          couponsPerYear: bondAccount.couponsPerYear,
          observationPeriod: bondAccount.observationPeriod.toNumber(),
        }
      : null,
    auditPolicy,
    audit,
    crankBlock,
  };
}

/**
 * The program's audit gate, for the page: what stops the crank of an observed
 * period that holds an on-time report. Same rule as `audited_outcome`.
 */
export function crankBlockOf(input: {
  onObserved: boolean;
  open: boolean;
  clock: number;
  deadline: number;
  reported: boolean;
  policy: Pick<AuditPolicyView, "auditWindowSecs" | "resolveWindowSecs"> | null;
  audit: Pick<AuditView, "verdict" | "resolution" | "fresh"> | null;
}): "audit-pending" | "audit-disputed" | null {
  const { policy, audit } = input;
  if (policy === null || !input.onObserved || !input.open || !input.reported) {
    return null;
  }
  const auditDeadline = input.deadline + policy.auditWindowSecs;
  if (audit === null || !audit.fresh) {
    return input.clock > auditDeadline ? null : "audit-pending";
  }
  if (audit.verdict === "mismatch" && audit.resolution === "none") {
    return input.clock > auditDeadline + policy.resolveWindowSecs ? null : "audit-disputed";
  }
  return null;
}

/** The report slots of one period of the demo bond. */
export interface PeriodReport {
  periodIndex: number;
  onTime: ReportSlot | null;
  late: ReportSlot | null;
}

/**
 * Read one period's report slots. Read only: no instruction is built.
 * `loadDemo` carries the slots of the current period; this reads the
 * observation quarter after the bond has moved past it.
 */
export async function loadPeriodReport(connection: Connection, periodIndex: number): Promise<PeriodReport> {
  const program = client(connection);
  const bond = bondPda(program.programId, demoAdmin().publicKey, activeBondId);
  const kpi = await readKpi(connection, program, kpiPda(program.programId, bond, periodIndex));
  return {
    periodIndex,
    onTime: kpi?.onTimePresent ? slotFrom(kpi, "onTime") : null,
    late: kpi?.latePresent ? slotFrom(kpi, "late") : null,
  };
}

/**
 * Move this tab to the next bond number that is not on chain yet. Nothing is
 * sent: `startDemo` issues the bond. The earlier bonds stay as they are.
 */
export async function moveToNextBond(connection: Connection): Promise<number> {
  const program = client(connection);
  const admin = demoAdmin().publicKey;
  let next = activeBondId + 1;
  while ((await connection.getAccountInfo(bondPda(program.programId, admin, next))) !== null) {
    next += 1;
  }
  selectBond(next);
  return next;
}

export async function startDemo(connection: Connection, report?: TxReport): Promise<string> {
  const sent = (label: string, signature: string) => {
    report?.({ label, signature, layer: "l1" });
  };
  const program = client(connection);
  const admin = demoAdmin();
  const bond = bondPda(program.programId, admin.publicKey, activeBondId);
  try {
    if (isDevnetDemo()) {
      // No browser airdrop. The pre-funded wallet pays this tab's own admin.
      await fundFromDemoWallet(connection, admin.publicKey, VISITOR_LAMPORTS);
    } else {
      await airdrop(connection, admin.publicKey);
    }
    await pace();
    const verifier = demoVerifier().publicKey;
    const mint = mintPda(program.programId, bond);
    let bondAccount =
      (await connection.getAccountInfo(bond)) === null ? null : await program.account.bond.fetch(bond);
    if (bondAccount === null) {
      const clock = await readClock(connection);
      // The first quarter tests nothing, so its window is already over and it can close at once.
      const { start, end, deadline } = pastWindow(clock);
      const initialized = await program.methods
        .initializeBond(
          new BN(activeBondId),
          new BN(VESSEL_IMO),
          0,
          verifier,
          BASE_RATE_BPS,
          STEP_UP_BPS,
          new BN(start),
          new BN(end),
          new BN(deadline),
          new BN(TARGET_SCALED),
        )
        .accounts({
          admin: admin.publicKey,
          bond,
          mint,
          period: periodPda(program.programId, bond, 0),
          verifierRecord: verifierPda(program.programId, bond, verifier),
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      sent("initialize_bond", initialized);
      await pace();
      bondAccount = await program.account.bond.fetch(bond);
    }

    if (!bondAccount.scheduleSet) {
      const scheduled = await program.methods
        .setSchedule(new BN(activeBondId), new BN(TOTAL_PERIODS), COUPONS_PER_YEAR, new BN(OBSERVATION_PERIOD))
        .accounts({
          admin: admin.publicKey,
          bond,
          firstPeriod: periodPda(program.programId, bond, 0),
        })
        .rpc();
      sent("set_schedule", scheduled);
      await pace();
      bondAccount = await program.account.bond.fetch(bond);
    }

    if (!bondAccount.auditSet) {
      const audited = await program.methods
        .setAuditPolicy(
          new BN(activeBondId),
          demoAuditor().publicKey,
          demoResolver().publicKey,
          new BN(DEMO_AUDIT_WINDOW_SECONDS),
          new BN(DEMO_AUDIT_WINDOW_SECONDS),
        )
        .accounts({
          admin: admin.publicKey,
          bond,
          firstPeriod: periodPda(program.programId, bond, 0),
        })
        .rpc();
      sent("set_audit_policy", audited);
      await pace();
    }

    const investor = demoInvestor().publicKey;
    const kyc = kycPda(program.programId, bond, investor);
    if ((await connection.getAccountInfo(kyc)) === null) {
      const allowlisted = await program.methods
        .addKyc(new BN(activeBondId))
        .accounts({
          admin: admin.publicKey,
          bond,
          investor,
          kyc,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      sent("add_kyc", allowlisted);
      await pace();
    }

    const investorToken = tokenAccount(mint, investor);
    const alreadyMinted = await heldAmount(connection, investorToken, TOKEN_2022_PROGRAM_ID);
    if (alreadyMinted === null || alreadyMinted < BigInt(MINT_AMOUNT)) {
      const minted = await program.methods
        .mintToInvestor(new BN(activeBondId), new BN(MINT_AMOUNT))
        .accounts({
          admin: admin.publicKey,
          bond,
          mint,
          investor,
          kyc,
          investorToken,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      sent("mint_to_investor", minted);
      await pace();
    }

    const outsider = demoOutsider().publicKey;
    const outsiderToken = tokenAccount(mint, outsider);
    if ((await connection.getAccountInfo(outsiderToken)) === null) {
      const createOutsider = createAssociatedTokenAccountInstruction(
        admin.publicKey,
        outsiderToken,
        outsider,
        mint,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
      sent("create second wallet account", await send(connection, admin, [createOutsider]));
      await pace();
    }

    // The cash leg. The payment mint is made here: a stand-in for a KRW stablecoin.
    const settlement = settlementPda(program.programId, bond);
    if ((await connection.getAccountInfo(settlement)) === null) {
      if (isDevnetDemo()) {
        await fundFromDemoWallet(connection, demoVerifier().publicKey, VERIFIER_FEE_LAMPORTS);
        await fundFromDemoWallet(connection, investor, INVESTOR_LAMPORTS);
      } else {
        await airdrop(connection, investor);
      }
      await pace();
      const clock = await readClock(connection);
      // Same mint key on a retry. A new key would leave a second mint if the first create landed.
      const paymentMint = paymentMintFor(bond);
      if ((await connection.getAccountInfo(paymentMint.publicKey)) === null) {
        const issuerCash = cashAccount(paymentMint.publicKey, admin.publicKey);
        const paymentMinted = await send(
          connection,
          admin,
          [
            SystemProgram.createAccount({
              fromPubkey: admin.publicKey,
              newAccountPubkey: paymentMint.publicKey,
              lamports: await connection.getMinimumBalanceForRentExemption(MINT_SIZE),
              space: MINT_SIZE,
              programId: TOKEN_PROGRAM_ID,
            }),
            createInitializeMint2Instruction(paymentMint.publicKey, 0, admin.publicKey, null, TOKEN_PROGRAM_ID),
            createAssociatedTokenAccountInstruction(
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
        sent("create payment mint", paymentMinted);
        await pace();
      }
      const settled = await program.methods
        .initSettlement(new BN(activeBondId), new BN(FACE_VALUE), new BN(clock + DEMO_MATURITY_SECONDS))
        .accounts({
          admin: admin.publicKey,
          bond,
          settlement,
          paymentMint: paymentMint.publicKey,
          vault: cashAccount(paymentMint.publicKey, bond),
          paymentTokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      sent("init_settlement", settled);
    }
  } catch (err) {
    const notice = "이 단계에서 멈췄습니다. 같은 버튼을 다시 누르면 끝난 거래는 건너뛰고 이어갑니다.";
    const detail = publicRpcError(err);
    if (detail.startsWith(notice) || detail.includes("Demo funder")) {
      throw err instanceof Error ? err : new Error(detail);
    }
    throw new Error(`${notice}\n${detail}`);
  }
  return bond.toBase58();
}

export async function submitReport(
  connection: Connection,
  kind: DemoReportKind,
  report?: TxReport,
): Promise<string> {
  const program = client(connection);
  const admin = demoAdmin();
  const view = await requireDemo(connection);
  // A misreport signs the met number over the miss document's commitment.
  const parts = demoReportParts(kind);
  const attained = parts.number === "met" ? MET_ATTAINED_SCALED : MISS_ATTAINED_SCALED;
  const rating = parts.number === "met" ? MET_RATING : MISS_RATING;
  const commitment = await demoDataCommitment(parts.document, view.periodIndex);
  const bond = new PublicKey(view.bond);
  const verifier = demoVerifier();
  // Replacing a filled on-time slot needs the verifier as the `payer` signer
  // (OnTimeReplaceNotVerifier). The admin still pays the transaction fee.
  const replacing =
    view.clock <= view.reportDeadline &&
    view.onTime !== null &&
    view.onTime.verifier === verifier.publicKey.toBase58();
  // The disclosure goes into the private channel first. The signed message
  // names that channel transaction.
  const posted = await postDisclosure({
    client: channelClient(),
    verifier,
    disclosure: {
      bond: bond.toBase58(),
      periodIndex: view.periodIndex,
      // The committed document, so a misreport discloses the miss document.
      document: demoDocument(parts.document, view.periodIndex),
      salt: parseSalt(DEMO_SALT_HEX),
    },
  });
  report?.({
    label: "memo (disclosure)",
    signature: posted.signatureBase58,
    layer: "channel",
  });
  const message = encodeKpiMessage({
    bond,
    vesselImo: VESSEL_IMO,
    periodIndex: view.periodIndex,
    attainedScaled: attained,
    rating,
    dataCommitment: commitment,
    channelSignature: posted.signature,
  });
  const ed25519 = Ed25519Program.createInstructionWithPrivateKey({
    privateKey: verifier.secretKey,
    message,
  });
  const submitIx = await program.methods
    .submitKpiReport(
      new BN(VESSEL_IMO),
      new BN(view.periodIndex),
      new BN(attained),
      rating,
      Array.from(commitment),
      Array.from(posted.signature),
    )
    .accounts({
      payer: replacing ? verifier.publicKey : admin.publicKey,
      bond,
      period: periodPda(program.programId, bond, view.periodIndex),
      verifierRecord: verifierPda(program.programId, bond, verifier.publicKey),
      kpiReport: kpiPda(program.programId, bond, view.periodIndex),
      ixSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return send(connection, admin, [ed25519, submitIx], replacing ? [verifier] : []);
}

export async function crankPeriod(connection: Connection): Promise<string> {
  const program = client(connection);
  const admin = demoAdmin();
  const clock = await readClock(connection);
  const view = await requireDemo(connection);
  if (!crankAllowed(clock, view.reportDeadline, view.outcome)) {
    throw new Error(
      `crank refused: clock ${clock} has not passed report_deadline ${view.reportDeadline}`,
    );
  }
  const bond = new PublicKey(view.bond);
  return program.methods
    .crankPeriod(new BN(activeBondId), new BN(view.periodIndex))
    .accounts({
      payer: admin.publicKey,
      bond,
      period: periodPda(program.programId, bond, view.periodIndex),
      kpiReport: kpiPda(program.programId, bond, view.periodIndex),
      mint: new PublicKey(view.mint),
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      audit: auditPda(program.programId, bond, view.periodIndex),
    })
    .rpc();
}

/**
 * The auditor's verdict on the on-time report of the period on screen. The
 * demo auditor signs it; the demo admin pays the fee and the account's rent.
 */
export async function submitAudit(
  connection: Connection,
  verdict: "match" | "mismatch",
  recomputedScaled: number,
): Promise<string> {
  const program = client(connection);
  const admin = demoAdmin();
  const auditor = demoAuditor();
  const view = await requireDemo(connection);
  const bond = new PublicKey(view.bond);
  const instruction = await program.methods
    .submitAudit(
      new BN(activeBondId),
      new BN(view.periodIndex),
      verdict === "match" ? AUDIT_VERDICT_MATCH : AUDIT_VERDICT_MISMATCH,
      new BN(recomputedScaled),
    )
    .accounts({
      payer: admin.publicKey,
      auditor: auditor.publicKey,
      bond,
      period: periodPda(program.programId, bond, view.periodIndex),
      kpiReport: kpiPda(program.programId, bond, view.periodIndex),
      audit: auditPda(program.programId, bond, view.periodIndex),
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return send(connection, admin, [instruction], [auditor]);
}

/**
 * The resolver's ruling on a mismatch verdict: uphold it, and the period is a
 * miss, or overturn it, and the reported figure decides. The demo resolver signs.
 */
export async function resolveAudit(connection: Connection, uphold: boolean): Promise<string> {
  const program = client(connection);
  const admin = demoAdmin();
  const resolver = demoResolver();
  const view = await requireDemo(connection);
  const bond = new PublicKey(view.bond);
  const instruction = await program.methods
    .resolveAudit(new BN(activeBondId), new BN(view.periodIndex), uphold)
    .accounts({
      resolver: resolver.publicKey,
      bond,
      period: periodPda(program.programId, bond, view.periodIndex),
      kpiReport: kpiPda(program.programId, bond, view.periodIndex),
      audit: auditPda(program.programId, bond, view.periodIndex),
    })
    .instruction();
  return send(connection, admin, [instruction], [resolver]);
}

export async function openNextPeriod(connection: Connection): Promise<string> {
  const program = client(connection);
  const admin = demoAdmin();
  const view = await requireDemo(connection);
  const clock = await readClock(connection);
  const { start, end, deadline } = windowFrom(clock);
  const bond = new PublicKey(view.bond);
  const nextIndex = view.periodIndex + 1;
  return program.methods
    .openNextPeriod(
      new BN(activeBondId),
      new BN(nextIndex),
      new BN(start),
      new BN(end),
      new BN(deadline),
      new BN(TARGET_SCALED),
    )
    .accounts({
      admin: admin.publicKey,
      bond,
      previousPeriod: periodPda(program.programId, bond, view.periodIndex),
      period: periodPda(program.programId, bond, nextIndex),
      systemProgram: SystemProgram.programId,
    })
    .rpc();
}

/**
 * Pay the lowest unpaid cranked period. `pay_coupon` pays every holder in one
 * instruction, at the rate that crank wrote. The demo has one holder with
 * units: the demo investor. The investor does not sign.
 */
export async function payCoupon(connection: Connection): Promise<string> {
  const program = client(connection);
  const admin = demoAdmin();
  const view = await requireDemo(connection);
  const settlement = requireSettlement(view);
  const index = settlement.couponDue;
  if (index === null) {
    throw new Error("no cranked period is waiting for a coupon");
  }
  const paymentMint = new PublicKey(settlement.paymentMint);
  const investor = demoInvestor().publicKey;
  const investorCash = cashAccount(paymentMint, investor);
  return send(connection, admin, [
    // `pay_coupon` pays into an account that already exists.
    createAssociatedTokenAccountIdempotentInstruction(
      admin.publicKey,
      investorCash,
      investor,
      paymentMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    await couponInstruction(program, view, settlement, index),
  ]);
}

function couponInstruction(
  program: SlbProgram,
  view: DemoView,
  settlement: SettlementView,
  index: number,
): Promise<TransactionInstruction> {
  const admin = demoAdmin().publicKey;
  const bond = new PublicKey(view.bond);
  const bondMint = new PublicKey(view.mint);
  const paymentMint = new PublicKey(settlement.paymentMint);
  const investor = demoInvestor().publicKey;
  return program.methods
    .payCoupon(new BN(activeBondId), new BN(index))
    .accounts({
      admin,
      bond,
      settlement: settlementPda(program.programId, bond),
      period: periodPda(program.programId, bond, index),
      coupon: couponPda(program.programId, bond, index),
      bondMint,
      paymentMint,
      adminPayment: cashAccount(paymentMint, admin),
      paymentTokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .remainingAccounts([
      { pubkey: tokenAccount(bondMint, investor), isSigner: false, isWritable: false },
      { pubkey: cashAccount(paymentMint, investor), isSigner: false, isWritable: true },
    ])
    .instruction();
}

/**
 * Close and pay every quarter that tests nothing, in order, one transaction
 * per quarter, until the next quarter is the observation quarter or the
 * schedule is done. The observation quarter is opened with a live report
 * window and left open: the report, the audit and the crank are its own steps.
 * After its crank, this pays it and runs the remaining quarters.
 *
 * Safe to call again after a failure: it reads the chain and goes on from there.
 */
export async function payQuarters(connection: Connection, report?: TxReport): Promise<string> {
  const program = client(connection);
  const admin = demoAdmin();
  let last = "";
  for (;;) {
    const view = await requireDemo(connection);
    const settlement = requireSettlement(view);
    const schedule = view.schedule;
    if (schedule === null) {
      throw new Error("this bond has no coupon schedule");
    }
    const bond = new PublicKey(view.bond);
    const current = view.periodIndex;
    const open = view.outcome === OUTCOME_OPEN;
    const paid = settlement.coupons.length;
    const instructions: TransactionInstruction[] = [];
    const names: string[] = [];

    if (open && current === schedule.observationPeriod) {
      break;
    }
    const investorCash = cashAccount(new PublicKey(settlement.paymentMint), demoInvestor().publicKey);
    if ((await connection.getAccountInfo(investorCash)) === null) {
      // `pay_coupon` pays into an account that already exists.
      instructions.push(
        createAssociatedTokenAccountIdempotentInstruction(
          admin.publicKey,
          investorCash,
          demoInvestor().publicKey,
          new PublicKey(settlement.paymentMint),
          TOKEN_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        ),
      );
    }
    let acted = current;
    if (paid < current) {
      // An earlier quarter is closed and unpaid. Coupons go in order.
      acted = paid;
      instructions.push(await couponInstruction(program, view, settlement, paid));
      names.push("pay_coupon");
    } else {
      if (open) {
        instructions.push(
          await program.methods
            .crankPeriod(new BN(activeBondId), new BN(current))
            .accounts({
              payer: admin.publicKey,
              bond,
              period: periodPda(program.programId, bond, current),
              kpiReport: kpiPda(program.programId, bond, current),
              mint: new PublicKey(view.mint),
              tokenProgram: TOKEN_2022_PROGRAM_ID,
              audit: auditPda(program.programId, bond, current),
            })
            .instruction(),
        );
        names.push("crank_period");
      }
      if (paid === current) {
        instructions.push(await couponInstruction(program, view, settlement, current));
        names.push("pay_coupon");
      }
      const next = current + 1;
      if (next < schedule.totalPeriods) {
        const clock = await readClock(connection);
        const window = next === schedule.observationPeriod ? windowFrom(clock) : pastWindow(clock);
        instructions.push(
          await program.methods
            .openNextPeriod(
              new BN(activeBondId),
              new BN(next),
              new BN(window.start),
              new BN(window.end),
              new BN(window.deadline),
              new BN(TARGET_SCALED),
            )
            .accounts({
              admin: admin.publicKey,
              bond,
              previousPeriod: periodPda(program.programId, bond, current),
              period: periodPda(program.programId, bond, next),
              systemProgram: SystemProgram.programId,
            })
            .instruction(),
        );
        names.push("open_next_period");
      }
    }
    if (names.length === 0) {
      // Every quarter is closed and paid.
      break;
    }
    last = await send(connection, admin, instructions);
    report?.({ label: names.join(" + "), signature: last, layer: "l1", actsOn: acted });
    await pace();
  }
  return last;
}

/**
 * At maturity: the admin funds the principal (when the vault is short), and
 * the investor burns every unit for its face value. One transaction, signed
 * by both demo keys.
 */
export async function redeemPrincipal(connection: Connection, report?: TxReport): Promise<string> {
  const program = client(connection);
  const admin = demoAdmin();
  const investor = demoInvestor();
  const view = await requireDemo(connection);
  const settlement = requireSettlement(view);
  if (!settlement.matured) {
    throw new Error(`redeem refused: clock ${view.clock} is before maturity ${settlement.maturity}`);
  }
  const bond = new PublicKey(view.bond);
  const bondMint = new PublicKey(view.mint);
  const paymentMint = new PublicKey(settlement.paymentMint);
  const vault = cashAccount(paymentMint, bond);
  const owed = settlement.faceValue * Number(view.investor.amount);
  const instructions: TransactionInstruction[] = [];
  const funds = settlement.principalFunded - settlement.principalPaid < owed;
  if (funds) {
    instructions.push(
      await program.methods
        .fundPrincipal(new BN(activeBondId))
        .accounts({
          admin: admin.publicKey,
          bond,
          settlement: settlementPda(program.programId, bond),
          bondMint,
          paymentMint,
          adminPayment: cashAccount(paymentMint, admin.publicKey),
          vault,
          paymentTokenProgram: TOKEN_PROGRAM_ID,
        })
        .instruction(),
    );
  }
  instructions.push(
    await program.methods
      .redeemPrincipal(new BN(activeBondId))
      .accounts({
        investor: investor.publicKey,
        bond,
        settlement: settlementPda(program.programId, bond),
        // The first period whose coupon is not paid. It may not exist yet.
        nextCouponPeriod: periodPda(program.programId, bond, settlement.coupons.length),
        bondMint,
        investorBondToken: tokenAccount(bondMint, investor.publicKey),
        paymentMint,
        investorPayment: cashAccount(paymentMint, investor.publicKey),
        vault,
        bondTokenProgram: TOKEN_2022_PROGRAM_ID,
        paymentTokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction(),
  );
  const signature = await send(connection, admin, instructions, [investor]);
  report?.({ label: funds ? "fund_principal + redeem_principal" : "redeem_principal", signature, layer: "l1" });
  return signature;
}

export function errorText(err: unknown): string {
  return publicRpcError(err);
}

function seedKey(label: string): Keypair {
  const seed = new Uint8Array(32);
  const encoded = new TextEncoder().encode(label);
  if (encoded.length > 32) {
    throw new Error("demo seed label is longer than 32 bytes");
  }
  seed.set(encoded);
  return Keypair.fromSeed(seed);
}

type VisitorRole = "admin" | "investor" | "outsider" | "auditor" | "resolver" | "verifier";

interface VisitorSecrets {
  admin: number[];
  investor: number[];
  outsider: number[];
  auditor: number[];
  resolver: number[];
  verifier: number[];
}

let memoryVisitor: VisitorSecrets | null = null;

function visitorKey(role: VisitorRole): Keypair {
  const secrets = visitorSecrets();
  return Keypair.fromSecretKey(Uint8Array.from(secrets[role]));
}

function visitorSecrets(): VisitorSecrets {
  if (memoryVisitor !== null) {
    return memoryVisitor;
  }
  const stored = readVisitor();
  if (stored !== null) {
    memoryVisitor = stored;
    return stored;
  }
  const created: VisitorSecrets = {
    admin: Array.from(Keypair.generate().secretKey),
    investor: Array.from(Keypair.generate().secretKey),
    outsider: Array.from(Keypair.generate().secretKey),
    auditor: Array.from(Keypair.generate().secretKey),
    resolver: Array.from(Keypair.generate().secretKey),
    verifier: Array.from(Keypair.generate().secretKey),
  };
  memoryVisitor = created;
  writeVisitor(created);
  return created;
}

function readVisitor(): VisitorSecrets | null {
  try {
    const raw = window.sessionStorage.getItem(VISITOR_STORE);
    if (raw === null) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<VisitorSecrets>;
    const roles: VisitorRole[] = ["admin", "investor", "outsider", "auditor", "resolver", "verifier"];
    for (const role of roles) {
      const secret = parsed[role];
      if (!Array.isArray(secret) || secret.length !== 64) {
        return null;
      }
    }
    return parsed as VisitorSecrets;
  } catch {
    return null;
  }
}

function writeVisitor(secrets: VisitorSecrets): void {
  try {
    window.sessionStorage.setItem(VISITOR_STORE, JSON.stringify(secrets));
  } catch {
    // The tab still has `memoryVisitor`. A reload will mint another visit.
  }
}

function demoFunder(): Keypair {
  const raw = import.meta.env.VITE_DEMO_FUNDER_KEYPAIR;
  if (raw === undefined || raw.trim() === "") {
    throw new Error(
      `This devnet build has no funder key. Set the ${FUNDER_SECRET_NAME} secret and rebuild. See docs/DEMO_PAGES.md.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${FUNDER_SECRET_NAME} must be a JSON array of 64 bytes, the solana-keygen file.`);
  }
  if (!Array.isArray(parsed) || parsed.length !== 64 || parsed.some((byte) => typeof byte !== "number")) {
    throw new Error(`${FUNDER_SECRET_NAME} must be a JSON array of 64 bytes, the solana-keygen file.`);
  }
  return Keypair.fromSecretKey(Uint8Array.from(parsed));
}

/**
 * Top up `pubkey` from the pre-funded demo wallet. Two visitors get two
 * keys, so they do not share a bond. The secret is a build-time env value
 * and is never written here.
 */
async function fundFromDemoWallet(connection: Connection, pubkey: PublicKey, target: number): Promise<void> {
  const funder = demoFunder();
  let balance = await connection.getBalance(pubkey);
  if (balance >= target) {
    clearFundSig(funder.publicKey, pubkey);
    return;
  }
  const prior = readFundSig(funder.publicKey, pubkey);
  if (prior !== null) {
    const outcome = await signatureOutcome(connection, prior);
    if (outcome === "landed") {
      // The transfer is on chain. Read again so rent already spent can still be topped up,
      // and so a stale balance from before this signature does not send the same lamports twice.
      clearFundSig(funder.publicKey, pubkey);
      balance = await connection.getBalance(pubkey);
      if (balance >= target) {
        return;
      }
    } else if (!maySignFreshBlockhash(outcome)) {
      throw new Error("previous funding transfer is still unconfirmed");
    }
  }
  const lamports = target - balance;
  const funderBalance = await connection.getBalance(funder.publicKey);
  if (funderBalance < lamports + 10_000) {
    throw new Error(
      `Demo funder ${funder.publicKey.toBase58()} has ${funderBalance} lamports and this visit needs ${lamports}. Send devnet SOL to that address. The key is ${FUNDER_SECRET_NAME}.`,
    );
  }
  // One transfer. `send` retries the same signed bytes and only signs a new
  // blockhash after the previous signature is known not to have landed.
  try {
    const signature = await send(connection, funder, [
      SystemProgram.transfer({
        fromPubkey: funder.publicKey,
        toPubkey: pubkey,
        lamports,
      }),
    ]);
    rememberFundSig(funder.publicKey, pubkey, signature);
  } catch (err) {
    const signature = attemptedSignatureOf(err);
    if (signature !== null) {
      rememberFundSig(funder.publicKey, pubkey, signature);
    }
    throw err;
  }
}

function client(connection: Connection): SlbProgram {
  const provider = new AnchorProvider(connection, new Wallet(demoAdmin()), {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return new Program(idl as Idl, provider) as unknown as SlbProgram;
}

export function demoConnection(): Connection {
  return resilientConnection(demoRpcUrls());
}

async function requireDemo(connection: Connection): Promise<DemoView> {
  const view = await loadDemo(connection);
  if (view === null) {
    throw new Error("demo bond is not on this validator yet");
  }
  return view;
}

function requireSettlement(view: DemoView): SettlementView {
  if (view.settlement === null) {
    throw new Error("this bond has no settlement account");
  }
  return view.settlement;
}

interface SettlementContext {
  periodIndex: number;
  outcome: number;
  couponRateBps: number;
  couponsPerYear: number;
  clock: number;
  investor: PublicKey;
  investorUnits: number;
}

async function readSettlement(
  connection: Connection,
  program: SlbProgram,
  bond: PublicKey,
  context: SettlementContext,
): Promise<SettlementView | null> {
  const address = settlementPda(program.programId, bond);
  if ((await connection.getAccountInfo(address)) === null) {
    return null;
  }
  const account = await program.account.settlement.fetch(address);
  const faceValue = account.faceValue.toNumber();
  const maturity = account.maturityTs.toNumber();
  const currentCranked = context.outcome !== OUTCOME_OPEN;
  const lastCranked = currentCranked ? context.periodIndex : context.periodIndex - 1;

  // Coupons are paid in period order, so the first `coupons_paid` periods are the paid ones.
  const couponsPaid = account.couponsPaid.toNumber();
  const coupons: CouponBeat[] = await Promise.all(
    Array.from({ length: couponsPaid }, async (_, index) => {
      const stored = await program.account.couponPayment.fetch(couponPda(program.programId, bond, index));
      return {
        periodIndex: index,
        rateBps: stored.rateBps,
        perUnit: stored.perUnit.toNumber(),
        amount: stored.amount.toNumber(),
      };
    }),
  );
  // An investor with no units is owed nothing, so the page asks for no coupon.
  const couponDue = couponsPaid <= lastCranked && context.investorUnits > 0 ? couponsPaid : null;

  let couponDueAmount: number | null = null;
  if (couponDue !== null) {
    const rate =
      couponDue === context.periodIndex
        ? context.couponRateBps
        : (await program.account.period.fetch(periodPda(program.programId, bond, couponDue))).couponRateBps;
    couponDueAmount = couponPerUnit(faceValue, rate, context.couponsPerYear) * context.investorUnits;
  }

  const principalFunded = account.principalFunded.toNumber();
  const principalPaid = account.principalPaid.toNumber();
  const matured = context.clock >= maturity;
  const redeemed = principalPaid > 0 && context.investorUnits === 0;
  return {
    paymentMint: account.paymentMint.toBase58(),
    faceValue,
    maturity,
    matured,
    investorCash: await readCash(connection, cashAccount(account.paymentMint, context.investor)),
    vaultCash: await readCash(connection, account.vault),
    principalFunded,
    principalPaid,
    coupons,
    couponDue,
    couponDueAmount,
    currentCouponPaid:
      currentCranked && coupons.some((coupon) => coupon.periodIndex === context.periodIndex),
    redeemable: matured && currentCranked && couponDue === null && context.investorUnits > 0,
    redeemed,
  };
}

async function readCash(connection: Connection, address: PublicKey): Promise<number> {
  if ((await connection.getAccountInfo(address)) === null) {
    return 0;
  }
  return Number((await getAccount(connection, address, "confirmed", TOKEN_PROGRAM_ID)).amount);
}

/** A window that is already over, for a quarter that tests nothing and closes at once. */
function pastWindow(clock: number): { start: number; end: number; deadline: number } {
  return { start: clock - 300, end: clock - 200, deadline: clock - 100 };
}

function windowFrom(clock: number): { start: number; end: number; deadline: number } {
  return {
    start: clock - 60,
    end: clock + DEMO_WINDOW_SECONDS,
    deadline: clock + DEMO_WINDOW_SECONDS,
  };
}

async function readMintRate(connection: Connection, mint: PublicKey): Promise<number> {
  const info = await connection.getAccountInfo(mint);
  if (info === null) {
    throw new Error("mint account missing");
  }
  const state = unpackMint(mint, info, TOKEN_2022_PROGRAM_ID);
  const interest = getInterestBearingMintConfigState(state);
  if (interest === null) {
    throw new Error("interest-bearing extension missing");
  }
  return interest.currentRate;
}

async function readAudit(
  connection: Connection,
  program: SlbProgram,
  address: PublicKey,
  kpi: KpiAccount | null,
): Promise<AuditView | null> {
  if ((await connection.getAccountInfo(address)) === null) {
    return null;
  }
  const audit = await program.account.audit.fetch(address);
  return {
    periodIndex: audit.periodIndex.toNumber(),
    verdict: audit.verdict === AUDIT_VERDICT_MATCH ? "match" : "mismatch",
    resolution:
      audit.resolution === AUDIT_UPHELD ? "upheld" : audit.resolution === AUDIT_OVERTURNED ? "overturned" : "none",
    fresh: kpi !== null && kpi.onTimePresent && kpi.onTimeRevision === audit.reportRevision,
    reportedScaled: audit.reportedAttainedScaled.toNumber(),
    recomputedScaled: audit.recomputedAttainedScaled.toNumber(),
    auditor: audit.auditor.toBase58(),
    submittedAt: audit.submittedAt.toNumber(),
    resolvedAt: audit.resolvedAt.toNumber(),
  };
}

async function readKpi(
  connection: Connection,
  program: SlbProgram,
  kpi: PublicKey,
): Promise<KpiAccount | null> {
  const info = await connection.getAccountInfo(kpi);
  if (info === null) {
    return null;
  }
  return program.account.kpiReport.fetch(kpi);
}

function slotFrom(kpi: KpiAccount, which: "onTime" | "late"): ReportSlot {
  const attained = which === "onTime" ? kpi.onTimeAttainedScaled : kpi.lateAttainedScaled;
  const rating = which === "onTime" ? kpi.onTimeRating : kpi.lateRating;
  const verifier = which === "onTime" ? kpi.onTimeVerifier : kpi.lateVerifier;
  const submittedAt = which === "onTime" ? kpi.onTimeSubmittedAt : kpi.lateSubmittedAt;
  const commitment = which === "onTime" ? kpi.onTimeCommitment : kpi.lateCommitment;
  const channel = which === "onTime" ? kpi.onTimeChannelSignature : kpi.lateChannelSignature;
  return {
    attainedLabel: formatKpi(attained.toNumber()),
    attainedScaled: attained.toNumber(),
    ratingLetter: RATING_LETTERS[rating] ?? String(rating),
    verifier: verifier.toBase58(),
    submittedAt: submittedAt.toNumber(),
    commitmentHex: Buffer.from(commitment).toString("hex"),
    channelSignatureHex: Buffer.from(channel).toString("hex"),
  };
}

async function readWallet(
  connection: Connection,
  mint: PublicKey,
  owner: PublicKey,
): Promise<WalletBeat> {
  const address = tokenAccount(mint, owner);
  const info = await connection.getAccountInfo(address);
  if (info === null) {
    return { pubkey: owner.toBase58(), exists: false, amount: "0", frozen: false };
  }
  const account = await getAccount(connection, address, "confirmed", TOKEN_2022_PROGRAM_ID);
  return {
    pubkey: owner.toBase58(),
    exists: true,
    amount: account.amount.toString(),
    frozen: account.isFrozen,
  };
}

async function airdrop(connection: Connection, pubkey: PublicKey): Promise<void> {
  const signature = await connection.requestAirdrop(pubkey, 2_000_000_000);
  const latest = await connection.getLatestBlockhash();
  await connection.confirmTransaction({
    signature,
    blockhash: latest.blockhash,
    lastValidBlockHeight: latest.lastValidBlockHeight,
  });
}

function pace(): Promise<void> {
  if (!isDevnetDemo()) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, STEP_PACE_MS);
  });
}

async function heldAmount(
  connection: Connection,
  address: PublicKey,
  programId: PublicKey,
): Promise<bigint | null> {
  if ((await connection.getAccountInfo(address)) === null) {
    return null;
  }
  return (await getAccount(connection, address, "confirmed", programId)).amount;
}

const FUND_SIG_PREFIX = "slb-demo-fund:";
const PAYMENT_MINT_PREFIX = "slb-demo-payment-mint:";

function browserStorage(): Storage | null {
  try {
    if (typeof sessionStorage === "undefined") {
      return null;
    }
    return sessionStorage;
  } catch {
    return null;
  }
}

function fundSigKey(from: PublicKey, to: PublicKey): string {
  return `${FUND_SIG_PREFIX}${from.toBase58()}:${to.toBase58()}`;
}

function readFundSig(from: PublicKey, to: PublicKey): string | null {
  const value = browserStorage()?.getItem(fundSigKey(from, to)) ?? null;
  return value === null || value === "" ? null : value;
}

function rememberFundSig(from: PublicKey, to: PublicKey, signature: string): void {
  browserStorage()?.setItem(fundSigKey(from, to), signature);
}

function clearFundSig(from: PublicKey, to: PublicKey): void {
  browserStorage()?.removeItem(fundSigKey(from, to));
}

/** The mint account signer for this bond. Reused after a refresh so a retry does not create a second mint. */
function paymentMintFor(bond: PublicKey): Keypair {
  const storage = browserStorage();
  const key = `${PAYMENT_MINT_PREFIX}${bond.toBase58()}`;
  if (storage === null) {
    return Keypair.generate();
  }
  const raw = storage.getItem(key);
  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length === 64 && parsed.every((byte) => typeof byte === "number")) {
        return Keypair.fromSecretKey(Uint8Array.from(parsed as number[]));
      }
    } catch {
      // Replace a corrupt entry below.
    }
  }
  const created = Keypair.generate();
  storage.setItem(key, JSON.stringify(Array.from(created.secretKey)));
  return created;
}

async function signatureOutcome(connection: Connection, signature: string): Promise<SignatureOutcome> {
  try {
    const found = await connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    });
    return judgeSignature(found.value[0]);
  } catch {
    return "unchecked";
  }
}

function noteAttempt(err: unknown, signature: string): void {
  if (!(err instanceof Error) || attemptedSignatureOf(err) !== null) {
    return;
  }
  (err as Error & { attemptedSignature?: string }).attemptedSignature = signature;
}

function attemptedSignatureOf(err: unknown): string | null {
  if (!(err instanceof Error)) {
    return null;
  }
  const signature = (err as Error & { attemptedSignature?: unknown }).attemptedSignature;
  return typeof signature === "string" && signature !== "" ? signature : null;
}

/** Landed: keep that signature. Unknown: do not sign again. Absent or rejected: a new blockhash is allowed. */
async function settledSignature(
  connection: Connection,
  signature: string,
  lastError: unknown,
): Promise<string | null> {
  const outcome = await signatureOutcome(connection, signature);
  if (outcome === "landed") {
    return signature;
  }
  if (!maySignFreshBlockhash(outcome)) {
    const error = lastError instanceof Error ? lastError : new Error("transaction status unknown after send");
    noteAttempt(error, signature);
    throw error;
  }
  return null;
}

async function send(
  connection: Connection,
  payer: Keypair,
  instructions: TransactionInstruction[],
  extraSigners: Keypair[] = [],
): Promise<string> {
  let previous: string | null = null;
  let lastError: unknown;
  // A second signature is a different transaction. It is built only after the
  // first signature is known to be absent or rejected, and that check is
  // repeated after the blockhash fetch, which itself retries for several seconds.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let signature: string | null = null;
    try {
      const latest = await connection.getLatestBlockhash("confirmed");
      if (previous !== null) {
        const kept = await settledSignature(connection, previous, lastError);
        if (kept !== null) {
          return kept;
        }
      }
      const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: latest.blockhash }).add(
        ...instructions,
      );
      tx.sign(payer, ...extraSigners);
      const signed = tx.signature;
      if (signed === null) {
        throw new Error("transaction was not signed");
      }
      signature = utils.bytes.bs58.encode(signed);
      const raw = tx.serialize();
      const sentSig: string =
        previous === null
          ? await connection.sendRawTransaction(raw, {
              skipPreflight: false,
              preflightCommitment: "confirmed",
            })
          : await sendRawChecking(connection, previous, raw, lastError);
      // The checker returns the first signature when that one landed while this one was waiting to be sent.
      if (sentSig === previous) {
        return sentSig;
      }
      previous = sentSig;
      const result = await connection.confirmTransaction(
        {
          signature: sentSig,
          blockhash: latest.blockhash,
          lastValidBlockHeight: latest.lastValidBlockHeight,
        },
        "confirmed",
      );
      if (result.value.err) {
        throw new Error(`transaction failed: ${JSON.stringify(result.value.err)}`);
      }
      return sentSig;
    } catch (err) {
      lastError = err;
      const watch: string | null = signature ?? previous;
      if (watch !== null) {
        noteAttempt(err, watch);
        const kept = await settledSignature(connection, watch, err);
        if (kept !== null) {
          return kept;
        }
        previous = watch;
      }
      if (attempt === 1 || watch === null) {
        if (err instanceof Error) {
          throw err;
        }
        const wrapped = new Error(publicRpcError(err));
        if (watch !== null) {
          noteAttempt(wrapped, watch);
        }
        throw wrapped;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error("transaction failed");
}

/**
 * Submit a second signature only while the first one stays absent or rejected.
 * Each endpoint try checks again, so a slow retry cannot overlap a signature that has since landed.
 * Returns the first signature when that one has landed.
 */
async function sendRawChecking(
  connection: Connection,
  previous: string,
  raw: Buffer,
  lastError: unknown,
): Promise<string> {
  const urls = demoRpcUrls();
  const options = { skipPreflight: false as const, preflightCommitment: "confirmed" as const };
  let last = lastError;
  for (let attempt = 0; attempt < RPC_SEND_ATTEMPTS; attempt += 1) {
    const kept = await settledSignature(connection, previous, last);
    if (kept !== null) {
      return kept;
    }
    try {
      const endpoint = new Connection(urls[attempt % urls.length], "confirmed");
      return await endpoint.sendRawTransaction(raw, options);
    } catch (err) {
      // The endpoint was built from the configured URL. Keep that URL out of the message.
      last = new Error(publicRpcError(err));
      if (attempt < RPC_SEND_ATTEMPTS - 1) {
        await new Promise((resolve) => {
          setTimeout(resolve, RPC_SEND_BACKOFF_MS[Math.min(attempt, RPC_SEND_BACKOFF_MS.length - 1)]);
        });
      }
    }
  }
  if (last instanceof Error) {
    throw last;
  }
  throw new Error(publicRpcError(last));
}

function bondPda(programId: PublicKey, admin: PublicKey, bondId: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bond"), admin.toBuffer(), new BN(bondId).toArrayLike(Buffer, "le", 8)],
    programId,
  )[0];
}

function mintPda(programId: PublicKey, bond: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("mint"), bond.toBuffer()], programId)[0];
}

function periodPda(programId: PublicKey, bond: PublicKey, index: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("period"), bond.toBuffer(), new BN(index).toArrayLike(Buffer, "le", 8)],
    programId,
  )[0];
}

function verifierPda(programId: PublicKey, bond: PublicKey, verifier: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("verifier"), bond.toBuffer(), verifier.toBuffer()],
    programId,
  )[0];
}

function kpiPda(programId: PublicKey, bond: PublicKey, index: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("kpi"), bond.toBuffer(), new BN(index).toArrayLike(Buffer, "le", 8)],
    programId,
  )[0];
}

function auditPda(programId: PublicKey, bond: PublicKey, index: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("audit"), bond.toBuffer(), new BN(index).toArrayLike(Buffer, "le", 8)],
    programId,
  )[0];
}

function kycPda(programId: PublicKey, bond: PublicKey, investor: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("kyc"), bond.toBuffer(), investor.toBuffer()],
    programId,
  )[0];
}

function settlementPda(programId: PublicKey, bond: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("settlement"), bond.toBuffer()], programId)[0];
}

function couponPda(programId: PublicKey, bond: PublicKey, index: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("coupon"), bond.toBuffer(), new BN(index).toArrayLike(Buffer, "le", 8)],
    programId,
  )[0];
}

/** Payment-token account. The owner may be the bond PDA, which is off-curve. */
function cashAccount(mint: PublicKey, owner: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, true, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
}

function tokenAccount(mint: PublicKey, owner: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(
    mint,
    owner,
    false,
    TOKEN_2022_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
}
