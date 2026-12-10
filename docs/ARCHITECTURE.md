# BPA bunkering SLB — architecture

Solana Token-2022 bond whose interest rate steps from 500 bp to 525 bp when a crank finds no on-time report from the external verifier, or an on-time report whose attained figure is above that period's target. The issuer in the story is Busan Port Authority (부산항만공사, BPA). The KPI label is the non-clean-fuel share of Busan port bunkering supply, in percent. Lower is better, and the frozen comparison is still `attained <= target`. A bond can carry a coupon schedule (`set_schedule`). The demo bond has one: five years of quarterly coupons, 20 periods, with the KPI tested once, in period 11 (quarter 12, the end of year three). A bond with no schedule tests every period and pays the full stated rate per period. Build schedule and scope: [PLAN.md](PLAN.md). Issue text: [ISSUES.md](ISSUES.md).

## Story labels (4 Dec 2026)

Labels, fixtures, and docs only. This pass adds no account, instruction, or IDL field, and it does not change an environment variable. `--clean-fuels` is already on the verifier CLI.

| Label | Value |
| --- | --- |
| Issuer | BPA. Screen label `BPA`. Full name Busan Port Authority (부산항만공사). |
| Verifier | External verifier. The demo key in `fixtures/keys/verifier.json` is that signer. It is not a BPA key. |
| KPI unit | `%`. `target_scaled` and `attained_scaled` stay integers times `1_000_000`. `5_000_000` is **5.000%**. Met `3_114_000` is **3.114%** and leaves the coupon at 500 bp. Miss `6_228_000` is **6.228%** and steps it to 525 bp. |
| Admin succession | The pitch presents the admin as a BPA multisig. The bond stores `original_admin` (the PDA seed, never changed) and `current_admin` (who signs admin instructions). `propose_admin` / `accept_admin` move `current_admin`. No multisig account is created. |
| LNG | LNG is not counted as clean (decided 2026-12-04, #86). When a `busan-port-bunkering-supply/v1` file omits `clean_fuels`, the default is `ammonia, biofuel, hydrogen, methanol`. LNG is not in that list. |

`vessel_imo` and the capacity fields keep their names. The mapping is in [PLAN.md](PLAN.md#field-mapping-frozen-names) and [fixtures/bunkering/README.md](../fixtures/bunkering/README.md). `npm run demo` submits `share-miss-period-11.json` for the observation quarter, and sends `share-met.json` to period 0 only to show the program refuse it. Both are `busan-port-bunkering-supply/v1` example data with `clean_fuels` stated. `fixtures/auditor/matching.json` is the same bytes as `share-met.json`. The page's **달성 제출** button commits those rows with `period_index` set to the open period, which is 11 when a report is accepted. The DCS voyage commitments in the section below stay the verifier-test vectors.

Voyage files with no `schema` key still go through `compute_cii`, which is how the DCS fixtures become the two scaled integers above. `npm run demo` reads the same integers from the bunkering share files. A `busan-port-bunkering-supply/v1` file reports the non-clean-fuel share instead. The CII section below is the voyage path. The program never reads it.

The owner of this repo is new to Solana. Where two designs both work, this document picks the one with fewer PDAs, fewer instructions, and a localnet test that does not warp the clock.

## System

```mermaid
flowchart LR
  subgraph off [Off-chain]
    BUNK["fixtures/bunkering/ demo supply JSON"]
    DCS["fixtures/dcs voyage JSON, verifier tests"]
    THETIS["fixtures/thetis cached XLSX extract"]
    PLUGIN["plugin/ stdio MCP"]
    CLI["services/verifier"]
    CHAN["Private channel gateway"]
    KEEPER["services/keeper"]
    UI["frontend/"]
  end

  subgraph chain [Solana]
    ED["ed25519 precompile"]
    PROG["slb_bond program"]
    T22["Token-2022 mint"]
  end

  BUNK --> CLI
  DCS --> PLUGIN
  THETIS --> PLUGIN
  PLUGIN --> CLI
  CLI -->|"memo: document + salt"| CHAN
  CLI --> ED
  CLI --> PROG
  KEEPER --> PROG
  UI --> PROG
  UI --> T22
  PROG -->|"CPI UpdateRate, thaw, mint_to"| T22
  ED -.->|"same transaction, checked via Instructions sysvar"| PROG
```

| Piece | Role |
| --- | --- |
| `programs/slb_bond` | Bond terms, verifier registry, KPI report, crank, allowlist. Signs as the mint's authorities. |
| Token-2022 | Holds the units, starts accounts frozen, displays an interest rate. Program id `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`. |
| ed25519 precompile | Verifies the external-verifier signature. Program id `Ed25519SigVerify111111111111111111111111111`. Not callable by CPI. |
| `services/verifier` | Builds the canonical payload, the commitment, the private-channel disclosure, the 161-byte message, the ed25519 instruction, and `submit_kpi_report`. `audit` reads the disclosure back. |
| `services/channel-stub` | In-memory fake of a Solana Private Channels gateway, for tests, the demo runner, and the dev server. |
| `services/keeper` | One-shot `crank_period`. The UI has the same button. There is no always-on bot. |
| `frontend/` | Polls the bond, the open period, the report, and the mint extension. Primary display is the bp rate. |
| `plugin/` | Offline CII math, THETIS cache lookup, commitment helper. Zero third-party packages. |
| `fixtures/` | Synthetic inputs and the demo verifier key. |

Data that is explicitly someone else's system:

| Source | What we do with it |
| --- | --- |
| [THETIS-MRV](https://mrv.emsa.europa.eu/#public/emission-report) | Public search and an annual XLSX. Columns we care about: fuel, CO2, time at sea, CO2/distance, verifier. No CII column. No REST API. Committed snapshot in `fixtures/thetis/`. Cross-check only. |
| IMO GISIS DCS | Ship-level data is not public. Anonymized publication is scheduled after 2027-09-01. Voyage files in `fixtures/dcs/` are synthetic and labeled synthetic. |
| MarinaNet | Commercial, no public API. `fixtures/marinanet/mock.json` is a partner-shaped stub. No network call. |
| DNV Veracity and other class APIs | Partner-only. The demo verifier is our key, registered on-chain. |
| AISStream.io | Deferred. The MCP tool `ais_distance` is listed and returns `DEFERRED`. |

## On-chain accounts

Program: `slb_bond`.

One PDA signs for the mint. Seeds:

```
bond      = ["bond", original_admin_pubkey, bond_id_le_u64]
```

`original_admin` is the signer of `initialize_bond` and is never written again. `bond_id` is a `u64` chosen at init (the demo uses `0`), little-endian, so one original admin can init a second bond for the bulk fixture later without a code change.

Derived addresses that are separate accounts:

| Account | Seeds | Owner |
| --- | --- | --- |
| Bond | `["bond", original_admin, bond_id_le]` | `slb_bond` |
| Mint | `["mint", bond_pubkey]` | Token-2022 |
| Period | `["period", bond_pubkey, period_index_le_u64]` | `slb_bond` |
| KpiReport | `["kpi", bond_pubkey, period_index_le_u64]` | `slb_bond` |
| VerifierRecord | `["verifier", bond_pubkey, verifier_pubkey]` | `slb_bond` |
| KycRecord | `["kyc", bond_pubkey, investor_pubkey]` | `slb_bond` |
| Settlement | `["settlement", bond_pubkey]` | `slb_bond` |
| Vault | associated token account of the bond PDA for the payment mint | the payment mint's token program |
| CouponPayment | `["coupon", bond_pubkey, period_index_le_u64]` | `slb_bond` |
| Audit | `["audit", bond_pubkey, period_index_le_u64]` | `slb_bond` |

The bond PDA is the mint authority, the freeze authority, and the `InterestBearingConfig` rate authority. It is program-owned, so Token-2022 `validate_owner` takes the single-signer path rather than the multisig path (that path requires a token-owned account of multisig size). The program passes the bond account into the CPI and signs with `invoke_signed`.

### Bond

| Field | Type | Demo value |
| --- | --- | --- |
| `original_admin` | Pubkey | The key in the bond PDA seeds. Set at init and never written again. Mint-authority signatures use this key. |
| `mint` | Pubkey | mint PDA |
| `vessel_imo` | u64 | `1234567`, the numeric supply-series ID. The field name stays. The voyage key `imo` carries the same number. |
| `capacity_unit` | u8 | `0` = DWT. Init rejects anything else in the MVP. GT is reserved for a later ro-ro bond. |
| `base_rate_bps` | u16 | `500` |
| `step_up_bps` | u16 | `25` |
| `current_rate_bps` | u16 | starts at `500`, becomes `525` once |
| `stepped_up` | bool | starts false, stays true after the step |
| `next_period_index` | u64 | starts at `1` after init creates period `0` |
| `bump` | u8 | |
| `schedule_set` | bool | false at init, true after `set_schedule` |
| `total_periods` | u64 | `0` at init. Demo `20`. `open_next_period` stops at this count. |
| `coupons_per_year` | u8 | `1` at init. Demo `4`. One period's coupon is the annual rate divided by this. |
| `observation_period` | u64 | `0` at init. Demo `11`. The one period whose on-time report decides the step-up. |
| `audit_set` | bool | false at init, true after `set_audit_policy` |
| `auditor` | Pubkey | Signs `submit_audit`. In the demo, a demo key. |
| `resolver` | Pubkey | Signs `resolve_audit`. In the demo, a demo key. |
| `audit_window_secs` | i64 | Seconds after the report deadline in which the audit is due. Demo `3600`. |
| `resolve_window_secs` | i64 | Seconds after the audit window in which the resolver may rule on a mismatch. Demo `3600`. |
| `current_admin` | Pubkey | Starts as `original_admin`. Admin-only instructions require this signer. `accept_admin` replaces it. |
| `pending_admin` | Pubkey | The key named by `propose_admin`. The default pubkey means no proposal. |

`base_rate_bps + step_up_bps` must fit in `i16` (Token-2022's rate type). Init checks that. The only rate the program ever writes to the mint is `base + step`.

While `schedule_set` is false the three fields after it are not read for the KPI test or the period count: every period tests the KPI, and a period pays the full stated rate (`coupons_per_year` is `1`). `Bond::observes(period_index)` is `!schedule_set || period_index == observation_period`. `submit_kpi_report` and `crank_period` both call it.

While `audit_set` is false the four fields after it are not read, and a period closes on the verifier's signed figure alone. See [Audit on chain](#audit-on-chain).

The four schedule fields and the five audit fields sit after `bump`, in that order. `current_admin` and `pending_admin` sit after the audit fields. There is no migration. A `Bond` written without those two fields is 64 bytes shorter. One written without the audit fields as well is 145 bytes shorter. One written without the schedule fields as well is 163 bytes shorter. None of those deserialize as this `Bond`.

### Period

One per `(bond, period_index)`.

| Field | Type | Meaning |
| --- | --- | --- |
| `bond` | Pubkey | |
| `index` | u64 | `0` for the first period |
| `period_start` | i64 | unix seconds |
| `period_end` | i64 | unix seconds, `> period_start` |
| `report_deadline` | i64 | unix seconds, `>= period_end` |
| `target_scaled` | u64 | Share in percent, times `1_000_000`. Demo `5_000_000` = 5.000%. The account type is unchanged. |
| `outcome` | u8 | `0` Open, `1` Met, `2` MissedAbsent, `3` MissedAboveTarget, `4` NotObserved (a scheduled bond's period that is not its observation period), `5` MissedUnaudited (an on-time report that no audit covered by the end of the audit window), `6` MissedAuditMismatch (an on-time report the auditor found not to match its document, upheld by the resolver or left unruled past the resolver's window) |
| `rate_after_bps` | u16 | the bond's rate after this period's crank |
| `cranked_at` | i64 | `0` while open |
| `on_time_attained_scaled` | u64 | copy of the on-time report at crank, `0` if absent |
| `on_time_commitment` | `[u8; 32]` | copy at crank, zeros if absent |
| `bump` | u8 | |
| `coupon_rate_bps` | u16 | the bond's rate before this period's crank, `0` while open. `pay_coupon` pays at it. It differs from `rate_after_bps` only in the period that steps. |

Init requires `period_start < period_end <= report_deadline`. `coupon_rate_bps` sits after `bump`, and a `Period` written by a build without it does not deserialize as this one.

Production-shaped arguments, used in documentation and in a fixture profile, and **not** hard-coded:

- calendar year: `period_start` = 1 Jan 00:00:00 UTC, `period_end` = 31 Dec 23:59:59 UTC, `report_deadline` = 30 Jun Y+1 23:59:59 UTC.

Demo arguments in `npm run demo`, for the observation quarter (period 11), passed by `open_next_period` at "now":

- `period_end = now + 150`
- `report_deadline = period_end + 60`

The other 19 quarters test nothing, so the runner opens each with a window that is already over (`period_start = now - 300`, `period_end = now - 200`, `report_deadline = now - 100`) and cranks it at once. Period 0, which `initialize_bond` creates, is one of them.

### KpiReport

One account per period, two slots, so a late submission cannot erase the evidence the crank used.

| Field | Type |
| --- | --- |
| `bond`, `period_index`, `vessel_imo` | Pubkey, u64, u64 |
| `on_time_present` | bool |
| `on_time_verifier` | Pubkey |
| `on_time_attained_scaled` | u64 |
| `on_time_rating` | u8 (`1` A … `5` E) |
| `on_time_commitment` | `[u8; 32]` |
| `on_time_signature` | `[u8; 64]` |
| `on_time_submitted_at` | i64 |
| `on_time_revision` | u32 |
| `late_present` and the matching `late_*` fields, including `late_signature: [u8; 64]` | same shapes |
| `bump` | u8 |
| `on_time_channel_signature` | `[u8; 64]` |
| `late_channel_signature` | `[u8; 64]` |

Rating is stored because the external verifier signed it. The step-up compares attained with target. It does not compare the letter. Lower attained is better: met is `attained <= target`. `on_time_signature` and `late_signature` are the 64 bytes copied from the ed25519 instruction at submit time. Empty slots keep a zeroed signature. The two channel signatures name the private-channel transaction that carries the document for that slot. They sit after `bump`, so the earlier fields keep their offsets. An account written by the earlier program is 128 bytes shorter and does not deserialize as this `KpiReport`.

### VerifierRecord and KycRecord

`VerifierRecord`: `bond`, `verifier`, `active`, `bump`.

`KycRecord`: `bond`, `investor`, `active`, `bump`.

Admin creates and deactivates both. Deactivating a verifier blocks later `submit_kpi_report` signatures from that key. It does not delete an on-time report already stored, and the crank does not look at the registry again.

### Audit

One per period that has been audited, on a bond with an audit policy (#128). `submit_audit` creates it and may overwrite it.

| Field | Type | Meaning |
| --- | --- | --- |
| `bond`, `period_index` | Pubkey, u64 | |
| `auditor` | Pubkey | the key that signed the verdict |
| `verdict` | u8 | `1` match, `2` mismatch |
| `report_revision` | u32 | `KpiReport.on_time_revision` the verdict was formed on. A later revision makes the verdict stale. |
| `commitment` | `[u8; 32]` | the commitment of that report, as audited |
| `reported_attained_scaled` | u64 | the figure of that report, as audited |
| `recomputed_attained_scaled` | u64 | the figure the auditor computed from the disclosed document. The auditor signed it. The program does not check it. |
| `submitted_at` | i64 | |
| `resolution` | u8 | `0` unresolved, `1` upheld, `2` overturned. Only a mismatch is ever resolved. |
| `resolved_at` | i64 | `0` until the resolver rules |
| `bump` | u8 | |

### Settlement and CouponPayment

These two accounts are the cash leg (#118, #120). A bond without a `Settlement` behaves as before.

`Settlement`: `bond`, `payment_mint`, `vault`, `face_value`, `maturity_ts`, `principal_funded`, `principal_paid`, `coupons_paid`, `bump`. One per bond. `face_value` is payment-token base units per bond unit. The vault is one token account, owned by the bond PDA, and it holds principal cash only. `coupons_paid` is the number of periods whose coupon is paid.

`CouponPayment`: `bond`, `period_index`, `rate_bps`, `per_unit`, `units`, `amount`, `holders`, `paid_at`, `bump`. One per paid period. `rate_bps` is that period's `coupon_rate_bps`, an annual rate; `per_unit` is the amount for one period at that rate; `units` is the bond mint's supply at the payment, and `holders` is the number of holder accounts listed. Its `init` is what refuses a second payment.

## Instructions

| Instruction | Signer | Effect |
| --- | --- | --- |
| `initialize_bond` | admin | Creates the bond PDA, the mint PDA, period `0`, and the first `VerifierRecord`. `original_admin` and `current_admin` both start as this signer. |
| `propose_admin` | current admin | Stores `pending_admin`. A later proposal replaces one that has not been accepted. The bond PDA does not move. |
| `accept_admin` | proposed admin | Copies `pending_admin` into `current_admin` and clears the proposal. |
| `add_verifier` / `deactivate_verifier` | current admin | Registry. |
| `add_kyc` | current admin | Allowlist. |
| `deactivate_kyc` | current admin | Marks the KYC record inactive. Also takes the bond mint, the investor's Token-2022 associated token account, and the Token-2022 program. A thawed account is frozen with the bond PDA, which signs with `original_admin`. A missing account, or one that is already frozen, is left as it is. |
| `mint_to_investor` | current admin | Requires an active `KycRecord`. Creates the investor's token account if needed, thaws it with the bond PDA, mints `amount` units. The PDA signs with `original_admin`. |
| `set_schedule` | current admin | Once per bond, while period `0` is the only period and is still open. Stores `total_periods`, `coupons_per_year`, and `observation_period`. |
| `open_next_period` | current admin | Previous period must already be cranked. Creates the next `Period` with caller-supplied start, end, deadline, and target. On a bond with a schedule, an index at or past `total_periods` fails with `ScheduleComplete`. |
| `submit_kpi_report` | registered verifier, via the ed25519 instruction | Writes the on-time slot or the late slot. On a bond with a schedule, only the observation period takes a report. |
| `crank_period` | none (payer only) | After the deadline, once. Maybe CPI `UpdateRate`. A period that is not observed closes as NotObserved and leaves the rate. On a bond with an audit policy, an observed period with an on-time report closes only on an audit of that report. |
| `set_audit_policy` | current admin | Once per bond, while period `0` is the only period and is still open. Stores the auditor, the resolver, and the two windows. |
| `submit_audit` | auditor | The verdict on a period's on-time report: match or mismatch. Creates or overwrites the `Audit`. |
| `resolve_audit` | resolver | Once, on a mismatch, after the report deadline: uphold or overturn. Does not touch the rate. |
| `init_settlement` | current admin | Once per bond. Stores the payment mint, `face_value`, and `maturity_ts`, and creates the vault. The payment mint must have no Token-2022 extensions. |
| `pay_coupon` | current admin | The period must be cranked, and periods are paid in order. Pays every holder `per_unit * units held` from the admin's payment account in one instruction and creates the `CouponPayment`. `per_unit` uses `Period.coupon_rate_bps` and `Bond.coupons_per_year`. |
| `fund_principal` | current admin | Tops the vault up to `face_value * outstanding supply`. |
| `redeem_principal` | investor | At or after `maturity_ts`, once the coupon of every period cranked before maturity is paid. If the investor's bond account is frozen, thaws it with the bond PDA (seeds `original_admin`) immediately before the burn, then burns the units and pays `face_value * units` from the vault. |

`mint_to_investor` is the thaw that lets a wallet transfer. `redeem_principal` thaws only in the same instruction as the burn. A wallet with no `KycRecord` can still create a token account elsewhere; that account stays frozen because the default state is frozen, and a frozen account cannot receive tokens.

There is no transfer hook.

### Admin succession

`original_admin` is the bond PDA seed and never changes, so the mint authority address stays put. `current_admin` starts as that key. Every admin-only instruction requires the signer to be `current_admin`.

`propose_admin(bond_id, new_admin)` is signed by the current admin and stores `new_admin` in `pending_admin`, replacing a proposal that has not been accepted. The proposed key must differ from the current admin and must not be the default pubkey (`AdminProposalInvalid`, 6063). When an audit policy is set, the proposed key also must not be the auditor or the resolver (`AdminNotIndependent`, 6065). `accept_admin` checks that again, so a key proposed before the policy, then named as auditor or resolver, cannot accept.

`accept_admin(bond_id)` is signed by `pending_admin`. It copies that key into `current_admin` and clears `pending_admin`. Any other signer fails with `AdminNotProposed` (6064), including when no proposal is open. The bond PDA does not move. CPI signatures for the mint, the freeze authority, and the vault keep using `["bond", original_admin, bond_id, bump]`.

### set_schedule

Arguments: `bond_id: u64`, `total_periods: u64`, `coupons_per_year: u8`, `observation_period: u64`. Accounts: admin (signer), bond, period `0`.

- `total_periods` and `coupons_per_year` are at least 1, and `observation_period < total_periods` (`ScheduleInvalid`, 6045).
- The bond has no schedule yet (`ScheduleAlreadySet`, 6046).
- `bond.next_period_index == 1` and period `0` is still Open (`ScheduleTooLate`, 6047). The schedule decides how period `0` is cranked, so it has to come first.
- A signer other than `bond.current_admin` fails with `Unauthorized`.

What a schedule changes:

- `open_next_period` refuses an index at or past `total_periods` (`ScheduleComplete`, 6048).
- One period's coupon is the annual rate divided by `coupons_per_year`.
- Only `observation_period` tests the KPI. `submit_kpi_report` on any other period fails with `NotObservationPeriod` (6049). `crank_period` on any other period writes outcome NotObserved (`4`), ignores both report slots, and never calls `UpdateRate`.

The program does not tie a period's timestamps to the schedule. The window of each period is still whatever `open_next_period` is given.

Demo terms, on the page and in `npm run demo`:

| Term | Value |
| --- | --- |
| `total_periods` | `20`: five years of quarters |
| `coupons_per_year` | `4` |
| `observation_period` | `11`: quarter 12, the end of year three |
| Annual rate | 500 bp, and 525 bp after a miss |
| Face value, units | `1_000_000` per unit, `1_000` units |
| Coupon per quarter at 500 bp | `12_500` per unit, `12_500_000` in all |
| Coupon per quarter at 525 bp | `13_125` per unit, `13_125_000` in all |
| Interest, target met | 20 × `12_500_000` = `250_000_000` |
| Interest, target missed | 12 × `12_500_000` + 8 × `13_125_000` = `255_000_000` |
| Principal at maturity | `1_000_000_000` |

On a miss, period 11 itself still pays 500 bp. Periods 12 to 19 (quarters 13 to 20) pay 525 bp. The investor's cash ends at `1_255_000_000` on the miss path.

### Audit on chain

Added in #128. Before it, `crank_period` closed the observation period on the verifier's signed figure alone. A verifier that signed a met figure over the hash of a miss document got Met. The off-chain audit found the mismatch and changed nothing. With an audit policy, an observed period that holds an on-time report closes only on an audit of that report. A bond with no policy behaves as before.

Three keys, three roles:

| Role | Signs | Stands for | In the demo |
| --- | --- | --- | --- |
| Verifier | the KPI report (`submit_kpi_report`), unchanged | the external verifier | `fixtures/keys/verifier.json`, a demo key |
| Auditor | `submit_audit` | an accounting firm or a bond pricing agency (회계법인 또는 채권평가사), which is who audits an SLB's quantitative KPI in practice | a demo key, not a real institution |
| Resolver | `resolve_audit` | the bond trustee (사채관리회사) | a demo key, not a real institution |

`set_audit_policy(bond_id, auditor, resolver, audit_window_secs, resolve_window_secs)`. Accounts: admin (signer), bond, period `0`.

- The auditor and the resolver are two different keys, and neither is the current admin. The issuer gains from an overturned mismatch. Both windows are positive (`AuditPolicyInvalid`, 6050).
- Neither is the verifier that signed the report in question. `submit_audit` and `resolve_audit` compare the signer with the report's `on_time_verifier` and fail with `AuditNotIndependent` (6062): a verifier does not audit its own report, or rule on that audit.
- The bond has no policy yet (`AuditPolicyAlreadySet`, 6051).
- `bond.next_period_index == 1` and period `0` is still Open (`AuditPolicyTooLate`, 6052).
- A signer other than `bond.current_admin` fails with `Unauthorized`.

The audit window runs from the report deadline. The resolver's window runs from the end of the audit window.

`submit_audit(bond_id, period_index, verdict, recomputed_attained_scaled)`. Accounts: payer, auditor (signer), bond, period, kpi report, audit, system program.

- The bond has a policy (`AuditNotConfigured`, 6053), and the signer is `bond.auditor` (`Unauthorized`).
- `verdict` is `1` (match) or `2` (mismatch) (`AuditVerdictInvalid`, 6054).
- The period is the observation period (`NotObservationPeriod`), is still Open (`PeriodAlreadyClosed`), and holds an on-time report (`AuditReportMissing`, 6055).
- The resolver has not ruled (`AuditAlreadyResolved`, 6059). Until then the auditor may sign again, and the new verdict replaces the old one.
- The `Audit` records the report revision, commitment, and figure it was formed on, and the figure the auditor recomputed. The instruction has no clock check of its own: a verdict counts if it is on chain when the crank runs.
- A report replaced before the deadline has a higher `on_time_revision`, so the verdict on the earlier one is stale. The crank reads a stale verdict as no audit.

`resolve_audit(bond_id, period_index, uphold)`. Accounts: resolver (signer), bond, period, kpi report, audit.

- The signer is `bond.resolver` (`Unauthorized`), and the period is still Open.
- The clock is past the report deadline (`DeadlineNotReached`), so the report it rules on can no longer be replaced.
- The verdict is a mismatch (`AuditNotDisputed`, 6058) with no ruling yet (`AuditAlreadyResolved`).
- The on-time report is still the revision the auditor read (`AuditStale`, 6060).
- It writes `resolution` and `resolved_at`. It does not touch the rate.

What `crank_period` does with it, on an observed period that holds an on-time report (`audited_outcome` in `programs/slb_bond/src/period.rs`):

| Audit of the current report | Clock | Result |
| --- | --- | --- |
| none, or stale | at or before report deadline + audit window | fails with `AuditPending` (6056). The period stays Open. |
| none, or stale | after it | outcome MissedUnaudited (`5`) |
| match | any | the reported figure decides: Met or MissedAboveTarget |
| mismatch, no ruling | at or before the end of the resolver's window | fails with `AuditDisputed` (6057). This is the provisional miss. |
| mismatch, no ruling | after it | outcome MissedAuditMismatch (`6`) |
| mismatch, upheld | any | outcome MissedAuditMismatch (`6`) |
| mismatch, overturned | any | the reported figure decides |

A period with no on-time report closes as MissedAbsent, as before, and needs no audit. A period that is not observed closes as NotObserved and needs none either.

During a provisional miss the period is still Open, the rate has not moved, and `open_next_period` fails with `PreviousPeriodNotCranked`, so no later coupon is paid. The rate still moves only in `crank_period`. MissedUnaudited and MissedAuditMismatch step the rate the same way the other two misses do, once, and nothing lowers it.

Limits, stated:

- The chain still cannot see the document. It trusts the auditor's signature for the verdict and the resolver's signature for the ruling. Proving a mismatch on chain from the disclosed document is not built.
- `recomputed_attained_scaled` is a record. The program does not compare it with anything.
- An auditor who signs nothing turns an on-time report into a miss when the audit window ends. A resolver who signs nothing leaves a mismatch standing when its window ends. Both defaults go against the issuer.
- The windows bind the crank, not the two signers. A verdict or a ruling that lands after its window still counts if the period has not been cranked yet. The crank is permissionless, so anyone can close the period as soon as a window ends.
- One auditor key and one resolver key per bond, fixed at `set_audit_policy`. No instruction replaces either.
- `Audit.commitment` and `Audit.reported_attained_scaled` are copies for the record. Freshness is decided by `report_revision` alone.

The mismatch, uphold, overturn, and timeout paths are covered by the on-chain tests in `tests/settlement.ts` (`describe("audit policy")`). `npm run demo` runs the match path only.

### Coupon and principal

The four settlement instructions were added after the first nine. Their errors follow `ChannelSignatureMissing` (6028), starting at `FaceValueZero` (6029). `set_schedule` came after them, and its five errors run from `ScheduleInvalid` (6045) to `NotObservationPeriod` (6049). The three audit instructions came after that, with thirteen errors from `AuditPolicyInvalid` (6050) to `AuditNotIndependent` (6062). No earlier error number changed. `Bond` and `Period` each grew at the end, and `crank_period` takes one more account, `audit`.

- **Payment token.** An SPL Token mint, or a Token-2022 mint with no extensions, other than the bond mint. `init_settlement` checks that the mint account is 82 bytes and fails with `PaymentMintHasExtensions` otherwise. That keeps out a transfer fee, which would leave a receiver short of the recorded amount, and a transfer hook or permanent delegate, which could move the vault's cash. The demo creates its own mint with 0 decimals as a stand-in for a KRW stablecoin. It is not a stablecoin.
- **Coupon.** The stated rate is annual, and one period pays an equal share of it: `per_unit = face_value * coupon_rate_bps / (10_000 * coupons_per_year)`, rounded down (`coupon_per_unit` in `programs/slb_bond/src/settlement.rs`). `coupons_per_year` is `1` on a bond with no schedule, so such a bond pays the full stated rate per period. There is no day-count fraction. Period N pays `Period.coupon_rate_bps`, the bond's rate before that period's crank. A period that misses pays its own coupon at the old rate, and the next period pays the stepped one. `pay_coupon` refuses an open period with `PeriodNotCranked`, a period other than `coupons_paid` with `CouponOutOfOrder`, and a second payment for the same period at `init`.
- **Every holder at once.** The remaining accounts of `pay_coupon` are pairs: a holder's bond token account, then that holder's payment account. The bond token accounts must be in strictly ascending address order, so none is listed twice (`HoldersUnordered`). Their balances must add up to the mint supply, so none is left out (`HoldersIncomplete`). Each must be a Token-2022 account of the bond mint, and its pair must be a payment-mint account with the same owner (`HolderAccountInvalid`). The cash goes from the admin's payment account straight to each holder. There is no step between funding and distribution, so units cannot move or be minted in between, and no coupon cash rests in the vault. A period with nothing to pay, because no units are outstanding or the per-unit amount rounds to zero, is still recorded with amount 0, so the in-order rule cannot stall on it.
- **Principal.** `fund_principal` computes `face_value * supply - (principal_funded - principal_paid)` and moves that amount. It fails with `PrincipalAlreadyFunded` when the vault already covers every unit. `redeem_principal` fails with `NotMatured` before `maturity_ts`, with `CouponUnpaid` while the coupon of a period cranked before maturity is unpaid, and with `PrincipalNotFunded` when the principal cash is short. A frozen bond account is thawed with the bond PDA immediately before the burn, so a holder removed by `deactivate_kyc` can still redeem and cannot transfer before that instruction. The burn lowers the supply.

Limits, stated:

- The coupon is paid on the balances at the moment of `pay_coupon`, not at the period's end. Units minted or sold between the crank and the payment earn that period's coupon for whoever holds them when the admin pays. There is still no record date.
- Every holder has to fit in one transaction. A legacy transaction has room for roughly a dozen holder pairs. A bond with more holders cannot pay a coupon, and then a period cranked before maturity blocks every redemption. Such a bond needs address lookup tables or a paged design.
- A holder's payment account must exist, and one failing transfer reverts the whole payment. The payer should create each holder's associated token account idempotently in the same transaction, as the page does, so a holder cannot stall the coupon by closing theirs.
- A period cranked at or after maturity, or still open, pays no coupon to an investor who has already redeemed.
- The issuer can hold a redemption back by not paying the coupon of a period cranked before maturity. It can already do that by not funding the principal.
- `redeem_principal` names the first unpaid period, so a `pay_coupon` that lands first makes an in-flight redemption fail on the account seeds. The client retries.
- `mint_to_investor` still takes no payment for the units.
- `open_next_period` does not look at maturity. On a bond with no schedule it still works after maturity. On a bond with a schedule it stops at `total_periods`, and nothing ties `maturity_ts` to the last period.

### initialize_bond arguments

`bond_id: u64`, `vessel_imo: u64`, `capacity_unit: u8` (`0`, DWT, the only value accepted), `verifier: Pubkey`, `base_rate_bps: u16`, `step_up_bps: u16`, `period_start: i64`, `period_end: i64`, `report_deadline: i64`, `target_scaled: u64`, `decimals` fixed to `0` inside the program.

Mint creation, in this order, in this instruction. The allocated length is exact, not a hand sum of extension sizes:

```rust
let space = ExtensionType::try_calculate_account_len::<PodMint>(&[
    ExtensionType::DefaultAccountState,
    ExtensionType::InterestBearingConfig,
])?;
let lamports = Rent::get()?.minimum_balance(space);
```

1. Create the mint account with that `space` and at least those `lamports`.
2. Initialize `DefaultAccountState` to `Frozen`.
3. Initialize `InterestBearingConfig` with `rate_authority = bond PDA` and `rate = base_rate_bps as i16`.
4. `InitializeMint` with decimals `0`, mint authority = bond PDA, freeze authority = bond PDA.

`InitializeMint` (`_process_initialize_mint` in Token-2022 `program/src/processor.rs` at tag `program@v12.0.0`) returns `InvalidAccountData` unless `try_calculate_account_len::<Mint>(&extension_types)` equals the account length. The same function returns `NotRentExempt` when the lamports are short of rent for the account's actual length.

Keep the allocation call on `try_calculate_account_len::<PodMint>`. For a non-empty extension list that returns the same `usize` as `::<Mint>`. `TlvLenAccumulator::account_len` (`interface/src/extension/account_len.rs`) ignores the base-state type parameter once any extension is inserted. It returns `adjust_len_for_multisig(tlv_len + Account::LEN + 1)`. It does not add the 82-byte `PodMint` as a separate term. `Account::LEN` is 165: the 82-byte mint, then padding, with the account-type byte at offset 165. `adjust_len_for_multisig` adds `size_of::<ExtensionType>()` (2) only when that sum equals `Multisig::LEN` (355). An empty extension list is the case that returns `S::SIZE_OF`, and this mint is not that case. Adding `size_of` of the two extension structs by hand does not match the helper.

Token-2022 requires extension initialization before `InitializeMint`, and it requires a freeze authority when the default state is frozen (otherwise nobody can ever thaw). The interest-rate authority cannot be changed later: v12's interest-bearing instruction enum is `Initialize` and `UpdateRate` only. See [Verified Solana constraints](#verified-solana-constraints).

### submit_kpi_report

Accounts: bond, period, kpi report, verifier record (active), instructions sysvar, payer.

Arguments, which are also the signed fields:

| Arg | Type |
| --- | --- |
| `vessel_imo` | u64 |
| `period_index` | u64 |
| `attained_scaled` | u64 |
| `rating` | u8 in `1..=5` |
| `data_commitment` | `[u8; 32]` |
| `channel_signature` | `[u8; 64]` |

Rules:

- `vessel_imo` equals `bond.vessel_imo`, and `period_index` equals `period.index`.
- `bond.observes(period_index)`. On a bond with a schedule, a report for any period other than `observation_period` fails with `NotObservationPeriod`, on time or late.
- `channel_signature` is not 64 zero bytes (`ChannelSignatureMissing`). The program stores it and does not read the channel.
- The previous instruction in the transaction is the ed25519 precompile check described below.
- `clock.unix_timestamp <= period.report_deadline`: if the on-time slot is empty, any active registered verifier may write it. If it is already filled, only that same verifier pubkey may replace it, and the `payer` signer of that transaction must be the verifier itself (`OnTimeReplaceNotVerifier` otherwise). The fee payer can still be another wallet. Replacement increments `on_time_revision`. A different registered key is rejected while the slot is filled.
- `clock.unix_timestamp > period.report_deadline`: write the late slot only. Any active registered verifier may write it, and a later late submission replaces the late slot. Leave the on-time slot as it was, including when it is empty. Leave `Period.outcome` and the mint rate as they are.
- The program stores the commitment and the 64-byte signature. It copies the signature from the precompile instruction (the slice at the parsed signature offset, 64 bytes) into `on_time_signature` or `late_signature`, whichever slot this call writes. It stores `channel_signature` in the same slot. It does not receive the raw voyage bytes.

The met/missed flag is **not** an argument. The crank computes it.

### crank_period

Accounts: bond (once; it is the rate authority), period, kpi report, audit, mint, token program, payer. `audit` is the audit PDA for the period, pinned by seeds like `kpi_report`. It may be empty, which means no audit. A non-empty account there that does not deserialize as `Audit` fails with `AuditAccountInvalid` (6061). Time comes from `Clock::get()` inside the handler. There is no clock account. `Clock` implements `Sysvar`, so `Sysvar<'info, Clock>` would also compile, and an unchecked account passed off as the clock would not. `Clock::get()` removes that account.

A miss is final, so the handler writes `outcome`, `stepped_up`, or the mint rate only after every check below holds. Anchor account constraints reject the instruction before the handler runs. A failed CPI rolls the instruction back; the case these checks exist for is a **successful** crank against the wrong accounts.

- `kpi_report` is `UncheckedAccount` on the `#[derive(Accounts)]` struct. The field carries the `/// CHECK:` doc comment below. Anchor 1.2.2's IDL safety check fails `anchor build` without one. `AccountInfo` is not a substitute: it is deprecated in `#[derive(Accounts)]` and CI runs `cargo clippy --all-targets -- -D warnings`. The seeds and canonical bump are why the unchecked account is safe, and that address check runs when the account data is empty. Empty data at that address means no report. The handler deserializes a non-empty account as `KpiReport`. Any other address is an error, and the handler does not run. An on-time Met report sitting at the canonical PDA is then left unread, `outcome` stays Open, and both rates stay 500.

```rust
/// CHECK: The seeds and canonical bump pin this to the kpi PDA, including
/// when its data is empty. Empty data at that address means no report. The
/// handler deserializes a non-empty account as `KpiReport`. Any other address
/// fails the seeds constraint before the handler.
#[account(
    seeds = [b"kpi", bond.key().as_ref(), &period_index.to_le_bytes()],
    bump,
)]
pub kpi_report: UncheckedAccount<'info>,
```

- `mint.key() == bond.mint`. Anyone can create some other Token-2022 mint whose `rate_authority` pubkey is the bond PDA, because that field is only a pubkey. `UpdateRate` would succeed on that other mint, the bond PDA being a valid signer for it. If the handler then set `stepped_up`, the bond's own mint would stay at 500 for good. A mint other than `bond.mint` fails the instruction, and `bond.mint`'s `current_rate` stays 500.
- The token program account is `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`.
- The bond account is passed once. The `interest_bearing_mint_update_rate` call uses that same account as `rate_authority`.

Rules, after those checks:

- `Clock::get()?.unix_timestamp > period.report_deadline`. At the deadline second, submit still counts as on-time and crank fails. One second later, crank runs.
- `period.outcome == Open`. A second crank returns `PeriodAlreadyClosed`.
- If `bond.observes(period.index)` is false: outcome `NotObserved`, attained `0`, commitment zeros. The slots are not compared with the target, and the rate does not move. The rules below are for an observed period.
- If the on-time slot is present and the bond has an audit policy: the audit decides whether the period can close and how. See [Audit on chain](#audit-on-chain). The two rules below then give the outcome only on a match or an overturned mismatch.
- If the on-time slot is present and `on_time_attained_scaled <= period.target_scaled`: outcome `Met`.
- If the on-time slot is present and attained is greater than target: outcome `MissedAboveTarget`.
- If the canonical kpi account is empty: outcome `MissedAbsent`. The late slot is ignored. A non-empty account at that address that does not deserialize as `KpiReport` is an error, not an absent report.
- On any miss (MissedAbsent, MissedAboveTarget, MissedUnaudited, MissedAuditMismatch), if `bond.stepped_up` is false: CPI `UpdateRate` to `base_rate_bps + step_up_bps` (525 in the demo) on `bond.mint`, then set `current_rate_bps` and `stepped_up`.
- On a miss when already stepped, or on Met: do not call `UpdateRate`.
- Copy attained and commitment onto the period (zeros when absent). Set `coupon_rate_bps` to the bond's rate read before any step, `rate_after_bps` to the rate after it, and `cranked_at`. The signature stays on `KpiReport`.

No instruction writes a lower rate. That is the "stays" rule, and issue 4 tests it with a second period whose report is inside the target.

### Rate-update sequence

```mermaid
sequenceDiagram
  actor V as Verifier CLI
  actor K as Anyone / keeper
  participant C as Private channel
  participant ED as ed25519 precompile
  participant P as slb_bond
  participant T as Token-2022

  V->>C: sendTransaction(memo: document + salt)
  C-->>V: channel signature
  V->>ED: verify(pubkey, signature, 161-byte message)
  V->>P: submit_kpi_report(same fields)
  P->>P: previous ix is ed25519, pubkey in registry, message matches args
  alt clock <= report_deadline
    P->>P: upsert on_time slot
  else clock > report_deadline
    P->>P: upsert late slot
  end

  K->>P: crank_period
  P->>P: clock > deadline, outcome still Open
  P->>P: read on_time slot only, compare attained <= target
  alt missed and not yet stepped
    P->>T: InterestBearing UpdateRate(525), bond PDA signs
    T-->>P: current_rate = 525
  else met, or already stepped
    P->>P: leave the mint rate
  end
  P->>P: write Period.outcome, coupon_rate_bps, rate_after_bps
```

The diagram is an observed period. On a bond with a schedule every other period skips the comparison and the `alt`, and writes NotObserved. The diagram leaves out the audit: on a bond with an audit policy, `submit_audit` (and `resolve_audit` on a mismatch) comes between the report and a crank that succeeds.

Anchor CPI, from the 1.2.2 helper. Seeds are the bond seeds. The helper's signer list for the token instruction is empty, which marks the bond account itself as the signer; `CpiContext::new_with_signer` supplies the PDA seeds:

```rust
interest_bearing_mint_update_rate(
    CpiContext::new_with_signer(
        ctx.accounts.token_program.to_account_info(),
        InterestBearingMintUpdateRate {
            token_program_id: ctx.accounts.token_program.to_account_info(),
            mint: ctx.accounts.mint.to_account_info(),
            rate_authority: ctx.accounts.bond.to_account_info(),
        },
        &[&[b"bond", admin.as_ref(), &bond_id.to_le_bytes(), &[bump]]],
    ),
    stepped_rate as i16,
)?;
```

The exact helper source is linked in the verification section. This snippet is the shape of the call, so the seeds in the CPI match the seeds in the account table.

## Signed message and commitment

One encoder, `services/verifier/src/message.ts`, imported by the CLI, the Anchor tests, and the frontend's submit buttons. The Rust program builds the same bytes. A test vector in `fixtures/kpi/message-vector.json` locks both. The layout is `SLBKPI_2`, 161 bytes: the 97 bytes of `SLBKPI_1` with the new domain, then the channel signature. A `SLBKPI_1` signature is not accepted.

### Commitment

```
data_commitment = SHA-256(canonical_json_utf8 || salt)
```

- `canonical_json_utf8`: UTF-8 JSON, keys sorted lexicographically at every object, separators `,` and `:`, no whitespace, no trailing newline. Fuel quantities and emission factors are strings, so the hash does not depend on float formatting.
- `salt`: 32 raw bytes appended after the JSON. Hex is display-only.
- The raw JSON and the salt stay off the public chain. The external verifier writes them into a private channel as one memo transaction, and `KpiReport` stores that transaction's signature. See [Private channel disclosure](#private-channel-disclosure). `KpiReport` also stores the 32-byte hash, the 64-byte signature, the attained integer, the rating, the supply-series ID in `vessel_imo`, and the period index. The signature is account state, so an auditor still has it after the submit transaction drops out of local validator history.

Demo salt, all bytes `0xA5`:

```
a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5
```

Met preimage. This is `fixtures/bunkering/share-met.json`, the same canonical bytes as `fixtures/auditor/matching.json`. `imo` is the numeric supply-series ID (`vessel_imo` on the bond). The hidden preimage is these supply rows. `vessel_name` stays `BUSAN DEMO` because that string is inside the hash. `clean_fuels` states the default set, so it is inside the hash. The file is example data.

```json
{"clean_fuels":["ammonia","biofuel","hydrogen","methanol"],"example_data":true,"imo":1234567,"period_index":0,"port":"Busan","schema":"busan-port-bunkering-supply/v1","supplies":[{"fuel_type":"VLSFO","tonnes":"2000"},{"fuel_type":"LNG","tonnes":"1114"},{"fuel_type":"methanol","tonnes":"96886"}],"vessel_name":"BUSAN DEMO"}
```

`SHA-256(preimage || salt)` =

```
13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574
```

This commitment is for `period_index` 0. On the demo bond period 0 takes no report: `npm run demo` sends this file there and checks that the program refuses it with `NotObservationPeriod`. **달성 제출** on the page commits the same rows with `period_index` set to the open period (11), which is a different hash. The screen's percent on the met path is the bunkering non-clean share **3.114%** (`attained_scaled = 3_114_000`). The coupon stays 500 bp.

Miss preimage. `fixtures/bunkering/share-miss-period-11.json` is the same shape with `period_index` 11. The supply rows are VLSFO 4000 t, LNG 2228 t, and methanol 93772 t. `clean_fuels` states the default set, so it is inside the hash. `npm run demo` submits this file for period 11, the observation quarter.

```json
{"clean_fuels":["ammonia","biofuel","hydrogen","methanol"],"example_data":true,"imo":1234567,"period_index":11,"port":"Busan","schema":"busan-port-bunkering-supply/v1","supplies":[{"fuel_type":"VLSFO","tonnes":"4000"},{"fuel_type":"LNG","tonnes":"2228"},{"fuel_type":"methanol","tonnes":"93772"}],"vessel_name":"BUSAN DEMO"}
```

```
a0ed3cc4ba7750216cf2e4e38dd02a124e7243f219e3b2edc3a7bd0149548033
```

`fixtures/bunkering/share-miss-period-1.json` is the same document with `period_index` 1. Its commitment is still `db9bc9776de191b6789c0916cacb74c7ba250a6598867be9c18f71b7b69daa3d`. `npm run demo` no longer submits it.

The screen's percent on the miss path is the bunkering non-clean share **6.228%** (`6_228_000`). The coupon steps to 525 bp, from the quarter after the observation quarter. Scale constant: `1_000_000`. These percents are the bunkering share. They are not a gCO2/DWT-nm figure relabeled as percent.

`fixtures/auditor/tampered.json` is the met document with VLSFO tonnes `2001`. Its commitment does not match:

```
678e261add75b9a1ef612035ff7507f6acd8064bb935210874a99463b62d5fec
```

### Verifier-test vectors

Voyage files with no `schema` key still go through `compute_cii`. The commitments below are the verifier-test vectors (`MET_COMMITMENT_HEX` / `MISS_COMMITMENT_HEX`). They are not the bunkering preimage above. The screen's percent stays the bunkering share. A submit path may still hash one of these voyage files; the verifier tests lock these hashes either way. Voyage files are still checked as a 7-digit IMO check digit, which `1234567` satisfies.

Met voyage, `fixtures/dcs/container-met.json`:

```json
{"capacity_dwt":100000,"distance_nm":10000,"fuels":[{"cf_tco2_per_t":"3.114","tonnes":"1000","type":"HFO"}],"imo":1234567,"period_index":0,"ship_type":"container","vessel_name":"BUSAN DEMO"}
```

`SHA-256(preimage || salt)` =

```
3dcaa9a655dbf97e34fedb0f8b7eb58274641f1586fb690b8c53ab421757c43b
```

Miss voyage is the same document with `"tonnes":"2000"` (`fixtures/dcs/container-miss.json`). Commitment:

```
4dfeb54ed7c81516a341f20883fbce3092822d26ed245c26735bed9e28db7870
```

The formula `compute_cii` applies:

```
sum(tonnes * cf) * 1_000_000 / (capacity_dwt * distance_nm)
```

HFO `cf = 3.114`. That formula yields **3.114** gCO2/DWT-nm (`attained_scaled = 3_114_000`) and **6.228** gCO2/DWT-nm (`6_228_000`). Those integers match the bunkering share above. The gCO2 unit belongs to this calculator. The percent on the screen is the bunkering share.

The calculator can fold one ship's attained CII into a fleet figure. That weighting is not the bunkering KPI. The program sees one integer. The bulk fixture is a second calculator file and is not required on stage. The external verifier does the off-chain work.

### Message the ed25519 precompile signs

161 bytes, little-endian integers.

| Offset | Length | Contents |
| --- | --- | --- |
| 0 | 8 | ASCII `SLBKPI_2` |
| 8 | 32 | bond pubkey |
| 40 | 8 | `vessel_imo` u64 |
| 48 | 8 | `period_index` u64 |
| 56 | 8 | `attained_scaled` u64 |
| 64 | 1 | `rating` u8 |
| 65 | 32 | `data_commitment` |
| 97 | 64 | `channel_signature` |

The domain prefix stops a signature over this layout from being replayed into another program. The bond pubkey and the period index stop replay onto another bond or another year.

The message has no revision or nonce, so every signature a verifier makes for one bond and period stays valid. Inside a period the program handles that with the `payer` rule in `submit_kpi_report`: the first on-time write can be relayed by anyone, and a replacement needs the verifier as the `payer` signer. A third party that resends a superseded report gets `OnTimeReplaceNotVerifier`, and the correction stays. After the deadline the same signature can still be written into the late slot. The crank does not read that slot. A signed revision counter in the message is the follow-on; it changes the layout above.

## ed25519 check

Official behavior: [precompiles](https://solana.com/developers/docs/core/programs/precompiles), [instruction introspection](https://solana.com/developers/docs/core/instructions/instruction-introspection).

The verifier CLI puts two top-level instructions in one transaction:

1. ed25519 verify, over the 161-byte message, with the verifier pubkey and the 64-byte signature living **inside that instruction's data**.
2. `slb_bond::submit_kpi_report` with the same fields.

The instructions-sysvar field on the `#[derive(Accounts)]` struct is an `UncheckedAccount` pinned to the sysvar id. The field's doc comment contains `CHECK`. Without that comment, Anchor 1.2.2's IDL safety check (`CrateContext::safety_checks`, run from `anchor build`) rejects the program. `AccountInfo<'info>` is the wrong substitute: `#[derive(Accounts)]` emits `deprecated_account_info_usage()`, and CI runs `cargo clippy --all-targets -- -D warnings`. `Sysvar<'info, Instructions>` does not compile on Anchor 1.2.2. `Instructions` is the dummy `struct Instructions()` from `solana-instructions-sysvar` 3.0.0: it implements `SysvarId` and does not implement `Sysvar`. Anchor's `Sysvar<'info, T>` also requires `DecodeSysvar`, which on the default `solana-v3` feature is `SysvarSerialize` and bincode-decodes the account (`lang/src/accounts/sysvar.rs` at tag `v1.2.2`). This sysvar is not that encoding. The [introspection docs](https://solana.com/developers/docs/core/instructions/instruction-introspection) say to use the free functions.

```rust
use solana_instructions_sysvar::get_instruction_relative;

/// CHECK: The address constraint pins this to the instructions sysvar.
/// The program does not deserialize the account. It calls
/// `get_instruction_relative(-1, ...)` and checks the previous instruction's
/// program id, signature count, `u16::MAX` indexes, pubkey, and 161-byte message.
#[account(address = solana_instructions_sysvar::id())]
pub ix_sysvar: UncheckedAccount<'info>,

let prev = get_instruction_relative(-1, &ctx.accounts.ix_sysvar.to_account_info())?;
```

`programs/slb_bond/Cargo.toml` depends on `solana-instructions-sysvar = "3.0.0"` directly. That is the crate Anchor 1.2.2's default `solana-v3` feature uses (`solana-instructions-sysvar-v3` in the workspace `Cargo.toml`). `anchor_lang::solana_program::sysvar::instructions` at tag `v1.2.2` re-exports `BorrowedInstruction` and `BorrowedAccountMeta` only, not `get_instruction_relative`. Crate 4.0.0 belongs to Anchor's `solana-v4` feature; this program leaves that feature off. `get_instruction_relative` returns `UnsupportedSysvar` when the account id is wrong. The `address` constraint rejects a substituted account before the handler. Inner CPIs are invisible to this sysvar, which is fine: the precompile has to be top-level anyway. The id is `Sysvar1nstructions1111111111111111111111111`.

Check, in order:

1. Load the instruction at `current_index - 1` with `get_instruction_relative(-1, ...)`.
2. Its program id is `Ed25519SigVerify111111111111111111111111111`.
3. First byte (signature count) is `1`.
4. Parse the 14-byte `Ed25519SignatureOffsets` at byte 2: signature offset, signature instruction index, pubkey offset, pubkey instruction index, message offset, message length, message instruction index.
5. All three instruction indexes are `u16::MAX`, meaning the bytes sit in the precompile instruction itself. An index that points at another instruction in the transaction is rejected. This is the substitution bug: a real ed25519 instruction over an attacker's own key would otherwise satisfy a "some ed25519 instruction ran" check.
6. Message length is 161. Signature length is 64.
7. The 32 pubkey bytes equal `verifier_record.verifier`, and that record is active for this bond.
8. The 161 message bytes equal the buffer built from the instruction arguments and `bond.key()`.
9. Copy the 64 signature bytes into `on_time_signature` or `late_signature`.

The program does not verify the ed25519 math itself. If the signature is wrong, the precompile fails the transaction before `slb_bond` runs. The program's job is to bind the pubkey and the message to this bond.

Build the precompile instruction with the SDK helper (`solana_ed25519_program::new_ed25519_instruction` or the web3.js equivalent) so the offsets are well-formed, then still parse them on-chain rather than assuming a fixed layout.

## Off-chain CII calculator

Voyage files with no `schema` key still go through this calculator. It produces the demo integers from the DCS fixtures. The bond KPI label is the bunkering share described under [Story labels](#story-labels-4-dec-2026). The program never reads this calculator. A `busan-port-bunkering-supply/v1` file does not use this section.

The plugin implements the IMO formulas as a **reference calculator**. The bond target is a separate integer. The tool's JSON labels regulatory fields `regulatory_reference: true` so a caller can see they are not the KPI.

| Piece | Source | MVP behavior |
| --- | --- | --- |
| G1 attained | MEPC.352(78) | `sum(FC_j * CF_j) / (Capacity * Distance)`, then × 10^6 to get gCO2 per capacity-unit per nm. FC in tonnes. |
| Capacity | MEPC.352(78) | DWT for the demo types (container, bulk). GT for ro-ro and cruise passenger; those types are accepted by the calculator and rejected by `initialize_bond` until a later bond needs them. Bulk carriers at or above 279,000 DWT use capacity 279,000 in the reference line. |
| CF | MEPC.308(73) | HFO 3.114, MDO/MGO 3.206, LFO 3.151, LNG 2.750, methanol 1.375. Stored as decimal strings. |
| G2 reference line | [MEPC.353(78)](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MEPCDocuments/MEPC.353(78).pdf) | `a * Capacity^(-c)`. Container: `a = 1984`, `c = 0.489`, capacity DWT. Bulk: `a = 4745`, `c = 0.622`, capacity DWT. |
| G4 rating bands | [MEPC.354(78)](https://media.liscr.com/marketing/liscr/media/liscr/online%20library/maritime/res%20mepc.354(78)%20-%202022%20guidelines%20on%20the%20operational%20carbon%20intensity%20rating%20of%20ships%20(cii%20rating%20guidelines,%20g4).pdf) | The published table is already `exp(d)`. Container multipliers 0.83, 0.94, 1.07, 1.19. Bulk 0.86, 0.94, 1.06, 1.18. A letter is a reference output. The bond ignores it. |
| G3 reduction factors Z | MEPC.338(76), updated for later years by MEPC.400(83) | 2023–2026: 5, 7, 9, 11%. 2027–2030: 13.625, 16.25, 18.875, 21.5%. Required CII = reference × (1 − Z/100). Copied into `fixtures/cii/params.json` with the resolution id next to the table when issue 5 lands. The bond program never reads this file. |
| G5 corrections | MEPC.355(78) (corrections guidelines, the v2 generation) | Not applied. Output field `corrections: "none"`. Fixtures are already the uncorrected activity the demo wants to hash. |

For the sample container ship (100,000 DWT), the G2 reference is about **7.121 gCO2/DWT-nm**, and the 2026 required CII (Z = 11%) is about **6.338**. That regulatory line is not the bond target. The program stores `5_000_000` because init was given `5_000_000`, and the screen labels it **5.000%**.

ClassNK's June 2023 slide deck reproduces the same container and bulk coefficients and is a readable cross-check: [CII_en.pdf](https://www.classnk.or.jp/hp/pdf/activities/statutory/seemp/CII_en.pdf). If a coefficient and the IMO PDF disagree, the IMO PDF wins.

## Plugin

`plugin/server.py` speaks MCP over stdio using the Python 3 standard library only (no `pip install` in CI).

`plugin/plugin.json`:

```json
{
  "name": "slb-cii",
  "version": "0.1.0",
  "transport": "stdio",
  "command": "python3",
  "args": ["plugin/server.py"]
}
```

Skills, each a `plugin/skills/<name>/SKILL.md` that tells an agent when to call which tool:

| Skill | Calls |
| --- | --- |
| `cii-calculation` | `compute_cii`, `get_cii_params` |
| `slb-kpi-attestation` | Points at `services/verifier` for the commitment and the signature. `make_commitment` is not implemented |
| `thetis-mrv-lookup` | `thetis_lookup`, `thetis_search` |

Tools:

| Tool | Input | Output |
| --- | --- | --- |
| `compute_cii` | ship type, capacity, distance_nm, fuel lines `{type, tonnes}` and an optional `cf_tco2_per_t` that is checked against MEPC.308(73) and then projected away | `attained_g`, `attained_scaled`, and a `regulatory` object (reference, required, rating, year, `regulatory_reference: true`, `corrections: "none"`) |
| `get_cii_params` | ship type | the rows from `fixtures/cii/params.json` |
| `thetis_lookup` | IMO, optional `year` | one cached row (keys below). Decimal quantities are strings. `legal_kpi_source: false`. No CII field. |
| `thetis_search` | name substring; optional `year`, `ship_type`, `limit` | `{legal_kpi_source: false, total, limit, ships, caveats}`. `ships` is the lookup row. `total` is the match count before `limit`. |
| `make_commitment` | canonical JSON string, salt hex | commitment hex, using the rule above |
| `ais_distance` | any | error `DEFERRED` |

`tools/call` returns a JSON-RPC **result**, never a JSON-RPC `error` object, for both success and failure. `content[0].text` is `structuredContent` encoded with `json.dumps(..., separators=(",", ":"))`.

Success (`compute_cii`, `get_cii_params`, `thetis_lookup`, `thetis_search`) is `isError: false`. `structuredContent` is the payload. `content[0].text` is that object as compact JSON.

A tool failure is:

| Field | Value |
| --- | --- |
| `isError` | `true` |
| `structuredContent` | `{error, tool, message}` |
| `content[0]` | `{"type": "text", "text": <compact JSON of that object>}` |

On a failure the compact JSON keeps the keys in the order `error`, `tool`, `message`, with no whitespace. Callers branch on `structuredContent.error`. `message` is not the same string for every code.

`compute_cii` and `get_cii_params` are live (issue 5, GitHub #11, and the #25 follow-up). `thetis_lookup` and `thetis_search` are live (issue 6, GitHub #12). `make_commitment` is the only tool that still returns `NOT_IMPLEMENTED`, with `message` `not implemented`:

```json
{"error":"NOT_IMPLEMENTED","tool":"make_commitment","message":"not implemented"}
```

`ais_distance` keeps this envelope, with `error` and `message` both `DEFERRED`:

```json
{"error":"DEFERRED","tool":"ais_distance","message":"DEFERRED"}
```

`inputSchema.required`, in order: `compute_cii` is `ship_type`, `capacity`, `distance_nm`, `fuels`; `get_cii_params` is `ship_type`; `thetis_lookup` is `imo`; `thetis_search` is `name`; `make_commitment` is `canonical_json`, `salt_hex`. `ais_distance` has no required keys and accepts any arguments. Optional THETIS fields are additive: `year` (2018–2030) on both tools, and `ship_type` plus `limit` (integer 1–100, default 20) on `thetis_search`.

A `thetis_lookup` row, and each object in `thetis_search.ships`, has these keys: `imo`, `name`, `ship_type`, `year`, `fuel_tonnes`, `co2_tonnes`, `time_at_sea_hours`, `co2_per_distance_kg_per_nm`, `transport_work`, `derived_distance_nm`, `verifier`, `source_url`, `legal_kpi_source`, `caveats`. `transport_work` has `co2_per_mass_g_per_t_nm`, `co2_per_volume_g_per_m3_nm`, `co2_per_dwt_carried_g_per_dwt_nm`, `co2_per_pax_g_per_pax_nm`, and `co2_per_freight_g_per_t_nm`. `fuel_tonnes`, `co2_tonnes`, `time_at_sea_hours`, `co2_per_distance_kg_per_nm`, the transport-work intensities, and `derived_distance_nm` are decimal strings, or null when the workbook cell is missing or not numeric. `legal_kpi_source` is false. There is no CII, AER, or rating key.

`derived_distance_nm` is total CO2 in tonnes times 1000, divided by CO2 per distance in kg per nautical mile, rounded half up to 6 decimal places, with trailing zeros removed. It is null when CO2 per distance is missing or not numeric.

`caveats` is on every row. The four strings always present are `public cross-check, this source has no CII.`, `EU MRV scope is not IMO DCS. This row is not the bond KPI.`, `The workbook has no fuel-type split and no deadweight or gross tonnage, so compute_cii is not applied.`, and `derived_distance_nm is total CO2 in tonnes times 1000, divided by CO2 per distance in kg per nautical mile. It is not an IMO DCS distance.` When `derived_distance_nm` is null, a fifth sentence is `CO2 per distance is missing or not numeric, so distance was not derived.`

`thetis_search` returns `{legal_kpi_source: false, total, limit, ships, caveats}`. `total` is the match count before `limit`. Its `caveats` are `public cross-check, this source has no CII.` and `EU MRV scope is not IMO DCS. These rows are not the bond KPI.`

`INVALID_INPUT` names the field. Lookup of a valid IMO that is not in the cache, including the synthetic demo IMO 1234567, is `NOT_FOUND`. A search with no matches is a success (`isError: false`) with `ships: []` and `total: 0`.

THETIS runtime reads the JSON cache, not the XLSX. Issue 6 records the workbook vintage and the export command in `fixtures/thetis/SOURCE.md`. The public page is [THETIS-MRV emission reports](https://mrv.emsa.europa.eu/#public/emission-report). The workbook has no fuel-type split and no DWT or GT, so these tools do not call `compute_cii`.

MarinaNet: `fixtures/marinanet/mock.json` plus a paragraph in the architecture (this section). No tool in the MVP list, no socket.

## Frontend

Vite, React, TypeScript. Wallet-adapter is unnecessary for the local demo.

- Read-only panels use the local validator RPC and poll every 2 seconds.
- The large figure is `Bond.current_rate_bps`, with the mint extension's `current_rate` beside it. They match after a confirmed crank.
- A secondary line shows Token-2022's idea of a UI amount and a sentence that this is continuous compounding on the raw balance, not a cash coupon. Formula, from the interest-bearing source: scale by `exp(rate_bps / 10_000 * seconds / 31_556_736)`. At 500 bp for one year that is about ×1.0513. Over a three-minute demo the balance does not visibly move, which is why the bp figure is the headline.
- The page runs the 20-quarter schedule in seven steps: **발행**, **1~11분기 이자**, **KPI 보고**, **감사**, **KPI 확정**, **12~20분기 이자**, **만기 상환**. The two coupon steps crank, pay, and open the quarters that test nothing, each with a window that is already over. Only the observation quarter has a live window, 20 seconds on the page (`DEMO_WINDOW_SECONDS` in `frontend/src/chain.ts`). The click-by-click script is [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md).
- The cash leg is shown per quarter: the coupons paid, grouped by rate, and the principal. **만기 상환** sends `fund_principal` and `redeem_principal`, signed by the demo admin and the demo investor, and enables once the Clock sysvar reaches `maturity_ts` and no coupon is due. The page sets the maturity 60 seconds after the settlement is opened (`DEMO_MATURITY_SECONDS`).
- Buttons for the scripted actions (submit met, submit miss, crank) call the verifier CLI's library functions with the demo keypairs. The crank button enables when the Clock sysvar is past `report_deadline`.
- Copy is Korean for the bond title and the step-up sentence, English for pubkeys, bp, and the supply-series ID.

## Services

`services/verifier` commands:

| Command | Behavior |
| --- | --- |
| `commit --fixture <file> --salt <hex>` | print canonical JSON and commitment |
| `sign --fixture <file> --salt <hex> --rating <A-E> --bond <pubkey> [--attained-scaled <u64>] [--allow-mismatch] [--period <u64>] [--clean-fuels <csv>] [--keypair <file>] --channel-signature <hex|base58>` | print the 161-byte message and the signature. On a voyage, `attained_scaled` comes from `compute_cii` unless `--attained-scaled` is set. On a bunkering-supply document, it is the non-clean-fuel share. |
| `submit --fixture <file> --salt <hex> --rating <A-E> --bond <pubkey> [--attained-scaled <u64>] [--allow-mismatch] [--period <u64>] [--clean-fuels <csv>] [--keypair <file>] [--url <rpc>] [--payer <file>] [--idl <file>] [--channel-url <gateway>]` | write the disclosure memo to the private channel, wait until the gateway reports it, then build `[ed25519 ix, submit_kpi_report]` and send. The gateway is `--channel-url` or `SLB_CHANNEL_URL`. If the channel does not report the memo, nothing is sent to L1. The output adds `on_time_channel_signature` or `late_channel_signature`, in base58. The output names the slot the program wrote: `on_time_*` at or before `report_deadline`, `late_*` after it, with a line on stderr that the crank does not read the late slot. Both exit 0 |
| `audit --bond <pubkey> --period <u64> [--slot <on-time\|late>] [--url <rpc>] [--idl <file>] [--channel-url <gateway>]` | read one `KpiReport` slot, fetch the disclosure it names from the private channel, and print each check. Exits non-zero on any mismatch. With no `--slot` it reads the on-time slot when that is filled and the late slot otherwise. The token for an auth-enabled gateway is `SLB_CHANNEL_TOKEN` |
| `verify-local --pubkey <base58> --message <hex> --signature <hex>` | check that signature against that pubkey and that exact message. It does not rebuild the message from a fixture. A wrong pubkey, a tampered message, or any other mismatch exits non-zero. The chain does its own check |

`--period`, when set, replaces `period_index` on a copy of the fixture before the commitment is hashed, and writes that same index into the 161-byte message. The fixture file on disk is left as it is.

`capacity_unit` on a voyage file is the string `DWT` or `GT` (the bond account's field is a separate `u8`, `0` for DWT, and init rejects anything else). When the string is omitted, `capacity_dwt` means DWT and `capacity_gt` means GT. It has to match the ship type in MEPC.352(78): container and bulk use DWT. A fuel line may include `cf_tco2_per_t`. `compute_cii` projects the line to `{type, tonnes}` and refuses a factor that disagrees with MEPC.308(73).

`sign` and `submit` call `compute_cii` on that projected input. With no `--attained-scaled`, the met fixture signs `3114000` and the miss fixture signs `6228000`. An override that disagrees is refused unless `--allow-mismatch` is passed. The demo does not pass that flag.

### Busan port bunkering supply

A fixture whose top-level `schema` is `busan-port-bunkering-supply/v1` is not a voyage. `commit`, `sign`, and `submit` accept it as a second input. Voyage files have no `schema` key, and their flags and outputs are unchanged. `--clean-fuels` on a voyage fixture is an error. The `SLBKPI_2` message layout and the ed25519 signature rules are the same either way. The program and the IDL do not grow a bunkering account or instruction. Lower is better: the crank still sets Met when `attained <= target`.

The attained value is the non-clean-fuel share in percent, times `1_000_000`, rounded half away from zero. That is the same scale constant as attained CII (`CII_SCALE`). 95% is `attained_scaled = 95000000`. A line is entirely clean or entirely not. Lines of the same type are summed. A total of zero tonnes is an error. The issuer who wants this KPI sets `target_scaled` to the target percent times `1_000_000`. The demo target `5000000` is 5.000% non-clean share (demo target).

`clean_fuels` is the set of fuel types counted as clean. It is data, not a branch in the formula. LNG is a known type and is not in the default. LNG stays out of the default by decision (2026-12-04, #86). The default, used only when the file omits `clean_fuels`, is `ammonia, biofuel, hydrogen, methanol`. Change the set with the file's `clean_fuels` or with `--clean-fuels`. `--clean-fuels` replaces that whole set. It does not add one name. `commit` does not take the flag. The hashed document always states `clean_fuels`: when the file omits it, `commit`, `sign`, and `submit` write the default set into the hashed copy, so the commitment covers the set that produced the share. On `sign` and `submit`, the flag rewrites `clean_fuels` on the hashed copy to the canonical names, sorted lexicographically. The file on disk is left alone. Without the flag, `sign` hashes the same bytes as `commit`. An override that disagrees with the share is refused unless `--allow-mismatch`. `--rating` is still required. The share does not produce an A–E letter.

`fixtures/bunkering/busan-supply.example.json` is example data, not a Busan Port Authority statistic. Under the default set its share is 95% (`95000000`): 700 t VLSFO, 200 t MGO, and 50 t LNG are non-clean, and 50 t methanol is clean.

Closed object. Unknown keys are rejected.

| Key | Required | Rule |
| --- | --- | --- |
| `schema` | yes | the string `busan-port-bunkering-supply/v1` |
| `port` | yes | the string `Busan` |
| `imo` | yes | 7-digit IMO with the same check digit as a voyage |
| `period_index` | yes | non-negative safe integer |
| `supplies` | yes | non-empty list of `{fuel_type, tonnes}`. `tonnes` is a decimal string `[0-9]+(\.[0-9]+)?`. No other line keys. |
| `vessel_name` | no | string |
| `clean_fuels` | no | list of known fuel types. Omitted means the default set. `[]` means nothing is clean. Duplicates are rejected. Array order is part of the hash when the flag is not used. |
| `example_data` | no | boolean label. The share does not read it. The example file sets `true`. |

Canonical fuel names: `HFO`, `LFO`, `VLSFO`, `ULSFO`, `MDO`, `MGO`, `LNG`, `LPG`, `methanol`, `biofuel`, `ammonia`, `hydrogen`. Matching ignores case and drops spaces, hyphens, and underscores. Aliases: HSFO and heavy fuel oil → HFO; light fuel oil → LFO; LSFO and very low sulphur/sulfur fuel oil → VLSFO; ultra low sulphur/sulfur fuel oil → ULSFO; marine diesel oil → MDO; LSMGO and marine gas oil → MGO; liquefied natural gas → LNG; liquefied petroleum gas → LPG; MeOH → methanol; NH3 → ammonia; H2 → hydrogen. Any other string, including `biodiesel`, is an unknown fuel type and is rejected. A supply line keeps the spelling from the file. The clean set is compared on the canonical name.

```bash
verifier commit --fixture fixtures/bunkering/busan-supply.example.json --salt <64 hex chars>
verifier sign --fixture fixtures/bunkering/busan-supply.example.json --salt <64 hex chars> --rating A --bond <pubkey>
verifier sign --fixture fixtures/bunkering/busan-supply.example.json --salt <64 hex chars> --rating A --bond <pubkey> --clean-fuels methanol,LNG
verifier submit --fixture fixtures/bunkering/busan-supply.example.json --salt <64 hex chars> --rating A --bond <pubkey>
```

`--clean-fuels methanol,LNG` on the example counts LNG and methanol as clean, so the share is 90% (`90000000`) and the commitment covers `clean_fuels` `["LNG","methanol"]`. `--clean-fuels=` is an empty set, so the share is 100% (`100000000`). `--period` still replaces `period_index` on the copy before the hash.

`fixtures/dcs/container-miss-period-1.json` is the voyage miss document with `period_index` 1. The verifier tests still submit it, on a bond with no schedule. After a met crank on period 0 leaves the coupon at 500, an on-time submit of a `6228000` report and a crank on period 1 step the coupon to 525.

`npm run demo` runs the scheduled bond instead. It calls `set_schedule(0, 20, 4, 11)`, sends `fixtures/bunkering/share-met.json` to period 0 and checks the `NotObservationPeriod` refusal, cranks and pays periods 0 to 10 at 500 bp (outcome NotObserved), opens period 11 with a live window, submits `fixtures/bunkering/share-miss-period-11.json`, audits it from the channel, and cranks it to MissedAboveTarget and 525 bp. Before that crank it shows the audit gate: right after `set_schedule` it sent `set_audit_policy` with two keys made for the run and 3,600-second windows, so the first crank of period 11 is refused with `AuditPending`, the auditor key signs `submit_audit` with a match, and the second crank closes the period. It pays period 11 at 500 bp and periods 12 to 19 at 525 bp, checks that opening period 20 fails with `ScheduleComplete`, and redeems the principal. Both files state `clean_fuels`. The set is `ammonia, biofuel, hydrogen, methanol`, and LNG is excluded. With the demo salt, the submitted file's commitment is `a0ed3cc4ba7750216cf2e4e38dd02a124e7243f219e3b2edc3a7bd0149548033`. The step list and the output are in [DEMO.md](DEMO.md).

`services/keeper crank --bond <pubkey> --period <index> [--bond-id <u64>] [--url <rpc>] [--payer <file>] [--idl <file>]` sends `crank_period`. It reads the deadline from the period account and exits non-zero, naming program error `DeadlineNotReached` (6022), when the clock is not past it. A second crank fails with `PeriodAlreadyClosed` (6023).

## Privacy

On a bond with an audit policy, an observer also learns the auditor's verdict, the figure the auditor recomputed, and the resolver's ruling, each with the key that signed it.

What an observer of the chain learns: the bond exists, the supply-series ID in `vessel_imo`, the period timestamps, the target, the attained integer, the rating letter, who verified it, and whether the crank stepped the rate. That is the disclosure an SLB investor needs.

What they do not learn from the chain: the supply rows or the salt. The hidden preimage is those supply rows, not a distance. The chain also shows the signature of a private-channel transaction, which is a pointer and reveals nothing without channel read access. The demo commits the preimage in `fixtures/` so a judge can recompute the hash. The external verifier writes that package into the private channel, where BPA and the regulator read it with an operator token, and it stays off the public RPC. The pitch admin at BPA is a multisig; this program stores `original_admin` and `current_admin`, and has no multisig account.

Salt secrecy only hides a high-entropy payload. Supply totals are low-entropy, so a short salt guessed from a small range would not hold. The demo salt is published on purpose. The property being demonstrated is the shape (hash on-chain, file off-chain), and the fixture README says the salt is public.

### Private channel disclosure

The supply document and its salt are delivered through a [Solana Private Channel](https://github.com/solana-foundation/solana-private-channels), not handed over by some other route. The facts below were read from that repository at commit `d1953d0` (v1.0.0, 2 Dec 2026). The ones the disclosure depends on were then checked against a running v1.0.0 gateway; see [Checked against a real gateway](#checked-against-a-real-gateway).

| Fact | Where it is stated |
| --- | --- |
| The channel runs Token-2022, ATA, Memo, Withdraw, and DvP Swap. It does not accept a custom program. | `docs/CORE.md` |
| It has no ed25519 precompile. | `docs/CORE.md` |
| It posts no state root to L1. L1 holds the escrow and a withdrawal bitmap. | `docs/ESCROW_PROGRAM.md` |
| A memo-only transaction from a key with no channel account is accepted and costs nothing. The limit is 1,232 bytes. | `docs/CORE.md`, `integration/tests/private-channel/test_sparse_chain.rs` |
| The gateway is Solana-shaped JSON-RPC over HTTP with no WebSocket. `sendTransaction` is base64 only, with no preflight. | `docs/RPC_COMPATIBILITY_ANALYSIS.md` |
| With auth on, `getTransaction` is operator-only. The roles are `user` and `operator`. | `gateway/src/auth.rs`, `auth/README.md` |
| Transactions are stored unencrypted in the operator's Postgres. | `core/src/accounts/types.rs` |
| The release is devnet-only and self-hosted. There is no public gateway. | `CHANGELOG.md`, `docs/DEVNET_QUICKSTART.md` |

So `slb_bond` stays on L1, and the L1 commitment stays: the channel gives L1 nothing to check against.

What moves into the channel is the disclosure. The verifier sends one channel transaction whose fee payer and only signer is the verifier key, with one SPL Memo instruction (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`). The memo is canonical JSON:

```json
{"bond":"<base58>","doc":{...the document the commitment hashes...},"period_index":0,"salt":"<64 hex>","v":"slb-disclosure/1"}
```

The transaction's 64-byte signature is `channel_signature`. The verifier signs it inside `SLBKPI_2`, and `submit_kpi_report` stores it in `on_time_channel_signature` or `late_channel_signature`. The program cannot read the channel. It rejects 64 zero bytes (`ChannelSignatureMissing`, 6028) and stores anything else.

`verifier audit` reads one `KpiReport` slot, asks the gateway for that transaction, and checks it locally:

1. The returned bytes carry the stored signature, and the signature verifies against the transaction's fee payer. A gateway that returns other bytes is caught here.
2. The fee payer is the slot's verifier.
3. The transaction is a single Memo instruction, and the memo names this bond and this period.
4. `SHA-256(canonical doc || salt)` equals the stored commitment.
5. The document yields the stored attained integer, by the same share or CII code `sign` uses.

Limits:

- Access control, not encryption. Whoever operates the channel reads every memo.
- The operator role is all or nothing. A reader who can fetch this transaction can fetch every transaction in the channel. There is no auditor role.
- A document has to fit one memo. `buildDisclosureTransaction` refuses a transaction over 1,232 bytes. The demo documents are about 500 bytes of memo.
- The channel operator can prune history. The commitment on L1 still binds a copy delivered some other way.
- The gateway token is read from `SLB_CHANNEL_TOKEN`. It is never a flag and is not printed.
- A channel transaction cannot be withdrawn. `submit` simulates the report on L1 with a placeholder channel signature first, so a report the program would reject writes nothing to the channel. A report that passes the simulation and then fails to land still leaves its memo behind.
- `KpiReport` grew by 128 bytes and there is no migration. A report account written by a build before this layout cannot be read by this one. Start from a fresh validator, or from a bond with no reports.
- The page needs a gateway to submit. The Vite dev server (`npm run stage`) mounts the stub at `/channel`. A production build has no middleware: with no `VITE_CHANNEL_URL` it runs the same `ChannelStub` in the browser and the page labels it as a stand-in. `vite preview` is that production build, so it uses the in-browser stub too. Set `VITE_CHANNEL_URL` to post to a real gateway; `npm run stage:spc` does that. The real gateway answers browsers from any origin.

`services/channel-stub` is an in-memory fake of the gateway: `getLatestBlockhash`, `sendTransaction` (Memo only, base64, dropped without an error when the signature or blockhash is bad), `getSignatureStatuses`, and `getTransaction` (operator token required when tokens are configured). Tests, `npm run demo`, the Vite dev server, and the static demo page (in the browser) use it. It is not the channel.

### Checked against a real gateway

`npm run spc -- up` (`scripts/spc-local.ts`) starts Solana Private Channels v1.0.0 on this machine from the image the project publishes (`ghcr.io/solana-foundation/private-channel-app:v1.0.0`, linux/amd64): two Postgres, the write node, the read node, the gateway, and the auth service, with auth on. It starts no validator, indexer, operator, or monitoring. The channel runs a memo-only transaction with no L1 behind it. The gateway is published on `127.0.0.1:38899` only. Every secret is random, made on `up`, kept under `target/spc-local` (git-ignored), and deleted by `npm run spc -- down`. The operator token comes from the stack's own auth service: a login registered there and promoted with the project's `auth-admin set-role`.

Run on 7 Dec 2026 against that gateway, with the client and the stub unchanged:

| What | How | Result |
| --- | --- | --- |
| A memo from a key the channel has never seen, sent with no token | `tests/private_channel_spc.ts` | Accepted, finalized, read back byte for byte |
| `getTransaction` with no token, a `user` token, a tampered token, an `operator` token | same | 401 / -32001, 403 / -32003, 401 / -32001, served |
| A transaction whose signature does not verify | same | Never lands, no error |
| `verifier submit` then `verifier audit` with the report on a local validator | same | Report names the channel transaction, audit prints `result: match` |
| `npm run demo -- --channel-url http://127.0.0.1:38899` | whole met-then-miss run | Both periods audited from the channel, 500 then 525 bp |
| The page, in headless Chrome, started by `npm run stage:spc` | 로컬 데모 시작, 달성 제출, 채널에서 불러오기, 해시 확인 | Refused without a token, loaded with the operator token, 일치 |

The `npm run demo` row and the page row are the two-period build of that date. The 20-quarter runner and page have not been run against the gateway.

`tests/private_channel_spc.ts` is skipped unless `SLB_SPC_URL` names a gateway, so `npm test` and CI stay on the stub. To run it: `npm run spc -- up`, then `SLB_SPC_URL=http://127.0.0.1:38899 NO_DNA=1 anchor test --validator legacy`. Plain `npm test` starts no validator, and the submit-and-audit half needs one.

Not checked: the escrow, deposits and withdrawals (the disclosure uses none), a gateway on another machine, and a stack built from source. The stack is not on devnet; nobody hosts a public gateway.

### Confidential Balances — follow-on, no-go for 1–15 Dec

**Verdict: do not put `ConfidentialTransferMint` on the demo mint. Do not schedule the stretch before demo day.**

What is true, verified 30 Nov 2026:

- The three extensions are allowed together. Token-2022 `program@v12.0.0`, `ExtensionType::check_for_invalid_mint_extension_combinations`, returns `InvalidExtensionCombination` for `ScaledUiAmount` together with `InterestBearingConfig`, for a bad transfer-fee / confidential-fee pairing, for `ConfidentialMintBurn` without confidential transfer, and for `NonTransferable` plus confidential transfer without confidential mint-burn. `DefaultAccountState`, `InterestBearingConfig`, and `ConfidentialTransferMint` are outside that list. The same list is the [extensions overview](https://solana.com/developers/docs/tokens/extensions).
- Clusters currently run it. The Token-2022 [project status](https://www.solana-program.com/docs/token-2022/status) says: "All clusters have the latest Token-2022 program deployed, including confidential transfer functionality." Confidential transfers depend on the ZK ElGamal Proof program, id `ZkE1Gama1Proof11111111111111111111111111111`.
- They were off, and they came back. Anza's [25 Jun 2025 post-mortem](https://solana.com/news/post-mortem-june-25-2025): a Fiat–Shamir bug in the proof program, Token-2022 redeployed without confidential transfers on 11 Jun 2025, feature gate disabling the proof program at the start of epoch 805 on 19 Jun 2025. Re-enable is recorded by [token-2022 issue 657](https://github.com/solana-program/token-2022/issues/657) (devnet/testnet in Apr–May 2026, "live on mainnet" comment on 29 Jun 2026) and by the [Solana docs commit of 17 Jun 2026](https://github.com/solana-foundation/solana-com/commit/7fd945a43accd01a78d7604263cada3a369dd4cc) that removed the "temporarily disabled" notices because program v11 was live. The status page confirms the present state and does not print the June 2026 date; the date comes from those two records.
- A mint has to be created with the extension. `ConfidentialTransferInstruction::InitializeMint` runs before the base mint init, like every other mint extension. There is no later "add confidential transfer" instruction. The auditor ElGamal key is `ConfidentialTransferMint.auditor_elgamal_pubkey`, set in that init ([create-mint guide](https://solana.com/developers/docs/tokens/extensions/confidential-transfer/create-mint)). It can decrypt transfer amounts. It does not decrypt the CII file; the CII file is the salted hash above.
- Client proofs, per the [integration guide](https://solana.com/developers/docs/tokens/extensions/confidential-transfer/integration-guide) and the [transfer guide](https://solana.com/docs/tokens/extensions/confidential-transfer/transfer-tokens): equality (`CiphertextCommitmentEqualityProofData`), ciphertext validity (`BatchedGroupedCiphertext3HandlesValidityProofData`), and range (`BatchedRangeProofU128Data`). JavaScript: `@solana/zk-sdk` and `getConfidentialTransferInstructionPlan` from `@solana-program/token-2022/confidential`. Rust: `spl-token-confidential-transfer-proof-generation` and `solana-zk-sdk`. Proofs usually go into context-state accounts because of transaction size.
- The stock local validator cannot run the flow. Solana's own create-mint and withdraw guides say the Token-2022 binary bundled with `solana-test-validator` is built without confidential-transfer support, and `Deposit` fails with `InvalidInstructionData`. Devnet and mainnet are the clusters that match the status page.
- Interest display and confidential balances are different ledgers. `InterestBearingConfig::amount_to_ui_amount` scales the token account's public `amount`. A confidential deposit moves units out of that public amount into ElGamal ciphertexts. The coupon figure this demo shows would stop tracking units that sit in the confidential balance.

Follow-on shape, when someone picks it up after 15 Dec: a **new** mint on devnet, created with `ConfidentialTransferMint` (auditor key generated on a machine that is not the demo key), plus `DefaultAccountState` and `InterestBearingConfig` if that experiment still wants them. Tests run against devnet or a validator that cloned the cluster's Token-2022 and has the proof program enabled. The MVP bond mint is left as it is.

The status page also says the Token-2022 deployment stays upgradeable until audits are complete and the program has been stable for six months. That is acceptable for a follow-on experiment and it is another reason the hackathon demo does not depend on it.

### Groth16, later

`sol_alt_bn128_group_op` is the BN254 syscall (G1 add, G1 scalar mul, pairing), feature-gated and activated ([syscall reference](https://solana.com/developers/docs/core/programs/syscall-reference), [SIMD 0129](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0129-alt-bn128-simplified-error-code.md)). A future proof that the attained integer is the one in the commitment could verify there. It needs a circuit and a setup. It is out of this repo's hackathon scope.

Arcium's encrypted SPL work is too early to build on, and Elusiv has shut down. Neither is an interface in this design.

## Repo layout

```
programs/slb_bond/
  src/lib.rs
  src/state.rs          Bond, Period, KpiReport, VerifierRecord, KycRecord, Settlement, CouponPayment, Audit
  src/period.rs         deadline test, outcome of a report, outcome under an audit policy
  src/settlement.rs     coupon and principal amounts, integer math
  src/message.rs        161-byte encoder, shared by submit
  src/instructions/     one file per instruction
Anchor.toml
Cargo.toml              workspace, versions pinned as in PLAN.md
services/verifier/      TypeScript CLI, message.ts is the only TS encoder, channel.ts the channel client
services/channel-stub/  in-memory fake of the channel gateway
services/keeper/        crank CLI
frontend/               Vite + React
plugin/
  plugin.json
  server.py
  skills/cii-calculation/SKILL.md
  skills/slb-kpi-attestation/SKILL.md
  skills/thetis-mrv-lookup/SKILL.md
fixtures/
  cii/params.json
  dcs/container-met.json
  dcs/container-miss.json
  dcs/container-miss-period-1.json
  dcs/bulk-carrier.json
  bunkering/busan-supply.example.json   example data, not a port statistic
  kpi/message-vector.json
  thetis/snapshot.json
  thetis/SOURCE.md
  marinanet/mock.json
  keys/verifier.json    demo key, see keys/README.md
  profiles/annual.json  calendar-year arguments, documentation only
tests/
  slb_bond.ts           Anchor localnet tests
  plugin/               unittest for CII and commitment
docs/
  PLAN.md
  ARCHITECTURE.md
  ISSUES.md
.github/workflows/ci.yml
```

`tests/codec` does not get a second copy of the message layout. Anchor tests import `services/verifier/src/message.ts`.

## CI

Workflow `.github/workflows/ci.yml`, Ubuntu, on push and pull request. Toolchain install matches [PLAN.md](PLAN.md#toolchain-to-pin): AVM Anchor 1.2.2, which resolves Solana CLI 4.1.2 and platform-tools v1.57.

| Step | Command | Notes |
| --- | --- | --- |
| Build | `anchor build` | |
| Format | `cargo fmt --all -- --check` | |
| Lint | `cargo clippy --all-targets -- -D warnings` | |
| Program tests | `NO_DNA=1 anchor test` | Local validator. Deadlines are timestamps, so the job does not sleep through 150 seconds and does not warp slots. |
| Frontend | `npm ci && npm run lint && npm run build` in `frontend/` | Issue 1 commits a stub package so this is green before the UI exists. |
| Audit | `cargo audit` | Fail on direct-dependency advisories. |
| Plugin | `python3 -m unittest discover -s tests/plugin` | Added with issue 5. No pip step. |

## Verified Solana constraints

Checked 30 Nov 2026.

### 1. Interest-bearing rate authority as a PDA

Token-2022 `program@v12.0.0`:

- Instruction enum and accounts: [`interface/.../interest_bearing_mint/instruction.rs`](https://github.com/solana-program/token-2022/blob/program%40v12.0.0/interface/src/extension/interest_bearing_mint/instruction.rs). `UpdateRate` accounts are the writable mint and the rate authority as a signer. Data is `BasisPoints`.
- `BasisPoints` is `I16`. [`mod.rs`](https://github.com/solana-program/token-2022/blob/program%40v12.0.0/interface/src/extension/interest_bearing_mint/mod.rs). 500 and 525 fit. The maximum magnitude is 32767 bp. The source comment states the rate compounds continuously, so APY is higher than the nominal rate, and `amount_to_ui_amount` scales the public token amount. No tokens are minted. The [interest-bearing guide](https://solana.com/developers/docs/tokens/extensions/interest-bearing-tokens) says the same thing in prose.
- Processor: [`processor.rs`](https://github.com/solana-program/token-2022/blob/program%40v12.0.0/program/src/extension/interest_bearing_mint/processor.rs). `process_update_rate` loads `extension.rate_authority` and calls `Processor::validate_owner`. On a non-multisig authority, `validate_owner` requires `is_signer` ([`processor.rs` on main](https://github.com/solana-program/token-2022/blob/main/program/src/processor.rs); the multisig branch is only for a token-owned account of `PodMultisig` size, and PR 1005's tokenkeg relaxation landed before the v12 tag). A program-owned bond PDA with `invoke_signed` satisfies the signer branch.
- There is no third interest-bearing instruction in v12. The struct comment mentions setting the authority; the enum does not implement it. Set the PDA in `Initialize`. Passing `None` makes the rate immutable, which we do not want.
- Anchor 1.2.2 helper: [`spl/src/token_2022_extensions/interest_bearing_mint.rs` at tag v1.2.2](https://github.com/otter-sec/anchor/blob/v1.2.2/spl/src/token_2022_extensions/interest_bearing_mint.rs). `interest_bearing_mint_update_rate` builds `update_rate(..., &[], rate)` and submits it with `invoke_signed` and `ctx.signer_seeds`. Empty extra signers is the single-signer form, which is the PDA form. Call it with `CpiContext::new_with_signer`.

`UpdateRate` also folds history into `pre_update_average_rate` and moves `last_update_timestamp`. Holders keep their raw balances. The UI amount from that moment forward uses 525 bp.

### 2. Confidential transfer compatibility and status

Covered in [Privacy](#confidential-balances--follow-on-no-go-for-115-dec). Hackathon call: **no-go**. Coexistence on a future mint: **allowed**. Current clusters: **enabled**, per the status page, after the 2025 shutdown and the June 2026 return.

Default frozen state, for the MVP mint: [Default Account State](https://solana.com/docs/tokens/extensions/default-state). Initialize the extension, then initialize the mint with a freeze authority, in one transaction.

### 3. ed25519 pattern

Covered in [ed25519 check](#ed25519-check). Primary pages: [precompiles](https://solana.com/developers/docs/core/programs/precompiles), [instruction introspection](https://solana.com/developers/docs/core/instructions/instruction-introspection).

`Sysvar<'info, Instructions>` does not compile on Anchor 1.2.2. Confirmed from [docs.rs `solana-instructions-sysvar` 3.0.0](https://docs.rs/solana-instructions-sysvar/3.0.0/solana_instructions_sysvar/struct.Instructions.html) (`Instructions` implements `SysvarId` only) and from [`lang/src/accounts/sysvar.rs` at v1.2.2](https://github.com/otter-sec/anchor/blob/v1.2.2/lang/src/accounts/sysvar.rs) (`Sysvar<'info, T>` requires `DecodeSysvar`). The accounts field is `UncheckedAccount` with `address = solana_instructions_sysvar::id()` and a `/// CHECK:` doc comment; `safety_checks` rejects the field without one. `AccountInfo` is deprecated in `#[derive(Accounts)]` and fails `cargo clippy --all-targets -- -D warnings`. The free function is `get_instruction_relative` on crate 3.0.0. [`lang/src/lib.rs` at v1.2.2](https://github.com/otter-sec/anchor/blob/v1.2.2/lang/src/lib.rs) re-exports only `BorrowedInstruction` and `BorrowedAccountMeta` from `solana_program::sysvar::instructions`. The workspace pins `solana-instructions-sysvar` 3.0.0 for the `solana-v3` cohort and 4.0.0 for `solana-v4`. The crank's `kpi_report` field is the other `UncheckedAccount`, and its `/// CHECK:` names the seeds constraint.

Mint length, same tag: `_process_initialize_mint` returns `InvalidAccountData` unless `ExtensionType::try_calculate_account_len::<Mint>(&extension_types)` equals the account length, and `NotRentExempt` when the lamports are short of rent for the account's actual length. For a non-empty extension list, `try_calculate_account_len::<PodMint>` and `::<Mint>` return the same `usize`: [`TlvLenAccumulator::account_len`](https://github.com/solana-program/token-2022/blob/program%40v12.0.0/interface/src/extension/account_len.rs) ignores the base-state type and returns `adjust_len_for_multisig(tlv_len + Account::LEN + 1)`, with `Account::LEN` = 165. It does not add the 82-byte `PodMint` as a separate term. [`adjust_len_for_multisig`](https://github.com/solana-program/token-2022/blob/program%40v12.0.0/interface/src/extension/mod.rs) adds `size_of::<ExtensionType>()` (2) only when that sum equals `Multisig::LEN` (355). An empty list returns `S::SIZE_OF`; this mint's list is not empty. Allocate with `::<PodMint>`. The day-1 test compares `mint.data_len()` to that helper call. [`program/src/processor.rs` at `program@v12.0.0`](https://github.com/solana-program/token-2022/blob/program%40v12.0.0/program/src/processor.rs).

### Toolchain pins

- Anchor 1.2.2 release notes: recommended Solana **4.1.2**, platform-tools **v1.57**, SBPF **v3**. <https://www.anchor-lang.com/docs/updates/release-notes/1-2-2> and the [v1.2.2 changelog](https://github.com/otter-sec/anchor/blob/v1.2.2/CHANGELOG.md).
- Agave `solana-cli` crates.io, checked the same day: stable 4.4.1 (5 Nov 2026), plus a 5.0.0 alpha. We stay on 4.1.2 because that is the version Anchor 1.2.2 tells AVM to use.
- Token-2022 program tag `program@v12.0.0` (28 Oct 2026) is the source we read for instruction behavior. The program crate version inside this repo is the one `anchor-spl` 1.2.2 resolves, locked on day 1, so the CPI types match the helper.
