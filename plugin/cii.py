"""IMO operational CII reference calculator. Standard library only.

Attained CII is MEPC.352(78) G1. Carbon factors are MEPC.308(73) paragraph
2.2.1 as amended by MEPC.364(79). The reference line is MEPC.353(78) G2.
The required CII uses the Z factors in MEPC.338(76) as amended by
MEPC.400(83). Rating boundaries are MEPC.354(78) G4. G5 corrections in
MEPC.355(78) are not applied.

The numbers are a regulatory reference. They are not the bond target and
nothing here writes a period account.
"""

from __future__ import annotations

import copy
import json
import math
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation, localcontext
from pathlib import Path

PARAMS_PATH = Path(__file__).resolve().parents[1] / "fixtures" / "cii" / "params.json"
GRAMS_PER_TONNE = Decimal(1_000_000)
CII_SCALE = Decimal(1_000_000)
DISPLAY_PLACES = Decimal("1e-12")

METHOD_REFS = [
    "MEPC.352(78)",
    "MEPC.308(73)",
    "MEPC.364(79)",
    "MEPC.353(78)",
    "MEPC.338(76)",
    "MEPC.400(83)",
    "MEPC.354(78)",
    "MEPC.355(78)",
]

COMPUTE_FIELDS = {
    "ship_type",
    "capacity",
    "distance_nm",
    "fuels",
    "year",
    "capacity_unit",
    "apply_g5",
}
PARAMS_FIELDS = {"ship_type", "capacity", "year"}

# Keys are the normalized caller spelling. Values are params.json ids.
SHIP_ALIASES = {
    "bulk": "bulk",
    "bulk carrier": "bulk",
    "bulk_carrier": "bulk",
    "gas carrier": "gas_carrier",
    "gas_carrier": "gas_carrier",
    "tanker": "tanker",
    "oil tanker": "tanker",
    "container": "container",
    "container ship": "container",
    "containership": "container",
    "general cargo": "general_cargo",
    "general cargo ship": "general_cargo",
    "general_cargo": "general_cargo",
    "refrigerated cargo": "refrigerated_cargo",
    "refrigerated cargo carrier": "refrigerated_cargo",
    "refrigerated_cargo": "refrigerated_cargo",
    "combination carrier": "combination_carrier",
    "combination_carrier": "combination_carrier",
    "lng carrier": "lng_carrier",
    "lng_carrier": "lng_carrier",
    "ro-ro cargo ship (vehicle carrier)": "roro_vehicle",
    "ro-ro cargo (vehicle carrier)": "roro_vehicle",
    "roro vehicle": "roro_vehicle",
    "roro_vehicle": "roro_vehicle",
    "vehicle carrier": "roro_vehicle",
    "ro-ro cargo ship": "roro_cargo",
    "ro-ro cargo": "roro_cargo",
    "roro cargo": "roro_cargo",
    "roro_cargo": "roro_cargo",
    "ro-ro passenger ship": "roro_passenger",
    "ro-ro passenger": "roro_passenger",
    "roro passenger": "roro_passenger",
    "roro_passenger": "roro_passenger",
    "ro-ro passenger ship high-speed craft": "roro_passenger_hs",
    "ro-ro passenger high-speed": "roro_passenger_hs",
    "roro_passenger_hs": "roro_passenger_hs",
    "cruise": "cruise_passenger",
    "cruise passenger": "cruise_passenger",
    "cruise passenger ship": "cruise_passenger",
    "cruise_passenger": "cruise_passenger",
}

