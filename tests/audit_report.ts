import { assert } from "chai";
import * as fs from "fs";
import * as path from "path";
import { auditReport } from "../frontend/src/auditReport";
import { demoDocument, demoReportParts } from "../frontend/src/periodCommitment";
import { commitDocument, parseSalt } from "../services/verifier/src/commitment";
import { MET_ATTAINED_SCALED, MISS_ATTAINED_SCALED } from "../services/verifier/src/message";

const ROOT = path.join(__dirname, "..");
const SALT = parseSalt("a5".repeat(32));

function commitmentOf(document: unknown): Buffer {
  return commitDocument(document, SALT).commitment;
}

describe("auditor: hash and number", () => {
  it("matches when the document is the committed one and its share is the signed number", () => {
    const met = demoDocument("met", 0);
    const audit = auditReport(met, SALT, commitmentOf(met), MET_ATTAINED_SCALED);
    assert.equal(audit.kind, "match");
    assert.equal(audit.numberChecked, true);
    assert.equal(audit.computedScaled, MET_ATTAINED_SCALED);
    assert.equal(audit.attainedScaled, MET_ATTAINED_SCALED);
    assert.equal(audit.recomputed, audit.onChain);

    const miss = demoDocument("miss", 1);
    assert.equal(auditReport(miss, SALT, commitmentOf(miss), MISS_ATTAINED_SCALED).kind, "match");
  });

  it("does not call it a match when the committed document gives another number", () => {
    // The verifier committed the 6.228% document and signed 3.114%.
    const miss = demoDocument("miss", 0);
    const audit = auditReport(miss, SALT, commitmentOf(miss), MET_ATTAINED_SCALED);
    assert.equal(audit.kind, "number-mismatch");
    assert.equal(audit.numberChecked, true);
    assert.equal(audit.recomputed, audit.onChain);
    assert.equal(audit.computedScaled, MISS_ATTAINED_SCALED);
    assert.equal(audit.attainedScaled, MET_ATTAINED_SCALED);

    // One scaled unit off is still not a match.
    const met = demoDocument("met", 0);
    assert.equal(auditReport(met, SALT, commitmentOf(met), MET_ATTAINED_SCALED + 1).kind, "number-mismatch");
  });

  it("reports a hash mismatch for another document or another salt, and does not judge its number", () => {
    const met = demoDocument("met", 0);
    const tampered = JSON.parse(
      fs.readFileSync(path.join(ROOT, "fixtures/auditor/tampered.json"), "utf8"),
    ) as unknown;
    const audit = auditReport(tampered, SALT, commitmentOf(met), MET_ATTAINED_SCALED);
    assert.equal(audit.kind, "mismatch");
    assert.equal(audit.numberChecked, false);
    assert.notEqual(audit.recomputed, audit.onChain);

    const otherSalt = parseSalt("5a".repeat(32));
    assert.equal(auditReport(met, otherSalt, commitmentOf(met), MET_ATTAINED_SCALED).kind, "mismatch");
  });

  it("keeps the hash result and says the number was not checked for a document it cannot score", () => {
    // A voyage file has no supply rows. The page cannot recompute its figure.
    const voyage = JSON.parse(
      fs.readFileSync(path.join(ROOT, "fixtures/dcs/container-met.json"), "utf8"),
    ) as unknown;
    const audit = auditReport(voyage, SALT, commitmentOf(voyage), MET_ATTAINED_SCALED);
    assert.equal(audit.kind, "match");
    assert.equal(audit.numberChecked, false);
    assert.isNull(audit.computedScaled);

    // Valid JSON that is not an object is hashed like any value and scores nothing.
    const list = auditReport([1, 2], SALT, commitmentOf([1, 2]), 0);
    assert.equal(list.kind, "match");
    assert.equal(list.numberChecked, false);
  });

  it("sends each button's own document and number, and the misreport is the one the audit catches", () => {
    assert.deepEqual(demoReportParts("met"), { document: "met", number: "met" });
    assert.deepEqual(demoReportParts("miss"), { document: "miss", number: "miss" });
    assert.deepEqual(demoReportParts("misreport"), { document: "miss", number: "met" });

    const numbers = { met: MET_ATTAINED_SCALED, miss: MISS_ATTAINED_SCALED };
    for (const period of [0, 1, 3]) {
      for (const kind of ["met", "miss", "misreport"] as const) {
        const parts = demoReportParts(kind);
        const document = demoDocument(parts.document, period);
        const audit = auditReport(document, SALT, commitmentOf(document), numbers[parts.number]);
        assert.equal(audit.kind, kind === "misreport" ? "number-mismatch" : "match", `${kind} on period ${period}`);
      }
    }

    // The page sends the misreport through the same path as the other two.
    const chain = fs.readFileSync(path.join(ROOT, "frontend/src/chain.ts"), "utf8");
    assert.include(chain, "demoReportParts(kind)");
    const app = fs.readFileSync(path.join(ROOT, "frontend/src/App.tsx"), "utf8");
    assert.include(app, "submitReport(await openDemoConnection(), kind, report)");
    // The buttons live on the step panels.
    const steps = fs.readFileSync(path.join(ROOT, "frontend/src/Steps.tsx"), "utf8");
    assert.include(steps, 'onSubmit("misreport")');
    for (const label of [
      "달성 제출",
      "미달 제출",
      "잘못된 보고 제출",
      "감사 인정 · 미달 확정",
      "감사 기각 · 보고 수치로 판정",
      "KPI 확정",
      "이자 지급",
      "만기 상환",
    ]) {
      assert.include(steps, label);
    }
    // The audit verdict is sent from the panel that made the comparison.
    const panel = fs.readFileSync(path.join(ROOT, "frontend/src/AuditorPanel.tsx"), "utf8");
    assert.include(panel, '감사 결과 제출 · {sendVerdict === "match" ? "일치" : "불일치"}');
    assert.include(app, "submitAudit(await openDemoConnection(), verdict, recomputedScaled)");
    assert.include(app, "resolveAudit(await openDemoConnection(), uphold)");
  });

  it("wires both comparisons into the panel", () => {
    const panel = fs.readFileSync(path.join(ROOT, "frontend/src/AuditorPanel.tsx"), "utf8");
    assert.include(panel, "auditReport(document, salt");
    assert.notInclude(panel, "auditCommitment(");
    assert.include(panel, "수치 불일치");
    // The gateway token is typed into a password box and is never rendered.
    assert.match(panel, /id="auditor-channel-token"\s+type="password"/);
    assert.notMatch(panel, /(?<!value=)\{channelToken\}/);
    assert.notMatch(panel, /console\.\w+\(/);
  });
});
