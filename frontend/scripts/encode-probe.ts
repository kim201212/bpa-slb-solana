import { PublicKey } from "@solana/web3.js";
import {
  encodeKpiMessage,
  KPI_MESSAGE_LEN,
  VECTOR_CHANNEL_SIGNATURE,
} from "../../services/verifier/src/message";

const raw = new Uint8Array(32).fill(9);
const commitment = new Uint8Array(32).fill(4);
const bond = new PublicKey(raw);

function fields(value: PublicKey | Uint8Array) {
  return {
    bond: value,
    vesselImo: 1_234_567,
    periodIndex: 2,
    attainedScaled: 3_114_000,
    rating: 1,
    dataCommitment: commitment,
    channelSignature: VECTOR_CHANNEL_SIGNATURE,
  };
}

// A PublicKey from the other bundled copy is a different class. It still
// carries `_bn`, which is what `new PublicKey(x)` reads.
const foreign = { _bn: (bond as unknown as { _bn: unknown })._bn } as unknown as PublicKey;

const fromKey = encodeKpiMessage(fields(bond));
const fromBytes = encodeKpiMessage(fields(raw));
const fromForeign = encodeKpiMessage(fields(foreign));

function assertBond(label: string, message: Buffer) {
  if (message.length !== KPI_MESSAGE_LEN) {
    throw new Error(`${label} length ${message.length}`);
  }
  if (message.subarray(0, 8).toString("ascii") !== "SLBKPI_2") {
    throw new Error(`${label} domain`);
  }
  const got = Buffer.from(message.subarray(8, 40));
  const expected = Buffer.from(bond.toBytes());
  if (!got.equals(expected)) {
    throw new Error(`${label} bond bytes do not match PublicKey.toBytes()`);
  }
}

assertBond("public key", fromKey);
assertBond("bytes", fromBytes);
assertBond("foreign", fromForeign);
if (!fromKey.equals(fromBytes) || !fromKey.equals(fromForeign)) {
  throw new Error("encodings diverged");
}

console.log("encode-probe ok");
