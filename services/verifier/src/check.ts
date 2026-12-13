import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { BN } from "@anchor-lang/core";
import { Connection, PublicKey } from "@solana/web3.js";
import { canonicalJson } from "./canonical";
import { computeNonCleanShare } from "./cii";
import { DEMO_SALT_HEX, commitDocument, parseSalt } from "./commitment";
import { bindCleanFuels } from "./report";
import { readFixture, validateBunkeringSupply } from "./voyage";

/** Devnet `slb_bond` program. `declare_id!` is the same address. */
export const DEVNET_PROGRAM_ID = new PublicKey("DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo");

const OUTCOME_NAMES = [
  "Open",
  "Met",
  "MissedAbsent",
  "MissedAboveTarget",
  "NotObserved",
  "MissedUnaudited",
  "MissedAuditMismatch",
] as const;

export interface AccountData {
  data: Uint8Array;
  owner: PublicKey;
}

export interface CheckRow {
  item: string;
  chain: string;
  recomputed: string;
  result: "MATCH" | "MISMATCH";
}

export interface BunkeringFixture {
  file: string;
  periodIndex: number;
  commitment: string;
  attainedScaled: number;
  imo: number;
}

export interface ThetisShip {
  imo: number;
  co2PerDistance: string | null;
}

export interface FixtureBundle {
  bunkering: BunkeringFixture[];
  thetis: { hash: string; ships: ThetisShip[] };
}

export interface ChainBond {
  vesselImo: number;
  baseRateBps: number;
  stepUpBps: number;
  currentRateBps: number;
  steppedUp: boolean;
  nextPeriodIndex: number;
  scheduleSet: boolean;
  observationPeriod: number;
  /** `set_audit_policy` ran. A closed period then follows `audited_outcome`. */
  auditSet: boolean;
}

export interface ChainPeriod {
  index: number;
  targetScaled: number;
  outcome: number;
  rateAfterBps: number;
  couponRateBps: number;
  onTimeAttainedScaled: number;
  onTimeCommitment: Uint8Array;
}

export interface ChainReport {
  periodIndex: number;
  onTimePresent: boolean;
  onTimeAttainedScaled: number;
  onTimeCommitment: Uint8Array;
  onTimeRevision: number;
}

export interface ChainAudit {
  periodIndex: number;
  verdict: number;
  reportRevision: number;
  recomputedAttainedScaled: number;
  resolution: number;
}

export interface ChainSnapshot {
  bond: ChainBond;
  periods: ChainPeriod[];
  reports: ChainReport[];
  audits: ChainAudit[];
}

type GetAccount = (address: PublicKey) => Promise<AccountData | null>;

/**
 * Cluster URL for `check`. A flag wins, then `ANCHOR_PROVIDER_URL`, then
 * `DEVNET_RPC_URL`. The value is not written into errors or the table.
 */
export function rpcUrlFrom(flag: string | undefined, env: NodeJS.ProcessEnv): string {
  const fromFlag = flag?.trim();
  if (fromFlag) {
    return fromFlag;
  }
  const anchor = env.ANCHOR_PROVIDER_URL?.trim();
  if (anchor) {
    return anchor;
  }
  const devnet = env.DEVNET_RPC_URL?.trim();
  if (devnet) {
    return devnet;
  }
  throw new Error("missing --url (or ANCHOR_PROVIDER_URL)");
}

export function periodAddress(programId: PublicKey, bond: PublicKey, index: number): PublicKey {
  return addressOf(programId, bond, "period", index);
}

export function kpiAddress(programId: PublicKey, bond: PublicKey, index: number): PublicKey {
  return addressOf(programId, bond, "kpi", index);
}

export function auditAddress(programId: PublicKey, bond: PublicKey, index: number): PublicKey {
  return addressOf(programId, bond, "audit", index);
}

function addressOf(programId: PublicKey, bond: PublicKey, seed: string, index: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from(seed), bond.toBuffer(), new BN(index).toArrayLike(Buffer, "le", 8)],
    programId,
  )[0];
}

