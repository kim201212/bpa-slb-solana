"""Golden tests for the IMO CII calculator.

Expected attained values are exact integer arithmetic at scale 10^6.
Reference lines are the MEPC.353(78) power function, compared at relative
tolerance 1e-9. Rating letters follow MEPC.354(78) section 4.6 and the
worked example in that resolution (required CII 10, attained 9 rates B).
"""

import ast
import json
import sys
import unittest
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "plugin"))

import cii  # noqa: E402

PARAMS_PATH = ROOT / "fixtures" / "cii" / "params.json"
MET_PATH = ROOT / "fixtures" / "dcs" / "container-met.json"
MISS_PATH = ROOT / "fixtures" / "dcs" / "container-miss.json"
BULK_PATH = ROOT / "fixtures" / "dcs" / "bulk-carrier.json"

REL = Decimal("1e-9")


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def fixture_args(doc, year=2026, **extra):
    args = {
        "ship_type": doc["ship_type"],
        "capacity": doc["capacity_dwt"],
        "distance_nm": doc["distance_nm"],
        "fuels": [{"type": row["type"], "tonnes": row["tonnes"]} for row in doc["fuels"]],
    }
    if year is not None:
        args["year"] = year
    args.update(extra)
    return args


def reference_line(a, capacity, c):
    """CII_ref = a * Capacity^(-c), MEPC.353(78) equation (1)."""
    return Decimal(a) * (Decimal(capacity) ** -Decimal(c))