FUEL_ALIASES = {
    "hfo": "HFO",
    "heavy fuel oil": "HFO",
    "lfo": "LFO",
    "light fuel oil": "LFO",
    "mdo": "MDO",
    "marine diesel oil": "MDO",
    "diesel": "MDO",
    "gas oil": "MDO",
    "diesel/gas oil": "MDO",
    "mgo": "MGO",
    "marine gas oil": "MGO",
    "lng": "LNG",
    "liquefied natural gas": "LNG",
    "methanol": "methanol",
    "meoh": "methanol",
    "lpg_propane": "LPG_propane",
    "lpg propane": "LPG_propane",
    "propane": "LPG_propane",
    "lpg_butane": "LPG_butane",
    "lpg butane": "LPG_butane",
    "butane": "LPG_butane",
    "ethanol": "ethanol",
    "ethane": "ethane",
}

_PARAMS: dict | None = None


class ToolInputError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def params() -> dict:
    global _PARAMS
    if _PARAMS is None:
        _PARAMS = json.loads(PARAMS_PATH.read_text(encoding="utf-8"))
    return _PARAMS


def compute_cii(arguments: dict) -> dict:
    """Return attained CII and, when year is set, the regulatory reference."""
    if not isinstance(arguments, dict):
        raise ToolInputError("INVALID_INPUT", "compute_cii arguments must be an object")
    _reject_unknown(arguments, COMPUTE_FIELDS)
    for field in ("ship_type", "capacity", "distance_nm", "fuels"):
        if field not in arguments:
            raise ToolInputError("INVALID_INPUT", f"missing {field}")

    canonical, ship = _resolve_ship(arguments["ship_type"])
    capacity = _positive_number(arguments["capacity"], "capacity")
    distance = _positive_number(arguments["distance_nm"], "distance_nm")
    _check_capacity_unit(arguments.get("capacity_unit"), ship["capacity_unit"])
    apply_g5 = _optional_bool(arguments.get("apply_g5", False), "apply_g5")
    if "year" in arguments:
        year, z_text = _optional_year(arguments["year"])
    else:
        year, z_text = None, None
    co2_tonnes = _co2_tonnes(arguments["fuels"])

    with localcontext() as ctx:
        ctx.prec = 50
        ctx.rounding = ROUND_HALF_UP
        # MEPC.352(78) equation (1)–(3): M is grams of CO2, W = capacity * Dt.
        attained = (co2_tonnes * GRAMS_PER_TONNE) / (capacity * distance)
        scaled = attained * CII_SCALE
        band = _select_band(ship["bands"], capacity)
        reference_capacity = (
            Decimal(band["reference_capacity"])
            if band.get("reference_capacity") is not None
            else capacity
        )
        reference = Decimal(band["a"]) * (reference_capacity ** -Decimal(band["c"]))
        required = None
        if z_text is not None:
            required = reference * (1 - Decimal(z_text) / Decimal(100))
        rating = None
        if required is not None:
            rating = assign_rating(attained, required, band["exp_d"])

    attained_scaled, rounded = _scaled_integer(scaled)
    unit = ship["capacity_unit"]
    regulatory = {
        "reference": _decimal_str(reference),
        "required": None if required is None else _decimal_str(required),
        "rating": rating,
        "year": year,
        "z": z_text,
        "boundaries": None if required is None else _boundaries(required, band["exp_d"]),
        "regulatory_reference": True,
        "corrections": "none",
        "capacity_rule": _capacity_rule(ship, band, capacity, reference_capacity),
    }
    return {
        "ship_type": canonical,
        "attained_g": _decimal_str(attained),
        "attained_scaled": attained_scaled,
        "unit": f"gCO2/({unit}·nm)",
        "regulatory": regulatory,
        "method_refs": list(METHOD_REFS),
        "caveats": _caveats(
            apply_g5=apply_g5,
            year_omitted=year is None,
            rounded=rounded,
            capacity=capacity,
            reference_capacity=reference_capacity,
            unit=unit,
        ),
    }


