import { readRpcUrls } from "./rpcRead";

/**
 * Local stage (`npm run stage`) leaves `VITE_RPC_URL` unset, so the page
 * talks to the validator on this machine and asks it for an airdrop.
 * A static devnet build sets `VITE_RPC_URL` and must not airdrop.
 */

function present(value: string | undefined): string | undefined {
  if (value === undefined || value.trim() === "") {
    return undefined;
  }
  return value;
}

export const RPC_URL = present(import.meta.env.VITE_RPC_URL) ?? "http://127.0.0.1:8899";

/**
 * Read endpoints. An env URL stays first and is not logged. Loopback stays
 * on that one validator. Any other URL is followed by the public devnet list.
 */
export function demoRpcUrls(): string[] {
  return readRpcUrls(RPC_URL);
}

/** GitHub Actions secret that holds the pre-funded demo wallet. Not a program key. */
export const FUNDER_SECRET_NAME = "DEVNET_DEMO_FUNDER_KEYPAIR";

export function isLoopbackRpc(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

/** Devnet (or any non-local RPC). The public page sets this via `VITE_RPC_URL`. */
export function isDevnetDemo(): boolean {
  return !isLoopbackRpc(RPC_URL);
}

/**
 * Production build with no gateway URL. The dev server still mounts the stub
 * at `/channel`, which is what `npm run stage` uses. `vite preview` is a
 * production build, so it uses the in-browser stub too.
 */
export function usesBrowserChannel(): boolean {
  return present(import.meta.env.VITE_CHANNEL_URL) === undefined && import.meta.env.PROD;
}

/** True when the static build was given a funder key. The key itself stays out of the UI. */
export function funderConfigured(): boolean {
  return present(import.meta.env.VITE_DEMO_FUNDER_KEYPAIR) !== undefined;
}