class AttainedCiiTest(unittest.TestCase):
    def test_container_met_fixture_is_exact(self):
        # Canonical met document from ARCHITECTURE.md.
        # M = 1000 t * 3.114 tCO2/t = 3114 t CO2 = 3,114,000,000 g CO2
        #   (MEPC.352(78): FC in grams; 1 t = 10^6 g).
        # W = 100,000 DWT * 10,000 nm.
        # attained = 3,114,000,000 / 1,000,000,000 = 3.114 gCO2/DWT-nm.
        # attained_scaled = 3.114 * 10^6 = 3,114,000.
        doc = load(MET_PATH)
        result = cii.compute_cii(fixture_args(doc, year=None))
        self.assertEqual(result["attained_g"], "3.114")
        self.assertEqual(result["attained_scaled"], 3114000)
        self.assertTrue(result["regulatory"]["regulatory_reference"])
        self.assertEqual(result["regulatory"]["corrections"], "none")
        self.assertTrue(any("MEPC.355(78)" in item for item in result["caveats"]))

    def test_fixture_fuel_line_is_projected_before_the_arithmetic(self):
        # The canonical document stores cf_tco2_per_t next to tonnes.
        # compute_cii checks that factor and then uses {type, tonnes} only.
        doc = load(MET_PATH)
        result = cii.compute_cii(
            {
                "ship_type": doc["ship_type"],
                "capacity": doc["capacity_dwt"],
                "distance_nm": doc["distance_nm"],
                "capacity_unit": "DWT",
                "fuels": doc["fuels"],
            }
        )
        self.assertEqual(result["attained_scaled"], 3114000)

    def test_stated_fuel_factor_must_match_the_resolution(self):
        with self.assertRaises(cii.ToolInputError) as caught:
            cii.compute_cii(
                {
                    "ship_type": "container",
                    "capacity": 100000,
                    "distance_nm": 10000,
                    "fuels": [{"type": "HFO", "tonnes": "1000", "cf_tco2_per_t": "3.000"}],
                }
            )
        self.assertIn("cf_tco2_per_t", caught.exception.message)
        self.assertEqual(caught.exception.code, "INVALID_INPUT")

    def test_unknown_fuel_field_is_still_rejected(self):
        with self.assertRaises(cii.ToolInputError) as caught:
            cii.compute_cii(
                {
                    "ship_type": "container",
                    "capacity": 100000,
                    "distance_nm": 10000,
                    "fuels": [{"type": "HFO", "tonnes": "1000", "note": "extra"}],
                }
            )
        self.assertIn("unknown field", caught.exception.message)

    def test_container_miss_fixture_is_exact(self):
        # 2000 t * 3.114 = 6228 t CO2 = 6,228,000,000 g.
        # attained = 6,228,000,000 / 1,000,000,000 = 6.228.
        # attained_scaled = 6,228,000.
        doc = load(MISS_PATH)
        result = cii.compute_cii(fixture_args(doc, year=None))
        self.assertEqual(result["attained_g"], "6.228")
        self.assertEqual(result["attained_scaled"], 6228000)

    def test_bulk_fixture_attained_and_reference_line(self):
        # 1000 t HFO * 3.114 = 3114 t CO2 = 3,114,000,000 g.
        # W = 80,000 DWT * 10,000 nm = 800,000,000.
        # attained = 3,114,000,000 / 800,000,000 = 3.8925 gCO2/DWT-nm.
        # attained_scaled = 3,892,500.
        # CII_ref = 4745 * 80000^(-0.622). 80,000 is below the 279,000 cap.
        doc = load(BULK_PATH)
        result = cii.compute_cii(fixture_args(doc, year=2026))
        self.assertEqual(result["attained_g"], "3.8925")
        self.assertEqual(result["attained_scaled"], 3892500)
        expected = reference_line(4745, 80000, "0.622")
        got = Decimal(result["regulatory"]["reference"])
        self.assertLess(abs(got - expected) / expected, REL)
        self.assertEqual(result["regulatory"]["capacity_rule"]["reference_capacity"], "80000")

    def test_tanker_uses_tanker_reference_line(self):
        # Same transport work and fuel as the bulk fixture, so attained is
        # again 3.8925. The reference line is the tanker row:
        # 5247 * 80000^(-0.610), MEPC.353(78) Table 1. No capacity cap.
        result = cii.compute_cii(
            {
                "ship_type": "tanker",
                "capacity": 80000,
                "distance_nm": 10000,
                "year": 2026,
                "fuels": [{"type": "HFO", "tonnes": "1000"}],
            }
        )
        self.assertEqual(result["attained_scaled"], 3892500)
        expected = reference_line(5247, 80000, "0.610")
        got = Decimal(result["regulatory"]["reference"])
        self.assertLess(abs(got - expected) / expected, REL)
        self.assertEqual(result["regulatory"]["capacity_rule"]["unit"], "DWT")
        self.assertEqual(
            result["regulatory"]["boundaries"]["exp_d"],
            ["0.82", "0.93", "1.08", "1.28"],
        )

    def test_cruise_passenger_uses_gross_tonnage(self):
        # GT-based type, MEPC.352(78) paragraph 4.2.
        # 1000 t HFO * 3.114 = 3114 t = 3,114,000,000 g.
        # W = 50,000 GT * 10,000 nm = 500,000,000.
        # attained = 6.228 gCO2/GT-nm. attained_scaled = 6,228,000.
        # CII_ref = 930 * 50000^(-0.383), MEPC.353(78) Table 1.
        result = cii.compute_cii(
            {
                "ship_type": "cruise passenger ship",
                "capacity": 50000,
                "capacity_unit": "GT",
                "distance_nm": 10000,
                "year": 2026,
                "fuels": [{"type": "HFO", "tonnes": "1000"}],
            }
        )
        self.assertEqual(result["attained_g"], "6.228")
        self.assertEqual(result["attained_scaled"], 6228000)
        self.assertEqual(result["unit"], "gCO2/(GT·nm)")
        expected = reference_line(930, 50000, "0.383")
        got = Decimal(result["regulatory"]["reference"])
        self.assertLess(abs(got - expected) / expected, REL)

    def test_mixed_fuels_sum_before_dividing(self):
        # 500 t HFO * 3.114 = 1,557 t CO2.
        # 500 t MDO * 3.206 = 1,603 t CO2.
        # Sum = 3,160 t = 3,160,000,000 g.
        # W = 100,000 * 10,000. attained = 3.16. scaled = 3,160,000.
        result = cii.compute_cii(
            {
                "ship_type": "container",
                "capacity": 100000,
                "distance_nm": 10000,
                "fuels": [
                    {"type": "HFO", "tonnes": "500"},
                    {"type": "MDO", "tonnes": "500"},
                ],
            }
        )
        self.assertEqual(Decimal(result["attained_g"]), Decimal("3.16"))
        self.assertEqual(result["attained_scaled"], 3160000)

    def test_lng_and_methanol_conversion_factors(self):
        # 1000 t * CF / (100000 * 10000) * 1e6 = CF exactly, for these inputs.
        # LNG CF 2.750 and methanol CF 1.375, MEPC.308(73) paragraph 2.2.1.
        common = {
            "ship_type": "container",
            "capacity": 100000,
            "distance_nm": 10000,
        }
        lng = cii.compute_cii({**common, "fuels": [{"type": "LNG", "tonnes": "1000"}]})
        methanol = cii.compute_cii(
            {**common, "fuels": [{"type": "methanol", "tonnes": "1000"}]}
        )
        self.assertEqual(Decimal(lng["attained_g"]), Decimal("2.750"))
        self.assertEqual(lng["attained_scaled"], 2750000)
        self.assertEqual(methanol["attained_g"], "1.375")
        self.assertEqual(methanol["attained_scaled"], 1375000)

    def test_bulk_reference_capacity_is_capped_at_279000(self):
        # Attained still uses the ship's 300,000 DWT:
        # 3,114,000,000 g / (300,000 * 10,000) = 1.038; scaled = 1,038,000.
        # The reference line uses capacity 279,000, MEPC.353(78) Table 1.
        result = cii.compute_cii(
            {
                "ship_type": "bulk carrier",
                "capacity": 300000,
                "distance_nm": 10000,
                "year": 2026,
                "fuels": [{"type": "HFO", "tonnes": "1000"}],
            }
        )
        self.assertEqual(result["attained_g"], "1.038")
        self.assertEqual(result["attained_scaled"], 1038000)
        rule = result["regulatory"]["capacity_rule"]
        self.assertEqual(rule["ship_capacity"], "300000")
        self.assertEqual(rule["reference_capacity"], "279000")
        expected = reference_line(4745, 279000, "0.622")
        got = Decimal(result["regulatory"]["reference"])
        self.assertLess(abs(got - expected) / expected, REL)
        self.assertTrue(any("279000" in item for item in result["caveats"]))


