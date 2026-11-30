#!/usr/bin/env python3
"""Turn one THETIS-MRV public workbook into fixtures/thetis/snapshot.json.

Stdlib only (zipfile + xml). The plugin never runs this script: lookup reads
the committed JSON. Download the workbook yourself; this command does not
contact EMSA.

    python3 scripts/export_thetis_snapshot.py \
        --xlsx "2024-v257-28112026-EU MRV Publication of information.xlsx" \
        --out fixtures/thetis/snapshot.json

The workbook cited in fixtures/thetis/SOURCE.md is the 2024 full-year file
EMSA generated on 28 Nov 2026 (version 257), downloaded 30 Nov 2026 from
https://mrv.emsa.europa.eu/api/public-emission-report/reporting-period-document/binary/2024/257
and linked from https://mrv.emsa.europa.eu/#public/emission-report.

Selection, so a re-run of that file writes the same ships: the sheet whose
name ends with "Full ERs"; the first 8 IMO numbers of each of Container ship,
Bulk carrier, Oil tanker, and Chemical tanker that have a positive fuel total,
a positive CO2 total, a positive time at sea, a numeric CO2-per-distance, and
a verifier name; plus the lowest-IMO bulk carrier whose CO2-per-distance is
not numeric (a real "Division by zero!" cell). Partial-year sheets are skipped.
"""

from __future__ import annotations

import argparse
import json
import zipfile
from decimal import Decimal, InvalidOperation
from pathlib import Path
from xml.etree import ElementTree as ET

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

# Row 3 headers in the 2024 publication. The first IMO / Name columns are the
# ship; a later IMO / Name pair is the company and is ignored.
HEADERS = {
    "imo": "IMO Number",
    "name": "Name",
    "ship_type": "Ship type",
    "year": "Reporting Period",
    "verifier": "Verifier Name",
    "fuel_tonnes": "Total fuel consumption [m tonnes]",
    "co2_tonnes": "Total CO₂ emissions [m tonnes]",
    "time_at_sea_hours": "Time spent at sea [hours]",
    "co2_per_distance_kg_per_nm": "CO₂ emissions per distance [kg CO₂ / n mile]",
    "co2_per_mass_g_per_t_nm": "CO₂ emissions per transport work (mass) [g CO₂ / m tonnes · n miles]",
    "co2_per_volume_g_per_m3_nm": "CO₂ emissions per transport work (volume) [g CO₂ / m³ · n miles]",
    "co2_per_dwt_carried_g_per_dwt_nm": "CO₂ emissions per transport work (dwt) [g CO₂ / dwt carried · n miles]",
    "co2_per_pax_g_per_pax_nm": "CO₂ emissions per transport work (pax) [g CO₂ / pax · n miles]",
    "co2_per_freight_g_per_t_nm": "CO₂ emissions per transport work (freight) [g CO₂ / m tonnes · n miles]",
}

KEEP_TYPES = ("Container ship", "Bulk carrier", "Oil tanker", "Chemical tanker")
PER_TYPE = 8
SOURCE_URL = "https://mrv.emsa.europa.eu/#public/emission-report"
WORKBOOK_YEAR = 2024
WORKBOOK_VERSION = 257
WORKBOOK_FILE = "2024-v257-28112026-EU MRV Publication of information.xlsx"
GENERATION_DATE = "2026-11-28"
DOWNLOADED = "2026-11-30"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--xlsx", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    ships = select(read_full_ers(args.xlsx))
    document = {
        "schema": 1,
        "source_url": SOURCE_URL,
        "workbook": {
            "year": WORKBOOK_YEAR,
            "file_name": WORKBOOK_FILE,
            "version": WORKBOOK_VERSION,
            "generation_date": GENERATION_DATE,
            "downloaded": DOWNLOADED,
            "sheet": "2024 Full ERs",
            "page": SOURCE_URL,
        },
        "ships": ships,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(document, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    counts: dict[str, int] = {}
    for ship in ships:
        counts[ship["ship_type"]] = counts.get(ship["ship_type"], 0) + 1
    print(f"wrote {len(ships)} ships to {args.out}")
    for name, count in counts.items():
        print(f"  {count:3} {name}")


def select(rows: list[dict]) -> list[dict]:
    chosen: list[dict] = []
    seen: set[int] = set()
    for ship_type in KEEP_TYPES:
        pool = [
            row
            for row in rows
            if row["ship_type"] == ship_type and _usable(row)
        ]
        pool.sort(key=lambda row: row["imo"])
        if len(pool) < PER_TYPE:
            raise SystemExit(f"{ship_type} has {len(pool)} usable rows, need {PER_TYPE}")
        for row in pool[:PER_TYPE]:
            chosen.append(row)
            seen.add(row["imo"])
    blanks = [
        row
        for row in rows
        if row["ship_type"] == "Bulk carrier"
        and row["co2_per_distance_kg_per_nm"] is None
        and row["imo"] not in seen
    ]
    if not blanks:
        raise SystemExit("no bulk carrier with a non-numeric CO2-per-distance")
    blanks.sort(key=lambda row: row["imo"])
    chosen.append(blanks[0])
    chosen.sort(key=lambda row: row["imo"])
    imos = [row["imo"] for row in chosen]
    if len(imos) != len(set(imos)):
        raise SystemExit("duplicate IMO in the selection")
    return chosen


def _usable(row: dict) -> bool:
    if not row["name"] or not row["verifier"]:
        return False
    if row["year"] != WORKBOOK_YEAR:
        return False
    for field in ("fuel_tonnes", "co2_tonnes", "time_at_sea_hours", "co2_per_distance_kg_per_nm"):
        text = row[field]
        if text is None:
            return False
        if Decimal(text) <= 0:
            return False
    return True


def read_full_ers(path: Path) -> list[dict]:
    with zipfile.ZipFile(path) as book:
        sheet_path = _full_ers_sheet(book)
        with book.open(sheet_path) as handle:
            return _parse_sheet(handle)


def _full_ers_sheet(book: zipfile.ZipFile) -> str:
    root = ET.fromstring(book.read("xl/workbook.xml"))
    rels = ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))
    rel_ns = "{http://schemas.openxmlformats.org/package/2006/relationships}"
    targets = {
        node.attrib["Id"]: node.attrib["Target"]
        for node in rels.findall(f"{rel_ns}Relationship")
    }
    office = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
    expected = f"{WORKBOOK_YEAR} Full ERs"
    for sheet in root.findall(f"{NS}sheets/{NS}sheet"):
        if sheet.attrib.get("name") == expected:
            target = targets[sheet.attrib[f"{office}id"]]
            return "xl/" + target.lstrip("/")
    raise SystemExit(f"workbook has no {expected} sheet")


