# Deploy to devnet

The program deploys from GitHub Actions, and only when someone runs the **deploy-devnet** workflow by hand. A push does not deploy.

The program id is `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`, in `declare_id!`, both `Anchor.toml` program tables, the checked-in IDL, and the clients. That address is the public key of the `DEVNET_PROGRAM_KEYPAIR` secret. The upgrade authority is `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6`, the public key of the `DEVNET_DEPLOYER_KEYPAIR` secret. Neither keypair is in git.

Localnet uses the same declared id. `anchor test` passes `[programs.localnet]` to `solana-test-validator --bpf-program`, so the suite does not need the program secret. `anchor build --ignore-keys` skips the comparison that would write a new `target/deploy/slb_bond-keypair.json`. `anchor keys sync` copies a keypair pubkey into `declare_id!`, which needs this secret or a newly generated key, so it is not the localnet path.

## SOL to fund

Built with Anchor CLI 1.2.2 and Solana CLI 4.1.2 (platform-tools v1.57, SBPF v3). The binary is `target/deploy/slb_bond.so`.

Devnet rent sysvar on 2026-12-03: `lamports_per_byte_year` 2575, exemption threshold 1.0. Rent-exempt minimum is `(128 + data_len) * 2575` lamports. The base fee is 5000 lamports per signature. `solana rent --url devnet` returns the same minimums.

| Item | Value |
| --- | --- |
| ELF bytes | 544896 |
| Program-data account | 544941 bytes (45 byte loader header + ELF) |
| Temporary buffer account | 544933 bytes (37 byte loader header + ELF) |
| Program account | 36 bytes |
| Program-data rent | 1403552675 lamports (1.403552675 SOL) |
| Temporary buffer rent | 1403532075 lamports (1.403532075 SOL) |
| Program account rent | 422300 lamports (0.000422300 SOL) |
| Write transactions | 568 (960 bytes of ELF each) |
| Signatures | 572 |
| Transactions | 570 |
| Base fees | 2860000 lamports (0.002860000 SOL) |
| Priority fees | 39900000 lamports (0.039900000 SOL) |
| Fees | 42760000 lamports (0.042760000 SOL) |
| Exact balance required | 1446734975 lamports (1.446734975 SOL) |
| Recommended balance | 1546734975 lamports (1.546734975 SOL) |

`solana program deploy` in CLI 4.1.2 creates the buffer with the program-data length's rent, 1403552675 lamports. That deposit becomes the program-data account when the deploy transaction lands. The buffer account's own rent-exempt minimum is 1403532075 lamports, and the CLI's deposit already covers it. The final transaction also creates the 36-byte program account (422300 lamports) and pays the fees.

The workflow passes `--with-compute-unit-price 50000` (micro-lamports per compute unit). CLI 4.1.2 then puts `SetComputeUnitPrice` and `SetComputeUnitLimit(1400000)` on the create, each write, and the deploy. `1400000` is the max compute-unit limit. The payer check calls `getFeeForMessage` before it simulates, so it prices each of those 570 messages at `ceil(50000 * 1400000 / 1000000) = 70000` lamports of priority, on top of the signature fee. Simulation later lowers the limit to the units the message uses, and the landed priority fee is smaller. The balance still has to cover the payer-check price. That gap is larger than the 422300 lamport program account, which the payer check does not add.

Those two compute-budget instructions, and the compute-budget program id, grow the empty write transaction from 219 bytes to 271. The chunk size is `1232 - 271 - 1 = 960` bytes of ELF. Without the compute-budget instructions the chunk is 1012. 544896 bytes take 568 writes. Signatures are 572: create 2, each write 1, deploy 2. Base fees are `572 * 5000 = 2860000`. Priority fees are `570 * 70000 = 39900000`. Fees are 42760000 lamports.

Exact balance required = program-data rent + program account rent + fees = **1.446734975 SOL** (1446734975 lamports).

Recommended balance adds 0.1 SOL (100000000 lamports) for a resigned transaction and a short retry. That margin covers another pass of these fees. A retry reuses the same buffer, which is already funded. Fund the deployer with **1.546734975 SOL** (1546734975 lamports).

Signature layout when the deployer is the fee payer and the upgrade authority:

- create the buffer: deployer and the buffer keypair (2)
- each write: deployer (1)
- deploy: deployer and the program keypair (2)

The workflow calls `solana program deploy` with `--program-id target/deploy/slb_bond-keypair.json`. On the runner that file is the `DEVNET_PROGRAM_KEYPAIR` secret, and the job checks its pubkey is `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo` before the build. The same command passes `--buffer` set to a keypair the job creates with `solana-keygen new --no-bip39-passphrase --silent`, so the CLI does not print a recovery seed. The buffer pubkey is saved before Deploy. Up to three attempts reuse that file. A failed attempt leaves the buffer in place, and the next attempt writes only the chunks that are still empty. If the deploy fails or the job is cancelled, the next step closes the buffer and sends the lamports to the deployer. That step uses the saved pubkey and the deployer keypair. The cleanup step then deletes the buffer file along with the two secret keypairs.

`--use-rpc` stays. The runner does not reach a leader TPU, and the optional `DEVNET_RPC_URL` repository secret is an RPC URL. When that secret is unset, the URL is `https://api.devnet.solana.com`. The log names which one is in use and does not print the secret.

`--max-sign-attempts` is 20. The default is 5, and each blockhash lasts about 60 seconds, so the default stops after about five minutes with `Max retries exceeded`. Twenty attempts are about 20 minutes. The Deploy step runs at most three of those and has its own limit of 70 minutes. The job limit is 180 minutes, which leaves install, the anchor build, the reproducible build below, and the buffer close. The attempt cap resends the same messages. It does not change the signature count or `REQUIRED_LAMPORTS`.

