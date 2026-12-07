import * as fs from "fs";
import { AnchorProvider, BN, Idl, Program, Wallet } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  ChannelAudit,
  ChannelClient,
  auditDisclosure,
  base58Encode,
  fetchDisclosure,
} from "./channel";
import { DEFAULT_CLEAN_FUELS, computeAttained, computeNonCleanShare } from "./cii";
import { isBunkeringSupply, validateBunkeringSupply, validateVoyage } from "./voyage";

export type AuditSlot = "on-time" | "late";

interface KpiSlots {
  onTimePresent: boolean;
  onTimeVerifier: PublicKey;
  onTimeAttainedScaled: { toString(): string };
  onTimeCommitment: ArrayLike<number>;
  onTimeChannelSignature: ArrayLike<number>;
  latePresent: boolean;
  lateVerifier: PublicKey;
  lateAttainedScaled: { toString(): string };
  lateCommitment: ArrayLike<number>;
  lateChannelSignature: ArrayLike<number>;
}

interface AuditClient {
  programId: PublicKey;
  account: { kpiReport: { fetch: (address: PublicKey) => Promise<KpiSlots> } };
}

export interface ChannelAuditReport extends ChannelAudit {
  slot: AuditSlot;
  channelSignature: string;
  /** The integer the verifier signed on L1. */
  onChainAttainedScaled: string;
  /** The integer the disclosed document yields. */
  recomputedAttainedScaled: string;
  attainedMatches: boolean;
}

/**
 * Read one `KpiReport` slot from L1, fetch the disclosure it points at from
 * the private channel, and compare. Nothing is written anywhere.
 *
 * `match` needs every check: the channel transaction is signed by the slot's
 * verifier, it names this bond and period, its document hashes to the stored
 * commitment, and that document yields the stored attained integer.
 */
export async function auditFromChannel(options: {
  bond: PublicKey;
  periodIndex: number;
  /** Omitted: the on-time slot when it is filled, the late slot otherwise. */
  slot?: AuditSlot;
  url: string;
  idlPath: string;
  channelUrl: string;
  channelToken?: string;
}): Promise<ChannelAuditReport> {
  const idl = JSON.parse(fs.readFileSync(options.idlPath, "utf8")) as Idl;
  const provider = new AnchorProvider(
    new Connection(options.url, "confirmed"),
    // Read-only. The wallet never signs.
    new Wallet(Keypair.generate()),
    { commitment: "confirmed" },
  );
  const program = new Program(idl, provider) as unknown as AuditClient;
  const [address] = PublicKey.findProgramAddressSync(
    [
      Buffer.from("kpi"),
      options.bond.toBuffer(),
      new BN(options.periodIndex).toArrayLike(Buffer, "le", 8),
    ],
    program.programId,
  );
  if ((await provider.connection.getAccountInfo(address)) === null) {
    throw new Error(`period ${options.periodIndex} has no KpiReport`);
  }
  const report = await program.account.kpiReport.fetch(address);
  const slot = options.slot ?? (report.onTimePresent ? "on-time" : "late");
  const present = slot === "on-time" ? report.onTimePresent : report.latePresent;
  if (!present) {
    throw new Error(`the ${slot} slot of period ${options.periodIndex} is empty`);
  }
  const onTime = slot === "on-time";
  const channelSignature = Uint8Array.from(
    onTime ? report.onTimeChannelSignature : report.lateChannelSignature,
  );
  const attained = (onTime ? report.onTimeAttainedScaled : report.lateAttainedScaled).toString();
  const fetched = await fetchDisclosure(
    new ChannelClient(options.channelUrl, options.channelToken),
    channelSignature,
  );
  const audit = auditDisclosure({
    fetched,
    bond: options.bond,
    periodIndex: options.periodIndex,
    slotVerifier: onTime ? report.onTimeVerifier : report.lateVerifier,
    onChainCommitment: Uint8Array.from(onTime ? report.onTimeCommitment : report.lateCommitment),
  });
  const recomputed = String(attainedOf(fetched.disclosure.document));
  const attainedMatches = recomputed === attained;
  return {
    ...audit,
    slot,
    channelSignature: base58Encode(channelSignature),
    onChainAttainedScaled: attained,
    recomputedAttainedScaled: recomputed,
    attainedMatches,
    match: audit.match && attainedMatches,
  };
}

/** The attained integer the disclosed document yields, by the verifier's own rules. */
function attainedOf(document: unknown): number {
  if (isBunkeringSupply(document)) {
    const stated = (document as Record<string, unknown>).clean_fuels;
    if (stated === undefined) {
      throw new Error(
        `disclosed document does not state clean_fuels (default ${DEFAULT_CLEAN_FUELS.join(", ")})`,
      );
    }
    return computeNonCleanShare(validateBunkeringSupply(document, false)).attainedScaled;
  }
  return computeAttained(validateVoyage(document, false)).attainedScaled;
}
