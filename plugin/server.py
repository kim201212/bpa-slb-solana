#!/usr/bin/env python3
"""Stdio MCP server for the BPA bunkering SLB plugin.

Stdlib only. The bond KPI is the bunkering non-clean-fuel share. `compute_cii`
and `get_cii_params` stay an IMO CII reference cross-check. `thetis_lookup`
and `thetis_search` stay a THETIS-MRV reference cross-check. `make_commitment`
stays unimplemented. `ais_distance` is deferred.
"""

import json
import sys

from cii import ToolInputError, compute_cii, get_cii_params
from thetis import lookup as thetis_lookup
from thetis import search as thetis_search

PROTOCOL_VERSION = "2024-11-05"
SERVER_NAME = "slb-cii"
SERVER_VERSION = "0.1.0"

FUEL_LINE_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["type", "tonnes"],
    "properties": {
        "type": {
            "type": "string",
            "description": "Fuel type, for example HFO, MDO, MGO, LFO, LNG, or methanol.",
        },
        "tonnes": {
            "type": "string",
            "description": "Fuel quantity as a decimal string, not a JSON number.",
        },
        "cf_tco2_per_t": {
            "type": "string",
            "description": "Optional stated factor. Must match MEPC.308(73). Projected away before the arithmetic.",
        },
    },
}

TOOLS = [
    {
        "name": "compute_cii",
        "description": (
            "Compute a reference attained CII from ship type, capacity, "
            "distance, and fuel lines. Regulatory fields are a reference, "
            "not the bond KPI. G5 corrections are not applied."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["ship_type", "capacity", "distance_nm", "fuels"],
            "properties": {
                "ship_type": {
                    "type": "string",
                    "description": "IMO ship type. The demo uses container and bulk.",
                },
                "capacity": {
                    "type": "number",
                    "description": "Ship capacity. DWT, or GT for ro-ro and cruise passenger ships.",
                },
                "capacity_unit": {
                    "type": "string",
                    "enum": ["DWT", "GT"],
                    "description": "Optional check. Must match the ship type in MEPC.352(78).",
                },
                "year": {
                    "type": "integer",
                    "description": "Calendar year for reduction factor Z (2023-2030). Omit to skip required CII and the rating.",
                },
                "distance_nm": {
                    "type": "number",
                    "description": "Distance sailed, nautical miles.",
                },
                "fuels": {
                    "type": "array",
                    "minItems": 1,
                    "items": FUEL_LINE_SCHEMA,
                    "description": "Fuel lines of {type, tonnes}. tonnes is a decimal string.",
                },
                "apply_g5": {
                    "type": "boolean",
                    "description": "MEPC.355(78) corrections are not implemented. true still returns the uncorrected CII and a caveat.",
                },
            },
        },
    },
    {
        "name": "get_cii_params",
        "description": (
            "Return the CII coefficient rows for a ship type from "
            "fixtures/cii/params.json. Optional capacity and year select "
            "the reference-line band and the Z factor."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["ship_type"],
            "properties": {
                "ship_type": {
                    "type": "string",
                    "description": "IMO ship type whose published rows to return.",
                },
                "capacity": {
                    "type": "number",
                    "description": "Optional capacity used to select the MEPC.353(78) size band.",
                },
                "year": {
                    "type": "integer",
                    "description": "Optional calendar year (2023-2030) whose Z factor to return.",
                },
            },
        },
    },
    {
        "name": "thetis_lookup",
        "description": (
            "Look up one cached THETIS-MRV row by IMO. Public cross-check "
            "only: legal_kpi_source is false and the row has no CII. "
            "EU MRV scope is not IMO DCS."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["imo"],
            "properties": {
                "imo": {
                    "type": "integer",
                    "description": "7-digit ship IMO number.",
                },
                "year": {
                    "type": "integer",
                    "description": "Optional reporting year (2018-2030). Omit to use the latest cached year for that IMO.",
                },
            },
        },
    },
    {
        "name": "thetis_search",
        "description": (
            "Search cached THETIS-MRV rows by vessel-name substring. "
            "Optional year, ship type, and limit narrow the list. "
            "Public cross-check only; the rows have no CII."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["name"],
            "properties": {
                "name": {
                    "type": "string",
                    "description": "Case-insensitive substring of the vessel name.",
                },
                "year": {
                    "type": "integer",
                    "description": "Optional reporting year (2018-2030).",
                },
                "ship_type": {
                    "type": "string",
                    "description": "Optional case-insensitive substring of the published ship type.",
                },
                "limit": {
                    "type": "integer",
                    "description": "Optional maximum rows to return (1-100). Default 20.",
                },
            },
        },
    },
    {
        "name": "make_commitment",
        "description": (
            "SHA-256 of canonical JSON bytes concatenated with the raw salt. "
            "Not implemented until the commitment helper lands with the "
            "verifier CLI. The signature itself is services/verifier, not this tool."
        ),
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["canonical_json", "salt_hex"],
            "properties": {
                "canonical_json": {
                    "type": "string",
                    "description": "UTF-8 canonical JSON. Keys sorted, no whitespace.",
                },
                "salt_hex": {
                    "type": "string",
                    "description": "32-byte salt, hex-encoded. Hex is display-only.",
                },
            },
        },
    },
    {
        "name": "ais_distance",
        "description": "AIS distance is deferred. This tool always returns DEFERRED.",
        "inputSchema": {
            "type": "object",
            "additionalProperties": True,
            "properties": {},
            "description": "Arguments are ignored.",
        },
    },
]

