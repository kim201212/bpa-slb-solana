"""The devnet evidence workflow, the hash extractor, and the verify steps."""

from __future__ import annotations

import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import devnet_hash  # noqa: E402


class HashExtractTest(unittest.TestCase):
    def test_keeps_the_hash_and_drops_a_url(self) -> None:
        text = "\n".join(
            [
                "connecting to https://secret.example/rpc?k=1",
                "fc0b1b918cbb79634fc3554cc2e991556cf61b8b88f303fe9f9f02415374ea1e",
            ]
        )
        digest = devnet_hash.extract_hash(text)
        self.assertEqual(
            digest,
            "fc0b1b918cbb79634fc3554cc2e991556cf61b8b88f303fe9f9f02415374ea1e",
        )
        self.assertNotIn("secret.example", digest)

    def test_rejects_output_that_is_only_a_url(self) -> None:
        with self.assertRaises(ValueError):
            devnet_hash.extract_hash("https://api.devnet.solana.com\n")

    def test_cli_does_not_print_the_input(self) -> None:
        path = ROOT / "scripts" / "devnet_hash.py"
        target = ROOT / "target"
        target.mkdir(exist_ok=True)
        sample = target / "devnet-hash-sample.txt"
        sample.write_text(
            "https://secret.example/rpc\n"
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n",
            encoding="utf-8",
        )
        result = subprocess.run(
            [sys.executable, str(path), str(sample)],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0)
        self.assertEqual(
            result.stdout.strip(),
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        )
        self.assertNotIn("secret.example", result.stdout)
        self.assertNotIn("secret.example", result.stderr)
        sample.unlink()


class DevnetRunWorkflowTest(unittest.TestCase):
    def setUp(self) -> None:
        self.text = (ROOT / ".github" / "workflows" / "devnet-run.yml").read_text()
        self.script = (ROOT / "scripts" / "devnet-run.ts").read_text()

    def test_dispatch_is_the_only_trigger(self) -> None:
        self.assertIn("workflow_dispatch:", self.text)
        for forbidden in ("push:", "pull_request:", "schedule:", "workflow_call:"):
            self.assertNotIn(forbidden, self.text)

    def test_secrets_are_files_with_umask_and_are_deleted(self) -> None:
        self.assertIn("secrets.DEVNET_RPC_URL", self.text)
        self.assertIn("secrets.DEVNET_DEPLOYER_KEYPAIR", self.text)
        self.assertIn("secrets.DEVNET_DEMO_FUNDER_KEYPAIR", self.text)
        self.assertIn("umask 077", self.text)
        self.assertIn("chmod(0o600)", self.text)
        self.assertIn('rm -f "$RUNNER_TEMP/deployer.json"', self.text)
        self.assertIn('"$RUNNER_TEMP/funder.json"', self.text)
        self.assertIn("if: always()", self.text)
        self.assertLess(self.text.index("Write keypairs"), self.text.index("npm run devnet-run"))
        self.assertLess(self.text.index("npm run devnet-run"), self.text.index("Delete keypair files"))
        for leaked in (
            'echo "$DEVNET_RPC_URL"',
            'echo "$DEVNET_DEPLOYER_KEYPAIR"',
            'echo "$DEVNET_DEMO_FUNDER_KEYPAIR"',
            "echo ${{ secrets",
            "echo \"$RPC_URL\"",
        ):
            self.assertNotIn(leaked, self.text)

    def test_opens_a_pull_request_with_the_two_docs(self) -> None:
        self.assertIn("gh pr create", self.text)
        self.assertIn("docs/DEVNET_RUN.md", self.text)
        self.assertIn("docs/TEST_EVIDENCE.md", self.text)
        self.assertIn("contents: write", self.text)
        self.assertIn("pull-requests: write", self.text)
        self.assertIn("timeout-minutes: 80", self.text)
        self.assertNotIn("timeout-minutes: 50", self.text)

    def test_script_reads_paths_and_does_not_print_the_url(self) -> None:
        self.assertIn("DEVNET_RPC_URL", self.script)
        self.assertIn("PUBLIC_DEVNET_RPC", self.script)
        self.assertIn("loadKeypairFile", self.script)
        self.assertIn("installRedaction", self.script)
        self.assertNotIn("console.log(process.env", self.script)
        self.assertNotIn('log(rpc.url)', self.script)
        self.assertNotIn("console.log(rpc", self.script)
        self.assertIn("explorer.solana.com/tx/", self.script)


