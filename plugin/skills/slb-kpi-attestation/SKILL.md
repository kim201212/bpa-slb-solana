# SLB KPI attestation

Use this skill to commit to a voyage file, or to a `busan-port-bunkering-supply/v1` file, before a class-society signature. The bunkering file's attained integer is the non-clean-fuel share, not `compute_cii`. The 97-byte message is the same `SLBKPI_1` layout.

Call `make_commitment` with the canonical JSON string and the salt hex. The
signature over the 97-byte message is not this tool. Build and submit that
signature with `services/verifier`.
