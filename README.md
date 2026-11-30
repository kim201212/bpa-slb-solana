# Busan Shipping SLB (demo)

DSRV — Busan Blockchain Hackathon 2026, Track 01 Busan RWA.

A tokenized shipping sustainability-linked bond (해운 지속가능연계채권) on Solana. A class society signs the vessel's attained CII. After the report deadline, anyone can crank the period: if the signed figure is above that period's target, or if no on-time report arrived, the Token-2022 coupon rate steps from **500 bp to 525 bp** and stays there.

`KpiReport` stores the 64-byte ed25519 signature, the attained figure, and a salted SHA-256 commitment. Fuel and voyage rows stay off-chain. KYC is an admin allowlist: new token accounts start frozen, and the program thaws only listed wallets.

This repository is a hackathon prototype. The verifier key, the voyage files, and the coupon "payment" are demo stand-ins.

## Docs

- [Development plan](docs/PLAN.md) — scope, the four build days, risks, the 9 Dec / 15 Dec line.
- [Architecture](docs/ARCHITECTURE.md) — accounts, instructions, the ed25519 check, privacy, and the Solana facts we verified (interest-bearing PDA, confidential transfers, precompile).
- [Issues](docs/ISSUES.md) — the GitHub issue breakdown for days 1–4, with acceptance criteria.

No program is implemented yet. Day 1 starts from those three documents.
