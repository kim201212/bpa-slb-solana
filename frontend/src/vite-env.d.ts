/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_RPC_URL?: string;
  /**
   * Private-channel gateway. Omitted on the dev server: the in-memory stub at
   * /channel. Omitted on a production build: the same stub runs in the browser.
   */
  readonly VITE_CHANNEL_URL?: string;
  /**
   * JSON array of 64 bytes, the pre-funded devnet demo wallet. Build-time only.
   * Never commit a real key. See docs/DEMO_PAGES.md (`DEVNET_DEMO_FUNDER_KEYPAIR`).
   */
  readonly VITE_DEMO_FUNDER_KEYPAIR?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
