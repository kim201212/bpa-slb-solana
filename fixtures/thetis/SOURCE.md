# THETIS-MRV snapshot

Public page: <https://mrv.emsa.europa.eu/#public/emission-report>

Workbook year: **2024** (sheet `2024 Full ERs`).

EMSA file: `2024-v257-28112026-EU MRV Publication of information.xlsx`
(version 257, generated 28 Nov 2026). Downloaded 30 Nov 2026.

The public page's downloadable-files list is
`https://mrv.emsa.europa.eu/api/public-emission-report/downloadable-files`.
The file itself was:

```bash
curl -fsSL -A "Mozilla/5.0" \
  -o "2024-v257-28112026-EU MRV Publication of information.xlsx" \
  "https://mrv.emsa.europa.eu/api/public-emission-report/reporting-period-document/binary/2024/257"
```

That workbook is not committed. The command that turned it into
`fixtures/thetis/snapshot.json` is:

```bash
python3 scripts/export_thetis_snapshot.py \
  --xlsx "2024-v257-28112026-EU MRV Publication of information.xlsx" \
  --out fixtures/thetis/snapshot.json
```

The script keeps a small deterministic subset (see its docstring): eight
container ships, eight bulk carriers, eight oil tankers, eight chemical
tankers, and one bulk carrier whose published CO2-per-distance cell is not
numeric. `plugin/` does not run the script, does not fetch EMSA, and does not
parse XLSX. `thetis_lookup` and `thetis_search` read this JSON only.

The extract is a public cross-check. It is not the legal KPI. The workbook
has no CII column.
