# Demo runbook

Timed stage script for the judges. The issuer is Busan Port Authority (부산항만공사, BPA). The KPI is the non-clean-fuel share of Busan port bunkering supply, in **%**. Lower is better. An 외부 검증기관 signs the figure. Same program as the [demo script](PLAN.md#demo-script-same-code-both-outcomes): an on-time share at or under the target leaves the coupon at **500 bp**, and a share above the target steps it to **525 bp**. The one-command rehearsal is [DEMO.md](DEMO.md). The page that the room looks at is the Vite app, in two halves. The navy stage on the left holds still: the coupon figure and its one step, the submitted share against the target, and one row per period (the [period rows](../frontend/src/BondTimeline.tsx)). The right half shows one step of the demo at a time: `시작`, `보고`, `감사`, `Crank`, `이자 지급`, then `다음 기간` or `만기 상환`. A step holds its buttons, the data it produced, and the transactions it sent. The `TX 로그` bar under the steps lists every transaction of the run. At a wide window, including 1920, 1440, and 1280, the halves sit side by side. Below 1100px the steps stack under the stage.

Do the build before the slot. The clock below starts at the toolchain check, with `anchor build` already finished. **로컬 데모 시작** stores the report deadline as the Clock sysvar plus 40 seconds, and it does that before the page fills in the start step. After a click the page stays on that step, so the room can read what it produced; the filled `다음: …` button in the step heading moves on. **달성 제출** is therefore two clicks after the start: `다음: 보고`, then the button. **미달 제출** is one click after **다음 기간 열기**, which opens the new period on its report step. Talking that can wait sits after the on-time click, or after crank. A short slot is the last section before the fallback.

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

On the page, the `시작` step lists the bond as `GtomheLy…BiApQxGX`, the allowlisted wallet as `4f4Zqmmh…c9WZLpH3`, and the second wallet as `JB6L2Cyg…AnWYsPe2`. The `보고` step shows the verifier as `CvW3jokv…UQqqCBJA`. Every shortened address, hash, and signature keeps the full value as its tooltip, and the copy button beside it copies the full value.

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
| 3. Open the UI | Title, the coupon stair, six steps with `시작` on screen | 1:20 |
| 4. 로컬 데모 시작 | **500 bp**, `보고 기한` counting on the stage, six transactions on the step | 0:10 |
| 5. `다음: 보고`, then 달성 제출 | `제출 3.114%`, `달성 · Crank 전`, commitment and channel TX, coupon still 500 | 0:05 |
| 6. `다음: 감사`, the hash check | `일치`, then `불일치`, while period 0 is current | 0:45 |
| 7. Crank the met period, then 이자 지급 | Outcome Met, `500 → 500 bp`, coupon 50,000,000원, then the reading | 1:30 |
| 8. 다음 기간 열기 | Period 1 on its report step, a new 40-second deadline | 0:10 |
| 9. 미달 제출, the next click | `제출 6.228%`, `미달 · Crank 전`, coupon still 500 | 0:10 |
| 10. Crank the miss period, then 이자 지급 and 만기 상환 | **525 bp**, `stepped_up`, row `500 → 525 bp`, coupon at 525 bp, principal back | 1:40 |
| 11. Late report (optional) | `지연 슬롯` 3.114%, coupon stays 525, Crank stays off | 0:40 |
| | | **8:00** |

Steps 3 and the reading after each crank are where the sentences go. Steps 4 and 5 are one motion: the 40-second deadline is already running when 500 bp appears, and a full minute of talk before **달성 제출** stores that report in the late slot. Crank then sees an empty on-time slot, outcome MissedAbsent, and the coupon steps to 525 bp. Steps 8 and 9 are the same motion on the new deadline. Step 6 fits in the seconds that remain after the met report is on time. If the stage's `보고 기한` already reads `경과`, crank first, then open `감사` from the rail before **다음 기간 열기**. The on-time hash is unchanged by crank.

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

The page reads the chain and sends nothing except the step buttons.

Left, the navy stage:

- Issuer line `부산항만공사`, tag `데모 · 로컬넷`, title `BPA 북극항로 연계 지속가능연계채권`.
- `쿠폰 · 발행 조건` over the figure `500 bp`: the rate the bond is issued at. Beside it, the coupon rule as a stair: a solid tread `500 bp 기본`, then a dotted riser and tread `525 bp 초과 · 미제출` with `+25 bp · 한 번만`. A share over the target, or no report by the deadline, takes the one step up. There is no step down.
- `비청정 연료 비중`: `제출` `—`, `목표 · 이하` `5.000%`, and the verdict `보고 없음` under `발행 전`. The track under them marks the target. The KPI is the non-clean-fuel share of Busan port bunkering supply. Lower is better.
- `이 검증기에는 아직 데모 채권이 없습니다.` At the foot of the stage: `로컬 시연 · 공급량은 예시 데이터 · 법적 검증 아님`.

Right, the steps:

- The rail: `시작`, `보고`, `감사`, `Crank`, `이자 지급`, `다음 기간`, as numbered circles on one line. A done step is a navy circle with a check. A skipped step is a dashed circle with a dash, and a screen reader hears `건너뜀`. The step the demo is waiting on has a brass ring. The step on screen is bold with a navy underline. Every step is a button: click one to look at it, and the `현재 단계: …` or `다음: …` button in its heading leads back.
- The `시작` step is on screen: the button **로컬 데모 시작**, with the navy fill and brass ring. It is the next click. Under it, the terms: `목표` `비청정 연료 비중 5.000% 이하`, `쿠폰` `500 bp · 미달 시 +25 bp`, `발행` `1,000 단위 · 액면 1,000,000원`, `보고 기한` `시작 + 40초`, `만기` `시작 + 90초`, and the RPC URL.
- At the foot: `TX 로그 0` and `보낸 TX 없음`.

Read the title here. **로컬 데모 시작** is what starts the 40-second clock.

## 4. 로컬 데모 시작 (0:10)

Click **로컬 데모 시작**. The page stays on `시작` and fills it in. When the figure label reads `쿠폰`, the stage's `보고 기한` should be counting. Step 5 is the next two clicks. If `보고 기한` already reads `경과`, startup took the whole window. Reset the validator and deploy again, then repeat this step, so the met report is not written into the late slot.

Expected, within a few seconds:

- Stage: `쿠폰`, the figure `500 bp`, and the mono caption `Bond.current_rate_bps 500 · mint current_rate 500`. There is no `stepped_up` on this line. The brass mark on the stair sits on the `500 bp` tread.
- Stage: `비청정 연료 비중` `기간 0`, with `보고 기한` counting down one second at a time, from about `0:37`, over a brass bar that drains. The bar snaps instead of sliding when the window asks for reduced motion. `제출` `—`, verdict `보고 없음` under `기한 전`.
- Stage: `기간별 기록` with `투자자 누적 수령액` `0원`, the row `0` `—` `진행` `—` `—`, and the `원금` row: `만기까지 1:2x`, `1,000,000,000원`.
- The `시작` step: `발행 완료`. Rows: `채권` `GtomheLy…BiApQxGX`, `채권 mint`, `지급 토큰` (`데모용 원화 대역`), `허용 지갑` `4f4Zqmmh…c9WZLpH3` `잔액 1000` with a green `해제` badge, `두 번째 지갑` `JB6L2Cyg…AnWYsPe2` `잔액 0` with a grey `동결` badge, `공급 ID` `1234567`, and `액면 · 만기` `1,000,000원` with a UTC time about 90 seconds ahead. A new token account starts frozen; only the allowlisted wallet is thawed.
- Under the rows, the six transactions the click sent, each tagged `L1` with its signature and a copy button: `initialize_bond`, `add_kyc`, `mint_to_investor`, `create second wallet account`, `create payment mint`, `init_settlement`. The bar at the foot reads `TX 로그 6` and shows the last one.
- The rail: `시작` has its check, `보고` has the brass ring. The heading button `다음: 보고` has the navy fill.

## 5. Met path, submit (0:05)

Click `다음: 보고`, then **달성 제출**, while the stage's `보고 기한` is still counting. These are the next clicks after step 4, in the same breath. The deadline was stored when **로컬 데모 시작** began, a few seconds before the figure appeared, so `보고 기한` already shows less than `0:40`.

Before the click, the `보고` step shows the document it will send. **달성 제출** has the navy fill. `달성 문서` and `미달 문서` switch the preview; the line beside them reads `미전송 · share-met.json · 예시 데이터 · BPA 통계 아님`. The rows are VLSFO `2,000` `비청정`, LNG `1,114` `비청정`, methanol `96,886` `청정`, then `비청정 3,114 t ÷ 100,000 t = 3.114%`, `≤ 목표 5.000%`, and `달성 · 500 bp 유지`.

This commits `fixtures/auditor/matching.json`: Busan bunkering supply, VLSFO 2000 t, LNG 1114 t, methanol 96886 t. The stated clean set (ammonia, biofuel, hydrogen, methanol; LNG excluded) makes the non-clean share 3.114% (`3114000`). The screen labels the attained figure `3.114%`, which is under the target `5.000%`. A click after `보고 기한` reads `경과` writes the late slot. The on-time slot stays empty, and step 7 then steps the coupon to 525 bp with outcome MissedAbsent.

Expected:

- The big figure stays `500 bp`. The rate moves at crank time.
- Stage: `제출` `3.114%` in green, `≤`, `목표 · 이하` `5.000%`, and the verdict `달성` with a check under `Crank 전`. The dot on the track sits left of the target tick. The period row reads `0` `3.114%` `진행`.
- The step heading: `기한 내 제출`. The document line reads `기한 내 보유 · share-met.json · …`.
- `attained` `3.114%` `3114000` `· 기한 내`. `commitment` `13bf0474…68789574`. `채널 TX`: the signature of the private-channel transaction that carries the document. `검증기관` `CvW3jokv…UQqqCBJA` and the submit time. There is no rating letter.
- Two transactions: `채널` `memo (disclosure)`, with the same signature as the `채널 TX` row, and `L1` `submit_kpi_report`. The bar reads `TX 로그 8`.
- The heading button reads `다음: 감사`. It carries no time: the check can run now. The time left until Crank is on the stage, under `보고 기한`.

## 6. Auditor hash-verify (0:45)

Do this while period 0 is still the current period, after **달성 제출** and before **다음 기간 열기**. Use the seconds that remain while `보고 기한` is counting. If it already reads `경과`, the heading button reads `다음: Crank`: do step 7 first, then click `감사` on the rail before **다음 기간 열기**. Crank leaves the on-time commitment in place.

Click `다음: 감사`. The step is headed `감사 · 해시 대조`, `기한 내 보고`. It shows what it compares against: `commitment` `13bf0474…68789574` and the `채널 TX`. The KPI JSON box is empty. The salt box is 32 bytes of `0xA5` (`a5` sixty-four times). The `채널 토큰 · 로컬 stub은 비움` box is a password box: it stays empty for the dev server's in-memory stub at `/channel`, and takes the operator token for the real gateway under `npm run stage:spc`.

Click **채널에서 불러오기**, the filled button. It fetches that channel transaction, checks its signature in the browser, and fills the KPI box and the salt box. The line under the boxes reads `채널에서 불러옴 · 검증기관 서명 확인`. The KPI box now holds the lines of `fixtures/auditor/matching.json` (the met bunkering example, VLSFO tonnes `2000`). Click **해시 확인**. The result is the word, the comparison line, then the two hashes one above the other.

Expected:

- The word `일치`.
- Beside it, `해시 = · 문서 비중 3.114% = 체인 attained 3.114%`. The check recomputes the share from the document's rows and compares it with the signed number. A hash match alone would not show the number came from this document.
- `체인 · 기한 내` `13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`
- `재계산` `13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`

Click **변조 문서** (VLSFO tonnes `2001`), then **해시 확인** again.

Expected:

- The word `불일치`, and `해시 ≠ · 문서 또는 salt가 제출본과 다름`. There is no share comparison: the document is not the committed one, so its number says nothing about the report.
- The `체인 · 기한 내` line stays `13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`.
- `재계산` `678e261add75b9a1ef612035ff7507f6acd8064bb935210874a99463b62d5fec`, in red.

**일치 문서** fills the box with the demo document for the commitment the period holds, without the channel. It is the way back from the tampered file, and the fallback when the gateway does not answer.

The coupon is still 500. The page stays on `감사` after a check, and the heading button reads `다음: Crank · 0:xx`. The same two hashes come from the CLI, from the repo root:

```bash
npm run verifier -- commit --fixture fixtures/auditor/matching.json --salt a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5
npm run verifier -- commit --fixture fixtures/auditor/tampered.json --salt a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5
```

After npm's script header, each command prints the canonical JSON, then the hex above.

### Optional: a report whose number is not its document's (0:30)

A third result exists: `수치 불일치`. On the `보고` step, the red dashed button is **잘못된 보고 제출**. It sends a report for the current period with the miss document's commitment and the met number, `3114000`. Click it while `보고 기한` is counting, in place of **달성 제출**, or after it: the verifier may replace its own on-time report.

Expected:

- Stage: `제출` `3.114%`, `달성`. The chain has the signed number.
- The `보고` step: heading `기한 내 · 수치 불일치` in red, `미달 문서` selected, the line `문서 기준 미달`, and the red bar `수치 불일치 · 문서 6.228% ≠ 서명 3.114%`.
- `다음: 감사`, **채널에서 불러오기**, then **해시 확인**: the red word `수치 불일치`, the line `해시 = · 문서 비중 6.228% ≠ 체인 attained 3.114%`, and two equal hashes.
- **Crank**, after the deadline: outcome `Met · 달성`, coupon `500 bp`. The program uses the signed number.

Say it plainly: the auditor finds this off chain, and the program does not act on it. A penalty for a disproven report is not built.

Doing this on period 0 leaves period 0 as Met on a false number. The rest of the script still works. For a clean run, reset the validator afterwards.

## 7. Met path, crank (1:30)

Click `다음: Crank`. Until the deadline the step reads `기한 대기`: a large `보고 기한까지` countdown over a brass bar, and **Crank** disabled, grey with the brass ring. Under it: `기한 내 보고` `3.114%`, `목표` `5.000% 이하`, `예상` `달성 · 500 bp 유지`, `report_deadline`, and `Clock`. At zero the countdown reads `확인 중` until the next poll, at most two seconds. Then the heading reads `실행 가능` and the button takes the navy fill. Click **Crank**.

Expected:

- The big figure stays `500 bp`. It does not count.
- `Bond.current_rate_bps 500 · mint current_rate 500`.
- Stage: the verdict reads `달성` under `Crank 확정`, and `보고 기한` is gone. The period row reads `0` `3.114%` `달성` with a check, `500 bp`, and `대기 50,000,000원`.
- The step: heading `Met · 달성`. `쿠폰` `500 → 500 bp` `유지`. Rows: `outcome` `Met · 달성`, `기한 내 보고` `3.114%`, `목표` `5.000% 이하`, `Bond.current_rate_bps` `500`, `mint current_rate` `500`. One transaction, `crank_period`.
- **Crank** is disabled again. The heading button reads `다음: 이자 지급`.

Click `다음: 이자 지급`. The row `기간 0 이자` reads `—` `—` `50,000,000원` `지급 대기`. Click **이자 지급**. One instruction pays the period 0 coupon to every holder; the demo has one.

- `투자자 누적 수령액` reads `50,000,000원`, on the step and on the stage. The `기간 0 이자` row reads `500 bp`, `50,000원`, `50,000,000원`, `지급 완료`. One transaction, `pay_coupon`.
- The stage row for period 0 ends in `50,000,000원`.
- The heading button reads `다음: 다음 기간`.

## 8. Open the next period (0:10)

Click `다음: 다음 기간`, then **다음 기간 열기**. The page goes straight to the `보고` step of period 1. Step 9 is the next click. This click stores a new deadline 40 seconds ahead, the same way step 4 did.

Before the click, the `다음 기간` step shows `새 기간` `1`, `보고 기한` `열기 + 40초`, `목표` `5.000% 이하`, `쿠폰` `500 bp`, and `만기` with the time left. **만기 상환** beside the button is disabled. **다음 기간 열기** also works before **이자 지급**, from the rail. The coupon button pays the oldest unpaid period first, so a skipped period 0 takes one more click later. Pay first to keep the page simple.

Expected:

- The big figure stays `500 bp`.
- Stage: `기간 1`, a new `보고 기한` about 40 seconds ahead, `제출` `—`, `보고 없음`. Period 0 stays in `기간별 기록` as `달성`, `500 bp`, `50,000,000원`. A new row reads `1` `—` `진행`.
- The step: `보고 제출` `기간 1`, `미제출`. **미달 제출** has the navy fill, and `미달 문서` is selected, with `미전송 · share-miss-period-1.json · …`.
- The rail: `보고` has the brass ring, and the last step is now named `만기 상환`. The bar at the foot shows `open_next_period`.

The `감사` step follows the current period. With no report on period 1 it says `대조할 보고 없음`, and **해시 확인** shows only the recomputed hash. The match in step 6 is the one the room already saw.

After step 9, **채널에서 불러오기** loads the miss document for period 1 (`fixtures/bunkering/share-miss-period-1.json`), and **해시 확인** shows `일치` against `db9bc9776de191b6789c0916cacb74c7ba250a6598867be9c18f71b7b69daa3d`. **일치 문서** picks the met or the miss document whose commitment the current period holds. With no report it loads the period-0 met fixture.

## 9. Miss path, submit (0:10)

Click **미달 제출** while the new `보고 기한` is counting. This is the first action after step 8. This commits `fixtures/bunkering/share-miss.json` with `period_index` 1 (the same lines as `fixtures/bunkering/share-miss-period-1.json`): Busan bunkering supply, VLSFO 4000 t, LNG 2228 t, methanol 93772 t. The stated clean set (ammonia, biofuel, hydrogen, methanol; LNG excluded) makes the non-clean share 6.228% (`6228000`). The screen labels the attained figure `6.228%`, which is above the target `5.000%`. The page hashes that document at period index 1. A click after `보고 기한` reads `경과` writes the late slot, and step 10 then treats the period as missed with no on-time report.

Expected:

- The big figure stays `500 bp`.
- Stage: `제출` `6.228%` in coral, `>`, `목표 · 이하` `5.000%`, and the verdict `미달` with a cross under `Crank 전`. The dot on the track sits right of the target tick. The period row reads `1` `6.228%` `진행`.
- The step: `기한 내 제출`. Rows VLSFO `4,000`, LNG `2,228`, methanol `93,772`, then `비청정 6,228 t ÷ 100,000 t = 6.228%`, `> 목표 5.000%`, and `미달 · 500 → 525 bp`. `attained` `6.228%` `6228000` `· 기한 내`, `commitment` `db9bc977…b69daa3d`. No rating letter. Two more transactions: `memo (disclosure)` and `submit_kpi_report`.
- The heading button reads `다음: 감사`. To skip the check on this period, click `Crank` on the rail instead.

## 10. Miss path, crank (1:40)

Click `Crank` on the rail, or `다음: Crank` after a hash check. When the countdown is done and the button has the navy fill, click **Crank**.

Expected:

- The big figure counts from 500 to 525 in coral, then holds `525 bp`. It does not count again on the next poll. With reduced motion it shows `525 bp` immediately. On the stair, the mark moves to the upper tread, and the riser and that tread turn solid coral.
- `Bond.current_rate_bps 525 · mint current_rate 525 · stepped_up`.
- Stage: the verdict reads `미달` under `Crank 확정`.
- `기간별 기록`: period 0 is unchanged. The period 1 row fades in: `6.228%`, `미달` with a cross, `500 → 525 bp` with an up arrow, and `대기 52,500,000원`.
- The step: heading `MissedAboveTarget · 미달`. `쿠폰` `500 → 525 bp` with `+25 bp`, in red. Rows: `outcome` `MissedAboveTarget · 미달`, `기한 내 보고` `6.228%`, `Bond.current_rate_bps` `525 · stepped_up`, `mint current_rate` `525`. One transaction, `crank_period`.
- **Crank** is disabled again. The heading button reads `다음: 이자 지급`.

Click `다음: 이자 지급`, then **이자 지급**. The missed period pays the stepped rate.

- The `기간 1 이자` row reads `525 bp`, `52,500원`, `52,500,000원`, `지급 완료`. `투자자 누적 수령액` reads `102,500,000원`.
- The heading button reads `다음: 만기 상환`, with the time left while the maturity is still ahead.

Click it. Before the maturity the step reads `만기 대기`, with a `만기까지` countdown and **만기 상환** disabled. The maturity is 90 seconds after step 4. By this point it has usually passed: the heading reads `만기 경과` and the button has the navy fill. Rows: `원금` `1,000,000,000원 · 액면 1,000,000원 × 1,000 단위`, `이자 합계` `102,500,000원 · 2회`, `보유 단위` `1,000`, and `만기`.

Click **만기 상환**. One transaction funds the principal and redeems it; the demo admin and the demo investor both sign.

- The heading reads `상환 완료 · 채권 소각`. `투자자 누적 수령액` reads `1,102,500,000원`, with `원금 1,000,000,000원 + 이자 102,500,000원` beside it: the two coupons and the principal. `원금` reads `1,000,000,000원 · 상환 완료`, and `보유 단위` reads `0 · 소각`. One transaction, `fund_principal + redeem_principal`.
- Stage: the `원금` row reads `상환 완료 · 채권 소각`. On the `시작` step, the allowlisted wallet's balance is `0`: the units were burned.
- No button has the navy fill. The redemption is the last scripted click. The bar reads `TX 로그 16`; click it for the whole list, newest first. Step 11 still works after it.

## 11. Late report (optional, 0:40)

The deadline on period 1 is already past. Click `보고` on the rail, then **달성 제출** once more. The program stores that signature in the late slot and leaves the on-time slot and the coupon alone. The late commitment is the met document with `period_index` 1, so it is not the period-0 hash `13bf0474…9574`.

Expected:

- The big figure stays `525 bp`, with `stepped_up` still on the line.
- `attained` is still `6.228%` `6228000` `· 기한 내`.
- A new row, `지연 슬롯`: `3.114%` and the late commitment. No rating letter on either row.
- Stage: nothing moves. `제출` stays `6.228%`, the verdict stays `미달`, and the period 1 row keeps `6.228%` and `500 → 525 bp`. Crank does not read the late slot.
- On the `Crank` step, **Crank** stays disabled. The period is already closed, so the page does not send a second crank.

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

The fallback laptop is already past step 5: validator up, program deployed, page open, met report submitted, the stage's `보고 기한` already `경과`. Skip the toolchain, the boot, and the first wait.

| Step | Budget |
| --- | --- |
| On the `Crank` step, click **Crank**, then `다음: 이자 지급` and **이자 지급**. The figure stayed 500, the outcome is Met, and the investor has 50,000,000원. | 0:20 |
| Optional: `감사` on the rail, **채널에서 불러오기**, **해시 확인**, read `일치`. Skip the tampered file. Period 0 is still current. | 0:20 |
| `다음 기간` on the rail, **다음 기간 열기**, then **미달 제출** as the next click, while the new `보고 기한` is counting. The sentence on 6.228% against 5.000% waits until that report is on the page. | 0:20 |
| `Crank` on the rail. Wait out the countdown, click **Crank**, read 525 and the row `500 → 525 bp`. Then `다음: 이자 지급`, **이자 지급**, `다음: 만기 상환`, and **만기 상환**. | 1:20 |
| | **2:20** |

Skip step 11. The late report is the beat you drop first.

When the page is not up, the short command is the rehearsal with 10 and 5 second windows. That prints both outcomes and then stops the validator. It has no auditor panel and no late report.

## Fallback

Prepare a second laptop on the same commit before the slot. Run steps 1–5 there and leave the page open. The useful state is: met report already on period 0, `보고 기한` already `경과`, the `Crank` step on screen with **Crank** enabled, figure still 500. A crank does not expire. An hour of waiting is fine. Do not click **다음 기간 열기** until you are in front of the room. That click starts a new 40-second deadline.

If the stage validator dies, or the page shows an RPC error against `http://127.0.0.1:8899`:

- Leave the broken ledger alone. A `--reset` wipes the bond, including a met report that was already in.
- Point the projector at the second laptop and continue from **Crank** (step 7), then the miss path.
- Localhost does not use the hall network. A failure to reach `127.0.0.1:8899` is this machine's validator process. Devnet is a separate rehearsal. The live proof stays on the local validator.

If the second laptop was cranked already, the screen shows 500 bp and the stage verdict `달성` under `Crank 확정`. Start at **다음 기간 열기** and spend the slot on the step to 525.

If both validators are down, read the saved rehearsal log. The two lines that carry the demo are:

```text
demo: cranked period 0 outcome=Met current_rate_bps=500 mint_current_rate=500
demo: cranked period 1 outcome=MissedAboveTarget current_rate_bps=525 mint_current_rate=525
```

A warm machine, with `anchor build` already done, gets a new validator and a new deploy up in about a minute, then **로컬 데모 시작** begins a fresh 40-second deadline. The cold `anchor build` is the long part, which is why the second laptop is built before the slot.

`npm run demo` on a port that is already taken prints `already serving` and exits. Stop the other validator, or pass `--rpc-port`. A Solana CLI other than 4.1.2 prints `need Solana CLI 4.1.2` and exits before the validator starts.
