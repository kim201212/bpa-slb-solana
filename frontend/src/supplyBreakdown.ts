/**
 * Row-by-row view of a demo bunkering supply document, for the screen.
 *
 * The verifier (`services/verifier/src/cii.ts`) is what signs the share. This
 * file only shows how that share comes out of the rows. It handles the demo
 * documents: whole-tonne strings and canonical fuel names. Anything else
 * returns `null`, and the screen then shows no table.
 */

/** Same list as the verifier's `DEFAULT_CLEAN_FUELS`. LNG is not in it. */
export const DEFAULT_CLEAN_FUELS = ["ammonia", "biofuel", "hydrogen", "methanol"];

/** Percent times this is the on-chain `attained_scaled`. */
export const ATTAINED_SCALE = 1_000_000;

export interface SupplyRow {
  fuel: string;
  tonnes: number;
  clean: boolean;
}

export interface SupplyBreakdown {
  rows: SupplyRow[];
  cleanFuels: string[];
  nonCleanTonnes: number;
  totalTonnes: number;
  /** Non-clean share in percent, times `ATTAINED_SCALE`, rounded half away from zero. */
  attainedScaled: number;
}

export function supplyBreakdown(document: Record<string, unknown>): SupplyBreakdown | null {
  const supplies = document.supplies;
  if (!Array.isArray(supplies) || supplies.length === 0) {
    return null;
  }
  const cleanFuels = cleanSet(document.clean_fuels);
  if (cleanFuels === null) {
    return null;
  }
  const clean = new Set(cleanFuels.map((name) => name.toLowerCase()));
  const rows: SupplyRow[] = [];
  for (const entry of supplies) {
    if (typeof entry !== "object" || entry === null) {
      return null;
    }
    const { fuel_type: fuel, tonnes } = entry as { fuel_type?: unknown; tonnes?: unknown };
    if (typeof fuel !== "string" || typeof tonnes !== "string" || !/^\d+$/.test(tonnes)) {
      return null;
    }
    const value = Number(tonnes);
    if (!Number.isSafeInteger(value)) {
      return null;
    }
    rows.push({ fuel, tonnes: value, clean: clean.has(fuel.toLowerCase()) });
  }
  const totalTonnes = rows.reduce((sum, row) => sum + row.tonnes, 0);
  const nonCleanTonnes = rows.reduce((sum, row) => sum + (row.clean ? 0 : row.tonnes), 0);
  if (totalTonnes === 0) {
    return null;
  }
  // round(nonClean * 100 * SCALE / total), half away from zero, in integers.
  const numerator = nonCleanTonnes * 100 * ATTAINED_SCALE;
  if (!Number.isSafeInteger(2 * numerator + totalTonnes)) {
    return null;
  }
  const attainedScaled = Math.floor((2 * numerator + totalTonnes) / (2 * totalTonnes));
  return { rows, cleanFuels, nonCleanTonnes, totalTonnes, attainedScaled };
}

/** `3114000` → `3.114`. Three decimals, the same as the on-screen KPI. */
export function scaledToPercent(scaled: number): string {
  const whole = Math.floor(scaled / ATTAINED_SCALE);
  const fraction = String(scaled % ATTAINED_SCALE).padStart(6, "0").slice(0, 3);
  return `${whole}.${fraction}`;
}

function cleanSet(value: unknown): string[] | null {
  if (value === undefined) {
    return [...DEFAULT_CLEAN_FUELS];
  }
  if (!Array.isArray(value) || value.some((name) => typeof name !== "string")) {
    return null;
  }
  return value as string[];
}
