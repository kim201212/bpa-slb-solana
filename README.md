# BPA bunkering SLB (demo)

Busan Blockchain Hackathon 2026, Track 01 Busan RWA.

A tokenized sustainability-linked bond issued by **Busan Port Authority (부산항만공사, BPA)**.

- **KPI.** The non-clean-fuel share of Busan port bunkering supply, in **%**. Lower is better. The demo target is 5.000%. The bond tests it once, at the end of year three.
- **Coupon.** 500 bp a year, paid quarterly for five years: 20 coupons. An external verifier signs the share for the observation quarter, which is quarter 12 (period index 11). After that quarter's report deadline, anyone can close it (`crank_period`). If the signed share is above the target, or if no on-time report arrived, the coupon steps from **500 bp to 525 bp**, once, and stays there. The quarter that missed still pays its own coupon at the old rate. The step is paid from the next quarter's coupon. The other 19 quarters take no report and cannot move the rate.
- **Cash.** The issuer pays one coupon per quarter to every holder, and the principal at maturity, in a demo payment token.
- **Privacy.** The public chain holds the signed figure and a salted hash of the supply document. The document is in a [Solana Private Channels](https://github.com/solana-foundation/solana-private-channels) transaction. An auditor with channel read access fetches it and checks it against the chain.
- **Audit.** The auditor's verdict goes on chain (#128). The quarter that tests the KPI closes only on an audit of its report. A match lets the signed figure decide. A mismatch is a provisional miss: the quarter stays open and the coupon does not move until the resolver upholds it (a miss), overturns it (the figure decides), or stays silent past its window (a miss). A report that nobody audits inside the audit window is a miss. The auditor stands for an accounting firm or a bond pricing agency (회계법인 또는 채권평가사), and the resolver for the bond trustee (사채관리회사). In the demo both are demo keys. The chain cannot see the document: it trusts those two signatures.
- **Holders.** KYC is an admin allowlist: new token accounts start frozen, and the program thaws only listed wallets.

The on-screen demo runs all 20 quarters in seven steps: issue, the coupons of quarters 1 to 11 at 500 bp, the KPI report for quarter 12, the audit, the KPI result, the coupons of quarters 12 to 20, and the principal. On the miss path quarter 12 still pays 500 bp and quarters 13 to 20 pay 525 bp. With face value 1,000,000 and 1,000 units, a quarter pays 12,500,000 at 500 bp and 13,125,000 at 525 bp. Interest over the five years is 250,000,000 when the target is met and 255,000,000 when it is missed. `npm run stage` starts it. [docs/DEMO_RUNBOOK.md](docs/DEMO_RUNBOOK.md) is the click-by-click script.

The pitch sets this bond next to Busan's Arctic-route plans: Busan port is a candidate hub for the route, and the route's fuel rules are weaker than its traffic growth. The bond does not label the route green. It puts a fuel target on the port the ships leave from, and the issuer pays a higher coupon when the target is missed. What the money is for, how the bond relates to the route, and what the KPI covers are under [Proceeds, the Arctic route, and the KPI scope](#proceeds-the-arctic-route-and-the-kpi-scope). The screen title is `BPA 북극항로 연계 지속가능연계채권`.

The screen shows the demo integers as percent: target **5.000%**, met **3.114%** (coupon stays 500 bp), miss **6.228%** (coupon steps to 525 bp). The program still compares `attained <= target` on a scaled integer. Field names are unchanged. `vessel_imo` holds a numeric supply-series ID (`1234567` in the demo). `capacity_dwt` stays `100000` and is not the share's denominator. The mapping is in [fixtures/bunkering/README.md](fixtures/bunkering/README.md).

`KpiReport` stores the 64-byte ed25519 signature, the attained figure, a salted SHA-256 commitment, and the signature of the private-channel transaction whose memo holds the supply rows and the salt. By default the channel gateway is an in-memory stub. A real Solana Private Channels v1.0.0 gateway was run on one machine on 7 Dec 2026 (`npm run stage:spc`); what that covered is under [Fakes](#fakes). The pitch presents admin succession as a BPA multisig. The program stores one admin pubkey.

This repository is a hackathon prototype. The external-verifier key, the example bunkering files, and the coupon "payment" are demo stand-ins. LNG is not counted as clean (decided 2026-12-04, #86).

## Proceeds, the Arctic route, and the KPI scope

This section is the pitch's framing. None of it is program behavior, and the figures behind it are not BPA statistics.

**Use of proceeds.** The pitch allocates the proceeds first to the low- and zero-carbon fuel supply infrastructure at Busan New Port (부산신항 친환경 복합에너지 터미널). The chain is: proceeds → fuel-supply infrastructure → more clean fuel in Busan's bunkering supply → a lower non-clean share, which is the KPI. A sustainability-linked bond is a general-purpose instrument, so this is an intended allocation that the issuer would disclose. It is not a ring-fenced green-bond use of proceeds, and the coupon depends on the KPI only. The repo has no subscription payment: `mint_to_investor` mints units to a KYC'd wallet and takes no payment, and no account records where the proceeds go. The cash leg that exists runs the other way: the issuer pays a coupon per period and the principal at maturity, in a demo payment token.

**Link to the Arctic route.** The link is indirect. A ship that sails the route from Busan can only bunker clean fuel there if the port supplies it. The bond pays for that supply and penalizes the issuer when the port's fuel mix does not move. It does not fund Arctic sailings, set a rule for ships on the route, or measure their emissions. Nothing in the program or the supply file names a route.

**KPI scope.** The measured KPI is the non-clean-fuel share of all bunkering supplied at Busan port, in percent. Lower is better. That is the wording to use on stage. "Clean-fuel share of ships departing Busan" is not what the code measures: the figure counts tonnes supplied, not ships, it misses a ship that leaves Busan without bunkering there, and it does not single out Arctic sailings. The supply schema has no per-ship, destination, or route field: `imo` and `vessel_name` label the supply series, not a ship. Narrowing the scope to Arctic departures is on the [roadmap](docs/PLAN.md#roadmap-not-in-the-1211215-build) and is not built.

## Docs

- [Development plan](docs/PLAN.md) — scope, the four build days, risks, the 9 Dec / 15 Dec line.
- [Architecture](docs/ARCHITECTURE.md) — accounts, instructions, the ed25519 check, privacy, and the Solana facts we verified (interest-bearing PDA, confidential transfers, precompile).
- [Issues](docs/ISSUES.md) — the GitHub issue breakdown for days 1–4, with acceptance criteria.
- [Devnet deploy](docs/DEPLOY_DEVNET.md) — the manual `deploy-devnet` workflow (`workflow_dispatch` only), the SOL figure, and the keypair steps. The program id is `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`. The upgrade authority is `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6`. The workflow first ran on 2026-12-04, and the first three runs failed at the Deploy step (#80). The Actions tab has the latest run. The program is on devnet only once a run finishes green. Devnet still runs the older build: `set_schedule`, the quarterly coupon, and the on-chain audit are not deployed there.

## Layout

| Path | What it does |
| --- | --- |
| `programs/slb_bond` | Anchor program. Instructions: `initialize_bond`, `set_schedule`, `add_verifier`, `deactivate_verifier`, `add_kyc`, `deactivate_kyc`, `mint_to_investor`, `submit_kpi_report`, `crank_period`, `open_next_period`, the audit: `set_audit_policy`, `submit_audit`, `resolve_audit`, and the cash leg: `init_settlement`, `pay_coupon`, `fund_principal`, `redeem_principal`. |
| `services/verifier` | Attestor CLI: `commit`, `sign`, `submit`, `audit`, and `verify-local`. `submit` writes the document and salt into the private channel as a memo, then sends the L1 report that names that channel transaction. `audit` reads a `KpiReport` slot, fetches the memo from the channel, and checks the signer, the bond and period, the commitment, and the attained integer. The gateway is `--channel-url` or `SLB_CHANNEL_URL`, and its token is read from `SLB_CHANNEL_TOKEN`. Voyage files still go through `compute_cii`. A `busan-port-bunkering-supply/v1` file reports the non-clean-fuel share instead. The auditor hash check calls `auditCommitment` in `services/verifier/src/commitment.ts`, which runs `commitDocument` (SHA-256 of the canonical JSON bytes concatenated with the raw salt) and compares that digest to one `KpiReport` slot. |
| `services/channel-stub` | In-memory fake of a Solana Private Channels gateway (`npm run channel-stub`). It answers `getLatestBlockhash`, `sendTransaction` (Memo only), `getSignatureStatuses`, and `getTransaction`, which needs an operator token when `CHANNEL_STUB_OPERATOR_TOKEN` is set. Tests, `npm run demo`, and the Vite dev server (at `/channel`) use it. |
| `services/keeper` | One-shot crank. The only command is `crank`. |
| `frontend` | Vite + React demo, in two halves. The page text is Korean. The left half holds still: the coupon in basis points and its one step, the submitted non-clean-fuel share against the target with `달성` or `미달`, and the period ledger. The right half shows one step at a time, seven in all: **발행** (initialize the bond, set the 20-quarter schedule, open the settlement, allowlist, mint), **1~11분기 이자** (close and pay the quarters before the KPI test, at 500 bp), **KPI 보고** (submit a met or miss report for quarter 12; the supply rows, the share, the commitment, and the private-channel transaction), **감사** (the auditor check, then `submit_audit` with its result), **KPI 확정** (`crank_period`, after the Clock sysvar passes the deadline and an audit of the report is on chain; a countdown until then; on a mismatch, `resolve_audit` first), **12~20분기 이자**, and **만기 상환**. Every step lists the transactions it sent, and **TX 로그** at the foot lists them all, each signature shortened with a copy button. **감사** loads the document from the channel or takes pasted KPI JSON and a salt, calls `auditReport`, and shows `일치`, `불일치`, or `수치 불일치` (the hash matches and the document's share is not the signed number). **잘못된 보고 제출** sends that third case on purpose. **발행** also sends `set_audit_policy`, with 3,600-second windows, and lists the `감사인` and `확정자` demo keys. After a check, **감사 결과 제출 · 일치** or **감사 결과 제출 · 불일치** sends the result on screen as `submit_audit`, signed by the auditor demo key. The flow stays on **감사** until an audit of the current report is on chain. The page reads the audit from the chain, so a reload keeps it, and a report replaced after its audit reads `재감사 필요`. With no audit after the deadline, **KPI 확정** reads `감사 대기` and its button is disabled. On a mismatch it reads `잠정 미달` with the coupon unchanged; after the deadline **감사 인정 · 미달 확정** or **감사 기각 · 보고 수치로 판정** sends `resolve_audit`, signed by the resolver demo key, and `crank_period` follows. With no `KpiReport` commitment on the period it shows only the recomputed digest. It reads the on-time commitment when that slot is filled, and the late commitment otherwise. The outcomes read `진행`, `달성`, `미제출`, `미달` for `Open`, `Met`, `MissedAbsent`, `MissedAboveTarget`; `MissedUnaudited` and `MissedAuditMismatch` read `미달` too. The page says it is a local demo with example data and not a legal verification. CI runs `lint` and `build`. |
| `plugin` | Stdlib stdio MCP server (`python3 plugin/server.py`). Implemented tools: `compute_cii`, `get_cii_params`, `thetis_lookup`, `thetis_search`. `make_commitment` is not implemented. `ais_distance` is deferred. Skill notes are in `plugin/skills`. |
| `fixtures` | Synthetic DCS voyages, CII parameters (`fixtures/cii/params.json`), example Busan bunkering supply (`fixtures/bunkering/busan-supply.example.json`), v1 supply files (`fixtures/bunkering/share-miss-period-11.json` signs `6228000` and is the report `npm run demo` submits, for the observation quarter; `fixtures/bunkering/share-met.json` signs `3114000`, and the runner sends it to period 0 only to show it refused; `share-miss.json` and `share-miss-period-1.json` are the same miss at periods 0 and 1), a cached THETIS-MRV extract, the external-verifier demo key, a MarinaNet mock, a KPI message vector, a documentation-only annual window (`fixtures/profiles/annual.json`, not sent by the demo), and the auditor pair `fixtures/auditor/matching.json` (the disclosed met document, same bytes as `fixtures/bunkering/share-met.json`) and `fixtures/auditor/tampered.json` (that document with VLSFO tonnes `2001`). |
| `tests` | Anchor localnet tests, including `tests/auditor_verify.ts`, `tests/missed_late_edge.ts`, `tests/bond_timeline_view.ts`, and `tests/bunkering_supply_chain.ts`. Share parsing tests are `tests/bunkering_share.ts`. Plugin unit tests: `python3 -m unittest discover -s tests/plugin`. Devnet rent checks, no RPC: `python3 -m unittest discover -s tests/devnet -v`. |
| `scripts` | `npm run stage` runs `scripts/stage.sh`: validator, page, and browser for the on-screen demo. `npm run stage:spc` is the same with a real Private Channels gateway, which `npm run spc -- up|status|down` (`scripts/spc-local.ts`) starts in Docker. `npm run demo` runs `scripts/demo.ts`. `scripts/devnet_rent.py` is the rent figure the deploy workflow checks. `scripts/patch_devnet_program_id.py` rewrites only the `[programs.devnet]` address. The committed address is already the devnet id, so the workflow does not run it. |
| `docs` | Plan, architecture, issue breakdown, toolchain pins, the demo runner (`docs/DEMO.md`), and the manual devnet workflow (`docs/DEPLOY_DEVNET.md`). |
| `.github/workflows` | `ci.yml` runs on push and pull request. `deploy-devnet.yml` is the `deploy-devnet` workflow and runs only from `workflow_dispatch`. It first ran on 2026-12-04, and the first three runs failed at the Deploy step (#80). The Actions tab has the latest run. The program is on devnet only once a run finishes green. |

## Fakes

Labeled as fakes.

- By default the private channel is `services/channel-stub`, an in-memory stand-in for the gateway. It has no sequencer, no Postgres, and no escrow, and it forgets everything when it stops. `npm test`, CI, `npm run demo`, and `npm run stage` use it.
- `npm run stage:spc` and `npm run spc -- up` use a real Solana Private Channels v1.0.0 gateway in Docker on this machine, with auth on. The disclosure, the audit, `npm run demo -- --channel-url`, and the page were run against it on 7 Dec 2026 (see [Private channel disclosure](docs/ARCHITECTURE.md#private-channel-disclosure)). That stack is the channel alone: no L1 escrow, no deposits, no withdrawals. Nobody hosts a public gateway, so there is none on devnet for this project.
- The external verifier is a demo keypair in `fixtures/keys/`. It is a stand-in, not a BPA key and not a class-society API.
- The auditor and the resolver are demo keys too: the page uses fixed demo keys and `npm run demo` makes two new ones per run. Neither is an accounting firm, a bond pricing agency, or a bond trustee. The program takes the auditor's verdict and the resolver's ruling on their signatures. It does not check the document, and proving a mismatch on chain from the disclosed document is not built. `npm run demo` runs the match path only. The mismatch, uphold, overturn, and timeout paths are in the on-chain tests (`tests/settlement.ts`, `audit policy`). The page has been run in a real render through a match, a mismatch that was upheld, and a mismatch that was overturned; the timeouts and a replaced report have not been rendered.
- Voyage data is synthetic DCS-shaped JSON and stays on the verifier test path. Ship-level IMO DCS is not public (anonymized publication is scheduled after 2027-09-01). `npm run demo` submits `fixtures/bunkering/share-miss-period-11.json` through `busan-port-bunkering-supply/v1`, with `clean_fuels` stated as the default set (ammonia, biofuel, hydrogen, methanol; LNG excluded). It also sends `fixtures/bunkering/share-met.json` to period 0, which takes no report, and checks that the program refuses it.
- `fixtures/bunkering/busan-supply.example.json` is example data. It is not a Busan Port Authority bunkering statistic and not a legal KPI source.
- KYC is the admin writing an allowlist account. There is no identity provider. The pitch admin is a multisig; the program still has one admin pubkey.
- Proceeds are a story. No instruction takes a payment for the bond units, and nothing on chain records an allocation to the fuel-supply terminal.
- Coupon and principal are paid in a token the demo mints for itself, a stand-in for a KRW stablecoin. It is not a stablecoin and not money. The stated rate is annual. One quarter pays a quarter of it (the rate divided by `coupons_per_year`), with no day-count fraction and no record date. The demo's five years pass in minutes: every quarter except the observation quarter is opened with a window that is already over, and the maturity is seconds away. A step-up is paid from the quarter after the one that missed. `InterestBearingConfig` is separate: it changes the Token-2022 UI amount over time, mints nothing, and pays nothing.
- THETIS-MRV is a committed extract of the public annual workbook, used to show fuel, CO2, time at sea, CO2 per distance, and the recognized verifier. That workbook has no CII column.
- MarinaNet is a committed mock. AIS is a deferred tool name.
- The auditor check recomputes the hash of a disclosed file. The demo files are `fixtures/auditor/matching.json` and `fixtures/auditor/tampered.json`. The matching file is a `busan-port-bunkering-supply/v1` example (`example_data: true`) with the same bytes as `fixtures/bunkering/share-met.json`. The tampered file is that document with VLSFO tonnes `2001`. The page calls the screen a local demonstration.

## Bunkering-supply input

`services/verifier` accepts a second fixture shape. A voyage file is unchanged: no `schema` key, `compute_cii` supplies `attained_scaled`, and the met fixture still signs `3114000`. A document with `"schema": "busan-port-bunkering-supply/v1"` is Busan port bunkering supply. The attained KPI is the non-clean-fuel share in percent, times `1000000`, rounded half away from zero. Lower is better. The program still treats `attained <= target` as met. The signed message is `SLBKPI_2` for both shapes, and the program has no bunkering account or instruction.

The example file `fixtures/bunkering/busan-supply.example.json` is example data. Under the default clean set it is 95% non-clean, so `sign` writes `95000000`.

Default clean fuels, when the file omits `clean_fuels`: `ammonia, biofuel, hydrogen, methanol`. LNG is a known fuel and is not in that list. LNG stays out of the default by decision (2026-12-04, #86). Change it with the file's `clean_fuels` or with `--clean-fuels`. The share formula does not special-case LNG. `--clean-fuels` replaces the whole set (it does not add one name). `commit` does not take the flag. The hashed document always states `clean_fuels`: when the file omits it, `commit`, `sign`, and `submit` write the default set into the hashed copy, so the commitment covers the set that produced the share. With the flag, `sign` and `submit` write the canonical names, sorted, instead. The file on disk is left as it is. Without the flag, `sign` hashes the same bytes as `commit`.

```bash
npm run verifier -- commit --fixture fixtures/bunkering/busan-supply.example.json --salt <64 hex chars>
npm run verifier -- sign --fixture fixtures/bunkering/busan-supply.example.json --salt <64 hex chars> --rating A --bond <pubkey> --channel-signature <128 hex chars>
npm run verifier -- sign --fixture fixtures/bunkering/busan-supply.example.json --salt <64 hex chars> --rating A --bond <pubkey> --clean-fuels methanol,LNG --channel-signature <128 hex chars>
npm run verifier -- submit --fixture fixtures/bunkering/busan-supply.example.json --salt <64 hex chars> --rating A --bond <pubkey> --channel-url <gateway>
npm run verifier -- audit --bond <pubkey> --period 0 --channel-url <gateway>
```

`sign` is offline, so it takes `--channel-signature <128 hex chars, or the base58 text submit prints>`: the channel transaction the message will name. `submit` gets that signature from the gateway.

`--rating` is still required. The share does not choose the letter. `--clean-fuels methanol,LNG` on the example is 90% (`90000000`). The full key table, the closed fuel list, and the aliases are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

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

The program id is `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo` on localnet and devnet. The program keypair is the `DEVNET_PROGRAM_KEYPAIR` secret and is not in git. `anchor test` loads that address with `solana-test-validator --bpf-program` (Anchor passes `[programs.localnet]` through). `anchor build --ignore-keys` does not write a new keypair into `target/deploy`. `anchor keys sync` would copy a keypair's pubkey into `declare_id!`, which needs the secret or a newly generated key, so this repo does not run it.

Resolved crate versions from `Cargo.lock` are in [docs/TOOLCHAIN.md](docs/TOOLCHAIN.md).

## Run it

From the repository root:

```bash
NO_DNA=1 anchor test --validator legacy
python3 -m unittest discover -s tests/plugin
```

The first command is the Anchor localnet suite on the pinned toolchain above. It includes `tests/auditor_verify.ts` and `tests/missed_late_edge.ts`. The auditor file checks `fixtures/auditor/matching.json` against the met commitment `13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`, and checks that `fixtures/auditor/tampered.json` does not match. The edge file waits until the Clock sysvar passes a deadline 20 seconds ahead: a late met report leaves the crank at `MissedAboveTarget` and 525 bp, and a signature with the first byte flipped is rejected by the ed25519 precompile before `submit_kpi_report` runs. `tests/bond_timeline_view.ts` checks the timeline model in the same suite. The second command is the plugin unit tests, which use the Python standard library only.

Devnet rent, with no RPC:

```bash
python3 -m unittest discover -s tests/devnet -v
```

The local demo runner needs a root install and a built program. From the repository root:

```bash
npm ci
anchor build --ignore-keys
npm run demo
```

The fast pair CI runs, on a port that stays clear of a validator left on 8899:

```bash
npm run demo -- --period-secs 10 --report-window-secs 5 --rpc-port 18999
```

Stage timings and the other flags are in [docs/DEMO.md](docs/DEMO.md).

The deploy step is the manual GitHub Actions workflow `deploy-devnet`, written up in [docs/DEPLOY_DEVNET.md](docs/DEPLOY_DEVNET.md). It first ran on 2026-12-04, and the first three runs failed at the Deploy step (#80). The Actions tab has the latest run. The program is on devnet only once a run finishes green.

The browser demo starts with one command, from the repository root:

```bash
npm run stage
```

`scripts/stage.sh` builds the program when `target/deploy/slb_bond.so` is missing, starts a fresh `solana-test-validator` on port 8899 with the program at its declared id, starts the page on `http://127.0.0.1:5173`, and opens it. Ctrl-C stops both. The chain is empty on every run. After a redemption, 새 채권으로 다시 시작 on the page issues the next bond on the same validator, so the met path and the miss path can be shown one after the other. `npm run stage -- --build` rebuilds first, and `--no-open` leaves the browser alone. It stops with a message when either port is already in use. Logs are in `target/stage-logs/`.

With a real Solana Private Channels gateway instead of the in-memory stub (Docker must be running):

```bash
npm run stage:spc
```

It runs the same steps and, between the validator and the page, `npm run spc -- up`: the Private Channels v1.0.0 gateway, its two nodes, two Postgres, and the auth service, on `127.0.0.1:38899`, with a fresh operator token in `target/spc-local/operator.token`. The first run pulls about 1 GB. **채널에서 불러오기** on the page then needs that token in the token box; the script prints the command that copies it. Ctrl-C stops the validator and the page and leaves the channel stack running. `npm run spc -- down` stops it and deletes its volumes and secrets.

To start the page by hand instead: the frontend dev server is Vite. In `frontend/`:

```bash
npm ci
npm run dev
```

That serves `http://127.0.0.1:5173`. Demo script: [docs/DEMO.md](docs/DEMO.md).
