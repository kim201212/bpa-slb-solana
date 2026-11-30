# Busan Shipping SLB (demo)

DSRV — Busan Blockchain Hackathon 2026, Track 01 Busan RWA.

A tokenized shipping sustainability-linked bond (해운 지속가능연계채권) on Solana. A class society signs the vessel's attained CII. After the report deadline, anyone can crank the period: if the signed figure is above that period's target, or if no on-time report arrived, the Token-2022 coupon rate steps from **500 bp to 525 bp** and stays there.

`KpiReport` stores the 64-byte ed25519 signature, the attained figure, and a salted SHA-256 commitment. Fuel and voyage rows stay off-chain. KYC is an admin allowlist: new token accounts start frozen, and the program thaws only listed wallets.

This repository is a hackathon prototype. The verifier key, the voyage files, and the coupon "payment" are demo stand-ins.

## Docs

- [Development plan](docs/PLAN.md) — scope, the four build days, risks, the 9 Dec / 15 Dec line.
- [Architecture](docs/ARCHITECTURE.md) — accounts, instructions, the ed25519 check, privacy, and the Solana facts we verified (interest-bearing PDA, confidential transfers, precompile).
- [Issues](docs/ISSUES.md) — the GitHub issue breakdown for days 1–4, with acceptance criteria.

## Layout

| Path | What lands here |
| --- | --- |
| `programs/slb_bond` | Anchor program. Issue 1 is a `ping` placeholder. |
| `services/verifier` | Attestor CLI: `commit`, `sign`, and `submit`. |
| `services/keeper` | One-shot crank, later. |
| `frontend` | Demo UI, later. CI already runs `lint` and `build`. |
| `plugin` | Stdlib MCP server. Tools are stubs. |
| `fixtures` | Synthetic inputs, later. |
| `tests` | Anchor localnet test and plugin unit tests. |
| `docs` | Plan, architecture, issues. |

## Toolchain

Pinned in `Anchor.toml` and `rust-toolchain.toml`:

- Anchor CLI **1.2.2**
- Solana / Agave CLI **4.1.2** (platform-tools v1.57, SBPF v3)
- Host Rust **1.89.0**
- The program crate depends on `anchor-lang` 1.2.2 with the default `solana-v3` features. `solana-v4` stays off.

`anchor test` in Anchor 1.2.2 starts surfpool unless told otherwise. This repo uses the stock `solana-test-validator` from Solana CLI 4.1.2:

```bash
NO_DNA=1 anchor test --validator legacy
```

The program id is `6ZKhigkzAnaLgBsZmqmheDRurTXL3MHw3wgG2ZvKjkw5`. The matching keypair is committed at `target/deploy/slb_bond-keypair.json` so later issues keep the same address. It is a throwaway localnet key.

Resolved crate versions from `Cargo.lock` are in [docs/TOOLCHAIN.md](docs/TOOLCHAIN.md).
