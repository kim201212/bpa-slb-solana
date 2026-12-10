// Print the public key of DEVNET_DEMO_FUNDER_KEYPAIR / VITE_DEMO_FUNDER_KEYPAIR.
// The secret stays in the environment. This script does not print it.
import { Keypair } from "@solana/web3.js";

const raw = process.env.VITE_DEMO_FUNDER_KEYPAIR ?? "";
if (raw.trim() === "") {
  console.error("DEVNET_DEMO_FUNDER_KEYPAIR is empty.");
  console.error("Set it to the JSON array from `solana-keygen new` (64 bytes). See docs/DEMO_PAGES.md.");
  process.exit(1);
}

let parsed;
try {
  parsed = JSON.parse(raw);
} catch {
  console.error("DEVNET_DEMO_FUNDER_KEYPAIR must be the JSON array from a solana-keygen file, not a seed phrase.");
  process.exit(1);
}
if (!Array.isArray(parsed) || parsed.length !== 64 || parsed.some((n) => typeof n !== "number" || n < 0 || n > 255)) {
  console.error("DEVNET_DEMO_FUNDER_KEYPAIR must be a JSON array of 64 bytes.");
  process.exit(1);
}

const pubkey = Keypair.fromSecretKey(Uint8Array.from(parsed)).publicKey.toBase58();
const forbidden = {
  PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6: "DEVNET_DEPLOYER_KEYPAIR (upgrade authority)",
  DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo: "DEVNET_PROGRAM_KEYPAIR (program id)",
  CvW3jokvNh48yGaff2rNHM4ijur3hGgRCP55UQqqCBJA: "fixtures/keys/verifier.json (public demo key)",
};
if (Object.prototype.hasOwnProperty.call(forbidden, pubkey)) {
  console.error(`Refusing to publish ${forbidden[pubkey]}. Generate a new demo funder key.`);
  process.exit(1);
}
console.log(`Funder public key (send devnet SOL here): ${pubkey}`);
