# 테스트 증빙 / Test evidence

부산 블록체인 해커톤 2026 심사위원용 실행 기록입니다. 아래 숫자는 2026-12-11에 이 저장소에서 실제로 돌린 결과입니다. 키 없는 대조 20건만 2026-12-13 측정이고, 그 절에 적습니다. 돌리지 못한 항목은 그렇게 적고, GitHub Actions의 통과 기록으로 대신 가리킵니다. 키페어, 시드 구문, `DEVNET_RPC_URL`은 이 문서에 없습니다.

2026-12-11에 통과한 온체인 스위트가 읽은 `tests/`는 `main`의 커밋 `dbac0a392a4fdd56a5b39a07858f4a75609f344e`의 `tests/`와 같습니다. 그 커밋의 부모는 `20d1c7f23e4c375246129d8ff811a4cb0267c90a`입니다. 로그는 그 커밋과 같은 `tests/`·`programs/` 내용으로 남겼습니다. `programs/`는 `20d1c7f`와 같고, 이 문서는 테스트가 읽지 않습니다. 그 뒤에 더한 파일은 `tests/keyless_check.ts`와 `tests/rpc_read.ts`뿐입니다.

## 요약 / Summary

| 스위트 | 테스트 수 | 결과 | 실행 명령 |
| --- | --- | --- | --- |
| Anchor (로컬 검증기, mocha) | 159 통과, 4 pending, 0 실패 | 통과 | `NO_DNA=1 anchor test --skip-build --validator legacy` |
| Rust 단위 (`slb_bond` 라이브러리) | 32 통과, 0 실패 | 통과 | `cargo test -p slb_bond --lib` |
| devnet 임대 계산 (CI의 anchor job) | 13 통과, 0 실패 | 통과 | `python3 -m unittest discover -s tests/devnet -v` |
| 프론트엔드 타입 검사 | 테스트 러너 없음 | 통과 (exit 0) | `npm run lint` (`frontend/`) |
| 프론트엔드 빌드 | 테스트 러너 없음 | 통과 (exit 0, 2.07s) | `npm run build` (`frontend/`) |
| 플러그인 | 41 통과, 0 실패 | 통과 | `python3 -m unittest discover -s tests/plugin -v` |
| 키 없는 대조와 devnet 읽기 (mocha, 오프라인) | 20 통과 (대조 14, 읽기 6), 0 실패 | 통과 | `npx ts-mocha -p ./tsconfig.json -t 1000000 tests/keyless_check.ts tests/rpc_read.ts` |

Anchor의 pending 4건은 `tests/private_channel_spc.ts`의 실제 Solana Private Channels 게이트웨이 테스트입니다. `SLB_SPC_URL`이 없으면 mocha가 건너뜁니다. 이 실행도, `main`의 CI도 그 변수를 넣지 않습니다. 메모리 대역 채널 테스트 11건은 통과했습니다.

`anchor test` 한 번이 호스트 단위 테스트를 켜는 줄(`Running unittests src/lib.rs`)을 찍고 mocha로 넘어갔습니다. 그 로그에는 `test result` 줄이 없습니다. Rust 32건은 그 다음 `cargo test -p slb_bond --lib`의 출력입니다. CI는 `cargo test`를 따로 돌리지 않고, `cargo clippy --all-targets`로 테스트 타깃을 컴파일합니다.

프론트엔드 `package.json`에는 `test` 스크립트가 없습니다. CI 프론트엔드 job도 `npm run lint`와 `npm run build`만 합니다. 화면 로직(쿠폰 애니메이션, 타임라인, 데모 단계)은 루트 mocha 스위트 안에 있습니다.

## 실행 환경 / Environment

| 항목 | 값 |
| --- | --- |
| 시각 | 2026-12-11, 온체인 통과 로그 종료 14:34:10 UTC |
| 테스트 파일 커밋 | `dbac0a392a4fdd56a5b39a07858f4a75609f344e` |
| 프로그램 소스 | `20d1c7f23e4c375246129d8ff811a4cb0267c90a`와 동일 |
| Anchor CLI | 1.2.2 |
| Solana CLI | 4.1.2 (Agave) |
| rustc | 1.89.0 (`29483883e`, 2025-08-04) |
| Node | v22.24.0, npm 10.9.9 |
| Python | 3.12.3 |
| 로컬 ELF | `target/deploy/slb_bond.so` 544,896바이트 |

