import * as fs from "fs";

export interface FuelLine {
  type: string;
  tonnes: string;
  cf_tco2_per_t?: string;
}

/** Fields `compute_cii` needs. `cf_tco2_per_t` is checked, then projected away. */
export interface ComputeInput {
  ship_type: string;
  capacity: number;
  capacity_unit: "DWT" | "GT";
  distance_nm: number;
  fuels: FuelLine[];
  year?: number;
}

export interface Voyage extends ComputeInput {
  imo: number;
  periodIndex: number;
}

export function readFixture(file: string): unknown {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`cannot read fixture ${file}: ${message}`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`fixture ${file} is not valid JSON`);
  }
}

/**
 * Copy the document and, when `--period` is set, replace `period_index`
 * before the commitment is hashed. The file on disk is not modified.
 */
export function applyPeriod(document: unknown, period: number | undefined): Record<string, unknown> {
  const object = asObject(document);
  if (period === undefined) {
    return { ...object };
  }
  return { ...object, period_index: period };
}

/** Sign and submit require a complete voyage. Commit checks whatever fields are present. */
export function validateVoyage(document: unknown, partial: boolean): Voyage {
  const object = asObject(document);
  const shipType = requireString(object.ship_type, "ship_type", partial);
  const distance = requirePositive(object.distance_nm, "distance_nm", partial);
  const fuels = object.fuels === undefined && partial ? [] : projectFuels(object.fuels);
  const capacity = resolveCapacity(object, partial);
  const imo = requireImo(object.imo, partial);
  const periodIndex = requireIndex(object.period_index, "period_index", partial);
  const year = requireYear(object.year);
  requireVesselName(object.vessel_name);
  if (partial) {
    return {
      ship_type: shipType ?? "",
      capacity: capacity?.capacity ?? 0,
      capacity_unit: capacity?.unit ?? "DWT",
      distance_nm: distance ?? 0,
      fuels,
      imo: imo ?? 0,
      periodIndex: periodIndex ?? 0,
      year,
    };
  }
  if (
    shipType === undefined ||
    distance === undefined ||
    capacity === undefined ||
    imo === undefined ||
    periodIndex === undefined
  ) {
    throw new Error("fixture is missing a required voyage field");
  }
  return {
    ship_type: shipType,
    capacity: capacity.capacity,
    capacity_unit: capacity.unit,
    distance_nm: distance,
    fuels,
    imo,
    periodIndex,
    year,
  };
}

function asObject(document: unknown): Record<string, unknown> {
  if (typeof document !== "object" || document === null || Array.isArray(document)) {
    throw new Error("fixture must be a JSON object");
  }
  return document;
}

function requireString(value: unknown, name: string, partial: boolean): string | undefined {
  if (value === undefined && partial) {
    return undefined;
  }
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`fixture ${name} must be a non-empty string`);
  }
  return value;
}

function requirePositive(value: unknown, name: string, partial: boolean): number | undefined {
  if (value === undefined && partial) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`fixture ${name} must be a positive number`);
  }
  return value;
}

function requireIndex(value: unknown, name: string, partial: boolean): number | undefined {
  if (value === undefined && partial) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`fixture ${name} must be a non-negative integer`);
  }
  if (!Number.isSafeInteger(value)) {
    throw new Error(`fixture ${name} exceeds Number.MAX_SAFE_INTEGER`);
  }
  return value;
}

function requireYear(value: unknown): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error("fixture year must be an integer");
  }
  return value;
}

function requireVesselName(value: unknown): void {
  if (value === undefined) {
    return;
  }
  if (typeof value !== "string") {
    throw new Error("fixture vessel_name must be a string");
  }
}

function requireImo(value: unknown, partial: boolean): number | undefined {
  const imo = requireIndex(value, "imo", partial);
  if (imo === undefined) {
    return undefined;
  }
  const text = String(imo).padStart(7, "0");
  if (!/^[0-9]{7}$/.test(String(imo))) {
    throw new Error("fixture imo must be a 7-digit number");
  }
  let sum = 0;
  for (let i = 0; i < 6; i++) {
    sum += Number(text[i]) * (7 - i);
  }
  if (sum % 10 !== Number(text[6])) {
    throw new Error("fixture imo check digit does not match");
  }
  return imo;
}

