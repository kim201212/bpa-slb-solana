import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const configFile = path.join(root, "vite.config.ts");
const marker = `${path.sep}node_modules${path.sep}@solana${path.sep}web3.js`;
const expectedRoot = path.join(root, "node_modules", "@solana", "web3.js");

function web3Roots(ids) {
  const roots = new Set();
  for (const id of ids) {
    const clean = id.replace(/^\0/, "");
    const idx = clean.indexOf(marker);
    if (idx !== -1) {
      roots.add(clean.slice(0, idx + marker.length));
    }
  }
  return roots;
}

function track(bucket) {
  return {
    name: "track-web3",
    generateBundle() {
      bucket.push(...this.getModuleIds());
    },
  };
}

function assertOneFrontendCopy(label, ids) {
  const roots = [...web3Roots(ids)];
  if (roots.length !== 1 || roots[0] !== expectedRoot) {
    throw new Error(`${label} @solana/web3.js resolved to ${roots.join(" | ") || "nothing"}`);
  }
}

function countPhrase(dir) {
  let hits = 0;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) {
      hits += countPhrase(full);
      continue;
    }
    if (!name.endsWith(".js")) {
      continue;
    }
    const matches = fs.readFileSync(full, "utf8").match(/Invalid public key input/g);
    hits += matches?.length ?? 0;
  }
  return hits;
}

const clientIds = [];
await build({
  configFile,
  plugins: [track(clientIds)],
});
assertOneFrontendCopy("client bundle", clientIds);
const entries = [
  ...new Set(
    clientIds
      .map((id) => id.replace(/^\0/, "").split("?")[0])
      .filter((id) => id.includes(`${marker}${path.sep}lib${path.sep}index.`)),
  ),
];
if (entries.length !== 1) {
  throw new Error(`expected one @solana/web3.js entry, found ${entries.join(" | ") || "none"}`);
}
// One PublicKey class throws this string from two sites. A second copy would be four.
const phrase = countPhrase(path.join(root, "dist", "assets"));
if (phrase !== 2) {
  throw new Error(`expected one PublicKey class in dist/assets (2 throw sites), found ${phrase}`);
}

const probeIds = [];
const outDir = path.join(root, "dist", "bundle-check");
await build({
  configFile,
  plugins: [track(probeIds)],
  ssr: { noExternal: true },
  build: {
    ssr: path.join(root, "scripts", "encode-probe.ts"),
    outDir,
    emptyOutDir: true,
    minify: false,
  },
});
assertOneFrontendCopy("encode probe", probeIds);
const probe = path.join(outDir, "encode-probe.js");
if (!fs.existsSync(probe)) {
  throw new Error(`missing ${probe}`);
}
await import(pathToFileURL(probe).href);
console.log("production bundle uses frontend/node_modules/@solana/web3.js once");
