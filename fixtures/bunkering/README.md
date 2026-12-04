# Example data — Busan port bunkering supply

`busan-supply.example.json` is **example data**. It is not a Busan Port Authority statistic, not an IMO DCS filing, and not a legal KPI source. The tonnes are invented so the non-clean share is exact.

The document is canonical JSON: UTF-8, keys sorted lexicographically, separators `,` and `:`, no whitespace. `example_data` is `true` inside the file. The share calculation does not read that flag.

With the default clean set (ammonia, biofuel, hydrogen, methanol), methanol is the only clean line. Non-clean supply is 950 t out of 1,000 t, which is 95%. `attained_scaled` is `95000000` (95 times `1000000`). LNG is in the file and is not clean under the default. That default is provisional pending the team's LNG definition. Change it with the file's `clean_fuels` or with `--clean-fuels`. The share formula does not special-case LNG.

The schema and the CLI flag are specified in the README and in `docs/ARCHITECTURE.md`.
