# Synthetic DCS fixtures

`container-met.json` and `container-miss.json` are synthetic. They are not IMO DCS filings. Ship-level IMO DCS is not public; anonymized publication is scheduled after 2027-09-01.

Each of those two files is the canonical commitment document for that fixture: UTF-8 JSON, keys sorted lexicographically, separators `,` and `:`, no whitespace. The met document is 1,000 t HFO for IMO 1234567, vessel name BUSAN DEMO. The miss document is the same ship with 2,000 t HFO. The ship is synthetic.

`bulk-carrier.json` is a second synthetic calculator fixture. The demo command does not submit it.