function resolveCapacity(
  object: Record<string, unknown>,
  partial: boolean,
): { unit: "DWT" | "GT"; capacity: number } | undefined {
  const hasDwt = object.capacity_dwt !== undefined;
  const hasGt = object.capacity_gt !== undefined;
  if (hasDwt && hasGt) {
    throw new Error("fixture must not set both capacity_dwt and capacity_gt");
  }
  let unit: "DWT" | "GT" | undefined;
  if (object.capacity_unit !== undefined) {
    if (typeof object.capacity_unit !== "string") {
      throw new Error("fixture capacity_unit must be DWT or GT");
    }
    const normalized = object.capacity_unit.trim().toUpperCase();
    if (normalized !== "DWT" && normalized !== "GT") {
      throw new Error("fixture capacity_unit must be DWT or GT");
    }
    unit = normalized;
  }
  if (unit === undefined && !hasDwt && !hasGt) {
    if (partial) {
      return undefined;
    }
    throw new Error("fixture needs capacity_dwt or capacity_gt");
  }
  if (unit === undefined) {
    unit = hasGt ? "GT" : "DWT";
  }
  if (unit === "DWT") {
    if (!hasDwt) {
      throw new Error("fixture capacity_unit DWT requires capacity_dwt");
    }
    const capacity = requirePositive(object.capacity_dwt, "capacity_dwt", false);
    if (capacity === undefined) {
      throw new Error("fixture capacity_dwt must be a positive number");
    }
    return { unit, capacity };
  }
  if (!hasGt) {
    throw new Error("fixture capacity_unit GT requires capacity_gt");
  }
  const capacity = requirePositive(object.capacity_gt, "capacity_gt", false);
  if (capacity === undefined) {
    throw new Error("fixture capacity_gt must be a positive number");
  }
  return { unit, capacity };
}

const FUEL_LINE_KEYS = new Set(["type", "tonnes", "cf_tco2_per_t"]);

function projectFuels(value: unknown): FuelLine[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("fixture fuels must be a non-empty list");
  }
  return value.map((row, index) => {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      throw new Error(`fixture fuels[${index}] must be an object`);
    }
    const fuel = row as Record<string, unknown>;
    const extra = Object.keys(fuel)
      .filter((key) => !FUEL_LINE_KEYS.has(key))
      .sort();
    if (extra.length > 0) {
      throw new Error(
        `fixture fuels[${index}] only accepts type, tonnes, and an optional cf_tco2_per_t; unknown field ${extra.join(", ")}.`,
      );
    }
    if (typeof fuel.type !== "string" || fuel.type.trim() === "") {
      throw new Error(`fixture fuels[${index}].type must be a non-empty string`);
    }
    if (!decimalString(fuel.tonnes)) {
      throw new Error(`fixture fuels[${index}].tonnes must be a decimal string`);
    }
    const line: FuelLine = { type: fuel.type, tonnes: fuel.tonnes };
    if (fuel.cf_tco2_per_t !== undefined) {
      if (!decimalString(fuel.cf_tco2_per_t)) {
        throw new Error(`fixture fuels[${index}].cf_tco2_per_t must be a decimal string`);
      }
      line.cf_tco2_per_t = fuel.cf_tco2_per_t;
    }
    return line;
  });
}

function decimalString(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]+(\.[0-9]+)?$/.test(value);
}

/** Discriminator for the Busan port bunkering-supply document. Voyage files omit `schema`. */
export const BUNKERING_SCHEMA = "busan-port-bunkering-supply/v1";

export interface SupplyLine {
  /** Canonical fuel type. The file text is not rewritten. */
  fuelType: string;
  tonnes: string;
}

export interface BunkeringSupply {
  imo: number;
  periodIndex: number;
  lines: SupplyLine[];
  /**
   * Canonical names from the file, in file order.
   * Undefined when the file omits `clean_fuels` (the caller applies the default).
   * An empty list means no fuel type is clean.
   */
  cleanFuels?: string[];
}

const BUNKERING_KEYS = new Set([
  "schema",
  "port",
  "imo",
  "period_index",
  "vessel_name",
  "supplies",
  "clean_fuels",
  "example_data",
]);

/**
 * Known bunker grades. The clean/non-clean decision is not in this table.
 * LNG is a known type; whether it is clean is the clean-fuel set, not an alias.
 */
const FUEL_ALIASES: Record<string, string> = {
  hfo: "HFO",
  hsfo: "HFO",
  heavyfueloil: "HFO",
  lfo: "LFO",
  lightfueloil: "LFO",
  vlsfo: "VLSFO",
  lsfo: "VLSFO",
  verylowsulphurfueloil: "VLSFO",
  verylowsulfurfueloil: "VLSFO",
  ulsfo: "ULSFO",
  ultralowsulphurfueloil: "ULSFO",
  ultralowsulfurfueloil: "ULSFO",
  mdo: "MDO",
  marinedieseloil: "MDO",
  mgo: "MGO",
  lsmgo: "MGO",
  marinegasoil: "MGO",
  lng: "LNG",
  liquefiednaturalgas: "LNG",
  lpg: "LPG",
  liquefiedpetroleumgas: "LPG",
  methanol: "methanol",
  meoh: "methanol",
  biofuel: "biofuel",
  ammonia: "ammonia",
  nh3: "ammonia",
  hydrogen: "hydrogen",
  h2: "hydrogen",
};

/** True when the document carries `schema`. Voyage fixtures do not. */
export function isBunkeringSupply(document: unknown): boolean {
  if (typeof document !== "object" || document === null || Array.isArray(document)) {
    return false;
  }
  return Object.prototype.hasOwnProperty.call(document, "schema");
}

