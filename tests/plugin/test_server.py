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
                if name == "ais_distance":
                    continue
                result = client.request("tools/call", {"name": name, "arguments": {}})
                self.assert_error_envelope(result, "NOT_IMPLEMENTED", "not implemented", name)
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