def _parse_sheet(handle) -> list[dict]:
    columns: dict[str, int] | None = None
    rows: list[dict] = []
    for _event, elem in ET.iterparse(handle, events=("end",)):
        if elem.tag != f"{NS}row":
            continue
        number = int(elem.attrib.get("r", "0"))
        cells = _row_cells(elem)
        elem.clear()
        if number < 3:
            continue
        if number == 3:
            columns = _bind_headers(cells)
            continue
        if columns is None:
            raise SystemExit("header row 3 was missing")
        parsed = _parse_row(cells, columns)
        if parsed is not None:
            rows.append(parsed)
    if columns is None:
        raise SystemExit("header row 3 was missing")
    return rows


def _row_cells(row: ET.Element) -> dict[int, str]:
    cells: dict[int, str] = {}
    for cell in row.findall(f"{NS}c"):
        ref = cell.attrib.get("r", "")
        letters = "".join(ch for ch in ref if ch.isalpha())
        index = 0
        for ch in letters:
            index = index * 26 + ord(ch) - 64
        cells[index] = _cell_text(cell)
    return cells


def _cell_text(cell: ET.Element) -> str:
    inline = cell.find(f"{NS}is")
    if inline is not None:
        parts = [node.text or "" for node in inline.iter(f"{NS}t")]
        return "".join(parts).strip()
    value = cell.find(f"{NS}v")
    if value is not None and value.text is not None:
        return value.text.strip()
    return ""


def _bind_headers(cells: dict[int, str]) -> dict[str, int]:
    found: dict[str, int] = {}
    for index in sorted(cells):
        header = cells[index]
        for field, expected in HEADERS.items():
            if field in found:
                continue
            if header == expected:
                found[field] = index
    missing = [field for field in HEADERS if field not in found]
    if missing:
        raise SystemExit("missing headers: " + ", ".join(missing))
    return found


def _parse_row(cells: dict[int, str], columns: dict[str, int]) -> dict | None:
    def raw(field: str) -> str:
        return cells.get(columns[field], "").strip()

    imo = _imo(raw("imo"))
    year = _year(raw("year"))
    if imo is None or year is None:
        return None
    transport = {
        "co2_per_mass_g_per_t_nm": _decimal(raw("co2_per_mass_g_per_t_nm")),
        "co2_per_volume_g_per_m3_nm": _decimal(raw("co2_per_volume_g_per_m3_nm")),
        "co2_per_dwt_carried_g_per_dwt_nm": _decimal(raw("co2_per_dwt_carried_g_per_dwt_nm")),
        "co2_per_pax_g_per_pax_nm": _decimal(raw("co2_per_pax_g_per_pax_nm")),
        "co2_per_freight_g_per_t_nm": _decimal(raw("co2_per_freight_g_per_t_nm")),
    }
    return {
        "imo": imo,
        "name": raw("name"),
        "ship_type": raw("ship_type"),
        "year": year,
        "fuel_tonnes": _decimal(raw("fuel_tonnes")),
        "co2_tonnes": _decimal(raw("co2_tonnes")),
        "time_at_sea_hours": _decimal(raw("time_at_sea_hours")),
        "co2_per_distance_kg_per_nm": _decimal(raw("co2_per_distance_kg_per_nm")),
        "transport_work": transport,
        "verifier": raw("verifier"),
    }


def _imo(text: str) -> int | None:
    number = _decimal(text)
    if number is None or "." in number:
        return None
    value = int(number)
    if value < 1_000_000 or value > 9_999_999:
        return None
    digits = f"{value:07d}"
    total = sum(int(digit) * weight for digit, weight in zip(digits[:6], (7, 6, 5, 4, 3, 2)))
    if total % 10 != int(digits[6]):
        return None
    return value


def _year(text: str) -> int | None:
    number = _decimal(text)
    if number is None or "." in number:
        return None
    value = int(number)
    if value < 2018 or value > 2030:
        return None
    return value


def _decimal(text: str) -> str | None:
    if text == "" or text.upper() in {"N/A", "NA"} or "DIVISION" in text.upper():
        return None
    try:
        value = Decimal(text)
    except InvalidOperation:
        return None
    if not value.is_finite():
        return None
    rendered = format(value, "f")
    if "." in rendered:
        rendered = rendered.rstrip("0").rstrip(".")
    return rendered or "0"


if __name__ == "__main__":
    main()
