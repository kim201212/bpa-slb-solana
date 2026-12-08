# Demo runbook

Stage script for the judges. The issuer is Busan Port Authority (부산항만공사, BPA). The KPI is the non-clean-fuel share of Busan port bunkering supply, in **%**. Lower is better. An 외부 검증기관 signs the figure.

The bond on the page is five years of quarterly coupons: 20 quarters at 5.00% a year, so each quarter pays 1.25%. The KPI is tested once, in quarter 12, the end of year three. A share at or under the 5.000% target leaves the coupon at 5.00%. A share above it, or no report by the deadline, steps the coupon to 5.25%, from quarter 13. Quarter 12 itself still pays at 5.00%. The one-command rehearsal is [DEMO.md](DEMO.md).

A report alone does not close quarter 12. The bond carries an audit policy with two more keys. The `감사인` key stands for an accounting firm or a bond pricing agency (회계법인 또는 채권평가사) and puts its audit result on chain. The `확정자` key stands for the bond trustee (사채관리회사) and rules when the audit is a mismatch. Both are demo keys. The chain trusts the auditor's and the resolver's signatures; it does not read the document.

The page that the room looks at is the Vite app, in two halves. The navy stage on the left holds still: the coupon figure and its one step, the submitted share against the target, and the coupon schedule, one cell per quarter. The right half shows one step of the demo at a time: `발행`, `1~11분기 이자`, `KPI 보고`, `감사`, `KPI 확정`, `12~20분기 이자`, `만기 상환`. A step holds its buttons, the data it produced, and the transactions it sent. The `TX 로그` bar under the steps lists every transaction of the run. At 1100px and wider the halves sit side by side. Below that the steps stack under the stage. The runs this script was checked against were at 1440×900 and 1280×720.

Do the build before the slot. Five years pass in about 75 seconds of machine time. Two clocks run:

- **보고 기한**, 20 seconds. It starts when the `1~11분기 이자` step finishes and the page opens quarter 12. **미달 제출** is the next click after that. A report sent after the deadline goes to the late slot, the quarter closes as `미제출`, and the coupon steps up. The audit has no clock on stage: its window is 3,600 seconds, and the result can be sent before the deadline or after it.
- **만기**, 60 seconds after **로컬 데모 시작**. Nothing is lost when it passes. **만기 상환** enables once it has.

After a click the page stays on that step, so the room can read what it produced. The filled `다음: …` button in the step heading moves on. The talking goes before **로컬 데모 시작**, in the wait before `KPI 확정`, and after the redemption.

## What to say about the money, the route, and the KPI

