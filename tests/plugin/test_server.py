"""Skeleton checks for the stdio MCP server. Issue 5 wires this directory into CI."""

import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SERVER = ROOT / "plugin" / "server.py"
EXPECTED_TOOLS = [
    "compute_cii",
    "get_cii_params",
    "thetis_lookup",
    "thetis_search",
    "make_commitment",
    "ais_distance",
]
REQUIRED_KEYS = {
    "compute_cii": ["ship_type", "capacity", "distance_nm", "fuels"],
    "get_cii_params": ["ship_type"],
    "thetis_lookup": ["imo"],
    "thetis_search": ["name"],
    "make_commitment": ["canonical_json", "salt_hex"],
    "ais_distance": [],
}


class PluginServerTest(unittest.TestCase):
    def test_initialize_and_tools_list(self):
        with McpClient() as client:
            initialized = client.request(
                "initialize",
                {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "slb-test", "version": "0"},
                },
            )
            self.assertEqual(initialized["protocolVersion"], "2024-11-05")
            self.assertEqual(initialized["serverInfo"]["name"], "slb-cii")
            client.notify("notifications/initialized")
            listed = client.request("tools/list")
            names = [tool["name"] for tool in listed["tools"]]
            self.assertEqual(names, EXPECTED_TOOLS)
            for tool in listed["tools"]:
                self.assertIn("inputSchema", tool)
                schema = tool["inputSchema"]
                self.assertEqual(schema["type"], "object")
                self.assertEqual(schema.get("required", []), REQUIRED_KEYS[tool["name"]])

    def test_stub_errors(self):
        implemented = {"compute_cii", "get_cii_params", "thetis_lookup", "thetis_search"}
        with McpClient() as client:
            client.request(
                "initialize",
                {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "slb-test", "version": "0"},
                },
            )
            for name in EXPECTED_TOOLS:
                if name == "ais_distance" or name in implemented:
                    continue
                result = client.request("tools/call", {"name": name, "arguments": {}})
                self.assert_error_envelope(result, "NOT_IMPLEMENTED", "not implemented", name)
            for name in ("thetis_lookup", "thetis_search"):
                missing = client.request("tools/call", {"name": name, "arguments": {}})
                self.assertTrue(missing["isError"])
                self.assertEqual(missing["structuredContent"]["error"], "INVALID_INPUT")
                self.assertEqual(missing["structuredContent"]["tool"], name)
                self.assertIn("missing", missing["structuredContent"]["message"])
            deferred = client.request(
                "tools/call",
                {"name": "ais_distance", "arguments": {"imo": 1234567}},
            )
            self.assert_error_envelope(deferred, "DEFERRED", "DEFERRED", "ais_distance")

    def assert_error_envelope(self, result, code, message, tool):
        """tools/call puts the tool error in the JSON-RPC result."""
        payload = {"error": code, "tool": tool, "message": message}
        self.assertTrue(result["isError"])
        self.assertEqual(result["structuredContent"], payload)
        self.assertEqual(result["content"][0]["type"], "text")
        self.assertEqual(
            result["content"][0]["text"],
            json.dumps(payload, separators=(",", ":")),
        )

    def test_compute_cii_over_stdio(self):
        # 1000 t HFO * 3.114 * 1e6 grams / (100000 DWT * 10000 nm) = 3.114.
        # attained_scaled = 3,114,000. 2026 required CII is about 6.338, so
        # 3.114 is below the superior boundary and the rating is A.
        met = json.loads((ROOT / "fixtures" / "dcs" / "container-met.json").read_text(encoding="utf-8"))
        with McpClient() as client:
            client.request(
                "initialize",
                {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "slb-test", "version": "0"},
                },
            )
            listed = client.request("tools/list")
            compute = next(tool for tool in listed["tools"] if tool["name"] == "compute_cii")
            self.assertEqual(
                compute["inputSchema"]["required"],
                ["ship_type", "capacity", "distance_nm", "fuels"],
            )
            self.assertIn("year", compute["inputSchema"]["properties"])
            result = client.request(
                "tools/call",
                {
                    "name": "compute_cii",
                    "arguments": {
                        "ship_type": met["ship_type"],
                        "capacity": met["capacity_dwt"],
                        "distance_nm": met["distance_nm"],
                        "year": 2026,
                        "fuels": [
                            {"type": row["type"], "tonnes": row["tonnes"]}
                            for row in met["fuels"]
                        ],
                    },
                },
            )
            self.assertFalse(result["isError"])
            body = result["structuredContent"]
            self.assertEqual(body["attained_scaled"], 3114000)
            self.assertEqual(body["attained_g"], "3.114")
            self.assertTrue(body["regulatory"]["regulatory_reference"])
            self.assertEqual(body["regulatory"]["corrections"], "none")
            self.assertEqual(body["regulatory"]["rating"], "A")
            self.assertIn("MEPC.352(78)", body["method_refs"])
            text = result["content"][0]["text"]
            self.assertEqual(json.loads(text)["attained_scaled"], 3114000)

    def test_tool_validation_errors_over_stdio(self):
        with McpClient() as client:
            client.request(
                "initialize",
                {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "slb-test", "version": "0"},
                },
            )
            missing = client.request("tools/call", {"name": "compute_cii", "arguments": {}})
            self.assertTrue(missing["isError"])
            self.assertEqual(missing["structuredContent"]["error"], "INVALID_INPUT")
            self.assertIn("missing", missing["structuredContent"]["message"])
            unknown = client.request(
                "tools/call",
                {
                    "name": "compute_cii",
                    "arguments": {
                        "ship_type": "yacht",
                        "capacity": 1000,
                        "distance_nm": 100,
                        "fuels": [{"type": "HFO", "tonnes": "1"}],
                    },
                },
            )
            self.assertTrue(unknown["isError"])
            self.assertEqual(unknown["structuredContent"]["error"], "UNSUPPORTED_SHIP_TYPE")
            self.assertIn("yacht", unknown["structuredContent"]["message"])

    def test_get_cii_params_over_stdio(self):
        with McpClient() as client:
            client.request(
                "initialize",
                {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "slb-test", "version": "0"},
                },
            )
            result = client.request(
                "tools/call",
                {
                    "name": "get_cii_params",
                    "arguments": {"ship_type": "bulk", "capacity": 80000, "year": 2026},
                },
            )
            self.assertFalse(result["isError"])
            body = result["structuredContent"]
            self.assertEqual(body["a"], "4745")
            self.assertEqual(body["c"], "0.622")
            self.assertEqual(body["z"], "11")
            self.assertEqual(body["exp_d"], ["0.86", "0.94", "1.06", "1.18"])
            self.assertNotIn("d_vectors", body)
            self.assertEqual(body["row"]["capacity_unit"], "DWT")
            self.assertEqual(body["capacity_rule"]["reference_capacity"], "80000")

    def test_thetis_lookup_and_search_over_stdio(self):
        snapshot = json.loads(
            (ROOT / "fixtures" / "thetis" / "snapshot.json").read_text(encoding="utf-8")
        )
        ship = next(
            row
            for row in snapshot["ships"]
            if row["ship_type"] == "Container ship" and row["co2_per_distance_kg_per_nm"]
        )
        with McpClient() as client:
            client.request(
                "initialize",
                {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "slb-test", "version": "0"},
                },
            )
            listed = client.request("tools/list")
            lookup = next(tool for tool in listed["tools"] if tool["name"] == "thetis_lookup")
            search = next(tool for tool in listed["tools"] if tool["name"] == "thetis_search")
            self.assertEqual(lookup["inputSchema"]["required"], ["imo"])
            self.assertEqual(search["inputSchema"]["required"], ["name"])
            self.assertIn("year", lookup["inputSchema"]["properties"])
            self.assertIn("ship_type", search["inputSchema"]["properties"])
            self.assertIn("limit", search["inputSchema"]["properties"])
            found = client.request(
                "tools/call",
                {"name": "thetis_lookup", "arguments": {"imo": ship["imo"], "year": 2024}},
            )
            self.assertFalse(found["isError"])
            body = found["structuredContent"]
            self.assertEqual(body["imo"], ship["imo"])
            self.assertEqual(body["fuel_tonnes"], ship["fuel_tonnes"])
            self.assertEqual(body["co2_tonnes"], ship["co2_tonnes"])
            self.assertEqual(body["time_at_sea_hours"], ship["time_at_sea_hours"])
            self.assertEqual(body["verifier"], ship["verifier"])
            self.assertEqual(body["year"], 2024)
            self.assertIs(body["legal_kpi_source"], False)
            self.assertIsNotNone(body["derived_distance_nm"])
            self.assertNotIn("cii", json.dumps(list(body.keys())).lower())
            self.assertEqual(json.loads(found["content"][0]["text"])["imo"], ship["imo"])
            token = next(
                part
                for part in ship["name"].split()
                if len(part) >= 4
                and sum(part.lower() in row["name"].lower() for row in snapshot["ships"]) == 1
            )
            searched = client.request(
                "tools/call",
                {
                    "name": "thetis_search",
                    "arguments": {"name": token, "year": 2024, "ship_type": "container", "limit": 5},
                },
            )
            self.assertFalse(searched["isError"])
            rows = searched["structuredContent"]["ships"]
            self.assertIn(ship["imo"], [row["imo"] for row in rows])
            self.assertIs(searched["structuredContent"]["legal_kpi_source"], False)
            missing = client.request(
                "tools/call",
                {"name": "thetis_lookup", "arguments": {"imo": 1234567, "year": 2024}},
            )
            self.assert_error_envelope(
                missing,
                "NOT_FOUND",
                missing["structuredContent"]["message"],
                "thetis_lookup",
            )
            self.assertIn("1234567", missing["structuredContent"]["message"])
            deferred = client.request(
                "tools/call",
                {"name": "ais_distance", "arguments": {"imo": ship["imo"]}},
            )
            self.assert_error_envelope(deferred, "DEFERRED", "DEFERRED", "ais_distance")


