# Demo runbook

Timed stage script for the judges. The issuer is Busan Port Authority (부산항만공사, BPA). The KPI is the non-clean-fuel share of Busan port bunkering supply, in **%**. Lower is better. An 외부 검증기관 signs the figure. Same program as the [demo script](PLAN.md#demo-script-same-code-both-outcomes): an on-time share at or under the target leaves the coupon at **500 bp**, and a share above the target steps it to **525 bp**. The one-command rehearsal is [DEMO.md](DEMO.md). The page that the room looks at is the Vite app: the coupon figure on the navy stage, the [bond timeline](../frontend/src/BondTimeline.tsx), and the auditor check in the work area beside it. At a wide window, including 1920, 1440, and 1280, the stage stays on the left and the work area scrolls on the right. Below about 1100px the work area stacks under the stage.

Do the build before the slot. The clock below starts at the toolchain check, with `anchor build` already finished. **로컬 데모 시작** stores the report deadline as the Clock sysvar plus 40 seconds, and it does that before the page paints 500 bp. **달성 제출** is the next click after that figure appears. The same rule applies to **미달 제출** after **다음 기간 열기**. Talking that can wait sits after the on-time click, or after crank. A short slot is the last section before the fallback.

## What to say about the money, the route, and the KPI

Three lines for the talk and for questions. They match [the README section](../README.md#proceeds-the-arctic-route-and-the-kpi-scope). None of them is on the page.

- **KPI.** Say `부산항 벙커링 공급량 중 비청정 연료 비중, 낮을수록 좋습니다`. Do not say `부산항 출항 선박의 청정 연료 비중`: the figure counts tonnes supplied at the port, not ships, and it does not split out Arctic sailings.
- **Money.** `조달 자금은 부산신항 친환경 복합에너지 터미널의 저·무탄소 연료 공급 인프라에 우선 배정합니다. 인프라가 늘면 비청정 비중이 내려갑니다.` It is an intended allocation. The demo takes no payment for the bond units, and the coupon depends on the KPI only. The coupon and the principal it does pay are in a demo token, a stand-in for a KRW stablecoin.
- **Route.** `북극항로 선박이 부산에서 청정 연료를 급유할 수 있게 만드는 채권입니다. 항로 자체를 지원하거나 항로의 배출을 재지는 않습니다.` The Arctic-departure figure is a roadmap item.

## Addresses that stay put

The UI admin, the investor, and the outsider are fixed seeds. These addresses are the same on every clean validator.

| What the page shows | Address |
| --- | --- |
| Program | `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo` |
| Bond | `GtomheLyMka6LhgCSZteybeGmBqyJW3LrsGWBiApQxGX` |
| External verifier | `CvW3jokvNh48yGaff2rNHM4ijur3hGgRCP55UQqqCBJA` |
| Allowlisted wallet | `4f4Zqmmh3Ke8mom6oPeVm5a7piRCFArDo42gc9WZLpH3` |
| Second wallet | `JB6L2CygGVdjU7DkNoVxCcYAGHUUww1hyqhDAnWYsPe2` |

On the page, the bond line under the action buttons shows `Gtom...QxGX`. A report row shows the verifier as `CvW3...CBJA`. The title tooltip on either one is the full address. The allowlisted wallet and the second wallet keep these full addresses inside the `지갑` disclosure. `마지막 서명` after **로컬 데모 시작** is still the full bond address.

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
| 4. 로컬 데모 시작 | **500 bp**, `남은 시간` counting, clock line still `이전입니다` | 0:10 |
| 5. 달성 제출, the next click | On-time 3.114, no rating letter, coupon still 500 | 0:05 |
| 6. Auditor hash-verify | `일치`, then `불일치`, while period 0 is current | 0:45 |
| 7. Crank the met period, then 이자 지급 | Outcome Met, timeline 500 → 500, coupon 50,000,000원, then the reading | 1:30 |
| 8. 다음 기간 열기 | Period 1, Open, a new 40-second deadline | 0:10 |
| 9. 미달 제출, the next click | On-time 6.228, no rating letter, coupon still 500 | 0:10 |
| 10. Crank the miss period, then 이자 지급 and 만기 상환 | **525 bp**, `stepped_up`, timeline 500 → 525, coupon at 525 bp, principal back | 1:40 |
| 11. Late report (optional) | Late 3.114, coupon stays 525, second crank refused | 0:40 |
| | | **8:00** |

Steps 3 and the reading after each crank are where the sentences go. Steps 4 and 5 are one motion: the 40-second deadline is already running when 500 bp appears, and a full minute of talk before **달성 제출** stores that report in the late slot. Crank then sees an empty on-time slot, outcome MissedAbsent, and the coupon steps to 525 bp. Steps 8 and 9 are the same motion on the new deadline. Step 6 fits in the seconds that remain after the met report is on time. If the clock line has already flipped to `지났습니다`, crank first, then do step 6 before **다음 기간 열기**. The on-time hash is unchanged by crank.

## Shortcut: one command

`npm run stage`, from the repo root, does sections 2 and 3 below: a fresh validator with the program loaded, then the page, then the browser. It builds first when `target/deploy/slb_bond.so` is missing. Ctrl-C stops the validator and the page. Use it for rehearsal and as the fast way back after a reset. The sections below are the same steps by hand, with the expected output of each.

```bash
npm run stage               # install if needed, build if needed, validator, page, browser
npm run stage -- --build    # run `anchor build --ignore-keys` first, even when the binary exists
npm run stage -- --no-open  # start everything, leave the browser alone
npm run stage -- --help     # print this list
npm run stage:spc           # the same, with a real Solana Private Channels gateway in Docker
```

`npm run stage:spc` needs Docker running. Between the validator and the page it starts the Private Channels v1.0.0 stack on `127.0.0.1:38899` (`npm run spc -- up`; the first run pulls about 1 GB, later runs take under a minute) and points the page at it. The page then needs the operator token for **채널에서 불러오기**: run the `pbcopy < target/spc-local/operator.token` line the script prints and paste into the token box. Without the token the page shows `getTransaction failed (-32001)`, which is the gateway refusing a reader who is not an operator. Ctrl-C leaves the channel stack running. `npm run spc -- down` stops it. Rehearse with the same command you will use on stage.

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

The work area reads the chain and sends nothing except the action buttons.

- One process line at the top: `기간 개설`, `데이터 · 서명`, `온체인 기록`, `기한 후 Crank`, `쿠폰 확정`, joined by brass hairlines. The current step is bold with a brass underline. Done steps are muted. With no on-time report at the deadline, steps 2 and 3 are struck through, and a screen reader hears `건너뜀`. The sentence under that line, directly above the buttons, says what just happened and which button is next. There is no separate `Demo steps` heading.
- `공급량`, under the facts row: fuel, tonnes, and `청정` or `비청정`. The calculation under a brass rule reads `비청정 3,114 t ÷ 전체 100,000 t = 3.114%` and `목표 5.000%와 비교`, then `달성. 쿠폰은 500 bp를 유지합니다.` or `미달. 쿠폰이 525 bp로 오릅니다.` After the one step-up: `이미 올랐으므로 쿠폰은 다시 움직이지 않습니다.` Footnote: `청정 연료는 암모니아, 바이오연료, 수소, 메탄올이며, LNG는 청정으로 세지 않습니다.` One sentence: `달성 비중과 commitment 해시는 체인에 올라갑니다. 공급 행과 salt는 체인 밖에 남습니다. 감사인은 공개된 문서를 다시 해시합니다.` Values sit behind `온체인 · 오프체인 값`. `달성` and `미달` are the text toggle. The sentence says `기간 N이 이 문서를 보유합니다 (기한 내)` or `(지연)`, or `달성 제출을 누르면 이 문서가 전송됩니다` / `미달 제출을 누르면 이 문서가 전송됩니다`. The rows carry the only example-data label: `공급량 수치는 데모용 예시 데이터이며 부산항만공사 통계가 아닙니다.` `해시 대조` in that block scrolls to the check.

The page shows:

- A context line at the top of the stage: `부산항, 북극항로 출발항 · 비청정 연료 비중`. That line names the route and the non-clean-fuel share. Lower is better. The measured KPI is the non-clean-fuel share of Busan port bunkering supply.
- Issuer line `부산항만공사`, tag `데모 · 로컬넷`, title `BPA 북극항로 연계 지속가능연계채권`. Under it, `Solana Token-2022`.
- The coupon rule, on a brass rule: `비청정 연료 비중이 목표 이하면 쿠폰은 500 bp를 유지합니다. 목표를 넘거나 기한까지 보고가 없으면 525 bp로 한 번 오르고, 이후에는 내려가지 않습니다.` Then `부산항 벙커링 공급의 비청정 연료 비중입니다. 낮을수록 좋습니다. 외부 검증기관이 수치에 서명합니다.` The example-data sentence is not on the stage. It is the one label on the supply rows.
- `Clock sysvar를 아직 읽지 못했습니다.` in a small mono caption.
- `이 검증기에는 아직 데모 채권이 없습니다.` The disclaimer sits at the bottom of the navy stage.
- In the work area, the process line, then the sentence, then the button **로컬 데모 시작**. That button has the navy fill and brass ring. It is the next click. There is no countdown until a period exists.
- The auditor check is already on this empty page. It sits directly under `공급량` and above the timeline, headed `해시 대조`, with a brass hairline rather than a card. Its first line says `아직 체인에 비교할 보고가 없습니다. 보고를 제출하면 그 commitment와 대조합니다.` Once a report is on chain, that line names the period, the slot, and the commitment (`기간 0 기한 내 commitment 13bf0474…9574와 대조합니다.`). Under it, `고정된 데모 문서입니다. 원본은 공개 체인 밖에 있고, 체인에는 해시와 서명, 그리고 원본을 실은 프라이빗 채널 트랜잭션의 서명만 있습니다.` The KPI box is `fixtures/auditor/matching.json` (`busan-port-bunkering-supply/v1`, `example_data` true, the same lines as `fixtures/bunkering/share-met.json`) and the salt box is 32 bytes of `0xA5`. Leave both. **해시 확인** before a report has no on-chain hash to compare. The check in step 6 is the one that reads a report.
- Bond timeline: `이 검증기에는 채권 계정이 없습니다.` The long fixture note sits behind `데모 문서`.
- At the foot of the work area: `http://127.0.0.1:8899`을 2초마다 조회합니다. 새 기간의 보고 기한은 약 40초 뒤입니다.

Read the title here. **로컬 데모 시작** is what starts the 40-second clock.

## 4. 로컬 데모 시작 (0:10)

Click **로컬 데모 시작**. When the figure shows 500 bp, the clock line should still say `이전입니다`, and `남은 시간` should be counting. Step 5 is the next click. If that line already says `지났습니다`, startup took the whole window. Reset the validator and deploy again, then repeat this step, so the met report is not written into the late slot.

The figure, the target bar, and `남은 시간` are on the navy stage. Under `Non-clean-fuel share of Busan port bunkering supply. Lower is better. An 외부 검증기관 signs the figure.` is one line, `기간 0 · 진행 · 보고 없음`. Above the clock line: `공급량 수치는 데모용 예시 데이터이며 부산항만공사 통계가 아닙니다.` · `Supply figures are example data for this demo, not a BPA statistic.` The clock line is a small mono caption under that bar. The polls sentence stays at the foot of the work area. The process line is the first block in the work area. The sentence sits directly above the action buttons. Deadline, supply ID, and the bond line sit once, in one row under those buttons. The account-field note sits behind `공급 ID 필드`.

Expected, within a few seconds:

- The big figure is `500 bp`. Under it, `기본 금리입니다. 목표를 달성하는 동안 유지됩니다.`
- `기간이 확정되면 이 금리로 그 기간의 이자를 지급합니다. 지급 토큰은 데모용 원화 대역 토큰입니다.` The compounding formula sits behind `복리 산식`.
- `이자 · 원금`, in the work area above `공급량`: `투자자 수령액` `0원`, `액면 1,000,000원 / 단위`, a maturity about 90 seconds ahead, and one row, `원금` `1,000,000,000원` `만기 전`. **이자 지급** and **만기 상환** are disabled.
- A small mono caption reads `Bond.current_rate_bps 500 · mint current_rate 500`. There is no `stepped_up` on this line.
- The target bar marks `5.000%` below the track and, with no report, `보고 없음` above it. The attained figure, when there is one, sits clear of the track. A line under the caption reads `기간 0 · 진행 · 보고 없음`. Supply ID `1234567` and the bond line `Gtom...QxGX` are in the one facts row. The full address is the title tooltip. Open `공급 ID 필드` for `vessel_imo`.
- The deadline is a UTC time about 40 seconds ahead, in that same facts row. On the stage, the label `남은 시간` sits over a figure that counts down one second at a time from the last clock sample, for example `0:32`. A brass bar under that figure shrinks as the seconds fall. It snaps instead of sliding when the window asks for reduced motion. The mono caption under the bar reads `Clock sysvar <now>은 report_deadline <deadline> 이전입니다.`
- One `Reports` row: `기한 내` `없음`, and `지연` `없음`. It sits under the timeline. The `해시 대조` block is above the timeline, under `공급량`. The stage line reads `기간 0 · 진행 · 보고 없음`.
- Wallets, along the bottom of the stage: `새 토큰 계정은 동결로 시작합니다. 허용된 지갑만 해제됩니다.`, then `허용 지갑` with a green `해제` badge, and `두 번째 지갑` with a grey `동결` badge.
- Open `지갑` for the full lines: `허용 지갑. 4f4Zqmmh3Ke8mom6oPeVm5a7piRCFArDo42gc9WZLpH3 · 잔액 1000 · 해제. 1000 단위 보유.` and `두 번째 지갑. JB6L2CygGVdjU7DkNoVxCcYAGHUUww1hyqhDAnWYsPe2 · 잔액 0 · 동결. 계정이 동결된 채로 남습니다.`
- **달성 제출** has the navy fill and brass ring. **Crank** is disabled, with `기한이 지나야 Crank를 누를 수 있습니다.` **미달 제출** and **다음 기간 열기** are enabled. Leave **다음 기간 열기** alone until step 8. **달성 제출** is the next click.
- Near the bottom of the right column, under the `Reports` row, `마지막 서명` is the bond address `GtomheLyMka6LhgCSZteybeGmBqyJW3LrsGWBiApQxGX`. Later clicks replace that line with a transaction signature.
- Bond timeline table, period 0: outcome `진행`, attained `보고 없음`, coupon written `미기록`. Above the table: `기준 500 bp · 가산 25 bp · 현재 500 bp`.
- Open `쿠폰 기록` on that row. It holds `목표 5.000% (5000000)`, `달성 보고 없음`, `이전 500 bp → 이후 미기록`, and the unset placeholder: `rate_after_bps 0 (진행 중, 쿠폰 아님)`, `cranked_at 0`, `on_time_attained_scaled 0`, and `on_time_commitment` `데모에서 쓰지 않음`. `이후 미기록` is that placeholder. The record stays this way until crank.

## 5. Met path, submit (0:05)

Click **달성 제출** while the clock line says `이전입니다` and the `남은 시간` figure is still counting. This is the next click after step 4, in the same breath. The deadline was stored when **로컬 데모 시작** began, which is a few seconds before the figure appeared, so the `남은 시간` figure already shows less than `0:40`.

This commits `fixtures/auditor/matching.json`: Busan bunkering supply, VLSFO 2000 t, LNG 1114 t, methanol 96886 t. The stated clean set (ammonia, biofuel, hydrogen, methanol; LNG excluded) makes the non-clean share 3.114% (`3114000`). The screen labels the attained figure `3.114%`, which is under the target `5.000%`. A click after the line has flipped to `지났습니다` writes the late slot. The on-time slot stays empty, and step 7 then steps the coupon to 525 bp with outcome MissedAbsent.

Expected:

- The big figure stays `500 bp`. The rate moves at crank time.
- The stage line reads `기간 0 · 진행 · 기한 내`.
- The `Reports` row, `기한 내`: `3.114%, 외부 검증기관 CvW3...CBJA`, then the submit time. The full verifier address is the title tooltip. The row has no rating letter. The target bar's attained mark reads `3.114%`, above the track and to the left of the `5.000%` target.
- `지연` stays `없음`.
- On the next timeline poll (about 2 seconds) the table attained cell reads `3.114%`. Open `쿠폰 기록` for `달성 3.114% (3114000), 기한 내 보고, 아직 복사 전` and `이후 미기록`.
- That same disclosure is still the placeholder: `rate_after_bps 0 (진행 중, 쿠폰 아님)`, `cranked_at 0`, `on_time_attained_scaled 0`, and `on_time_commitment` `데모에서 쓰지 않음`.
- **Crank** stays disabled while the clock line says `이전입니다`. It is the gray disabled button with the brass ring, and the hint `기한이 지나야 Crank를 누를 수 있습니다.` stays. The navy fill appears when Crank enables. The `남은 시간` figure is still counting.

## 6. Auditor hash-verify (0:45)

Do this while period 0 is still the current period, after **달성 제출** and before **다음 기간 열기**. Use the seconds that remain while the clock line says `이전입니다`. If that line has flipped to `지났습니다`, do step 7 first, then come back to this check before **다음 기간 열기**. Crank leaves the on-time commitment in place.

The panel opens with `고정된 데모 문서입니다. 원본은 공개 체인 밖에 있고, 체인에는 해시와 서명, 그리고 원본을 실은 프라이빗 채널 트랜잭션의 서명만 있습니다.` **채널에서 불러오기** fills the KPI box and the salt box from that channel transaction (the dev server's in-memory stub at `/channel`, or the real gateway under `npm run stage:spc`); the token box stays empty for the stub and takes the operator token for the real gateway. It compares the KPI box to that period's on-time commitment. The salt box is already 32 bytes of `0xA5` (`a5` sixty-four times). Leave it. The panel sits in the work area, under `공급량` and above the timeline. While period 0 is the only row, the `해시 대조` heading and the fixture buttons are on the first screen of the work area. The navy stage stays put. Scroll the work area if a later period pushes the check down.

The KPI box starts as `fixtures/auditor/matching.json` (the met bunkering example, VLSFO tonnes `2000`). Click **해시 확인**, the navy button. The result is the word, one line on what it means, the number line, then the two hashes.

Expected:

- The word `일치`.
- Under it, `공개된 문서의 해시가 체인의 기록과 같습니다. 제출된 뒤 바뀌지 않았습니다.`
- Then `문서에서 계산한 비중 3.114% = 체인의 attained 3.114%.` The check recomputes the share from the document's rows and compares it with the signed number. A hash match alone would not show the number came from this document.
- `기한 내 체인 13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`
- `재계산 13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`

Click **변조 문서** (VLSFO tonnes `2001`), then **해시 확인** again.

Expected:

- The word `불일치`. There is no share line: the document is not the committed one, so its number says nothing about the report.
- The on-chain line stays `13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`.
- `재계산 678e261add75b9a1ef612035ff7507f6acd8064bb935210874a99463b62d5fec`

The coupon is still 500. The same two hashes come from the CLI, from the repo root:

```bash
npm run verifier -- commit --fixture fixtures/auditor/matching.json --salt a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5
npm run verifier -- commit --fixture fixtures/auditor/tampered.json --salt a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5
```

After npm's script header, each command prints the canonical JSON, then the hex above.

### Optional: a report whose number is not its document's (0:30)

A third result exists: `수치 불일치`. Under the four step buttons, the red dashed box holds **잘못된 보고 제출**. It sends a report for the current period with the miss document's commitment and the met number, `3114000`. Click it while the clock line says `이전입니다`, in place of **달성 제출**, or after it: the verifier may replace its own on-time report.

Expected:

- The target bar on the stage reads `3.114%`, under the target. The chain has the signed number.
- `공급량` switches to `미달`, with the red sentence `기간 0이 이 문서를 보유합니다 (기한 내) · 수치 불일치.`, the line `이 문서대로라면 미달입니다.`, and the red note `서명된 수치가 이 문서와 다릅니다.`
- **일치 문서**, then **해시 확인**: the red word `수치 불일치`, the line `문서에서 계산한 비중 6.228% ≠ 체인의 attained 3.114%.`, and two equal hashes.
- **Crank**, after the deadline: outcome `달성`, coupon `500 bp`. The program uses the signed number.

Say it plainly: the auditor finds this off chain, and the program does not act on it. A penalty for a disproven report is not built.

Doing this on period 0 leaves period 0 as Met on a false number. The rest of the script still works. For a clean run, reset the validator afterwards.

## 7. Met path, crank (1:30)

Wait until the clock line reads `Clock sysvar <now>이 report_deadline <deadline>을 지났습니다.` Under the label `보고 기한`, a quieter line already reads `기한 경과`, a second or two earlier, because it ticks between polls. It is not a second big figure. The brass bar is gone. **Crank** enables on the poll that flips the clock line, the hint goes away, and the button takes the navy fill while keeping the brass ring. Click **Crank**.

Expected:

- The big figure stays `500 bp`. It does not count.
- `Bond.current_rate_bps 500 · mint current_rate 500`.
- The stage line reads `기간 0 · 달성 · 기한 내`.
- Bond timeline, period 0: outcome `달성`, attained `3.114%`, coupon written `500 bp`.
- Open `쿠폰 기록`: `달성 3.114% (3114000)`, `이전 500 bp → 이후 500 bp`, `rate_after_bps 500`, `on_time_attained_scaled 3114000`, `on_time_commitment` `13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`.
- **Crank** is disabled again. **이자 지급** has the navy fill and brass ring, and `이자 · 원금` shows a `기간 0 이자` row, `50,000,000원`, `지급 대기`.

Click **이자 지급**. One instruction pays the period 0 coupon to every holder; the demo has one.

- `투자자 수령액` reads `50,000,000원`. The `기간 0 이자` row reads `500 bp`, `50,000원`, `50,000,000원`, `지급 완료`.
- **다음 기간 열기** has the navy fill and brass ring. It also works before **이자 지급**. The coupon button pays the oldest unpaid period first, so a skipped period 0 takes one more click later. Pay first to keep the sentences on the page simple.

## 8. Open the next period (0:10)

Click **다음 기간 열기**. Step 9 is the next click. This click stores a new deadline 40 seconds ahead, the same way step 4 did.

Expected:

- The big figure stays `500 bp`.
- The stage line reads `기간 1 · 진행 · 보고 없음`.
- A new deadline about 40 seconds ahead. `남은 시간` starts again over the shrinking bar, and the clock line says `이전입니다` that new deadline.
- The `Reports` row reads `기한 내` `없음` and `지연` `없음`. Period 0 stays on the timeline as 달성, 500 bp.
- Period 1 on the timeline: `진행`, attained `보고 없음`, coupon written `미기록`.
- Open period 1's `쿠폰 기록`. It holds `달성 보고 없음`, `이전 500 bp → 이후 미기록`, and the open placeholder: `rate_after_bps 0 (진행 중, 쿠폰 아님)`, `cranked_at 0`, `on_time_attained_scaled 0`, and `on_time_commitment` `데모에서 쓰지 않음`.
- **미달 제출** has the navy fill and brass ring. **Crank** is disabled again, with `기한이 지나야 Crank를 누를 수 있습니다.`

The auditor panel follows the current period. A check now, with no report on period 1, says the period has no commitment to compare. The match in step 6 is the one the room already saw.

After step 9, **일치 문서** loads the miss document for period 1 (`fixtures/bunkering/share-miss-period-1.json`), and **해시 확인** shows `일치` against `db9bc9776de191b6789c0916cacb74c7ba250a6598867be9c18f71b7b69daa3d`. The button picks the met or the miss document whose commitment the current period holds. With no report it loads the period-0 met fixture.

## 9. Miss path, submit (0:10)

Click **미달 제출** while the new clock line says `이전입니다`. This is the first action after step 8. This commits `fixtures/bunkering/share-miss.json` with `period_index` 1 (the same lines as `fixtures/bunkering/share-miss-period-1.json`): Busan bunkering supply, VLSFO 4000 t, LNG 2228 t, methanol 93772 t. The stated clean set (ammonia, biofuel, hydrogen, methanol; LNG excluded) makes the non-clean share 6.228% (`6228000`). The screen labels the attained figure `6.228%`, which is above the target `5.000%`. The page hashes that document at period index 1. A click after the line has flipped to `지났습니다` writes the late slot, and step 10 then treats the period as missed with no on-time report.

Expected:

- The big figure stays `500 bp`.
- The stage line reads `기간 1 · 진행 · 기한 내`.
- The `Reports` row, `기한 내`: `6.228%, 외부 검증기관 CvW3...CBJA`. No rating letter. The full verifier address is the title tooltip. The target bar's attained mark reads `6.228%`, above the track and to the right of the `5.000%` target.
- Period 1 stays open until crank. Open `쿠폰 기록`: `달성 6.228% (6228000), 기한 내 보고, 아직 복사 전`, `이전 500 bp → 이후 미기록`, `rate_after_bps 0 (진행 중, 쿠폰 아님)`, `cranked_at 0`, `on_time_attained_scaled 0`, and `on_time_commitment` `데모에서 쓰지 않음`. The attained cell updates on the next poll.
- **Crank** stays disabled until the new deadline passes. It is the gray disabled button with the brass ring, and the hint `기한이 지나야 Crank를 누를 수 있습니다.` is back. The navy fill appears when Crank enables.

## 10. Miss path, crank (1:40)

When the clock line says the new deadline is past, click **Crank**.

Expected:

- The big figure counts from 500 to 525, then holds `525 bp`. It does not count again on the next poll. With reduced motion it shows `525 bp` immediately. Under it, `목표 미달 뒤 500 bp에서 올랐습니다. 다시 내려가지 않습니다.`
- `Bond.current_rate_bps 525 · mint current_rate 525 · stepped_up`.
- The stage line reads `기간 1 · 미달 · 기한 내`.
- Bond timeline coupon line: `기준 500 bp · 가산 25 bp · 현재 525 bp · stepped_up`.
- Period 0 is unchanged: Met, 500 → 500.
- Period 1 fades in: outcome `미달`, attained `6.228%`, coupon written `525 bp`. Open `쿠폰 기록`: `달성 6.228% (6228000)`, `이전 500 bp → 이후 525 bp`, `rate_after_bps 525`, `on_time_attained_scaled 6228000`, and `on_time_commitment` `db9bc9776de191b6789c0916cacb74c7ba250a6598867be9c18f71b7b69daa3d`.
- **Crank** is disabled again. **이자 지급** has the brass ring.

Click **이자 지급**. The missed period pays the stepped rate.

- The `기간 1 이자` row reads `525 bp`, `52,500원`, `52,500,000원`, `지급 완료`. `투자자 수령액` reads `102,500,000원`.
- **만기 상환** enables when the Clock sysvar reaches the maturity, 90 seconds after step 4. By this point it usually has. Before that, a hint under the buttons says the button waits for the maturity.

Click **만기 상환**. One transaction funds the principal and redeems it; the demo admin and the demo investor both sign.

- `투자자 수령액` reads `1,102,500,000원`. The `원금` row reads `상환 완료 · 채권 소각`.
- The allowlisted wallet's balance is `0`: the units were burned.
- No button has the brass ring. The redemption is the last scripted click. Step 11 still works after it.

## 11. Late report (optional, 0:40)

The deadline on period 1 is already past. Click **달성 제출** once more. The program stores that signature in the late slot and leaves the on-time slot and the coupon alone. The late commitment is the met document with `period_index` 1, so it is not the period-0 hash `13bf0474…9574`.

Expected:

- The big figure stays `525 bp`, with `stepped_up` still on the line.
- `기한 내` is still `6.228%, 외부 검증기관 CvW3...CBJA`.
- `지연`: `3.114%, 외부 검증기관 CvW3...CBJA`, then the submit time. No rating letter on either row.
- Open period 1's `쿠폰 기록` for `지연 보고 3.114% (3114000). Crank는 쿠폰 기록에 넣지 않습니다.` The coupon record stays `rate_after_bps 525` and the on-time attained stays `6228000`.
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
demo: settlement payment_mint=<mint> (demo stand-in for a KRW stablecoin) face_value=1000000 maturity=<unix> issuer_cash=2000000000
demo: redeem before maturity refused (NotMatured)
demo: submitted fixtures/bunkering/share-met.json attained=3114000 rating=A
demo: clock <unix> passed period 0 deadline <unix>
demo: cranked period 0 outcome=Met current_rate_bps=500 mint_current_rate=500
demo: paid period 0 coupon at 500 bp: 50000 per unit x 1000 units = 50000000; investor cash=50000000
demo: opened period 1 deadline=<unix> target_scaled=5000000
demo: submitted fixtures/bunkering/share-miss-period-1.json attained=6228000 rating=E
demo: clock <unix> passed period 1 deadline <unix>
demo: cranked period 1 outcome=MissedAboveTarget current_rate_bps=525 mint_current_rate=525
demo: paid period 1 coupon at 525 bp: 52500 per unit x 1000 units = 52500000; investor cash=102500000
demo: clock <unix> reached maturity <unix>
demo: redeemed 1000 units at maturity: principal 1000000000 paid; investor cash=1102500000 bond units=0 supply=0
demo: ok
demo: validator stopped
```

Exit code 0. `npm` also prints a `> demo` header before the first `demo:` line.

After `demo: validator stopped` that RPC port is down, and the timeline of that run is gone with the ledger. The stage machine keeps the validator from step 2 up for the whole slot.

## Short slot (about 2.5 minutes)

The fallback laptop is already past step 5: validator up, program deployed, page open, met report submitted, clock line already `past report_deadline`. Skip the toolchain, the boot, and the first wait.

| Step | Budget |
| --- | --- |
| Click **Crank**, then **이자 지급**. The figure stayed 500, the outcome is Met, and the investor has 50,000,000원. | 0:20 |
| Optional: **일치 문서**, **해시 확인**, read `일치`. Skip the tampered file. Period 0 is still current. | 0:20 |
| **다음 기간 열기**, then **미달 제출** as the next click, while the new clock line says `이전입니다`. The sentence on 6.228% against 5.000% waits until that report is on the page. | 0:20 |
| Wait out the new deadline, click **Crank**, read 525 and the timeline arrow 500 → 525. Then **이자 지급** and **만기 상환**. | 1:20 |
| | **2:20** |

Skip step 11. The late report is the beat you drop first.

When the page is not up, the short command is the rehearsal with 10 and 5 second windows. That prints both outcomes and then stops the validator. It has no auditor panel and no late report.

## Fallback

Prepare a second laptop on the same commit before the slot. Run steps 1–5 there and leave the page open. The useful state is: met report already on period 0, clock line already past that deadline, **Crank** enabled, figure still 500. A crank does not expire. An hour of waiting is fine. Do not click **다음 기간 열기** until you are in front of the room. That click starts a new 40-second deadline.

If the stage validator dies, or the page shows an RPC error against `http://127.0.0.1:8899`:

- Leave the broken ledger alone. A `--reset` wipes the bond, including a met report that was already in.
- Point the projector at the second laptop and continue from **Crank** (step 7), then the miss path.
- Localhost does not use the hall network. A failure to reach `127.0.0.1:8899` is this machine's validator process. Devnet is a separate rehearsal. The live proof stays on the local validator.

If the second laptop was cranked already, the screen shows 500 bp and the stage line `기간 0 · 달성 · 기한 내`. Start at **다음 기간 열기** and spend the slot on the step to 525.

If both validators are down, read the saved rehearsal log. The two lines that carry the demo are:

```text
demo: cranked period 0 outcome=Met current_rate_bps=500 mint_current_rate=500
demo: cranked period 1 outcome=MissedAboveTarget current_rate_bps=525 mint_current_rate=525
```

A warm machine, with `anchor build` already done, gets a new validator and a new deploy up in about a minute, then **로컬 데모 시작** begins a fresh 40-second deadline. The cold `anchor build` is the long part, which is why the second laptop is built before the slot.

`npm run demo` on a port that is already taken prints `already serving` and exits. Stop the other validator, or pass `--rpc-port`. A Solana CLI other than 4.1.2 prints `need Solana CLI 4.1.2` and exits before the validator starts.
