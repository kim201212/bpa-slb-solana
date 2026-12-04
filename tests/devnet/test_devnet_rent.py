"""Rent, workflow, and devnet program-id checks for the manual deploy."""

from __future__ import annotations

import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


rent = _load("devnet_rent", SCRIPTS / "devnet_rent.py")


class RentFormulaTest(unittest.TestCase):
    def test_devnet_rent_sysvar_for_loader_metadata(self) -> None:
        self.assertEqual(rent.rent_exempt_lamports(36), 422_300)
        self.assertEqual(rent.rent_exempt_lamports(37), 424_875)
        self.assertEqual(rent.rent_exempt_lamports(45), 445_475)

    def test_system_program_pubkey_is_32_zero_bytes(self) -> None:
        self.assertEqual(
            rent.b58decode("11111111111111111111111111111111"),
            b"\x00" * 32,
        )

    def test_program_id_decodes(self) -> None:
        raw = rent.b58decode(rent.PROGRAM_ID)
        self.assertEqual(len(raw), 32)
        self.assertNotEqual(raw, b"\x00" * 32)
        self.assertNotEqual(raw, rent.b58decode(rent.PREVIOUS_PROGRAM_ID))

    def test_empty_elf_charges_four_signatures_and_no_writes(self) -> None:
        cost = rent.cost_for_elf(0)
        self.assertEqual(cost.write_transactions, 0)
        self.assertEqual(cost.transactions, 2)
        self.assertEqual(cost.signatures, 4)
        self.assertEqual(cost.base_fee_lamports, 20_000)
        self.assertEqual(cost.priority_fee_lamports, 140_000)
        self.assertEqual(cost.fee_lamports, 160_000)
        self.assertEqual(
            cost.exact_lamports,
            cost.program_data_rent_lamports
            + cost.program_account_rent_lamports
            + cost.fee_lamports,
        )
        self.assertEqual(cost.recommended_lamports, cost.exact_lamports + 100_000_000)

    def test_chunk_boundary_adds_one_write(self) -> None:
        self.assertEqual(rent.WRITE_CHUNK_SIZE, 960)
        self.assertEqual(rent.priority_fee_per_transaction(), 70_000)
        under = rent.cost_for_elf(rent.WRITE_CHUNK_SIZE)
        over = rent.cost_for_elf(rent.WRITE_CHUNK_SIZE + 1)
        self.assertEqual(under.write_transactions, 1)
        self.assertEqual(over.write_transactions, 2)
        self.assertEqual(over.base_fee_lamports - under.base_fee_lamports, 5_000)
        self.assertEqual(
            over.priority_fee_lamports - under.priority_fee_lamports, 70_000
        )
        self.assertEqual(over.fee_lamports - under.fee_lamports, 75_000)

    def test_exact_balance_does_not_add_buffer_rent_twice(self) -> None:
        cost = rent.cost_for_elf(200_000)
        self.assertLess(
            cost.temporary_buffer_rent_lamports,
            cost.program_data_rent_lamports,
        )
        self.assertEqual(
            cost.exact_lamports,
            cost.program_data_rent_lamports
            + cost.program_account_rent_lamports
            + cost.fee_lamports,
        )
        self.assertEqual(
            cost.named_sum_lamports,
            cost.program_data_rent_lamports
            + cost.temporary_buffer_rent_lamports
            + cost.fee_lamports,
        )

    def test_sol_format_is_fixed_point(self) -> None:
        self.assertEqual(rent.format_sol(422_300), "0.000422300")
        self.assertEqual(rent.format_sol(1_000_000_000), "1.000000000")


class AnchorTomlPatchTest(unittest.TestCase):
    def test_replaces_only_the_devnet_program_id(self) -> None:
        original = (ROOT / "Anchor.toml").read_text()
        self.assertIn(
            f'slb_bond = "{rent.PROGRAM_ID}"',
            original.split("[programs.devnet]")[0],
        )
        self.assertIn(
            f'slb_bond = "{rent.PROGRAM_ID}"',
            original.split("[programs.devnet]", 1)[1],
        )
        updated = rent.patch_devnet_program_id(original, rent.PREVIOUS_PROGRAM_ID)
        devnet = updated.split("[programs.devnet]", 1)[1]
        localnet = updated.split("[programs.devnet]")[0]
        self.assertIn(f'slb_bond = "{rent.PREVIOUS_PROGRAM_ID}"', devnet)
        self.assertNotIn(f'slb_bond = "{rent.PROGRAM_ID}"', devnet)
        self.assertIn(f'slb_bond = "{rent.PROGRAM_ID}"', localnet)

    def test_rejects_a_non_pubkey(self) -> None:
        with self.assertRaises(ValueError):
            rent.patch_devnet_program_id("slb_bond = \"x\"\n", "not-a-pubkey")


