# Demo runner

One command runs the [demo script](PLAN.md#demo-script-same-code-both-outcomes) on a clean stock `solana-test-validator` from Solana CLI 4.1.2. The issuer on the screen is **BPA** (Busan Port Authority, 부산항만공사). The KPI label is the non-clean-fuel share of Busan port bunkering supply, in **%**, signed by the external verifier. Lower is better. The bond is five years of quarterly coupons: 20 periods, four a year, at **500 bp** a year. The KPI is tested once, in period 11 (quarter 12, the end of year three). The runner takes the miss path: the signed figure is **6.228%**, above the **5.000%** target, so the coupon steps to **525 bp**. Quarter 12 still pays 500 bp, and quarters 13 to 20 pay 525 bp. The met path (**3.114%**, coupon stays 500 bp for all 20 quarters) is not in this runner. The page has it as **달성 제출**. The timed stage script for the judges is [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md).

The runner submits `fixtures/bunkering/share-miss-period-11.json`. It also sends `fixtures/bunkering/share-met.json` to period 0, where the program refuses it. Both are `busan-port-bunkering-supply/v1` example data. The stated clean set (ammonia, biofuel, hydrogen, methanol; LNG excluded) yields attained scaled `6228000` and `3114000`. The screen prints those integers as percent: 6.228% steps to 525 bp, and 3.114% would stay at 500 bp. Voyage files with no `schema` key still go through `compute_cii` and are not this runner's input. `vessel_imo` on the bond is the numeric supply-series ID `1234567`. `capacity_dwt` stays `100000` on the DCS files.

The runner starts `services/channel-stub`, an in-memory fake of a Solana Private Channels gateway, on a free port with an operator token made for that run. The report writes its document and salt there as a memo before the L1 submit, and the runner then audits the period back out of the channel. `--channel-url <gateway>` uses a gateway you run instead, with its token in `SLB_CHANNEL_TOKEN`. The earlier two-period runner was run against a real v1.0.0 gateway on 7 Dec 2026. The 20-quarter flow has not been.

The runner adds no instruction and no account. It calls `initialize_bond`, `set_schedule`, `set_audit_policy`, `add_kyc`, `mint_to_investor`, `open_next_period`, and `submit_audit` with the Anchor client. Reports go through `services/verifier`. Cranks go through `services/keeper`.

The runner also pays the cash leg. It creates a payment mint (0 decimals, a stand-in for a KRW stablecoin), gives the issuer `2000000000`, and calls `init_settlement` with face value `1000000` per unit. After each crank it calls `pay_coupon`, which pays every holder in one instruction. At maturity it calls `fund_principal` and `redeem_principal`. The maturity is one period and one report window after the settlement, plus 20 seconds. Only the observation quarter has a live window. The other 19 quarters are opened with a window that is already over, so each can be cranked and paid at once.

## Prerequisites

Versions are the pins in [REFERENCE.md](REFERENCE.md#toolchain) and [TOOLCHAIN.md](TOOLCHAIN.md):

- Solana CLI **4.1.2** on `PATH` (`solana` and `solana-test-validator`)
- Anchor CLI **1.2.2** on `PATH`, used only when the program binary is missing
- Node.js 22 and `npm ci` at the repo root

Build once so the deploy artifact and the IDL exist:

```bash
anchor build --ignore-keys
```

The runner checks that `solana --version` and `solana-test-validator --version` both contain `4.1.2`. It starts that binary directly. It does not start surfpool.

## Run

From the repo root:

```bash
npm run demo
```

Defaults: period length **150 seconds**, report window **60 seconds**. They apply to the observation quarter only. The report deadline is period end plus the report window. The run waits for that one deadline, about three and a half minutes, plus the time to boot the validator, deploy, and send the other quarters' transactions.

Fast run, the duration CI uses:

```bash
npm run demo -- --period-secs 10 --report-window-secs 5
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--period-secs` | `150` | `period_end - period_start` of the observation quarter, in seconds. Minimum 1. |
| `--report-window-secs` | `60` | `report_deadline - period_end` of the observation quarter, in seconds. Minimum 0. |
| `--channel-url` | none | A Private Channels gateway. Without it the runner starts the in-memory stub. For a real one: `npm run spc -- up`, then `SLB_CHANNEL_TOKEN="$(cat target/spc-local/operator.token)" npm run demo -- --channel-url http://127.0.0.1:38899`. |
| `--rpc-port` | `8899` | JSON RPC port on `127.0.0.1`. The websocket uses the next port. Faucet, gossip, and the dynamic range sit just above that. |

Each step prints one `demo:` line. A mismatch prints the reason on stderr and exits `1`. The runner then stops the validator it started.

It pays with a throwaway key at `target/demo-payer.json` and passes `--url` on every Solana CLI call, so the Solana CLI config's cluster is unused. `--bind-address 127.0.0.1` does not cover the faucet: Agave binds that socket on `0.0.0.0`.

## What it checks

1. Reset ledger at `target/demo-ledger`, genesis SOL to the throwaway payer, and load `target/deploy/slb_bond.so` at `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo` with `solana-test-validator --bpf-program`. No program keypair.
2. Bond id `0`, supply-series ID `1234567` (account field `vessel_imo`), target scaled `5000000` (labeled **5.000%**), base rate `500` bp, step-up `25` bp. The external verifier is `fixtures/keys/verifier.json`. Period 0 tests nothing, so it is created with a window that is already over.
3. `set_schedule` with `total_periods = 20`, `coupons_per_year = 4`, `observation_period = 11`. Then `set_audit_policy` with an auditor key and a resolver key made for this run and two 3,600-second windows. The auditor stands for an accounting firm or a bond pricing agency, and the resolver for the bond trustee. Both are throwaway demo keys, and their addresses change every run.
4. Allowlist a fresh investor and mint `1000` units. The investor account thaws. A second wallet, never allowlisted, gets a token account that the mint's default state freezes at amount 0. `mint_to_investor` for that wallet fails with `AccountNotInitialized`, and the account stays frozen at 0.
5. `init_settlement`. A `redeem_principal` sent right away fails with `NotMatured`.
6. The external verifier CLI sends `fixtures/bunkering/share-met.json` (rating `A`, attained scaled `3114000`) to period 0. The program refuses it with `NotObservationPeriod`.
7. Periods 0 to 10 (quarters 1 to 11), one after the other: the keeper cranks the period, the outcome is NotObserved (`4`), `Bond.current_rate_bps` and the mint extension `current_rate` stay `500`, and `pay_coupon` pays at 500 bp. The admin opens each of periods 1 to 10 with a window that is already over.
8. Admin opens period 11 with the durations above and the same target. This is the only live reporting window.
9. The external verifier CLI submits `fixtures/bunkering/share-miss-period-11.json` with rating `E` and the published demo salt (32 bytes of `0xA5`). The file states the default `clean_fuels`. Attained scaled is `6228000`, shown as **6.228%**. The commitment is `a0ed3cc4ba7750216cf2e4e38dd02a124e7243f219e3b2edc3a7bd0149548033`.
   The runner then runs `verifier audit` for period 11: the memo fetched from the channel is signed by the verifier, names this bond and period, hashes to that commitment, and yields `6228000`.
10. Wait until the Clock sysvar is strictly after the deadline. Keeper cranks period 11, and the crank fails with `AuditPending`: the report is on chain and on time, and no audit of it is. The auditor key then signs `submit_audit` with verdict match and the recomputed figure `6228000`, the result of the channel audit in step 9. Keeper cranks period 11 again. Outcome is MissedAboveTarget (`3`). Both rates are `525`. `stepped_up` is true.
11. `pay_coupon` for period 11 pays at 500 bp. The step applies from the next quarter.
12. Periods 12 to 19 (quarters 13 to 20): opened with a window that is already over, cranked as NotObserved with both rates still `525`, and paid at 525 bp.
13. `open_next_period` for period 20 fails with `ScheduleComplete`.
14. Wait for the maturity second, fund the principal, and the investor redeems.

The cash, with face value `1000000` and `1000` units:

| Periods | Rate | Per unit | Per quarter | Investor cash after the last of them |
| --- | --- | --- | --- | --- |
| 0 to 11 (quarters 1 to 12) | 500 bp | `12500` | `12500000` | `150000000` |
| 12 to 19 (quarters 13 to 20) | 525 bp | `13125` | `13125000` | `255000000` |
| Principal at maturity | | `1000000` | | `1255000000` |

`12500` is `1000000 * 500 / (10000 * 4)`, and `13125` is the same with `525`. Interest is `255000000` on this path. With no step it would be 20 times `12500000`, which is `250000000`. After the redemption the investor holds `0` bond units and the mint supply is `0`.

## Output

From a run with `--period-secs 10 --report-window-secs 5 --rpc-port 18999`. Addresses, the channel signature, the stub's port, and unix times vary by run and are written as `<...>`. Periods 1 to 9 and 13 to 18 print the same two lines as their neighbours, with the period number and the running cash changed. They are cut here and marked `...`.

```text
demo: validator ready http://127.0.0.1:18999 (solana-test-validator 4.1.2)
demo: payer <payer> lamports=500000000000000000
demo: private channel stub http://127.0.0.1:<port> (in-memory fake, operator token required to read)
demo: deployed DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo
demo: initialized bond <bond> target_scaled=5000000 rate=500 period_secs=10 report_window_secs=5 deadline=<unix>
demo: schedule: 20 quarterly coupons, 4 a year, KPI tested in period 11 (quarter 12)
demo: audit policy: auditor=<auditor> resolver=<resolver> (a report closes only on an audit of it)
demo: allowlisted investor <investor>
demo: minted 1000 units to <investor>; amount=1000 thawed
demo: outsider <outsider> cannot receive (AccountNotInitialized); frozen=true amount=0
demo: settlement payment_mint=<mint> (demo stand-in for a KRW stablecoin) face_value=1000000 maturity=<unix> issuer_cash=2000000000
demo: redeem before maturity refused (NotMatured)
demo: report on period 0 refused (NotObservationPeriod): the KPI is tested in the observation quarter only
demo: cranked period 0 outcome=NotObserved current_rate_bps=500 mint_current_rate=500
demo: paid period 0 coupon at 500 bp: 12500 per unit x 1000 units = 12500000; investor cash=12500000
...
demo: cranked period 10 outcome=NotObserved current_rate_bps=500 mint_current_rate=500
demo: paid period 10 coupon at 500 bp: 12500 per unit x 1000 units = 12500000; investor cash=137500000
demo: opened period 11, the observation quarter: deadline=<unix> target_scaled=5000000
demo: submitted fixtures/bunkering/share-miss-period-11.json attained=6228000 rating=E channel_signature=<signature>
demo: audited period 11 from the private channel: commitment and attained match
demo: clock <unix> passed period 11 deadline <unix>
demo: crank of period 11 refused (AuditPending): the report is not audited yet
demo: auditor signed verdict=match for period 11 (recomputed 6228000)
demo: cranked period 11 outcome=MissedAboveTarget current_rate_bps=525 mint_current_rate=525
demo: paid period 11 coupon at 500 bp: 12500 per unit x 1000 units = 12500000; investor cash=150000000
demo: cranked period 12 outcome=NotObserved current_rate_bps=525 mint_current_rate=525
demo: paid period 12 coupon at 525 bp: 13125 per unit x 1000 units = 13125000; investor cash=163125000
...
demo: cranked period 19 outcome=NotObserved current_rate_bps=525 mint_current_rate=525
demo: paid period 19 coupon at 525 bp: 13125 per unit x 1000 units = 13125000; investor cash=255000000
demo: opening period 20 refused (ScheduleComplete)
demo: clock <unix> reached maturity <unix>
demo: redeemed 1000 units at maturity: principal 1000000000 paid; investor cash=1255000000 bond units=0 supply=0
demo: ok
demo: validator stopped
```

The `deadline` on the `initialized bond` line is period 0's, which is already in the past.

The runner takes the match path of the audit only. A mismatch, the resolver upholding or overturning it, and both timeouts are in the on-chain tests (`tests/settlement.ts`, `audit policy`), not here. The resolver key signs nothing in this run.

`target/demo-ledger`, `target/demo-payer.json`, and `target/demo-validator.log` are gitignored with the rest of `target/`.

## When a run fails

- `need Solana CLI 4.1.2` — the `solana` on `PATH` is a different release. The interest-bearing mint in this demo is the Token-2022 bundled with that validator.
- `already serving` — the RPC port is taken. Stop the other validator, or pass `--rpc-port`.
- `report deadline ... is not ahead of clock` — the chosen durations expired before the report was submitted. `10` and `5` are the short pair this repo runs.
- Validator stderr and stdout land in `target/demo-validator.log`.

A later run passes `--reset`, so bond id `0` is empty again.
