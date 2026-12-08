# Example data — Busan port bunkering supply

`busan-supply.example.json` is **example data**. It is not a Busan Port Authority statistic, not an IMO DCS filing, and not a legal KPI source. The tonnes are invented so the non-clean share is exact.

The document is canonical JSON: UTF-8, keys sorted lexicographically, separators `,` and `:`, no whitespace. `example_data` is `true` inside the file. The share calculation does not read that flag.

With the default clean set (ammonia, biofuel, hydrogen, methanol), methanol is the only clean line. Non-clean supply is 950 t out of 1,000 t, which is 95%. `attained_scaled` is `95000000` (95 times `1000000`). LNG is in the file and is not clean under the default. LNG stays out of the default by decision (2026-12-04, #86). Change it with the file's `clean_fuels` or with `--clean-fuels`. The share formula does not special-case LNG.

`--clean-fuels methanol,LNG` on that example is 90% (`90000000`).

The schema and the CLI flag are specified in the README and in `docs/ARCHITECTURE.md`.

## Demo-scale v1 files

`share-met.json`, `share-miss.json`, `share-miss-period-1.json`, and `share-miss-period-11.json` are **example data**. They are `busan-port-bunkering-supply/v1` documents, so `verifier sign` accepts them. They are not a Busan Port Authority measurement. The demo bond tests its KPI once, in period 11 (quarter 12 of 20). `npm run demo` submits `share-miss-period-11.json` for that period and does not pass `--clean-fuels`. It also sends `share-met.json` to period 0, which takes no report, and checks that the program refuses it with `NotObservationPeriod`. It no longer submits `share-miss-period-1.json`. That file stays, and `tests/miss_commitment.ts` still checks its commitment. The DCS voyage files are unchanged and remain on the verifier test path. `fixtures/auditor/matching.json` is the same bytes as `share-met.json`. The page's met button commits those rows with `period_index` set to the open period. A report is only accepted in the observation quarter, so on the page that is `period_index` 11 and the commitment is not the period-0 one below. The page's miss button commits `share-miss.json` with `period_index` set to the open period, so in the observation quarter it is the same document as `share-miss-period-11.json`. The commitments are below and in [ARCHITECTURE.md](../../docs/ARCHITECTURE.md).

Each share file states `clean_fuels`: `ammonia, biofuel, hydrogen, methanol`. LNG is not in that list. Each file includes an LNG line, and that line counts as non-clean under the default. `--clean-fuels` can replace the set. LNG stays out of the default by decision (2026-12-04, #86). The share formula does not special-case LNG.

| File | Period | Lines (tonnes) | Share under the default | `verifier sign` |
| --- | --- | --- | --- | --- |
| `share-met.json` | 0 | VLSFO 2000, LNG 1114, methanol 96886 | 3.114% | `3114000` |
| `share-miss.json` | 0 | VLSFO 4000, LNG 2228, methanol 93772 | 6.228% | `6228000` |
| `share-miss-period-1.json` | 1 | same lines as `share-miss.json` | 6.228% | `6228000` |
| `share-miss-period-11.json` | 11 | same lines as `share-miss.json` | 6.228% | `6228000` |

`3114000` is at or under the demo target `5000000` (5.000%), so the coupon stays **500 bp**. `6228000` is above it, so the coupon steps to **525 bp**, from the quarter after the one that was tested. `busan-supply.example.json` is a different example: it signs `95000000` (95%) under the same default.

With the demo salt (32 bytes of `0xA5`), `share-met.json` commits to `13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574`, `share-miss-period-1.json` commits to `db9bc9776de191b6789c0916cacb74c7ba250a6598867be9c18f71b7b69daa3d`, and `share-miss-period-11.json` commits to `a0ed3cc4ba7750216cf2e4e38dd02a124e7243f219e3b2edc3a7bd0149548033`. The DCS voyage vector stays `3dcaa9a655dbf97e34fedb0f8b7eb58274641f1586fb690b8c53ab421757c43b`.

## Field mapping

The account field names stay. A v1 file uses `imo`, which is the only identifier the schema accepts.

| Field | Demo value | What it means |
| --- | --- | --- |
| `imo` on these files, `vessel_imo` on the bond | `1234567` | Numeric supply-series ID. The signed message at offset 40 carries this number. The voyage key on the DCS files is also `imo`. It is not a ship IMO in this story. |
| `capacity_dwt` | `100000` on the DCS voyage JSON | Not a v1 key. The schema rejects it. The share does not divide by deadweight. |
| `capacity_unit` | `0` (DWT) on the bond | Kept. Init still rejects any other unit. |