통과 로그를 내기 전에 같은 세션에서 `NO_DNA=1 anchor test --validator legacy`로 프로그램을 빌드했습니다. 그 실행은 159건이 아니라 158 통과, 4 pending, 1 실패였습니다. 실패는 이번에 넣은 `open_next_period` 권한 검사고, 원인만 적으면 서명자 잔액이 0이라 계정 생성 이체가 `Unauthorized`보다 먼저 거절된 것입니다. 그 키에 0.1 SOL을 넣은 뒤 위 표의 명령을 다시 돌렸고, 프로그램 소스는 두 실행 사이에서 바꾸지 않았습니다. `--skip-build`는 그 재컴파일을 건너뛴 것이고, 검증기는 같은 `slb_bond.so`를 올렸습니다. `--grep`를 붙였으나 Anchor 1.2.2가 mocha까지 넘기지 않아 스위트 전체가 돌았습니다.

## 명령별 테스트 / Instruction matrix

프로그램 `slb_bond`의 명령은 `programs/slb_bond/src/lib.rs`의 19개입니다. 테스트 이름은 mocha의 `it` 제목입니다. 파일은 `tests/` 아래입니다.

| 명령 | 정상 경로 | 실패·권한 |
| --- | --- | --- |
| `initialize_bond` 발행. Token-2022 민트(기본 동결, 이자 확장), 0분기, 첫 검증기관 | `slb_bond.ts`: initializes the mint, period 0, and the first verifier, and reads the demo terms back. 기한과 기간 끝이 같은 창: accepts a report deadline equal to period end | 빈 창이거나 기한이 기간 끝보다 앞: rejects a period window that is empty or whose deadline precedes period end. 스텝 금리가 i16에 안 들어감: rejects a stepped rate that does not fit in i16. DWT가 아닌 용량 단위: rejects a capacity unit other than DWT. 확장 초기화 순서가 어긋남: rejects a Token-2022 init of the same two extensions at helper-1 and helper+1 |
| `add_verifier` 검증기관 추가. 현재 관리자만 | 같은 테스트가 관리자 성공과 제3자 거절을 같이 본다. `slb_bond.ts`: lets only the bond admin add and deactivate verifiers and KYC records. 관리자 이관 뒤 새 관리자만 가능: `admin_succession.ts` propose_admin then accept_admin moves control and leaves the bond PDA on the original admin | 제3자·옛 관리자: 위 두 테스트의 `Unauthorized` |
| `deactivate_verifier` 검증기관 비활성. 현재 관리자만. 이미 올라간 보고는 유지 | 위 `lets only the bond admin...` | 제3자 `Unauthorized`. 비활성 키의 이후 보고 거절: `submit_kpi_report.ts` rejects a deactivated verifier and keeps the on-time report |
| `add_kyc` 투자자 허용. 현재 관리자만. 시드 `["kyc", bond, investor]` | `lets only the bond admin...`. 이관 후 새 관리자: `admin_succession.ts`의 같은 테스트 | 제3자·옛 관리자 `Unauthorized` |
| `deactivate_kyc` 허용 해제와 ATA 재동결. 현재 관리자만. 계정이 없거나 이미 동결이면 그대로 둠 | ATA가 아직 동결일 때: `slb_bond.ts` deactivates KYC when the associated token account exists and is still frozen. 해동된 계정을 다시 동결: thaws and mints only for an active KYC record, freezes that account on deactivate, and a direct admin thaw fails. 이관 후 새 관리자의 동결: `admin_succession.ts` | 제3자·옛 관리자 `Unauthorized`. 관리자 키로 Token-2022 thaw를 직접 내면 실패(동결 권한은 본드 PDA) |
| `propose_admin` 후임 지명. 현재 관리자만. `original_admin`과 본드 PDA는 그대로 | `admin_succession.ts`: propose_admin then accept_admin moves control and leaves the bond PDA on the original admin. 나중 제안이 이전 제안을 바꿈: rejects accept from a key that was not proposed, and propose from anyone but the current admin | 제3자·옛 관리자 `Unauthorized`. 자기 자신·기본 공개키: `AdminProposalInvalid`. 감사인·확정자를 후임으로 받으면 `accept`가 거절: refuses a successor who is the auditor or the resolver |
| `accept_admin` 지명된 키만 `current_admin`을 가져감 | 위 정상 경로. PDA 시드는 `original_admin`이라 주소가 안 바뀜. 민트·동결 CPI도 그 시드로 서명 | 제안이 없거나 다른 키가 서명: `AdminNotProposed`. 이미 받은 뒤 한 번 더: `AdminNotProposed` |
| `mint_to_investor` 활성 KYC만 해동 후 발행. 현재 관리자만 | `slb_bond.ts` thaws and mints.... 발행 뒤 `isFrozen === false`. 이관 후 새 관리자 발행: `admin_succession.ts` | 비활성·미등록 KYC, 제3자, 옛 관리자 `Unauthorized` 또는 `KycNotActive`. 허용 목록 밖 계정은 0이면서 동결로 남음 |
| `submit_kpi_report` ed25519 사전 컴파일 다음 명령. 검증기관은 이 명령의 서명자가 아님 | 온타임 저장: stores the on-time commitment and signature, then lets only that verifier replace it. CLI가 두 명령을 보냄: submit sends the two-instruction transaction and the on-time slot matches. 데모 키: submits the signature sign writes for the demo verifier key. 벙커링 예시: `bunkering_supply_chain.ts` accepts a report built from the example bunkering JSON. 채널 서명을 저장하고 다시 읽음: `private_channel.ts` stores the channel signature and audits the disclosure back out of the channel | 사전 컴파일 생략·순서·프로그램 id·서명 개수·오프셋·161바이트가 아님·다른 키·한 바이트 변조·등급이 1–5 밖·IMO 불일치·기간 계정 불일치: `submit_kpi_report.ts`의 fails when… 11건. 제3자가 갈아 끼운 보고를 재전송: 같은 파일의 교체 테스트(`OnTimeReplaceNotVerifier`). 기한 후는 지각 슬롯만: writes the late slot after a past deadline and leaves the on-time slot unchanged. 채널 서명이 0: rejects a report whose channel signature is all zeros. CLI가 등록되지 않은 키·다른 기간을 거절: `verifier_cli_chain.ts` rejects a signer that is not the registered verifier, rejects a period that is not the open period account. 서명이 안 맞는 바이트: `missed_late_edge.ts` rejects a registered verifier signature that does not verify |
| `crank_period` 기한 다음, 누구나 호출. 관측 분기만 스텝업. 한 번 오르면 유지 | 온타임 달성으로 500 유지: rejects an empty account that is not the kpi PDA and then cranks an on-time met report once. 미달 525: cranks an on-time miss to 525. 보고 없음: cranks a period with no report to MissedAbsent and steps once. 지각 슬롯만: treats a late slot alone as MissedAbsent. 이후 달성·미달에도 525 유지: keeps 525 after a later met period and a later missed period. 키퍼 CLI: keeper crank sends the instruction and refuses a deadline still ahead. 525 픽스처: `verifier_cli_chain.ts` steps the coupon from 500 to 525 with the period-1 miss fixture | 기한 전이거나 기한 시각: fails while the clock is at or before a future deadline. 다른 민트·Token-2022가 아닌 프로그램: fails for a mint other than bond.mint…, fails when the token program is not Token-2022…. 빈 계정이 KPI PDA가 아님. 기한 후 달성 보고는 미달을 되돌리지 못함: `missed_late_edge.ts` does not let a met report after the deadline cure an on-time miss. 키퍼가 기한 전에 거절 |
| `open_next_period` 이전 분기가 닫힌 뒤, 현재 관리자만. 금리는 안 바꿈 | 정산 시나리오가 1·2·3분기를 염: `settlement.ts` pays the missed period at 500 bp and the next one at 525 bp, and redeems the principal at maturity. 이후 분기 525 유지 테스트도 다음 분기를 염 | 닫히기 전: `crank_period.ts` refuses open_next_period from anyone but the admin, and before the previous period is cranked (`PreviousPeriodNotCranked`). 같은 테스트에서 임대료를 가진 제3자: `Unauthorized`, 1분기 계정은 안 생김, `nextPeriodIndex`는 1. 일정 마지막 다음: `settlement.ts` runs a quarterly schedule… (`ScheduleComplete`). 감사가 끝나기 전: `PreviousPeriodNotCranked` (`holds a mismatch…`) |
| `set_schedule` 기간 수, 연간 이자 횟수, 관측 분기. 현재 관리자, 한 번, 0분기만 열려 있을 때 | `settlement.ts`: runs a quarterly schedule: one observation period, a quarter of the annual rate, and no period past the last | `ScheduleInvalid` (0기간, 연 0회, 관측 분기가 범위 밖). 제3자 `Unauthorized`. `ScheduleAlreadySet`. 0분기를 닫은 뒤 `ScheduleTooLate` |
| `set_audit_policy` 감사인·확정자·두 창. 현재 관리자, 한 번, 두 키는 검증기관이 아님 | `settlement.ts` audit policy: takes one policy, from the admin, with two outside keys | 제3자 `Unauthorized`. 보고에 서명한 검증기관을 감사인 또는 확정자로: refuses the report's own verifier as auditor or as resolver (`AuditNotIndependent`) |
| `submit_audit` 감사인만. 1 일치, 2 불일치. 확정 전에 다시 서명 가능 | 일치 후 닫힘: closes on a match, and not before the audit. 불일치: holds a mismatch as a provisional miss until the resolver upholds it. 번복: lets the reported figure decide when the resolver overturns the mismatch | 제3자 `Unauthorized`. 판정 값 3: `AuditVerdictInvalid`. 이미 닫힌 분기: `PeriodAlreadyClosed`. 확정 후 재서명: `AuditAlreadyResolved` |
| `resolve_audit` 불일치만, 기한 다음, 확정자만, 한 번 | 인정하면 미달, 기각하면 보고 수치. 위 uphold·overturn 테스트 | 기한 전 `DeadlineNotReached`. 감사인이 확정 `Unauthorized`. 일치를 확정 `AuditNotDisputed`. 두 번째 확정 `AuditAlreadyResolved`. 창이 지나면 불일치가 미달로 남음: lets a mismatch stand when the resolver stays silent past its window. 감사가 없으면 창 뒤 미달: misses a report nobody audited, once the audit window is over. 온타임 보고가 없으면 감사 없이 닫힘: needs no audit when there is no on-time report |
| `init_settlement` 결제 민트, 액면, 만기, 금고. 현재 관리자, 한 번 | `settlement.ts` pays the missed period… 가 정산 계정을 읽고 액면·만기·금고를 맞춤 | refuses bad settlement terms, a fee-bearing mint, a second settlement, and a signer who is not the admin. `FaceValueZero`, `MaturityNotInFuture`, 본드 민트를 결제 민트로 쓰면 `PaymentMintMismatch`, 전송 수수료 확장은 `PaymentMintHasExtensions`, 제3자 `Unauthorized`, 두 번째는 계정 재생성 실패 |
| `pay_coupon` 닫힌 분기의 `coupon_rate_bps`로, 보유자 전원에게 한 번에. 현재 관리자, 분기 순서대로 한 번 | 미달 분기 자체는 500 bp, 다음 분기는 525 bp: pays the missed period…. Token-2022 결제 민트: takes a Token-2022 payment mint, pays in period order, and rejects a wrong mint, holder account, or payer. 분기 일정: runs a quarterly schedule… | 닫히기 전 `PeriodNotCranked`. 보유자 누락 `HoldersIncomplete`. 중복·내림차순 `HoldersUnordered`. 계정 짝이 깨짐 `HolderAccountInvalid`. 제3자 `Unauthorized`. 다른 민트 `PaymentMintMismatch`. 순서 어김 `CouponOutOfOrder`. 같은 분기 두 번: 계정 재생성 실패 |
| `fund_principal` 미상환 원금만큼 금고를 채움. 현재 관리자만 | pays the missed period… 에서 1,500단위 액면을 금고에 넣음. 이미 채우면 `PrincipalAlreadyFunded` | 채우기 전 상환 `PrincipalNotFunded`. 같은 테스트에서 제3자 `Unauthorized`, `principalFunded`는 0인 채로 남음 |
| `redeem_principal` 만기 이후 투자자가 서명. 동결된 ATA는 소각 직전에 PDA가 해동. 만기 전에 닫힌 분기의 이자가 남아 있으면 거절 | 만기 상환과 공급량 감소: pays the missed period…. 동결 계정의 해동 후 소각: redeems a frozen account after deactivate_kyc and leaves a zero balance. 잔액 0, `isFrozen === false`, 결제 토큰은 액면 × 수량 | 만기 전 `NotMatured`. 이자 미지급 `CouponUnpaid`. 원금 미적립 `PrincipalNotFunded`. 잔액 0 `NothingToPay`. 다른 키가 보유자 ATA를 넘기면 `InvestorTokenNotAta` (동결 상환 테스트). 동결된 계정의 전송은 그 테스트가 상환 전에 `AccountFrozen`으로 거절하고, 잔액은 그대로입니다 |

