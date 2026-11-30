"""THETIS-MRV cache lookup. The snapshot is the offline extract; nothing here
contacts EMSA or parses the workbook."""

import ast
import json
import sys
import unittest
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "plugin"))

import thetis  # noqa: E402

SNAPSHOT_PATH = ROOT / "fixtures" / "thetis" / "snapshot.json"
SOURCE_PATH = ROOT / "fixtures" / "thetis" / "SOURCE.md"
MARINANET_PATH = ROOT / "fixtures" / "marinanet" / "mock.json"
PHRASE = "public cross-check, this source has no CII"


def load_snapshot():
    return json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))


def keys_of(value):
    found = set()
    if isinstance(value, dict):
        for key, item in value.items():
            found.add(key)
            found.update(keys_of(item))
    elif isinstance(value, list):
        for item in value:
            found.update(keys_of(item))
    return found


def derived_nm(co2_tonnes: str, kg_per_nm: str) -> str:
    """total CO2 tonnes * 1000 / (kg CO2 per n mile), 6 decimal places."""
    value = (Decimal(co2_tonnes) * Decimal(1000)) / Decimal(kg_per_nm)
    rendered = format(value.quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP), "f")
    return rendered.rstrip("0").rstrip(".")


class ThetisSnapshotTest(unittest.TestCase):
    def test_snapshot_is_the_committed_2024_extract(self):
        document = load_snapshot()
        self.assertEqual(document["source_url"], "https://mrv.emsa.europa.eu/#public/emission-report")
        self.assertEqual(document["workbook"]["year"], 2024)
        self.assertEqual(document["workbook"]["downloaded"], "2026-11-30")
        self.assertEqual(document["workbook"]["sheet"], "2024 Full ERs")
        ships = document["ships"]
        self.assertGreaterEqual(len(ships), 24)
        types = {ship["ship_type"] for ship in ships}
        self.assertIn("Container ship", types)
        self.assertIn("Bulk carrier", types)
        self.assertIn("Oil tanker", types)
        self.assertIn("Chemical tanker", types)
        imos = [ship["imo"] for ship in ships]
        self.assertEqual(len(imos), len(set(imos)))
        source = SOURCE_PATH.read_text(encoding="utf-8")
        self.assertIn("https://mrv.emsa.europa.eu/#public/emission-report", source)
        self.assertIn("2024", source)
        self.assertIn("30 Nov 2026", source)
        self.assertIn("scripts/export_thetis_snapshot.py", source)

    def test_marinanet_mock_is_a_commercial_stand_in(self):
        document = json.loads(MARINANET_PATH.read_text(encoding="utf-8"))
        self.assertEqual(document["kind"], "commercial-API stand-in")
        self.assertFalse(document["network_calls"])
        self.assertFalse(document["public_api"])

    def test_plugin_runtime_does_not_fetch_or_parse_xlsx(self):
        banned = {"urllib", "http", "socket", "zipfile", "requests"}
        for path in (ROOT / "plugin").rglob("*.py"):
            tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    modules = [alias.name.split(".")[0] for alias in node.names]
                elif isinstance(node, ast.ImportFrom) and node.module:
                    modules = [node.module.split(".")[0]]
                else:
                    continue
                for module in modules:
                    self.assertNotIn(module, banned, f"{path.name} imports {module}")


