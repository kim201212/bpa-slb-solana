import { commitDocument } from "./commitment";
import { computeAttained } from "./cii";
import { applyPeriod, validateVoyage } from "./voyage";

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
}): PreparedReport {
  if (options.allowMismatch && options.attainedScaled === undefined) {
    throw new Error("--allow-mismatch requires --attained-scaled");
  }
  const document = applyPeriod(options.document, options.period);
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