class RequiredCiiAndRatingTest(unittest.TestCase):
    def test_container_2026_required_cii_is_about_6_338(self):
        # CII_ref = 1984 * 100000^(-0.489) ≈ 7.121011.
        # Z(2026) = 11, MEPC.338(76) as amended by MEPC.400(83).
        # Required = 7.121011 * (1 - 11/100) = 7.121011 * 0.89 ≈ 6.3377,
        # which prints as about 6.338. The bond target 5.000 is a different number.
        result = cii.compute_cii(
            {
                "ship_type": "container",
                "capacity": 100000,
                "distance_nm": 10000,
                "year": 2026,
                "fuels": [{"type": "HFO", "tonnes": "1000"}],
            }
        )
        reg = result["regulatory"]
        ref = Decimal(reg["reference"])
        req = Decimal(reg["required"])
        independent = reference_line(1984, 100000, "0.489")
        self.assertLess(abs(ref - independent) / independent, REL)
        self.assertLess(abs(ref - Decimal("7.121")), Decimal("0.0005"))
        self.assertLess(abs(req - Decimal("6.338")), Decimal("0.0005"))
        self.assertLess(abs(req - ref * Decimal("0.89")) / ref, REL)
        self.assertEqual(reg["z"], "11")
        self.assertEqual(reg["year"], 2026)
        self.assertTrue(reg["regulatory_reference"])
        self.assertEqual(reg["corrections"], "none")
        # 3.114 is below the superior boundary (required * 0.83 ≈ 5.260), so A.
        self.assertEqual(reg["rating"], "A")
        self.assertIn("MEPC.353(78)", result["method_refs"])
        self.assertIn("MEPC.400(83)", result["method_refs"])
        self.assertIn("MEPC.354(78)", result["method_refs"])

    def test_container_miss_rates_c_in_2026(self):
        # Attained 6.228. Required ≈ 6.3377.
        # Boundaries are required times 0.83 / 0.94 / 1.07 / 1.19.
        # lower ≈ 5.957, upper ≈ 6.781. 5.957 <= 6.228 <= 6.781, so C.
        doc = load(MISS_PATH)
        result = cii.compute_cii(fixture_args(doc, year=2026))
        self.assertEqual(result["regulatory"]["rating"], "C")

    def test_z_step_from_2026_to_2027_moves_the_bulk_rating(self):
        # Bulk fixture attained is exactly 3.8925.
        # CII_ref = 4745 * 80000^(-0.622) ≈ 4.2316938944.
        # 2026 Z = 11. Required = ref * 0.89 ≈ 3.7662075660.
        #   upper = required * 1.06 ≈ 3.99218. 3.540 <= 3.8925 <= 3.992, so C.
        # 2027 Z = 13.625. Required = ref * 0.86375 ≈ 3.6551256013.
        #   upper = required * 1.06 ≈ 3.87443. 3.8925 > upper and
        #   inferior = required * 1.18 ≈ 4.313, so D.
        doc = load(BULK_PATH)
        y2026 = cii.compute_cii(fixture_args(doc, year=2026))
        y2027 = cii.compute_cii(fixture_args(doc, year=2027))
        ref = reference_line(4745, 80000, "0.622")
        req_2026 = ref * Decimal("0.89")
        req_2027 = ref * (1 - Decimal("13.625") / Decimal(100))
        attained = Decimal("3.8925")
        self.assertLess(abs(Decimal(y2026["regulatory"]["required"]) - req_2026) / req_2026, REL)
        self.assertLess(abs(Decimal(y2027["regulatory"]["required"]) - req_2027) / req_2027, REL)
        self.assertEqual(y2026["regulatory"]["z"], "11")
        self.assertEqual(y2027["regulatory"]["z"], "13.625")
        self.assertLess(attained, req_2026 * Decimal("1.06"))
        self.assertGreater(attained, req_2026 * Decimal("0.94"))
        self.assertGreater(attained, req_2027 * Decimal("1.06"))
        self.assertLessEqual(attained, req_2027 * Decimal("1.18"))
        self.assertEqual(y2026["regulatory"]["rating"], "C")
        self.assertEqual(y2027["regulatory"]["rating"], "D")

    def test_rating_boundaries_follow_the_g4_worked_example(self):
        # MEPC.354(78): required CII 10 gCO2/(dwt·nm) for a bulk carrier gives
        # boundaries 8.6, 9.4, 10.6, 11.8. Attained 9 is rating B.
        # The resolution does not print a closed inequality table. Equality
        # with the superior or lower boundary is the worse band. Equality
        # with the upper boundary stays in C. Equality with the inferior
        # boundary stays in D; E is only strictly above it:
        #   A: attained <  exp(d1)*required
        #   B: exp(d1)*required <= attained <  exp(d2)*required
        #   C: exp(d2)*required <= attained <= exp(d3)*required
        #   D: exp(d3)*required <  attained <= exp(d4)*required
        #   E: attained > exp(d4)*required
        required = Decimal(10)
        exp_d = [Decimal(item) for item in ("0.86", "0.94", "1.06", "1.18")]
        self.assertEqual(cii.assign_rating(Decimal(9), required, exp_d), "B")
        superior, lower, upper, inferior = (required * item for item in exp_d)
        self.assertEqual((superior, lower, upper, inferior), (Decimal("8.6"), Decimal("9.4"), Decimal("10.6"), Decimal("11.8")))
        self.assertEqual(cii.assign_rating(superior - Decimal("0.0001"), required, exp_d), "A")
        self.assertEqual(cii.assign_rating(superior, required, exp_d), "B")
        self.assertEqual(cii.assign_rating(lower, required, exp_d), "C")
        self.assertEqual(cii.assign_rating(upper, required, exp_d), "C")
        self.assertEqual(cii.assign_rating(upper + Decimal("0.0001"), required, exp_d), "D")
        self.assertEqual(cii.assign_rating(inferior, required, exp_d), "D")
        self.assertEqual(cii.assign_rating(inferior + Decimal("0.0001"), required, exp_d), "E")


