import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  AnchorProvider,
  BN,
  Idl,
  Program,
  Wallet,
} from "@anchor-lang/core";
import {
  Connection,
  Ed25519Program,
  PublicKey,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { loadKeypair } from "./keypair";
import { prepareReport } from "./report";
import { signReport } from "./sign";
import { readFixture } from "./voyage";

export const DEFAULT_IDL = "target/idl/slb_bond.json";

export interface SubmittedReport {
  transaction: string;
  /** The slot this transaction wrote. `late` means the report deadline had passed. */
  slot: "on-time" | "late";
  message: Buffer;
  signature: Buffer;
  commitment: Buffer;
  attainedScaled: number;
  rating: number;
}

interface KpiView {
  onTimePresent: boolean;
  onTimeVerifier: PublicKey;
  onTimeAttainedScaled: { toString(): string };
  onTimeRating: number;
  onTimeCommitment: ArrayLike<number>;
  onTimeSignature: ArrayLike<number>;
  onTimeRevision: number;
  latePresent: boolean;
  lateVerifier: PublicKey;
  lateAttainedScaled: { toString(): string };
  lateRating: number;
  lateCommitment: ArrayLike<number>;
  lateSignature: ArrayLike<number>;
  lateRevision: number;
}

interface SubmitClient {
  programId: PublicKey;
  methods: {
    submitKpiReport: (
      vesselImo: BN,
      periodIndex: BN,
      attainedScaled: BN,
      rating: number,
      dataCommitment: number[],
    ) => {
      accounts: (accounts: Record<string, PublicKey>) => {
        instruction: () => Promise<TransactionInstruction>;
      };
    };
  };
  account: {
    kpiReport: {
      fetch: (address: PublicKey) => Promise<KpiView>;
    };
  };
}

/**
 * Build `[ed25519 verify, submit_kpi_report]` and send it.
 * The verifier key signs the 97-byte message inside the precompile instruction.
 * On the first write it does not sign the transaction, and the payer pays
 * for the report account. When this verifier already holds the on-time slot,
 * the program lets only the verifier replace it, so the verifier key is the
 * `payer` account and signs too. The wallet still pays the fee.
 */
export async function submitKpiReport(options: {
  fixturePath: string;
  salt: Buffer;
  attainedScaled?: number;
  allowMismatch?: boolean;
  rating: number;
  bond: PublicKey;
  periodIndex?: number;
  cleanFuels?: string[];
  keypairPath: string;
  url: string;
  payerPath: string;
  idlPath: string;
}): Promise<SubmittedReport> {
  if (/mainnet/i.test(options.url)) {
    throw new Error(
      "refusing mainnet: the demo verifier key is public and must not be funded on mainnet",
    );
  }
  const prepared = prepareReport({
    document: readFixture(options.fixturePath),
    salt: options.salt,
    period: options.periodIndex,
    attainedScaled: options.attainedScaled,
    allowMismatch: options.allowMismatch ?? false,
    rating: options.rating,
    cleanFuels: options.cleanFuels,
  });
  const verifier = loadKeypair(options.keypairPath);
  const signed = signReport({
    secretKey: verifier.secretKey,
    bond: options.bond,
    vesselImo: prepared.imo,
    periodIndex: prepared.periodIndex,
    attainedScaled: prepared.attainedScaled,
    rating: prepared.rating,
    dataCommitment: prepared.commitment,
  });
  const ed25519 = Ed25519Program.createInstructionWithPublicKey({
    publicKey: verifier.publicKey.toBytes(),
    message: signed.message,
    signature: signed.signature,
  });

  const idl = JSON.parse(fs.readFileSync(options.idlPath, "utf8")) as Idl;
  const payer = loadKeypair(options.payerPath);
  const provider = new AnchorProvider(
    new Connection(options.url, "confirmed"),
    new Wallet(payer),
    { commitment: "confirmed", preflightCommitment: "confirmed" },
  );
  const program = new Program(idl, provider) as unknown as SubmitClient;
  const indexLe = new BN(prepared.periodIndex).toArrayLike(Buffer, "le", 8);
  const period = derive(program.programId, [
    Buffer.from("period"),
    options.bond.toBuffer(),
    indexLe,
  ]);
  const verifierRecord = derive(program.programId, [
    Buffer.from("verifier"),
    options.bond.toBuffer(),
    verifier.publicKey.toBuffer(),
  ]);
  const kpiReport = derive(program.programId, [
    Buffer.from("kpi"),
    options.bond.toBuffer(),
    indexLe,
  ]);
  const existing = (await provider.connection.getAccountInfo(kpiReport)) === null
    ? null
    : await program.account.kpiReport.fetch(kpiReport);
  const replacing =
    existing !== null &&
    existing.onTimePresent &&
    existing.onTimeVerifier.equals(verifier.publicKey);
  const submitIx = await program.methods
    .submitKpiReport(
      new BN(prepared.imo),
      new BN(prepared.periodIndex),
      new BN(prepared.attainedScaled),
      prepared.rating,
      Array.from(prepared.commitment),
    )
    .accounts({
      payer: replacing ? verifier.publicKey : payer.publicKey,
      bond: options.bond,
      period,
      verifierRecord,
      kpiReport,
      ixSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
      systemProgram: SystemProgram.programId,
    })
    .instruction();

  const tx = new Transaction().add(ed25519, submitIx);
  const transaction = await provider.sendAndConfirm(tx, replacing ? [verifier] : [], {
    commitment: "confirmed",
  });
  const report = await program.account.kpiReport.fetch(kpiReport);
  // The program picks the slot from the Clock sysvar: on-time at or before
  // report_deadline, late after it. Read which one this transaction wrote.
  const slot = writtenSlot(existing, report);
  assertSlot(slotView(report, slot), slot, {
    verifier: verifier.publicKey,
    attainedScaled: prepared.attainedScaled,
    rating: prepared.rating,
    commitment: prepared.commitment,
    signature: signed.signature,
  });
  return {
    transaction,
    slot,
    message: signed.message,
    signature: signed.signature,
    commitment: prepared.commitment,
    attainedScaled: prepared.attainedScaled,
    rating: prepared.rating,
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

interface SlotView {
  present: boolean;
  verifier: PublicKey;
  attainedScaled: { toString(): string };
  rating: number;
  commitment: ArrayLike<number>;
  signature: ArrayLike<number>;
}

/**
 * A write sets `present` or bumps the slot's revision. Comparing the stored
 * values is not enough: ed25519 is deterministic, so a late resubmission of
 * the on-time report carries the same signature as the on-time slot.
 */
function writtenSlot(before: KpiView | null, after: KpiView): "on-time" | "late" {
  const onTime =
    after.onTimePresent &&
    (before === null || !before.onTimePresent || before.onTimeRevision !== after.onTimeRevision);
  if (onTime) {
    return "on-time";
  }
  const late =
    after.latePresent &&
    (before === null || !before.latePresent || before.lateRevision !== after.lateRevision);
  if (late) {
    return "late";
  }
  throw new Error("the transaction confirmed but neither report slot changed");
}

function slotView(report: KpiView, slot: "on-time" | "late"): SlotView {
  if (slot === "on-time") {
    return {
      present: report.onTimePresent,
      verifier: report.onTimeVerifier,
      attainedScaled: report.onTimeAttainedScaled,
      rating: report.onTimeRating,
      commitment: report.onTimeCommitment,
      signature: report.onTimeSignature,
    };
  }
  return {
    present: report.latePresent,
    verifier: report.lateVerifier,
    attainedScaled: report.lateAttainedScaled,
    rating: report.lateRating,
    commitment: report.lateCommitment,
    signature: report.lateSignature,
  };
}

function assertSlot(
  view: SlotView,
  slot: "on-time" | "late",
  expected: {
    verifier: PublicKey;
    attainedScaled: number;
    rating: number;
    commitment: Buffer;
    signature: Buffer;
  },
): void {
  if (!view.present) {
    throw new Error(`${slot} slot is empty`);
  }
  if (!view.verifier.equals(expected.verifier)) {
    throw new Error(`${slot} verifier does not match the signing key`);
  }
  if (view.attainedScaled.toString() !== String(expected.attainedScaled)) {
    throw new Error(`${slot} attained does not match the signed attained KPI`);
  }
  if (view.rating !== expected.rating) {
    throw new Error(`${slot} rating does not match`);
  }
  if (Buffer.from(view.commitment).toString("hex") !== expected.commitment.toString("hex")) {
    throw new Error(`${slot} commitment does not match`);
  }
  if (!Buffer.from(view.signature).equals(expected.signature)) {
    throw new Error(`${slot} signature does not match`);
  }
}
