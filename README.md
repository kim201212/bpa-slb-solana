[English](README.en.md)

[![ci](https://github.com/kim201212/bpa-slb-solana/actions/workflows/ci.yml/badge.svg)](https://github.com/kim201212/bpa-slb-solana/actions/workflows/ci.yml)

# BPA 북극항로 연계 지속가능연계채권 (온체인 데모)

Busan Blockchain Hackathon 2026 · Track 01 Busan RWA

**환경 목표를 지키지 못하면 이자가 올라가는 채권**을 Solana 위에 올렸습니다. 목표 달성 여부의 보고, 감사, 금리 인상, 이자와 원금 지급이 모두 체인의 프로그램 규칙대로 실행되고, 누구나 그 기록을 확인할 수 있습니다.

> 해커톤 프로토타입입니다. 발행사, 검증기관, 감사인의 키와 공급량 자료, 결제 토큰은 모두 데모용 대역입니다. [실제인 것과 데모용인 것](#실제인-것과-데모용인-것)에 구분해 두었습니다.

- 라이브 데모 (devnet): https://kim201212.github.io/bpa-slb-solana/
- devnet 트랜잭션 기록 (발행부터 상환까지 32건): [docs/DEVNET_RUN.md](docs/DEVNET_RUN.md)
- Solana Explorer에 있는 프로그램 (devnet): https://explorer.solana.com/address/DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo?cluster=devnet
- 검증 가능한 빌드: [실행 파일 해시 재현](#검증-가능한-빌드)
- 테스트 증빙: [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md)

## 테스트 증빙 / Test evidence

심사에 제출하는 실행 기록은 [docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md)에 있습니다. 온체인 스위트, 프론트엔드 빌드, 플러그인 테스트의 통과 수, 명령별 매트릭스, devnet 프로그램 계정을 적었습니다. devnet 데모 트랜잭션은 [docs/DEVNET_RUN.md](docs/DEVNET_RUN.md)에 있습니다.

## 한눈에 보기

| | |
| --- | --- |
| 발행사 (가정) | 부산항만공사 (BPA) |
| 상품 | 지속가능연계채권 (SLB), Token-2022 토큰으로 발행 |
| 환경 목표 (KPI) | 부산항 벙커링 공급량 중 **비청정 연료 비중 5.000% 이하** |
| 만기와 이자 | 5년, 분기마다 이자 지급, 총 20회 |
| 쿠폰 | 연 5.00% (분기 1.25%) |
| KPI 판정 | 3년차 말(12분기)에 한 번 |
| 목표 미달 시 | 13분기부터 연 5.25%로 인상. 한 번 오르면 내려가지 않음 |
| 체인 | Solana (Anchor 프로그램 `slb_bond`) |

## 어떤 문제를 푸는가

지속가능연계채권은 발행사가 환경 목표를 못 지키면 이자를 더 주기로 약속하는 채권입니다. 이 약속이 지켜지는지 투자자가 직접 확인하기는 어렵습니다.

- 목표 달성 수치를 누가 보고했는지, 감사가 그 수치를 확인했는지, 금리가 약속대로 바뀌었는지가 여러 기관의 문서에 흩어져 있습니다.
- 수치의 근거 자료(연료 공급 내역)는 영업 정보라 공개할 수 없습니다.

이 프로젝트의 답은 세 가지입니다.

1. **규칙은 공개 체인에 둡니다.** 금리 인상 조건과 이자 계산은 프로그램이 실행하고, 발행사도 바꿀 수 없습니다.
2. **원자료는 비공개로 둡니다.** 공급 내역 원문은 [Solana Private Channels](https://github.com/solana-foundation/solana-private-channels)에 두고, 공개 체인에는 서명된 수치와 원문의 해시만 올립니다.
3. **보고를 그대로 믿지 않습니다.** 감사인이 원문과 보고를 대조한 결과를 체인에 올려야 KPI가 확정됩니다. 불일치면 제3자가 판정할 때까지 금리가 움직이지 않습니다.

## 누가 무엇을 하는가

| 역할 | 하는 일 | 실무에서의 주체 |
| --- | --- | --- |
| 발행사 | 채권 발행, 분기마다 이자 지급, 만기에 원금 상환 | 부산항만공사 |
| 투자자 | 허용 목록(KYC)에 오른 지갑만 채권 보유 | 기관 투자자 |
| 검증기관 | 12분기 KPI 수치와 원문 해시에 서명해 보고 | KPI 산출·검증 기관 |
| 감사인 | 비공개 채널의 원문을 보고와 대조하고 결과(일치·불일치)를 체인에 서명 | 회계법인 또는 채권평가사 |
| 확정자 | 감사가 불일치일 때 그 감사를 인정할지 기각할지 판정 | 사채관리회사 |

발행사 키는 감사인이나 확정자가 될 수 없고, 보고에 서명한 검증기관은 자기 보고를 감사하거나 판정할 수 없습니다. 프로그램이 거부합니다.

## 어떻게 동작하는가

```mermaid
flowchart LR
    A["검증기관<br/>KPI 수치 서명"] --> B["공개 체인<br/>수치 + 원문 해시"]
    A --> C["비공개 채널<br/>공급 내역 원문"]
    C --> D["감사인<br/>원문과 보고 대조"]
    D --> E{"감사 결과"}
    E -- 일치 --> F["보고 수치로 판정"]
    E -- 불일치 --> G["잠정 미달<br/>금리 그대로"]
    G --> H["확정자 판정"]
    H -- 인정 --> I["미달 확정"]
    H -- 기각 --> F
    F --> J["달성: 연 5.00% 유지<br/>미달: 13분기부터 연 5.25%"]
    I --> J
```

- **이자**: 분기마다 `액면 × 연 이율 ÷ 4`를 프로그램이 계산해 모든 보유자에게 한 번에 지급합니다. 보유자를 빠뜨리거나 금액을 바꾼 지급은 실패합니다.
- **금리 인상**: 12분기가 미달로 확정되면 13분기 이자부터 연 5.25%가 적용됩니다. 미달이 난 12분기 자체는 연 5.00%로 지급합니다.
- **미달이 되는 경우**: 수치가 목표를 넘을 때, 기한 내 보고가 없을 때, 감사가 불일치이고 확정자가 인정할 때(또는 기한까지 판정하지 않을 때), 기한까지 감사가 없을 때.
- **잠정 미달**: 감사가 불일치인 동안에는 12분기를 확정할 수 없고, 금리도 그대로이며, 13분기도 열리지 않습니다.

## 데모 흐름

`npm run stage` 한 줄로 로컬 체인과 화면이 뜹니다. 5년을 몇 분으로 줄여, 버튼을 누르며 일곱 단계를 따라갑니다. 왼쪽에는 현재 쿠폰, KPI 판정, 20회 이자 일정이 항상 보이고, 오른쪽에는 단계별 버튼과 그 단계에서 보낸 트랜잭션이 보입니다.

| 단계 | 누르는 버튼 | 화면에서 확인할 것 |
| --- | --- | --- |
| 1. 발행 | `로컬 데모 시작` | 채권·일정·감사 정책이 체인에 생성되고, 허용 지갑에만 1,000단위가 발행됩니다 |
| 2. 1~11분기 이자 | `1~11분기 이자 지급` | 분기당 12,500,000원씩 11회, 일정표가 한 칸씩 채워집니다 |
| 3. KPI 보고 (12분기) | `미달 제출` 또는 `달성 제출` | 공급 내역 표와 비중 계산, 체인에 올라간 수치와 원문 해시. 보고 기한은 20초입니다 |
| 4. 감사 | `채널에서 불러오기` → `해시 확인` → `감사 결과 제출` | 비공개 채널에서 받은 원문의 해시가 체인의 해시와 일치하는지, 감사 결과가 체인에 기록되는지 |
| 5. KPI 확정 | `KPI 확정` | 미달이면 쿠폰이 연 5.00% → 연 5.25%로 바뀌고, 13분기부터 적용된다고 표시됩니다 |
| 6. 12~20분기 이자 | `12~20분기 이자 지급` | 12분기는 12,500,000원, 13~20분기는 13,125,000원 |
| 7. 만기 상환 | `만기 상환` | 원금 1,000,000,000원이 상환되고 채권 토큰이 소각됩니다 |

상환 뒤 `새 채권으로 다시 시작`을 누르면 체인을 다시 띄우지 않고 다음 채권으로 다른 경로를 이어서 볼 수 있습니다.

### 보여줄 수 있는 세 가지 경로

1,000단위(액면 1,000,000원) 기준입니다.

| 경로 | 3단계에서 | 4~5단계에서 | 결과 | 투자자 수령액 |
| --- | --- | --- | --- | --- |
| 목표 달성 | `달성 제출` (3.114%) | 감사 일치 → 확정 | 연 5.00% 유지 | 이자 250,000,000원 + 원금 = 1,250,000,000원 |
| 목표 미달 | `미달 제출` (6.228%) | 감사 일치 → 확정 | 13분기부터 연 5.25% | 이자 255,000,000원 + 원금 = 1,255,000,000원 |
| 거짓 보고 적발 | `잘못된 보고 제출` | 감사 불일치 → `잠정 미달` → `감사 인정 · 미달 확정` → 확정 | 13분기부터 연 5.25% | 1,255,000,000원 |

세 번째 경로가 이 프로젝트의 핵심입니다. 검증기관이 미달 문서의 해시 위에 달성 수치(3.114%)를 서명해도, 감사인이 원문을 다시 계산해 "보고 3.114% ≠ 감사 재계산 6.228%"를 체인에 올립니다. 그 순간 12분기는 잠정 미달이 되고, 확정자(사채관리회사 역할)가 인정해야 금리가 오릅니다. 반대로 감사가 틀렸다면 `감사 기각 · 보고 수치로 판정`으로 보고 수치대로 확정됩니다.

화면 문구까지 적은 클릭 순서는 [docs/DEMO_RUNBOOK.md](docs/DEMO_RUNBOOK.md)에 있습니다.

## 실행 방법

필요한 것: Node 22, Anchor CLI 1.2.2, Solana CLI 4.1.2, Rust 1.89.0. Anchor 1.2.2와 Solana CLI는 [docs/TOOLCHAIN.md](docs/TOOLCHAIN.md)에 있습니다.

```bash
git clone https://github.com/kim201212/bpa-slb-solana && cd bpa-slb-solana
npm ci
npm ci --prefix frontend
npm run stage
```

- 프로그램을 빌드하고(처음 한 번), 로컬 검증기를 8899 포트에 띄우고, 화면을 http://127.0.0.1:5173 에 엽니다. Ctrl-C로 종료합니다.
- 실제 Solana Private Channels 게이트웨이를 Docker로 함께 띄우려면 `npm run stage:spc`를 씁니다.

화면 없이 같은 흐름을 명령줄로 끝까지 실행하고 결과를 검사하려면:

```bash
npm ci
anchor build --ignore-keys
npm run demo
```

테스트:

```bash
NO_DNA=1 anchor test --validator legacy   # 온체인 테스트
python3 -m unittest discover -s tests/plugin
```

다른 실행 옵션과 도구 버전은 [docs/REFERENCE.md](docs/REFERENCE.md)에 있습니다.

## devnet 배포

프로그램은 Solana devnet에 올라가 있습니다. 로컬 데모와 같은 프로그램 ID입니다.

| | |
| --- | --- |
| 프로그램 ID | [`DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`](https://explorer.solana.com/address/DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo?cluster=devnet) |
| 마지막 배포 | 2026-12-08, 슬롯 530732558 |
| 배포한 코드 | `main`의 커밋 `e6eab69` (20분기 일정과 온체인 감사 포함) |
| 프로그램 크기 | 524,064바이트 |
| 업그레이드 권한 | `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6` |
| 배포 방법 | GitHub Actions `deploy-devnet` 워크플로. 수동 실행이고 리뷰어 승인이 필요합니다 |

- 배포는 수동이라, 위 커밋 이후에 프로그램이 바뀌면 devnet의 빌드는 `main`보다 늦습니다. 지금 올라간 빌드는 Explorer의 마지막 배포 슬롯으로 확인할 수 있습니다.
- 절차와 비용 계산은 [docs/DEPLOY_DEVNET.md](docs/DEPLOY_DEVNET.md)에 있습니다. 배포 잡은 `solana-verify` 빌드를 올리고, 온체인 실행 파일 해시와 그 빌드의 해시를 잡 요약에 적습니다. 둘이 다르면 잡이 실패합니다.

### 검증 가능한 빌드

실행 파일 해시는 배포 실행 요약을 봅니다. 같은 커밋을 누구나 다시 맞춰 볼 수 있습니다. 워크스페이스 `Cargo.toml`과 릴리스 프로파일이 저장소 루트에 있고, 그 루트에서 `slb_bond`는 `programs/slb_bond`로 잡히므로 mount 경로는 기본값(저장소 루트)입니다. Docker와 solana-verify 0.6.1이 필요합니다. 기본 아키텍처는 v0이라 아래 명령은 `--arch v3`와 워크플로와 같은 이미지를 붙입니다. 검증 데이터를 체인에 올릴지 물으면 no입니다.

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

`<commit>`은 그 배포가 빌드한 커밋입니다.
- 일곱 단계 데모의 devnet 트랜잭션 표는 [docs/DEVNET_RUN.md](docs/DEVNET_RUN.md)입니다. Actions의 `devnet-run` 워크플로가 그 표를 쓰고 풀 리퀘스트를 엽니다.

## 공개 데모 페이지 (devnet, ~2026-12-15)

공개 페이지: https://kim201212.github.io/bpa-slb-solana/

같은 화면을 정적 사이트로 devnet에 붙여 두었습니다. GitHub Pages가 기본이고, `vercel.json`은 대안입니다. `npm run stage`는 로컬 검증기, 에어드롭, Vite의 채널 대역 그대로입니다.

공개된 페이지의 자바스크립트에는 Actions 시크릿 **`DEVNET_DEMO_FUNDER_KEYPAIR`**의 devnet 키(JSON 배열)가 들어 있습니다. Settings → Pages 소스는 **GitHub Actions**입니다. 이 키는 배포 권한 키(`DEVNET_DEPLOYER_KEYPAIR`)가 아닙니다. devnet SOL만 담습니다. 절차는 [docs/DEMO_PAGES.md](docs/DEMO_PAGES.md)에 있습니다.

## 실제인 것과 데모용인 것

| 항목 | 상태 |
| --- | --- |
| 채권 규칙 (일정, 이자 계산, 금리 인상, 감사·판정, 상환) | **실제로 동작**합니다. Solana 프로그램이 실행하고 온체인 테스트로 검증합니다 |
| 투자자 제한 | **실제로 동작**합니다. 토큰 계정은 동결 상태로 생성되고 허용 목록의 지갑만 풀립니다. 다만 신원 확인 기관은 없고 발행사가 목록을 씁니다 |
| 원문 해시 대조 | **실제로 동작**합니다. 원문과 salt로 SHA-256을 다시 계산해 체인의 해시와 비교합니다 |
| 비공개 채널 | 기본은 메모리 대역입니다. 실제 Private Channels v1.0.0 게이트웨이는 로컬 Docker로 띄울 수 있고, 이전 빌드에서 2026-12-07에 실행해 확인했습니다. 지금의 20분기·감사 흐름은 실제 게이트웨이로 실행해 보지 않았습니다 |
| 발행사·검증기관·감사인·확정자 | **데모 키**입니다. 실제 기관이 아닙니다 |
| 공급량 자료 | **예시 데이터**입니다. 부산항만공사 통계가 아닙니다 |
| 결제 토큰 | 데모가 직접 발행한 토큰입니다. 원화 스테이블코인의 대역이며 돈이 아닙니다 |
| 시간 | 5년을 몇 분으로 줄였습니다. 12분기 보고 기한 20초와 만기 60초는 체인 시계로 실제로 기다립니다 |
| devnet | 프로그램은 **배포되어 있습니다** ([devnet 배포](#devnet-배포)). `npm run stage`는 로컬 체인입니다. 2026-12-15까지 공개 정적 페이지를 올릴 수 있습니다 ([docs/DEMO_PAGES.md](docs/DEMO_PAGES.md)) |

알아둘 한계:

- 체인은 원문을 직접 읽지 못합니다. 감사인과 확정자의 서명을 믿는 구조입니다. 원문을 체인에 공개해 불일치를 증명하는 방식은 만들지 않았습니다.
- 채권 대금 납입은 구현하지 않았습니다. 발행은 허용 지갑에 토큰을 발행할 뿐이고, 조달 자금의 사용처는 체인에 기록되지 않습니다.
- 이자는 발행사가 지급 트랜잭션을 보내야 나갑니다. 금액과 대상은 프로그램이 정하지만, 지급일에 자동으로 실행되지는 않습니다.
- KPI는 부산항 전체 벙커링 공급량 기준입니다. 북극항로를 운항하는 개별 선박을 측정하지 않습니다. LNG는 청정 연료로 치지 않습니다.

## Trust assumptions / 신뢰 가정

역할별 권한, 한계, 거부 테스트는 [SECURITY.md](SECURITY.md)에 있습니다. 해커톤 프로토타입입니다. 프로그램이 지금 허용하는 일과, 운영에 올릴 때 바꿀 일입니다.

- **발행 한도가 없습니다.** 채권 관리자(`current_admin`)는 KYC 허용 목록에 있는 지갑에, 원하는 수량만큼, 만기 이후를 포함해 언제든 발행할 수 있습니다 (`programs/slb_bond/src/instructions/mint_to_investor.rs`).
- **devnet 프로그램은 바꿀 수 있습니다.** 프로그램 `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`의 업그레이드 권한은 `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6`입니다. 이 키가 프로그램을 다른 바이너리로 바꿀 수 있습니다.
- **KYC 동결·해동 권한은 본드 PDA입니다.** 발행 권한과 동결 권한 모두 본드 PDA입니다. `mint_to_investor`가 해동하고, `deactivate_kyc`가 다시 동결합니다.
- **운영 버전이라면.** 발행 상한을 두거나 정산 뒤에 발행을 잠그고, 업그레이드 권한을 멀티시그로 옮기거나 프로그램을 불변으로 둡니다.
- **`fixtures/keys/verifier.json`은 공개된 데모 전용 키입니다.** 로컬 테스트와 화면이 같은 서명을 만들려고 저장소에 넣었습니다. 메인넷에 자금을 넣으면 안 됩니다.
- **초기 git 이력에 로컬넷 프로그램 키페어가 있습니다.** `target/deploy/slb_bond-keypair.json`은 초기에 들어 있었고 #79에서 빠졌습니다. devnet 프로그램 키도, 배포자 키도 아닙니다.

## 기술 구성

| 위치 | 내용 |
| --- | --- |
| `programs/slb_bond` | Anchor 프로그램. 채권·일정·보고·감사·이자·상환 명령 |
| `services/verifier` | 검증기관 CLI. 원문 해시 계산, 서명, 보고 제출, 채널 감사 |
| `services/keeper` | 기한이 지난 분기를 확정하는 CLI |
| `services/channel-stub` | 비공개 채널 게이트웨이의 메모리 대역 |
| `frontend` | 데모 화면 (Vite + React) |
| `tests` | 온체인 테스트와 화면 흐름 테스트 |

- 채권 토큰은 Token-2022의 기본 동결(DefaultAccountState)과 이자 표시(InterestBearing) 확장을 씁니다.
- 검증기관 서명은 Solana의 ed25519 사전 컴파일로 검증합니다.
- 프로그램 ID: `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`

## 문서

- [문서 지도](docs/INDEX.md): 심사위원이 어떤 문서를 보면 되는지
- [보안](SECURITY.md): 위협 모델, 역할과 권한, 알려진 한계, 거부 테스트
- [데모 런북](docs/DEMO_RUNBOOK.md): 시연 클릭 순서와 화면 문구
- [아키텍처](docs/ARCHITECTURE.md): 계정, 명령, 감사 규칙, 비공개 채널
- [참고 자료](docs/REFERENCE.md): 저장소 구조, 대역 목록, 입력 형식, 도구 버전, 실행 옵션
- [테스트 증빙](docs/TEST_EVIDENCE.md), [명령줄 데모](docs/DEMO.md), [devnet 배포](docs/DEPLOY_DEVNET.md), [devnet 실행 기록](docs/DEVNET_RUN.md)
- [개발 계획](docs/PLAN.md)과 [이슈 분해](docs/ISSUES.md)는 보관용입니다. 맨 위의 Archived / historical 배너를 보세요.

## 라이선스 / License

[MIT](LICENSE). Copyright (c) 2026 kim201212.
