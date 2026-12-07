/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_RPC_URL?: string;
  /** Private-channel gateway. Omitted: the dev server's in-memory stub at /channel. */
  readonly VITE_CHANNEL_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
