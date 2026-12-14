# Public demo page (devnet, through 2026-12-15)

A static copy of the demo page, pointed at devnet, for a public URL until about 2026-12-15. `npm run stage` is unchanged: it still starts a local validator, airdrops on that validator, and mounts the channel stub in the Vite dev server.

The program is already on devnet at `DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo`. This page does not deploy or change it.

## What the page does on devnet

- RPC is `VITE_RPC_URL`. The Pages workflow uses the `DEVNET_DEMO_RPC_URL` secret when it is set, and `https://api.devnet.solana.com` when it is not.
- There is no browser airdrop. A pre-funded wallet transfers devnet SOL to keys this tab generates and keeps in `sessionStorage`. The bond PDA is the admin key plus a bond number, so two visitors do not share a bond. Each start tops the admin up to 0.5 SOL, the verifier up to 0.02 SOL, and the investor up to 0.05 SOL (the investor pays to open its cash account if the coupon step has not already). Later starts in the same tab only send the difference.
- The channel cannot be the Vite middleware on a static host. The production build runs `services/channel-stub` in the browser. The page says it is a stand-in (대역). Closing the tab drops the disclosures. Set `VITE_CHANNEL_URL` only to use a real gateway instead.

The funder secret is inlined into the JavaScript. Anyone who loads the site can read it and take the SOL. Use a new key that holds only devnet SOL. Do not reuse `DEVNET_DEPLOYER_KEYPAIR`, `DEVNET_PROGRAM_KEYPAIR`, or `fixtures/keys/verifier.json`.

## What Hyunggi has to set

### GitHub Pages (default)

1. Generate a new key. Do not commit the file.

   ```bash
   solana-keygen new --no-bip39-passphrase -o devnet-demo-funder.json
   solana-keygen pubkey devnet-demo-funder.json
   ```

2. Send devnet SOL to that pubkey. About **0.6 SOL** is drawn per fresh visit (usually less on a repeat in the same tab). **5 SOL** covers a short public run. The public RPC will not airdrop to visitors; airdrop or transfer to this funder from a CLI.

   ```bash
   solana airdrop 2 <pubkey> --url devnet
   ```

3. Repository secret **`DEVNET_DEMO_FUNDER_KEYPAIR`**: Settings → Secrets and variables → Actions → New repository secret. The value is the whole `devnet-demo-funder.json` file (a JSON array of 64 numbers). Not a seed phrase. Not the deployer key.

4. Optional repository secret **`DEVNET_DEMO_RPC_URL`**: a devnet HTTPS RPC URL. Leave it unset to use `https://api.devnet.solana.com`. The Pages workflow passes that secret to the build as `VITE_RPC_URL` and does not print the value. The page polls every 2 seconds, and the public RPC may rate-limit that. A read that gets 429, a network error, a JSON-RPC error, or an unauthorized body waits and tries again, then tries the next public devnet endpoint, with this URL still first. A transaction does the same for any error, and waits longer between tries. The page keeps the last successful snapshot and shows `stale data`. The screen shows only the host of the RPC URL, not the path or the query. If the URL contains an API key, this secret is the right place: the workflow does not print it, but the built JavaScript does contain it.

5. Settings → Pages → Build and deployment → Source: **GitHub Actions**. The workflow is `.github/workflows/pages.yml`. It runs on a push to `main` and from Actions → pages → Run workflow. It does not run on pull requests. The site is `https://<user>.github.io/<repo>/` (this repo: `https://kim201212.github.io/bpa-slb-solana/`).

6. After the first green run, the log line `Funder public key` is the address that must hold the SOL. Confirm it matches step 1.

### Vercel (alternative)

Import the repo with the **repository root** as the project root (`vercel.json` builds `frontend/`). If the project root is `frontend/` instead, `frontend/vercel.json` is the one Vercel uses.

Environment variables, available at **build** time:

| Name | Value |
| --- | --- |
| `VITE_DEMO_FUNDER_KEYPAIR` | The same JSON array as `DEVNET_DEMO_FUNDER_KEYPAIR` |
| `VITE_RPC_URL` | Devnet RPC URL, for example `https://api.devnet.solana.com` |

Do not set `VITE_BASE`. Vercel serves the site at `/`.

## After 2026-12-15

The workflow stops deploying when the UTC date is after 2026-12-15. The last published site stays up, and it still contains the funder key, until Pages is turned off (Settings → Pages → source None) or the Vercel project is removed. Drain the funder wallet. Delete `DEVNET_DEMO_FUNDER_KEYPAIR` if nothing else should be able to rebuild the page with it.

To take the site down earlier, turn Pages off or disable the `pages` workflow. Stopping the workflow does not delete an already published key.
