"""Pick one executable hash out of solana-verify output.

The input may contain an RPC URL. This module prints the hash and nothing else.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

HEX = re.compile(r"\b([0-9a-fA-F]{64})\b")


def extract_hash(text: str) -> str:
    found: list[str] = []
    for line in text.splitlines():
        lowered = line.lower()
        if "http://" in lowered or "https://" in lowered or "wss://" in lowered:
            continue
        found.extend(HEX.findall(line))
    if not found:
        raise ValueError("no executable hash in solana-verify output")
    return found[-1].lower()


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: devnet_hash.py <output-file>", file=sys.stderr)
        return 2
    try:
        text = Path(argv[1]).read_text(encoding="utf-8", errors="replace")
        print(extract_hash(text))
    except (OSError, ValueError):
        print("solana-verify output had no executable hash", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