Three lines for the talk and for questions. They match [the reference section](REFERENCE.md#proceeds-the-arctic-route-and-the-kpi-scope). None of them is on the page.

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

On the page, the `발행` step lists the bond as `GtomheLy…BiApQxGX`, the allowlisted wallet as `4f4Zqmmh…c9WZLpH3`, and the second wallet as `JB6L2Cyg…AnWYsPe2`. The `KPI 보고` step shows the verifier as `CvW3jokv…UQqqCBJA`. The auditor and the resolver are fixed seeds too: the `발행` step lists `감사인` `BNNDtbmN…5eobyURP` and `확정자` `AZTgtSxL…RZvkEnXD`. The payment token is a new mint on every run. The copy button beside a shortened value copies the full value.

The `Bond` address is the first bond of a stage. A bond issued after **새 채권으로 다시 시작** has another address.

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

Machine time from one scripted run at 1440×900, with no talking. The run with timestamps is the wrong-report path ([The wrong report, caught by the audit](#the-wrong-report-caught-by-the-audit)), which has one click more than the main script: the ruling. The left column is seconds since the page loaded.

| At | Step | What the room sees |
| --- | --- | --- |
| 0:05 | Page open | Title, `연 5.00%`, seven steps with `발행` on screen |
| 0:12 | **로컬 데모 시작** done | `발행 완료`, eight transactions, `만기까지` counting from under a minute |
| to 0:18 | **1~11분기 이자 지급** | Eleven coupons of 12,500,000원, one transaction a quarter. `KPI 보고` opens by itself with `보고 기한` `0:20` on the stage |
| 0:19 | **잘못된 보고 제출** done | `제출 3.114%`, `달성`, `확정 전`, coupon still 5.00% |
| 0:22 | `감사`: **채널에서 불러오기**, **해시 확인** | `수치 불일치` |
| 0:26 | **감사 결과 제출 · 불일치** done | `잠정 미달`, `확정 대기`, coupon still 5.00% |
| 0:26 to 0:42 | `KPI 확정`, waiting | `보고 기한까지` countdown. This is the place for the sentences. |
| 0:46 | **감사 인정 · 미달 확정** done | `확정 가능` |
| 0:50 | **KPI 확정** done | `연 5.00% → 연 5.25%`, `+25 bp · 13분기부터` |
| 0:57 | **12~20분기 이자 지급** done | Quarter 12 at 12,500,000원, quarters 13 to 20 at 13,125,000원 |
| 0:58 to 1:08 | `만기 상환`, waiting | `만기까지` countdown |
| 1:08 | **만기 상환** done | `투자자 누적 수령액` `1,255,000,000원` |

That run also reloaded the page once, at about 0:31, inside the wait. The main script below (**미달 제출**, **감사 결과 제출 · 일치**) has the same two waits and no ruling click. It was run end to end in a real render without timestamps.

With a presenter the waits are the same and the clicks are slower. The only click with a deadline is the report: 20 seconds from the moment `KPI 보고` opens. In the scripted run the report was on chain about one second after the step opened.

## Shortcut: one command

`npm run stage`, from the repo root, does sections 2 and 3 below: a fresh validator with the program loaded, then the page, then the browser. It builds first when `target/deploy/slb_bond.so` is missing. Ctrl-C stops the validator and the page. Use it for rehearsal and as the fast way back after a reset. The sections below are the same steps by hand, with the expected output of each.

```bash
npm run stage               # install if needed, build if needed, validator, page, browser
npm run stage -- --build    # run `anchor build --ignore-keys` first, even when the binary exists
npm run stage -- --no-open  # start everything, leave the browser alone
npm run stage -- --help     # print this list
npm run stage:spc           # the same, with a real Solana Private Channels gateway in Docker
```

`npm run stage:spc` needs Docker running. Between the validator and the page it starts the Private Channels v1.0.0 stack on `127.0.0.1:38899` (`npm run spc -- up`; the first run pulls about 1 GB, later runs take under a minute) and points the page at it. The page then needs the operator token for **채널에서 불러오기**: run the `pbcopy < target/spc-local/operator.token` line the script prints and paste into the token box. Without the token the page shows `getTransaction failed (-32001)`, which is the gateway refusing a reader who is not an operator. Ctrl-C leaves the channel stack running. `npm run spc -- down` stops it. Rehearse with the same command you will use on stage. The 20-quarter page, with or without the audit steps, has not been run against the real gateway: the run of 7 Dec 2026 was the earlier two-period page.

- It runs `npm ci` in the root and in `frontend/` when `node_modules` is missing.
- It stops with a message when port 8899 or 5173 is already in use. Stop the old validator or page first.
- Every run starts an empty chain (`--reset`). A bond from the last run is gone.
- The validator and page logs are `target/stage-logs/validator.log` and `target/stage-logs/frontend.log`.
- An unknown flag exits 2. A missing tool, a busy port, or a process that does not come up within 60 seconds exits 1.

## 1. Toolchain check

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

## 2. Start the validator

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

## 3. Open the UI

Terminal B:

```bash
cd frontend
npm run dev
```

Expected: Vite prints `Local: http://127.0.0.1:5173/`. Open that URL.

The page reads the chain and sends nothing except the step buttons.

Left, the navy stage:

- Issuer line `부산항만공사`, tag `데모 · 로컬넷`, title `BPA 북극항로 연계 지속가능연계채권`.
- `쿠폰 · 발행 조건` over the figure `연 5.00 %`. Beside it, the coupon rule as a stair: a solid tread `연 5.00% 기본`, then a dotted riser and tread `연 5.25% 한 번만` with `미달 · 미제출 시 +25 bp`. Under the figure: `분기 1.25% · 500 bp · 미달 시 13분기부터 연 5.25%`.
- `비청정 연료 비중` with `KPI 판정 12분기 · 3년차 말 1회`: `목표 · 이하` `5.000%`, and `12분기에 판정` under `발행 전`. The track under them marks the target.
- `이 검증기에는 아직 데모 채권이 없습니다.` At the foot of the stage: `로컬 시연 · 공급량은 예시 데이터 · 법적 검증 아님`.

Right, the steps:

- The rail: `발행`, `1~11분기 이자`, `KPI 보고`, `감사`, `KPI 확정`, `12~20분기 이자`, `만기 상환`, as numbered circles on one line. A done step is a navy circle with a check. A skipped step is a dashed circle. The step the demo is waiting on has a brass ring. The step on screen is bold with a navy underline. Every step is a button: click one to look at it, and the `현재 단계: …` or `다음: …` button in its heading leads back.
- The `발행` step is on screen: the button **로컬 데모 시작**, with the navy fill and brass ring. It is the next click. Under it, the terms: `만기` `5년 · 분기 이자 20회`, `쿠폰` `연 5.00% · 분기 1.25%`, `KPI 판정` `12분기 (3년차 말) · 비청정 연료 비중 5.000% 이하`, `미달 시` `13분기부터 연 5.25%`, `KPI 감사` `감사인(회계법인·채권평가사 역할) 감사 후 확정 · 불일치 시 확정자(사채관리회사 역할) 판정`, `발행` `1,000단위 × 액면 1,000,000원`, `데모 시간` `12분기 보고 기한 20초 · 만기 60초`, and the RPC URL.
- At the foot: `TX 로그 0` and `보낸 TX 없음`.

Read the title and the terms here. No clock is running yet.

## 4. 발행

Click **로컬 데모 시작**. The page stays on `발행` and fills it in. In the scripted run this took about 7 seconds.

Expected:

- Stage: the label reads `쿠폰`, the figure stays `연 5.00 %`, and the line under it gains `단위당 12,500원`.
- Stage: `이자 지급 일정` `0/20회 · 단위 원`, `투자자 누적 수령액` `0원`, and a grid of 20 cells in five rows, `1년차` to `5년차`, each `—`. Under it `12분기 KPI 판정 · 미달 시 13분기부터 연 5.25%`, and the `원금` row: `만기까지 0:5x`, `1,000,000,000원`.
- The `발행` step: `발행 완료`. Rows: `조건` `5년 · 분기 이자 20회 · 연 5.00% · KPI 판정 12분기`, `채권` `GtomheLy…BiApQxGX`, `채권 mint`, `지급 토큰` (`데모용 원화 대역`), `허용 지갑` `4f4Zqmmh…c9WZLpH3` `잔액 1000` `해제`, `두 번째 지갑` `JB6L2Cyg…AnWYsPe2` `잔액 0` `동결`, `감사인` `BNNDtbmN…5eobyURP` `회계법인·채권평가사 역할 · 데모 키`, `확정자` `AZTgtSxL…RZvkEnXD` `사채관리회사 역할 · 데모 키`, `공급 ID` `1234567`, and `액면 · 만기` `1,000,000원` with a UTC time about a minute ahead. A new token account starts frozen; only the allowlisted wallet is thawed.
- Under the rows, the eight transactions the click sent, each tagged `L1` with its signature and a copy button: `initialize_bond`, `set_schedule`, `set_audit_policy`, `add_kyc`, `mint_to_investor`, `create second wallet account`, `create payment mint`, `init_settlement`. The bar at the foot reads `TX 로그 8`. `set_audit_policy` names the two keys and gives each a 3,600-second window.
- The rail: `발행` has its check, `1~11분기 이자` has the brass ring. The heading button `다음: 1~11분기 이자` has the navy fill.

Before the next step, any step on the rail can be opened to show what is ahead. The report buttons are disabled there, under `1~11분기 이자 지급 뒤 12분기에 보고합니다.`

## 5. 1~11분기 이자

Click `다음: 1~11분기 이자`. The step reads `지급 대기`, with one row: `1~11분기` `연 5.00%` `12,500원` `12,500,000원 × 11` `137,500,000원` `예정`.

Click **1~11분기 이자 지급**. One click pays all eleven quarters. Each quarter is one transaction, `crank_period + pay_coupon + open_next_period`: close the quarter, pay its coupon, open the next one. These quarters test nothing, so none of them waits.

While it runs:

- The heading counts `지급 중 3/11`, with `4분기 지급 중` and `지급한 이자`.
- The stage cells fill with `12,500,000` one at a time, and `투자자 누적 수령액` rises by 12,500,000원 each time.
- The step lists one `L1` line per quarter, `1분기` to `11분기`.

When it ends, after about 5 seconds, the page moves to `KPI 보고` by itself. The last transaction opened quarter 12 with a 20-second reporting window, so `보고 기한` on the stage reads `0:20` and is counting. The stage reads `이자 지급 일정` `11/20회`, `투자자 누적 수령액` `137,500,000원`, and the bar reads `TX 로그 19`. **Step 6 is the next click.**

## 6. KPI 보고, the miss

The step is headed `KPI 보고` `12분기`, `미제출`. `미달 문서` is already selected and **미달 제출** has the navy fill. Under the buttons: `보고만으로는 확정되지 않습니다. 감사 결과가 체인에 올라와야 KPI를 확정할 수 있습니다.` The document it will send is on screen: `미전송 · share-miss.json 공급량 · 예시 데이터 · BPA 통계 아님`, rows VLSFO `4,000` `비청정`, LNG `2,228` `비청정`, methanol `93,772` `청정`, then `비청정 6,228 t ÷ 100,000 t = 6.228%`, `> 목표 5.000%`, and `미달 · 다음 분기부터 연 5.25%`.

Click **미달 제출** while `보고 기한` is counting.

This commits `fixtures/bunkering/share-miss.json` with `period_index` 11, which is the same bytes as `fixtures/bunkering/share-miss-period-11.json`: Busan bunkering supply, VLSFO 4000 t, LNG 2228 t, methanol 93772 t. The stated clean set (ammonia, biofuel, hydrogen, methanol; LNG excluded) makes the non-clean share 6.228% (`6228000`), which is above the target `5.000%`.

Expected:

- The big figure stays `연 5.00 %`. The rate moves when the KPI is confirmed.
- Stage: `제출` `6.228%` in coral, `>`, `목표 · 이하` `5.000%`, and the verdict `미달` with a cross under `확정 전`. The dot on the track sits right of the target tick. Cell 12 is outlined, with `12분기 KPI 판정 중 · 미달 시 13분기부터 연 5.25%` under the grid.
- The step heading: `기한 내 제출`. The document line reads `기한 내 보유 · share-miss.json …`.
- `보고 수치` `6.228% · 기한 내`. `원문 해시` `a0ed3cc4…49548033`. `채널 TX`: the signature of the private-channel transaction that carries the document. `검증기관` `CvW3jokv…UQqqCBJA` and the submit time.
- Two transactions: `채널` `memo (disclosure)`, with the same signature as the `채널 TX` row, and `L1` `submit_kpi_report`. The bar reads `TX 로그 21`.
- The rail puts the brass ring on `감사`, and the heading button reads `다음: 감사`.

The three report buttons work only while the bond is on quarter 12. Before it they are disabled. After the quarter is closed they are disabled under `12분기 보고는 마감됐습니다.`

Sending a second on-time report replaces the first. An audit already on chain was of the old report and no longer counts: from the source, `감사` then reads `재감사 필요`, the flow goes back to it, and the quarter cannot be confirmed until the new report is audited. This was not clicked in the recorded runs.

## 7. 감사

Click `다음: 감사`. The step is headed `감사 · 해시 대조` `12분기`, `감사 미제출`. It shows what it compares against: `원문 해시` `a0ed3cc4…49548033` and the `채널 TX`. Under those, what the chain holds of the audit: `감사인` `BNNDtbmN…5eobyURP` `회계법인·채권평가사 역할 · 데모 키`, and `온체인 감사` `미제출 · 해시 확인 뒤 제출`. The KPI JSON box is empty. The salt box is 32 bytes of `0xA5` (`a5` sixty-four times). The `채널 토큰 · 로컬 stub은 비움` box is a password box: it stays empty for the dev server's in-memory stub at `/channel`, and takes the operator token for the real gateway under `npm run stage:spc`.

Click **채널에서 불러오기**, the filled button. It fetches that channel transaction, checks its signature in the browser, and fills the KPI box and the salt box. The line under the boxes reads `채널에서 불러옴 · 검증기관 서명 확인`. Click **해시 확인**.

Expected:

- The word `일치`.
- `해시 = · 문서 비중 6.228% = 보고 수치 6.228%`. The check recomputes the share from the document's rows and compares it with the signed number. A hash match alone would not show the number came from this document.
- `체인 · 기한 내` `a0ed3cc4ba7750216cf2e4e38dd02a124e7243f219e3b2edc3a7bd0149548033`
- `재계산` `a0ed3cc4ba7750216cf2e4e38dd02a124e7243f219e3b2edc3a7bd0149548033`
- A third button appears beside **해시 확인**, with the navy fill: **감사 결과 제출 · 일치**. The check alone changes nothing on chain, and the rail still has the brass ring on `감사`.

Click **감사 결과 제출 · 일치**. It sends `submit_audit`, signed by the auditor demo key, with the result on screen and the share recomputed from the document.

Expected:

- The step heading: `감사 일치`. `온체인 감사` reads `일치 · 보고 6.228% = 감사 재계산 6.228%` with the time it was sent.
- One transaction, `L1` `submit_audit`. The bar reads `TX 로그 22`.
- The rail marks `감사` done, and the heading button reads `다음: KPI 확정`, with the time left while the deadline is still ahead.

The flow stays on `감사` until an audit of the report is on chain. The deadline passing does not move it on, and the result can be sent after the deadline as well as before it: one recorded run sent it after.

The audit is read from the chain, so a reload keeps it. In the recorded run with a reload, the rail still showed `감사` done and the step still showed the `온체인 감사` row and the `submit_audit` line. The KPI box and the comparison under it are the page's own and come back empty.

**변조 문서** loads `fixtures/auditor/tampered.json`, a supply document with VLSFO tonnes `2001`. Click it, then **해시 확인**:

- The word `불일치`, and `해시 ≠ · 문서 또는 salt가 제출본과 다름`. There is no share comparison: the document is not the committed one, so its number says nothing about the report.
- The `체인 · 기한 내` line stays `a0ed3cc4ba7750216cf2e4e38dd02a124e7243f219e3b2edc3a7bd0149548033`.
- `재계산` `678e261add75b9a1ef612035ff7507f6acd8064bb935210874a99463b62d5fec`, in red.
- The third button now reads **감사 결과 제출 · 불일치**. Do not click it in this script: it puts a mismatch on chain against an honest report, and the quarter then waits for the resolver. That is [the third path](#a-mismatch-the-resolver-sets-aside).

The recorded run clicked the tampered file against a met report, where the `체인 · 기한 내` line was the met hash. Against the miss report it follows from the source. Rehearse it before using it.

**일치 문서** fills the box with the demo document for the commitment the quarter holds, without the channel. It is the way back from the tampered file, and the fallback when the gateway does not answer.

The same hashes come from the CLI, from the repo root:

```bash
npm run verifier -- commit --fixture fixtures/bunkering/share-miss-period-11.json --salt a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5
npm run verifier -- commit --fixture fixtures/auditor/tampered.json --salt a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5
```

After npm's script header, each command prints the canonical JSON, then its hash: `a0ed3cc4…49548033` for the first and `678e261a…b62d5fec` for the second.

`fixtures/auditor/matching.json` is the met document with `period_index` 0. Its hash with the same salt is `13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`. The page never holds that hash on chain now: a report is accepted in quarter 12 only, so the page's met report commits the same rows with `period_index` 11 and a different hash.

## 8. KPI 확정

Click `다음: KPI 확정`. Until the deadline the step reads `기한 대기`: a large `보고 기한까지` countdown, and **KPI 확정** disabled. Under it: `기한 내 보고` `6.228%`, `목표` `5.000% 이하`, `감사` `일치`, `예상` `미달 · 다음 분기부터 연 5.25%`, and `보고 기한` with its UTC time. This wait is where the sentences go. When the Clock sysvar is past the deadline the heading reads `확정 가능` and the button enables. Click **KPI 확정**.

If this step is opened before the audit is on chain, it has a `감사` `미제출` row, `예상` `감사 결과에 따라 판정`, and a `현재 단계: 감사` button. Once the deadline has passed its heading reads `감사 대기`, **KPI 확정** stays disabled, and the line under it reads `감사 결과가 체인에 올라와야 확정할 수 있습니다. 감사 단계에서 제출하세요.` The program refuses the crank in that state (`AuditPending`).

Expected:

- The big figure becomes `연 5.25 %`. On the stair, the mark moves to the upper tread, and the riser and that tread turn solid coral. The line under the figure reads `분기 1.3125% · 525 bp · 단위당 13,125원 · 13분기 이자부터 적용`.
- Stage: the verdict reads `미달` under `12분기 확정`, and `보고 기한` is gone. Cell 12 carries a cross. Under the grid: `12분기 KPI 미달 · 13분기부터 연 5.25%` and `연 5.25% 지급분`.
- The step: heading `미달`. `쿠폰` `연 5.00% → 연 5.25%` with `+25 bp · 13분기부터`, in red. Rows: `결과` `미달 · 6.228% > 목표 5.000%`, `감사` `감사 일치`, `12분기 이자` `연 5.00% (분기 1.25%) · 12,500,000원`, `13분기부터` `연 5.25% (분기 1.3125%) · 13,125,000원`, `토큰 표시 금리` `연 5.25%`. One transaction, `crank_period`. The bar reads `TX 로그 23`.
- **KPI 확정** is disabled again. The heading button reads `다음: 12~20분기 이자`.

Say it here: the quarter that missed still pays at 5.00%. The higher coupon starts with quarter 13.

## 9. 12~20분기 이자

Click `다음: 12~20분기 이자`. The step reads `지급 대기`, with two rows: `12분기` `연 5.00%` `12,500원` `12,500,000원` `예정`, and `13~20분기` `연 5.25%` `13,125원` `13,125,000원 × 8` `105,000,000원` `예정`.

Click **12~20분기 이자 지급**. One click pays the nine quarters. Quarter 12 is already closed, so its transaction is `pay_coupon + open_next_period`. Quarters 13 to 19 are `crank_period + pay_coupon + open_next_period`. Quarter 20 is `crank_period + pay_coupon`: there is no quarter 21 to open.

Expected, after about 5 seconds:

- The step: `지급 완료`. `12~20분기 이자` `117,500,000원`, `1회 × 12,500,000원 + 8회 × 13,125,000원`. Both rows read `지급 완료`.
- Stage: `이자 지급 일정` `20/20회`. Cell 12 reads `12,500,000`. Cells 13 to 20 read `13,125,000` in coral with an up arrow. `투자자 누적 수령액` `255,000,000원`.
- The bar reads `TX 로그 32`. The heading button reads `다음: 만기 상환`, with the time left while the maturity is still ahead.

## 10. 만기 상환

Click `다음: 만기 상환`. Before the maturity the step reads `만기 대기`, with a `만기까지` countdown and **만기 상환** disabled. Rows: `투자자 누적 수령액` `255,000,000원`, `원금` `1,000,000,000원 · 액면 1,000,000원 × 1,000단위`, `이자 합계 (20회)` `255,000,000원`, `보유 단위` `1,000`, and `만기`. After the maturity the button enables.

Click **만기 상환**. One transaction funds the principal and redeems it; the demo admin and the demo investor both sign.

- The heading reads `상환 완료 · 채권 소각`. `투자자 누적 수령액` reads `1,255,000,000원`, with `원금 1,000,000,000원 + 이자 255,000,000원` beside it. `원금` reads `1,000,000,000원 · 상환 완료`, and `보유 단위` reads `0 · 소각`. One transaction, `fund_principal + redeem_principal`.
- Stage: `투자자 누적 수령액` `1,255,000,000원`, and the `원금` row reads `상환 완료 · 채권 소각`. On the `발행` step, the allowlisted wallet's balance is `0`: the units were burned.
- No button has the navy fill. The redemption is the last click of this bond. One plain button is left, **새 채권으로 다시 시작** (see [Both paths in one sitting](#both-paths-in-one-sitting)). The bar reads `TX 로그 33`; click it for the whole list, newest first, each line named by its step and quarter.

The 5,000,000원 between the two paths is the step: eight quarters at 625,000원 more.

The transaction counts in steps 6 to 10 are those of a recorded run with a match audit and no ruling. The two paths below with a ruling send one more, `resolve_audit`, and end at `TX 로그 34`.

## The wrong report, caught by the audit

This is the path the audit exists for. The verifier signs the met figure, 3.114%, over the miss document. The signed number alone would close the quarter as met. The audit puts the mismatch on chain, the trustee role confirms it, and only then does the coupon step. A recorded run at 1440×900 did all of it and ended at `1,255,000,000원` with no console errors. The times are in [Clock](#clock).

Steps 4 and 5 are the same. Then:

1. `KPI 보고`: click **잘못된 보고 제출**, the red dashed button, while `보고 기한` is counting. It sends the miss document's hash with the met number.
   - The step heading: `기한 내 · 수치 불일치`. The document rows are the miss rows, with `문서 기준 미달` and `수치 불일치 · 문서 6.228% ≠ 서명 3.114%`. `보고 수치` `3.114% · 기한 내`. `원문 해시` `a0ed3cc4…49548033`.
   - Stage: `제출` `3.114%`, `≤`, the verdict `달성` under `확정 전`. The stage shows the signed number, and at this point it looks met.
   - `TX 로그 21`.
2. `감사`: click **채널에서 불러오기**, then **해시 확인**.
   - The word `수치 불일치`, and `해시 = · 문서 비중 6.228% ≠ 보고 수치 3.114%`. Both hash lines read `a0ed3cc4ba7750216cf2e4e38dd02a124e7243f219e3b2edc3a7bd0149548033`: the document is the committed one, and its share is not the signed number.
   - The third button reads **감사 결과 제출 · 불일치**.
3. Click **감사 결과 제출 · 불일치**.
   - The step heading: `감사 불일치`. `온체인 감사` reads `불일치 · 보고 3.114% ≠ 감사 재계산 6.228%` with the time. One transaction, `submit_audit`. `TX 로그 22`.
   - Stage: the verdict changes to `잠정 미달` under `확정 대기`. The figure stays `연 5.00 %`. Under the grid: `12분기 KPI 잠정 미달 · 확정 대기 · 인정 시 13분기부터 연 5.25%`.
   - The rail marks `감사` done and puts the ring on `KPI 확정`.
4. `KPI 확정`: the heading reads `잠정 미달`. Three buttons: **감사 인정 · 미달 확정**, **감사 기각 · 보고 수치로 판정**, and **KPI 확정**. Until the deadline all three are disabled, under the `보고 기한까지` countdown.
   - `감사 불일치 · 보고 3.114% ≠ 감사 재계산 6.228%`, then: `잠정 미달입니다. 쿠폰은 아직 연 5.00%이고, 확정자(사채관리회사 역할 · 데모 키)가 인정하거나 기각해야 12분기를 확정할 수 있습니다.` Before the deadline it adds `판정은 보고 기한이 지난 뒤에 보낼 수 있습니다.`
   - Rows: `기한 내 보고` `3.114%`, `목표` `5.000% 이하`, `감사` `불일치 · 확정 대기`, `예상` `잠정 미달 · 확정자 판정 대기 · 쿠폰 연 5.00%`.
   - After the deadline the two ruling buttons enable. **KPI 확정** stays disabled until there is a ruling: the program refuses the crank (`AuditDisputed`).
5. Click **감사 인정 · 미달 확정**. It sends `resolve_audit`, signed by the resolver demo key.
   - The heading reads `확정 가능`, the ruling buttons are gone, and **KPI 확정** has the navy fill. `감사` `불일치 · 확정자 인정`, `예상` `미달 · 다음 분기부터 연 5.25%`. `TX 로그 23`.
   - Stage: `미달` under `확정 전`. The figure is still `연 5.00 %`.
6. Click **KPI 확정**.
   - The heading reads `미달`. `쿠폰` `연 5.00% → 연 5.25%` with `+25 bp · 13분기부터`. `결과` `미달 · 감사 불일치 인정`, `감사` `감사 불일치 인정 · 보고 3.114% ≠ 감사 재계산 6.228%`. The coupon rows are the same as in step 8. Two transactions on the step, `resolve_audit` and `crank_period`. `TX 로그 24`.
   - Stage: `연 5.25 %`, `미달` under `12분기 확정`, `12분기 KPI 미달 · 13분기부터 연 5.25%`. The `제출` figure still reads `3.114%` with `≤`: it is the signed number, and the miss comes from the audit.
7. Steps 9 and 10 as in the main script: `117,500,000원` for quarters 12 to 20, then `1,255,000,000원`. `TX 로그 33`, then `34`.

Afterwards the `감사` step reads `감사 불일치 인정` and has a `확정자 판정` row: `감사 인정 · 미달 · 사채관리회사 역할 · 데모 키`, with the time.

The recorded run reloaded the page between items 3 and 4. The rail came back with `감사` done and `KPI 확정` current, and the `잠정 미달` screen was unchanged.

### A mismatch the resolver sets aside

The third recorded path is the other ruling. **달성 제출**, then on `감사` **변조 문서** and **해시 확인** (`불일치`, `해시 ≠ · 문서 또는 salt가 제출본과 다름`), then **감사 결과 제출 · 불일치**. The audit row reads `불일치 · 보고 3.114% · 감사 재계산 수치 없음`: a document that does not hash to the report gives no figure to compare. `KPI 확정` reads `잠정 미달` as above. After the deadline, click **감사 기각 · 보고 수치로 판정**: `감사` `불일치 · 확정자 기각`, `예상` `달성 · 연 5.00% 유지`. Then **KPI 확정**: heading `달성`, `쿠폰` `연 5.00%` `유지`, `결과` `달성 · 3.114% ≤ 목표 5.000%`, `감사` `감사 불일치 기각 · 보고 3.114% · 감사 재계산 수치 없음`. The run ended at `1,250,000,000원` and `TX 로그 34`. The `감사` step then reads `감사 불일치 기각`, with `확정자 판정` `감사 기각 · 보고 수치로 판정 · 사채관리회사 역할 · 데모 키`.

In this path the auditor is the one who is wrong, and the page sends whichever ruling the presenter clicks.

## The met path instead

The same clicks, with **달성 제출** in step 6 and **감사 결과 제출 · 일치** in step 7. Select `달성 문서` first to show its rows: VLSFO `2,000`, LNG `1,114`, methanol `96,886`, `비청정 3,114 t ÷ 100,000 t = 3.114%`, `≤ 목표 5.000%`, `달성 · 연 5.00% 유지`. The document line names `share-met.json`. The page sends those rows with `period_index` 11.

What differs from the miss path:

- After the report: `제출` `3.114%`, `≤`, the verdict `달성` under `확정 전`. `원문 해시` is the hash of the met rows at `period_index` 11. In the recorded run it showed as `f2e96299…52589f8a`. It is not `13bf0474…68789574`, which is the same rows at `period_index` 0.
- `감사`: `일치`, `해시 = · 문서 비중 3.114% = 보고 수치 3.114%`, both hash lines `f2e962999f64efefdca52d6cd43bd2eb883d302c810dad28975646aa52589f8a`. After **감사 결과 제출 · 일치**: `감사 일치`, and `온체인 감사` `일치 · 보고 3.114% = 감사 재계산 3.114%`.
- `KPI 확정` before the click: `감사` `일치`, `예상` `달성 · 연 5.00% 유지`.
- After **KPI 확정**: heading `달성`. `쿠폰` `연 5.00%` `유지`. `결과` `달성 · 3.114% ≤ 목표 5.000%`, `감사` `감사 일치`, `13분기부터` `연 5.00% (분기 1.25%) 유지`, `토큰 표시 금리` `연 5.00%`. The stage figure stays `연 5.00 %`, with `12분기 달성 · 만기까지 유지` and `12분기 KPI 달성 · 연 5.00% 유지`.
- `12~20분기 이자`: one row, `12~20분기` `연 5.00%` `12,500원` `12,500,000원 × 9` `112,500,000원`.
- After the redemption: `이자 합계 (20회)` `250,000,000원` and `투자자 누적 수령액` `1,250,000,000원`.

The audit cannot be skipped on this path either. The recorded met run opened `KPI 확정` before the audit and waited there past the deadline: the step read `감사 대기` with **KPI 확정** disabled, and the rail kept the ring on `감사`. It then sent the audit, after the deadline, and the step read `확정 가능`. The transaction counts were the ones in the main script: `TX 로그 22` after the audit, `23` after **KPI 확정**, `32` after the coupons, `33` at the end.

## Both paths in one sitting

After the redemption, **새 채권으로 다시 시작** moves the page to the next bond number that is not on chain yet. It sends nothing. The page shows `발행` again with an empty `TX 로그`, and **로컬 데모 시작** issues that bond. The validator and the page keep running; `scripts/stage.sh` is not run again.

- The first bond stays on chain as it was. The page no longer shows it.
- The new bond has a new address, a new bond mint, and a new payment token. The `Bond` row in [Addresses that stay put](#addresses-that-stay-put) is the first bond only. The wallets and the verifier are the same.
- The tab keeps the bond number, so a reload stays on the new bond. A new tab, or a tab opened in another window, starts on the first bond again. After `scripts/stage.sh` is run again, a tab left open goes back to the first bond by itself: the bond before its number is not on the new chain.

A scripted run on one stage did this twice in one tab, before the audit steps existed: a met run that ended at `1,250,000,000원`, the button, then a miss run that ended at `1,255,000,000원`, with no console errors. The runs with the audit used the button the same way. A new browser profile opened on the first bond, already redeemed by the wrong-report run. The button led to a second bond for the met path and then to a third for the path with the overturned mismatch, each ending at `1,250,000,000원`, with no console errors. Each run has its own 60-second maturity from its own **로컬 데모 시작** click.

## Not exercised in a real render

These exist in the source and were not clicked in the recorded runs. Rehearse any of them before putting it in front of the room.

- A report replaced after its audit. From the source: `감사` reads `재감사 필요`, `KPI 확정` shows `감사` `재감사 필요 · 보고가 교체됨`, and the flow goes back to `감사`.
- A report nobody audits inside the audit window. The window on the page is 3,600 seconds, so a stage run does not reach it. From the source, the quarter then closes as `미달 · 감사 기한 내 감사 없음` and the coupon steps up.
- A mismatch the resolver does not rule on inside its window, also 3,600 seconds. The program closes it as a miss.
- A second audit result sent over the first, before a ruling.
- A bond without an audit policy. The page's **로컬 데모 시작** always sets one.
- No report at all. From the source: the stage verdict reads `미제출`, `KPI 보고` reads `미제출 · 기한 경과`, the quarter closes as `미제출`, and the coupon steps to 5.25% from quarter 13, the same as a miss.
- A report sent after the deadline, which the program stores in the late slot and does not use.
- **일치 문서** on `감사`, and **변조 문서** against the miss report.
- A reload at any point other than the one in the wrong-report run, which was after the audit and before the ruling.
- The main script's exact screens with timestamps. The honest miss with a match audit was run end to end by the preview script, which checks values and takes four screenshots. The step-by-step text for its `감사` and `KPI 확정` screens follows the source and the met run's screens.
- The page with the audit steps against the real Private Channels gateway (`npm run stage:spc`).

## Rehearsal: one command

Run this the morning of the demo, or any time the stage validator is not on that port. It boots its own validator, deploys, runs the 20 quarters on the miss path with a match audit, prints one `demo:` line per step, and then stops the validator. It does not click the page, and it does not run the met path, a late report, or an audit mismatch. It makes a new auditor key and a new resolver key every run. The one report it submits is `fixtures/bunkering/share-miss-period-11.json`. Before that it sends `fixtures/bunkering/share-met.json` to period 0 and checks that the program refuses it. The verifier takes both as `busan-port-bunkering-supply/v1`. The files state `clean_fuels` as the default set (ammonia, biofuel, hydrogen, methanol; LNG is excluded).

Default timings, a 150-second period and a 60-second report window for the observation quarter. The run waits for that one deadline, 210 seconds, plus the boot, the deploy, and the other quarters:

```bash
npm run demo
```

Short rehearsal, the durations CI uses:

```bash
npm run demo -- --period-secs 10 --report-window-secs 5 --rpc-port 18999
```

Use `--rpc-port 18999` when something is already listening on 8899. A taken port fails before any bond exists. The runner prints `already serving` and tells you to stop that validator or pass `--rpc-port`.

Expected lines, in order. Pubkeys, the channel signature, the stub's port, and clock numbers change every run. The port in the ready line is `--rpc-port` (default 8899). `period_secs` and `report_window_secs` match the flags (defaults 150 and 60). The runner counts periods from 0, so period 11 is quarter 12. Periods 1 to 9 and 13 to 18 print the same two lines as their neighbours and are cut here as `...`.

```text
demo: validator ready http://127.0.0.1:<port> (solana-test-validator 4.1.2)
demo: payer <payer> lamports=500000000000000000
demo: private channel stub http://127.0.0.1:<port> (in-memory fake, operator token required to read)
demo: deployed DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo
demo: initialized bond <bond> target_scaled=5000000 rate=500 period_secs=150 report_window_secs=60 deadline=<unix>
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

The `audited period 11 from the private channel` line is the off-chain check of the document. The two lines after the deadline are the on-chain part: the crank is refused while no audit is on chain, then the auditor key signs the match and the crank goes through.

Exit code 0. `npm` also prints a `> demo` header before the first `demo:` line.

After `demo: validator stopped` that RPC port is down, and that run's chain is gone with the ledger. The stage machine keeps the validator from step 2 up for the whole slot.

## Fallback

Prepare a second laptop on the same commit before the slot. Run steps 1 to 4 there and leave the page open on `1~11분기 이자`, with **1~11분기 이자 지급** not yet clicked. No reporting window is open in that state: the 20-second clock starts only when that step finishes. The maturity will have passed by the time you use the laptop, which only means **만기 상환** is enabled as soon as the coupons are paid. This state follows from the source and was not left waiting in a recorded run, so try it once in rehearsal.

If the stage validator dies, or the page shows an RPC error against `http://127.0.0.1:8899`:

- Leave the broken ledger alone. A `--reset` wipes the bond.
- Point the projector at the second laptop and continue from step 5.
- Localhost does not use the hall network. A failure to reach `127.0.0.1:8899` is this machine's validator process. Devnet is a separate rehearsal, and it still runs the older build without the schedule or the on-chain audit. The live proof stays on the local validator.

If the report missed its 20 seconds, the quarter is going to close as `미제출` with the step-up. Either tell it as the no-report case, or start again: Ctrl-C, `npm run stage`, and the whole run is about 75 seconds of machine time.

If both validators are down, read the saved rehearsal log. The lines that carry the demo are:

```text
demo: cranked period 11 outcome=MissedAboveTarget current_rate_bps=525 mint_current_rate=525
demo: paid period 11 coupon at 500 bp: 12500 per unit x 1000 units = 12500000; investor cash=150000000
demo: paid period 12 coupon at 525 bp: 13125 per unit x 1000 units = 13125000; investor cash=163125000
```

The cold `anchor build` is the long part of a restart, which is why the second laptop is built before the slot.

`npm run demo` on a port that is already taken prints `already serving` and exits. Stop the other validator, or pass `--rpc-port`. A Solana CLI other than 4.1.2 prints `need Solana CLI 4.1.2` and exits before the validator starts.