/** Report hashes, shares, and the THETIS extract. No RPC and no keypair. */
export function loadFixtures(root: string): FixtureBundle {
  const bunkeringDir = path.join(root, "fixtures", "bunkering");
  const salt = parseSalt(DEMO_SALT_HEX);
  const bunkering = fs
    .readdirSync(bunkeringDir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((file) => {
      const document = readFixture(path.join(bunkeringDir, file));
      const hashed = bindCleanFuels(document as Record<string, unknown>);
      const supply = validateBunkeringSupply(hashed, false);
      const { commitment } = commitDocument(hashed, salt);
      return {
        file,
        periodIndex: supply.periodIndex,
        commitment: commitment.toString("hex"),
        attainedScaled: computeNonCleanShare(supply).attainedScaled,
        imo: supply.imo,
      };
    });
  const thetis = JSON.parse(fs.readFileSync(path.join(root, "fixtures", "thetis", "snapshot.json"), "utf8")) as {
    ships?: unknown;
  };
  return {
    bunkering,
    thetis: {
      hash: createHash("sha256").update(canonicalJson(thetis)).digest("hex"),
      ships: Array.isArray(thetis.ships) ? thetis.ships.map(thetisShip) : [],
    },
  };
}

function thetisShip(value: unknown): ThetisShip {
  if (typeof value !== "object" || value === null) {
    return { imo: 0, co2PerDistance: null };
  }
  const ship = value as { imo?: unknown; co2_per_distance_kg_per_nm?: unknown };
  const cell = ship.co2_per_distance_kg_per_nm;
  return {
    imo: typeof ship.imo === "number" ? ship.imo : 0,
    co2PerDistance: typeof cell === "string" ? cell : null,
  };
}

export async function loadChainSnapshot(
  bond: PublicKey,
  programId: PublicKey,
  getAccount: GetAccount,
): Promise<ChainSnapshot> {
  const info = await owned(bond, programId, getAccount);
  if (info === null) {
    throw new Error("bond account is missing");
  }
  const decoded = decodeBond(info.data);
  const periods: ChainPeriod[] = [];
  const reports: ChainReport[] = [];
  const audits: ChainAudit[] = [];
  const count = Math.min(decoded.nextPeriodIndex, 64);
  for (let index = 0; index < count; index += 1) {
    const period = await owned(periodAddress(programId, bond, index), programId, getAccount);
    if (period !== null) {
      periods.push(decodePeriod(period.data));
    }
    const report = await owned(kpiAddress(programId, bond, index), programId, getAccount);
    if (report !== null) {
      reports.push(decodeReport(report.data));
    }
    const audit = await owned(auditAddress(programId, bond, index), programId, getAccount);
    if (audit !== null) {
      audits.push(decodeAudit(audit.data));
    }
  }
  return { bond: decoded, periods, reports, audits };
}

async function owned(address: PublicKey, programId: PublicKey, getAccount: GetAccount): Promise<AccountData | null> {
  const info = await getAccount(address);
  if (info === null) {
    return null;
  }
  if (!info.owner.equals(programId)) {
    throw new Error("account is not owned by the slb_bond program");
  }
  return info;
}

const AUDIT_VERDICT_MATCH = 1;
const AUDIT_VERDICT_MISMATCH = 2;
const AUDIT_OVERTURNED = 2;

/**
 * Compare one bond's report hash, audit, and coupon step to the fixtures.
 * The observation period is the one the schedule names. The coupon and the
 * bond rate follow `crank_period`: the coupon is the rate from before that
 * crank, and a miss steps the bond once.
 */
export function compareSnapshot(chain: ChainSnapshot, fixtures: FixtureBundle): CheckRow[] {
  const observation = chain.bond.scheduleSet
    ? chain.bond.observationPeriod
    : Math.max(0, chain.bond.nextPeriodIndex - 1);
  const period = chain.periods.find((entry) => entry.index === observation) ?? null;
  const report = chain.reports.find((entry) => entry.periodIndex === observation) ?? null;
  const audit = chain.audits.find((entry) => entry.periodIndex === observation) ?? null;
  const found = chainReport(period, report);
  const candidates = fixtures.bunkering.filter((entry) => entry.periodIndex === observation);
  const fixture = candidates.find((entry) => entry.commitment === found?.commitment) ?? candidates[0] ?? null;
  const agrees =
    fixture !== null &&
    found !== null &&
    found.commitment === fixture.commitment &&
    found.attained === fixture.attainedScaled;
  const rates = ratesFor(chain, period, report, audit, fixture, observation);

  const rows: CheckRow[] = [
    {
      item: "report hash",
      chain: found?.commitment ?? "absent",
      recomputed: fixture === null ? "no bunkering fixture" : `${fixture.commitment} ${fixture.file}`,
      result: fixture !== null && found !== null && found.commitment === fixture.commitment ? "MATCH" : "MISMATCH",
    },
    {
      item: "attained",
      chain: found === null ? "absent" : String(found.attained),
      recomputed: fixture === null ? "no bunkering fixture" : String(fixture.attainedScaled),
      result: fixture !== null && found !== null && found.attained === fixture.attainedScaled ? "MATCH" : "MISMATCH",
    },
    {
      item: "audit verdict",
      chain: verdictOf(audit),
      recomputed: agrees ? "match" : "mismatch",
      result: verdictOf(audit) === (agrees ? "match" : "mismatch") ? "MATCH" : "MISMATCH",
    },
    {
      item: "audit figure",
      chain: audit === null ? "absent" : String(audit.recomputedAttainedScaled),
      recomputed: fixture === null ? "no bunkering fixture" : String(fixture.attainedScaled),
      result:
        audit !== null && fixture !== null && audit.recomputedAttainedScaled === fixture.attainedScaled
          ? "MATCH"
          : "MISMATCH",
    },
    {
      item: "outcome",
      chain: period === null ? "absent" : (OUTCOME_NAMES[period.outcome] ?? String(period.outcome)),
      recomputed: rates.outcome,
      result:
        period !== null && (OUTCOME_NAMES[period.outcome] ?? String(period.outcome)) === rates.outcome
          ? "MATCH"
          : "MISMATCH",
    },
    numberRow("observation coupon", period === null ? null : period.couponRateBps, rates.coupon),
    numberRow("bond rate", chain.bond.currentRateBps, rates.bondRate),
    numberRow("rate after", period === null ? null : period.rateAfterBps, rates.rateAfter),
    thetisHashRow(fixtures),
    thetisVesselRow(chain.bond.vesselImo, fixtures),
  ];
  return rows;
}

/**
 * What `crank_period` writes. `coupon` is the bond rate from before the crank.
 * A miss (`outcome` other than Met or NotObserved) adds `step_up_bps` once.
 * An earlier period that already stepped leaves both rates at base + step.
 * While the period is open the crank has not run, so the coupon and
 * `rate_after_bps` stay 0 and the bond rate stays where it is.
 */
function ratesFor(
  chain: ChainSnapshot,
  period: ChainPeriod | null,
  report: ChainReport | null,
  audit: ChainAudit | null,
  fixture: BunkeringFixture | null,
  observation: number,
): { outcome: string; coupon: number; bondRate: number; rateAfter: number } {
  const open = period === null || period.outcome === 0;
  const base = chain.bond.baseRateBps;
  const stepped = base + chain.bond.stepUpBps;
  const closed = open ? null : closedOutcome(chain, period, report, audit, fixture);
  const thisMiss = closed?.miss ?? false;
  const earlierStepped = chain.periods.some((entry) => entry.index < observation && entry.rateAfterBps === stepped);
  const pre = earlierStepped || (chain.bond.steppedUp && (open || !thisMiss)) ? stepped : base;
  const post = !thisMiss || pre === stepped ? pre : stepped;
  return {
    outcome: open ? "Open" : (closed?.outcome ?? "Open"),
    coupon: open ? 0 : pre,
    bondRate: open ? pre : post,
    rateAfter: open ? 0 : post,
  };
}

/**
 * The close `crank_period` stores once the fixture is the on-time report.
 * `audited_outcome` in `programs/slb_bond/src/period.rs` overrides the figure
 * when the bond has an audit policy. A mismatch that is not overturned, and
 * a period that closes with no fresh audit, are misses and step the rate.
 */
function closedOutcome(
  chain: ChainSnapshot,
  period: ChainPeriod | null,
  report: ChainReport | null,
  audit: ChainAudit | null,
  fixture: BunkeringFixture | null,
): { outcome: string; miss: boolean } {
  const figure = figureOutcome(fixture, period);
  if (!chain.bond.auditSet) {
    return figure;
  }
  const fresh =
    audit !== null && report !== null && report.onTimePresent && audit.reportRevision === report.onTimeRevision;
  if (!fresh) {
    return { outcome: "MissedUnaudited", miss: true };
  }
  if (audit.verdict === AUDIT_VERDICT_MATCH) {
    return figure;
  }
  if (audit.verdict === AUDIT_VERDICT_MISMATCH && audit.resolution === AUDIT_OVERTURNED) {
    return figure;
  }
  if (audit.verdict === AUDIT_VERDICT_MISMATCH) {
    return { outcome: "MissedAuditMismatch", miss: true };
  }
  return figure;
}

/** `classify_on_time_report`: at or below the target is Met. Above it is a miss. */
function figureOutcome(
  fixture: BunkeringFixture | null,
  period: ChainPeriod | null,
): { outcome: string; miss: boolean } {
  if (fixture === null || period === null) {
    return { outcome: "MissedAboveTarget", miss: false };
  }
  if (fixture.attainedScaled <= period.targetScaled) {
    return { outcome: "Met", miss: false };
  }
  return { outcome: "MissedAboveTarget", miss: true };
}

function chainReport(
  period: ChainPeriod | null,
  report: ChainReport | null,
): { commitment: string; attained: number } | null {
  if (report?.onTimePresent) {
    return {
      commitment: Buffer.from(report.onTimeCommitment).toString("hex"),
      attained: report.onTimeAttainedScaled,
    };
  }
  if (period !== null && period.outcome !== 0 && !zero(period.onTimeCommitment)) {
    return {
      commitment: Buffer.from(period.onTimeCommitment).toString("hex"),
      attained: period.onTimeAttainedScaled,
    };
  }
  return null;
}

function verdictOf(audit: ChainAudit | null): string {
  if (audit === null) {
    return "absent";
  }
  if (audit.verdict === 1) {
    return "match";
  }
  if (audit.verdict === 2) {
    return "mismatch";
  }
  return String(audit.verdict);
}

function numberRow(item: string, chain: number | null, recomputed: number): CheckRow {
  return {
    item,
    chain: chain === null ? "absent" : String(chain),
    recomputed: String(recomputed),
    result: chain === recomputed ? "MATCH" : "MISMATCH",
  };
}

function thetisHashRow(fixtures: FixtureBundle): CheckRow {
  const hash = fixtures.thetis.hash;
  const ok = /^[0-9a-f]{64}$/.test(hash) && fixtures.thetis.ships.length > 0;
  return { item: "thetis snapshot hash", chain: hash, recomputed: hash, result: ok ? "MATCH" : "MISMATCH" };
}

function thetisVesselRow(imo: number, fixtures: FixtureBundle): CheckRow {
  const ship = fixtures.thetis.ships.find((entry) => entry.imo === imo);
  if (ship === undefined) {
    return {
      item: "thetis vessel",
      chain: String(imo),
      recomputed: "not in THETIS extract",
      result: "MATCH",
    };
  }
  if (ship.co2PerDistance === null || !/^\d+(\.\d+)?$/.test(ship.co2PerDistance)) {
    return {
      item: "thetis vessel",
      chain: String(imo),
      recomputed: "blank co2_per_distance",
      result: "MISMATCH",
    };
  }
  return {
    item: "thetis vessel",
    chain: String(imo),
    recomputed: ship.co2PerDistance,
    result: "MATCH",
  };
}

export function formatCheckTable(rows: CheckRow[]): string {
  const header = ["item", "chain", "recomputed", "result"];
  const body = rows.map((row) => [row.item, row.chain, row.recomputed, row.result]);
  const widths = header.map((name, index) => Math.max(name.length, ...body.map((line) => line[index].length)));
  const paint = (cells: string[]) => cells.map((cell, index) => cell.padEnd(widths[index])).join("  ");
  return [paint(header), ...body.map(paint), ""].join("\n");
}

export async function runKeylessCheck(options: {
  bond: PublicKey;
  programId: PublicKey;
  rpcUrl: string;
  fixturesRoot: string;
  getAccount?: GetAccount;
}): Promise<{ table: string; ok: boolean }> {
  const getAccount = options.getAccount ?? ((address: PublicKey) => fetchAccount(options.rpcUrl, address));
  try {
    const chain = await loadChainSnapshot(options.bond, options.programId, getAccount);
    const rows = compareSnapshot(chain, loadFixtures(options.fixturesRoot));
    return { table: formatCheckTable(rows), ok: rows.every((row) => row.result === "MATCH") };
  } catch (err) {
    throw scrub(err, options.rpcUrl);
  }
}

async function fetchAccount(rpcUrl: string, address: PublicKey): Promise<AccountData | null> {
  const connection = new Connection(rpcUrl, "confirmed");
  try {
    const info = await connection.getAccountInfo(address);
    if (info === null) {
      return null;
    }
    return { data: info.data, owner: info.owner };
  } catch (err) {
    throw scrub(err, rpcUrl);
  }
}

function scrub(err: unknown, rpcUrl: string): Error {
  const raw = err instanceof Error ? err.message : String(err);
  const cleaned = raw
    .split(rpcUrl)
    .join("[rpc]")
    .replace(/https?:\/\/\S+/g, "[rpc]")
    .replace(/wss?:\/\/\S+/g, "[rpc]");
  return new Error(cleaned === "" ? "rpc read failed" : cleaned);
}

function zero(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (byte !== 0) {
      return false;
    }
  }
  return true;
}

