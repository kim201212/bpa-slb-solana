# Demo runbook

Timed stage script for the judges. The issuer is Busan Port Authority (부산항만공사, BPA). The KPI is the non-clean-fuel share of Busan port bunkering supply, in **%**. Lower is better. An external verifier signs the figure. Same program as the [demo script](PLAN.md#demo-script-same-code-both-outcomes): an on-time share at or under the target leaves the coupon at **500 bp**, and a share above the target steps it to **525 bp**. The one-command rehearsal is [DEMO.md](DEMO.md). The page that the room looks at is the Vite app: the coupon figure on the navy stage, the [bond timeline](../frontend/src/BondTimeline.tsx), and the auditor check in the work area beside it. At a wide window, including 1920, 1440, and 1280, the stage stays on the left and the work area scrolls on the right. Below about 1100px the work area stacks under the stage.

Do the build before the slot. The clock below starts at the toolchain check, with `anchor build` already finished. **Start local demo** stores the report deadline as the Clock sysvar plus 40 seconds, and it does that before the page paints 500 bp. **Submit met** is the next click after that figure appears. The same rule applies to **Submit miss** after **Open next period**. Talking that can wait sits after the on-time click, or after crank. A short slot is the last section before the fallback.

## Addresses that stay put

The UI admin, the investor, and the outsider are fixed seeds. These addresses are the same on every clean validator.

| What the page shows | Address |
| --- | --- |
| Program | `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo` |
| Bond | `GtomheLyMka6LhgCSZteybeGmBqyJW3LrsGWBiApQxGX` |
| External verifier | `CvW3jokvNh48yGaff2rNHM4ijur3hGgRCP55UQqqCBJA` |
| Allowlisted wallet | `4f4Zqmmh3Ke8mom6oPeVm5a7piRCFArDo42gc9WZLpH3` |
| Second wallet | `JB6L2CygGVdjU7DkNoVxCcYAGHUUww1hyqhDAnWYsPe2` |

On the page, the bond line under Demo steps shows `Gtom...QxGX`. A report row shows the verifier as `CvW3...CBJA`. The title tooltip on either one is the full address. The allowlisted wallet and the second wallet keep these full addresses inside the `Wallet accounts` disclosure. `Last signature` after **Start local demo** is still the full bond address.

`npm run demo` uses a new payer every run. Its bond address changes. The rehearsal log is the place those addresses appear.

## Before the slot

From a clean checkout, on a machine that already has Solana CLI 4.1.2, Anchor CLI 1.2.2, Node.js 22, and rustc 1.89.0:

```bash
git clone https://github.com/kim201212/busan-hackathon-2026.git
cd busan-hackathon-2026
npm ci
cd frontend && npm ci && cd ..
anchor build --ignore-keys
```

`anchor build --ignore-keys` writes `target/deploy/slb_bond.so` and `target/idl/slb_bond.json`. It does not write a program keypair. Leave the binary and the IDL in place.

## Clock

| Step | What the room sees | Budget |
| --- | --- | --- |
| 1. Toolchain check | Version lines for Solana 4.1.2 and Anchor 1.2.2 | 0:30 |
| 2. Validator and program | Health `ok`, program id from `solana program show` | 1:00 |
| 3. Open the UI | Title, empty bond, auditor panel already filled | 1:20 |
| 4. Start local demo | **500 bp**, `Time left` counting, clock line still `still at or before` | 0:10 |
| 5. Submit met, the next click | On-time 3.114, no rating letter, coupon still 500 | 0:05 |
| 6. Auditor hash-verify | `match`, then `mismatch`, while period 0 is current | 0:45 |
| 7. Crank the met period | Outcome Met, timeline 500 → 500, then the reading | 1:30 |
| 8. Open next period | Period 1, Open, a new 40-second deadline | 0:10 |
| 9. Submit miss, the next click | On-time 6.228, no rating letter, coupon still 500 | 0:10 |
| 10. Crank the miss period | **525 bp**, `stepped_up`, timeline 500 → 525 | 1:40 |
| 11. Late report (optional) | Late 3.114, coupon stays 525, second crank refused | 0:40 |
| | | **8:00** |

Steps 3 and the reading after each crank are where the sentences go. Steps 4 and 5 are one motion: the 40-second deadline is already running when 500 bp appears, and a full minute of talk before **Submit met** stores that report in the late slot. Crank then sees an empty on-time slot, outcome MissedAbsent, and the coupon steps to 525 bp. Steps 8 and 9 are the same motion on the new deadline. Step 6 fits in the seconds that remain after the met report is on time. If the clock line has already flipped to `past`, crank first, then do step 6 before **Open next period**. The on-time hash is unchanged by crank.

## Shortcut: one command

`npm run stage`, from the repo root, does sections 2 and 3 below: a fresh validator with the program loaded, then the page, then the browser. It builds first when `target/deploy/slb_bond.so` is missing. Ctrl-C stops the validator and the page. Use it for rehearsal and as the fast way back after a reset. The sections below are the same steps by hand, with the expected output of each.

```bash
npm run stage               # install if needed, build if needed, validator, page, browser
npm run stage -- --build    # run `anchor build --ignore-keys` first, even when the binary exists
npm run stage -- --no-open  # start everything, leave the browser alone
npm run stage -- --help     # print this list
```

- It runs `npm ci` in the root and in `frontend/` when `node_modules` is missing.
- It stops with a message when port 8899 or 5173 is already in use. Stop the old validator or page first.
- Every run starts an empty chain (`--reset`). A bond from the last run is gone.
- The validator and page logs are `target/stage-logs/validator.log` and `target/stage-logs/frontend.log`.
- An unknown flag exits 2. A missing tool, a busy port, or a process that does not come up within 60 seconds exits 1.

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

## 2. Start the validator (1:00)

Terminal A, from the repo root. The mint key is a throwaway local payer. It receives genesis SOL on this validator only.

```bash
solana-keygen new --no-bip39-passphrase --force --outfile target/stage-payer.json
solana-test-validator --reset --quiet \
  --bind-address 127.0.0.1 \
  --ledger target/stage-ledger \
  --mint "$(solana-keygen pubkey target/stage-payer.json)" \
  --bpf-program DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo \
  target/deploy/slb_bond.so
```

`solana-keygen` prints a seed phrase for that throwaway payer. Leave it on the laptop. The program account is the declared id. There is no program keypair in the repo, so this does not call `solana program deploy`.

Terminal B, once `curl` prints `ok`:

```bash
curl -fsS http://127.0.0.1:8899/health
solana program show DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo \
  --url http://127.0.0.1:8899
```

Expected: the health body is `ok`. `solana program show` prints:

```text
Program Id: DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo
```

`solana balance --url http://127.0.0.1:8899 --keypair target/stage-payer.json` prints `500000000 SOL`. That balance is the local genesis mint.

## 3. Open the UI (1:20)

Terminal B:

```bash
cd frontend
npm run dev
```

Expected: Vite prints `Local: http://127.0.0.1:5173/`. Open that URL.

Two panels on the right column are for the narration. They read the chain and send nothing.

- `데모 흐름` at the top: five steps for the current period (`기간 개설`, `데이터 · 서명`, `온체인 기록`, `기한 후 Crank`, `쿠폰 확정`). The current step has the navy fill. The line under it, starting `지금`, says what just happened and which button is next. With no on-time report at the deadline, steps 2 and 3 show `건너뜀`.
- `제출 데이터` under the buttons: the supply document a Submit button sends, as a table of fuel, tonnes, and `청정` or `비청정`, then the share (`비청정 3,114 t ÷ 전체 100,000 t = 3.114%`), the result against the target, and two boxes: what goes on chain (attained, commitment, signature) and what stays off chain (the rows, the salt). `Met 문서` and `Miss 문서` switch the table. The chip on the right says whether that document is the one this period holds. Show the table before the Submit click.

The page shows:

- A context line at the top of the stage: `부산항 → 북극항로 출발항 · 비청정연료 공급 비중 KPI`. That line names the route and the non-clean-fuel share. Lower is better. The measured KPI is the non-clean-fuel share of Busan port bunkering supply.
- Issuer line `Busan Port Authority` with `부산항만공사`, a `Demo, localnet` tag, and the title `BPA 친환경 북극항로 연계 SLB`. Under it, `Sustainability-linked bond, Token-2022 on Solana`.
- The Korean sentence, on a brass rule, that a non-clean-fuel share at or under the target (%) keeps 500 bp, and a share above the target, or a missing report, steps once to 525 bp. Then `KPI: non-clean-fuel share of Busan port bunkering supply. Lower is better. An external verifier signs the figure.` Under that, above the clock line: `공급량 수치는 데모용 예시 데이터이며 부산항만공사 통계가 아닙니다.` · `Supply figures are example data for this demo, not a BPA statistic.`
- `Clock sysvar is unread.` in a small mono caption.
- `No demo bond on this validator yet.` The disclaimer sits at the bottom of the navy stage.
- In the work area, under `Demo steps`, the button **Start local demo**. That button has the navy fill and brass ring. It is the next click. There is no countdown until a period exists.
- The auditor panel is already on this empty page. It is the card with the brass top edge, directly under `제출 데이터` and above the timeline, headed `해시 대조` `Auditor check`. Its first bar says `비교 대상 없음` until a report is on chain, then `비교 대상` with the period, the slot, and the commitment. `해시 대조로 이동 ↓` in the `제출 데이터` panel scrolls to it. Under the bar it reads `Fixed demo document. Raw data stays off-chain; only its hash and signature are on-chain.` The KPI box is `fixtures/auditor/matching.json` (`busan-port-bunkering-supply/v1`, `example_data` true, the same lines as `fixtures/bunkering/share-met.json`) and the salt box is 32 bytes of `0xA5`. Leave both. **Check commitment** before a report has no on-chain hash to compare. The check in step 6 is the one that reads a report.
- Bond timeline: `No bond accounts on this validator.` The long fixture note sits behind `Demo fixture files`.
- At the foot of the work area: `Polls http://127.0.0.1:8899 every 2 seconds. Each new period stores a report deadline about 40 seconds ahead.`

Read the title here. **Start local demo** is what starts the 40-second clock.

## 4. Start local demo (0:10)

Click **Start local demo**. When the figure shows 500 bp, the clock line should still say `still at or before`, and `Time left` should be counting. Step 5 is the next click. If that line already says `past`, startup took the whole window. Reset the validator and deploy again, then repeat this step, so the met report is not written into the late slot.

The figure, the target bar, and `Time left` are on the navy stage. Under `Non-clean-fuel share of Busan port bunkering supply. Lower is better. An external verifier signs the figure.`, and above the clock line: `공급량 수치는 데모용 예시 데이터이며 부산항만공사 통계가 아닙니다.` · `Supply figures are example data for this demo, not a BPA statistic.` The clock line is a small mono caption under that bar. The polls sentence stays at the foot of the work area. The action buttons are the first block there, under `Demo steps`. Deadline, supply ID, and the bond line sit once, in one row under those buttons. The account-field note sits behind `Supply ID field`.

Expected, within a few seconds:

- The big figure is `500 bp`. Under it, `Base rate, held while the target is met.`
- `Display rate only. No coupon is paid in this demo.` The compounding formula sits behind `Compounding formula`.
- A small mono caption reads `Bond.current_rate_bps 500 · mint current_rate 500`. There is no `stepped_up` on this line.
- The target bar marks `5.000%` below the track and, with no report, `No report yet` above it. The attained figure, when there is one, sits clear of the track. The caption includes `Period 0 · Open`. Supply ID `1234567` and the bond line `Gtom...QxGX` are in the one facts row. The full address is the title tooltip. Open `Supply ID field` for `vessel_imo`.
- The deadline is a UTC time about 40 seconds ahead, in that same facts row. On the stage, the label `Time left` sits over a figure that counts down one second at a time from the last clock sample, for example `0:32`. A brass bar under that figure shrinks as the seconds fall. It snaps instead of sliding when the window asks for reduced motion. The mono caption under the bar reads `Clock sysvar <now> is still at or before report_deadline <deadline>.`
- One `Reports` row: `On-time` `None`, and `Late` `None`. It sits under the timeline. The `Auditor check` card is above the timeline, under `제출 데이터`.
- Wallets, along the bottom of the stage: `New token accounts start frozen. Only allowlisted wallets are thawed.`, then `Allowlisted wallet` with a green `Thawed` badge, and `Second wallet` with a grey `Frozen` badge.
- Open `Wallet accounts` for the full lines: `Allowlisted wallet. 4f4Zqmmh3Ke8mom6oPeVm5a7piRCFArDo42gc9WZLpH3 · balance 1000 · thawed. holds 1000 units.` and `Second wallet. JB6L2CygGVdjU7DkNoVxCcYAGHUUww1hyqhDAnWYsPe2 · balance 0 · frozen. account stays frozen.`
- **Submit met** has the navy fill and brass ring. **Crank** is disabled, with `Crank stays off until the deadline passes.` **Submit miss** and **Open next period** are enabled. Leave **Open next period** alone until step 8. **Submit met** is the next click.
- Near the bottom of the right column, under the `Reports` row, `Last signature` is the bond address `GtomheLyMka6LhgCSZteybeGmBqyJW3LrsGWBiApQxGX`. Later clicks replace that line with a transaction signature.
- Bond timeline table, period 0: outcome `Open`, attained `no report yet`, coupon written `not written`. Above the table: `base 500 bp · step 25 bp · current 500 bp`.
- Open `Coupon record` on that row. It holds `TARGET 5.000% (5000000)`, `ATTAINED no report yet`, `BEFORE 500 bp → AFTER not written`, and the unset placeholder: `rate_after_bps 0 (open, not a coupon)`, `cranked_at 0`, `on_time_attained_scaled 0`, and `on_time_commitment` `not used in demo`. `AFTER not written` is that placeholder. The record stays this way until crank.

## 5. Met path, submit (0:05)

Click **Submit met** while the clock line says `still at or before` and the `Time left` figure is still counting. This is the next click after step 4, in the same breath. The deadline was stored when **Start local demo** began, which is a few seconds before the figure appeared, so the `Time left` figure already shows less than `0:40`.

This commits `fixtures/auditor/matching.json`: Busan bunkering supply, VLSFO 2000 t, LNG 1114 t, methanol 96886 t. The stated clean set (ammonia, biofuel, hydrogen, methanol; LNG excluded) makes the non-clean share 3.114% (`3114000`). The screen labels the attained figure `3.114%`, which is under the target `5.000%`. A click after the line has flipped to `past` writes the late slot. The on-time slot stays empty, and step 7 then steps the coupon to 525 bp with outcome MissedAbsent.

Expected:

- The big figure stays `500 bp`. The rate moves at crank time.
- The `Reports` row, `On-time`: `3.114%, external verifier CvW3...CBJA`, then the submit time. The full verifier address is the title tooltip. The row has no rating letter. The target bar's attained mark reads `3.114%`, above the track and to the left of the `5.000%` target.
- `Late` stays `None`.
- On the next timeline poll (about 2 seconds) the table attained cell reads `3.114%`. Open `Coupon record` for `ATTAINED 3.114% (3114000), on-time report not copied yet` and `AFTER not written`.
- That same disclosure is still the placeholder: `rate_after_bps 0 (open, not a coupon)`, `cranked_at 0`, `on_time_attained_scaled 0`, and `on_time_commitment` `not used in demo`.
- **Crank** stays disabled while the clock line says `still at or before`. It is the gray disabled button with the brass ring, and the hint `Crank stays off until the deadline passes.` stays. The navy fill appears when Crank enables. The `Time left` figure is still counting.

## 6. Auditor hash-verify (0:45)

Do this while period 0 is still the current period, after **Submit met** and before **Open next period**. Use the seconds that remain while the clock line says `still at or before`. If that line has flipped to `past`, do step 7 first, then come back to this check before **Open next period**. Crank leaves the on-time commitment in place.

The panel opens with `Fixed demo document. Raw data stays off-chain; only its hash and signature are on-chain.` It compares the KPI box to that period's on-time commitment. The salt box is already 32 bytes of `0xA5` (`a5` sixty-four times). Leave it. The panel is the card directly under `제출 데이터` and above the timeline. `해시 대조로 이동 ↓` in the supply-data panel scrolls to it. While period 0 is the only row, the `Auditor check` heading and the fixture buttons are on the first screen. The navy stage stays put.

The KPI box starts as `fixtures/auditor/matching.json` (the met bunkering example, VLSFO tonnes `2000`). Click **Check commitment**, the navy button. The result is a banner: the word in large type, one Korean line on what it means, then the two hashes.

Expected:

- The word `match`.
- Under it, `숫자 대조: 문서에서 계산한 비중 3.114% = 체인의 attained 3.114%`. The check recomputes the share from the document's rows and compares it with the signed number. A hash match alone would not show the number came from this document.
- `on-time on-chain 13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`
- `recomputed 13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`

Click **Tampered fixture** (VLSFO tonnes `2001`), then **Check commitment** again.

Expected:

- The word `mismatch`. There is no `숫자 대조` line: the document is not the committed one, so its number says nothing about the report.
- The on-chain line stays `13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`.
- `recomputed 678e261add75b9a1ef612035ff7507f6acd8064bb935210874a99463b62d5fec`

The coupon is still 500. The same two hashes come from the CLI, from the repo root:

```bash
npm run verifier -- commit --fixture fixtures/auditor/matching.json --salt a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5
npm run verifier -- commit --fixture fixtures/auditor/tampered.json --salt a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5
```

After npm's script header, each command prints the canonical JSON, then the hex above.

### Optional: a report whose number is not its document's (0:30)

A third result exists: `number mismatch`. Under the four step buttons, the red dashed box holds **잘못된 보고 제출**. It sends a report for the current period with the miss document's commitment and the met number, `3114000`. Click it while the clock line says `still at or before`, in place of **Submit met**, or after it: the verifier may replace its own on-time report.

Expected:

- The target bar on the stage reads `3.114%`, under the target. The chain has the signed number.
- `제출 데이터` switches to `Miss 문서`, with the chip `Period 0에 제출됨 · 숫자 불일치`, the line `이 문서대로라면 Missed입니다`, and the red note `서명된 숫자가 이 문서와 다릅니다.`
- **Matching fixture**, then **Check commitment**: the red banner `number mismatch`, the line `숫자 대조: 문서에서 계산한 비중 6.228% ≠ 체인의 attained 3.114%`, and two equal hashes.
- **Crank**, after the deadline: outcome `Met`, coupon `500 bp`. The program uses the signed number.

Say it plainly: the auditor finds this off chain, and the program does not act on it. A penalty for a disproven report is not built.

Doing this on period 0 leaves period 0 as Met on a false number. The rest of the script still works. For a clean run, reset the validator afterwards.

## 7. Met path, crank (1:30)

Wait until the clock line reads `Clock sysvar <now> is past report_deadline <deadline>.` The clock figure can already read `Deadline passed`, under the label `Report deadline`, a second or two earlier, because it ticks between polls. The brass bar is gone on that figure. **Crank** enables on the poll that flips the clock line, the hint goes away, and the button takes the navy fill while keeping the brass ring. Click **Crank**.

Expected:

- The big figure stays `500 bp`. It does not count.
- `Bond.current_rate_bps 500 · mint current_rate 500`.
- Period `0 · Met`.
- Bond timeline, period 0: outcome `Met`, attained `3.114%`, coupon written `500 bp`.
- Open `Coupon record`: `ATTAINED 3.114% (3114000)`, `BEFORE 500 bp → AFTER 500 bp`, `rate_after_bps 500`, `on_time_attained_scaled 3114000`, `on_time_commitment` `13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`.
- **Crank** is disabled again. **Open next period** has the navy fill and brass ring.

## 8. Open the next period (0:10)

Click **Open next period**. Step 9 is the next click. This click stores a new deadline 40 seconds ahead, the same way step 4 did.

Expected:

- The big figure stays `500 bp`.
- Period `1 · Open`.
- A new deadline about 40 seconds ahead. `Time left` starts again over the shrinking bar, and the clock line says `still at or before` that new deadline.
- The `Reports` row reads `On-time` `None` and `Late` `None`. Period 0 stays on the timeline as Met, 500 bp.
- Period 1 on the timeline: `Open`, attained `no report yet`, coupon written `not written`.
- Open period 1's `Coupon record`. It holds `ATTAINED no report yet`, `BEFORE 500 bp → AFTER not written`, and the open placeholder: `rate_after_bps 0 (open, not a coupon)`, `cranked_at 0`, `on_time_attained_scaled 0`, and `on_time_commitment` `not used in demo`.
- **Submit miss** has the navy fill and brass ring. **Crank** is disabled again, with `Crank stays off until the deadline passes.`

The auditor panel follows the current period. A check now, with no report on period 1, says the period has no commitment to compare. The match in step 6 is the one the room already saw.

After step 9, **Matching fixture** loads the miss document for period 1 (`fixtures/bunkering/share-miss-period-1.json`), and **Check commitment** shows `match` against `db9bc9776de191b6789c0916cacb74c7ba250a6598867be9c18f71b7b69daa3d`. The button picks the met or the miss document whose commitment the current period holds. With no report it loads the period-0 met fixture.

## 9. Miss path, submit (0:10)

Click **Submit miss** while the new clock line says `still at or before`. This is the first action after step 8. This commits `fixtures/bunkering/share-miss.json` with `period_index` 1 (the same lines as `fixtures/bunkering/share-miss-period-1.json`): Busan bunkering supply, VLSFO 4000 t, LNG 2228 t, methanol 93772 t. The stated clean set (ammonia, biofuel, hydrogen, methanol; LNG excluded) makes the non-clean share 6.228% (`6228000`). The screen labels the attained figure `6.228%`, which is above the target `5.000%`. The page hashes that document at period index 1. A click after the line has flipped to `past` writes the late slot, and step 10 then treats the period as missed with no on-time report.

Expected:

- The big figure stays `500 bp`.
- The `Reports` row, `On-time`: `6.228%, external verifier CvW3...CBJA`. No rating letter. The full verifier address is the title tooltip. The target bar's attained mark reads `6.228%`, above the track and to the right of the `5.000%` target.
- Period 1 stays open until crank. Open `Coupon record`: `ATTAINED 6.228% (6228000), on-time report not copied yet`, `BEFORE 500 bp → AFTER not written`, `rate_after_bps 0 (open, not a coupon)`, `cranked_at 0`, `on_time_attained_scaled 0`, and `on_time_commitment` `not used in demo`. The attained cell updates on the next poll.
- **Crank** stays disabled until the new deadline passes. It is the gray disabled button with the brass ring, and the hint `Crank stays off until the deadline passes.` is back. The navy fill appears when Crank enables.

## 10. Miss path, crank (1:40)

When the clock line says the new deadline is past, click **Crank**.

Expected:

- The big figure counts from 500 to 525, then holds `525 bp`. It does not count again on the next poll. With reduced motion it shows `525 bp` immediately. Under it, `Stepped up from 500 bp after a missed target. It does not step down.`
- `Bond.current_rate_bps 525 · mint current_rate 525 · stepped_up`.
- Period `1 · MissedAboveTarget`.
- Bond timeline coupon line: `base 500 bp · step 25 bp · current 525 bp · stepped_up`.
- Period 0 is unchanged: Met, 500 → 500.
- Period 1 fades in: outcome `MissedAboveTarget`, attained `6.228%`, coupon written `525 bp`. Open `Coupon record`: `ATTAINED 6.228% (6228000)`, `BEFORE 500 bp → AFTER 525 bp`, `rate_after_bps 525`, `on_time_attained_scaled 6228000`, and `on_time_commitment` `db9bc9776de191b6789c0916cacb74c7ba250a6598867be9c18f71b7b69daa3d`.
- **Crank** is disabled again. No button has the brass ring. The miss crank is the last scripted click.

## 11. Late report (optional, 0:40)

The deadline on period 1 is already past. Click **Submit met** once more. The program stores that signature in the late slot and leaves the on-time slot and the coupon alone. The late commitment is the met document with `period_index` 1, so it is not the period-0 hash `13bf0474…9574`.

Expected:

- The big figure stays `525 bp`, with `stepped_up` still on the line.
- `On-time` is still `6.228%, external verifier CvW3...CBJA`.
- `Late`: `3.114%, external verifier CvW3...CBJA`, then the submit time. No rating letter on either row.
- Open period 1's `Coupon record` for `Late report 3.114% (3114000). Crank leaves it off the coupon record.` The coupon record stays `rate_after_bps 525` and the on-time attained stays `6228000`.
- **Crank** stays disabled. The period is already closed, so the page does not send a second crank.

To show the program error on the terminal, from the repo root:

```bash
npm run keeper -- crank \
  --bond GtomheLyMka6LhgCSZteybeGmBqyJW3LrsGWBiApQxGX \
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

Run this the morning of the demo, or any time the stage validator is not on that port. It boots its own validator, deploys, runs the met path and the miss path, prints one `demo:` line per step, and then stops the validator. It does not click the page, and it does not submit a late report. The two submit lines are `fixtures/bunkering/share-met.json` and `fixtures/bunkering/share-miss-period-1.json`. The verifier takes them as `busan-port-bunkering-supply/v1`. The files state `clean_fuels` as the default set (ammonia, biofuel, hydrogen, methanol; LNG is excluded).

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
demo: deployed DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo
demo: initialized bond <bond> target_scaled=5000000 rate=500 period_secs=150 report_window_secs=60 deadline=<unix>
demo: allowlisted investor <investor>
demo: minted 1000 units to <investor>; amount=1000 thawed
demo: outsider <outsider> cannot receive (AccountNotInitialized); frozen=true amount=0
demo: submitted fixtures/bunkering/share-met.json attained=3114000 rating=A
demo: clock <unix> passed period 0 deadline <unix>
demo: cranked period 0 outcome=Met current_rate_bps=500 mint_current_rate=500
demo: opened period 1 deadline=<unix> target_scaled=5000000
demo: submitted fixtures/bunkering/share-miss-period-1.json attained=6228000 rating=E
demo: clock <unix> passed period 1 deadline <unix>
demo: cranked period 1 outcome=MissedAboveTarget current_rate_bps=525 mint_current_rate=525
demo: ok
demo: validator stopped
```

Exit code 0. `npm` also prints a `> demo` header before the first `demo:` line.

After `demo: validator stopped` that RPC port is down, and the timeline of that run is gone with the ledger. The stage machine keeps the validator from step 2 up for the whole slot.

## Short slot (about 2.5 minutes)

The fallback laptop is already past step 5: validator up, program deployed, page open, met report submitted, clock line already `past report_deadline`. Skip the toolchain, the boot, and the first wait.

| Step | Budget |
| --- | --- |
| Click **Crank**. The figure stayed 500 and the outcome is Met. | 0:20 |
| Optional: **Matching fixture**, **Check commitment**, read `match`. Skip the tampered file. Period 0 is still current. | 0:20 |
| **Open next period**, then **Submit miss** as the next click, while the new clock line says `still at or before`. The sentence on 6.228% against 5.000% waits until that report is on the page. | 0:20 |
| Wait out the new deadline, click **Crank**, read 525 and the timeline arrow 500 → 525. | 1:20 |
| | **2:20** |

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
