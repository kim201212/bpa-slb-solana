#!/usr/bin/env python3
"""Write the devnet program id into Anchor.toml. Does not print key material."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from devnet_rent import patch_devnet_program_id  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--program-id", required=True)
    parser.add_argument(
        "--anchor-toml",
        type=Path,
        default=Path("Anchor.toml"),
    )
    args = parser.parse_args(argv)
    path = args.anchor_toml
    updated = patch_devnet_program_id(path.read_text(), args.program_id)
    path.write_text(updated)
    return 0


if __name__ == "__main__":
    sys.exit(main())
