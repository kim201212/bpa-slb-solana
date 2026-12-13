"""Program-data extend math for the devnet upgrade."""

from __future__ import annotations

import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import devnet_extend  # noqa: E402


class ExtendMathTest(unittest.TestCase):
    def test_header_cancels_out_of_the_shortfall(self) -> None:
        # program show dataLen is account length minus the 45-byte header.
        allocated_elf = 524_064
        elf = 544_896
        account = allocated_elf + devnet_extend.PROGRAMDATA_METADATA
        required = elf + devnet_extend.PROGRAMDATA_METADATA
        shortfall = devnet_extend.additional_bytes(elf, allocated_elf) - (
            devnet_extend.EXTEND_MARGIN_BYTES
        )
        self.assertEqual(shortfall, required - account)
        self.assertEqual(shortfall, elf - allocated_elf)
        self.assertEqual(
            devnet_extend.additional_bytes(elf, allocated_elf),
            31_072,
        )

    def test_zero_when_the_allocation_already_fits(self) -> None:
        self.assertEqual(devnet_extend.additional_bytes(100, 100), 0)
        self.assertEqual(devnet_extend.additional_bytes(50, 100), 0)

    def test_margin_and_loader_minimum(self) -> None:
        self.assertEqual(devnet_extend.additional_bytes(101, 100), 10_241)
        self.assertEqual(devnet_extend.additional_bytes(100, 0, margin=0), 10_240)
        self.assertEqual(devnet_extend.additional_bytes(100, 99, margin=0), 10_240)

    def test_rejects_negative_lengths(self) -> None:
        with self.assertRaises(ValueError):
            devnet_extend.additional_bytes(-1, 0)
        with self.assertRaises(ValueError):
            devnet_extend.additional_bytes(1, -1)
        with self.assertRaises(ValueError):
            devnet_extend.additional_bytes(1, 0, margin=-1)


class ShowParseTest(unittest.TestCase):
    def test_reads_json_datalen_and_skips_a_url(self) -> None:
        text = "\n".join(
            [
                "https://secret.example/rpc?k=1",
                '{"programId": "DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo",',
                '"dataLen": 524064}',
            ]
        )
        self.assertEqual(devnet_extend.allocated_elf_bytes(text), 524_064)

    def test_reads_the_text_listing(self) -> None:
        text = "Data Length: 524064 (0x7ff20) bytes\n"
        self.assertEqual(devnet_extend.allocated_elf_bytes(text), 524_064)

    def test_rejects_output_with_no_length(self) -> None:
        with self.assertRaises(ValueError):
            devnet_extend.allocated_elf_bytes("https://api.devnet.solana.com\n")


class ExtendCliTest(unittest.TestCase):
    def test_cli_prints_the_difference_plus_margin_and_omits_the_url(self) -> None:
        target = ROOT / "target"
        target.mkdir(exist_ok=True)
        so = target / "devnet-extend-sample.so"
        show = target / "devnet-extend-show.json"
        so.write_bytes(b"x" * 20)
        show.write_text(
            "https://secret.example/rpc\n" + '{"dataLen": 10}\n',
            encoding="utf-8",
        )
        result = subprocess.run(
            [
                sys.executable,
                str(ROOT / "scripts" / "devnet_extend.py"),
                "--so",
                str(so),
                "--show",
                str(show),
            ],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout.strip(), "10250")
        self.assertNotIn("secret.example", result.stdout)
        self.assertNotIn("secret.example", result.stderr)
        so.unlink()
        show.unlink()

    def test_redact_drops_url_lines(self) -> None:
        target = ROOT / "target"
        target.mkdir(exist_ok=True)
        err = target / "devnet-extend-err.txt"
        err.write_text(
            "https://secret.example/rpc\n"
            "Transfer: insufficient lamports\n",
            encoding="utf-8",
        )
        result = subprocess.run(
            [
                sys.executable,
                str(ROOT / "scripts" / "devnet_extend.py"),
                "--redact",
                str(err),
            ],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0)
        self.assertIn("insufficient lamports", result.stdout)
        self.assertNotIn("secret.example", result.stdout)
        self.assertNotIn("secret.example", result.stderr)
        err.unlink()


if __name__ == "__main__":
    unittest.main()
