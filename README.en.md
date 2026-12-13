[![ci](https://github.com/kim201212/bpa-slb-solana/actions/workflows/ci.yml/badge.svg)](https://github.com/kim201212/bpa-slb-solana/actions/workflows/ci.yml)

# BPA sustainability-linked bond for the Arctic route (on-chain demo)

Busan Blockchain Hackathon 2026 · Track 01 Busan RWA

The coupon **rises when the environmental target is missed**. Reporting, the audit, the step-up, and the coupon and principal payments all run as rules of a Solana program, and anyone can read the record.

> Hackathon prototype. The issuer, verifier, and auditor keys, the supply figures, and the payment token are stand-ins. See [What is real and what is a stand-in](#what-is-real-and-what-is-a-stand-in).

The Korean text is [README.md](README.md).

## Test evidence

The run record for the judges is [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md): the on-chain suite, the frontend build, the plugin tests, the instruction matrix, and the devnet program account. Devnet demo transactions are collected in [docs/DEVNET_RUN.md](docs/DEVNET_RUN.md). Until the first run, that page says pending first run.

## At a glance

| | |
| --- | --- |
| Issuer (assumed) | Busan Port Authority (BPA) |
| Instrument | Sustainability-linked bond (SLB), issued as a Token-2022 token |
| KPI | Non-clean-fuel share of Busan bunkering supply **at or below 5.000%** |
| Term | 5 years, a coupon each quarter, 20 coupons |
| Coupon | 5.00% a year (1.25% a quarter) |
| KPI test | Once, at the end of year three (quarter 12) |
| If the target is missed | 5.25% a year from quarter 13. It does not step back down |
| Chain | Solana (Anchor program `slb_bond`) |

## The problem

A sustainability-linked bond is a promise to pay a higher coupon when the issuer misses an environmental target. An investor cannot easily check that the promise was kept.

- Who reported the figure, whether an audit confirmed it, and whether the coupon moved as promised are scattered across institutions.
- The underlying supply rows are commercial information and are not published.

This project answers with three rules.

1. **The rule is on a public chain.** The program executes the step-up and the coupon math. The issuer cannot rewrite them.
2. **The source document stays private.** The supply rows go to [Solana Private Channels](https://github.com/solana-foundation/solana-private-channels). The public chain stores the signed figure and a hash of the document.
3. **A report is not trusted on its own.** The KPI closes only after an auditor signs a comparison of the document and the report. On a mismatch the coupon does not move until a third party rules.

## Who does what

| Role | What they do | In practice |
| --- | --- | --- |
| Issuer | Issues the bond, pays each quarter's coupon, redeems the principal at maturity | Busan Port Authority |
| Investor | Only a wallet on the KYC allowlist can hold the bond | Institutional investor |
| Verifier | Signs the quarter-12 figure and the document hash | The party that computes the KPI |
| Auditor | Compares the private-channel document with the report and signs match or mismatch | Auditor or rating agency |
| Resolver | On a mismatch, upholds or overturns the audit | Bond trustee |

The issuer key cannot be the auditor or the resolver, and the verifier that signed a report cannot audit or resolve that report. The program rejects it.

## How it runs

- **Coupon.** Each quarter the program pays `face × annual rate ÷ 4` to every holder in one instruction. A payment that skips a holder or changes the amount fails.
- **Step-up.** When quarter 12 closes as a miss, the coupon from quarter 13 is 5.25% a year. Quarter 12 itself is still paid at 5.00%.
- **What counts as a miss.** The figure is above the target, there is no on-time report, the auditor's mismatch is upheld (or the resolver stays silent through the window), or nobody audits the report before the audit window ends.
- **Provisional miss.** While a mismatch is unresolved, quarter 12 cannot close, the coupon stays put, and quarter 13 does not open.

## Demo flow

`npm run stage` starts a local chain and the page. Five years are compressed to a few minutes. The left side keeps the coupon, the KPI, and the 20-quarter schedule. The right side is one step at a time, with the transactions that step sent.

| Step | Button | What to check |
| --- | --- | --- |
| 1. Issuance | Start the local demo | The bond, the schedule, and the audit policy are created, and 1,000 units are minted only to the allowlisted wallet |
| 2. Quarters 1–11 | Pay quarters 1–11 | 12,500,000 won each quarter, and the schedule fills in |
| 3. KPI report (quarter 12) | Submit miss or submit met | The supply table, the share, the on-chain figure, and the document hash. The report window is 20 seconds |
| 4. Audit | Load from the channel, check the hash, submit the verdict | The document from the private channel hashes to the on-chain commitment, and the verdict is recorded |
| 5. Close the KPI | Close the KPI | On a miss the coupon moves from 5.00% to 5.25% a year, from quarter 13 |
| 6. Quarters 12–20 | Pay quarters 12–20 | Quarter 12 is 12,500,000 won; quarters 13–20 are 13,125,000 won |
| 7. Redeem | Redeem at maturity | 1,000,000,000 won of principal is paid and the bond tokens are burned |

Figures are for 1,000 units with a face value of 1,000,000 won. A met path (3.114%) keeps 5.00% and pays 250,000,000 won of coupons plus principal. A miss (6.228%) pays 255,000,000 won of coupons plus principal. A false report that signs the met figure over the miss document is caught by the audit and stays a provisional miss until the resolver upholds it.

The click-by-click script is [docs/DEMO_RUNBOOK.md](docs/DEMO_RUNBOOK.md).

## Run it

Requirements: Node 22, Anchor CLI 1.2.2, Solana CLI 4.1.2, Rust 1.89.0. Pinning is in [docs/TOOLCHAIN.md](docs/TOOLCHAIN.md).

```bash
git clone https://github.com/kim201212/bpa-slb-solana && cd bpa-slb-solana
npm ci
npm ci --prefix frontend
npm run stage
```

That builds the program once, starts a local validator on port 8899, and opens http://127.0.0.1:5173. Ctrl-C stops it. `npm run stage:spc` also starts a Solana Private Channels gateway in Docker.

The same flow from the command line, with the result checked:

```bash
npm ci
anchor build --ignore-keys
npm run demo
```

Tests:

```bash
NO_DNA=1 anchor test --validator legacy
python3 -m unittest discover -s tests/plugin
```

Other options are in [docs/REFERENCE.md](docs/REFERENCE.md).

## Devnet

The program is on Solana devnet at the same id as the local demo.

| | |
| --- | --- |
| Program id | [`DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`](https://explorer.solana.com/address/DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo?cluster=devnet) |
| Last deploy | 2026-12-08, slot 530732558 |
| Deployed commit | `e6eab69` on `main` (20-quarter schedule and the on-chain audit) |
| Program size | 524,064 bytes |
| Upgrade authority | `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6` |
| How it deploys | GitHub Actions workflow `deploy-devnet`. Manual, and a reviewer has to approve it |

- A later commit on `main` is not on devnet until someone runs that workflow. The Explorer shows the last deploy slot.
- The procedure, the rent figure, and how to reproduce the build with `solana-verify` are in [docs/DEPLOY_DEVNET.md](docs/DEPLOY_DEVNET.md). The deploy job writes the on-chain executable hash and the local build hash to the job summary.
- The seven-step demo's devnet transactions are in [docs/DEVNET_RUN.md](docs/DEVNET_RUN.md). Until the first run, that page says pending first run. The `devnet-run` workflow writes the table and opens a pull request.

## Public demo page (devnet, through 2026-12-15)

The same screen can be a static site pointed at devnet. GitHub Pages is the default; `vercel.json` is the alternative. `npm run stage` is unchanged: local validator, airdrop, and the channel stub in Vite.

The page needs a new devnet key in the Actions secret **`DEVNET_DEMO_FUNDER_KEYPAIR`**, and Pages set to GitHub Actions. That key is not the upgrade authority. It is inlined in the public JavaScript, so it should hold only devnet SOL. See [docs/DEMO_PAGES.md](docs/DEMO_PAGES.md).

## What is real and what is a stand-in

| Item | Status |
| --- | --- |
| Bond rules (schedule, coupon math, step-up, audit, redemption) | **Real.** The Solana program executes them and the on-chain tests check them |
| Investor restriction | **Real.** Token accounts are created frozen and only an allowlisted wallet is thawed. There is no identity provider; the issuer writes the list |
| Document hash | **Real.** SHA-256 of the document bytes plus the salt, compared with the on-chain commitment |
| Private channel | The default is an in-memory stub. A real Private Channels v1.0.0 gateway can run in local Docker and was exercised on 2026-12-07. The current 20-quarter audit flow has not been run against that gateway |
| Issuer, verifier, auditor, resolver | **Demo keys.** Not real institutions |
| Supply figures | **Example data.** Not Busan Port Authority statistics |
| Payment token | Minted by the demo. A stand-in for a won stablecoin, not money |
| Time | Five years are compressed. The 20-second quarter-12 window and the 60-second maturity on the page are real waits on the chain clock |
| Devnet | The program **is deployed** ([Devnet](#devnet)). `npm run stage` is a local chain. A public static page can be published through 2026-12-15 ([docs/DEMO_PAGES.md](docs/DEMO_PAGES.md)) |

Limits worth knowing:

- The chain does not read the document. It trusts the auditor's and the resolver's signatures. There is no instruction that publishes the document to prove a mismatch.
- There is no subscription payment. Minting does not take payment, and nothing records where proceeds go.
- A coupon is paid only when the issuer sends `pay_coupon`. The program fixes the amount and the holders. It does not run on a calendar.
- The KPI is the bunkering supply of the whole port. It does not measure an individual ship on the Arctic route. LNG is not a clean fuel.

## Trust assumptions

This is a hackathon prototype: what the program allows now, and what a production deployment would change.

- **No issuance cap.** `current_admin` can mint any amount to an allowlisted wallet at any time, including after maturity (`programs/slb_bond/src/instructions/mint_to_investor.rs`).
- **The devnet program can be upgraded.** The upgrade authority of `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo` is `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6`.
- **The bond PDA is the freeze authority and the mint authority.** `mint_to_investor` thaws. `deactivate_kyc` freezes again.
- **A production version** would cap issuance or freeze it after settlement, and would move the upgrade authority to a multisig or make the program immutable.
- **`fixtures/keys/verifier.json` is a public demo key.** It is in git so the local tests and the page produce the same signature. Do not put mainnet funds on it.
- **An early commit contained a localnet program keypair.** `target/deploy/slb_bond-keypair.json` was removed in #79. It is neither the devnet program key nor the deployer key.

## Layout

| Path | What it is |
| --- | --- |
| `programs/slb_bond` | Anchor program: bond, schedule, report, audit, coupon, redemption |
| `services/verifier` | Verifier CLI: hash, sign, submit, channel audit |
| `services/keeper` | Cranks a period whose deadline has passed |
| `services/channel-stub` | In-memory stand-in for the private-channel gateway |
| `frontend` | Demo page (Vite + React) |
| `tests` | On-chain tests and the page-flow tests |

- The bond token uses Token-2022 `DefaultAccountState` (frozen) and `InterestBearing`.
- The verifier signature is checked with the ed25519 precompile.
- Program id: `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`

## Docs

- [Demo runbook](docs/DEMO_RUNBOOK.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Reference](docs/REFERENCE.md)
- [Command-line demo](docs/DEMO.md), [plan](docs/PLAN.md), [devnet deploy](docs/DEPLOY_DEVNET.md), [devnet run record](docs/DEVNET_RUN.md)

## License

[MIT](LICENSE). Copyright (c) 2026 kim201212.
