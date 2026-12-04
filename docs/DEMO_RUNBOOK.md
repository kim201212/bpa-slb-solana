# Demo runbook

Timed stage script for the judges. Same program as the [demo script](PLAN.md#demo-script-same-code-both-outcomes): an on-time report inside the target leaves the coupon at **500 bp**, and a report above the target steps it to **525 bp**. The one-command rehearsal is [DEMO.md](DEMO.md). The page that the room looks at is the Vite app: the coupon figure, the [bond timeline](../frontend/src/BondTimeline.tsx), and the auditor check.

Do the build before the slot. The clock below starts at the toolchain check, with `anchor build` already finished. Two deadline waits of about 40 seconds sit inside that clock. Talking through the timeline and the hash uses the rest. A short slot is the last section before the fallback.

## Addresses that stay put

The UI admin, the investor, and the outsider are fixed seeds. These addresses are the same on every clean validator.

| What the page shows | Address |
| --- | --- |
| Program | `6ZKhigkzAnaLgBsZmqmheDRurTXL3MHw3wgG2ZvKjkw5` |
| Bond | `4VdGP7rX51puQStuD6pY58YL1L34cGhJ5iqaVNTaGVDo` |
| Verifier | `CvW3jokvNh48yGaff2rNHM4ijur3hGgRCP55UQqqCBJA` |
| Allowlisted wallet | `4f4Zqmmh3Ke8mom6oPeVm5a7piRCFArDo42gc9WZLpH3` |
| Second wallet | `JB6L2CygGVdjU7DkNoVxCcYAGHUUww1hyqhDAnWYsPe2` |

`npm run demo` uses a new payer every run. Its bond address changes. The rehearsal log is the place those addresses appear.

## Before the slot

From a clean checkout, on a machine that already has Solana CLI 4.1.2, Anchor CLI 1.2.2, Node.js 22, and rustc 1.89.0:

```bash
git clone https://github.com/kim201212/busan-hackathon-2026.git
cd busan-hackathon-2026
npm ci
cd frontend && npm ci && cd ..
anchor build
```

`anchor build` writes `target/deploy/slb_bond.so` and `target/idl/slb_bond.json`. Leave those in place.

## Clock

| Step | What the room sees | Budget |
| --- | --- | --- |
| 1. Toolchain check | Version lines for Solana 4.1.2 and Anchor 1.2.2 | 0:30 |
| 2. Validator and deploy | Health `ok`, program id on the deploy line | 1:00 |
| 3. Open the UI | Title, empty bond, empty timeline | 0:30 |
| 4. Start local demo | **500 bp**, thawed 1000, frozen second wallet | 0:45 |
| 5. Submit met | On-time 3.114, rating A, coupon still 500 | 0:30 |
| 6. Auditor hash-verify | `match`, then `mismatch` | 1:00 |
| 7. Crank the met period | Outcome Met, timeline 500 → 500 | 1:00 |
| 8. Open next period | Period 1, Open, coupon still 500 | 0:20 |
| 9. Submit miss | On-time 6.228, rating E, coupon still 500 | 0:30 |
| 10. Crank the miss period | **525 bp**, `stepped_up`, timeline 500 → 525 | 1:15 |
| 11. Late report (optional) | Late 3.114, coupon stays 525, second crank refused | 0:40 |
| | | **8:00** |

Steps 5–7 share the first deadline, about 40 seconds from **Start local demo**. Steps 9–10 share the second. The click itself is a couple of seconds. The budget around each wait is the sentence you say while the Clock line catches up.

## 1. Toolchain check (0:30)

From the repo root:

```bash
solana --version
solana-test-validator --version
anchor --version
node --version
rustc --version
```

Expected:

- `solana-cli 4.1.2` and `solana-test-validator 4.1.2`
- `anchor-cli 1.2.2`
- `v22` on the Node line
- `rustc 1.89.0`

A different Solana CLI is the wrong Token-2022 binary. Stop and use 4.1.2 before starting the validator.

## 2. Start the validator and deploy (1:00)

Terminal A, from the repo root. The mint key is a throwaway local payer. It receives genesis SOL on this validator only.

```bash
solana-keygen new --no-bip39-passphrase --force --outfile target/stage-payer.json
solana-test-validator --reset --quiet \
  --bind-address 127.0.0.1 \
  --ledger target/stage-ledger \
  --mint "$(solana-keygen pubkey target/stage-payer.json)"
```

`solana-keygen` prints a seed phrase for that throwaway file. Leave it on the laptop.

Terminal B, once `curl` prints `ok`:

```bash
curl -fsS http://127.0.0.1:8899/health
solana program deploy target/deploy/slb_bond.so \
  --url http://127.0.0.1:8899 \
  --keypair target/stage-payer.json \
  --fee-payer target/stage-payer.json \
  --upgrade-authority target/stage-payer.json \
  --program-id target/deploy/slb_bond-keypair.json \
  --use-rpc \
  --commitment confirmed
```

Expected: the health body is `ok`. The deploy ends with:

```text
Program Id: 6ZKhigkzAnaLgBsZmqmheDRurTXL3MHw3wgG2ZvKjkw5
```

`solana balance --url http://127.0.0.1:8899 --keypair target/stage-payer.json` prints `500000000 SOL`. That balance is the local genesis mint.

## 3. Open the UI (0:30)

Terminal B:

```bash
cd frontend
npm run dev
```

Expected: Vite prints `Local: http://127.0.0.1:5173/`. Open that URL.

The page shows:

- Issuer line `DEMO ISSUER`, title `해운 지속가능연계채권 (demo)`.
- The sentence that 500 bp holds when the target is met, and 525 bp is the one-time step when the target is missed or the report is absent.
- `Polls http://127.0.0.1:8899 every 2 seconds. Each new period stores a report deadline about 40 seconds ahead.`
- `Clock sysvar is unread.`
- `No demo bond on this validator yet.` and the button **Start local demo**.
- Bond timeline: `No bond accounts on this validator.`

## 4. Start local demo (0:45)

Click **Start local demo**.

Expected, within a few seconds:

- The big figure is `500 bp`.
- `Bond.current_rate_bps 500 · mint current_rate 500`. There is no `stepped_up` on this line.
- IMO `1234567`, target `5.000 gCO2/DWT-nm`, period `0 · Open`.
- The deadline is a UTC time about 40 seconds ahead. The clock line reads `Clock sysvar <now> is still at or before report_deadline <deadline>.`
- On-time report `None`. Late report `None`.
- `Allowlisted wallet. 4f4Zqmmh3Ke8mom6oPeVm5a7piRCFArDo42gc9WZLpH3 · balance 1000 · thawed. holds 1000 units.`
- `Second wallet. JB6L2CygGVdjU7DkNoVxCcYAGHUUww1hyqhDAnWYsPe2 · balance 0 · frozen. account stays frozen.`
- **Crank** is disabled. **Submit met**, **Submit miss**, and **Open next period** are enabled. Leave **Open next period** alone until step 8.
- The line under the buttons reads `Last signature` and then the bond address `4VdGP7rX51puQStuD6pY58YL1L34cGhJ5iqaVNTaGVDo`. Later clicks replace that line with a transaction signature.
- Bond timeline, period 0: outcome `Open`, `TARGET 5.000 gCO2/DWT-nm (5000000)`, `ATTAINED no report yet`, `BEFORE 500 bp → AFTER not written`.

## 5. Met path, submit (0:30)

Click **Submit met**. This is `fixtures/dcs/container-met.json`: 1,000 t HFO, attained 3.114, which is under the target 5.000.

Expected:

- The big figure stays `500 bp`. The rate moves at crank time.
- On-time report: `3.114 gCO2/DWT-nm, rating A, verifier CvW3jokvNh48yGaff2rNHM4ijur3hGgRCP55UQqqCBJA`, then the submit time.
- Late report stays `None`.
- On the next timeline poll (about 2 seconds) period 0 reads `ATTAINED 3.114 gCO2/DWT-nm (3114000), on-time report not copied yet` and `AFTER not written`.
- **Crank** stays disabled while the clock line says `still at or before`.

## 6. Auditor hash-verify (1:00)

Do this while period 0 is still the current period, after **Submit met** and before **Open next period**. The panel compares the KPI box to that period's on-time commitment. The salt box is already 32 bytes of `0xA5` (`a5` sixty-four times). Leave it.

The KPI box starts as `fixtures/auditor/matching.json` (the met document, `tonnes` `1000`). Click **Check commitment**.

Expected:

- The word `match`.
- `on-time on-chain 3dcaa9a655dbf97e34fedb0f8b7eb58274641f1586fb690b8c53ab421757c43b`
- `recomputed 3dcaa9a655dbf97e34fedb0f8b7eb58274641f1586fb690b8c53ab421757c43b`

Click **Tampered fixture** (`tonnes` `1001`), then **Check commitment** again.

Expected:

- The word `mismatch`.
- The on-chain line stays `3dcaa9a655dbf97e34fedb0f8b7eb58274641f1586fb690b8c53ab421757c43b`.
- `recomputed 6c0743379001155bb2507424fd5760e437ccea2bd35d8e37b83562aba28576ea`

The coupon is still 500. The same two hashes come from the CLI, from the repo root:

```bash
npm run verifier -- commit --fixture fixtures/auditor/matching.json --salt a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5
npm run verifier -- commit --fixture fixtures/auditor/tampered.json --salt a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5
```

After npm's script header, each command prints the canonical JSON, then the hex above.

## 7. Met path, crank (1:00)

Wait until the clock line reads `Clock sysvar <now> is past report_deadline <deadline>.` **Crank** enables on that poll. Click **Crank**.

Expected:

- The big figure stays `500 bp`.
- `Bond.current_rate_bps 500 · mint current_rate 500`.
- Period `0 · Met`.
- Bond timeline, period 0: outcome `Met`, attained `3.114 gCO2/DWT-nm (3114000)`, `BEFORE 500 bp → AFTER 500 bp`.
- Coupon record: `rate_after_bps 500`, `on_time_attained_scaled 3114000`, `on_time_commitment` `3dcaa9a655dbf97e34fedb0f8b7eb58274641f1586fb690b8c53ab421757c43b`.
- **Crank** is disabled again.

## 8. Open the next period (0:20)

Click **Open next period**.

Expected:

- The big figure stays `500 bp`.
- Period `1 · Open`.
- A new deadline about 40 seconds ahead, and the clock line says `still at or before` that new deadline.
- On-time report `None` and late report `None` on this period. Period 0 stays on the timeline as Met, 500 → 500.
- Period 1 on the timeline: `Open`, `ATTAINED no report yet`, `BEFORE 500 bp → AFTER not written`.

The auditor panel follows the current period. A check now, with no report on period 1, says the period has no commitment to compare. The match in step 6 is the one the room already saw.

## 9. Miss path, submit (0:30)

Click **Submit miss**. This is the 2,000 t HFO voyage, attained 6.228, which is above the target 5.000. The page hashes that document at period index 1.

Expected:

- The big figure stays `500 bp`.
- On-time report: `6.228 gCO2/DWT-nm, rating E, verifier CvW3jokvNh48yGaff2rNHM4ijur3hGgRCP55UQqqCBJA`.
- **Crank** stays disabled until the new deadline passes.

## 10. Miss path, crank (1:15)

When the clock line says the new deadline is past, click **Crank**.

Expected:

- The big figure is `525 bp`.
- `Bond.current_rate_bps 525 · mint current_rate 525 · stepped_up`.
- Period `1 · MissedAboveTarget`.
- Bond timeline coupon line: `base 500 bp · step 25 bp · current 525 bp · stepped_up`.
- Period 0 is unchanged: Met, 500 → 500.
- Period 1: outcome `MissedAboveTarget`, attained `6.228 gCO2/DWT-nm (6228000)`, `BEFORE 500 bp → AFTER 525 bp`, coupon record `rate_after_bps 525` and `on_time_attained_scaled 6228000`.
- **Crank** is disabled again.

## 11. Late report (optional, 0:40)

The deadline on period 1 is already past. Click **Submit met** once more. The program stores that signature in the late slot and leaves the on-time slot and the coupon alone.

Expected:

- The big figure stays `525 bp`, with `stepped_up` still on the line.
- On-time report is still `6.228 gCO2/DWT-nm, rating E`.
- Late report: `3.114 gCO2/DWT-nm, rating A, verifier CvW3jokvNh48yGaff2rNHM4ijur3hGgRCP55UQqqCBJA`.
- Timeline period 1 adds `Late report 3.114 gCO2/DWT-nm (3114000). Crank leaves it off the coupon record.` The coupon record stays `rate_after_bps 525` and the on-time attained stays `6228000`.
- **Crank** stays disabled. The period is already closed, so the page does not send a second crank.

To show the program error on the terminal, from the repo root:

```bash
npm run keeper -- crank \
  --bond 4VdGP7rX51puQStuD6pY58YL1L34cGhJ5iqaVNTaGVDo \
  --period 1 \
  --bond-id 0 \
  --url http://127.0.0.1:8899 \
  --payer target/stage-payer.json \
  --idl target/idl/slb_bond.json
```

The command exits 1. Stderr contains:

```text
Error Code: PeriodAlreadyClosed. Error Number: 6023. Error Message: period is already cranked.
```

The page stays on 525 bp.

## Rehearsal: one command, both outcomes

Run this the morning of the demo, or any time the stage validator is not on that port. It boots its own validator, deploys, runs the met path and the miss path, prints one `demo:` line per step, and then stops the validator. It does not click the page, and it does not submit a late report.

Full slot, the 150-second period and 60-second report window from the plan. Wall clock is about eight minutes, almost all of it the two deadline waits (210 seconds each):

```bash
npm run demo
```

Short rehearsal, the durations CI uses. This finished in about 41 seconds on a warm build:

```bash
npm run demo -- --period-secs 10 --report-window-secs 5 --rpc-port 18999
```

Use `--rpc-port 18999` when something is already listening on 8899. A taken port fails before any bond exists. The runner prints `already serving` and tells you to stop that validator or pass `--rpc-port`.

Expected lines, in order. Pubkeys and clock numbers change every run. The port in the ready line is `--rpc-port` (default 8899). `period_secs` and `report_window_secs` match the flags (defaults 150 and 60).

```text
demo: validator ready http://127.0.0.1:<port> (solana-test-validator 4.1.2)
demo: payer <payer> lamports=500000000000000000
demo: deployed 6ZKhigkzAnaLgBsZmqmheDRurTXL3MHw3wgG2ZvKjkw5
demo: initialized bond <bond> target_scaled=5000000 rate=500 period_secs=150 report_window_secs=60 deadline=<unix>
demo: allowlisted investor <investor>
demo: minted 1000 units to <investor>; amount=1000 thawed
demo: outsider <outsider> cannot receive (AccountNotInitialized); frozen=true amount=0
demo: submitted fixtures/dcs/container-met.json attained=3114000 rating=A
demo: clock <unix> passed period 0 deadline <unix>
demo: cranked period 0 outcome=Met current_rate_bps=500 mint_current_rate=500
demo: opened period 1 deadline=<unix> target_scaled=5000000
demo: submitted fixtures/dcs/container-miss-period-1.json attained=6228000 rating=E
demo: clock <unix> passed period 1 deadline <unix>
demo: cranked period 1 outcome=MissedAboveTarget current_rate_bps=525 mint_current_rate=525
demo: ok
demo: validator stopped
```

Exit code 0. `npm` also prints a `> demo` header before the first `demo:` line.

After `demo: validator stopped` that RPC port is down, and the timeline of that run is gone with the ledger. The stage machine keeps the validator from step 2 up for the whole slot.

## Short slot (about 3 minutes)

The fallback laptop is already past step 5: validator up, program deployed, page open, met report submitted, clock line already `past report_deadline`. Skip the toolchain, the boot, and the first wait.

| Step | Budget |
| --- | --- |
| Click **Crank**. Say the figure stayed 500 and the outcome is Met. | 0:20 |
| Optional: **Matching fixture**, **Check commitment**, read `match`. Skip the tampered file. | 0:20 |
| **Open next period**, **Submit miss**, one sentence on 6.228 against 5.000. | 0:30 |
| Wait out the 40 seconds, click **Crank**, read 525 and the timeline arrow 500 → 525. | 1:20 |
| | **about 2:30** |

Skip step 11. The late report is the beat you drop first.

When the page is not up, the short command is the rehearsal with 10 and 5 second windows. That prints both outcomes and then stops the validator. It has no auditor panel and no late report.

## Fallback

Prepare a second laptop on the same commit before the slot. Run steps 1–5 there and leave the page open. The useful state is: met report already on period 0, clock line already past that deadline, **Crank** enabled, figure still 500. A crank does not expire. An hour of waiting is fine. Do not click **Open next period** until you are in front of the room. That click starts a new 40-second deadline.

If the stage validator dies, or the page shows an RPC error against `http://127.0.0.1:8899`:

- Leave the broken ledger alone. A `--reset` wipes the bond, including a met report that was already in.
- Point the projector at the second laptop and continue from **Crank** (step 7), then the miss path.
- Localhost does not use the hall network. A failure to reach `127.0.0.1:8899` is this machine's validator process. Devnet is a separate rehearsal. The live proof stays on the local validator.

If the second laptop was cranked already, the screen shows 500 bp and period `0 · Met`. Start at **Open next period** and spend the slot on the step to 525.

If both validators are down, read the saved rehearsal log. The two lines that carry the demo are:

```text
demo: cranked period 0 outcome=Met current_rate_bps=500 mint_current_rate=500
demo: cranked period 1 outcome=MissedAboveTarget current_rate_bps=525 mint_current_rate=525
```

A warm machine, with `anchor build` already done, gets a new validator and a new deploy up in about a minute, then **Start local demo** begins a fresh 40-second deadline. The cold `anchor build` is the long part, which is why the second laptop is built before the slot.

`npm run demo` on a port that is already taken prints `already serving` and exits. Stop the other validator, or pass `--rpc-port`. A Solana CLI other than 4.1.2 prints `need Solana CLI 4.1.2` and exits before the validator starts.
