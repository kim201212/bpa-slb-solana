# BPA bunkering SLB (demo)

Busan Blockchain Hackathon 2026, Track 01 Busan RWA.

A tokenized sustainability-linked bond issued by **Busan Port Authority (부산항만공사, BPA)**. The KPI is the non-clean-fuel share of Busan port bunkering supply, in **%**. Lower is better. An external verifier signs the attained share. After the report deadline, anyone can crank the period: if the signed figure is above that period's target, or if no on-time report arrived, the Token-2022 coupon rate steps from **500 bp to 525 bp** and stays there.

The pitch sets this bond next to Busan's Arctic-route plans: Busan port is a candidate hub for the route, and the route's fuel rules are weaker than its traffic growth. The bond does not label the route green. It puts a fuel target on the port the ships leave from, and the issuer pays a higher coupon when the target is missed. What the money is for, how the bond relates to the route, and what the KPI covers are under [Proceeds, the Arctic route, and the KPI scope](#proceeds-the-arctic-route-and-the-kpi-scope). The screen title is `BPA 북극항로 연계 지속가능연계채권`.

The screen shows the demo integers as percent: target **5.000%**, met **3.114%** (coupon stays 500 bp), miss **6.228%** (coupon steps to 525 bp). The program still compares `attained <= target` on a scaled integer. Field names are unchanged. `vessel_imo` holds a numeric supply-series ID (`1234567` in the demo). `capacity_dwt` stays `100000` and is not the share's denominator. The mapping is in [fixtures/bunkering/README.md](fixtures/bunkering/README.md).

`KpiReport` stores the 64-byte ed25519 signature, the attained figure, a salted SHA-256 commitment, and the signature of a [Solana Private Channels](https://github.com/solana-foundation/solana-private-channels) transaction. The supply rows and the salt are in that channel transaction's memo, so an auditor with channel read access fetches them and checks them against the chain. They stay off the public chain. In this repo the channel gateway is an in-memory stub; a real one has not been run here (#108). KYC is an admin allowlist: new token accounts start frozen, and the program thaws only listed wallets. The pitch presents admin succession as a BPA multisig. The frozen program stores one admin pubkey.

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
- [Devnet deploy](docs/DEPLOY_DEVNET.md) — the manual `deploy-devnet` workflow (`workflow_dispatch` only), the SOL figure, and the keypair steps. The program id is `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`. The upgrade authority is `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6`. The workflow first ran on 2026-12-04, and the first three runs failed at the Deploy step (#80). The Actions tab has the latest run. The program is on devnet only once a run finishes green.

## Layout

| Path | What it does |
| --- | --- |
| `programs/slb_bond` | Anchor program. Instructions: `initialize_bond`, `add_verifier`, `deactivate_verifier`, `add_kyc`, `deactivate_kyc`, `mint_to_investor`, `submit_kpi_report`, `crank_period`, `open_next_period`. |
| `services/verifier` | Attestor CLI: `commit`, `sign`, `submit`, `audit`, and `verify-local`. `submit` writes the document and salt into the private channel as a memo, then sends the L1 report that names that channel transaction. `audit` reads a `KpiReport` slot, fetches the memo from the channel, and checks the signer, the bond and period, the commitment, and the attained integer. The gateway is `--channel-url` or `SLB_CHANNEL_URL`, and its token is read from `SLB_CHANNEL_TOKEN`. Voyage files still go through `compute_cii`. A `busan-port-bunkering-supply/v1` file reports the non-clean-fuel share instead. The auditor hash check calls `auditCommitment` in `services/verifier/src/commitment.ts`, which runs `commitDocument` (SHA-256 of the canonical JSON bytes concatenated with the raw salt) and compares that digest to one `KpiReport` slot. |
| `services/channel-stub` | In-memory fake of a Solana Private Channels gateway (`npm run channel-stub`). It answers `getLatestBlockhash`, `sendTransaction` (Memo only), `getSignatureStatuses`, and `getTransaction`, which needs an operator token when `CHANNEL_STUB_OPERATOR_TOKEN` is set. Tests, `npm run demo`, and the Vite dev server (at `/channel`) use it. |
| `services/keeper` | One-shot crank. The only command is `crank`. |
| `frontend` | Vite + React demo. A process line shows the six steps of a period, and the sentence above the buttons names the next click. **이자 · 원금** shows the coupon paid for each cranked period and the principal at maturity; **이자 지급** and **만기 상환** send those payments. **공급량** shows the supply document as rows, the share that comes out, and what goes on chain. The page text is Korean. It initializes a bond on the local validator, submits a met or miss report, cranks after the Clock sysvar passes the deadline, and shows the coupon in basis points. **해시 대조** (the auditor check) pastes KPI JSON and a salt, calls `auditReport`, and shows `일치`, `불일치`, or `수치 불일치` (the hash matches and the document's share is not the signed number). **잘못된 보고 제출** sends that third case on purpose. With no `KpiReport` commitment on the period it shows the recomputed digest and the sentence `이 기간에는 비교할 KpiReport commitment가 없습니다.` It reads the on-time commitment when that slot is filled, and the late commitment otherwise. The buttons are `일치 문서`, `변조 문서`, and `해시 확인`. **채권 타임라인** is read-only. It lists every bond on the validator. Each period row shows the target against the attained non-clean-fuel share (%), the outcome (`진행`, `달성`, `미제출`, `미달` for `Open`, `Met`, `MissedAbsent`, `MissedAboveTarget`), the coupon carried in, the coupon written at crank, and the coupon record. The panel says the screen is not a legal verification. CI runs `lint` and `build`. |
| `plugin` | Stdlib stdio MCP server (`python3 plugin/server.py`). Implemented tools: `compute_cii`, `get_cii_params`, `thetis_lookup`, `thetis_search`. `make_commitment` is not implemented. `ais_distance` is deferred. Skill notes are in `plugin/skills`. |
| `fixtures` | Synthetic DCS voyages, CII parameters (`fixtures/cii/params.json`), example Busan bunkering supply (`fixtures/bunkering/busan-supply.example.json`), v1 supply files `npm run demo` submits (`fixtures/bunkering/share-met.json` signs `3114000`, `fixtures/bunkering/share-miss-period-1.json` signs `6228000`; `share-miss.json` is the same miss at period 0), a cached THETIS-MRV extract, the external-verifier demo key, a MarinaNet mock, a KPI message vector, a documentation-only annual window (`fixtures/profiles/annual.json`, not sent by the demo), and the auditor pair `fixtures/auditor/matching.json` (the disclosed met document, same bytes as `fixtures/bunkering/share-met.json`) and `fixtures/auditor/tampered.json` (that document with VLSFO tonnes `2001`). |
| `tests` | Anchor localnet tests, including `tests/auditor_verify.ts`, `tests/missed_late_edge.ts`, `tests/bond_timeline_view.ts`, and `tests/bunkering_supply_chain.ts`. Share parsing tests are `tests/bunkering_share.ts`. Plugin unit tests: `python3 -m unittest discover -s tests/plugin`. Devnet rent checks, no RPC: `python3 -m unittest discover -s tests/devnet -v`. |
| `scripts` | `npm run stage` runs `scripts/stage.sh`: validator, page, and browser for the on-screen demo. `npm run stage:spc` is the same with a real Private Channels gateway, which `npm run spc -- up|status|down` (`scripts/spc-local.ts`) starts in Docker. `npm run demo` runs `scripts/demo.ts`. `scripts/devnet_rent.py` is the rent figure the deploy workflow checks. `scripts/patch_devnet_program_id.py` rewrites only the `[programs.devnet]` address. The committed address is already the devnet id, so the workflow does not run it. |
| `docs` | Plan, architecture, issue breakdown, toolchain pins, the demo runner (`docs/DEMO.md`), and the manual devnet workflow (`docs/DEPLOY_DEVNET.md`). |
| `.github/workflows` | `ci.yml` runs on push and pull request. `deploy-devnet.yml` is the `deploy-devnet` workflow and runs only from `workflow_dispatch`. It first ran on 2026-12-04, and the first three runs failed at the Deploy step (#80). The Actions tab has the latest run. The program is on devnet only once a run finishes green. |

## Fakes

Labeled as fakes.

- By default the private channel is `services/channel-stub`, an in-memory stand-in for the gateway. It has no sequencer, no Postgres, and no escrow, and it forgets everything when it stops. `npm test`, CI, `npm run demo`, and `npm run stage` use it.
- `npm run stage:spc` and `npm run spc -- up` use a real Solana Private Channels v1.0.0 gateway in Docker on this machine, with auth on. The disclosure, the audit, `npm run demo -- --channel-url`, and the page were run against it on 7 Dec 2026 (see [Private channel disclosure](docs/ARCHITECTURE.md#private-channel-disclosure)). That stack is the channel alone: no L1 escrow, no deposits, no withdrawals. Nobody hosts a public gateway, so there is none on devnet for this project.
- The external verifier is a demo keypair in `fixtures/keys/`. It is a stand-in, not a BPA key and not a class-society API.
- Voyage data is synthetic DCS-shaped JSON and stays on the verifier test path. Ship-level IMO DCS is not public (anonymized publication is scheduled after 2027-09-01). `npm run demo` submits `fixtures/bunkering/share-met.json` and `fixtures/bunkering/share-miss-period-1.json` through `busan-port-bunkering-supply/v1`, with `clean_fuels` stated as the default set (ammonia, biofuel, hydrogen, methanol; LNG excluded).
- `fixtures/bunkering/busan-supply.example.json` is example data. It is not a Busan Port Authority bunkering statistic and not a legal KPI source.
- KYC is the admin writing an allowlist account. There is no identity provider. The pitch admin is a multisig; the program still has one admin pubkey.
- Proceeds are a story. No instruction takes a payment for the bond units, and nothing on chain records an allocation to the fuel-supply terminal.
- Coupon and principal are paid in a token the demo mints for itself, a stand-in for a KRW stablecoin. It is not a stablecoin and not money. One period pays one coupon at the full stated rate, with no day-count fraction, and the demo's maturity is seconds away. `InterestBearingConfig` is separate: it changes the Token-2022 UI amount over time, mints nothing, and pays nothing.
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

`scripts/stage.sh` builds the program when `target/deploy/slb_bond.so` is missing, starts a fresh `solana-test-validator` on port 8899 with the program at its declared id, starts the page on `http://127.0.0.1:5173`, and opens it. Ctrl-C stops both. The chain is empty on every run. `npm run stage -- --build` rebuilds first, and `--no-open` leaves the browser alone. It stops with a message when either port is already in use. Logs are in `target/stage-logs/`.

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
