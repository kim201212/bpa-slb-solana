> **Archived / historical.** This is the build plan for 1–15 December 2026. The milestone calendar, the day-by-day order, and the two-period demo script describe that plan. The program now has a 20-quarter schedule and an on-chain audit. For the behavior that ships, read [ARCHITECTURE.md](ARCHITECTURE.md), [DEMO.md](DEMO.md), and [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md). A map of the docs is in [INDEX.md](INDEX.md).

# BPA bunkering SLB — development plan

Busan Blockchain Hackathon 2026, Track 01 Busan RWA. DSRV.

A tokenized sustainability-linked bond on Solana. The issuer is **Busan Port Authority (부산항만공사, BPA)**. The KPI is the non-clean-fuel share of Busan port bunkering supply, in percent. Lower is better. An external verifier signs the attained share. After the report deadline, anyone may crank the period. If the signed share is above the bond's own target, or if no on-time report exists, the Token-2022 interest rate steps from 500 bp to 525 bp and stays there.

Decided 4 Dec 2026. This label pass does not change the program or the IDL. Environment variables are unchanged. `attained <= target` stays. The screen labels the same scaled integers as `%`. `vessel_imo` and the capacity fields keep their names. The verifier CLI already accepts `busan-port-bunkering-supply/v1` and `--clean-fuels`. See [Field mapping](#field-mapping-frozen-names).

This document is the schedule, the scope line, and the risk list. Account layouts, PDA seeds, and the verified Solana constraints live in [ARCHITECTURE.md](ARCHITECTURE.md). GitHub issue text lives in [ISSUES.md](ISSUES.md).

Checked against Solana and Token-2022 sources on 30 Nov 2026. The three verification answers are summarized under [Verified constraints](#verified-constraints) and written out in the architecture doc.

## Goal

Show, on a local validator, a KYC-gated Token-2022 bond whose coupon rate changes because a program checked an external-verifier signature and a deadline. The number on the screen moves from **500 bp to 525 bp** when the KPI is missed or unreported, and stays **500 bp** when the on-time share is at or under the target.

The demo is a hackathon prototype. It is an illustration of the operational gap (manual KPI checks, manual coupon fixes, manual disclosure). It is an issuance only in the story told to the judges.

## User story

Four seats, one bond. The issuer is BPA.

1. **Investor.** A KYC'd wallet holds bond units. New token accounts start frozen, so an unknown wallet cannot receive the bond. The wallet's displayed coupon follows the mint's interest rate.
2. **BPA admin.** Busan Port Authority allowlists wallets, mints units, registers the external verifier, and opens the next period. **Succession is a multisig** in the pitch: that admin is BPA's designated signers acting together. The program stores `original_admin` (the bond PDA seed, never changed) and `current_admin`. `propose_admin` / `accept_admin` move `current_admin` (#140). There is still no multisig account.
3. **External verifier.** A demo ed25519 key signs the attained non-clean-fuel share, the rating, and a salted commitment to the off-chain file. The raw file never lands on-chain. The key is not a BPA key.
4. **Anyone, including a regulator.** After the deadline they crank the period. Since #128 a bond can name an auditor and a resolver, and the demo bond does: the period that tests the KPI then closes only once the auditor's verdict on the report is on chain. They can recompute the commitment from the disclosed file and salt, and they can read the verifier registry, the report, and the crank outcome.

The coupon step is 25 bp. An on-time share at or under the target leaves **500 bp**. A share above the target, or a missing on-time report, moves the coupon to **525 bp** and leaves it there.

## Decisions

These are in force. Strategy items (a)–(d) are closed, and (a) is confirmed.

| Topic | Decision |
| --- | --- |
| KPI | Non-clean-fuel share of Busan port bunkering supply, in percent. Lower is better. The program compares signed `attained` with the period's `target`. Met means `attained <= target`. The target is one integer per period, scaled by 10^6. The screen labels `5_000_000` as **5.000%**. How BPA picked the target stays off-chain. The program does not read a direction flag and does not read IMO reduction factors. Demo targets are illustrative. Decided 4 Dec 2026. |
| Why a custom target | The ceiling is BPA's bond-specific share, not a regulatory CII line. The offline CII calculator can still print a MEPC reference. That printout is not this bond's target. |
| KPI scope | Port-level. The figure is tonnes of non-clean fuel over all tonnes bunkered at Busan. It counts supply, not ships, and it has no per-ship, destination, or route split. The pitch says "non-clean-fuel share of Busan port bunkering supply, lower is better", not "clean-fuel share of ships departing Busan". Narrowing to Arctic departures is a roadmap item. Recorded 7 Dec 2026 (#110). |
| Use of proceeds | Pitch framing, not program behavior. Proceeds go first to the low- and zero-carbon fuel supply infrastructure at Busan New Port (부산신항 친환경 복합에너지 터미널): proceeds → infrastructure → lower non-clean share. This is an intended allocation with disclosure, because an SLB is a general-purpose instrument; the coupon depends on the KPI only. The program takes no payment for the units. Recorded 7 Dec 2026 (#110). The coupon and principal payments added in #118 run from the issuer to the investor and do not change this. |
| Arctic route | The link is indirect: the bond pays for clean-fuel supply at the port the route's ships leave from, and steps the coupon when the port's mix does not move. It does not fund sailings or measure a route's emissions. The program and the supply file name no route. Recorded 7 Dec 2026 (#110). |
| LNG | Whether LNG counts as clean was decided 2026-12-04 (#86): LNG is excluded from the default `clean_fuels` set: ammonia, biofuel, hydrogen, methanol. When a `busan-port-bunkering-supply/v1` file omits `clean_fuels`, that default applies. The share formula does not special-case LNG. |
| Period | Production shape is a calendar year, with the verified report due 30 Jun of Y+1. `period_start`, `period_end`, and `report_deadline` are arguments. The demo bond now carries a schedule (`set_schedule`): 20 quarterly periods, with the KPI tested once, in period 11 (quarter 12, the end of year three). `npm run demo` gives that one period a live window, by default 2.5 minutes with a deadline one minute after period end, and opens the other 19 with a window that is already over. |
| Cure | Crank is allowed only once `clock > report_deadline`. The crank reads the on-time report only. On a bond with an audit policy (#128) it also needs the auditor's verdict on that report: a match lets the figure decide, a mismatch that is upheld or left unruled is a miss, and a report nobody audits in the audit window is a miss. A miss or a missing on-time report steps 500 → 525 and the higher rate stays for later periods. The period that missed still pays its own coupon at 500, and the step is paid from the next period's coupon. A later Met leaves the rate at 525. A second miss leaves it at 525. A report submitted after the deadline is stored and leaves the rate and the crank outcome alone. Before the deadline, a newer report from the same verifier replaces that verifier's stored on-time report. A different registered key cannot overwrite it. |
| Subject | One numeric supply-series ID in `vessel_imo` (demo `1234567`). Capacity fields stay; the share does not divide by deadweight. See [Field mapping](#field-mapping-frozen-names). The bulk-carrier file remains a calculator golden test. It is not the demo KPI. |
| Authorities | The bond PDA is the mint authority, the freeze authority, and the interest-rate authority. One seed array. |
| Privacy for the MVP | Salted SHA-256 commitment on-chain. Confidential Balances and Groth16 are follow-on work, on a different mint. |
| Cluster for the demo | Local validator. Devnet is a rehearsal extra if the hall network cooperates. The live proof is the local run, because that is where a fresh clock and a reset are available. The manual workflow is in [DEPLOY_DEVNET.md](DEPLOY_DEVNET.md). It first ran on 2026-12-04, and the first three runs failed at the Deploy step (#80). The Actions tab has the latest run. The program is on devnet only once a run finishes green. |

Illustrative demo target. The same scaled integers as before, labeled as percent, so the met path stays 500 bp and the miss path stays 525 bp:

- Target: **5.000%** (`target_scaled = 5_000_000`).
- Met: **3.114%** (`attained_scaled = 3_114_000`). Coupon stays **500 bp**.
- Miss: **6.228%** (`attained_scaled = 6_228_000`). Coupon steps to **525 bp**.

`fixtures/bunkering/share-met.json` and `share-miss.json` are `busan-port-bunkering-supply/v1` example data. With the default `clean_fuels` stated, `verifier sign` writes `3114000` and `6228000`. `npm run demo` submits `fixtures/bunkering/share-miss-period-11.json` (the same miss with `period_index` 11) on that path and does not pass `--clean-fuels`. It sends `fixtures/bunkering/share-met.json` to period 0 only to show the program refuse it. Voyage files with no `schema` key still go through `compute_cii`, which yields the same attained scaled `3114000` (shown as 3.114%, coupon stays 500 bp) and `6228000` (shown as 6.228%, coupon steps to 525 bp). Those voyage files stay in the verifier tests. Separately, `fixtures/bunkering/busan-supply.example.json` signs `95000000` (95%) under the default. Those are different numbers. The CII calculator's regulatory reference line stays in the architecture doc and is not the bond target.

## Field mapping (frozen names)

| Frozen field | Demo value | Story meaning |
| --- | --- | --- |
| `vessel_imo` | `1234567` | Numeric supply-series ID. The account field, the signed message at offset 40, and the voyage key `imo` all carry this number. It is not a ship IMO in this story. |
| `capacity_dwt` | `100000` | Kept on the DCS voyage JSON. A `busan-port-bunkering-supply/v1` file cannot carry it. The share does not divide by deadweight. |
| `capacity_unit` | `0` (DWT) | Kept on the bond. Init still rejects any other unit. |

## MVP, fakes, and roadmap

### In the MVP (real on-chain behavior)

- Token-2022 mint. `DefaultAccountState = Frozen`. `InterestBearingConfig` with the bond PDA as rate authority. The program thaws only wallets that have an allowlist account. Transfer hooks stay out.
- Accounts: `Bond`, `Period`, `KpiReport`, `VerifierRecord`, `KycRecord`. Added later: `Settlement` and `CouponPayment` for the cash leg (#118, #120), and `Audit` for the on-chain audit verdict (#128).
- `submit_kpi_report` checks an ed25519 precompile instruction in the same transaction and stores the commitment.
- The program computes met/missed from `attained <= target`. The rating is stored and is disclosure, and the comparison ignores it.
- `crank_period` is permissionless, runs only after the deadline, and is the only instruction that changes the interest rate.
- One step, 500 → 525, then the rate stays.
- Added in #128: an audit policy (`set_audit_policy`, `submit_audit`, `resolve_audit`). Before it, the period closed on the verifier's signed figure alone, and the off-chain hash check changed nothing on chain. The program still cannot see the document. It trusts the auditor's and the resolver's signatures.
- Added after the cash leg: a coupon schedule (`set_schedule`). The demo bond pays 20 quarterly coupons at a quarter of the annual rate and tests the KPI in one of them. A bond with no schedule tests every period, as the build of 1–4 Dec did.
- A small web UI that polls the rate and shows 500 or 525. The same page has a read-only bond timeline and an off-chain auditor hash check (`auditCommitment`).
- Verifier CLI and a one-shot keeper.
- Offline CII calculator and a cached THETIS-MRV snapshot, as cross-checks. Voyage files with no `schema` key still go through `compute_cii`. They are public data tools. They are not the bunkering-share KPI.

### Fakes, labeled as fakes in the UI and the README

- The external verifier is a demo keypair in `fixtures/keys/`. It is not a BPA key and not a class-society API.
- `fixtures/bunkering/busan-supply.example.json` is example data and not a BPA statistic. `share-met.json`, `share-miss.json`, `share-miss-period-1.json`, and `share-miss-period-11.json` are the same schema and are also example data. `npm run demo` submits `share-miss-period-11.json`, not the synthetic DCS voyage JSON. Ship-level IMO DCS is not public (anonymized publication is scheduled after 2027-09-01).
- KYC is the admin writing an allowlist account. There is no identity provider. Admin succession in the pitch is a multisig. The program has `propose_admin` / `accept_admin` for a single successor key, and no multisig account.
- Proceeds are a story. No instruction takes a payment for the bond units, and nothing on chain records an allocation to the fuel-supply terminal.
- Coupon and principal are paid in a token the demo mints for itself (#118), a stand-in for a KRW stablecoin and not money. `InterestBearingConfig` is separate: it changes the Token-2022 UI amount over time, mints nothing, and pays nothing. The headline number is the basis-point field.
- THETIS-MRV is a committed extract of the public annual workbook, used to show fuel, CO2, time at sea, CO2 per distance, and the recognized verifier. That workbook has no CII column.
- MarinaNet is a committed mock. AIS is a deferred tool name.
- The auditor check recomputes the hash of a disclosed file. The demo files are `fixtures/auditor/matching.json` and `fixtures/auditor/tampered.json`. The matching file is the `busan-port-bunkering-supply/v1` example in `fixtures/bunkering/share-met.json`. The tampered file changes VLSFO tonnes to `2001`. The page calls the screen a local demonstration.

### Roadmap (not in the 12.1–12.15 build)

None of the following is implemented. The 5 Dec freeze was on new accounts and instructions. The cash leg (#118, #120), the coupon schedule (`set_schedule`), and the on-chain audit (#128) were added after it.

- **KPI direction flag.** Today met is `attained <= target`, which is the right test for a lower-is-better share. A flag would let a later KPI be higher-is-better. Not built.
- **Multiple KPIs.** Today one attained integer per period steps the coupon. A later bond could carry more than one signed figure. Not built.
- **Arctic-departure sub-KPI.** Today the supply document is port-wide and the v1 schema has no per-ship or route field on a supply line and rejects unknown keys. A v2 document would tag each supply line with the receiving ship's declared next route, so the verifier could sign a second figure: the non-clean share of fuel bunkered by ships departing on the Arctic route. It needs a data source for the declaration (the pitch points at BPA's port systems) and the Multiple KPIs item above. Until then the port-wide share is the only test. Not built.
- **Allocation disclosure.** Today nothing records where proceeds go. A later version would have the issuer publish a periodic allocation report for the fuel-supply terminal and commit its hash beside the KPI report, with the same salted-commitment check. Not built.
- **Absolute-emissions disclosure.** The coupon test is the non-clean share (%). A later disclosure would publish absolute tonnes beside the share. The share stays the step-up test until that exists. Not built.
- **Follow-on: Confidential Balances** on a second mint, on devnet. Verdict and the mint-creation constraint are in the architecture doc. Short version: the feature is live again on Solana clusters, and it stays out of this hackathon build.
- **Later: Groth16 over the committed share** verified with `sol_alt_bn128_group_op`. A circuit, a trusted setup, and a compute budget. Research, after the hackathon.
- Rejected for this design: Arcium C-SPL (too early) and Elusiv (shut down).

## Milestone calendar

Dev days are 1–4 Dec 2026. Online prelim is 9 Dec. Demo day is 15 Dec.

| When | What has to be true |
| --- | --- |
| Mon 1 Dec (day 1) | Issues 1, 2.1, 2.2. Workspace builds, CI is green, one localnet test inits a frozen interest-bearing mint, registers a verifier, allowlists a wallet, and mints units. |
| Tue 2 Dec (day 2) | Issues 3 and 7. A test submits a signed report. Wrong signer, wrong message, and a tampered commitment fail. The CLI can sign and submit the met fixture. |
| Wed 3 Dec (day 3) | Issues 4 and 5. Crank keeps 500 on the met fixture and moves 500 → 525 on the miss fixture and on a missing report. A later period does not move 525. Calculator golden tests pass, including the bulk fixture. |
| Thu 4 Dec (day 4) | Issue 8, then issue 6. The UI shows the rate change live for both paths. THETIS lookup works from the cache. If the UI is still open at the end of the day, THETIS moves to 5–8 Dec and the UI stays on day 4. |
| Fri 5 – Tue 8 Dec | Fix, rehearse the timed script, write the two-minute judge narration. The `deploy-devnet` workflow is already in the repo. It first ran on 2026-12-04, and the first three runs failed at the Deploy step (#80). The Actions tab has the latest run. The program is on devnet only once a run finishes green. No new account or instruction. |
| Wed 9 Dec | Prelims. Submit the repo, the local demo script, and a short recording if the form allows. |
| Thu 10 – Mon 14 Dec | Rehearse on a clean validator. Freeze the fixture files. Prepare a fallback: a second machine with the validator already running and the met report already submitted, so a bad network minute does not eat the deadline. |
| Tue 15 Dec | Demo day. |

### Demo script (same code, both outcomes)

Times are the demo arguments, not constants in the program.

This list is the two-period script the build was planned around, and it still describes a bond with no schedule. The demo bond now has a 20-quarter schedule, so the runner and the page no longer follow it: no report is accepted in period 0, the KPI is tested once in period 11, and `npm run demo` runs the miss path only. The current runner is in [DEMO.md](DEMO.md) and the current stage script is in [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md).

1. Start a clean local validator and run init. Period length **150 seconds**. Report window **60 seconds**. Deadline = period end + 60 seconds. Target scaled `5_000_000`. Rate **500**.
2. Allowlist the investor wallet, mint units, show the frozen-by-default behavior with a second wallet that was never allowlisted.
3. **Met path.** The external verifier submits the on-time report. The UI shows attained **3.114%** and still shows 500, because the rate moves at crank time. The runner submits `fixtures/bunkering/share-met.json`. The file states the default `clean_fuels`, which yields attained scaled `3_114_000`.
4. Wait until the UI, which reads the Clock sysvar, says the deadline has passed. Crank. UI stays **500**. Outcome on the period account is Met.
5. Admin opens the next period with the same short durations.
6. **Miss path.** Either submit the miss report, or submit nothing. After the deadline, crank. UI moves to **525** and the mint's `current_rate` is 525. The runner's miss file is `fixtures/bunkering/share-miss-period-1.json` (attained scaled `6_228_000`, shown as **6.228%**).
7. Optional beat: submit a late report and crank again. The late report is visible. The rate stays 525. The second crank fails as already closed.

Wall clock for both paths of that script was about eight minutes plus clicks. The 20-quarter runner waits for one window. The page hardcodes the observation quarter's deadline at 20 seconds (`DEMO_WINDOW_SECONDS` inside `windowFrom` in `frontend/src/chain.ts`). There is no field that sets a different window. `npm run demo` defaults to a 150-second period and a 60-second report window, for the observation quarter only.

## Day-by-day build order

The issue ids match [ISSUES.md](ISSUES.md).

### Day 1 — scaffold, mint, bond

Issue 1, then 2.1, then 2.2.

Pin the toolchain first (see below) and get `anchor test` green on an empty program before writing mint logic. The mint account has to be created with every extension in one transaction, before `InitializeMint`, and its length has to be exactly `ExtensionType::try_calculate_account_len::<PodMint>` for those two extensions. With a non-empty extension list that helper returns `adjust_len_for_multisig(tlv_len + Account::LEN + 1)` (`Account::LEN` is 165) and adds 2 only when that sum equals 355. It does not add the 82-byte `PodMint` as a separate term, and the value matches `try_calculate_account_len::<Mint>`, which is what `InitializeMint` compares. A hand-added size fails `InitializeMint` with `InvalidAccountData`.

End of day: a localnet test mints to an allowlisted wallet and refuses a wallet that has no `KycRecord`.

### Day 2 — signature and the CLI

Issue 3 first, issue 7 against that instruction.

The CLI accepts an explicit attained scaled integer so this day does not wait for the calculator. The canonical 97-byte message and the commitment rule are specified in the architecture doc; the CLI and the program both follow that section, via one TypeScript encoder at `services/verifier/src/message.ts`.

End of day: the met fixture can be committed, signed, and submitted. A flipped bit in the message fails the transaction.

### Day 3 — crank, then the calculator

Issue 4 is the demo. Finish it before issue 5.

The crank tests set deadlines in the past and in the future when they initialize the period. They sleep for nothing and they warp nothing. A past deadline proves the miss and the absent paths. A future deadline proves crank-too-early. The short 150-second periods are for the live UI, and the tests cover the same branches with timestamps relative to `Clock`. `tests/missed_late_edge.ts` is the later suite that does wait: its cure case sets the deadline 20 seconds ahead and polls the Clock sysvar. A late met report leaves that crank at `MissedAboveTarget` and 525 bp.

Issue 5 locks the golden CII vectors, including bulk. After that, the CLI's attained argument for the two demo fixtures must match `compute_cii` on those files.

### Day 4 — UI, then THETIS

Issue 8 polls `Bond.current_rate_bps` and the mint extension's `current_rate`, and they have to agree. The big type on the page is the basis-point rate.

Issue 6 reads `fixtures/thetis/snapshot.json`. It does not download from EMSA during the demo. The page can show a "public cross-check, no CII in this source" line if the UI is already done.

## Toolchain to pin

Pin these on day 1. Record them in `Anchor.toml` / the CI workflow / a short `docs` snippet only as the versions the lockfile resolved. Do not chase newer releases during the week.

| Piece | Pin | Why |
| --- | --- | --- |
| Anchor CLI and crates | **1.2.2** (28 Oct 2026) | Current stable. Install with `avm install 1.2.2 && avm use 1.2.2`. |
| Solana CLI / Agave | **4.1.2**, platform-tools **v1.57**, SBPF **v3** | The version Anchor 1.2.2 names. AVM resolves it. |
| `anchor-spl` interest helper | the 1.2.2 sources | `interest_bearing_mint_update_rate` + `InterestBearingMintUpdateRate`. |
| `solana-instructions-sysvar` | **3.0.0**, direct dependency of `programs/slb_bond` | Anchor 1.2.2's default `solana-v3` cohort. Crate 4.0.0 is the `solana-v4` cohort. The instructions sysvar is an `UncheckedAccount` with a `/// CHECK:` doc comment, read with `get_instruction_relative`, not `Sysvar<'info, Instructions>` and not `AccountInfo` (deprecated; clippy denies warnings). |
| Token-2022 interface crate | whatever `anchor-spl` 1.2.2 resolves, committed in `Cargo.lock` | The on-chain program under test locally is the validator's bundled Token-2022, which supports interest-bearing and default account state. |
| Anchor 2.0.0-rc and Agave 4.4 / 5.0-alpha | leave them | 2.0 is a pre-release (Kit client migration). Agave 4.4.1 is the crates.io stable as of 5 Nov 2026 and is ahead of Anchor's recommendation. |

CI sets `NO_DNA=1` so Anchor does not wait on a prompt.

## Repo layout

```
programs/slb_bond/          Anchor program
services/verifier/          attestor CLI, the message encoder, auditCommitment
services/keeper/            one-shot crank
frontend/                   Vite + React demo, bond timeline, auditor check
plugin/                     zero-dependency stdio MCP server and skills
fixtures/                   synthetic DCS, bunkering examples, auditor pair, THETIS cache, CII params, demo key
tests/                      Anchor tests, plugin unit tests, devnet rent checks
scripts/                    demo runner and the devnet rent helper
docs/                       PLAN, ARCHITECTURE, ISSUES, DEMO, DEPLOY_DEVNET, TOOLCHAIN
.github/workflows/ci.yml                 push and pull request
.github/workflows/deploy-devnet.yml      manual only; see the Actions tab for the latest run
```

## CI

`.github/workflows/ci.yml` runs on push and pull request. `.github/workflows/deploy-devnet.yml` is a second workflow, `workflow_dispatch` only. It first ran on 2026-12-04, and the first three runs failed at the Deploy step (#80). The Actions tab has the latest run. The program is on devnet only once a run finishes green.

The `anchor` job, in order:

1. `anchor build --ignore-keys`
2. `python3 -m unittest discover -s tests/devnet -v` (rent figure against the `.so` just built; no devnet RPC)
3. `cargo fmt --all -- --check` and `cargo clippy --all-targets -- -D warnings`
4. `NO_DNA=1 anchor test --validator legacy` against the stock `solana-test-validator`
5. `npm run demo -- --period-secs 10 --report-window-secs 5 --rpc-port 18999`
6. `cargo audit`, failing the job on a direct-dependency advisory. A transitive advisory that cannot be bumped during the week is recorded in the workflow with a one-line reason.

The `frontend` job runs `npm ci`, `npm run lint`, and `npm run build` in `frontend/`. The `plugin` job runs `python3 -m unittest discover -s tests/plugin`.

Issue 1 adds a minimal `frontend/package.json` so the frontend job is green before the UI exists.

## Risks and mitigations

| Risk | What we do |
| --- | --- |
| The mint is initialized with the wrong extensions or the wrong length. Extensions cannot be added afterwards, and `InitializeMint` rejects any length other than `try_calculate_account_len`. | Day-1 test asserts the two extensions, asserts the confidential-transfer extension is absent, and asserts `mint.data_len()` equals the helper. A one-byte-short and a one-byte-long account fail init. Reset is a new validator. |
| A permissionless crank is pointed at an empty account that is not the kpi PDA, or at a mint the attacker created with the bond PDA as rate authority. A miss is final, so either substitution sticks. | The kpi account must be the canonical PDA even when its data is empty. `mint.key()` must equal `bond.mint`. The token program must be Token-2022. Both negative cases are tests in issue 4, and they leave `outcome` Open and the bond mint at 500. |
| Rate authority is permanent in Token-2022 v12 (initialize and update-rate only). | Pass the bond PDA at initialize. The day-1 test reads the extension and compares pubkeys. |
| Judges expect the token balance to jump by 0.25% when the rate steps. Interest-bearing compounds continuously and mints nothing. A few minutes at 525 bp is invisible on the balance. | The UI's primary number is the bp rate from the bond account and from the mint extension. A side panel shows the UI-amount formula and says cash settlement is off-chain. |
| Local validator clock and the laptop clock diverge, so a button enables too early. | The UI and the program both read the Clock sysvar. The keeper passes the deadline stored on the period. |
| The timed demo overruns and the deadline expires mid-sentence. | Init takes the deadlines as "now + N" at the moment the command runs. The fallback machine has a validator already up. Reset is a clean validator, scripted, about five minutes. |
| ed25519 instruction is present but signs someone else's message. | The program parses offsets, requires every data index to be `u16::MAX`, and compares pubkey and message bytes to the registry and the instruction arguments. |
| Admin removes the verifier after a good report to force a step-up. | Crank trusts the on-time report that was checked at submit time. Removal blocks later signatures only. |
| A late report overwrites the on-time evidence. | Two slots on `KpiReport`: `on_time_*` and `late_*`. The late path never writes the on-time slot. |
| Confidential transfers get pulled into day 1 "so the mint is ready". The stock `solana-test-validator` binary rejects confidential balance movement. | Demo mint omits the extension. Follow-on is a new mint on devnet. |
| CII floats make golden tests flake. | Fuel tonnes and emission factors are decimal strings. The two demo attained values are exact at scale 10^6. The reference-line power function is checked with a relative tolerance of 10^-9. |
| THETIS is treated as the KPI. | Tool responses include `legal_kpi_source: false` and omit any CII field. |
| Demo keypair gets funded on a public cluster and is already in git. | The fixture README forbids funding it. Devnet rehearsal uses a new key that is gitignored. |
| Scope past the crank. | Days 5–8 Dec take bugfixes and rehearsal. New accounts and new instructions stop on 3 Dec. |

## Verified constraints

Details, quotes, and links are in [ARCHITECTURE.md](ARCHITECTURE.md#verified-solana-constraints).

1. **Rate authority can be a PDA, and an Anchor program can update the rate by CPI.** Token-2022 `InterestBearingMintInstruction::UpdateRate` requires the stored rate authority to sign. Anchor 1.2.2's `interest_bearing_mint_update_rate` sends that CPI with `invoke_signed`, so the bond PDA signs with its seeds. The rate is an `i16` in basis points; 500 and 525 fit. v12 has no instruction that rotates the rate authority, so the PDA is set at mint initialization.
2. **Confidential transfer, interest-bearing, and default-frozen may share a mint. The stretch is a no-go for this hackathon.** `check_for_invalid_mint_extension_combinations` in Token-2022 `program@v12.0.0` allows the three together. The [project status page](https://www.solana-program.com/docs/token-2022/status) says all clusters currently have confidential transfers deployed. They were disabled after the June 2025 ZK ElGamal vulnerability and were back by late June 2026 (tracking issue and the Solana docs commit; the status page itself has no date). Client proofs need `@solana/zk-sdk` (equality, ciphertext validity, range). The local validator binary does not run those transfers. Interest UI math uses the public token amount. **Hackathon verdict: no-go.** Follow-on, second mint, devnet, after demo day.
3. **ed25519 is a top-level precompile plus an Instructions-sysvar check.** Programs cannot CPI the precompile. The transaction is `[ed25519 verify, slb_bond::submit_kpi_report]`. The program loads the previous instruction, checks the program id `Ed25519SigVerify111111111111111111111111111`, binds the pubkey to the verifier registry, and binds the message bytes to the report arguments.

## Open questions

The KPI, the deadline, and the cure window are decided. The 4 Dec story pivot sets the issuer to BPA and the KPI to the bunkering non-clean share. The screen title is `BPA 북극항로 연계 지속가능연계채권`. The measured KPI stays the bunkering non-clean share.

The stage script is [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md). It uses the same issuer, external verifier, and percent labels as the page.

Everything else needed to start on 1 Dec is decided in the table above.
