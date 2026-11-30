# Toolchain pins

Recorded from the day-1 `Cargo.lock`. Do not chase newer releases during the week.

| Piece | Resolved version |
| --- | --- |
| Anchor CLI | 1.2.2 |
| Solana / Agave CLI | 4.1.2 |
| Platform-tools | v1.57 (SBPF v3, pulled by Solana CLI 4.1.2) |
| Host rustc | 1.89.0 |
| `anchor-lang` | 1.2.2 |
| `solana-instructions-sysvar` (via `anchor-lang`) | 3.0.1 |
| `solana-clock` (direct from `anchor-lang`) | 3.2.1 |
| `solana-pubkey` (direct from `anchor-lang`) | 3.0.0 |
| `solana-instruction` (direct from `anchor-lang`) | 3.5.1 |

`programs/slb_bond` depends on `anchor-lang` 1.2.2 with that crate's default features. The `solana-v4` feature stays off. Anchor's published 1.2.2 graph still links a few shared 4.x crates under the 3.x crates (for example `solana-pubkey` 4.4.0 under `solana-instruction` 3.5.1). That is the lockfile, not a feature we enabled.

Issue 3 needs a direct `solana-instructions-sysvar` dependency on the 3.x line. `anchor-lang` 1.2.2 already selected **3.0.1**. A requirement of `=3.0.0` does not unify with that. `3.0.1` is the v3 crate. Crate 4.0.0 is the v4 crate and stays out.

`anchor test` in Anchor 1.2.2 starts surfpool unless the command passes `--validator legacy` or the environment sets `ANCHOR_TEST_VALIDATOR=legacy`. CI uses the legacy validator: the Solana CLI 4.1.2 `solana-test-validator`, which is the binary issues 2.1 and 2.2 read Token-2022 from.
