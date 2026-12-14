#!/usr/bin/env python3
"""Bytes to pass to `solana program extend` before a devnet upgrade.

`solana program show` (Agave CLI 4.1.2) reports `dataLen` as the program-data
account length minus the 45-byte upgradeable-loader header. That number is
the largest ELF that fits. The header is on both sides of the comparison, so
the shortfall in account bytes equals `elf_len - dataLen`.

A non-zero extension is at least 10240 bytes. That is the loader minimum
(SIMD-0431) and the margin this deploy adds on top of the shortfall.
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

# Upgradeable-loader ProgramData header. Cancels out of the shortfall.
PROGRAMDATA_METADATA = 45
# Spare ELF bytes, and the smallest additional_bytes the loader accepts.
EXTEND_MARGIN_BYTES = 10_240
MINIMUM_EXTEND_BYTES = 10_240

_DATA_LEN_JSON = re.compile(r'"dataLen"\s*:\s*(\d+)')
_DATA_LEN_TEXT = re.compile(r"Data Length:\s*(\d+)")


def _without_url_lines(text: str) -> str:
    kept: list[str] = []
    for line in text.splitlines():
        lowered = line.lower()
        if "http://" in lowered or "https://" in lowered or "wss://" in lowered:
            continue
        kept.append(line)
    return "\n".join(kept)


def public_lines(text: str) -> str:
    """Drop lines that contain a URL. Solana CLI errors can echo the RPC."""
    return _without_url_lines(text)


def allocated_elf_bytes(show_text: str) -> int:
    """ELF capacity from `solana program show` stdout."""
    text = _without_url_lines(show_text)
    json_match = _DATA_LEN_JSON.search(text)
    if json_match:
        return int(json_match.group(1))
    text_match = _DATA_LEN_TEXT.search(text)
    if text_match:
        return int(text_match.group(1))
    raise ValueError("program show output has no data length")


def additional_bytes(
    elf_len: int,
    allocated_elf_len: int,
    margin: int = EXTEND_MARGIN_BYTES,
) -> int:
    """Additional account bytes for `solana program extend`, or 0.

    `allocated_elf_len` is `dataLen` from `solana program show`. Zero means
    the current program-data account already holds this ELF. A positive
    result is the shortfall plus `margin`, and at least the loader minimum.
    """
    if elf_len < 0 or allocated_elf_len < 0:
        raise ValueError("lengths must be >= 0")
    if margin < 0:
        raise ValueError("margin must be >= 0")
    shortfall = elf_len - allocated_elf_len
    if shortfall <= 0:
        return 0
    extra = shortfall + margin
    if extra < MINIMUM_EXTEND_BYTES:
        return MINIMUM_EXTEND_BYTES
    return extra


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--so", type=Path, help="Built program .so")
    parser.add_argument("--show", type=Path, help="solana program show output")
    parser.add_argument(
        "--redact",
        type=Path,
        help="Print this file with URL lines removed",
    )
    args = parser.parse_args(argv)

    if args.redact is not None:
        try:
            text = args.redact.read_text(encoding="utf-8", errors="replace")
        except OSError:
            print("could not read the command output", file=sys.stderr)
            return 1
        redacted = public_lines(text)
        if redacted:
            print(redacted)
        return 0

    if args.so is None or args.show is None:
        parser.error("pass --so and --show, or --redact")

    try:
        elf_len = args.so.stat().st_size
        show_text = args.show.read_text(encoding="utf-8", errors="replace")
        allocated = allocated_elf_bytes(show_text)
        extra = additional_bytes(elf_len, allocated)
    except (OSError, ValueError):
        print("could not compute program extend bytes", file=sys.stderr)
        return 1

    print(
        f"elf_bytes={elf_len} allocated_elf_bytes={allocated} "
        f"additional_bytes={extra}",
        file=sys.stderr,
    )
    print(extra)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
