import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";
import {
  demoDataCommitment,
  disclosedDocumentFor,
  metVoyage,
  missCommitmentForPeriod,
  missVoyage,
} from "../frontend/src/periodCommitment";
import { commitDocument, parseSalt } from "../services/verifier/src/commitment";
import { MISS_COMMITMENT_HEX } from "../services/verifier/src/message";
import { canonicalJson } from "../services/verifier/src/canonical";

const ROOT = path.join(__dirname, "..");
const DEMO_SALT = "a5".repeat(32);

describe("demo miss commitment", () => {
  it("hashes the bunkering share-miss document for the requested period", async () => {
    const missFile = fs
      .readFileSync(path.join(ROOT, "fixtures/bunkering/share-miss.json"), "utf8")
      .trim();
    const period1File = fs
      .readFileSync(path.join(ROOT, "fixtures/bunkering/share-miss-period-1.json"), "utf8")
      .trim();
    assert.equal(canonicalJson(missVoyage(0)), missFile);
    assert.equal(canonicalJson(missVoyage(1)), period1File);

    const period0Expected = commitDocument(JSON.parse(missFile) as unknown, parseSalt(DEMO_SALT));
    const period0 = Buffer.from(await missCommitmentForPeriod(0)).toString("hex");
    assert.equal(period0, period0Expected.commitment.toString("hex"));
    assert.notEqual(period0, MISS_COMMITMENT_HEX);

    const expected = commitDocument(JSON.parse(period1File) as unknown, parseSalt(DEMO_SALT));
    const period1 = Buffer.from(await missCommitmentForPeriod(1)).toString("hex");
    assert.equal(period1, "db9bc9776de191b6789c0916cacb74c7ba250a6598867be9c18f71b7b69daa3d");
    assert.equal(period1, expected.commitment.toString("hex"));
    assert.notEqual(period1, MISS_COMMITMENT_HEX);

    assert.equal(Buffer.from(await demoDataCommitment("miss", 1)).toString("hex"), period1);

    // The observation quarter, period 11: the file `npm run demo` submits and the page's miss document.
    const period11File = fs
      .readFileSync(path.join(ROOT, "fixtures/bunkering/share-miss-period-11.json"), "utf8")
      .trim();
    assert.equal(canonicalJson(missVoyage(11)), period11File);
    const period11 = Buffer.from(await missCommitmentForPeriod(11)).toString("hex");
    assert.equal(period11, "a0ed3cc4ba7750216cf2e4e38dd02a124e7243f219e3b2edc3a7bd0149548033");
    assert.equal(period11, commitDocument(JSON.parse(period11File) as unknown, parseSalt(DEMO_SALT)).commitment.toString("hex"));
    const matching = JSON.parse(
      fs.readFileSync(path.join(ROOT, "fixtures/auditor/matching.json"), "utf8"),
    ) as unknown;
    const met = commitDocument(matching, parseSalt(DEMO_SALT));
    assert.equal(Buffer.from(await demoDataCommitment("met", 0)).toString("hex"), met.commitment.toString("hex"));
  });

  it("hashes the met document for the requested period, as the verifier does with --period", async () => {
    const metFile = fs
      .readFileSync(path.join(ROOT, "fixtures/bunkering/share-met.json"), "utf8")
      .trim();
    assert.equal(canonicalJson(metVoyage(0)), metFile);
    const period0 = Buffer.from(await demoDataCommitment("met", 0)).toString("hex");
    assert.equal(period0, commitDocument(JSON.parse(metFile) as unknown, parseSalt(DEMO_SALT)).commitment.toString("hex"));

    // Period 1: the preimage names period 1, so the commitment is not the period-0 one.
    const shifted = { ...(JSON.parse(metFile) as Record<string, unknown>), period_index: 1 };
    const expected = commitDocument(shifted, parseSalt(DEMO_SALT)).commitment.toString("hex");
    const period1 = Buffer.from(await demoDataCommitment("met", 1)).toString("hex");
    assert.equal(period1, expected);
    assert.notEqual(period1, period0);
  });

  it("finds the disclosed document for the commitment a period holds", async () => {
    for (const period of [0, 1, 2]) {
      const metHex = Buffer.from(await demoDataCommitment("met", period)).toString("hex");
      const missHex = Buffer.from(await demoDataCommitment("miss", period)).toString("hex");
      assert.deepEqual(disclosedDocumentFor(period, metHex), metVoyage(period));
      assert.deepEqual(disclosedDocumentFor(period, missHex), missVoyage(period));
    }
    // A period-0 commitment is not a period-1 document, and an unknown hash is nothing.
    const period0Met = Buffer.from(await demoDataCommitment("met", 0)).toString("hex");
    assert.isNull(disclosedDocumentFor(1, period0Met));
    assert.isNull(disclosedDocumentFor(0, "00".repeat(32)));
  });

  it("signs the miss button with the current on-chain period", () => {
    const source = fs.readFileSync(path.join(ROOT, "frontend/src/chain.ts"), "utf8");
    assert.match(source, /demoDataCommitment\(parts\.document, view\.periodIndex\)/);
    assert.notInclude(source, "MISS_COMMITMENT");
  });
});
