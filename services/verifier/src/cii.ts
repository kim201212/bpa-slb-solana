import { spawnSync } from "child_process";
import * as path from "path";
import { BunkeringSupply, ComputeInput, canonicalFuelType } from "./voyage";

/**
 * Same 10^6 scale as `plugin/cii.py` `CII_SCALE` and the program's
 * `attained_scaled` / `target_scaled` comparison. Lower is better.
 * The program still treats `attained <= target` as met.
 */
export const ATTAINED_SCALE = 1_000_000;

/**
 * Clean set used when a bunkering document omits `clean_fuels`.
 * LNG is a known fuel type and is not in this list. The default is
 * provisional pending the team's LNG definition. Change the set with the
 * file's `clean_fuels` or with `--clean-fuels`. The share formula does not
 * special-case LNG.
 * Names are canonical and lexicographic.
 */
export const DEFAULT_CLEAN_FUELS = ["ammonia", "biofuel", "hydrogen", "methanol"];

const PLUGIN_DIR = path.join(__dirname, "../../../plugin");

/**
 * Ask `plugin/cii.py` for the attained integer. Fuel lines may still carry
 * `cf_tco2_per_t`; `compute_cii` projects that field away after checking it.
 */
export function computeAttained(input: ComputeInput): { attainedScaled: number; attainedG: string } {
  const args: Record<string, unknown> = {
    ship_type: input.ship_type,
    capacity: input.capacity,
    capacity_unit: input.capacity_unit,
    distance_nm: input.distance_nm,
    fuels: input.fuels,
  };
  if (input.year !== undefined) {
    args.year = input.year;
  }
  const script = [
    "import json, sys",
    "sys.path.insert(0, sys.argv[1])",
    "from cii import ToolInputError, compute_cii",
    "try:",
    "    result = compute_cii(json.loads(sys.argv[2]))",
    "except ToolInputError as err:",
    "    sys.stderr.write(err.message + '\\n')",
    "    raise SystemExit(2)",
    "json.dump({'attained_scaled': result['attained_scaled'], 'attained_g': result['attained_g']}, sys.stdout)",
  ].join("\n");
  const result = spawnSync("python3", ["-c", script, PLUGIN_DIR, JSON.stringify(args)], {
    encoding: "utf8",
  });
  if (result.error !== undefined) {
    throw new Error(`compute_cii failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "no output").trim();
    throw new Error(`compute_cii failed: ${detail}`);
  }
  let parsed: { attained_scaled?: unknown; attained_g?: unknown };
  try {
    parsed = JSON.parse(result.stdout) as { attained_scaled?: unknown; attained_g?: unknown };
  } catch {
    throw new Error("compute_cii failed: response was not JSON");
  }
  if (
    typeof parsed.attained_scaled !== "number" ||
    !Number.isSafeInteger(parsed.attained_scaled) ||
    parsed.attained_scaled < 0
  ) {
    throw new Error("compute_cii returned an attained_scaled this CLI cannot sign");
  }
  if (typeof parsed.attained_g !== "string") {
    throw new Error("compute_cii failed: attained_g was not a string");
  }
  return { attainedScaled: parsed.attained_scaled, attainedG: parsed.attained_g };
}

/**
 * Non-clean tonnes / total tonnes, as a percentage, times {@link ATTAINED_SCALE}.
 * Rounded half away from zero. A supply line is entirely clean or entirely
 * not, based on the resolved clean set. Zero total supply is an error.
 */
export function computeNonCleanShare(supply: BunkeringSupply): { attainedScaled: number } {
  const clean = new Set(
    (supply.cleanFuels ?? DEFAULT_CLEAN_FUELS).map((name) => canonicalFuelType(name)),
  );
  let maxScale = 0;
  const parsed = supply.lines.map((line) => {
    const qty = parseTonnes(line.tonnes);
    if (qty.scale > maxScale) {
      maxScale = qty.scale;
    }
    return { digits: qty.digits, scale: qty.scale, clean: clean.has(canonicalFuelType(line.fuelType)) };
  });
  let nonClean = "0";
  let total = "0";
  for (const line of parsed) {
    const digits = line.digits + "0".repeat(maxScale - line.scale);
    total = addInt(total, digits);
    if (!line.clean) {
      nonClean = addInt(nonClean, digits);
    }
  }
  if (cmpInt(total, "0") === 0) {
    throw new Error("bunkering supply total is zero");
  }
  // percentage * ATTAINED_SCALE = nonClean / total * 100 * 1_000_000
  const numer = mulSmall(nonClean, 100 * ATTAINED_SCALE);
  const scaled = divRoundHalfAway(numer, total);
  return { attainedScaled: toSafeInt(scaled) };
}

function parseTonnes(value: string): { digits: string; scale: number } {
  const [whole, frac = ""] = value.split(".");
  return { digits: strip(whole + frac), scale: frac.length };
}

/** Round numer/denom half away from zero. Both are non-negative integer strings. */
function divRoundHalfAway(numer: string, denom: string): string {
  if (cmpInt(denom, "0") === 0) {
    throw new Error("bunkering supply total is zero");
  }
  let rem = "0";
  let quotient = "";
  for (let i = 0; i < numer.length; i += 1) {
    rem = strip(rem + numer[i]);
    let count = 0;
    while (cmpInt(rem, denom) >= 0) {
      rem = subInt(rem, denom);
      count += 1;
    }
    quotient += String(count);
  }
  quotient = strip(quotient);
  if (cmpInt(addInt(rem, rem), denom) >= 0) {
    quotient = addInt(quotient, "1");
  }
  return quotient;
}

function mulSmall(digits: string, factor: number): string {
  if (!Number.isSafeInteger(factor) || factor < 0) {
    throw new Error("share scale is not a non-negative safe integer");
  }
  if (factor === 0 || digits === "0") {
    return "0";
  }
  let carry = 0;
  let out = "";
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    const prod = (digits.charCodeAt(i) - 48) * factor + carry;
    out = String(prod % 10) + out;
    carry = Math.floor(prod / 10);
  }
  while (carry > 0) {
    out = String(carry % 10) + out;
    carry = Math.floor(carry / 10);
  }
  return strip(out);
}

function addInt(left: string, right: string): string {
  let i = left.length - 1;
  let j = right.length - 1;
  let carry = 0;
  let out = "";
  while (i >= 0 || j >= 0 || carry > 0) {
    const sum =
      (i >= 0 ? left.charCodeAt(i) - 48 : 0) + (j >= 0 ? right.charCodeAt(j) - 48 : 0) + carry;
    out = String(sum % 10) + out;
    carry = Math.floor(sum / 10);
    i -= 1;
    j -= 1;
  }
  return strip(out);
}

function subInt(left: string, right: string): string {
  let i = left.length - 1;
  let j = right.length - 1;
  let borrow = 0;
  let out = "";
  while (i >= 0) {
    let digit = left.charCodeAt(i) - 48 - borrow - (j >= 0 ? right.charCodeAt(j) - 48 : 0);
    if (digit < 0) {
      digit += 10;
      borrow = 1;
    } else {
      borrow = 0;
    }
    out = String(digit) + out;
    i -= 1;
    j -= 1;
  }
  return strip(out);
}

function cmpInt(left: string, right: string): number {
  const a = strip(left);
  const b = strip(right);
  if (a.length !== b.length) {
    return a.length > b.length ? 1 : -1;
  }
  if (a === b) {
    return 0;
  }
  return a > b ? 1 : -1;
}

function strip(digits: string): string {
  const trimmed = digits.replace(/^0+/, "");
  return trimmed === "" ? "0" : trimmed;
}

function toSafeInt(digits: string): number {
  const value = Number(digits);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("non-clean-fuel share exceeds Number.MAX_SAFE_INTEGER");
  }
  return value;
}
