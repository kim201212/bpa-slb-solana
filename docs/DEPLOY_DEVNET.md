# Deploy to devnet

The program deploys from GitHub Actions, and only when someone runs the **deploy-devnet** workflow by hand. A push does not deploy.

The devnet program id is the public key of the `DEVNET_PROGRAM_KEYPAIR` secret. It is not written into git. Localnet tests keep `6ZKhigkzAnaLgBsZmqmheDRurTXL3MHw3wgG2ZvKjkw5`.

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

The workflow calls `solana program deploy` with no compute-unit price. `anchor deploy` on Anchor 1.2.2 adds a priority fee taken from recent devnet transactions, so that path would not match this figure. The workflow also passes `--use-rpc` so the runner does not have to reach a TPU.

The workflow prints the deployer balance and stops before the build when the balance is below 839043175 lamports. After the build it measures the `.so` again and stops when the size no longer matches this page.

A later run upgrades the same program id. The balance check still requires the first-deploy figure above.

## Keypairs

Generate both keypairs on your machine. Leave the passphrase empty. A passphrase cannot be typed into the workflow.

```bash
solana-keygen new --no-bip39-passphrase -o deployer.json
solana-keygen new --no-bip39-passphrase -o program.json
solana-keygen pubkey deployer.json
solana-keygen pubkey program.json
```

Each file is a JSON array of 64 bytes. Add two repository secrets, named exactly:

| Secret | Contents |
| --- | --- |
| `DEVNET_DEPLOYER_KEYPAIR` | The full text of `deployer.json`. This account pays rent and stays the upgrade authority. |
| `DEVNET_PROGRAM_KEYPAIR` | The full text of `program.json`. The first deploy uses it so the program id stays fixed. |

GitHub: Settings → Secrets and variables → Actions → New repository secret. Paste the file. Do not commit either file, and do not paste either file into a log, a pull request, or a chat.

`Anchor.toml` has `[programs.devnet]` set to a placeholder (`11111111111111111111111111111111`). The workflow replaces that line with the program pubkey before it builds. Localnet keeps reading `[programs.localnet]`.

The devnet build passes `--features devnet` and `SLB_BOND_DEVNET_PROGRAM_ID`. With the feature off, `declare_id!` stays the localnet id and `anchor test` is unchanged.

## Fund and run

Send at least 0.939043175 SOL to the deployer pubkey on devnet. The exact minimum the workflow accepts is 0.839043175 SOL.

Then Actions → deploy-devnet → Run workflow. The log prints, in order:

1. `Deployer balance: <lamports> lamports`
2. `Program id: <pubkey>`
3. `Upgrade authority: <deployer pubkey>`
4. `Explorer: https://explorer.solana.com/address/<id>?cluster=devnet`

The explorer link uses `?cluster=devnet`.

## Demo bond

The workflow does not call `initialize_bond`. That instruction creates the bond, the Token-2022 mint, period 0, and a verifier record, which is more rent, and the verifier in `fixtures/keys/verifier.json` is a public demo key. A devnet verifier is a separate key that stays out of git.
