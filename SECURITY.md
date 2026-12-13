# Security

What `programs/slb_bond` actually checks, who may sign, and which tests reject a bad signer or a substituted account. This is a hackathon prototype. The role table is taken from the instruction constraints in that program. A permission that the source does not check is not listed as enforced.

The Korean introduction is [README.md](README.md). The English introduction is [README.en.md](README.en.md). A map of the docs is [docs/INDEX.md](docs/INDEX.md).

## Threat model

The program holds five things an attacker would want to move:

- The bond's Token-2022 supply. The bond PDA is the mint authority and the freeze authority (`programs/slb_bond/src/state.rs`). New token accounts start frozen (`DefaultAccountState` in `initialize_bond`).
- The interest rate. `initialize_bond` sets `current_rate_bps` to `base_rate_bps` and initializes the mint at that rate. `crank_period` is the only instruction that changes it, and only on the first miss, from `base_rate_bps` to `base_rate_bps + step_up_bps`. Nothing writes a lower rate after that (`initialize_bond.rs`, `crank_period.rs`).
- The on-time KPI report. A late submission writes a separate slot and leaves the on-time slot as it was (`submit_kpi_report.rs`).
- The audit verdict and the finalizer's ruling. On a bond with an audit policy, an observed period that has an on-time report closes only from that audit (`period.rs`, `audited_outcome`).
- Principal cash in the vault. The vault holds principal only (`state.rs`). `pay_coupon` pays every holder in one instruction from the admin's payment account, not from the vault. `redeem_principal` burns the investor's units and pays face value for each unit from the vault.

What the program trusts, because the source says so:

- The ed25519 precompile does the signature math. `submit_kpi_report` binds the previous instruction's pubkey to an active `VerifierRecord` and the 161-byte message to the instruction arguments. It does not re-check the curve arithmetic (`submit_kpi_report.rs`).
- The auditor's signature is the verdict. `submit_audit` stores `recomputed_attained_scaled` and does not compare it with the document. The file comment says the program cannot see the document (`submit_audit.rs`).
- The finalizer's signature is the ruling on a mismatch. `resolve_audit` writes the ruling and does not touch the rate. `crank_period` reads it.
- `channel_signature` is stored. The program cannot read the channel. It rejects 64 zero bytes and accepts any other 64 bytes (`ChannelSignatureMissing` in `submit_kpi_report.rs`).
- `current_admin` writes the allowlist, the verifier registry, the schedule, the audit policy, and issuance, pays coupons from the admin's own payment account, and funds principal into the vault. There is no second admin key and no multisig account on `Bond`.

`crank_period` is permissionless. The accounts struct has a `payer` signer and no admin constraint (`crank_period.rs`). Anyone who pays can close a period once the clock is strictly after `report_deadline`, subject to the audit rules below.

## Roles and permissions

"Finalizer" is `bond.resolver` (확정자 on the demo page). "Auditor" is `bond.auditor`. "Admin" after `initialize_bond` is `bond.current_admin`. `original_admin` is the bond PDA seed and is never written again. Mint, freeze, and rate CPIs sign with `["bond", original_admin, bond_id, bump]`, including after `accept_admin` moves `current_admin` (`mint_to_investor.rs`, `deactivate_kyc.rs`, `crank_period.rs`).

