> **Archived / historical.** These are the issue texts filed for the build. The checkboxes were not ticked when the issues merged. Issue 3 still describes a 97-byte `SLBKPI_1` message. The program checks a 161-byte `SLBKPI_2` message (`programs/slb_bond/src/message.rs`, `MESSAGE_LEN`). Current behavior is in [ARCHITECTURE.md](ARCHITECTURE.md). A map of the docs is in [INDEX.md](INDEX.md).

# Shipping SLB — issue breakdown

File these as GitHub issues. Numbers match the build list from the data/plugin pass. Days match [PLAN.md](PLAN.md). Field names, seeds, and the 97-byte message match [ARCHITECTURE.md](ARCHITECTURE.md). An issue is done when every acceptance box is checked by a command someone else can re-run.

The boxes below are the text that was filed. This file did not check them off when the issues merged. Issues 1 through 8 are merged. On 2026-12-03 the repo also gained the off-chain auditor hash check (#48), the missed and late report edge tests in `tests/missed_late_edge.ts` (#49), the read-only bond timeline (#51), and the manual `deploy-devnet` workflow (#52). It first ran on 2026-12-04, and the first three runs failed at the Deploy step (#80). The Actions tab has the latest run. The program is on devnet only once a run finishes green. The 4 Dec story pivot (issuer BPA, bunkering non-clean share in %, external verifier) is in [PLAN.md](PLAN.md) and on the demo screen. It does not rewrite these boxes, except the issue 8 acceptance line marked superseded by that pivot.

Parents, if you want epics:

| Epic | Children | Days |
| --- | --- | --- |
| On-chain bond | 1, 2.1, 2.2, 3, 4 | 1–3 Dec |
| Attestation and public data | 5, 6, 7 | 2–4 Dec |
| Demo UI | 8 | 4 Dec |
| Follow-on privacy | 9 | after 15 Dec |

Issue 2 is split into 2.1 and 2.2 so the mint transaction can be reviewed on its own. The other numbers are unchanged.

## Issue 1 — Scaffold the Anchor workspace, CI, and the plugin skeleton

**Day:** 1 Dec. **Depends on:** nothing.

**Done when:**

- [ ] Repo layout exists as in the architecture doc: `programs/slb_bond/`, `services/verifier/`, `services/keeper/`, `frontend/`, `plugin/`, `fixtures/`, `tests/`, `docs/`.
- [ ] Anchor **1.2.2** and Solana CLI **4.1.2** are what CI installs. `Anchor.toml` cluster for tests is localnet. `NO_DNA=1` is set on the test step.
- [ ] `anchor build` succeeds. `cargo fmt --all -- --check` and `cargo clippy --all-targets -- -D warnings` succeed. `NO_DNA=1 anchor test` runs a placeholder test that starts the local validator and exits 0.
- [ ] `.github/workflows/ci.yml` runs build, fmt, clippy, `anchor test`, frontend lint/build, and `cargo audit` on push and pull request.
- [ ] `frontend/package.json` exists with `lint` and `build` scripts that exit 0, so the frontend job is green before issue 8.
- [ ] `plugin/plugin.json` points at `python3 plugin/server.py`. Skill files exist at `plugin/skills/cii-calculation/SKILL.md`, `plugin/skills/slb-kpi-attestation/SKILL.md`, and `plugin/skills/thetis-mrv-lookup/SKILL.md`, each naming the tools it will call.
- [ ] `plugin/server.py` imports only the Python 3 standard library. An MCP `initialize` plus `tools/list` over stdio returns `compute_cii`, `get_cii_params`, `thetis_lookup`, `thetis_search`, `make_commitment`, and `ais_distance`.
- [ ] `ais_distance` returns error `DEFERRED`. The other five tools return a structured "not implemented" error until their issues land. CI does not pip-install anything for the plugin.

## Issue 2.1 — Token-2022 mint, frozen by default, bond PDA as every authority

**Day:** 1 Dec. **Depends on:** 1.

**Done when:**

- [ ] `initialize_bond` creates the mint PDA at seeds `["mint", bond_pubkey]` in the same transaction as the bond PDA at seeds `["bond", admin_pubkey, bond_id_le_u64]`.
- [ ] The mint is Token-2022 (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`), decimals 0, with exactly two extensions initialized **before** `InitializeMint`: `DefaultAccountState = Frozen`, and `InterestBearingConfig` with `rate_authority` equal to the bond PDA and `current_rate` equal to `base_rate_bps` (demo: 500).
- [ ] The mint account length is `ExtensionType::try_calculate_account_len::<PodMint>(&[ExtensionType::DefaultAccountState, ExtensionType::InterestBearingConfig])`. For this non-empty list that equals `try_calculate_account_len::<Mint>`: the helper returns `adjust_len_for_multisig(tlv_len + Account::LEN + 1)` with `Account::LEN` = 165, and adds 2 only when that sum equals 355. It does not add the 82-byte `PodMint` as a separate term. The lamports are rent-exempt for that length. The program does not add extension sizes by hand. The test still compares `mint.data_len()` to the helper.
- [ ] A localnet test reads `mint.data_len()` after init and it equals that helper. A Token-2022 init of the same two extensions at `helper - 1` bytes and at `helper + 1` bytes both fail with `InvalidAccountData`.
- [ ] Mint authority and freeze authority on the mint are the bond PDA.
- [ ] A localnet test reads the mint after init and asserts those two pubkeys, the frozen default, the rate 500, and the **absence** of `ConfidentialTransferMint`.
- [ ] Init rejects `base_rate_bps + step_up_bps` that does not fit in `i16`, and rejects a `capacity_unit` other than DWT.
- [ ] The test uses the demo arguments: base 500, step 25, and does not hard-code a MEPC reduction factor anywhere in `programs/`.

## Issue 2.2 — Bond, period 0, verifier registry, KYC allowlist

**Day:** 1 Dec. **Depends on:** 2.1.

**Done when:**

- [ ] `initialize_bond` also creates period `0` at `["period", bond, index_le]` and the first `VerifierRecord` at `["verifier", bond, verifier_pubkey]`.
- [ ] Period fields `period_start`, `period_end`, `report_deadline`, and `target_scaled` are arguments. Init rejects `period_start >= period_end` and `period_end > report_deadline`.
- [ ] A test inits with a target of `5_000_000`, a deadline in the future, IMO `1234567`, and reads those fields back.
- [ ] `add_verifier` / `deactivate_verifier` and `add_kyc` / `deactivate_kyc` are admin-only. Seeds for KYC: `["kyc", bond, investor]`.
- [ ] `mint_to_investor` thaws and mints only when an active `KycRecord` exists. A second wallet with no record ends the test with a frozen token account and a zero balance (it may create the account; it must not receive units).
- [ ] Calling Token-2022 thaw with the admin key as the freeze authority fails, because the freeze authority is the bond PDA. The test asserts that failure.

## Issue 3 — `submit_kpi_report` with the ed25519 sysvar check

**Day:** 2 Dec. **Depends on:** 2.2.

**Done when:**

- [ ] The transaction is exactly two top-level instructions: ed25519 verify, then `submit_kpi_report`. A test that omits the precompile fails. A test that puts the precompile after the program instruction fails.
- [ ] The instructions account is an `UncheckedAccount` field on the `#[derive(Accounts)]` struct, with `address = solana_instructions_sysvar::id()` and this doc comment: `/// CHECK: The address constraint pins this to the instructions sysvar. The program does not deserialize the account. It calls get_instruction_relative(-1, ...) and checks the previous instruction's program id, signature count, u16::MAX indexes, pubkey, and 97-byte message.` The program calls `solana_instructions_sysvar::get_instruction_relative(-1, ...)`. `programs/slb_bond` depends on `solana-instructions-sysvar` 3.0.0. The field is not `Sysvar<'info, Instructions>` and not `AccountInfo` (deprecated in `#[derive(Accounts)]`; `cargo clippy --all-targets -- -D warnings` rejects it). The crate is not 4.0.0. `anchor build` fails if the `CHECK` comment is missing.
- [ ] The crank `kpi_report` field is `UncheckedAccount` on its `#[derive(Accounts)]` struct, with `seeds = [b"kpi", bond.key().as_ref(), &period_index.to_le_bytes()]`, the canonical bump, and this doc comment: `/// CHECK: The seeds and canonical bump pin this to the kpi PDA, including when its data is empty. Empty data at that address means no report. The handler deserializes a non-empty account as KpiReport. Any other address fails the seeds constraint before the handler.` The field is not `AccountInfo`. `anchor build` fails if that `CHECK` comment is missing. The negative tests for a forged account and a substitute mint are in issue 4.
- [ ] The loaded instruction's program id is `Ed25519SigVerify111111111111111111111111111`, the signature count is 1, and every offset's instruction index is `u16::MAX`.
- [ ] A test signs a valid ed25519 message with a key that is **not** the registered verifier and fails. A test signs the registered key over a message with one flipped attained byte and fails.
- [ ] The stored on-time commitment equals the argument, and the 97-byte message the precompile verified matches `message.rs` for that argument set (domain `SLBKPI_1`, bond, IMO, period, attained, rating, commitment).
- [ ] `on_time_signature` is 64 bytes and equals the signature slice in the precompile instruction. A late submit writes `late_signature` the same way and leaves `on_time_signature` unchanged.
- [ ] Before the deadline, a second submit from the **same** verifier pubkey replaces the on-time slot and increments `on_time_revision`. A second registered verifier, also active, is rejected while that slot is filled.
- [ ] After the deadline, a submit writes the late slot and leaves an existing on-time slot byte-for-byte unchanged. This test uses a period initialized with a deadline in the past, so it does not sleep.
- [ ] `vessel_imo` or `period_index` that does not match the accounts fails.
- [ ] Deactivating the verifier, then submitting, fails. An on-time report written before deactivation is still on the account.

## Issue 7 — Verifier CLI: build, sign, and submit a KpiReport

**Day:** 2 Dec. **Depends on:** 3. Scheduled beside issue 3 because the instruction is what the CLI submits. Number 7 is kept so it matches the original list.

**Done when:**

- [ ] `services/verifier` is the only TypeScript implementation of the 97-byte message. `tests/slb_bond.ts` imports it. The Rust encoder and this file produce identical bytes for the met fixture; a test asserts that.
- [ ] `commit` prints the canonical JSON and `SHA-256(json || salt)`. For the met fixture (1,000 t HFO, IMO 1234567, vessel name `BUSAN DEMO`, salt bytes `0xA5` × 32) the commitment is `3dcaa9a655dbf97e34fedb0f8b7eb58274641f1586fb690b8c53ab421757c43b`. The 2,000 t fixture commits to `4dfeb54ed7c81516a341f20883fbce3092822d26ed245c26735bed9e28db7870`.
- [ ] `sign` accepts `--attained-scaled` explicitly (day 2 does not wait for `compute_cii`) and writes a signature the issue 3 test can submit.
- [ ] `submit` sends the two-instruction transaction to localnet and the on-time slot matches.
- [ ] `fixtures/keys/verifier.json` is the demo key the tests register. `fixtures/keys/README.md` says the key is public, must not be funded on mainnet, and a devnet rehearsal uses a different gitignored key.
- [ ] `fixtures/dcs/container-met.json` and `fixtures/dcs/container-miss.json` are the two canonical documents above, labeled synthetic. `fixtures/profiles/annual.json` records the calendar-year / 30 Jun Y+1 argument shape and is not what the demo command sends.

## Issue 4 — Permissionless crank and the one-time step-up

**Day:** 3 Dec. **Depends on:** 3.

**Done when:**

- [ ] `crank_period` reads time with `Clock::get()`. It fails when `clock <= report_deadline`, and fails with `PeriodAlreadyClosed` on a second call. Tests initialize deadlines in the past or the future; they do not sleep and they do not warp slots.
- [ ] `crank_period`'s `kpi_report` is an `UncheckedAccount` field on the `#[derive(Accounts)]` struct, with `seeds = [b"kpi", bond.key().as_ref(), &period_index.to_le_bytes()]`, the canonical bump, and the same `/// CHECK:` doc comment as issue 3: the seeds pin the account to that PDA even when its data is empty, and the handler deserializes a non-empty account as `KpiReport`. The field is not `AccountInfo`. Crank with an empty account that is not that PDA fails. `outcome` stays Open and both rates stay 500, while a real on-time Met report sits on the canonical PDA.
- [ ] Crank with any mint other than `bond.mint` fails, and that bond mint's `current_rate` stays 500. Crank whose token-program account is not `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb` fails the same way. The bond account is the rate authority and is passed once.
- [ ] On-time attained `3_114_000` with target `5_000_000` cranks to outcome Met. `current_rate_bps` stays 500. The mint extension `current_rate` stays 500. No `UpdateRate` is required in this path; the test reads both accounts.
- [ ] On-time attained `6_228_000` with the same target cranks to `MissedAboveTarget`. Bond rate and mint `current_rate` are 525. `stepped_up` is true.
- [ ] A period with no on-time report cranks to `MissedAbsent` and, when not yet stepped, also lands on 525. A late slot alone does not count as an on-time report.
- [ ] After the rate is 525, `open_next_period` then a Met crank on the new period leaves the rate at 525. A further missed period also leaves the rate at 525.
- [ ] A late `submit_kpi_report` after the crank is stored in the late slot. `Period.outcome` and both rate fields stay as the crank wrote them.
- [ ] The CPI uses `interest_bearing_mint_update_rate` with the bond PDA seeds `["bond", admin, bond_id_le, bump]`. A test with a wrong bump cannot be constructed from outside; the success path above is the evidence the seeds match initialization.
- [ ] `services/keeper` one-shot crank sends this instruction and exits with a clear error when the clock is still before the deadline.

## Issue 5 — MCP `compute_cii` / `get_cii_params` and golden tests

**Day:** 3 Dec, after issue 4 is green. **Depends on:** 1. Independent of the chain, so it can start earlier if day 3's crank slips; it does not block the crank.

**Done when:**

- [ ] `fixtures/cii/params.json` holds CF factors (HFO 3.114, MDO/MGO 3.206, LFO 3.151, LNG 2.750, methanol 1.375), container (`a = 1984`, `c = 0.489`, exp(d) = 0.83 / 0.94 / 1.07 / 1.19) and bulk (`a = 4745`, `c = 0.622`, exp(d) = 0.86 / 0.94 / 1.06 / 1.18, capacity capped at 279,000 DWT), and the Z table (2023–2026: 5 / 7 / 9 / 11; 2027–2030: 13.625 / 16.25 / 18.875 / 21.5) with the MEPC resolution ids written next to each table.
- [ ] `compute_cii` on the met fixture returns `attained_scaled = 3114000` exactly. On the miss fixture, `6228000` exactly.
- [ ] `compute_cii` on a bulk fixture (80,000 DWT, 10,000 nm, 1,000 t HFO) returns attained **3.8925** (`attained_scaled = 3892500`) and a reference line consistent with `4745 * 80000^(-0.622)` within relative tolerance `1e-9`.
- [ ] The regulatory object is labeled `regulatory_reference: true` and `corrections: "none"`. The bond program still has no import of these parameters; a grep of `programs/` for `1984` and `0.489` finds nothing.
- [ ] For the container sample at 100,000 DWT the printed 2026 required CII is about 6.338 (reference about 7.121 times 0.89), and the tool does not write that number into any period account.
- [ ] The verifier CLI, given the met fixture and no `--attained-scaled` override, submits `3114000`. An override that disagrees with `compute_cii` is refused unless `--allow-mismatch` is passed, and the demo script does not pass that flag.
- [ ] `python3 -m unittest discover -s tests/plugin` is in CI and passes. The plugin still has no third-party imports.
- [ ] `get_cii_params` returns the container and bulk rows from the file.

## Issue 8 — Frontend demo

**Day:** 4 Dec. **Depends on:** 4 and 7. This is the day-4 priority. Number 8 is kept.

**Done when:**

- [ ] `frontend/` is Vite + React + TypeScript. `npm run lint` and `npm run build` pass in CI.
- [ ] The page shows the bond title `해운 지속가능연계채권 (demo)`, IMO, target 5.000 gCO2/DWT-nm, deadline from the period account, on-time report if any, and late report if any. **Superseded by the BPA pivot:** the issuer is BPA (부산항만공사) and the demo target is 5.000% non-clean-fuel share (`5000000`), not 5.000 gCO2/DWT-nm.
- [ ] The large number is the coupon in basis points. It reads `Bond.current_rate_bps` and the mint's interest-bearing `current_rate`, and it shows a visible error state if they differ.
- [ ] A side note says the Token-2022 UI amount compounds continuously and is not a cash payment.
- [ ] Against a local validator, a person can run the met path and see the rate stay 500 after crank, then the miss path and see the rate become 525, without editing code between them. Poll interval is 2 seconds. The crank control reads the Clock sysvar, not the laptop clock alone.
- [ ] The frozen-wallet beat is on the page or in the demo script output: an allowlisted wallet holds units, a second wallet's account stays frozen.
- [ ] Copy does not call the THETIS snapshot, the synthetic DCS file, or the demo key a legal verification.

## Issue 6 — THETIS-MRV cache, lookup, and search

**Day:** 4 Dec, after issue 8, or 5–8 Dec if the UI is not done. **Depends on:** 1.

**Done when:**

- [ ] `fixtures/thetis/snapshot.json` is a small committed extract, and `fixtures/thetis/SOURCE.md` records the page <https://mrv.emsa.europa.eu/#public/emission-report>, the workbook year, the download date, and the command that turned the XLSX into JSON. Runtime code does not fetch EMSA and does not parse XLSX.
- [ ] `thetis_lookup` by IMO and `thetis_search` by name substring return fuel, CO2, time at sea, CO2/distance, verifier, and year. Each response has `legal_kpi_source: false` and has no CII field.
- [ ] A unit test looks up one IMO from the snapshot and searches a name substring that returns at least that row.
- [ ] `fixtures/marinanet/mock.json` exists and is labeled a commercial-API stand-in. No tool calls the network. `ais_distance` still returns `DEFERRED`.
- [ ] If the UI from issue 8 is already up, one line on the page can show a THETIS row for the demo IMO with the words "public cross-check, this source has no CII". That line is optional for closing issue 8 and required for closing issue 6 only when the page exists.

## Issue 9 — Follow-on: Confidential Balances (do not start before 15 Dec)

**Depends on:** demo day being over. **Not in the prelim submission.**

**Done when:**

- [ ] The work uses a **new** mint on devnet (or a validator that loaded the cluster Token-2022 and the ZK ElGamal proof program). The MVP mint is unchanged and still has no `ConfidentialTransferMint`.
- [ ] The new mint is created with `ConfidentialTransferMint` before `InitializeMint`, including an `auditor_elgamal_pubkey` generated from a key that is not `fixtures/keys/verifier.json`.
- [ ] A devnet script deposits, transfers, and withdraws a throwaway amount, generating equality, ciphertext-validity, and range proofs with `@solana/zk-sdk` or `spl-token-confidential-transfer-proof-generation`.
- [ ] The write-up states that interest UI math follows the public token amount, and that a confidential deposit leaves that public amount.
- [ ] CI's localnet job does not run this script. The stock `solana-test-validator` binary rejects confidential deposits with `InvalidInstructionData`.

## Suggested file order inside a day

Day 1: issue 1, then 2.1, then 2.2, one PR per issue if review time allows, otherwise one day-1 PR that lands them in that order as separate commits.

Day 2: issue 3, then issue 7. The commitment hex in issue 7 is the fixture the issue 3 negative tests can share.

Day 3: issue 4, then issue 5. Wire the CLI's default attained to `compute_cii` only after both are green.

Day 4: issue 8, then issue 6.