class McpClient:
    def __init__(self):
        self.proc = subprocess.Popen(
            [sys.executable, "-u", str(SERVER)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.next_id = 1

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        if self.proc.stdin is not None:
            self.proc.stdin.close()
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait(timeout=5)
        if self.proc.stdout is not None:
            self.proc.stdout.close()
        if self.proc.stderr is not None:
            self.proc.stderr.close()
        return False

    def request(self, method, params=None):
        request_id = self.next_id
        self.next_id += 1
        self._send({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}})
        while True:
            message = self._recv()
            if message.get("id") == request_id:
                if "error" in message:
                    raise AssertionError(message["error"])
                return message["result"]

    def notify(self, method, params=None):
        self._send({"jsonrpc": "2.0", "method": method, "params": params or {}})

    def _send(self, payload):
        assert self.proc.stdin is not None
        self.proc.stdin.write(json.dumps(payload) + "\n")
        self.proc.stdin.flush()

    def _recv(self):
        assert self.proc.stdout is not None
        line = self.proc.stdout.readline()
        if line == "":
            stderr = ""
            if self.proc.stderr is not None:
                stderr = self.proc.stderr.read()
            raise AssertionError(f"server closed stdout: {stderr}")
        return json.loads(line)


if __name__ == "__main__":
    unittest.main()