def get_cii_params(arguments: dict) -> dict:
    """Return one ship type's rows from fixtures/cii/params.json."""
    if not isinstance(arguments, dict):
        raise ToolInputError("INVALID_INPUT", "get_cii_params arguments must be an object")
    _reject_unknown(arguments, PARAMS_FIELDS)
    if "ship_type" not in arguments:
        raise ToolInputError("INVALID_INPUT", "missing ship_type")
    canonical, ship = _resolve_ship(arguments["ship_type"])
    table = params()
    result = {
        "ship_type": canonical,
        "row": copy.deepcopy(ship),
        "cf": copy.deepcopy(table["cf"]),
        "z_table": copy.deepcopy(table["z"]),
        "method_refs": list(METHOD_REFS),
    }
    if "capacity" in arguments:
        capacity = _positive_number(arguments["capacity"], "capacity")
        band = _select_band(ship["bands"], capacity)
        reference_capacity = (
            Decimal(band["reference_capacity"])
            if band.get("reference_capacity") is not None
            else capacity
        )
        result["a"] = band["a"]
        result["c"] = band["c"]
        result["exp_d"] = list(band["exp_d"])
        result["capacity_rule"] = _capacity_rule(ship, band, capacity, reference_capacity)
    if "year" in arguments:
        year, z_text = _optional_year(arguments["year"])
        result["year"] = year
        result["z"] = z_text
    return result


def assign_rating(attained, required, exp_d) -> str:
    """Map attained CII onto A–E using MEPC.354(78) equation (3).

    The resolution prints the four boundaries and one worked example
    (required 10, attained 9, rating B). It does not print a closed
    inequality. Equality with the superior or lower boundary is the worse
    band. Equality with the upper boundary stays in C. Equality with the
    inferior boundary stays in D; E is only strictly above it:

    A: attained <  exp(d1) * required
    B: exp(d1) * required <= attained <  exp(d2) * required
    C: exp(d2) * required <= attained <= exp(d3) * required
    D: exp(d3) * required <  attained <= exp(d4) * required
    E: attained > exp(d4) * required
    """
    attained = Decimal(attained)
    required = Decimal(required)
    vectors = [Decimal(item) for item in exp_d]
    if len(vectors) != 4:
        raise ToolInputError("INVALID_INPUT", "exp(d) must contain d1, d2, d3, and d4")
    superior = required * vectors[0]
    lower = required * vectors[1]
    upper = required * vectors[2]
    inferior = required * vectors[3]
    if attained < superior:
        return "A"
    if attained < lower:
        return "B"
    if attained <= upper:
        return "C"
    if attained <= inferior:
        return "D"
    return "E"


def _caveats(
    *,
    apply_g5: bool,
    year_omitted: bool,
    rounded: bool,
    capacity: Decimal,
    reference_capacity: Decimal,
    unit: str,
) -> list[str]:
    caveats = []
    if apply_g5:
        caveats.append(
            "apply_g5 was set, but G5 corrections (MEPC.355(78)) are not implemented. "
            "The attained CII is the uncorrected MEPC.352(78) value."
        )
    caveats.append(
        'G5 correction factors and voyage adjustments (MEPC.355(78)) are not applied; '
        'corrections is "none".'
    )
    if reference_capacity != capacity:
        caveats.append(
            f"Reference line capacity is {_decimal_str(reference_capacity)} {unit} "
            "(MEPC.353(78) Table 1). Attained CII uses the ship's capacity "
            f"{_decimal_str(capacity)} {unit} (MEPC.352(78) paragraph 4.2)."
        )
    if year_omitted:
        caveats.append(
            "year was omitted, so required CII, Z, the rating, and the rating "
            "boundaries were not computed. The reference line does not depend on the year."
        )
    if rounded:
        caveats.append(
            "attained_scaled is attained CII times 10^6, rounded half away from zero "
            "to an integer."
        )
    return caveats


def _boundaries(required: Decimal, exp_d: list) -> dict:
    names = ("superior", "lower", "upper", "inferior")
    bounds = {
        name: _decimal_str(required * Decimal(factor))
        for name, factor in zip(names, exp_d)
    }
    bounds["exp_d"] = list(exp_d)
    return bounds


