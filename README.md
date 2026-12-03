# Busan Shipping SLB (demo)

Busan Blockchain Hackathon 2026, Track 01 Busan RWA.

A tokenized shipping sustainability-linked bond (해운 지속가능연계채권) on Solana. A class society signs the vessel's attained CII. After the report deadline, anyone can crank the period: if the signed figure is above that period's target, or if no on-time report arrived, the Token-2022 coupon rate steps from **500 bp to 525 bp** and stays there.

`KpiReport` stores the 64-byte ed25519 signature, the attained figure, and a salted SHA-256 commitment. Fuel and voyage rows stay off-chain. KYC is an admin allowlist: new token accounts start frozen, and the program thaws only listed wallets.

This repository is a hackathon prototype. The verifier key, the voyage files, and the coupon "payment" are demo stand-ins.

## Docs

- [Development plan](docs/PLAN.md) — scope, the four build days, risks, the 9 Dec / 15 Dec line.
- [Architecture](docs/ARCHITECTURE.md) — accounts, instructions, the ed25519 check, privacy, and the Solana facts we verified (interest-bearing PDA, confidential transfers, precompile).
- [Issues](docs/ISSUES.md) — the GitHub issue breakdown for days 1–4, with acceptance criteria.
- [Devnet deploy](docs/DEPLOY_DEVNET.md) — manual GitHub Actions deploy, the SOL figure, and the keypair steps.

## Layout

| Path | What it does |
| --- | --- |
| `programs/slb_bond` | Anchor program. Instructions: `initialize_bond`, `add_verifier`, `deactivate_verifier`, `add_kyc`, `deactivate_kyc`, `mint_to_investor`, `submit_kpi_report`, `crank_period`, `open_next_period`. |
| `services/verifier` | Attestor CLI: `commit`, `sign`, `submit`, and `verify-local`. |
| `services/keeper` | One-shot crank. The only command is `crank`. |
| `frontend` | Vite + React demo. It initializes a bond on the local validator, submits a met or miss report, cranks after the Clock sysvar passes the deadline, and shows the coupon in basis points. CI runs `lint` and `build`. |
| `plugin` | Stdlib stdio MCP server (`python3 plugin/server.py`). Implemented tools: `compute_cii`, `get_cii_params`, `thetis_lookup`, `thetis_search`. `make_commitment` is not implemented. `ais_distance` is deferred. Skill notes are in `plugin/skills`. |
| `fixtures` | Synthetic DCS voyages, CII parameters (`fixtures/cii/params.json`), a cached THETIS-MRV extract, the demo verifier key, a MarinaNet mock, a KPI message vector, and a documentation-only annual window (`fixtures/profiles/annual.json`, not sent by the demo). |
| `tests` | Anchor localnet tests and plugin unit tests (`python3 -m unittest discover -s tests/plugin`). |
| `docs` | Plan, architecture, issue breakdown, and toolchain pins. |

## Fakes

Labeled as fakes.

- The verifier is a demo keypair in `fixtures/keys/`. It is a stand-in for DNV Veracity or a 한국선급 API, which are partner-only.
- Voyage data is synthetic DCS-shaped JSON. Ship-level IMO DCS is not public (anonymized publication is scheduled after 2027-09-01).
- KYC is the admin writing an allowlist account. There is no identity provider.
- Coupon cash is a label. `InterestBearingConfig` changes the Token-2022 UI amount over time. It does not mint tokens and it does not pay a bank. The headline number is the basis-point field.
- THETIS-MRV is a committed extract of the public annual workbook, used to show fuel, CO2, time at sea, CO2 per distance, and the recognized verifier. That workbook has no CII column.
- MarinaNet is a committed mock. AIS is a deferred tool name.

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

## Run it

From the repository root:

```bash
NO_DNA=1 anchor test --validator legacy
python3 -m unittest discover -s tests/plugin
```

The first command is the Anchor localnet suite on the pinned toolchain above. The second is the plugin unit tests, which use the Python standard library only.

The frontend dev server is Vite. In `frontend/`:

```bash
npm ci
npm run dev
```

That serves `http://127.0.0.1:5173`. Demo script: [docs/DEMO.md](docs/DEMO.md).
