import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { ChannelStub } from "../services/channel-stub/src/gateway";
import { serveStub } from "../services/channel-stub/src/server";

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

/**
 * Mounts the in-memory channel gateway stub at `/channel` on the dev and
 * preview servers, so the page has a gateway on its own origin. It is a fake
 * and keeps its transactions only while the server runs. Set
 * `VITE_CHANNEL_URL` to use a real gateway instead; this mount is then unused.
 */
function channelStubGateway(): Plugin {
  const stub = new ChannelStub();
  const mount = (server: { middlewares: { use: (route: string, handler: never) => void } }) => {
    server.middlewares.use(
      "/channel",
      ((request: Parameters<typeof serveStub>[1], response: Parameters<typeof serveStub>[2]) =>
        serveStub(stub, request, response)) as never,
    );
  };
  return {
    name: "channel-stub-gateway",
    configureServer: mount,
    configurePreviewServer: mount,
  };
}

export default defineConfig({
  // GitHub Pages serves the repo at /<repo>/. Vercel and `npm run stage` stay at /.
  base: process.env.VITE_BASE && process.env.VITE_BASE !== "" ? process.env.VITE_BASE : "/",
  plugins: [react(), commitmentCryptoShim(), channelStubGateway()],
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