def _capacity_rule(ship: dict, band: dict, capacity: Decimal, reference_capacity: Decimal) -> dict:
    fixed = band.get("reference_capacity") is not None
    return {
        "unit": ship["capacity_unit"],
        "band": band["label"],
        "ship_capacity": _decimal_str(capacity),
        "reference_capacity": _decimal_str(reference_capacity),
        "attained_uses": "ship",
        "reference_uses": "fixed" if fixed else "ship",
    }


def _co2_tonnes(fuels) -> Decimal:
    if not isinstance(fuels, list) or not fuels:
        raise ToolInputError("INVALID_INPUT", "fuels must be a non-empty list")
    total = Decimal(0)
    for index, row in enumerate(fuels):
        if not isinstance(row, dict):
            raise ToolInputError("INVALID_INPUT", f"fuels[{index}] must be an object")
        extra = set(row) - {"type", "tonnes", "cf_tco2_per_t"}
        if extra:
            names = ", ".join(sorted(extra))
            raise ToolInputError(
                "INVALID_INPUT",
                f"fuels[{index}] only accepts type, tonnes, and an optional cf_tco2_per_t; "
                f"unknown field {names}.",
            )
        if "type" not in row or "tonnes" not in row:
            raise ToolInputError("INVALID_INPUT", f"fuels[{index}] needs type and tonnes")
        canonical, factor = _resolve_fuel(row["type"])
        # Voyage files carry the factor beside the tonnes. Project that field
        # away after checking it, and always multiply by the resolution CF.
        if "cf_tco2_per_t" in row:
            _check_stated_factor(row["cf_tco2_per_t"], factor, canonical, index)
        total += _tonnes(row["tonnes"], index) * factor
    return total


def _resolve_ship(name):
    if not isinstance(name, str) or not name.strip():
        raise ToolInputError("INVALID_INPUT", "ship_type must be a non-empty string")
    key = _normalize(name)
    canonical = SHIP_ALIASES.get(key)
    table = params()["ship_types"]
    if canonical is None or canonical not in table:
        raise ToolInputError(
            "UNSUPPORTED_SHIP_TYPE",
            f"unsupported ship type {name!r}. MEPC.353(78) Table 1 has no reference line for it.",
        )
    return canonical, table[canonical]


def _check_stated_factor(value, factor: Decimal, canonical: str, index: int) -> None:
    """A stated CF must match MEPC.308(73). The arithmetic does not use it."""
    if not isinstance(value, str):
        raise ToolInputError(
            "INVALID_INPUT",
            f"fuels[{index}].cf_tco2_per_t must be a decimal string, not a JSON number",
        )
    try:
        parsed = Decimal(value)
    except InvalidOperation:
        raise ToolInputError(
            "INVALID_INPUT",
            f"fuels[{index}].cf_tco2_per_t is not a decimal string",
        ) from None
    if parsed != factor:
        raise ToolInputError(
            "INVALID_INPUT",
            f"fuels[{index}].cf_tco2_per_t {value} does not match MEPC.308(73) factor "
            f"{_decimal_str(factor)} for {canonical}. compute_cii projects the fuel line "
            "to type and tonnes and uses the resolution factor.",
        )


def _resolve_fuel(name):
    if not isinstance(name, str) or not name.strip():
        raise ToolInputError("INVALID_INPUT", "fuel type must be a non-empty string")
    key = _normalize(name)
    if key == "lpg":
        raise ToolInputError(
            "UNSUPPORTED_FUEL",
            "LPG needs a grade: propane (CF 3.000) or butane (CF 3.030), MEPC.308(73) paragraph 2.2.1.",
        )
    canonical = FUEL_ALIASES.get(key)
    factors = params()["cf"]["factors"]
    if canonical is None or canonical not in factors:
        raise ToolInputError(
            "UNSUPPORTED_FUEL",
            f"unsupported fuel {name!r}. CF is taken from MEPC.308(73) as amended by MEPC.364(79).",
        )
    return canonical, Decimal(factors[canonical])


