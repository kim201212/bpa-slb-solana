# THETIS-MRV lookup

Use this skill to read the cached public THETIS-MRV extract. The extract has
no CII column and is not the legal KPI. EU MRV scope is not IMO DCS.

Call `thetis_lookup` with an IMO number. Optional `year` (2018–2030) selects
the reporting year; omit it to take the latest cached year for that IMO.

Call `thetis_search` with a vessel-name substring. Optional `year`,
`ship_type` (a substring of the published type), and `limit` (1–100, default
20) narrow the list.

Each row has fuel, CO2, time at sea, CO2 per distance, transport-work
intensities, the verifier, the reporting year, and `derived_distance_nm`
(total CO2 in tonnes times 1000, divided by CO2 per distance in kg per
nautical mile). `legal_kpi_source` is false. There is no CII field.
`compute_cii` is not applied: the workbook has no fuel-type split and no
deadweight or gross tonnage.
