"""Cached THETIS-MRV public extract.

Reads fixtures/thetis/snapshot.json. Does not fetch EMSA and does not parse
the workbook. EU MRV scope is not IMO DCS. The workbook has no CII column,
no fuel-type split, and no deadweight or gross tonnage, so compute_cii is
not applied. derived_distance_nm is total CO2 in tonnes times 1000, divided
by CO2 per distance in kg per nautical mile.
"""

from __future__ import annotations

import json
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

from cii import ToolInputError

SNAPSHOT_PATH = Path(__file__).resolve().parents[1] / "fixtures" / "thetis" / "snapshot.json"
DISTANCE_PLACES = Decimal("0.000001")
DEFAULT_LIMIT = 20
MAX_LIMIT = 100

LOOKUP_FIELDS = {"imo", "year"}
SEARCH_FIELDS = {"name", "year", "ship_type", "limit"}

ROW_CAVEATS = [
    "public cross-check, this source has no CII.",
    "EU MRV scope is not IMO DCS. This row is not the bond KPI.",
    "The workbook has no fuel-type split and no deadweight or gross tonnage, so compute_cii is not applied.",
    "derived_distance_nm is total CO2 in tonnes times 1000, divided by CO2 per distance in kg per nautical mile. It is not an IMO DCS distance.",
]
SEARCH_CAVEATS = [
    "public cross-check, this source has no CII.",
    "EU MRV scope is not IMO DCS. These rows are not the bond KPI.",
]

_CACHE: dict | None = None


def lookup(arguments: dict) -> dict:
    """Return one cached public MRV row for an IMO, optionally in one year."""
    if not isinstance(arguments, dict):
        raise ToolInputError("INVALID_INPUT", "thetis_lookup arguments must be an object")
    _reject_unknown(arguments, LOOKUP_FIELDS)
    if "imo" not in arguments:
        raise ToolInputError("INVALID_INPUT", "missing imo")
    imo = _imo(arguments["imo"])
    year = _optional_year(arguments.get("year")) if "year" in arguments else None
    matches = [
        ship
        for ship in _cache()["ships"]
        if ship["imo"] == imo and (year is None or ship["year"] == year)
    ]
    if not matches:
        if year is None:
            raise ToolInputError("NOT_FOUND", f"no THETIS-MRV row for IMO {imo}")
        raise ToolInputError("NOT_FOUND", f"no THETIS-MRV row for IMO {imo} in {year}")
    matches.sort(key=lambda ship: ship["year"], reverse=True)
    return _row(matches[0])


def search(arguments: dict) -> dict:
    """Return cached rows whose name contains a substring."""
    if not isinstance(arguments, dict):
        raise ToolInputError("INVALID_INPUT", "thetis_search arguments must be an object")
    _reject_unknown(arguments, SEARCH_FIELDS)
    if "name" not in arguments:
        raise ToolInputError("INVALID_INPUT", "missing name")
    name = _name(arguments["name"])
    year = _optional_year(arguments.get("year")) if "year" in arguments else None
    ship_type = _ship_type(arguments.get("ship_type")) if "ship_type" in arguments else None
    limit = _limit(arguments.get("limit")) if "limit" in arguments else DEFAULT_LIMIT
    needle = name.casefold()
    type_needle = None if ship_type is None else ship_type.casefold()
    matches = []
    for ship in _cache()["ships"]:
        if needle not in ship["name"].casefold():
            continue
        if year is not None and ship["year"] != year:
            continue
        if type_needle is not None and type_needle not in ship["ship_type"].casefold():
            continue
        matches.append(ship)
    matches.sort(key=lambda ship: (ship["imo"], ship["year"]))
    return {
        "legal_kpi_source": False,
        "total": len(matches),
        "limit": limit,
        "ships": [_row(ship) for ship in matches[:limit]],
        "caveats": list(SEARCH_CAVEATS),
    }


def _cache() -> dict:
    global _CACHE
    if _CACHE is None:
        document = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
        _CACHE = {
            "source_url": document["source_url"],
            "ships": document["ships"],
        }
    return _CACHE


def _row(ship: dict) -> dict:
    derived = _derived_distance(ship["co2_tonnes"], ship["co2_per_distance_kg_per_nm"])
    caveats = list(ROW_CAVEATS)
    if derived is None:
        caveats.append("CO2 per distance is missing or not numeric, so distance was not derived.")
    return {
        "imo": ship["imo"],
        "name": ship["name"],
        "ship_type": ship["ship_type"],
        "year": ship["year"],
        "fuel_tonnes": ship["fuel_tonnes"],
        "co2_tonnes": ship["co2_tonnes"],
        "time_at_sea_hours": ship["time_at_sea_hours"],
        "co2_per_distance_kg_per_nm": ship["co2_per_distance_kg_per_nm"],
        "transport_work": dict(ship["transport_work"]),
        "derived_distance_nm": derived,
        "verifier": ship["verifier"],
        "source_url": _cache()["source_url"],
        "legal_kpi_source": False,
        "caveats": caveats,
    }


def _derived_distance(co2: str | None, intensity: str | None) -> str | None:
    if co2 is None or intensity is None:
        return None
    denominator = Decimal(intensity)
    if denominator == 0:
        return None
    value = (Decimal(co2) * Decimal(1000)) / denominator
    rendered = format(value.quantize(DISTANCE_PLACES, rounding=ROUND_HALF_UP), "f")
    return rendered.rstrip("0").rstrip(".")


def _imo(value) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ToolInputError("INVALID_INPUT", "imo must be an integer")
    if value < 1_000_000 or value > 9_999_999 or not _imo_check_digit(value):
        raise ToolInputError("INVALID_INPUT", "imo must be a 7-digit IMO number")
    return value


def _imo_check_digit(value: int) -> bool:
    digits = f"{value:07d}"
    total = sum(int(digit) * weight for digit, weight in zip(digits[:6], (7, 6, 5, 4, 3, 2)))
    return total % 10 == int(digits[6])


def _optional_year(value) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ToolInputError("INVALID_INPUT", "year must be an integer")
    if value < 2018 or value > 2030:
        raise ToolInputError("INVALID_INPUT", "year must be from 2018 to 2030")
    return value


def _name(value) -> str:
    if not isinstance(value, str) or value.strip() == "":
        raise ToolInputError("INVALID_INPUT", "name must be a non-empty string")
    return value.strip()


def _ship_type(value) -> str:
    if not isinstance(value, str) or value.strip() == "":
        raise ToolInputError("INVALID_INPUT", "ship_type must be a non-empty string")
    return value.strip()


def _limit(value) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= MAX_LIMIT:
        raise ToolInputError("INVALID_INPUT", "limit must be an integer from 1 to 100")
    return value


def _reject_unknown(arguments: dict, allowed: set[str]) -> None:
    unknown = sorted(set(arguments) - allowed)
    if unknown:
        names = ", ".join(unknown)
        raise ToolInputError("INVALID_INPUT", f"unknown field {names}")