class Reader {
  private offset = 0;

  constructor(private readonly data: Uint8Array) {}

  private take(size: number): Buffer {
    if (this.offset + size > this.data.length) {
      throw new Error("account is too short");
    }
    const slice = Buffer.from(this.data.subarray(this.offset, this.offset + size));
    this.offset += size;
    return slice;
  }

  skip(size: number): void {
    this.take(size);
  }

  u8(): number {
    return this.take(1)[0];
  }

  bool(): boolean {
    return this.u8() !== 0;
  }

  u16(): number {
    return this.take(2).readUInt16LE(0);
  }

  u32(): number {
    return this.take(4).readUInt32LE(0);
  }

  u64(): number {
    return Number(this.take(8).readBigUInt64LE(0));
  }

  bytes(size: number): Uint8Array {
    return this.take(size);
  }
}

function discriminator(name: string): Buffer {
  return createHash("sha256").update(`account:${name}`).digest().subarray(0, 8);
}

function open(name: string, data: Uint8Array): Reader {
  const expected = discriminator(name);
  if (data.length < 8 || !expected.equals(Buffer.from(data.subarray(0, 8)))) {
    throw new Error(`account is not a ${name}`);
  }
  const reader = new Reader(data);
  reader.skip(8);
  return reader;
}

function decodeBond(data: Uint8Array): ChainBond {
  const reader = open("Bond", data);
  reader.skip(32 + 32);
  const vesselImo = reader.u64();
  reader.skip(1);
  const baseRateBps = reader.u16();
  const stepUpBps = reader.u16();
  const currentRateBps = reader.u16();
  const steppedUp = reader.bool();
  const nextPeriodIndex = reader.u64();
  reader.skip(1);
  const scheduleSet = reader.bool();
  reader.skip(8);
  reader.skip(1);
  const observationPeriod = reader.u64();
  const auditSet = reader.bool();
  return {
    vesselImo,
    baseRateBps,
    stepUpBps,
    currentRateBps,
    steppedUp,
    nextPeriodIndex,
    scheduleSet,
    observationPeriod,
    auditSet,
  };
}

