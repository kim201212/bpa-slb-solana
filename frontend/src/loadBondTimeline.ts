import { AnchorProvider, BN, Program, Wallet, type Idl } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import idl from "./idl/slb_bond.json";
import {
  buildTimeline,
  type PeriodRow,
  type PeriodSnapshot,
} from "./timelineModel";

const readOnlyWallet = new Wallet(Keypair.generate());

export interface BondTimelineData {
  address: string;
  vesselImo: string;
  baseRateBps: number;
  stepUpBps: number;
  currentRateBps: number;
  steppedUp: boolean;
  periods: PeriodRow[];
  /** Rate implied by the period records. Null when a period account is missing. */
  carriedRateBps: number | null;
  ratesDiffer: boolean;
}

interface BondAccount {
  vesselImo: BN;
  baseRateBps: number;
  stepUpBps: number;
  currentRateBps: number;
  steppedUp: boolean;
  nextPeriodIndex: BN;
}

interface PeriodAccount {
  bond: PublicKey;
  index: BN;
  targetScaled: BN;
  outcome: number;
  rateAfterBps: number;
  crankedAt: BN;
  onTimeAttainedScaled: BN;
  onTimeCommitment: number[] | Uint8Array;
}

interface KpiAccount {
  bond: PublicKey;
  periodIndex: BN;
  onTimePresent: boolean;
  onTimeAttainedScaled: BN;
  latePresent: boolean;
  lateAttainedScaled: BN;
}

interface AccountList<T> {
  all: () => Promise<{ publicKey: PublicKey; account: T }[]>;
}

interface ReadProgram {
  account: {
    bond: AccountList<BondAccount>;
    period: AccountList<PeriodAccount>;
    kpiReport: AccountList<KpiAccount>;
  };
}

/**
 * Read every bond, period, and KPI report account. No instruction is built.
 * Bonds created by `npm run demo` use a throwaway admin, so this scans the
 * program instead of a single hard-coded admin.
 */
export async function loadBondTimelines(connection: Connection): Promise<BondTimelineData[]> {
  const program = readProgram(connection);
  const [bonds, periods, reports] = await Promise.all([
    program.account.bond.all(),
    program.account.period.all(),
    program.account.kpiReport.all(),
  ]);

  const periodsByBond = groupBy(periods, (row) => row.account.bond.toBase58());
  const reportsByBond = groupBy(reports, (row) => row.account.bond.toBase58());

  const timelines = bonds.map((row) => {
    const address = row.publicKey.toBase58();
    const bondPeriods = periodsByBond.get(address) ?? [];
    const bondReports = reportsByBond.get(address) ?? [];
    const reportsByIndex = new Map<number, KpiAccount>();
    for (const report of bondReports) {
      reportsByIndex.set(toNum(report.account.periodIndex), report.account);
    }
    const snapshots: PeriodSnapshot[] = bondPeriods.map((period) => {
      const index = toNum(period.account.index);
      const report = reportsByIndex.get(index);
      return {
        index,
        targetScaled: toNum(period.account.targetScaled),
        outcome: period.account.outcome,
        rateAfterBps: period.account.rateAfterBps,
        crankedAt: toNum(period.account.crankedAt),
        onTimeAttainedScaled: toNum(period.account.onTimeAttainedScaled),
        commitment: toBytes(period.account.onTimeCommitment),
        liveOnTimeAttainedScaled:
          report?.onTimePresent === true ? toNum(report.onTimeAttainedScaled) : null,
        liveLateAttainedScaled:
          report?.latePresent === true ? toNum(report.lateAttainedScaled) : null,
      };
    });
    const built = buildTimeline(
      row.account.baseRateBps,
      toNum(row.account.nextPeriodIndex),
      snapshots,
    );
    const carried = built.carriedRateBps;
    return {
      address,
      vesselImo: row.account.vesselImo.toString(),
      baseRateBps: row.account.baseRateBps,
      stepUpBps: row.account.stepUpBps,
      currentRateBps: row.account.currentRateBps,
      steppedUp: row.account.steppedUp,
      periods: built.rows,
      carriedRateBps: carried,
      ratesDiffer: carried !== null && carried !== row.account.currentRateBps,
    };
  });

  timelines.sort((a, b) => {
    if (a.vesselImo !== b.vesselImo) {
      return a.vesselImo < b.vesselImo ? -1 : 1;
    }
    return a.address < b.address ? -1 : a.address > b.address ? 1 : 0;
  });
  return timelines;
}

function readProgram(connection: Connection): ReadProgram {
  const provider = new AnchorProvider(connection, readOnlyWallet, {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return new Program(idl as Idl, provider) as unknown as ReadProgram;
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = grouped.get(id);
    if (list === undefined) {
      grouped.set(id, [row]);
    } else {
      list.push(row);
    }
  }
  return grouped;
}

function toNum(value: BN | number): number {
  const number = typeof value === "number" ? value : value.toNumber();
  if (!Number.isSafeInteger(number)) {
    throw new Error(`account integer ${String(value)} is outside the safe range`);
  }
  return number;
}

function toBytes(value: number[] | Uint8Array): Uint8Array {
  const bytes = value instanceof Uint8Array ? new Uint8Array(value) : Uint8Array.from(value);
  return bytes;
}
