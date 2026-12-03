import * as fs from "fs";
import * as path from "path";
import { assert } from "chai";
import { createHash as browserSha256 } from "../frontend/src/commitment-crypto";
import { auditCommitment, commitDocument, parseSalt } from "../services/verifier/src/commitment";
import { MET_COMMITMENT, MET_COMMITMENT_HEX } from "../services/verifier/src/message";

const ROOT = path.join(__dirname, "..");
const DEMO_SALT = "a5".repeat(32);

function readJson(relative: string): { text: string; value: unknown } {
  const text = fs.readFileSync(path.join(ROOT, relative), "utf8").trim();
  return { text, value: JSON.parse(text) as unknown };
}

describe("auditor hash verify", () => {
  const salt = parseSalt(DEMO_SALT);
  const matching = readJson("fixtures/auditor/matching.json");
  const tampered = readJson("fixtures/auditor/tampered.json");

  it("matches the on-chain commitment for the disclosed met document", () => {
    const { commitment } = commitDocument(matching.value, salt);
    const audit = auditCommitment(matching.value, salt, MET_COMMITMENT);
    assert.equal(audit.match, true);
    assert.equal(audit.recomputed, commitment.toString("hex"));
    assert.equal(audit.recomputed, MET_COMMITMENT_HEX);
    assert.equal(audit.onChain, MET_COMMITMENT_HEX);
    assert.equal(audit.canonical, matching.text);
  });

  it("mismatches when the disclosed document is tampered", () => {
    const { commitment } = commitDocument(tampered.value, salt);
    const audit = auditCommitment(tampered.value, salt, MET_COMMITMENT);
    assert.equal(audit.match, false);
    assert.equal(audit.recomputed, commitment.toString("hex"));
    assert.notEqual(audit.recomputed, MET_COMMITMENT_HEX);
    assert.equal(audit.onChain, MET_COMMITMENT_HEX);
    assert.notEqual(tampered.text, matching.text);
  });

  it("uses the same SHA-256 in the browser bundle as the verifier CLI", () => {
    assert.equal(
      browserSha256("sha256").update(Buffer.from("abc")).digest().toString("hex"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    for (const doc of [matching, tampered]) {
      const payload = Buffer.concat([Buffer.from(doc.text, "utf8"), salt]);
      const viaShim = browserSha256("sha256").update(payload).digest().toString("hex");
      const viaCli = commitDocument(doc.value, salt).commitment.toString("hex");
      assert.equal(viaShim, viaCli);
    }
  });
});
