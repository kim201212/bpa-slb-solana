# THETIS-MRV lookup

Use this skill to read the cached public THETIS-MRV extract. The extract has
no CII column and is not the legal KPI. EU MRV scope is not IMO DCS.

A successful `tools/call` has `isError: false`. `structuredContent` is the
payload. `content[0].text` is that object as compact JSON.

Call `thetis_lookup` with an IMO number. Optional `year` (2018–2030) selects
the reporting year; omit it to take the latest cached year for that IMO.

The row keys are `imo`, `name`, `ship_type`, `year`, `fuel_tonnes`,
`co2_tonnes`, `time_at_sea_hours`, `co2_per_distance_kg_per_nm`,
`transport_work` (`co2_per_mass_g_per_t_nm`, `co2_per_volume_g_per_m3_nm`,
`co2_per_dwt_carried_g_per_dwt_nm`, `co2_per_pax_g_per_pax_nm`,
`co2_per_freight_g_per_t_nm`), `derived_distance_nm`, `verifier`,
`source_url`, `legal_kpi_source`, and `caveats`. Decimal quantities are
strings, or null when the workbook cell is missing or not numeric.
`legal_kpi_source` is false. There is no CII, AER, or rating field.

`derived_distance_nm` is total CO2 in tonnes times 1000, divided by CO2 per
distance in kg per nautical mile, rounded half up to 6 decimal places, with
trailing zeros removed. It is null when CO2 per distance is missing or not
numeric.

`caveats` is on every row. The four strings always present are:

- `public cross-check, this source has no CII.`
- `EU MRV scope is not IMO DCS. This row is not the bond KPI.`
- `The workbook has no fuel-type split and no deadweight or gross tonnage, so compute_cii is not applied.`
- `derived_distance_nm is total CO2 in tonnes times 1000, divided by CO2 per distance in kg per nautical mile. It is not an IMO DCS distance.`

When `derived_distance_nm` is null, a fifth sentence is `CO2 per distance
is missing or not numeric, so distance was not derived.` `compute_cii` is
not applied.

Call `thetis_search` with a vessel-name substring. Optional `year`,
`ship_type` (a substring of the published type), and `limit` (1–100, default
20) narrow the list. The result is `{legal_kpi_source: false, total, limit,
ships, caveats}`. `ships` uses the lookup row. `total` is the match count
before `limit`. The search `caveats` are the public-cross-check sentence and
`EU MRV scope is not IMO DCS. These rows are not the bond KPI.` A search
with no matches is a success with `ships: []` and `total: 0`.

`INVALID_INPUT` names the field. Lookup of a valid IMO that is not in the
cache, including the synthetic demo IMO 1234567, is `NOT_FOUND`.
