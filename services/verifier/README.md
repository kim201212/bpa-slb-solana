# Verifier

`npm run verifier` signs a KPI report and can also check a bond that is already on chain.

`check` is read-only. It takes a bond account and a cluster URL, fetches that account from the `slb_bond` program, and recomputes the report hash, the audit figure, and the coupon step from `fixtures/bunkering` and `fixtures/thetis`. It prints a table whose last column is `MATCH` or `MISMATCH`. It does not take a keypair, and it does not print the cluster URL.

The default program is the devnet program `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`.

## Usage

From the repository root:

```bash
npm run verifier -- check --bond <bond account> --url https://api.devnet.solana.com
```

The cluster URL is `--url`, or `ANCHOR_PROVIDER_URL`, or `DEVNET_RPC_URL`, in that order. When the URL is only in the environment, the command still does not write it to stdout or stderr.

`--program` overrides the program id. `--fixtures` is the repository root (the directory that contains `fixtures/`). The default is the current directory.

A row that does not agree exits 1, after the table. A missing bond account or a failed read exits 1 with the URL removed from the message.

## What the table compares

The bond's schedule names one observation period. The bunkering fixture with that `period_index` is hashed with the demo salt (32 bytes of `0xA5`) and its non-clean share is recomputed.

| Row | Chain | Recomputed |
| --- | --- | --- |
| report hash | On-time commitment | `SHA-256` of the canonical fixture and the salt |
| attained | On-time attained integer | Non-clean share, times `1000000` |
| audit verdict | `Audit.verdict` | `match` when the hash and the attained integer both equal the fixture |
| audit figure | `recomputed_attained_scaled` | The fixture share |
| outcome | `Period.outcome` | `Open` until crank. After crank, `Met` or `MissedAboveTarget` from the share and the period target. On a bond with an audit policy, a fresh match or an overturned mismatch uses that figure. Any other fresh mismatch is `MissedAuditMismatch`. A closed period with no fresh audit is `MissedUnaudited`. Those last two are misses |
| observation coupon | `coupon_rate_bps` | `0` while open. After crank, the rate the bond held before that crank: the base rate on the period that steps, and the stepped rate when an earlier period already stepped |
| bond rate | `current_rate_bps` | Unchanged while open. A miss moves it once from the base rate to base plus step, and a later period leaves it there (500 + 25 on the demo bond) |
| rate after | `rate_after_bps` | `0` while open. After crank, the bond rate |
| thetis snapshot hash | Hash of `fixtures/thetis/snapshot.json` | The same hash. `MISMATCH` when the extract has no ships |
| thetis vessel | `vessel_imo` | `not in THETIS extract` is `MATCH`: the demo id is a supply series, not a published ship. A ship whose CO2-per-distance cell is blank is `MISMATCH` |

`fixtures/bunkering/share-miss-period-11.json` is the observation fixture for period 11. Its share is `6228000`. Against the demo target `5000000` that is a miss, so a cranked period pays the observation coupon at 500 bp and the bond rate moves to 525 bp.

## Tests

The tests build account bytes and do not open a socket:

```bash
npx ts-mocha -p ./tsconfig.json -t 1000000 tests/keyless_check.ts
```