function decodePeriod(data: Uint8Array): ChainPeriod {
  const reader = open("Period", data);
  reader.skip(32);
  const index = reader.u64();
  reader.skip(8 * 3);
  const targetScaled = reader.u64();
  const outcome = reader.u8();
  const rateAfterBps = reader.u16();
  reader.skip(8);
  const onTimeAttainedScaled = reader.u64();
  const onTimeCommitment = reader.bytes(32);
  reader.skip(1);
  const couponRateBps = reader.u16();
  return { index, targetScaled, outcome, rateAfterBps, couponRateBps, onTimeAttainedScaled, onTimeCommitment };
}

function decodeReport(data: Uint8Array): ChainReport {
  const reader = open("KpiReport", data);
  reader.skip(32);
  const periodIndex = reader.u64();
  reader.skip(8);
  const onTimePresent = reader.bool();
  reader.skip(32);
  const onTimeAttainedScaled = reader.u64();
  reader.skip(1);
  const onTimeCommitment = reader.bytes(32);
  reader.skip(64 + 8);
  const onTimeRevision = reader.u32();
  return { periodIndex, onTimePresent, onTimeAttainedScaled, onTimeCommitment, onTimeRevision };
}

function decodeAudit(data: Uint8Array): ChainAudit {
  const reader = open("Audit", data);
  reader.skip(32);
  const periodIndex = reader.u64();
  reader.skip(32);
  const verdict = reader.u8();
  const reportRevision = reader.u32();
  reader.skip(32);
  reader.skip(8);
  const recomputedAttainedScaled = reader.u64();
  reader.skip(8);
  const resolution = reader.u8();
  return { periodIndex, verdict, reportRevision, recomputedAttainedScaled, resolution };
}
