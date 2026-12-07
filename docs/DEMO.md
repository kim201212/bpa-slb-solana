# Demo runner

One command runs the [demo script](PLAN.md#demo-script-same-code-both-outcomes) on a clean stock `solana-test-validator` from Solana CLI 4.1.2. The issuer on the screen is **BPA** (Busan Port Authority, 부산항만공사). The KPI label is the non-clean-fuel share of Busan port bunkering supply, in **%**, signed by the external verifier. Lower is better. The same program takes both paths: period 0 stays at **500 bp** after the met figure (**3.114%**, at or under the **5.000%** target), and period 1 steps to **525 bp** after the miss figure (**6.228%**). The timed stage script for the judges is [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md).

The runner submits `fixtures/bunkering/share-met.json` and `fixtures/bunkering/share-miss-period-1.json`. They are `busan-port-bunkering-supply/v1` example data. The stated clean set (ammonia, biofuel, hydrogen, methanol; LNG excluded) yields attained scaled `3114000` and `6228000`. The screen prints those integers as percent: 3.114% stays at 500 bp, and 6.228% steps to 525 bp. Voyage files with no `schema` key still go through `compute_cii` and are not this runner's input. `vessel_imo` on the bond is the numeric supply-series ID `1234567`. `capacity_dwt` stays `100000` on the DCS files.

The runner starts `services/channel-stub`, an in-memory fake of a Solana Private Channels gateway, on a free port with an operator token made for that run. Each report writes its document and salt there as a memo before the L1 submit, and the runner then audits the period back out of the channel. `--channel-url <gateway>` uses a gateway you run instead, with its token in `SLB_CHANNEL_TOKEN`. That path has not been run against a real gateway.

The runner adds no instruction and no account. It calls `initialize_bond`, `add_kyc`, `mint_to_investor`, and `open_next_period` with the Anchor client. Reports go through `services/verifier`. Cranks go through `services/keeper`.

The runner also pays the cash leg. It creates a payment mint (0 decimals, a stand-in for a KRW stablecoin), gives the issuer `2000000000`, and calls `init_settlement` with face value `1000000` per unit. After each crank it calls `pay_coupon`, which pays every holder in one instruction. At maturity it calls `fund_principal` and `redeem_principal`. The maturity is two periods and two report windows after the settlement, plus 20 seconds, so both coupons land first.

## Prerequisites

Versions are the pins in [README.md](../README.md#toolchain) and [TOOLCHAIN.md](TOOLCHAIN.md):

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

Defaults are the stage timings: period length **150 seconds**, report window **60 seconds**. The report deadline is period end plus the report window. Both paths together wait about seven minutes, plus a few seconds to boot the validator and deploy.

Fast run, the duration CI uses:

```bash
npm run demo -- --period-secs 10 --report-window-secs 5
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--period-secs` | `150` | `period_end - period_start`, in seconds. Minimum 1. |
| `--report-window-secs` | `60` | `report_deadline - period_end`, in seconds. Minimum 0. |
| `--channel-url` | none | A Private Channels gateway. Without it the runner starts the in-memory stub. For a real one: `npm run spc -- up`, then `SLB_CHANNEL_TOKEN="$(cat target/spc-local/operator.token)" npm run demo -- --channel-url http://127.0.0.1:38899`. |
| `--rpc-port` | `8899` | JSON RPC port on `127.0.0.1`. The websocket uses the next port. Faucet, gossip, and the dynamic range sit just above that. |

Each step prints one `demo:` line. A mismatch prints the reason on stderr and exits `1`. The runner then stops the validator it started.

It pays with a throwaway key at `target/demo-payer.json` and passes `--url` on every Solana CLI call, so the Solana CLI config's cluster is unused. `--bind-address 127.0.0.1` does not cover the faucet: Agave binds that socket on `0.0.0.0`.

## What it checks

1. Reset ledger at `target/demo-ledger`, genesis SOL to the throwaway payer, and load `target/deploy/slb_bond.so` at `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo` with `solana-test-validator --bpf-program`. No program keypair.
2. Bond id `0`, supply-series ID `1234567` (account field `vessel_imo`), target scaled `5000000` (labeled **5.000%**), base rate `500` bp, step-up `25` bp. The external verifier is `fixtures/keys/verifier.json`. Period 0 uses the durations above.
3. Allowlist a fresh investor and mint `1000` units. The investor account thaws. A second wallet, never allowlisted, gets a token account that the mint's default state freezes at amount 0. `mint_to_investor` for that wallet fails with `AccountNotInitialized`, and the account stays frozen at 0.
4. The external verifier CLI submits `fixtures/bunkering/share-met.json` with rating `A` and the published demo salt (32 bytes of `0xA5`). The file states the default `clean_fuels`. Attained scaled is `3114000`, shown as **3.114%**. The commitment is `13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`.
   The runner then runs `verifier audit` for period 0: the memo fetched from the channel is signed by the verifier, names this bond and period, hashes to that commitment, and yields `3114000`.
5. Wait until the Clock sysvar is strictly after the deadline. Keeper cranks period 0. Outcome is Met (`1`). `Bond.current_rate_bps` and the mint extension `current_rate` stay `500`. `stepped_up` stays false.
6. Admin opens period 1 with the same durations and the same target.
7. The external verifier CLI submits `fixtures/bunkering/share-miss-period-1.json` (rating `E`, attained scaled `6228000`, shown as **6.228%**). The commitment is `db9bc9776de191b6789c0916cacb74c7ba250a6598867be9c18f71b7b69daa3d`.
   The runner audits period 1 from the channel the same way.
8. Wait, then the keeper cranks period 1. Outcome is MissedAboveTarget (`3`). Both rates are `525`. `stepped_up` is true.

The cash leg, between those steps:

- After step 3: `init_settlement`. A `redeem_principal` sent right away fails with `NotMatured`.
- After step 5: the period 0 coupon at 500 bp. `50000` per unit times `1000` units is `50000000`, and the investor's cash is `50000000`.
- After step 8: the period 1 coupon at 525 bp. `52500` per unit is `52500000`, and the investor's cash is `102500000`.
- Then the runner waits for the maturity second, funds the principal, and the investor redeems: `1000000000` paid, cash `1102500000`, bond units `0`, mint supply `0`.

`target/demo-ledger`, `target/demo-payer.json`, and `target/demo-validator.log` are gitignored with the rest of `target/`.

## When a run fails

- `need Solana CLI 4.1.2` — the `solana` on `PATH` is a different release. The interest-bearing mint in this demo is the Token-2022 bundled with that validator.
- `already serving` — the RPC port is taken. Stop the other validator, or pass `--rpc-port`.
- `report deadline ... is not ahead of clock` — the chosen durations expired before the report was submitted. `10` and `5` are the short pair this repo runs.
- Validator stderr and stdout land in `target/demo-validator.log`.

A later run passes `--reset`, so bond id `0` is empty again.
