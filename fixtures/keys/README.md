# Demo verifier key

`verifier.json` is a public demo key. The secret is in this repository so the localnet tests and `services/verifier` can sign the same reports. It stands in for a class-society API such as DNV Veracity or a 한국선급 key. It is not one of those keys.

This key is public. It must not be funded on mainnet.

A devnet rehearsal uses a different gitignored key. Generate that key locally at `fixtures/keys/devnet.json` and pass it with `--keypair`. Do not commit it.

Public key: `CvW3jokvNh48yGaff2rNHM4ijur3hGgRCP55UQqqCBJA`
