# SLB KPI attestation

Use this skill for the BPA bunkering SLB. Commit a `busan-port-bunkering-supply/v1` supply file; the attained integer is the non-clean-fuel share, not `compute_cii`. CII and THETIS remain reference cross-checks in the other skills. A voyage file with no `schema` key can still be committed for the verifier tests. The 161-byte message is the same `SLBKPI_2` layout, which ends with the signature of the private-channel transaction that carries the document.

The plugin's `make_commitment` tool is not implemented and returns
`NOT_IMPLEMENTED`. Compute the commitment with the verifier CLI:
`npm run verifier -- commit --fixture <file> --salt <64 hex chars>`. Build and
submit the signature over the 161-byte message with `services/verifier` too
(`sign`, `submit`). `submit` first writes the document and salt into the private
channel (`--channel-url`), and `audit` reads them back.
