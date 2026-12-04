import * as fs from "fs";
import * as path from "path";
import { assert } from "chai";
import { createHash as browserSha256 } from "../frontend/src/commitment-crypto";
import { DEFAULT_CLEAN_FUELS, computeNonCleanShare } from "../services/verifier/src/cii";
import { auditCommitment, commitDocument, parseSalt } from "../services/verifier/src/commitment";
import { BUNKERING_SCHEMA, validateBunkeringSupply } from "../services/verifier/src/voyage";
import { demoDataCommitment } from "../frontend/src/periodCommitment";

const ROOT = path.join(__dirname, "..");
const DEMO_SALT = "a5".repeat(32);

/** SHA-256(canonical matching doc || 32 bytes 0xA5). */
const MATCHING_HEX = "13bf0474c4fa41c70941d82c8d6da14aeba7118b6c8098ddf734df9a68789574";
/** Same document with VLSFO tonnes 2001. */
const TAMPERED_HEX = "678e261add75b9a1ef612035ff7507f6acd8064bb935210874a99463b62d5fec";

function readJson(relative: string): { text: string; value: unknown } {
  const text = fs.readFileSync(path.join(ROOT, relative), "utf8").trim();
  return { text, value: JSON.parse(text) as unknown };
}

describe("auditor hash verify", () => {
  const salt = parseSalt(DEMO_SALT);
  const matching = readJson("fixtures/auditor/matching.json");
  const tampered = readJson("fixtures/auditor/tampered.json");
  const shareMet = readJson("fixtures/bunkering/share-met.json");

  it("discloses the met bunkering example at 3.114% under the default clean set", () => {
    const document = matching.value as {
      example_data?: unknown;
      schema?: unknown;
      clean_fuels?: unknown;
    };
    assert.equal(document.example_data, true);
    assert.equal(document.schema, BUNKERING_SCHEMA);
    // The disclosed document states the clean set, so the hash covers it.
    assert.deepEqual(document.clean_fuels, DEFAULT_CLEAN_FUELS);
    assert.equal(matching.text, shareMet.text);
    assert.deepEqual(DEFAULT_CLEAN_FUELS, ["ammonia", "biofuel", "hydrogen", "methanol"]);
    assert.notInclude(DEFAULT_CLEAN_FUELS, "LNG");
    const parsed = validateBunkeringSupply(matching.value, false);
    assert.deepEqual(parsed.cleanFuels, DEFAULT_CLEAN_FUELS);
    assert.equal(computeNonCleanShare(parsed).attainedScaled, 3_114_000);
    validateBunkeringSupply(tampered.value, false);
    const tamperedDoc = tampered.value as { supplies: { fuel_type: string; tonnes: string }[] };
    assert.equal(tamperedDoc.supplies[0].fuel_type, "VLSFO");
    assert.equal(tamperedDoc.supplies[0].tonnes, "2001");
  });

  it("matches the on-chain commitment for the disclosed met document", async () => {
    const { commitment } = commitDocument(matching.value, salt);
    const onChain = Buffer.from(await demoDataCommitment("met", 0));
    const audit = auditCommitment(matching.value, salt, onChain);
    assert.equal(audit.match, true);
    assert.equal(audit.recomputed, commitment.toString("hex"));
    assert.equal(audit.recomputed, MATCHING_HEX);
    assert.equal(audit.onChain, MATCHING_HEX);
    assert.equal(onChain.toString("hex"), MATCHING_HEX);
    assert.equal(audit.canonical, matching.text);
  });

  it("mismatches when the disclosed document is tampered", async () => {
    const { commitment } = commitDocument(tampered.value, salt);
    const onChain = Buffer.from(await demoDataCommitment("met", 0));
    const audit = auditCommitment(tampered.value, salt, onChain);
    assert.equal(audit.match, false);
    assert.equal(audit.recomputed, commitment.toString("hex"));
    assert.equal(audit.recomputed, TAMPERED_HEX);
    assert.notEqual(audit.recomputed, MATCHING_HEX);
    assert.equal(audit.onChain, MATCHING_HEX);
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

  it("records the auditor hashes in the demo runbook", () => {
    const runbook = fs.readFileSync(path.join(ROOT, "docs/DEMO_RUNBOOK.md"), "utf8");
    assert.include(runbook, MATCHING_HEX);
    assert.include(runbook, TAMPERED_HEX);
    assert.include(runbook, "VLSFO tonnes `2001`");
  });
});