| Role | Signs | What the program allows | What the program refuses | Source |
| --- | --- | --- | --- | --- |
| Admin | `initialize_bond` makes the signer both `original_admin` and `current_admin`. Later admin instructions require `admin.key() == bond.current_admin` | `add_verifier`, `deactivate_verifier`, `add_kyc`, `deactivate_kyc`, `mint_to_investor`, `propose_admin`, `open_next_period`, `set_schedule` (once, while period 0 is the only period and still open), `set_audit_policy` (same window, once), `init_settlement` (once), `pay_coupon` (from the admin's payment account, not the vault), `fund_principal` | Any other signer: `Unauthorized`. `propose_admin` rejects the current admin and the default pubkey (`AdminProposalInvalid`), and, once an audit policy is set, an auditor or a resolver (`AdminNotIndependent`). `set_audit_policy` rejects an auditor or resolver equal to `current_admin`, the same key in both roles, or a window that is not positive (`AuditPolicyInvalid`). `open_next_period` fails while the previous period is still open (`PreviousPeriodNotCranked`) | `initialize_bond.rs`, `add_verifier.rs`, `deactivate_verifier.rs`, `add_kyc.rs`, `deactivate_kyc.rs`, `mint_to_investor.rs`, `propose_admin.rs`, `open_next_period.rs`, `set_schedule.rs`, `set_audit_policy.rs`, `init_settlement.rs`, `pay_coupon.rs`, `fund_principal.rs` |
| Verifier | The ed25519 precompile over the 161-byte `SLBKPI_2` message. The verifier is not a signer of `submit_kpi_report`, except that replacing a filled on-time slot requires the verifier as the `payer` | An active `VerifierRecord` may write an empty on-time slot at or before the deadline. The same verifier may replace that slot. After the deadline any active verifier may write the late slot. Deactivating a verifier blocks later signatures and leaves a report already stored | A pubkey that is not the record (`VerifierPubkeyMismatch`). An inactive record (`VerifierInactive`). A different verifier while the on-time slot is filled (`OnTimeSlotTaken`). A third party resending a superseded report (`OnTimeReplaceNotVerifier`). A missing, reordered, or substituted precompile instruction. A zero `channel_signature`. A rating outside 1..=5. A report for a period the schedule does not observe (`NotObservationPeriod`) | `submit_kpi_report.rs`, `programs/slb_bond/src/message.rs`, `programs/slb_bond/src/ed25519.rs` |
| Auditor | `bond.auditor` signs `submit_audit` | Verdict `1` (match) or `2` (mismatch), with a recomputed figure the program stores and does not check. The auditor may sign again while the period is open and the resolver has not ruled. A match lets the reported figure decide at crank | A signer other than `bond.auditor` (`Unauthorized`). The verifier that signed the on-time report (`AuditNotIndependent`). A verdict other than 1 or 2 (`AuditVerdictInvalid`). A closed period (`PeriodAlreadyClosed`). A report with no on-time slot (`AuditReportMissing`). A second signature after the resolver has ruled (`AuditAlreadyResolved`) | `set_audit_policy.rs`, `submit_audit.rs` |
| Finalizer | `bond.resolver` signs `resolve_audit` | Once, after the report deadline, on a mismatch only: uphold (crank then closes the period as a miss) or overturn (the reported figure decides at crank). The instruction writes the ruling and does not change the rate or the period outcome | Before the deadline (`DeadlineNotReached`). A signer other than `bond.resolver` (`Unauthorized`). A match (`AuditNotDisputed`). A second ruling (`AuditAlreadyResolved`). The verifier that signed the report (`AuditNotIndependent`). A ruling when the on-time report is missing or is a revision the auditor did not read (`AuditStale`) | `resolve_audit.rs`, `period.rs` |
| Upgrade authority | No instruction in this program | The comment in `programs/slb_bond/src/lib.rs` records the devnet upgrade authority as `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6`, the public key of the `DEVNET_DEPLOYER_KEYPAIR` secret, and says neither secret is in git. `declare_id!` is the program id. It is not an authority check | This program has no upgrade instruction and no account constraint on that pubkey. Replacing the deployed binary is the Solana loader, outside `slb_bond`. [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md) records `solana program show` on the public RPC: owner `BPFLoaderUpgradeab1e11111111111111111111111`, authority that same pubkey, data length 524,064 bytes, last deployed slot 530732558 | `lib.rs` (the comment above `declare_id!`), `docs/TEST_EVIDENCE.md` |

`set_audit_policy` can be called only while period 0 is the only period and is still open, and only once (`AuditPolicyAlreadySet`, `AuditPolicyTooLate`). No instruction replaces `auditor` or `resolver` after that. Once a policy is set, `propose_admin` and `accept_admin` refuse a successor who is the auditor or the resolver (`AdminNotIndependent`, via `Bond::successor_allowed`). Before a policy is set those two keys are unused, so any successor other than the current admin and the default pubkey is allowed.

### Other signers the program checks

| Signer | Instruction | Rule |
| --- | --- | --- |
| Proposed admin | `accept_admin` | The signer must be `pending_admin`. Any other signer, including when no proposal is open, fails with `AdminNotProposed`. `original_admin` and the bond address stay put (`accept_admin.rs`) |
| Investor | `redeem_principal` | The investor signs. The bond account must be that investor's Token-2022 associated token account. Before maturity the instruction fails with `NotMatured`. A period cranked before maturity whose coupon is still unpaid fails with `CouponUnpaid`. A period cranked at or after maturity does not. When the recorded principal still unpaid is short of this redemption, the instruction fails with `PrincipalNotFunded` (`redeem_principal.rs`) |
| Anyone who pays | `crank_period` | No admin key. Fails at or before the deadline (`DeadlineNotReached`), on a second crank (`PeriodAlreadyClosed`), on a mint other than `bond.mint` (`MintMismatch`), and on a token program that is not Token-2022. With an audit policy, an on-time report that is still inside the audit window and has no fresh audit fails with `AuditPending`. An unresolved mismatch inside the resolver's window fails with `AuditDisputed`. The rate does not move in those cases (`crank_period.rs`, `period.rs`) |

`mint_to_investor` does not require the investor to sign. The investor account is an `UncheckedAccount` used as the KYC seed and the token-account owner (`mint_to_investor.rs`).

## Known limitations

These are properties of this source and this repository.

- **Admin minting power.** `mint_to_investor` takes `amount: u64` and passes it to Token-2022 `mint_to` after the active-KYC and associated-token checks. The handler does not compare `amount` with a cap, and the instruction has no clock and no settlement account, so it does not look at maturity (`mint_to_investor.rs`). `current_admin` also writes the KYC list (`add_kyc.rs`). There is no identity provider in the program.
- **Upgrade authority.** The devnet program is upgradeable by the key named in the `lib.rs` comment. The recorded `solana program show` output in [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md) shows that authority on the upgradeable loader. Nothing in `slb_bond` stops a replacement of the binary. The binary from that query is 524,064 bytes. The ELF in the same evidence file is 544,896 bytes, so the deployed program is behind the source the tests ran.
- **Not externally audited.** This repository has no third-party review of `programs/slb_bond`. CI runs `cargo audit` (`.github/workflows/ci.yml`), which checks Rust dependency advisories. That step is not a review of the program.
- **The chain does not see the supply document.** The verdict and the ruling are signatures. `recomputed_attained_scaled` is a stored integer. There is no instruction that proves a mismatch from the disclosed document (`submit_audit.rs`).
- **Coupons are not automatic.** `pay_coupon` requires `current_admin` and pulls the cash from that admin's payment account. `redeem_principal` fails with `CouponUnpaid` while a period cranked before maturity still has an unpaid coupon, and with `PrincipalNotFunded` when the recorded principal still unpaid is short of the redemption (`redeem_principal.rs`). The issuer can withhold redemption by not sending those transactions.
- **Redemption thaws and does not freeze again.** `redeem_principal` thaws a frozen bond account in the same instruction as the burn. The test `redeems a frozen account after deactivate_kyc and leaves a zero balance` in `tests/settlement.ts` checks amount 0 and `isFrozen === false`. `DefaultAccountState = Frozen` applies to accounts created later. The comment in `redeem_principal.rs` is the source of the thaw.

`fixtures/keys/verifier.json` is a demo verifier key committed so the tests and the page share a signature. `fixtures/keys/README.md` warns against funding it. The test `publishes the demo verifier key and warns that mainnet funding is forbidden` in `tests/verifier_cli.ts` reads that warning. This file does not print the key.

## Adversarial and negative tests

Names are the `it(...)` titles under `tests/` and the `test_*` methods under `tests/plugin/` and `tests/devnet/`. The counts for the whole suite are in [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md) (159 passing, 4 pending, 0 failed on 2026-12-11). Four tests in `tests/private_channel_spc.ts` stay pending unless `SLB_SPC_URL` is set, and they did not run in that evidence pass. `takes the memo from a key the channel has never seen, with no token` accepts the memo and checks that the audit matches. `reads a transaction back for an operator token only` rejects a missing token, a user token, and a forged token, and serves an operator token. `drops a transaction whose signature does not verify, without an error` checks that the transaction never lands. Those three are in the table below. `submits through the channel and audits the report back out of it` submits a report and audits it back out.

### Admin, succession, and issuance

| File | Test |
| --- | --- |
| `tests/slb_bond.ts` | `lets only the bond admin add and deactivate verifiers and KYC records` |
| `tests/slb_bond.ts` | `thaws and mints only for an active KYC record, freezes that account on deactivate, and a direct admin thaw fails` |
| `tests/slb_bond.ts` | `deactivates KYC when the associated token account exists and is still frozen` |
| `tests/admin_succession.ts` | `propose_admin then accept_admin moves control and leaves the bond PDA on the original admin` — expects `Unauthorized` from the successor on `add_verifier` before `accept_admin`, and from the original admin after it on `add_verifier`, `add_kyc`, `mint_to_investor`, and `deactivate_kyc` |
| `tests/admin_succession.ts` | `rejects accept from a key that was not proposed, and propose from anyone but the current admin` — `Unauthorized`, `AdminNotProposed`, `AdminProposalInvalid` (self and the default pubkey) |
| `tests/admin_succession.ts` | `refuses a successor who is the auditor or the resolver` — `AdminNotIndependent` |

### Report signature and substitution

| File | Test |
| --- | --- |
| `tests/submit_kpi_report.ts` | `fails when the ed25519 precompile is omitted` |
| `tests/submit_kpi_report.ts` | `fails when the ed25519 precompile comes after submit_kpi_report` |
| `tests/submit_kpi_report.ts` | `fails when the previous instruction is not the ed25519 program` |
| `tests/submit_kpi_report.ts` | `fails when the ed25519 instruction has a signature count other than 1` |
| `tests/submit_kpi_report.ts` | `fails when an ed25519 offset points at another instruction index` |
| `tests/submit_kpi_report.ts` | `fails when the signed message is not 161 bytes` |
| `tests/submit_kpi_report.ts` | `fails when a different key signs a valid message` |
| `tests/submit_kpi_report.ts` | `fails when the registered key signs a message with one flipped attained byte` |
| `tests/submit_kpi_report.ts` | `stores the on-time commitment and signature, then lets only that verifier replace it` |
| `tests/submit_kpi_report.ts` | `rejects a deactivated verifier and keeps the on-time report` |
| `tests/submit_kpi_report.ts` | `fails when vessel_imo does not match the bond` |
| `tests/submit_kpi_report.ts` | `fails when period_index does not match the period account` |
| `tests/submit_kpi_report.ts` | `fails when the rating is outside 1 through 5` |
| `tests/missed_late_edge.ts` | `rejects a registered verifier signature that does not verify` |
| `tests/missed_late_edge.ts` | `does not let a met report after the deadline cure an on-time miss` |
| `tests/verifier_cli_chain.ts` | `rejects a signer that is not the registered verifier` |
| `tests/verifier_cli_chain.ts` | `rejects a period that is not the open period account` |
| `tests/private_channel.ts` | `rejects a report whose channel signature is all zeros` |

### Crank, schedule, and a substituted mint

| File | Test |
| --- | --- |
| `tests/crank_period.ts` | `fails while the clock is at or before a future deadline` |
| `tests/crank_period.ts` | `rejects an empty account that is not the kpi PDA and then cranks an on-time met report once` |
| `tests/crank_period.ts` | `fails for a mint other than bond.mint and leaves that mint at 500` |
| `tests/crank_period.ts` | `fails when the token program is not Token-2022 and leaves the rate at 500` |
| `tests/crank_period.ts` | `treats a late slot alone as MissedAbsent` |
| `tests/crank_period.ts` | `keeps 525 after a later met period and a later missed period` |
| `tests/crank_period.ts` | `stores a late report after the crank without changing the outcome or the rates` |
| `tests/crank_period.ts` | `refuses open_next_period from anyone but the admin, and before the previous period is cranked` |
| `tests/crank_period.ts` | `keeper crank sends the instruction and refuses a deadline still ahead` |
| `tests/slb_bond.ts` | `rejects a period window that is empty or whose deadline precedes period end` |
| `tests/slb_bond.ts` | `rejects a stepped rate that does not fit in i16` |
| `tests/slb_bond.ts` | `rejects a capacity unit other than DWT` |
| `tests/slb_bond.ts` | `rejects a Token-2022 init of the same two extensions at helper-1 and helper+1` |
| `tests/settlement.ts` | `runs a quarterly schedule: one observation period, a quarter of the annual rate, and no period past the last` — expects `ScheduleInvalid`, `Unauthorized` from a non-admin, `ScheduleAlreadySet`, `NotObservationPeriod`, and `ScheduleComplete` / `ScheduleTooLate` |

### Audit and the finalizer

All of these are inside `describe("audit policy")` in `tests/settlement.ts`.

| Test | What it expects |
| --- | --- |
| `takes one policy, from the admin, with two outside keys` | `AuditPolicyInvalid` when the admin is the auditor or the resolver, when one key holds both roles, or when a window is 0. `Unauthorized` from a non-admin. `AuditPolicyAlreadySet`. `AuditPolicyTooLate` after period 0 is cranked |
| `closes on a match, and not before the audit` | `AuditPending` before any verdict. `Unauthorized` from a stranger. `AuditVerdictInvalid` for verdict 3. `PeriodAlreadyClosed` after the crank |
| `holds a mismatch as a provisional miss until the resolver upholds it` | `DeadlineNotReached` before the deadline. `Unauthorized` when the auditor calls `resolve_audit`. `AuditAlreadyResolved` on a second ruling |
| `lets the reported figure decide when the resolver overturns the mismatch` | `AuditAlreadyResolved` if the auditor signs again after the ruling |
| `refuses to resolve a match` | `AuditNotDisputed` |
| `misses a report nobody audited, once the audit window is over` | The period closes as a miss when the audit window passes with no verdict |
| `lets a mismatch stand when the resolver stays silent past its window` | An unresolved mismatch becomes a miss after the resolver's window |
| `refuses the report's own verifier as auditor or as resolver` | `AuditNotIndependent` on `submit_audit` and on `resolve_audit` |
| `needs no audit when there is no on-time report` | A missing on-time report closes without an audit |

### Settlement cash

| File | Test |
| --- | --- |
| `tests/settlement.ts` | `refuses bad settlement terms, a fee-bearing mint, a second settlement, and a signer who is not the admin` |
| `tests/settlement.ts` | `takes a Token-2022 payment mint, pays in period order, and rejects a wrong mint, holder account, or payer` |
| `tests/settlement.ts` | `redeems a frozen account after deactivate_kyc and leaves a zero balance` |

### Disclosure, CLI, and the deploy workflow

| File | Test |
| --- | --- |
| `tests/private_channel.ts` | `refuses a document that does not fit one channel transaction` |
| `tests/private_channel.ts` | `reports a mismatch when the disclosed tonnes differ from the committed document` |
| `tests/private_channel.ts` | `does not trust the gateway: a returned transaction with other bytes is rejected` |
| `tests/private_channel.ts` | `the gateway admits Memo only and drops a transaction whose signature does not verify` |
| `tests/private_channel.ts` | `with auth on, only an operator token reads a transaction` |
| `tests/private_channel.ts` | `fails the audit when the signed integer is not the one the disclosed document yields` |
| `tests/private_channel_spc.ts` | `takes the memo from a key the channel has never seen, with no token` (pending unless `SLB_SPC_URL` is set) |
| `tests/private_channel_spc.ts` | `reads a transaction back for an operator token only` (pending unless `SLB_SPC_URL` is set) |
| `tests/private_channel_spc.ts` | `drops a transaction whose signature does not verify, without an error` (pending unless `SLB_SPC_URL` is set) |
| `tests/auditor_verify.ts` | `mismatches when the disclosed document is tampered` |
| `tests/audit_report.ts` | `does not call it a match when the committed document gives another number` |
| `tests/audit_report.ts` | `reports a hash mismatch for another document or another salt, and does not judge its number` |
| `tests/verifier_cli.ts` | `rejects a wrong signer, a tampered message, and a message that is not the golden vector` |
| `tests/verifier_cli.ts` | `refuses a mainnet submit before it sends` |
| `tests/verifier_cli.ts` | `refuses an attained-scaled override that disagrees with compute_cii` |
| `tests/verifier_cli.ts` | `rejects a missing command, a missing flag, an unknown flag, and a duplicate flag` |
| `tests/verifier_cli.ts` | `rejects a bad fixture file, a bad pubkey, a bad rating, and a numeric range` |
| `tests/bunkering_share.ts` | `rejects a zero total, an unknown fuel type, and a malformed document` |
| `tests/bunkering_share.ts` | `rejects unknown fuels and a zero total from the CLI` |
| `tests/devnet/test_devnet_rent.py` | `test_keypairs_come_from_the_two_secrets_and_are_not_echoed` — reads `.github/workflows/deploy-devnet.yml` and checks that the workflow takes the deployer and program keypairs from Actions secrets and does not echo those values |
| `tests/devnet/test_devnet_rent.py` | `test_rejects_a_non_pubkey` |
| `tests/plugin/test_cii.py` | `test_rejects_bad_inputs` |
| `tests/plugin/test_cii.py` | `test_unknown_fuel_field_is_still_rejected` |
| `tests/plugin/test_cii.py` | `test_stated_fuel_factor_must_match_the_resolution` |
| `tests/plugin/test_server.py` | `test_stub_errors` |
| `tests/plugin/test_server.py` | `test_tool_validation_errors_over_stdio` |
| `tests/plugin/test_thetis.py` | `test_invalid_input` |

Screen tests (`tests/demo_guide.ts`, `tests/rate_motion.ts`, `tests/bond_timeline_view.ts`, `tests/demo_pages.ts`) check copy and layout. They are in the evidence file's bundle table. They are not signer checks.
