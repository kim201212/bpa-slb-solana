import { commitDocument } from "./commitment";
import { computeAttained, computeNonCleanShare } from "./cii";
import {
  applyCleanFuels,
  applyPeriod,
  isBunkeringSupply,
  validateBunkeringSupply,
  validateVoyage,
} from "./voyage";

export interface PreparedReport {
  canonical: string;
  commitment: Buffer;
  imo: number;
  periodIndex: number;
  attainedScaled: number;
  rating: number;
}

/**
 * Hash the voyage (after `--period` rewrites `period_index`) and take
 * `attained_scaled` from `compute_cii` unless an explicit override matches.
 */
export function prepareReport(options: {
  document: unknown;
  salt: Buffer;
  period?: number;
  attainedScaled?: number;
  allowMismatch: boolean;
  rating: number;
  /** Replaces `clean_fuels` on the hashed copy. Only a bunkering document accepts it. */
  cleanFuels?: string[];
}): PreparedReport {
  if (options.allowMismatch && options.attainedScaled === undefined) {
    throw new Error("--allow-mismatch requires --attained-scaled");
  }
  const document = applyPeriod(options.document, options.period);
  if (isBunkeringSupply(document)) {
    return prepareBunkering(document, options);
  }
  if (options.cleanFuels !== undefined) {
    throw new Error("--clean-fuels applies to a busan-port-bunkering-supply fixture");
  }
  const voyage = validateVoyage(document, false);
  const computed = computeAttained(voyage);
  let attainedScaled = computed.attainedScaled;
  if (options.attainedScaled !== undefined && options.attainedScaled !== computed.attainedScaled) {
    if (!options.allowMismatch) {
      throw new Error(
        `attained-scaled ${options.attainedScaled} does not match compute_cii value ${computed.attainedScaled}; pass --allow-mismatch to sign a different integer`,
      );
    }
    attainedScaled = options.attainedScaled;
  }
  const { canonical, commitment } = commitDocument(document, options.salt);
  return {
    canonical,
    commitment,
    imo: voyage.imo,
    periodIndex: voyage.periodIndex,
    attainedScaled,
    rating: options.rating,
  };
}

function prepareBunkering(
  document: Record<string, unknown>,
  options: {
    salt: Buffer;
    attainedScaled?: number;
    allowMismatch: boolean;
    rating: number;
    cleanFuels?: string[];
  },
): PreparedReport {
  const hashed =
    options.cleanFuels === undefined ? document : applyCleanFuels(document, options.cleanFuels);
  const supply = validateBunkeringSupply(hashed, false);
  const computed = computeNonCleanShare(supply);
  let attainedScaled = computed.attainedScaled;
  if (options.attainedScaled !== undefined && options.attainedScaled !== computed.attainedScaled) {
    if (!options.allowMismatch) {
      throw new Error(
        `attained-scaled ${options.attainedScaled} does not match non-clean-fuel share ${computed.attainedScaled}; pass --allow-mismatch to sign a different integer`,
      );
    }
    attainedScaled = options.attainedScaled;
  }
  const { canonical, commitment } = commitDocument(hashed, options.salt);
  return {
    canonical,
    commitment,
    imo: supply.imo,
    periodIndex: supply.periodIndex,
    attainedScaled,
    rating: options.rating,
  };
}