class DeployVerifyWorkflowTest(unittest.TestCase):
    def setUp(self) -> None:
        self.text = (ROOT / ".github" / "workflows" / "deploy-devnet.yml").read_text()

    def test_deploys_the_verifiable_build_and_fails_on_hash_mismatch(self) -> None:
        self.assertIn("anchor build --no-idl", self.text)
        self.assertIn("solana program deploy", self.text)
        self.assertIn("timeout 35m solana-verify build", self.text)
        self.assertNotIn("timeout-minutes: 40", self.text)
        self.assertNotIn("continue-on-error:", self.text)
        self.assertIn("--library-name slb_bond", self.text)
        self.assertIn("--arch v3", self.text)
        self.assertIn("solanafoundation/solana-verifiable-build:4.1.2", self.text)
        self.assertIn("solana-verify get-executable-hash", self.text)
        self.assertIn("solana-verify get-program-hash", self.text)
        self.assertIn("GITHUB_STEP_SUMMARY", self.text)
        self.assertIn("solana program extend", self.text)
        self.assertIn("scripts/devnet_extend.py", self.text)
        self.assertIn("--payer", self.text)
        self.assertIn("Executable hashes differ.", self.text)
        self.assertIn("Deploying the verifiable build", self.text)
        self.assertNotIn("Deploying the anchor build", self.text)
        # The Docker build owns target/deploy/slb_bond.so. Deploy ships a copy.
        self.assertIn('deploy="$RUNNER_TEMP/deploy-slb_bond.so"', self.text)
        self.assertIn('cp "$so" "$deploy"', self.text)
        self.assertNotIn('cp "$anchor" "$so"', self.text)
        self.assertIn('"$RUNNER_TEMP/deploy-slb_bond.so"', self.text)
        anchor = self.text.index("name: Build")
        rent = self.text.index("Check the built program")
        verify = self.text.index("Reproducible build")
        stage = self.text.index("Stage the verifiable binary")
        extend = self.text.index("Extend the program data account")
        deploy = self.text.index("name: Deploy")
        summary = self.text.index("Compare executable hashes")
        self.assertLess(anchor, rent)
        self.assertLess(rent, verify)
        self.assertLess(verify, stage)
        self.assertLess(stage, extend)
        self.assertLess(extend, deploy)
        self.assertLess(deploy, summary)
        self.assertNotIn('echo "$RPC_URL"', self.text)
        self.assertNotIn('echo "$DEVNET_RPC_URL"', self.text)

    def test_cluster_commands_pass_the_deployer_keypair(self) -> None:
        deployer = '"$RUNNER_TEMP/deployer.json"'
        show = self.text.split('solana program show "$PROGRAM_ID"', 1)[1][:240]
        self.assertIn('--url "$RPC_URL"', show)
        self.assertIn(f"--keypair {deployer}", show)
        account = self.text.split('solana account "$buffer"', 1)[1][:240]
        self.assertIn('--url "$RPC_URL"', account)
        self.assertIn(f"--keypair {deployer}", account)
        for command in (
            'solana program extend "$PROGRAM_ID"',
            "solana program deploy \\",
            'solana program close "$buffer"',
        ):
            window = self.text.split(command, 1)[1][:400]
            self.assertIn('--url "$RPC_URL"', window, command)
            self.assertIn(f"--keypair {deployer}", window, command)
        program_hash = self.text.split("solana-verify get-program-hash", 1)[1][:200]
        self.assertIn('--url "$RPC_URL"', program_hash)
        # solana-verify 0.6.1 rejects --keypair on this subcommand.
        self.assertNotIn("--keypair", program_hash)
        config = self.text.split("solana config set", 1)[1][:280]
        self.assertIn(f"--keypair {deployer}", config)
        self.assertIn('--url "$RPC_URL"', config)
        self.assertIn(">/dev/null", config)
        self.assertNotIn("echo ", config.split(">/dev/null", 1)[0])
        self.assertIn('echo "solana config set failed."', self.text)

    def test_docs_show_how_to_reproduce_the_executable(self) -> None:
        command_bits = (
            "verify-from-repo",
            "-u devnet",
            "--program-id DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo",
            "https://github.com/kim201212/bpa-slb-solana",
            "--commit-hash <commit>",
            "--library-name slb_bond",
            "--base-image solanafoundation/solana-verifiable-build:4.1.2",
            "--arch v3",
        )
        for relative in (
            "README.md",
            "README.en.md",
            "docs/DEPLOY_DEVNET.md",
            "docs/TEST_EVIDENCE.md",
        ):
            text = (ROOT / relative).read_text()
            for bit in command_bits:
                self.assertIn(bit, text, relative)
            self.assertNotIn("--mount-path", text, relative)


if __name__ == "__main__":
    unittest.main()