class ThetisLookupTest(unittest.TestCase):
    def setUp(self):
        self.document = load_snapshot()
        self.ship = next(
            ship
            for ship in self.document["ships"]
            if ship["ship_type"] == "Container ship" and ship["co2_per_distance_kg_per_nm"]
        )

    def test_lookup_returns_the_public_row_and_derived_distance(self):
        result = thetis.lookup({"imo": self.ship["imo"]})
        self.assertEqual(result["imo"], self.ship["imo"])
        self.assertEqual(result["name"], self.ship["name"])
        self.assertEqual(result["ship_type"], self.ship["ship_type"])
        self.assertEqual(result["year"], 2024)
        self.assertEqual(result["fuel_tonnes"], self.ship["fuel_tonnes"])
        self.assertEqual(result["co2_tonnes"], self.ship["co2_tonnes"])
        self.assertEqual(result["time_at_sea_hours"], self.ship["time_at_sea_hours"])
        self.assertEqual(result["co2_per_distance_kg_per_nm"], self.ship["co2_per_distance_kg_per_nm"])
        self.assertEqual(result["verifier"], self.ship["verifier"])
        self.assertEqual(result["transport_work"], self.ship["transport_work"])
        self.assertEqual(
            result["derived_distance_nm"],
            derived_nm(self.ship["co2_tonnes"], self.ship["co2_per_distance_kg_per_nm"]),
        )
        self.assertEqual(result["source_url"], self.document["source_url"])
        self.assertIs(result["legal_kpi_source"], False)
        self.assertTrue(any(PHRASE in item for item in result["caveats"]))
        self.assertTrue(any("IMO DCS" in item for item in result["caveats"]))
        self.assert_no_cii_field(result)

    def test_lookup_by_imo_and_year(self):
        result = thetis.lookup({"imo": self.ship["imo"], "year": 2024})
        self.assertEqual(result["name"], self.ship["name"])
        with self.assertRaises(thetis.ToolInputError) as caught:
            thetis.lookup({"imo": self.ship["imo"], "year": 2025})
        self.assertEqual(caught.exception.code, "NOT_FOUND")

    def test_search_name_substring_includes_the_lookup_row(self):
        token = unique_name_token(self.document["ships"], self.ship)
        result = thetis.search({"name": token.lower()})
        self.assertIs(result["legal_kpi_source"], False)
        self.assertGreaterEqual(result["total"], 1)
        imos = [row["imo"] for row in result["ships"]]
        self.assertIn(self.ship["imo"], imos)
        matched = next(row for row in result["ships"] if row["imo"] == self.ship["imo"])
        self.assertEqual(matched["fuel_tonnes"], self.ship["fuel_tonnes"])
        self.assertEqual(matched["verifier"], self.ship["verifier"])
        self.assertEqual(matched["year"], 2024)
        self.assertIs(matched["legal_kpi_source"], False)
        self.assert_no_cii_field(result)

    def test_search_filters_ship_type_year_and_limit(self):
        result = thetis.search({"name": "a", "ship_type": "tanker", "year": 2024, "limit": 2})
        self.assertEqual(result["limit"], 2)
        self.assertEqual(len(result["ships"]), 2)
        self.assertGreater(result["total"], 2)
        for row in result["ships"]:
            self.assertIn("tanker", row["ship_type"].lower())
            self.assertIn("a", row["name"].lower())
            self.assertEqual(row["year"], 2024)
            self.assert_no_cii_field(row)
        bulk = thetis.search({"name": "a", "ship_type": "bulk carrier", "year": 2024})
        self.assertGreater(bulk["total"], 0)
        self.assertTrue(all(row["ship_type"] == "Bulk carrier" for row in bulk["ships"]))

    def test_missing_numeric_intensity_does_not_invent_a_distance(self):
        blank = next(ship for ship in self.document["ships"] if ship["co2_per_distance_kg_per_nm"] is None)
        result = thetis.lookup({"imo": blank["imo"], "year": blank["year"]})
        self.assertIsNone(result["co2_per_distance_kg_per_nm"])
        self.assertIsNone(result["derived_distance_nm"])
        self.assertIs(result["legal_kpi_source"], False)
        self.assert_no_cii_field(result)

    def test_demo_imo_is_not_in_the_public_extract(self):
        # 1234567 is the synthetic bond IMO. It passes the IMO check digit and
        # is still absent from the 2024 extract.
        with self.assertRaises(thetis.ToolInputError) as caught:
            thetis.lookup({"imo": 1234567, "year": 2024})
        self.assertEqual(caught.exception.code, "NOT_FOUND")
        self.assertIn("1234567", caught.exception.message)

    def test_invalid_input(self):
        cases = [
            ({}, "imo"),
            ({"imo": "8714205"}, "imo"),
            ({"imo": True}, "imo"),
            ({"imo": 1234568}, "imo"),
            ({"imo": self.ship["imo"], "year": True}, "year"),
            ({"imo": self.ship["imo"], "year": 2017}, "year"),
            ({"imo": self.ship["imo"], "cii": 1}, "cii"),
            ({"imo": self.ship["imo"], "name": "msc"}, "name"),
        ]
        for arguments, field in cases:
            with self.assertRaises(thetis.ToolInputError) as caught:
                thetis.lookup(arguments)
            self.assertEqual(caught.exception.code, "INVALID_INPUT", arguments)
            self.assertIn(field, caught.exception.message)

        with self.assertRaises(thetis.ToolInputError) as caught:
            thetis.search({})
        self.assertEqual(caught.exception.code, "INVALID_INPUT")
        self.assertIn("name", caught.exception.message)
        for arguments in (
            {"name": "  "},
            {"name": "msc", "limit": 0},
            {"name": "msc", "ship_type": ""},
            {"name": "msc", "year": "2024"},
            {"name": "msc", "extra": 1},
        ):
            with self.assertRaises(thetis.ToolInputError) as caught:
                thetis.search(arguments)
            self.assertEqual(caught.exception.code, "INVALID_INPUT", arguments)

    def test_search_miss_is_an_empty_list(self):
        result = thetis.search({"name": "this-name-is-not-in-the-extract", "year": 2024})
        self.assertEqual(result["total"], 0)
        self.assertEqual(result["ships"], [])
        self.assertIs(result["legal_kpi_source"], False)
        self.assertTrue(any(PHRASE in item for item in result["caveats"]))

    def assert_no_cii_field(self, payload):
        for key in keys_of(payload):
            self.assertNotIn("cii", key.lower())
            self.assertNotIn(key.lower(), {"aer", "rating", "attained_g", "attained_scaled"})


def unique_name_token(ships, ship) -> str:
    for token in ship["name"].replace("-", " ").split():
        if len(token) < 4:
            continue
        hits = [row for row in ships if token.lower() in row["name"].lower()]
        if hits == [ship]:
            return token
    raise AssertionError(f"no unique name token in {ship['name']}")


if __name__ == "__main__":
    unittest.main()
