# Docs for judges

Map of the documents in this repository. Start with the README in your language, then the security note, then the test record. The design and the click-through script are the next two. Two files at the bottom are the December 2026 build notes. They stay in the tree with an **Archived / historical** banner.

## Read these

| Document | What it is for |
| --- | --- |
| [README.md](../README.md) | Korean introduction: the bond, the problem, the seven-step demo, quickstart, devnet, trust assumptions. |
| [README.en.md](../README.en.md) | The same introduction in English. Its test counts are copied from [TEST_EVIDENCE.md](TEST_EVIDENCE.md) (run on 2026-12-11). |
| [SECURITY.md](../SECURITY.md) | Threat model, the role and permission table taken from `programs/slb_bond`, known limitations, and the rejection tests in `tests/`. |
| [TEST_EVIDENCE.md](TEST_EVIDENCE.md) | The execution record: suite counts, the instruction matrix, the devnet `solana program show` output, and how to reproduce the runs. |
| [DEVNET_RUN.md](DEVNET_RUN.md) | The seven-step demo's devnet transaction table. Each row is a signature and its Explorer link. [TEST_EVIDENCE.md](TEST_EVIDENCE.md) points here. |
| [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md) | Click order and on-screen wording for the judged demo. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Accounts, PDA seeds, every instruction, the audit rules, the 161-byte message, and the private-channel disclosure. |
| [DEMO.md](DEMO.md) | The headless runner, `npm run demo`. |
| [REFERENCE.md](REFERENCE.md) | Repository layout, what is a stand-in, the bunkering-supply input, toolchain, and every way to run the code. |
| [DEMO_PAGES.md](DEMO_PAGES.md) | How the static devnet page is published. The public URL and its status are in the READMEs. |
| [DEPLOY_DEVNET.md](DEPLOY_DEVNET.md) | The manual `deploy-devnet` workflow, the program id, and the rent figure for the current ELF. |
| [TOOLCHAIN.md](TOOLCHAIN.md) | The pinned Anchor, Solana, and Rust versions CI installs. |

## Archived / historical

These files are kept. Read the banner at the top of each one before using them as a description of the program.

| Document | Why it is archived |
| --- | --- |
| [PLAN.md](PLAN.md) | Build plan and milestone calendar for 1–15 December 2026. Its two-period demo script is the plan the 20-quarter bond replaced. |
| [ISSUES.md](ISSUES.md) | Issue texts filed for that build. The checkboxes were not ticked when the issues merged, and issue 3 still describes a 97-byte `SLBKPI_1` message. The program checks 161 bytes, domain `SLBKPI_2`. |

## Elsewhere in the tree

| Path | What it is |
| --- | --- |
| [LICENSE](../LICENSE) | MIT. Copyright (c) 2026 kim201212. |
| `fixtures/bunkering/README.md` | The example supply files. They are example data. |
| `fixtures/keys/README.md` | The committed demo verifier key, and the warning against funding it. |
| `fixtures/dcs/README.md` | Synthetic voyage files used by the verifier tests. |
| `fixtures/thetis/SOURCE.md` | Where the cached THETIS extract came from. |
| `.github/workflows/ci.yml` | The anchor, frontend, and plugin jobs. |
