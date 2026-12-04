import { commitDocument } from "./commitment";
import { DEFAULT_CLEAN_FUELS, computeAttained, computeNonCleanShare } from "./cii";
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

/**
 * The bunkering document that is hashed always states its clean set, so the
 * commitment covers the definition of "clean" that produced the share.
 * `--clean-fuels` replaces the set. A file that omits `clean_fuels` gets
 * {@link DEFAULT_CLEAN_FUELS} written in. A file that states the set is
 * hashed as stored.
 */
export function bindCleanFuels(
  document: Record<string, unknown>,
  cleanFuels?: readonly string[],
): Record<string, unknown> {
  if (cleanFuels !== undefined) {
    return applyCleanFuels(document, cleanFuels);
  }
  if (document.clean_fuels === undefined) {
    return applyCleanFuels(document, DEFAULT_CLEAN_FUELS);
  }
  return document;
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
  const hashed = bindCleanFuels(document, options.cleanFuels);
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
