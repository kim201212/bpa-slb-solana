[한국어](README.md)

[![ci](https://github.com/kim201212/bpa-slb-solana/actions/workflows/ci.yml/badge.svg)](https://github.com/kim201212/bpa-slb-solana/actions/workflows/ci.yml)

# BPA Arctic-route sustainability-linked bond (on-chain demo)

Busan Blockchain Hackathon 2026 · Track 01 Busan RWA

**A bond whose interest rises when an environmental target is missed**, on Solana. The report, the audit, the rate step, and the coupon and principal payments all run as rules of the on-chain program, and anyone can read that record.

> Hackathon prototype. The issuer, verifier, and auditor keys, the supply figures, and the payment token are stand-ins. [What is real and what is a stand-in](#what-is-real-and-what-is-a-stand-in) separates them.

- Live demo (devnet): https://kim201212.github.io/bpa-slb-solana/
- Devnet transaction record (32 transactions, issuance to redemption): [docs/DEVNET_RUN.md](docs/DEVNET_RUN.md)
- Program on Solana Explorer: https://explorer.solana.com/address/DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo?cluster=devnet
- Verifiable build: [verify the executable hash](#verifiable-build)
- Test evidence: [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md)

The role table, the limitations, and the rejection tests are in [SECURITY.md](SECURITY.md). A map of the docs is in [docs/INDEX.md](docs/INDEX.md).

## Summary

| | |
| --- | --- |
| Issuer (assumed) | Busan Port Authority (BPA, 부산항만공사) |
| Instrument | Sustainability-linked bond (SLB), issued as a Token-2022 token |
| Environmental target (KPI) | Non-clean-fuel share of Busan port bunkering supply **at or under 5.000%** |
| Maturity and coupons | 5 years, quarterly coupons, 20 in all |
| Coupon | 5.00% a year (1.25% a quarter) |
| KPI test | Once, at the end of year 3 (quarter 12) |
| If the target is missed | From quarter 13 the rate is 5.25% a year. Once it rises, it does not come down |
| Chain | Solana (Anchor program `slb_bond`) |

## Problem and solution

A sustainability-linked bond is a promise to pay more interest if the issuer misses an environmental target. An investor cannot easily check that the promise was kept.

- Who reported the figure, whether an audit confirmed it, and whether the rate moved as promised are scattered across institutions' documents.
- The underlying supply rows are commercial information and cannot be published.

This project answers with three rules.

1. **The rules live on a public chain.** The program executes the step-up condition and the coupon math. No instruction lets the admin rewrite that formula. The upgrade authority can still replace the program; [Trust assumptions](#trust-assumptions) names that key.
2. **The raw file stays private.** The supply document goes to a [Solana Private Channel](https://github.com/solana-foundation/solana-private-channels). The public chain stores the signed figure and the hash of the document.
3. **A report is not taken on its own.** An auditor compares the document with the report and puts the result on chain before the KPI is final. On a mismatch the rate does not move until a third party rules, or that party's window ends.

## Architecture

| Role | What they do | Who that stands for |
| --- | --- | --- |
| Issuer | Issues the bond, pays each quarter's coupon, redeems principal at maturity | Busan Port Authority |
| Investor | Only a wallet on the allowlist (KYC) can hold the bond | An institutional investor |
| Verifier | Signs the quarter-12 figure and the hash of the source document | The institution that computes and checks the KPI |
| Auditor | Compares the private-channel document with the report and signs match or mismatch | An accounting firm or a bond pricing agency |
| Finalizer | When the audit is a mismatch, upholds or overturns it | The bond trustee (사채관리회사) |

The current admin cannot be the auditor or the finalizer. The verifier that signed a report cannot audit that report or rule on it. The program rejects those cases. The exact signers are in [SECURITY.md](SECURITY.md).

```mermaid
flowchart LR
    A["Verifier<br/>signs the KPI figure"] --> B["Public chain<br/>figure + document hash"]
    A --> C["Private channel<br/>supply document"]
    C --> D["Auditor<br/>compares document and report"]
    D --> E{"Audit result"}
    E -- match --> F["The reported figure decides"]
    E -- mismatch --> G["Provisional miss<br/>rate unchanged"]
    G --> H["Finalizer rules"]
    H -- uphold --> I["Miss confirmed"]
    H -- overturn --> F
    F --> J["Met: 5.00% stays<br/>Miss: 5.25% from quarter 13"]
    I --> J
```

- **Coupon.** Each quarter the program computes `face × annual rate ÷ 4` and pays every holder in one instruction. A payment that drops a holder or changes an amount fails.
- **Step-up.** If quarter 12 is confirmed as a miss, the 5.25% annual rate applies from quarter 13. Quarter 12 itself is still paid at 5.00%.
- **What counts as a miss.** The figure is above the target, no report arrives by the deadline, the audit is a mismatch and the finalizer upholds it (or does not rule by the end of the window), or no audit arrives by the end of the audit window.
- **Provisional miss.** While a mismatch is unresolved, quarter 12 cannot be closed, the rate stays, and quarter 13 does not open.

Accounts, seeds, and each instruction are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Demo

`npm run stage` starts a local chain and the page. Five years are compressed into a few minutes. Seven steps, clicked in order. The left side keeps the current coupon, the KPI result, and the 20-quarter schedule. The right side is the step's buttons and the transactions that step sent.

| Step | Button | What to check |
| --- | --- | --- |
| 1. Issue | `로컬 데모 시작` | The bond, the schedule, and the audit policy are created. 1,000 units are minted only to the allowlisted wallet |
| 2. Coupons for quarters 1–11 | `1~11분기 이자 지급` | 12,500,000 won a quarter, eleven times. The schedule fills one cell at a time |
| 3. KPI report (quarter 12) | `미달 제출` or `달성 제출` | The supply table, the share, and the figure and document hash on chain. The report window is 20 seconds |
| 4. Audit | `채널에서 불러오기` → `해시 확인` → `감사 결과 제출` | The hash of the document from the private channel matches the hash on chain, and the verdict is recorded |
| 5. Close the KPI | `KPI 확정` | On a miss the coupon moves from 5.00% to 5.25% a year, from quarter 13 |
| 6. Coupons for quarters 12–20 | `12~20분기 이자 지급` | Quarter 12 is 12,500,000 won. Quarters 13–20 are 13,125,000 won |
| 7. Redeem | `만기 상환` | Principal of 1,000,000,000 won is paid and the bond tokens are burned |

After redemption, `새 채권으로 다시 시작` opens the next bond on the same chain, so a second path can be shown without restarting the validator.

### Three paths

Figures are for 1,000 units at a face value of 1,000,000 won.

| Path | At step 3 | At steps 4–5 | Result | What the investor receives |
| --- | --- | --- | --- | --- |
| Target met | `달성 제출` (3.114%) | Audit matches → close | 5.00% stays | Interest 250,000,000 won + principal = 1,250,000,000 won |
| Target missed | `미달 제출` (6.228%) | Audit matches → close | 5.25% from quarter 13 | Interest 255,000,000 won + principal = 1,255,000,000 won |
| False report caught | `잘못된 보고 제출` | Audit mismatches → `잠정 미달` → `감사 인정 · 미달 확정` → close | 5.25% from quarter 13 | 1,255,000,000 won |

The third path is the point of the project. A verifier can sign a met figure (3.114%) over the hash of a miss document. The auditor recomputes the document and records "reported 3.114% ≠ recomputed 6.228%". Quarter 12 becomes a provisional miss, and the finalizer (the bond-trustee role) has to uphold it before the rate rises. If the audit is wrong, `감사 기각 · 보고 수치로 판정` closes on the reported figure.

The click-by-click script, including the on-screen wording, is [docs/DEMO_RUNBOOK.md](docs/DEMO_RUNBOOK.md).

## Quickstart

Requires Node 22, Anchor CLI 1.2.2, Solana CLI 4.1.2, and Rust 1.89.0. Anchor 1.2.2 and the Solana CLI are in [docs/TOOLCHAIN.md](docs/TOOLCHAIN.md).

```bash
git clone https://github.com/kim201212/bpa-slb-solana && cd bpa-slb-solana
npm ci
npm ci --prefix frontend
npm run stage
```

- The first run builds the program, starts a local validator on port 8899, and opens the page at http://127.0.0.1:5173. Ctrl-C stops it.
- `npm run stage:spc` starts a real Solana Private Channels gateway in Docker alongside that.

The same flow from the command line, with the result checked at the end:

```bash
npm ci
anchor build --ignore-keys
npm run demo
```

Tests:

```bash
NO_DNA=1 anchor test --validator legacy   # on-chain tests
python3 -m unittest discover -s tests/plugin
```

Other ways to run, and the tool versions, are in [docs/REFERENCE.md](docs/REFERENCE.md).

## Test evidence

The execution record submitted for judging is [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md). The numbers below are copied from that file. They are the runs on 2026-12-11. This README does not add a count that file does not have. Devnet demo transactions are in [docs/DEVNET_RUN.md](docs/DEVNET_RUN.md).

| Suite | Tests | Result | Command |
| --- | --- | --- | --- |
| Anchor (local validator, mocha) | 159 passing, 4 pending, 0 failed | pass | `NO_DNA=1 anchor test --skip-build --validator legacy` |
| Rust unit (`slb_bond` library) | 32 passed, 0 failed | pass | `cargo test -p slb_bond --lib` |
| Devnet rent (CI anchor job) | 13 passed, 0 failed | pass | `python3 -m unittest discover -s tests/devnet -v` |
| Frontend typecheck | no test runner | pass (exit 0) | `npm run lint` (`frontend/`) |
| Frontend build | no test runner | pass (exit 0, 2.07s) | `npm run build` (`frontend/`) |
| Plugin | 41 passed, 0 failed | pass | `python3 -m unittest discover -s tests/plugin -v` |

The 4 pending Anchor tests are the real Solana Private Channels gateway tests in `tests/private_channel_spc.ts`. Mocha skips them when `SLB_SPC_URL` is unset. That run, and CI on `main`, do not set the variable. The 11 in-memory channel tests passed.

The on-chain log ended at 14:34:10 UTC on 2026-12-11. The test files are commit `dbac0a392a4fdd56a5b39a07858f4a75609f344e`. The program source matches `20d1c7f23e4c375246129d8ff811a4cb0267c90a`. Tool versions in that run: Anchor CLI 1.2.2, Solana CLI 4.1.2 (Agave), rustc 1.89.0 (`29483883e`, 2025-08-04), Node v22.24.0, npm 10.9.9, Python 3.12.3. The local ELF was `target/deploy/slb_bond.so`, 544,896 bytes.

The instruction-by-instruction matrix, the CI run URLs, and the devnet account output are in the evidence file.

## Devnet deployment

The program is on Solana devnet, at the same program id as the local demo.

| | |
| --- | --- |
| Program id | [`DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`](https://explorer.solana.com/address/DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo?cluster=devnet) |
| Last deploy | 2026-12-08, slot 530732558 |
| Deployed code | `main` at commit `e6eab69` (the 20-quarter schedule and the on-chain audit) |
| Program size | 524,064 bytes |
| Upgrade authority | `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6` |
| How it was deployed | GitHub Actions workflow `deploy-devnet`. Manual, and a reviewer has to approve it |

- Deploys are manual, so a later change to the program leaves the devnet build behind `main`. The build that is up is the last deploy slot on Explorer. [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md) records a `solana program show` on the public RPC that matches the row above (data length 524,064 bytes, the same authority and slot). The ELF in that evidence tree is 544,896 bytes. `propose_admin` / `accept_admin` and the `deactivate_kyc` token-account freeze are not in the binary from that query.
- The procedure and the rent math are in [docs/DEPLOY_DEVNET.md](docs/DEPLOY_DEVNET.md). The deploy job ships the `solana-verify` build, writes the on-chain executable hash and that build's hash to the job summary, and fails when they differ.
- <a id="verifiable-build"></a>The executable hash is in the deploy run summary. Anyone can reproduce it for the same commit. The workspace `Cargo.toml` and the release profile are at the repository root, and from that root `slb_bond` resolves to `programs/slb_bond`, so the mount path stays the default (the repository root). Docker and solana-verify 0.6.1 are required. The default architecture is v0, so the command passes `--arch v3` and the same image the workflow uses. Answer no if the tool asks to upload verification data.

```bash
solana-verify verify-from-repo \
  -u devnet \
  --program-id DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo \
  https://github.com/kim201212/bpa-slb-solana \
  --commit-hash <commit> \
  --library-name slb_bond \
  --base-image solanafoundation/solana-verifiable-build:4.1.2 \
  --arch v3
```

`<commit>` is the commit the deploy built.
- The seven-step demo's devnet transaction table is [docs/DEVNET_RUN.md](docs/DEVNET_RUN.md). The `devnet-run` Actions workflow writes the table and opens a pull request.

## Demo link

Public page: https://kim201212.github.io/bpa-slb-solana/

**Available after devnet redeploy.** A request to that URL on 2026-12-13 returned HTTP 404. [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md) records the same 404 on 2026-12-11. Until the page is up, the demo is `npm run stage` at http://127.0.0.1:5173.

Publishing the page is GitHub Pages by default, with `vercel.json` as an alternative. `npm run stage` stays the local validator, the airdrop, and the Vite channel stand-in.

The page goes out once Hyunggi puts a new devnet key (a JSON array) in the Actions secret **`DEVNET_DEMO_FUNDER_KEYPAIR`** and sets Settings → Pages → source to **GitHub Actions**. That key is not the deploy authority key (`DEVNET_DEPLOYER_KEYPAIR`). It is inlined into the public JavaScript, so it holds devnet SOL only. The steps are in [docs/DEMO_PAGES.md](docs/DEMO_PAGES.md).

## What is real and what is a stand-in

| Item | Status |
| --- | --- |
| Bond rules (schedule, coupon math, step-up, audit and ruling, redemption) | **Real.** The Solana program executes them, and the on-chain tests check them |
| Investor restriction | **Real.** Token accounts are created frozen, and only an allowlisted wallet is thawed. There is no identity provider. The issuer writes the list |
| Document-hash check | **Real.** The document and the salt are hashed again with SHA-256 and compared with the hash on chain |
| Private channel | The default is an in-memory stand-in. A real Private Channels v1.0.0 gateway can be started locally in Docker, and an earlier build was run against it on 2026-12-07. The current 20-quarter audit flow has not been run against that gateway |
| Issuer, verifier, auditor, finalizer | **Demo keys.** They are not real institutions |
| Supply figures | **Example data.** They are not Busan Port Authority statistics |
| Payment token | A token the demo mints itself. A stand-in for a KRW stablecoin. It is not money |
| Time | Five years are compressed into a few minutes. The 20-second quarter-12 report window and the 60-second maturity are real waits on the chain clock |
| Devnet | The program **is deployed** ([Devnet deployment](#devnet-deployment)). `npm run stage` is a local chain. A public static page can be published through 2026-12-15 ([docs/DEMO_PAGES.md](docs/DEMO_PAGES.md)) |

Limits worth knowing:

- The chain cannot read the document. It trusts the auditor's signature and the finalizer's signature. There is no instruction that proves a mismatch from the document on chain.
- Subscription proceeds are not implemented. Issuance mints tokens to an allowlisted wallet. Where the raised funds go is not recorded on chain.
- A coupon goes out only when the issuer sends the payment transaction. The program fixes the amount and the recipients. It does not run on the coupon date by itself.
- The KPI is the bunkering supply of the whole port of Busan. It does not measure individual ships on the Arctic route. LNG is not counted as a clean fuel.

## Trust assumptions

Hackathon prototype. What the program allows now, and what a production deployment would change.

- **There is no issue cap.** The bond admin (`current_admin`) can mint any amount, at any time, including after maturity, to a wallet on the KYC allowlist (`programs/slb_bond/src/instructions/mint_to_investor.rs`).
- **The devnet program can be replaced.** The upgrade authority of program `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo` is `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6`. That key can replace the program with another binary.
- **The KYC freeze and thaw authority is the bond PDA.** The mint authority and the freeze authority are both the bond PDA. `mint_to_investor` thaws. `deactivate_kyc` freezes again.
- **On a production deployment.** Cap issuance, or lock it after settlement, and move the upgrade authority to a multisig or make the program immutable.
- **`fixtures/keys/verifier.json` is a published demo-only key.** It is in the repository so the local tests and the page produce the same signature. Do not fund it on mainnet.
- **The early git history contains a localnet program keypair.** `target/deploy/slb_bond-keypair.json` was committed at the start and removed in #79. It is neither the devnet program key nor the deployer key.

## Layout

| Path | Contents |
| --- | --- |
| `programs/slb_bond` | Anchor program. Bond, schedule, report, audit, coupon, and redemption instructions |
| `services/verifier` | Verifier CLI. Hash, sign, submit a report, audit a channel disclosure |
| `services/keeper` | CLI that closes a period whose deadline has passed |
| `services/channel-stub` | In-memory stand-in for a private-channel gateway |
| `frontend` | Demo page (Vite + React) |
| `tests` | On-chain tests and page-flow tests |

- The bond token uses Token-2022 `DefaultAccountState` (frozen) and `InterestBearingConfig`.
- Verifier signatures are checked with Solana's ed25519 precompile.
- Program id: `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`

## Docs

- [Doc map](docs/INDEX.md): which document to open
- [Security](SECURITY.md): threat model, roles and permissions, limitations, rejection tests
- [Demo runbook](docs/DEMO_RUNBOOK.md): click order and on-screen wording
- [Architecture](docs/ARCHITECTURE.md): accounts, instructions, audit rules, private channel
- [Reference](docs/REFERENCE.md): layout, stand-ins, input format, tool versions, how to run
- [Test evidence](docs/TEST_EVIDENCE.md), [command-line demo](docs/DEMO.md), [devnet deploy](docs/DEPLOY_DEVNET.md), [devnet run record](docs/DEVNET_RUN.md)
- [Development plan](docs/PLAN.md) and [issue breakdown](docs/ISSUES.md) are archived. Read the **Archived / historical** banner at the top of each.

## License

[MIT](LICENSE). Copyright (c) 2026 kim201212.
