# CII calculation

Use this skill for an offline reference Carbon Intensity Indicator. The bond
program does not read these numbers. The bond target is a separate integer.

Call `compute_cii` with the ship type, capacity, distance, and fuel lines
`{type, tonnes}`. `tonnes` is a decimal string. A voyage line may also carry
`cf_tco2_per_t`; the tool checks it against MEPC.308(73) and projects the
line down to `{type, tonnes}` before the arithmetic. Optional `year` (2023–2030)
adds the required CII and the A–E rating. Optional `capacity_unit` must match
the ship type (DWT or GT). `apply_g5` does not change the number: G5
(MEPC.355(78)) is not implemented, and the result says so in `caveats`.

The result's `regulatory` object is a reference (`regulatory_reference: true`,
`corrections: "none"`). It is not the bond KPI and it is not written to a
period account.

Call `get_cii_params` with a ship type to read that type's row from
`fixtures/cii/params.json`. Optional `capacity` and `year` select the
reference-line band and the Z factor.