`crank_period`는 권한 없는 호출이 정상입니다. 테스트는 관리자 지갑으로 내지만, 계정 제약은 관리자를 요구하지 않습니다.

화면·CLI·플러그인은 명령 하나가 아닙니다. 루트 mocha 안의 해당 파일은 온체인 스위트 159건에 포함됩니다.

| 묶음 | 파일 | 무엇을 보나 |
| --- | --- | --- |
| 쿠폰이 500에서 525로 움직이는 화면 | `rate_motion.ts` 10건 | 이미 525면 다시 세지 않음, 하락은 축하하지 않음 |
| 20분기 타임라인 | `bond_timeline_view.ts` 3건 | 달성 500, 미달 스텝, 열린 분기의 rate 0을 쿠폰으로 쓰지 않음 |
| 데모 단계 문구 | `demo_guide.ts` 21건, `demo_pages.ts` 3건 | 일곱 단계, 달성 2억 5천만·미달 2억 5,500만, Pages는 `main`만 |
| 감사인 화면의 해시와 수치 | `audit_report.ts` 6건, `auditor_verify.ts` 5건, `miss_commitment.ts` 4건 | 원문 해시가 맞을 때만 수치를 비교 |
| 채널 대역 | `browser_channel.ts` 1건, `private_channel.ts` 11건 | 브라우저 스텁, 메모만 접수, 연산자 토큰만 조회. 실제 게이트웨이 4건은 `private_channel_spc.ts`에서 pending |
| 검증기관 CLI | `verifier_cli.ts` 17건, `verifier_cli_chain.ts` 4건 | 161바이트, 메인넷 제출 거절, 온체인 525 bp |
| 키 없는 대조 | `keyless_check.ts` 14건, `rpc_read.ts` 6건 | 픽스처로 해시·감사·금리 스텝을 다시 계산하고, devnet 읽기는 429에서 재시도. RPC와 키 없음 |
| 벙커링 비중 | `bunkering_share.ts` 13건 | 3.114%와 6.228%, LNG는 기본 청정 연료가 아님 |
| CII 플러그인 | `tests/plugin/` 41건 | MEPC 산술, MCP stdio, THETIS 스냅샷. 표준 라이브러리만 |
| 배포 임대 | `tests/devnet/test_devnet_rent.py` 13건 | 수수료 공식, 워크플로가 키를 출력하지 않음, 빌드된 `.so`가 `docs/DEPLOY_DEVNET.md`와 맞음 |