def _select_band(bands: list, capacity: Decimal) -> dict:
    for band in bands:
        minimum = band.get("min_inclusive")
        maximum = band.get("max_exclusive")
        if minimum is not None and capacity < Decimal(minimum):
            continue
        if maximum is not None and capacity >= Decimal(maximum):
            continue
        return band
    raise ToolInputError(
        "INVALID_INPUT",
        "no MEPC.353(78) capacity band covers this capacity",
    )


def _optional_year(value):
    if isinstance(value, bool) or not isinstance(value, int):
        raise ToolInputError("INVALID_INPUT", "year must be an integer")
    text = str(value)
    table = params()["z"]["by_year"]
    if text not in table:
        raise ToolInputError(
            "UNSUPPORTED_YEAR",
            f"year {value} has no reduction factor Z. MEPC.338(76) as amended by "
            "MEPC.400(83) defines Z for 2023 through 2030.",
        )
    return value, table[text]


def _check_capacity_unit(given, expected: str) -> None:
    if given is None:
        return
    if not isinstance(given, str):
        raise ToolInputError("INVALID_INPUT", "capacity_unit must be a string")
    unit = given.strip().upper()
    if unit not in {"DWT", "GT"}:
        raise ToolInputError("INVALID_INPUT", "capacity_unit must be DWT or GT")
    if unit != expected:
        raise ToolInputError(
            "CAPACITY_UNIT_MISMATCH",
            f"capacity_unit {unit} does not match this ship type, which uses {expected} "
            "(MEPC.352(78) paragraph 4.2).",
        )


def _optional_bool(value, field: str) -> bool:
    if not isinstance(value, bool):
        raise ToolInputError("INVALID_INPUT", f"{field} must be a boolean")
    return value


def _positive_number(value, field: str) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise ToolInputError("INVALID_INPUT", f"{field} must be a positive number")
    try:
        if isinstance(value, float):
            if not math.isfinite(value):
                raise InvalidOperation
            parsed = Decimal(str(value))
        elif isinstance(value, str):
            if value.strip() == "":
                raise InvalidOperation
            parsed = Decimal(value)
        else:
            parsed = Decimal(value)
    except InvalidOperation:
        raise ToolInputError("INVALID_INPUT", f"{field} must be a positive number") from None
    if not parsed.is_finite() or parsed <= 0:
        raise ToolInputError("INVALID_INPUT", f"{field} must be positive")
    return parsed


def _tonnes(value, index: int) -> Decimal:
    if not isinstance(value, str):
        raise ToolInputError(
            "INVALID_INPUT",
            f"fuels[{index}].tonnes must be a decimal string, not a JSON number",
        )
    try:
        parsed = Decimal(value)
    except InvalidOperation:
        raise ToolInputError(
            "INVALID_INPUT",
            f"fuels[{index}].tonnes is not a decimal string",
        ) from None
    if not parsed.is_finite() or parsed < 0:
        raise ToolInputError("INVALID_INPUT", f"fuels[{index}].tonnes must be zero or positive")
    return parsed


def _scaled_integer(scaled: Decimal) -> tuple[int, bool]:
    exact = scaled == scaled.to_integral_value()
    integer = int(scaled.to_integral_value(rounding=ROUND_HALF_UP))
    return integer, not exact


def _decimal_str(value: Decimal) -> str:
    quantized = value.quantize(DISPLAY_PLACES, rounding=ROUND_HALF_UP)
    text = format(quantized, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def _reject_unknown(arguments: dict, allowed: set[str]) -> None:
    unknown = sorted(set(arguments) - allowed)
    if unknown:
        names = ", ".join(unknown)
        raise ToolInputError("INVALID_INPUT", f"unknown field {names}")


def _normalize(value: str) -> str:
    return " ".join(value.strip().lower().split())