/**
 * Replace `clean_fuels` on a copy. Names are sorted so the same set hashes once.
 * The file on disk is not modified.
 */
export function applyCleanFuels(
  document: Record<string, unknown>,
  cleanFuels: readonly string[],
): Record<string, unknown> {
  const sorted = [...cleanFuels].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  return { ...document, clean_fuels: sorted };
}

/** Comma-separated `--clean-fuels` value. Empty string means an empty set. */
export function parseCleanFuelList(text: string): string[] {
  if (text === "") {
    return [];
  }
  const names: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(",")) {
    const token = part.trim();
    if (token === "") {
      throw new Error("--clean-fuels has an empty entry");
    }
    const canonical = canonicalFuelType(token);
    if (seen.has(canonical)) {
      throw new Error(`duplicate clean fuel ${canonical}`);
    }
    seen.add(canonical);
    names.push(canonical);
  }
  return names;
}

export function canonicalFuelType(name: string): string {
  const key = name.trim().toLowerCase().replace(/[\s_-]+/g, "");
  // Own keys only. `FUEL_ALIASES["constructor"]` is inherited from Object.prototype.
  if (!Object.prototype.hasOwnProperty.call(FUEL_ALIASES, key)) {
    throw new Error(`unknown fuel type ${JSON.stringify(name)}`);
  }
  return FUEL_ALIASES[key];
}

/** Sign and submit require a complete bunkering document. Commit checks fields that are present. */
export function validateBunkeringSupply(document: unknown, partial: boolean): BunkeringSupply {
  const object = asObject(document);
  const extra = Object.keys(object)
    .filter((key) => !BUNKERING_KEYS.has(key))
    .sort();
  if (extra.length > 0) {
    throw new Error(
      `fixture only accepts schema, port, imo, period_index, vessel_name, supplies, clean_fuels, and example_data; unknown field ${extra.join(", ")}.`,
    );
  }
  if (object.schema !== BUNKERING_SCHEMA) {
    throw new Error(`fixture schema must be ${BUNKERING_SCHEMA}`);
  }
  requirePort(object.port, partial);
  requireExampleData(object.example_data);
  requireVesselName(object.vessel_name);
  const imo = requireImo(object.imo, partial);
  const periodIndex = requireIndex(object.period_index, "period_index", partial);
  const lines = projectSupplies(object.supplies, partial);
  const cleanFuels =
    object.clean_fuels === undefined ? undefined : parseCleanFuelNames(object.clean_fuels);
  if (partial) {
    return {
      imo: imo ?? 0,
      periodIndex: periodIndex ?? 0,
      lines,
      cleanFuels,
    };
  }
  if (imo === undefined || periodIndex === undefined) {
    throw new Error("fixture is missing a required bunkering field");
  }
  return { imo, periodIndex, lines, cleanFuels };
}

function requirePort(value: unknown, partial: boolean): void {
  if (value === undefined && partial) {
    return;
  }
  if (value !== "Busan") {
    throw new Error("fixture port must be Busan");
  }
}

function requireExampleData(value: unknown): void {
  if (value === undefined) {
    return;
  }
  if (typeof value !== "boolean") {
    throw new Error("fixture example_data must be a boolean");
  }
}

function parseCleanFuelNames(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new Error("fixture clean_fuels must be a list of fuel types");
  }
  const names: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const entry = value[index];
    if (typeof entry !== "string" || entry.trim() === "") {
      throw new Error(`fixture clean_fuels[${index}] must be a non-empty string`);
    }
    const canonical = canonicalFuelType(entry);
    if (seen.has(canonical)) {
      throw new Error(`duplicate clean fuel ${canonical}`);
    }
    seen.add(canonical);
    names.push(canonical);
  }
  return names;
}

const SUPPLY_LINE_KEYS = new Set(["fuel_type", "tonnes"]);

function projectSupplies(value: unknown, partial: boolean): SupplyLine[] {
  if (value === undefined && partial) {
    return [];
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("fixture supplies must be a non-empty list");
  }
  return value.map((row, index) => {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      throw new Error(`fixture supplies[${index}] must be an object`);
    }
    const supply = row as Record<string, unknown>;
    const extra = Object.keys(supply)
      .filter((key) => !SUPPLY_LINE_KEYS.has(key))
      .sort();
    if (extra.length > 0) {
      throw new Error(
        `fixture supplies[${index}] only accepts fuel_type and tonnes; unknown field ${extra.join(", ")}.`,
      );
    }
    if (typeof supply.fuel_type !== "string" || supply.fuel_type.trim() === "") {
      throw new Error(`fixture supplies[${index}].fuel_type must be a non-empty string`);
    }
    if (!decimalString(supply.tonnes)) {
      throw new Error(`fixture supplies[${index}].tonnes must be a decimal string`);
    }
    return { fuelType: canonicalFuelType(supply.fuel_type), tonnes: supply.tonnes };
  });
}