## 실행 출력 / Output excerpt

온체인 통과 로그에서 권한 테스트를 포함한 부분과 끝 요약입니다. 컴파일 로그는 뺐습니다.

```text
  crank_period
    ✔ refuses open_next_period from anyone but the admin, and before the previous period is cranked (1298ms)

  private-channel disclosure on a real gateway
    - takes the memo from a key the channel has never seen, with no token
    - reads a transaction back for an operator token only
    - drops a transaction whose signature does not verify, without an error

  private-channel report on chain, through a real gateway
    - submits through the channel and audits the report back out of it

  settlement
    ✔ pays the missed period at 500 bp and the next one at 525 bp, and redeems the principal at maturity (34259ms)
    ✔ redeems a frozen account after deactivate_kyc and leaves a zero balance (10453ms)

  159 passing (6m)
  4 pending
```

Rust:

```text
test result: ok. 32 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
```

플러그인:

```text
Ran 41 tests in 0.216s

OK
```

devnet 임대:

```text
Ran 13 tests in 0.001s

OK
```

프론트엔드 빌드 끝:

```text
✓ 299 modules transformed.
✓ built in 2.07s
```

`npm run lint`는 `tsc -p tsconfig.json --noEmit`이고 출력이 없습니다. exit 0입니다. 빌드는 500 kB를 넘는 청크 경고를 한 줄 냅니다. 빌드는 성공입니다.