class ParamsAndCaveatsTest(unittest.TestCase):
    def test_params_file_holds_the_published_tables(self):
        params = load(PARAMS_PATH)
        factors = params["cf"]["factors"]
        self.assertEqual(factors["HFO"], "3.114")
        self.assertEqual(factors["LFO"], "3.151")
        self.assertEqual(factors["MDO"], "3.206")
        self.assertEqual(factors["MGO"], "3.206")
        self.assertEqual(factors["LNG"], "2.750")
        self.assertEqual(factors["methanol"], "1.375")
        self.assertIn("MEPC.308(73)", json.dumps(params["cf"]))
        container = params["ship_types"]["container"]["bands"][0]
        self.assertEqual(container["a"], "1984")
        self.assertEqual(container["c"], "0.489")
        self.assertEqual(container["exp_d"], ["0.83", "0.94", "1.07", "1.19"])
        bulk_bands = params["ship_types"]["bulk"]["bands"]
        capped = next(band for band in bulk_bands if band["reference_capacity"] == "279000")
        self.assertEqual(capped["a"], "4745")
        self.assertEqual(capped["c"], "0.622")
        self.assertEqual(capped["exp_d"], ["0.86", "0.94", "1.06", "1.18"])
        years = params["z"]["by_year"]
        self.assertEqual(
            [years[str(year)] for year in range(2023, 2031)],
            ["5", "7", "9", "11", "13.625", "16.250", "18.875", "21.500"],
        )
        self.assertIn("MEPC.338(76)", json.dumps(params["z"]))
        self.assertIn("MEPC.400(83)", json.dumps(params["z"]))
        self.assertIn("MEPC.353(78)", json.dumps(params["ship_types"]["container"]))
        self.assertIn("MEPC.354(78)", json.dumps(params["ship_types"]["bulk"]))

    def test_get_cii_params_returns_container_and_bulk_rows(self):
        params = load(PARAMS_PATH)
        container = cii.get_cii_params({"ship_type": "container"})
        bulk = cii.get_cii_params({"ship_type": "bulk"})
        self.assertEqual(container["row"], params["ship_types"]["container"])
        self.assertEqual(bulk["row"], params["ship_types"]["bulk"])
        resolved = cii.get_cii_params({"ship_type": "container", "capacity": 100000, "year": 2026})
        self.assertEqual(resolved["a"], "1984")
        self.assertEqual(resolved["c"], "0.489")
        self.assertEqual(resolved["z"], "11")
        self.assertEqual(resolved["exp_d"], ["0.83", "0.94", "1.07", "1.19"])
        self.assertNotIn("d_vectors", resolved)
        self.assertEqual(resolved["capacity_rule"]["unit"], "DWT")
        self.assertEqual(resolved["capacity_rule"]["reference_capacity"], "100000")

    def test_apply_g5_is_a_caveat_and_does_not_change_the_number(self):
        plain = cii.compute_cii(
            {
                "ship_type": "container",
                "capacity": 100000,
                "distance_nm": 10000,
                "year": 2026,
                "fuels": [{"type": "HFO", "tonnes": "1000"}],
            }
        )
        asked = cii.compute_cii(
            {
                "ship_type": "container",
                "capacity": 100000,
                "distance_nm": 10000,
                "year": 2026,
                "apply_g5": True,
                "fuels": [{"type": "HFO", "tonnes": "1000"}],
            }
        )
        self.assertEqual(asked["attained_scaled"], plain["attained_scaled"])
        self.assertEqual(asked["attained_scaled"], 3114000)
        self.assertEqual(asked["regulatory"]["corrections"], "none")
        self.assertTrue(any("apply_g5" in item for item in asked["caveats"]))
        self.assertTrue(any("MEPC.355(78)" in item for item in asked["caveats"]))

    def test_omitted_year_still_returns_attained_and_reference(self):
        result = cii.compute_cii(
            {
                "ship_type": "container",
                "capacity": 100000,
                "distance_nm": 10000,
                "fuels": [{"type": "HFO", "tonnes": "1000"}],
            }
        )
        self.assertEqual(result["attained_scaled"], 3114000)
        self.assertIsNone(result["regulatory"]["required"])
        self.assertIsNone(result["regulatory"]["rating"])
        self.assertIsNotNone(result["regulatory"]["reference"])
        self.assertTrue(any("year" in item for item in result["caveats"]))

    def test_bond_program_does_not_embed_cii_coefficients(self):
        text = []
        for path in (ROOT / "programs").rglob("*"):
            if path.is_file():
                text.append(path.read_text(encoding="utf-8", errors="replace"))
        blob = "\n".join(text)
        self.assertNotIn("1984", blob)
        self.assertNotIn("0.489", blob)

    def test_plugin_imports_are_stdlib_only(self):
        stdlib = sys.stdlib_module_names
        local = {path.stem for path in (ROOT / "plugin").rglob("*.py")}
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
                    if module in local:
                        continue
                    self.assertIn(module, stdlib, f"{path.name} imports {module}")

    def test_published_bands_match_mepc_353_and_354(self):
        # Transcribed from MEPC.353(78) Table 1 and MEPC.354(78) Table 1.
        # a_pdf scientific notation is checked against the stored integer.
        # reference_capacity None means the ship's own capacity.
        expected = {
            "bulk": [
                ("279,000 DWT and above", "4745", "0.622", "279000", ("0.86", "0.94", "1.06", "1.18")),
                ("less than 279,000 DWT", "4745", "0.622", None, ("0.86", "0.94", "1.06", "1.18")),
            ],
            "gas_carrier": [
                ("65,000 DWT and above", "144050000000", "2.071", None, ("0.81", "0.91", "1.12", "1.44")),
                ("less than 65,000 DWT", "8104", "0.639", None, ("0.85", "0.95", "1.06", "1.25")),
            ],
            "tanker": [
                ("all sizes", "5247", "0.610", None, ("0.82", "0.93", "1.08", "1.28")),
            ],
            "container": [
                ("all sizes", "1984", "0.489", None, ("0.83", "0.94", "1.07", "1.19")),
            ],
            "general_cargo": [
                ("20,000 DWT and above", "31948", "0.792", None, ("0.83", "0.94", "1.06", "1.19")),
                ("less than 20,000 DWT", "588", "0.3885", None, ("0.83", "0.94", "1.06", "1.19")),
            ],
            "refrigerated_cargo": [
                ("all sizes", "4600", "0.557", None, ("0.78", "0.91", "1.07", "1.20")),
            ],
            "combination_carrier": [
                ("all sizes", "5119", "0.622", None, ("0.87", "0.96", "1.06", "1.14")),
            ],
            "lng_carrier": [
                ("100,000 DWT and above", "9.827", "0.000", None, ("0.89", "0.98", "1.06", "1.13")),
                (
                    "65,000 DWT and above, but less than 100,000 DWT",
                    "144790000000000",
                    "2.673",
                    None,
                    ("0.78", "0.92", "1.10", "1.37"),
                ),
                (
                    "less than 65,000 DWT",
                    "147790000000000",
                    "2.673",
                    "65000",
                    ("0.78", "0.92", "1.10", "1.37"),
                ),
            ],
            "roro_vehicle": [
                ("57,700 GT and above", "3627", "0.590", "57700", ("0.86", "0.94", "1.06", "1.16")),
                (
                    "30,000 GT and above, but less than 57,700 GT",
                    "3627",
                    "0.590",
                    None,
                    ("0.86", "0.94", "1.06", "1.16"),
                ),
                ("less than 30,000 GT", "330", "0.329", None, ("0.86", "0.94", "1.06", "1.16")),
            ],
            "roro_cargo": [
                ("all sizes", "1967", "0.485", None, ("0.76", "0.89", "1.08", "1.27")),
            ],
            "roro_passenger": [
                ("all sizes", "2023", "0.460", None, ("0.76", "0.92", "1.14", "1.30")),
            ],
            "roro_passenger_hs": [
                ("all sizes", "4196", "0.460", None, ("0.76", "0.92", "1.14", "1.30")),
            ],
            "cruise_passenger": [
                ("all sizes", "930", "0.383", None, ("0.87", "0.95", "1.06", "1.16")),
            ],
        }
        stored = load(PARAMS_PATH)["ship_types"]
        self.assertEqual(set(stored), set(expected))
        for ship_type, bands in expected.items():
            got = stored[ship_type]["bands"]
            self.assertEqual(len(got), len(bands), ship_type)
            for band, spec in zip(got, bands):
                label, a, c, reference_capacity, exp_d = spec
                self.assertEqual(band["label"], label, ship_type)
                self.assertEqual(band["a"], a, ship_type)
                self.assertEqual(band["c"], c, ship_type)
                self.assertEqual(band["reference_capacity"], reference_capacity, ship_type)
                self.assertEqual(tuple(band["exp_d"]), exp_d, ship_type)
                if "a_pdf" in band:
                    self.assertEqual(Decimal(band["a"]), Decimal(band["a_pdf"]), ship_type)


