import { spawnSync } from "child_process";
import * as path from "path";
import { ComputeInput } from "./voyage";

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
