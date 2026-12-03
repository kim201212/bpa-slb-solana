import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const frontendModules = path.resolve(__dirname, "node_modules");

function commitmentCryptoShim(): Plugin {
  const shim = path.resolve(__dirname, "src/commitment-crypto.ts");
  const commitment = `${path.sep}services${path.sep}verifier${path.sep}src${path.sep}commitment.ts`;
  return {
    name: "commitment-crypto-shim",
    enforce: "pre",
    resolveId(source, importer) {
      if (source !== "crypto" || importer === undefined) {
        return null;
      }
      if (importer.split("?")[0].endsWith(commitment)) {
        return shim;
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [react(), commitmentCryptoShim()],
  resolve: {
    // services/verifier/src/message.ts lives outside frontend/ and would
    // otherwise load the repo-root copy of these packages. Two PublicKey
    // classes make `instanceof` fail in the production bundle.
    dedupe: ["@solana/web3.js", "buffer"],
    alias: {
      "@solana/web3.js": path.resolve(frontendModules, "@solana/web3.js"),
      buffer: path.resolve(frontendModules, "buffer"),
    },
  },
  define: {
    global: "globalThis",
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    fs: {
      allow: [path.resolve(__dirname, "..")],
    },
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
