#!/usr/bin/env python3
"""SOL a first devnet deploy of an upgradeable program must hold.

Matches Agave CLI 4.1.2 `solana program deploy` (loader v3) against the
devnet rent sysvar measured for this repo:

- lamports_per_byte_year = 2575
- exemption_threshold = 1.0
- rent-exempt minimum = (128 + data_len) * 2575

The CLI creates a buffer whose data length is 37 + elf_len, and it funds
that buffer with the rent for a program-data account of 45 + elf_len. Those
lamports move onto the program-data account at deploy. The buffer's own
rent-exempt minimum is smaller, so it is not a second charge.

The final transaction also creates the 36-byte program account. The CLI's
pre-flight balance check omits that rent; the transaction spends it, so the
figure here includes it.

Fees are the devnet base fee, 5000 lamports per signature, plus the
priority fee from `--with-compute-unit-price 50000`. CLI 4.1.2 adds
`SetComputeUnitPrice` and `SetComputeUnitLimit(1_400_000)` to the create,
each write, and the deploy. The payer check calls `getFeeForMessage` before
simulation, so it prices every message at that limit:
`ceil(50000 * 1400000 / 1000000) = 70000` lamports. Simulation later lowers
the limit to the units the message uses, and the landed fee is smaller. The
balance has to cover the payer-check price. That overestimate is more than
the program-account rent the payer check leaves out.

`anchor deploy` in Anchor 1.2.2 picks a priority fee from recent cluster
fees, which moves, so the workflow sets this fixed price instead. The
program id is still the pubkey of `target/deploy/slb_bond-keypair.json`,
which on the runner is the `DEVNET_PROGRAM_KEYPAIR` secret.

Signature counts, from the 4.1.2 deploy messages when the fee payer is the
upgrade authority:

- create buffer: payer + buffer keypair (2)
- each write: upgrade authority (1), 960 bytes of ELF per write
- deploy: payer + program keypair (2)

960 is `calculate_max_chunk_size` for an empty Write that also carries the
two compute-budget instructions. Without them the transaction is 219 bytes
and the chunk is 1012 (`1232 - 219 - 1`). The price and limit instructions
plus the compute-budget program id make it 271 bytes, so the chunk is
`1232 - 271 - 1 = 960`.
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

DEVNET_LAMPORTS_PER_BYTE_YEAR = 2575
ACCOUNT_STORAGE_OVERHEAD = 128
LAMPORTS_PER_SIGNATURE = 5000
# See the module docstring. 1012 was the chunk with no compute-budget ixs.
WRITE_CHUNK_SIZE = 960
COMPUTE_UNIT_PRICE_MICRO_LAMPORTS = 50_000
# Payer check sees this limit. Simulation replaces it before send.
MAX_COMPUTE_UNIT_LIMIT = 1_400_000
MICRO_LAMPORTS_PER_LAMPORT = 1_000_000
BUFFER_METADATA = 37
PROGRAMDATA_METADATA = 45
PROGRAM_ACCOUNT_SIZE = 36
# Fee retries and a dropped write. Not a second copy of the program rent.
SAFETY_LAMPORTS = 100_000_000
LAMPORTS_PER_SOL = 1_000_000_000

PROGRAM_ID = "DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo"
# Previous localnet id. The devnet workflow rejects a binary that still embeds it.
PREVIOUS_PROGRAM_ID = "6ZKhigkzAnaLgBsZmqmheDRurTXL3MHw3wgG2ZvKjkw5"

_BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def rent_exempt_lamports(data_len: int) -> int:
    if data_len < 0:
        raise ValueError("data_len must be >= 0")
    return (ACCOUNT_STORAGE_OVERHEAD + data_len) * DEVNET_LAMPORTS_PER_BYTE_YEAR


def priority_fee_per_transaction() -> int:
    """Lamports `getFeeForMessage` adds for one deploy message."""
    micro = COMPUTE_UNIT_PRICE_MICRO_LAMPORTS * MAX_COMPUTE_UNIT_LIMIT
    return (micro + MICRO_LAMPORTS_PER_LAMPORT - 1) // MICRO_LAMPORTS_PER_LAMPORT


def write_count(elf_len: int) -> int:
    if elf_len < 0:
        raise ValueError("elf_len must be >= 0")
    if elf_len == 0:
        return 0
    return (elf_len + WRITE_CHUNK_SIZE - 1) // WRITE_CHUNK_SIZE


def format_sol(lamports: int) -> str:
    sign = "-" if lamports < 0 else ""
    whole, frac = divmod(abs(lamports), LAMPORTS_PER_SOL)
    return f"{sign}{whole}.{frac:09d}"


def b58decode(value: str) -> bytes:
    if not value:
        raise ValueError("empty base58 string")
    number = 0
    for char in value:
        index = _BASE58_ALPHABET.find(char)
        if index < 0:
            raise ValueError("invalid base58 character")
        number = number * 58 + index
    pad = 0
    for char in value:
        if char != "1":
            break
        pad += 1
    if number == 0:
        raw = b""
    else:
        raw = number.to_bytes((number.bit_length() + 7) // 8, "big")
    decoded = b"\x00" * pad + raw
    if len(decoded) != 32:
        raise ValueError(f"pubkey must be 32 bytes, got {len(decoded)}")
    return decoded


@dataclass(frozen=True)
class DeployCost:
    elf_bytes: int
    program_data_bytes: int
    buffer_bytes: int
    program_account_bytes: int
    program_data_rent_lamports: int
    temporary_buffer_rent_lamports: int
    program_account_rent_lamports: int
    write_transactions: int
    # Create buffer, each write, and deploy.
    transactions: int
    signatures: int
    base_fee_lamports: int
    priority_fee_lamports: int
    fee_lamports: int
    # What the deployer must hold. The buffer is funded with program-data
    # rent, so temporary_buffer_rent_lamports is not added again.
    exact_lamports: int
    recommended_lamports: int

    @property
    def named_sum_lamports(self) -> int:
        """Program-data rent + temporary buffer rent + fees, without the program account."""
        return (
            self.program_data_rent_lamports
            + self.temporary_buffer_rent_lamports
            + self.fee_lamports
        )


def cost_for_elf(elf_len: int) -> DeployCost:
    program_data_bytes = PROGRAMDATA_METADATA + elf_len
    buffer_bytes = BUFFER_METADATA + elf_len
    program_data_rent = rent_exempt_lamports(program_data_bytes)
    buffer_rent = rent_exempt_lamports(buffer_bytes)
    program_account_rent = rent_exempt_lamports(PROGRAM_ACCOUNT_SIZE)
    writes = write_count(elf_len)
    signatures = 2 + writes + 2
    transactions = writes + 2
    base_fees = signatures * LAMPORTS_PER_SIGNATURE
    priority_fees = transactions * priority_fee_per_transaction()
    fees = base_fees + priority_fees
    exact = program_data_rent + program_account_rent + fees
    return DeployCost(
        elf_bytes=elf_len,
        program_data_bytes=program_data_bytes,
        buffer_bytes=buffer_bytes,
        program_account_bytes=PROGRAM_ACCOUNT_SIZE,
        program_data_rent_lamports=program_data_rent,
        temporary_buffer_rent_lamports=buffer_rent,
        program_account_rent_lamports=program_account_rent,
        write_transactions=writes,
        transactions=transactions,
        signatures=signatures,
        base_fee_lamports=base_fees,
        priority_fee_lamports=priority_fees,
        fee_lamports=fees,
        exact_lamports=exact,
        recommended_lamports=exact + SAFETY_LAMPORTS,
    )


def patch_devnet_program_id(anchor_toml: str, program_id: str) -> str:
    """Replace only the `[programs.devnet]` slb_bond address."""
    b58decode(program_id)
    lines = anchor_toml.splitlines(keepends=True)
    section = None
    replaced = False
    out: list[str] = []
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            section = stripped[1:-1].strip()
        if (
            section == "programs.devnet"
            and not stripped.startswith("#")
            and stripped.startswith("slb_bond")
        ):
            newline = "\n" if line.endswith("\n") else ""
            out.append(f'slb_bond = "{program_id}"{newline}')
            replaced = True
            continue
        out.append(line)
    if not replaced:
        raise ValueError("Anchor.toml has no [programs.devnet] slb_bond entry")
    return "".join(out)


def so_contains_program_id(so_bytes: bytes, program_id: str) -> bool:
    return b58decode(program_id) in so_bytes


def render_report(cost: DeployCost) -> str:
    rows = [
        ("ELF bytes", f"{cost.elf_bytes}"),
        ("Program-data account bytes", f"{cost.program_data_bytes}"),
        ("Temporary buffer account bytes", f"{cost.buffer_bytes}"),
        ("Program account bytes", f"{cost.program_account_bytes}"),
        (
            "Program-data rent lamports",
            f"{cost.program_data_rent_lamports} ({format_sol(cost.program_data_rent_lamports)} SOL)",
        ),
        (
            "Temporary buffer rent lamports",
            f"{cost.temporary_buffer_rent_lamports} ({format_sol(cost.temporary_buffer_rent_lamports)} SOL)",
        ),
        (
            "Program account rent lamports",
            f"{cost.program_account_rent_lamports} ({format_sol(cost.program_account_rent_lamports)} SOL)",
        ),
        ("Write transactions", f"{cost.write_transactions}"),
        ("Transactions", f"{cost.transactions}"),
        ("Signatures", f"{cost.signatures}"),
        (
            "Base fee lamports",
            f"{cost.base_fee_lamports} ({format_sol(cost.base_fee_lamports)} SOL)",
        ),
        (
            "Priority fee lamports",
            f"{cost.priority_fee_lamports} ({format_sol(cost.priority_fee_lamports)} SOL)",
        ),
        (
            "Fee lamports",
            f"{cost.fee_lamports} ({format_sol(cost.fee_lamports)} SOL)",
        ),
        (
            "Exact lamports",
            f"{cost.exact_lamports} ({format_sol(cost.exact_lamports)} SOL)",
        ),
        (
            "Recommended lamports",
            f"{cost.recommended_lamports} ({format_sol(cost.recommended_lamports)} SOL)",
        ),
    ]
    width = max(len(name) for name, _ in rows)
    return "\n".join(f"{name:<{width}}  {value}" for name, value in rows)


def assert_documented(cost: DeployCost, doc_text: str, workflow_text: str) -> None:
    required = [
        str(cost.elf_bytes),
        str(cost.program_data_rent_lamports),
        str(cost.temporary_buffer_rent_lamports),
        str(cost.program_account_rent_lamports),
        str(cost.write_transactions),
        str(cost.base_fee_lamports),
        str(cost.priority_fee_lamports),
        str(cost.fee_lamports),
        str(cost.exact_lamports),
        str(cost.recommended_lamports),
        format_sol(cost.base_fee_lamports),
        format_sol(cost.priority_fee_lamports),
        format_sol(cost.fee_lamports),
        format_sol(cost.exact_lamports),
        format_sol(cost.recommended_lamports),
    ]
    missing = [item for item in required if item not in doc_text]
    if missing:
        raise SystemExit("docs/DEPLOY_DEVNET.md is missing: " + ", ".join(missing))
    needle = f'REQUIRED_LAMPORTS: "{cost.exact_lamports}"'
    if needle not in workflow_text:
        raise SystemExit(
            "deploy-devnet.yml REQUIRED_LAMPORTS does not match "
            f"{cost.exact_lamports}"
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--so", type=Path, help="Built program .so")
    parser.add_argument("--elf-len", type=int, help="ELF length, if there is no file")
    parser.add_argument("--json", action="store_true")
    parser.add_argument(
        "--check-docs",
        action="store_true",
        help="Require docs/DEPLOY_DEVNET.md and the workflow to carry this cost",
    )
    parser.add_argument(
        "--require-program-id",
        help="Fail unless this pubkey's 32 bytes are in the .so",
    )
    parser.add_argument(
        "--reject-program-id",
        help="Fail if this pubkey's 32 bytes are in the .so",
    )
    args = parser.parse_args(argv)

    if args.so is not None:
        data = args.so.read_bytes()
        elf_len = len(data)
        if args.require_program_id and not so_contains_program_id(
            data, args.require_program_id
        ):
            raise SystemExit(
                f"{args.so} does not contain program id {args.require_program_id}"
            )
        if args.reject_program_id and so_contains_program_id(
            data, args.reject_program_id
        ):
            raise SystemExit(
                f"{args.so} still contains program id {args.reject_program_id}"
            )
    elif args.elf_len is not None:
        elf_len = args.elf_len
    else:
        parser.error("pass --so or --elf-len")

    cost = cost_for_elf(elf_len)
    if args.json:
        print(json.dumps(asdict(cost), indent=2))
    else:
        print(render_report(cost))

    if args.check_docs:
        root = Path(__file__).resolve().parents[1]
        doc = (root / "docs" / "DEPLOY_DEVNET.md").read_text()
        workflow = (root / ".github" / "workflows" / "deploy-devnet.yml").read_text()
        assert_documented(cost, doc, workflow)
    return 0


if __name__ == "__main__":
    sys.exit(main())
