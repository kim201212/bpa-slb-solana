# SLB KPI attestation

Use this skill for the BPA bunkering SLB. Commit a `busan-port-bunkering-supply/v1` supply file; the attained integer is the non-clean-fuel share, not `compute_cii`. CII and THETIS remain reference cross-checks in the other skills. A voyage file with no `schema` key can still be committed for the verifier tests. The 97-byte message is the same `SLBKPI_1` layout.

Call `make_commitment` with the canonical JSON string and the salt hex. The
signature over the 97-byte message is not this tool. Build and submit that
signature with `services/verifier`.