`anchor deploy` reads the same program keypair, so it would land at that program id, with the provider wallet set to the deployer secret. Anchor 1.2.2 picks a priority fee from recent cluster fees, and the deprecated `anchor deploy` alias cannot pass `--use-rpc`. Either change moves this figure, so the job stays on `solana program deploy`.

The workflow prints the deployer balance and stops before the build when the balance is below 1446734975 lamports. After the anchor build it measures that `.so` again and stops when the size no longer matches this page. That measurement is the anchor binary this page prices. Deploy ships the verifiable build in the next section.

## Verifiable build

Deploy ships the binary from `solana-verify` 0.6.1 inside `solanafoundation/solana-verifiable-build:4.1.2`, with `--library-name slb_bond` and `--arch v3`. The anchor build above is only the rent measurement for this page. The source is unchanged, so the IDL and the account layout stay as they are.

That Docker build runs as root and replaces `target/deploy/slb_bond.so`. The job copies that file to a runner-owned path, `solana program deploy` ships the copy, and the job leaves `target/` alone after the copy.

`solana program show` reports Data Length as the program-data account length minus the 45-byte loader header. That number is the largest ELF that fits. When the new `.so` is larger, the job runs `solana program extend` before the upgrade. The added length is the difference plus 10240 bytes. 10240 bytes is also the smallest extension the loader accepts, aside from an extension that lands exactly on the maximum account size.

After the upgrade, the job summary lists both executable hashes: `solana-verify get-program-hash` for `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`, and `solana-verify get-executable-hash` for the file that was deployed. The job fails when they differ. The log omits `DEVNET_RPC_URL`. The digest is in that job summary.

Anyone can reproduce the check with Docker and solana-verify 0.6.1. The workspace `Cargo.toml` and the release profile are at the repository root, and from that root the tool resolves library `slb_bond` to `programs/slb_bond`, so the mount path stays the default (the repository root). `<commit>` is the commit the deploy built. The default architecture is v0, which builds a different binary, so the command passes `--arch v3` and the same image the workflow uses. Answer no if the tool asks to upload verification data.

```bash
curl -fsSL -o solana-verify \
  https://github.com/solana-foundation/solana-verifiable-build/releases/download/v0.6.1/solana-verify-0.6.1-linux
chmod +x solana-verify

./solana-verify verify-from-repo \
  -u devnet \
  --program-id DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo \
  https://github.com/kim201212/bpa-slb-solana \
  --commit-hash <commit> \
  --library-name slb_bond \
  --base-image solanafoundation/solana-verifiable-build:4.1.2 \
  --arch v3
```

`get-program-hash` reads the executable hash of the deployed program. `-u devnet` selects the public devnet RPC.

A later run upgrades the same program id. The balance check still requires the first-deploy figure above. An extend also pays rent on the added bytes, 2575 lamports each, and that rent stays in the program-data account.

## Keypairs

The two keypairs already exist. Do not generate a new program keypair. A new one would be a different program id, and `declare_id!` would no longer match the account `solana program deploy` creates.

| Secret | Pubkey | Role |
| --- | --- | --- |
| `DEVNET_DEPLOYER_KEYPAIR` | `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6` | Pays rent and stays the upgrade authority. |
| `DEVNET_PROGRAM_KEYPAIR` | `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo` | Program id. The first deploy signs with this key so the address stays fixed. |

The deploy job runs in the `devnet` environment (Settings → Environments). That environment requires a reviewer to approve each run and only accepts runs from `main`. The job reads repository secrets and environment secrets alike, so the secrets can live in either place. Keeping them only in the `devnet` environment means a workflow on another branch cannot read them.

Each file is a JSON array of 64 bytes, with an empty passphrase. GitHub: Settings → Secrets and variables → Actions. The secret value is the full file text. Do not commit either file, and do not paste either file into a log, a pull request, or a chat.

`declare_id!`, `[programs.localnet]`, and `[programs.devnet]` are already `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`. The workflow checks both secret pubkeys, copies the program secret to `target/deploy/slb_bond-keypair.json` for the build and the deploy, and deletes that copy when the job ends. `anchor build` on that runner sees a keypair that matches `declare_id!`, so it does not generate another one.

## Fund and run

Send at least 1.546734975 SOL to `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6` on devnet. The exact minimum the workflow accepts is 1.446734975 SOL. Optional: add a repository secret named `DEVNET_RPC_URL` if the public devnet RPC is dropping writes. Leave it unset to use `https://api.devnet.solana.com`.

Then Actions → deploy-devnet → Run workflow. The log prints, in order:

1. `Deployer balance: <lamports> lamports`
2. `Program id: <pubkey>`
3. `Upgrade authority: <deployer pubkey>`
4. `Explorer: https://explorer.solana.com/address/<id>?cluster=devnet`

The explorer link uses `?cluster=devnet`.

## Demo bond

The workflow does not call `initialize_bond`. That instruction creates the bond, the Token-2022 mint, period 0, and a verifier record, which is more rent, and the verifier in `fixtures/keys/verifier.json` is a public demo key. A devnet verifier is a separate key that stays out of git.

The public demo page uses a third secret, `DEVNET_DEMO_FUNDER_KEYPAIR`. It is not the deployer and not the program key. The page build inlines it, so it must be a new devnet-only wallet. See [DEMO_PAGES.md](DEMO_PAGES.md).