class WorkflowTest(unittest.TestCase):
    def setUp(self) -> None:
        self.text = (ROOT / ".github" / "workflows" / "deploy-devnet.yml").read_text()

    def test_dispatch_is_the_only_trigger(self) -> None:
        self.assertIn("workflow_dispatch:", self.text)
        for forbidden in ("push:", "pull_request:", "schedule:", "workflow_call:"):
            self.assertNotIn(forbidden, self.text)

    def test_keypairs_come_from_the_two_secrets_and_are_not_echoed(self) -> None:
        self.assertIn("secrets.DEVNET_DEPLOYER_KEYPAIR", self.text)
        self.assertIn("secrets.DEVNET_PROGRAM_KEYPAIR", self.text)
        self.assertIn(rent.PROGRAM_ID, self.text)
        self.assertIn(
            "PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6",
            self.text,
        )
        self.assertIn("--program-id", self.text)
        self.assertIn("target/deploy/slb_bond-keypair.json", self.text)
        self.assertNotIn("echo \"$DEVNET_", self.text)
        self.assertNotIn("echo ${{ secrets", self.text)
        self.assertNotIn("echo \"$RPC_URL\"", self.text)
        self.assertNotIn("echo \"$DEVNET_RPC_URL\"", self.text)
        self.assertEqual(self.text.count("solana-keygen new"), 1)
        self.assertIn(
            "solana-keygen new --no-bip39-passphrase --silent -o",
            self.text,
        )
        self.assertIn("secrets.DEVNET_RPC_URL", self.text)
        self.assertIn("https://api.devnet.solana.com", self.text)
        self.assertIn("--with-compute-unit-price 50000", self.text)
        self.assertIn("--max-sign-attempts 20", self.text)
        self.assertNotIn("--max-sign-attempts 100", self.text)
        self.assertIn("--buffer", self.text)
        self.assertIn("--use-rpc", self.text)
        self.assertIn("for attempt in 1 2 3", self.text)
        self.assertIn("timeout-minutes: 120", self.text)
        self.assertIn("timeout-minutes: 70", self.text)
        self.assertIn("if: failure() || cancelled()", self.text)
        self.assertNotIn("if: failure()\n", self.text)
        self.assertIn("BUFFER_PUBKEY=", self.text)
        self.assertIn("solana program close", self.text)
        self.assertIn("--recipient", self.text)
        self.assertIn('rm -f "$RUNNER_TEMP/deployer.json"', self.text)
        self.assertIn('"$RUNNER_TEMP/buffer.json"', self.text)
        created = self.text.index("Create the buffer keypair")
        deploy = self.text.index("name: Deploy")
        close = self.text.index("Close the leftover buffer")
        cleanup = self.text.index("Remove keypair files")
        self.assertLess(created, deploy)
        self.assertLess(deploy, close)
        self.assertLess(close, cleanup)
        close_step = self.text[close:cleanup]
        self.assertIn("BUFFER_PUBKEY", close_step)
        self.assertIn("deployer.json", close_step)
        self.assertNotIn("buffer.json", close_step)

    def test_prints_balance_before_the_explorer_link(self) -> None:
        balance = self.text.index("Deployer balance:")
        explorer = self.text.index("explorer.solana.com/address/")
        self.assertLess(balance, explorer)
        self.assertIn("REQUIRED_LAMPORTS", self.text)


class DocumentedCostTest(unittest.TestCase):
    def test_built_so_matches_the_doc_and_workflow(self) -> None:
        so = ROOT / "target" / "deploy" / "slb_bond.so"
        if not so.is_file():
            self.skipTest("program has not been built")
        cost = rent.cost_for_elf(so.stat().st_size)
        doc = (ROOT / "docs" / "DEPLOY_DEVNET.md").read_text()
        workflow = (ROOT / ".github" / "workflows" / "deploy-devnet.yml").read_text()
        rent.assert_documented(cost, doc, workflow)


if __name__ == "__main__":
    unittest.main()