TOOL_NAMES = {tool["name"] for tool in TOOLS}
NOT_IMPLEMENTED = {
    "make_commitment",
}


def main() -> None:
    for line in sys.stdin:
        if line.strip() == "":
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError:
            send_error(None, -32700, "Parse error")
            continue
        if not isinstance(message, dict):
            send_error(None, -32600, "Invalid Request")
            continue
        handle(message)


def handle(message: dict) -> None:
    method = message.get("method")
    has_id = "id" in message
    request_id = message.get("id")
    if not isinstance(method, str):
        if has_id:
            send_error(request_id, -32600, "Invalid Request")
        return

    if method.startswith("notifications/"):
        return

    if not has_id:
        return

    params = message.get("params", {})
    if params is None:
        params = {}
    if not isinstance(params, dict):
        send_error(request_id, -32602, "Invalid params")
        return

    if method == "initialize":
        send_result(request_id, initialize_result(params))
        return
    if method == "ping":
        send_result(request_id, {})
        return
    if method == "tools/list":
        send_result(request_id, {"tools": TOOLS})
        return
    if method == "tools/call":
        send_result(request_id, call_tool(params))
        return
    send_error(request_id, -32601, "Method not found")


def initialize_result(params: dict) -> dict:
    requested = params.get("protocolVersion")
    protocol = requested if isinstance(requested, str) and requested == PROTOCOL_VERSION else PROTOCOL_VERSION
    return {
        "protocolVersion": protocol,
        "capabilities": {"tools": {"listChanged": False}},
        "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
    }


def call_tool(params: dict) -> dict:
    name = params.get("name")
    if not isinstance(name, str) or name not in TOOL_NAMES:
        return tool_error("UNKNOWN_TOOL", name if isinstance(name, str) else "")
    arguments = params.get("arguments", {})
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        return tool_error("INVALID_INPUT", name, "arguments must be an object")
    if name == "ais_distance":
        return tool_error("DEFERRED", name)
    if name in NOT_IMPLEMENTED:
        return tool_error("NOT_IMPLEMENTED", name)
    try:
        if name == "compute_cii":
            payload = compute_cii(arguments)
        elif name == "get_cii_params":
            payload = get_cii_params(arguments)
        elif name == "thetis_lookup":
            payload = thetis_lookup(arguments)
        elif name == "thetis_search":
            payload = thetis_search(arguments)
        else:
            return tool_error("NOT_IMPLEMENTED", name)
    except ToolInputError as exc:
        return tool_error(exc.code, name, exc.message)
    return {
        "content": [{"type": "text", "text": json.dumps(payload, separators=(",", ":"))}],
        "isError": False,
        "structuredContent": payload,
    }


def tool_error(code: str, tool: str, message: str | None = None) -> dict:
    if message is None:
        if code == "DEFERRED":
            message = "DEFERRED"
        elif code == "NOT_IMPLEMENTED":
            message = "not implemented"
        else:
            message = code
    payload = {"error": code, "tool": tool, "message": message}
    return {
        "content": [{"type": "text", "text": json.dumps(payload, separators=(",", ":"))}],
        "isError": True,
        "structuredContent": payload,
    }


def send_result(request_id, result: dict) -> None:
    send({"jsonrpc": "2.0", "id": request_id, "result": result})


def send_error(request_id, code: int, message: str) -> None:
    send(
        {
            "jsonrpc": "2.0",
            "id": request_id,
            "error": {"code": code, "message": message},
        }
    )


def send(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, separators=(",", ":")) + "\n")
    sys.stdout.flush()


if __name__ == "__main__":
    main()