## GitHub Actions

2026-12-11에 `gh run view 48808975024 -R kim201212/bpa-slb-solana`로 확인했습니다. `main`의 최근 초록색 `ci`는 커밋 `dbac0a392a4fdd56a5b39a07858f4a75609f344e`입니다. 제목은 "docs: detailed test evidence for judges (#145)"이고, push로 `main`에 올라갔으며, 결과는 success입니다. 그 커밋의 부모는 `20d1c7f23e4c375246129d8ff811a4cb0267c90a`이고, `programs/`는 그 부모와 같습니다. job 세 개(anchor, frontend, plugin)가 모두 성공했습니다. anchor job 안에는 빌드, devnet 임대 검사, `cargo fmt`, clippy, `NO_DNA=1 anchor test --validator legacy`, `npm run demo -- --period-secs 10 --report-window-secs 5 --rpc-port 18999`, `cargo audit`가 들어 있습니다.

| 실행 | 결과 | 커밋 | URL |
| --- | --- | --- | --- |
| ci, docs: detailed test evidence for judges (#145), 2026-12-11 | success | `dbac0a392a4fdd56a5b39a07858f4a75609f344e` | https://github.com/kim201212/bpa-slb-solana/actions/runs/48808975024 |
| ci, Add two-step propose_admin / accept_admin (#144), 2026-12-10 | success | `20d1c7f23e4c375246129d8ff811a4cb0267c90a` | https://github.com/kim201212/bpa-slb-solana/actions/runs/48448961871 |
| ci, Freeze the investor token account in deactivate_kyc (#143) | success | `6443a51c20697d12dda67dd395da4802d0d7e65b` | https://github.com/kim201212/bpa-slb-solana/actions/runs/48446675213 |
| ci, Host the demo page on devnet as a static site | success | `9e9c803dc0d4739c478fd0a2e9a374e8231f6aa3` | https://github.com/kim201212/bpa-slb-solana/actions/runs/48443871912 |
| deploy-devnet, 2026-12-08, workflow_dispatch | success | 그 시점의 `main` | https://github.com/kim201212/bpa-slb-solana/actions/runs/47998485620 |

이 세션에서는 `cargo fmt`, clippy, `cargo audit`, `npm run demo`를 다시 돌리지 않았습니다. 위 48448961871의 해당 step이 성공입니다. 같은 워크플로의 run 48808975024도 anchor, frontend, plugin job이 성공입니다.

48448961871과 같은 시각의 pages 실행은 실패입니다. https://github.com/kim201212/bpa-slb-solana/actions/runs/48448961783 job `github-pages`가 "Check the funder secret and print its public key"에서 실패했습니다. 시크릿 값은 보지 않았습니다.

## Devnet

공개 RPC `https://api.devnet.solana.com`으로 `solana program show`를 했습니다. `DEVNET_RPC_URL`은 쓰지 않았습니다.

```text
Program Id: DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo
Owner: BPFLoaderUpgradeab1e11111111111111111111111
ProgramData Address: 4dbup6bQCVmFH5UaLi6eH3zgu5dZhyTsz1YTw5VzwndN
Authority: PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6
Last Deployed In Slot: 530732558
Data Length: 524064 (0x7ff20) bytes
Balance: 1.349910275 SOL
```

Explorer: https://explorer.solana.com/address/DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo?cluster=devnet

README가 적은 마지막 배포(2026-12-08, 슬롯 530732558, 업그레이드 권한, 524,064바이트)와 계정이 일치합니다. README는 그 배포의 코드를 `e6eab69`로 적습니다. 그 커밋은 `e6eab69bbb809e2f1ec8b3f5d7153356f556954c`, 제목은 "Fix #128: put the audit verdict on chain…", 시각은 2026-12-08 14:14 +0900입니다. `main`의 성공한 `deploy-devnet`는 그 날 실행이 마지막입니다. 그 뒤의 `propose_admin` / `accept_admin`과 `deactivate_kyc`의 ATA 동결은 이 조회 시점의 devnet 바이너리에 없습니다.

그 다음 `deploy-devnet` 실행은 `solana-verify` 빌드를 올리고, 잡 요약에 온체인 실행 파일 해시와 그 빌드의 해시를 적습니다. 이 문서는 그 해시를 숫자로 적지 않습니다. 배포 실행 요약을 봅니다. 둘이 다르면 그 잡은 실패합니다. 같은 커밋을 다시 확인하려면 Docker와 solana-verify 0.6.1이 필요합니다. 워크스페이스 `Cargo.toml`과 릴리스 프로파일이 저장소 루트에 있고, 그 루트에서 `slb_bond`는 `programs/slb_bond`로 잡히므로 mount 경로는 기본값(저장소 루트)입니다. `<commit>`은 그 배포가 빌드한 커밋입니다. 검증 데이터를 체인에 올릴지 물으면 no입니다.

```bash
solana-verify verify-from-repo \
  -u devnet \
  --program-id DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo \
  https://github.com/kim201212/bpa-slb-solana \
  --commit-hash <commit> \
  --library-name slb_bond \
  --base-image solanafoundation/solana-verifiable-build:4.1.2 \
  --arch v3
```

devnet 데모 트랜잭션 표는 [DEVNET_RUN.md](DEVNET_RUN.md)입니다. `docs/DEMO.md`는 로컬 검증기의 단계만 적고 서명 값은 적지 않습니다. `deploy-devnet`는 `initialize_bond`를 호출하지 않습니다 (`docs/DEPLOY_DEVNET.md`).

<!-- DEVNET_RUN_EVIDENCE:START -->
## Devnet demo run

Recorded in [DEVNET_RUN.md](DEVNET_RUN.md). Program `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`, commit `a51a3d81fade8456badd7a2f07babd73813a47cb`, 2026-12-13T23:23:03.845Z.
<!-- DEVNET_RUN_EVIDENCE:END -->

공개 데모로 적어 둔 주소는 https://kim201212.github.io/bpa-slb-solana/ 입니다. 2026-12-11에 그 URL은 HTTP 404였고, 저장소 Pages API도 404였습니다. 페이지 워크플로가 펀더 시크릿 검사에서 실패했기 때문으로 보는 것이 맞습니다. 로컬 화면은 `npm run stage` (http://127.0.0.1:5173)입니다.

## 로컬 재현 / Reproduce

저장소 루트. 도구는 Anchor CLI 1.2.2, Solana CLI 4.1.2, Rust 1.89.0, Node 22입니다. CI와 같은 설치는 `.github/workflows/ci.yml`에 있습니다. 로컬 수수료 지갑은 `~/.config/solana/id.json`이고, 저장소에 넣지 않습니다.

```bash
npm ci
anchor build --ignore-keys
python3 -m unittest discover -s tests/devnet -v
cargo test -p slb_bond --lib
NO_DNA=1 anchor test --validator legacy
```

프론트엔드와 플러그인:

```bash
npm ci --prefix frontend
npm run lint --prefix frontend
npm run build --prefix frontend
python3 -m unittest discover -s tests/plugin -v
```

CI가 이어서 도는 것들:

```bash
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
npm run demo -- --period-secs 10 --report-window-secs 5 --rpc-port 18999
cargo audit
```

실제 게이트웨이 4건만 보려면 게이트웨이를 띄운 뒤 `SLB_SPC_URL=http://127.0.0.1:38899 NO_DNA=1 anchor test --validator legacy`입니다. 이번 증빙에는 그 실행이 없습니다.

## 키 없는 대조 / Keyless check

2026-12-13에 저장소 루트에서 측정했습니다. `tests/keyless_check.ts` 14건과 `tests/rpc_read.ts` 6건이 통과했고, 실패는 0입니다. 명령은 위 표와 같습니다. mocha가 적은 소요 시간은 237ms였습니다. 이 실행은 픽스처와 테스트가 만든 계정 바이트만 읽고, 클러스터에 접속하지 않으며, 키페어와 `DEVNET_RPC_URL` 값을 출력하지 않습니다.

위의 159는 2026-12-11의 전체 Anchor 실행입니다. 이 20건은 그 숫자에 더하지 않았습니다. 두 파일은 `tests/` 안에 있으므로, 이후의 `anchor test`는 이 건수도 같이 돌립니다.

`npm run verifier -- check --bond <계정>`은 본드 계정을 읽어 `fixtures/bunkering`과 `fixtures/thetis`로 보고 해시, 감사 수치, 쿠폰 스텝을 다시 계산하고 MATCH 또는 MISMATCH 표를 냅니다. 개인키는 쓰지 않습니다. 사용법은 `services/verifier/README.md`에 있습니다.

## 알려진 한계 / Known limits

- 상환은 동결된 ATA를 소각 직전에 해동하고, 다시 동결하지 않습니다. 소각 뒤 계정은 잔액 0, 동결 해제입니다. `redeems a frozen account after deactivate_kyc and leaves a zero balance`가 `amount == 0`과 `isFrozen === false`를 확인합니다. `DefaultAccountState = Frozen`은 새로 만드는 계정에 적용됩니다. 주석은 `programs/slb_bond/src/instructions/redeem_principal.rs`에 있습니다. 해동과 소각은 한 트랜잭션이라, 그 사이에 전송을 끼워 넣을 수는 없습니다.
- 체인은 공급 원문을 읽지 않습니다. 감사인과 확정자의 서명을 믿습니다. 불일치를 원문으로 체인 위에서 증명하는 명령은 없습니다.
- 이자는 발행사가 `pay_coupon`을 보내야 나갑니다. 금액과 대상은 프로그램이 정하고, 날짜에 자동으로 실행되지는 않습니다.
- 실제 Private Channels 게이트웨이 테스트 4건은 이번 로컬 실행과 `main` CI에서 건너뛰었습니다. README가 적듯, 20분기 흐름은 실제 게이트웨이로 돌린 적이 없습니다.
- 공개 페이지 https://kim201212.github.io/bpa-slb-solana/ 는 2026-12-11에 404입니다.
- devnet에 올라가 있는 바이너리는 2026-12-08 배포(524,064바이트)입니다. 이 트리의 ELF는 544,896바이트이고, `docs/DEPLOY_DEVNET.md`의 임대 계산과 맞습니다. 두 크기가 다른 것은 배포가 `main`보다 뒤처져 있기 때문입니다.
- `npm run demo`, `cargo fmt`, clippy, `cargo audit`는 이 세션에서 다시 돌리지 않았습니다. 프로그램 소스 커밋 `20d1c7f`의 CI run 48448961871이 그 step을 통과했습니다. 같은 `programs/`를 가진 `dbac0a392a4fdd56a5b39a07858f4a75609f344e`의 CI run 48808975024도 anchor job이 성공입니다.
