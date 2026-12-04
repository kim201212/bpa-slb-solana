# Deploy to devnet

The program deploys from GitHub Actions, and only when someone runs the **deploy-devnet** workflow by hand. A push does not deploy.

The program id is `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`, in `declare_id!`, both `Anchor.toml` program tables, the checked-in IDL, and the clients. That address is the public key of the `DEVNET_PROGRAM_KEYPAIR` secret. The upgrade authority is `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6`, the public key of the `DEVNET_DEPLOYER_KEYPAIR` secret. Neither keypair is in git.

Localnet uses the same declared id. `anchor test` passes `[programs.localnet]` to `solana-test-validator --bpf-program`, so the suite does not need the program secret. `anchor build --ignore-keys` skips the comparison that would write a new `target/deploy/slb_bond-keypair.json`. `anchor keys sync` copies a keypair pubkey into `declare_id!`, which needs this secret or a newly generated key, so it is not the localnet path.

## SOL to fund

Built with Anchor CLI 1.2.2 and Solana CLI 4.1.2 (platform-tools v1.57, SBPF v3). The binary is `target/deploy/slb_bond.so`.

Devnet rent sysvar on 2026-12-03: `lamports_per_byte_year` 2575, exemption threshold 1.0. Rent-exempt minimum is `(128 + data_len) * 2575` lamports. The base fee is 5000 lamports per signature. `solana rent --url devnet` returns the same minimums.

| Item | Value |
| --- | --- |
| ELF bytes | 324872 |
| Program-data account | 324917 bytes (45 byte loader header + ELF) |
| Temporary buffer account | 324909 bytes (37 byte loader header + ELF) |
| Program account | 36 bytes |
| Program-data rent | 836990875 lamports (0.836990875 SOL) |
| Temporary buffer rent | 836970275 lamports (0.836970275 SOL) |
| Program account rent | 422300 lamports (0.000422300 SOL) |
| Write transactions | 322 (1012 bytes of ELF each) |
| Signatures | 326 |
| Fees | 1630000 lamports (0.001630000 SOL) |
| Exact balance required | 839043175 lamports (0.839043175 SOL) |
| Recommended balance | 939043175 lamports (0.939043175 SOL) |

`solana program deploy` in CLI 4.1.2 creates the buffer with the program-data length's rent, 836990875 lamports. That deposit becomes the program-data account when the deploy transaction lands. The buffer account's own rent-exempt minimum is 836970275 lamports, and the CLI's deposit already covers it. The final transaction also creates the 36-byte program account (422300 lamports) and pays the fees.

Exact balance required = program-data rent + program account rent + fees = **0.839043175 SOL** (839043175 lamports).

Recommended balance adds 0.1 SOL (100000000 lamports) for a resigned transaction and a short retry. Fund the deployer with **0.939043175 SOL** (939043175 lamports).

Signature layout when the deployer is the fee payer and the upgrade authority:

- create the buffer: deployer and the ephemeral buffer keypair (2)
- each write: deployer (1)
- deploy: deployer and the program keypair (2)

The workflow calls `solana program deploy` with `--program-id target/deploy/slb_bond-keypair.json` and no compute-unit price. On the runner that file is the `DEVNET_PROGRAM_KEYPAIR` secret, and the job checks its pubkey is `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo` before the build. `anchor deploy` reads the same file, so it would land at that program id, with the provider wallet set to the deployer secret. Anchor 1.2.2's deployer also adds a compute-budget instruction on every write, and the deprecated `anchor deploy` alias cannot pass `--use-rpc`. Either change moves this figure, so the job stays on `solana program deploy` and passes `--use-rpc` so the runner does not have to reach a TPU. The cleanup step deletes the keypair.

The workflow prints the deployer balance and stops before the build when the balance is below 839043175 lamports. After the build it measures the `.so` again and stops when the size no longer matches this page.

A later run upgrades the same program id. The balance check still requires the first-deploy figure above.

## Keypairs

The two keypairs already exist. Do not generate a new program keypair. A new one would be a different program id, and `declare_id!` would no longer match the account `solana program deploy` creates.

| Secret | Pubkey | Role |
| --- | --- | --- |
| `DEVNET_DEPLOYER_KEYPAIR` | `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6` | Pays rent and stays the upgrade authority. |
| `DEVNET_PROGRAM_KEYPAIR` | `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo` | Program id. The first deploy signs with this key so the address stays fixed. |

Each file is a JSON array of 64 bytes, with an empty passphrase. GitHub: Settings → Secrets and variables → Actions. The secret value is the full file text. Do not commit either file, and do not paste either file into a log, a pull request, or a chat.

`declare_id!`, `[programs.localnet]`, and `[programs.devnet]` are already `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`. The workflow checks both secret pubkeys, copies the program secret to `target/deploy/slb_bond-keypair.json` for the build and the deploy, and deletes that copy when the job ends. `anchor build` on that runner sees a keypair that matches `declare_id!`, so it does not generate another one.

## Fund and run

Send at least 0.939043175 SOL to `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6` on devnet. The exact minimum the workflow accepts is 0.839043175 SOL.

Then Actions → deploy-devnet → Run workflow. The log prints, in order:

1. `Deployer balance: <lamports> lamports`
2. `Program id: <pubkey>`
3. `Upgrade authority: <deployer pubkey>`
4. `Explorer: https://explorer.solana.com/address/<id>?cluster=devnet`

The explorer link uses `?cluster=devnet`.

## Demo bond

The workflow does not call `initialize_bond`. That instruction creates the bond, the Token-2022 mint, period 0, and a verifier record, which is more rent, and the verifier in `fixtures/keys/verifier.json` is a public demo key. A devnet verifier is a separate key that stays out of git.