class ValidationTest(unittest.TestCase):
    def test_rejects_bad_inputs(self):
        cases = [
            ({}, "INVALID_INPUT"),
            (
                {
                    "ship_type": "yacht",
                    "capacity": 1000,
                    "distance_nm": 100,
                    "fuels": [{"type": "HFO", "tonnes": "1"}],
                },
                "UNSUPPORTED_SHIP_TYPE",
            ),
            (
                {
                    "ship_type": "container",
                    "capacity": 100000,
                    "distance_nm": 10000,
                    "fuels": [{"type": "VLSFO", "tonnes": "1"}],
                },
                "UNSUPPORTED_FUEL",
            ),
            (
                {
                    "ship_type": "container",
                    "capacity": 100000,
                    "distance_nm": 10000,
                    "year": 2031,
                    "fuels": [{"type": "HFO", "tonnes": "1"}],
                },
                "UNSUPPORTED_YEAR",
            ),
            (
                {
                    "ship_type": "container",
                    "capacity": 100000,
                    "capacity_unit": "GT",
                    "distance_nm": 10000,
                    "fuels": [{"type": "HFO", "tonnes": "1"}],
                },
                "CAPACITY_UNIT_MISMATCH",
            ),
            (
                {
                    "ship_type": "container",
                    "capacity": 0,
                    "distance_nm": 10000,
                    "fuels": [{"type": "HFO", "tonnes": "1"}],
                },
                "INVALID_INPUT",
            ),
            (
                {
                    "ship_type": "container",
                    "capacity": 100000,
                    "distance_nm": -1,
                    "fuels": [{"type": "HFO", "tonnes": "1"}],
                },
                "INVALID_INPUT",
            ),
            (
                {
                    "ship_type": "container",
                    "capacity": 100000,
                    "distance_nm": 10000,
                    "fuels": [{"type": "HFO", "tonnes": 1000}],
                },
                "INVALID_INPUT",
            ),
            (
                {
                    "ship_type": "container",
                    "capacity": 100000,
                    "distance_nm": 10000,
                    "fuels": [],
                },
                "INVALID_INPUT",
            ),
            (
                {
                    "ship_type": "container",
                    "capacity": 100000,
                    "distance_nm": 10000,
                    "fuels": [{"type": "HFO", "tonnes": "-1"}],
                },
                "INVALID_INPUT",
            ),
        ]
        for arguments, code in cases:
            with self.subTest(arguments=arguments):
                with self.assertRaises(cii.ToolInputError) as caught:
                    cii.compute_cii(arguments)
                self.assertEqual(caught.exception.code, code)
                self.assertTrue(caught.exception.message)

    def test_lpg_without_a_grade_is_rejected(self):
        with self.assertRaises(cii.ToolInputError) as caught:
            cii.compute_cii(
                {
                    "ship_type": "tanker",
                    "capacity": 50000,
                    "distance_nm": 1000,
                    "fuels": [{"type": "LPG", "tonnes": "10"}],
                }
            )
        self.assertEqual(caught.exception.code, "UNSUPPORTED_FUEL")
        self.assertIn("propane", caught.exception.message)


if __name__ == "__main__":
    unittest.main()
