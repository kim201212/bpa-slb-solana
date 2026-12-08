# Synthetic DCS fixtures

`container-met.json`, `container-miss.json`, and `container-miss-period-1.json` are synthetic. They are not IMO DCS filings. Ship-level IMO DCS is not public; anonymized publication is scheduled after 2027-09-01.

The 4 Dec story KPI is the non-clean-fuel share of Busan port bunkering supply. Those example files are [`fixtures/bunkering/`](../bunkering/README.md). `npm run demo` submits `share-miss-period-11.json` from that directory, for the one quarter that tests the KPI, and sends `share-met.json` to period 0 only to show the program refuse it. The JSON below stays on the verifier test path. The auditor fixtures hash `share-met.json`, not these voyage files. The screen labels the resulting scaled integers as percent. `imo` on these files is the same numeric ID the bond stores in `vessel_imo` (`1234567`). `capacity_dwt` stays `100000`.

Each of those files is a verifier-test vector only. The page and `npm run demo` do not submit them. The canonical form is UTF-8 JSON, keys sorted lexicographically, separators `,` and `:`, no whitespace. The met document is 1,000 t HFO for IMO 1234567, vessel name BUSAN DEMO, `period_index` 0. The miss document is the same ship with 2,000 t HFO, still `period_index` 0. `container-miss-period-1.json` is that miss document with `period_index` 1. Verifier tests submit it so a test can leave period 0 at the 500 bp coupon and step period 1 to 525 bp. The ship is synthetic.

`bulk-carrier.json` is a second synthetic calculator fixture. The demo command does not submit it.
