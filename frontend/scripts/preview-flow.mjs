// Drives the production preview (vite preview) through the 20-quarter demo, one step panel at a time:
// issue, quarters 1 to 11 in one click, the missed KPI report of quarter 12, the hash check and the
// auditor's on-chain verdict, the crank that steps the coupon from quarter 13, quarters 12 to 20 in one
// click, and the principal at maturity. The bond has an audit policy, so the crank is refused until the
// verdict is on chain.
// After a click the page stays on that step; the "다음: …" button in the step heading leads to the next
// one. The first coupon run is the exception: it ends on the report step, with the 20-second window open.
// Requires a fresh local validator on :8899 and `vite preview` on :4173.
// Uses the system Chrome so the built bundle, not the dev server, sends the transactions.
// CHROME_BIN names the browser binary (default google-chrome). PREVIEW_HEADLESS=1 runs it headless.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const previewUrl = process.env.PREVIEW_URL ?? "http://127.0.0.1:4173";
const rpcUrl = process.env.PREVIEW_RPC ?? "http://127.0.0.1:8899";
const debugPort = 9222;
const shotsDir = process.env.PREVIEW_SHOTS ?? "/tmp/preview-shots";
const profileDir = process.env.PREVIEW_PROFILE ?? "/tmp/chrome-preview-demo";
const chromeBin = process.env.CHROME_BIN ?? "google-chrome";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ED25519_PROGRAM = "Ed25519SigVerify111111111111111111111111111";

function launchChrome() {
  fs.rmSync(profileDir, { recursive: true, force: true });
  return spawn(
    chromeBin,
    [
      ...(process.env.PREVIEW_HEADLESS === "1" ? ["--headless=new"] : []),
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`,
      "--window-size=1280,1000",
      "--window-position=0,0",
      `--user-data-dir=${profileDir}`,
      previewUrl,
    ],
    {
      env: { ...process.env, DISPLAY: process.env.DISPLAY || ":1" },
      stdio: "ignore",
    },
  );
}

async function pageTarget() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const list = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((res) => res.json());
      const page = list.find((item) => item.type === "page" && item.webSocketDebuggerUrl);
      if (page) {
        return page;
      }
    } catch {
      // Chrome is still starting.
    }
    await delay(200);
  }
  throw new Error("Chrome did not open a page");
}

function cdp(ws) {
  let next = 0;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id === undefined || !pending.has(message.id)) {
      return;
    }
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) {
      reject(new Error(JSON.stringify(message.error)));
      return;
    }
    resolve(message.result);
  });
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
}

async function evaluate(send, expression) {
  const result = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || "page evaluation failed");
  }
  return result.result.value;
}

async function bodyText(send) {
  return evaluate(send, "document.body.innerText");
}

async function alerts(send) {
  return evaluate(
    send,
    `[...document.querySelectorAll('[role=alert]')].map((node) => node.textContent.trim()).join("\\n")`,
  );
}

async function clickButton(send, label) {
  const status = await evaluate(
    send,
    `(() => {
      const button = [...document.querySelectorAll("button")].find((node) => node.offsetParent !== null && node.textContent.trim() === ${JSON.stringify(label)});
      if (!button) return "missing";
      if (button.disabled) return "disabled";
      button.click();
      return "clicked";
    })()`,
  );
  if (status !== "clicked") {
    throw new Error(`${label}: ${status}\n${await bodyText(send)}`);
  }
}

/** The step panel on screen. The auditor panel stays mounted and hidden on the other steps. */
const VISIBLE_STEP = `[...document.querySelectorAll(".step")].find((node) => node.offsetParent !== null)`;

/** Presses the "다음: <title>" button in the step heading and waits for that step's panel. */
async function forward(send, title, heading = title) {
  await waitFor(
    send,
    `the way forward to ${title}`,
    `(() => {
      const nav = [...document.querySelectorAll(".step-nav")].find((node) => node.offsetParent !== null);
      if (!nav || !nav.textContent.includes(${JSON.stringify(`다음: ${title}`)})) return false;
      nav.click();
      return true;
    })()`,
    15_000,
  );
  await waitFor(
    send,
    `${heading} step`,
    `Boolean(${VISIBLE_STEP}?.querySelector("h2")?.textContent.includes(${JSON.stringify(heading)}))`,
    10_000,
  );
}

/** Opens a step from the rail, by its title there. */
async function railStep(send, title) {
  const clicked = await evaluate(
    send,
    `(() => {
      const button = [...document.querySelectorAll(".rail-button")].find((node) => node.querySelector(".rail-title").textContent.trim() === ${JSON.stringify(title)});
      if (!button) return false;
      button.click();
      return button.getAttribute("aria-current") === "step" || true;
    })()`,
  );
  if (!clicked) {
    throw new Error(`rail step ${title} is missing\n${await bodyText(send)}`);
  }
  await waitFor(
    send,
    `rail step ${title}`,
    `document.querySelector('.rail-button[aria-current="step"] .rail-title')?.textContent.trim() === ${JSON.stringify(title)}`,
    5_000,
  );
}

/** State word in the heading of the step on screen. */
function stepStatusIs(text) {
  return `${VISIBLE_STEP}?.querySelector(".step-status")?.textContent.trim() === ${JSON.stringify(text)}`;
}

async function waitFor(send, label, expression, timeoutMs) {
  const started = Date.now();
  let last = "";
  while (Date.now() - started < timeoutMs) {
    const problem = await alerts(send);
    if (problem !== "") {
      throw new Error(`${label} raised: ${problem}`);
    }
    if (await evaluate(send, expression)) {
      return bodyText(send);
    }
    last = await bodyText(send);
    await delay(1000);
  }
  throw new Error(`timed out waiting for ${label}\n${last}`);
}

/**
 * Commitment of a canonical fixture with the demo salt, as the page hashes it for `period`:
 * the same bytes with `period_index` set to that period.
 */
function commitmentOf(relativeFile, period) {
  const file = fs.readFileSync(path.join(repoRoot, relativeFile), "utf8").trim();
  const canonical = file.replace(/"period_index":\d+/, `"period_index":${period}`);
  if (!canonical.includes(`"period_index":${period},`)) {
    throw new Error(`${relativeFile} has no period_index to set`);
  }
  const salt = Buffer.alloc(32, 0xa5);
  return createHash("sha256")
    .update(Buffer.concat([Buffer.from(canonical, "utf8"), salt]))
    .digest();
}

function decodeBase58(text) {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const bytes = [0];
  for (const char of text) {
    const value = alphabet.indexOf(char);
    if (value < 0) {
      throw new Error(`invalid base58 character ${char}`);
    }
    let carry = value;
    for (let i = 0; i < bytes.length; i += 1) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (let i = 0; text[i] === "1" && i < text.length - 1; i += 1) {
    bytes.push(0);
  }
  return Buffer.from(bytes.reverse());
}

/** The newest entry on the TX log bar. The full signature is the tooltip of the shortened one. */
async function lastSignature(send) {
  const signature = await evaluate(
    send,
    `document.querySelector(".txlog-latest code")?.getAttribute("title") ?? ""`,
  );
  if (typeof signature !== "string" || signature === "") {
    throw new Error(`missing last signature\n${await bodyText(send)}`);
  }
  return signature;
}

async function fetchTransaction(signature) {
  let last = "";
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTransaction",
        params: [signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }],
      }),
    });
    const body = await response.json();
    if (body.result) {
      return body.result;
    }
    last = JSON.stringify(body.error ?? body);
    await delay(500);
  }
  throw new Error(`transaction ${signature} was not confirmed: ${last}`);
}

function signedMessage(tx) {
  const message = tx.transaction.message;
  const keys = message.accountKeys.map((key) => (typeof key === "string" ? key : key.pubkey));
  const ix = message.instructions.find((item) => keys[item.programIdIndex] === ED25519_PROGRAM);
  if (!ix) {
    throw new Error("transaction has no ed25519 instruction");
  }
  const data = decodeBase58(ix.data);
  if (data.length < 16 || data[0] !== 1) {
    throw new Error("ed25519 instruction is not a single signature");
  }
  const messageOffset = data.readUInt16LE(10);
  const messageSize = data.readUInt16LE(12);
  if (messageSize !== 161 || data.length < messageOffset + messageSize) {
    throw new Error(`ed25519 message is ${messageSize} bytes, expected 161`);
  }
  const signed = data.subarray(messageOffset, messageOffset + messageSize);
  if (signed.subarray(0, 8).toString("ascii") !== "SLBKPI_2") {
    throw new Error("signed message is not the SLBKPI_2 layout");
  }
  return signed;
}

async function assertSignedCommitment(send, period, fixture) {
  const signature = await lastSignature(send);
  const tx = await fetchTransaction(signature);
  const message = signedMessage(tx);
  const gotPeriod = Number(message.readBigUInt64LE(48));
  const got = message.subarray(65, 97);
  const expected = commitmentOf(fixture, period);
  if (gotPeriod !== period || !got.equals(expected)) {
    throw new Error(
      `signed period ${gotPeriod} commitment ${got.toString("hex")} does not match ${fixture} period ${period} ${expected.toString("hex")}`,
    );
  }
  console.log(`signed message period ${period} matches ${fixture} with period_index ${period}`);
}

/** The investor's received cash on the stage. */
function receivedIs(amount) {
  return `document.querySelector(".cash-received b")?.textContent.trim() === ${JSON.stringify(amount)}`;
}

/** Waits until the button with this label on the step on screen can be pressed. */
async function waitEnabled(send, label, timeoutMs) {
  await waitFor(
    send,
    `${label} enabled`,
    `(() => {
      const button = [...document.querySelectorAll("button")].find((node) => node.offsetParent !== null && node.textContent.trim() === ${JSON.stringify(label)});
      return Boolean(button && !button.disabled);
    })()`,
    timeoutMs,
  );
}

async function shot(send, name) {
  fs.mkdirSync(shotsDir, { recursive: true });
  const image = await send("Page.captureScreenshot", { format: "png" });
  const file = `${shotsDir}/${name}.png`;
  fs.writeFileSync(file, Buffer.from(image.data, "base64"));
  console.log(`screenshot ${file}`);
}

/** Zero-based index of the quarter that tests the KPI: quarter 12. */
const OBSERVATION_PERIOD = 11;

const chrome = launchChrome();
try {
  const page = await pageTarget();
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  const send = cdp(ws);
  await send("Runtime.enable");
  await send("Page.enable");
  await waitFor(send, "start button", `Boolean([...document.querySelectorAll("button")].find((node) => node.textContent.trim() === "로컬 데모 시작"))`, 20_000);

  // 1. 발행. The page stays on the step: the wallets, the audit policy and its transactions are on it.
  await clickButton(send, "로컬 데모 시작");
  await waitFor(
    send,
    "demo bond",
    `(() => {
      const text = document.body.textContent;
      return text.includes("잔액 1000") && text.includes("해제") && text.includes("잔액 0") && text.includes("동결") && text.includes("set_schedule") && text.includes("init_settlement") && text.includes("set_audit_policy") && text.includes("회계법인·채권평가사 역할 · 데모 키") && text.includes("사채관리회사 역할 · 데모 키") && text.includes("분기 1.25% · 500 bp") && text.includes("0/20회");
    })()`,
    60_000,
  );
  console.log("start: 연 5.00% (500 bp), 20 quarters, allowlisted 1000 thawed, second wallet frozen at 0");

  // 2. 1~11분기 이자. One click, eleven transactions. The page then moves to the report step by itself.
  await forward(send, "1~11분기 이자");
  await clickButton(send, "1~11분기 이자 지급");
  await waitFor(
    send,
    "eleven coupons and the report step",
    `${receivedIs("137,500,000원")} && Boolean(${VISIBLE_STEP}?.querySelector("h2")?.textContent.includes("KPI 보고")) && document.body.textContent.includes("11/20회")`,
    60_000,
  );
  console.log("quarters 1 to 11: investor has received 137,500,000원; the page is on KPI 보고");

  // 3. KPI 보고, inside the 20-second window of quarter 12.
  await clickButton(send, "미달 제출");
  await waitFor(
    send,
    "on-time miss report",
    `(() => {
      const row = document.querySelector("[data-report='on-chain']");
      return Boolean(row && row.textContent.includes("6.228%") && row.textContent.includes("기한 내") && !row.textContent.includes("rating")) && ${stepStatusIs("기한 내 제출")} && document.body.textContent.includes("미달 · 다음 분기부터 연 5.25%");
    })()`,
    30_000,
  );
  console.log("submit miss: on-time 6.228% on quarter 12");
  await assertSignedCommitment(send, OBSERVATION_PERIOD, "fixtures/bunkering/share-miss.json");

  // 4. 감사. The boxes start empty. The document and the salt come from the channel transaction.
  await forward(send, "감사", "해시 대조");
  await clickButton(send, "채널에서 불러오기");
  await waitFor(
    send,
    "disclosure from the channel",
    `document.querySelector(".channel-note")?.textContent.includes("채널에서 불러옴") && document.querySelector("#auditor-kpi").value.includes("busan-port-bunkering-supply/v1")`,
    20_000,
  );
  await clickButton(send, "해시 확인");
  await waitFor(
    send,
    "auditor match",
    `document.querySelector("p.match")?.textContent.trim() === "일치"`,
    10_000,
  );
  console.log("auditor: the channel document matches the on-time commitment");
  await clickButton(send, "변조 문서");
  await clickButton(send, "해시 확인");
  const mismatchStarted = Date.now();
  let mismatchText = "";
  while (Date.now() - mismatchStarted < 10_000) {
    mismatchText = await bodyText(send);
    const mismatch = await evaluate(
      send,
      `document.querySelector("p.mismatch")?.textContent.trim() === "불일치"`,
    );
    if (mismatch && mismatchText.includes("678e261add75b9a1ef612035ff7507f6acd8064bb935210874a99463b62d5fec")) {
      break;
    }
    await delay(200);
  }
  if (!mismatchText.includes("678e261add75b9a1ef612035ff7507f6acd8064bb935210874a99463b62d5fec")) {
    throw new Error(`auditor mismatch did not show the tampered hash\n${mismatchText}`);
  }
  console.log("auditor: tampered fixture mismatches");
  await clickButton(send, "일치 문서");
  await clickButton(send, "해시 확인");
  await waitFor(
    send,
    "auditor match restored",
    `document.querySelector("p.match")?.textContent.trim() === "일치"`,
    10_000,
  );
  // The verdict goes on chain. Until it does, the flow stays on this step and the crank is refused.
  await clickButton(send, "감사 결과 제출 · 일치");
  await waitFor(
    send,
    "audit verdict on chain",
    `document.querySelector("[data-audit='on-chain']")?.textContent.includes("일치 · 보고 6.228% = 감사 재계산 6.228%") && ${stepStatusIs("감사 일치")} && ${VISIBLE_STEP}?.textContent.includes("submit_audit")`,
    30_000,
  );
  console.log("auditor: match verdict on chain, 6.228% = 6.228%");
  await shot(send, "submit_miss_audited");

  // 5. KPI 확정, after the deadline. The coupon steps once; quarter 12 itself still pays the base rate.
  await forward(send, "KPI 확정");
  await waitEnabled(send, "KPI 확정", 75_000);
  await clickButton(send, "KPI 확정");
  await waitFor(
    send,
    "miss crank at 5.25%",
    `(() => {
      const text = document.body.textContent;
      return ${stepStatusIs("미달")} && text.includes("crank_period") && text.includes("연 5.00% → 연 5.25%") && text.includes("13분기부터") && text.includes("연 5.25% (분기 1.3125%) · 13,125,000원") && text.includes("연 5.00% (분기 1.25%) · 12,500,000원") && text.includes("분기 1.3125% · 525 bp") && text.includes("12분기 KPI 미달") && text.includes("감사 일치");
    })()`,
    30_000,
  );
  // The wallets are on the first step. The step-up leaves them as they were.
  await railStep(send, "발행");
  await waitFor(
    send,
    "wallets after the step-up",
    `(() => {
      const text = ${VISIBLE_STEP}?.textContent ?? "";
      return text.includes("잔액 1000") && text.includes("해제") && text.includes("잔액 0") && text.includes("동결");
    })()`,
    10_000,
  );
  console.log("miss crank: 연 5.25% (525 bp) from quarter 13, allowlisted 1000 thawed, second wallet frozen at 0");
  await shot(send, "miss_crank_525");

  // 6. 12~20분기 이자. Quarter 12 at the base rate, quarters 13 to 20 at the stepped rate.
  await forward(send, "12~20분기 이자");
  await clickButton(send, "12~20분기 이자 지급");
  await waitFor(
    send,
    "nine more coupons",
    `(() => {
      const rows = [...document.querySelectorAll(".cash-table tbody tr")].map((row) => row.textContent);
      const own = rows.find((text) => text.startsWith("12분기"));
      const stepped = rows.find((text) => text.startsWith("13~20분기"));
      return ${receivedIs("255,000,000원")} && ${stepStatusIs("지급 완료")} && Boolean(own && own.includes("12,500,000원") && own.includes("지급 완료")) && Boolean(stepped && stepped.includes("13,125,000원 × 8") && stepped.includes("105,000,000원") && stepped.includes("지급 완료")) && document.body.textContent.includes("20/20회");
    })()`,
    60_000,
  );
  console.log("quarters 12 to 20: 12,500,000원 once and 13,125,000원 eight times; investor has received 255,000,000원");
  await shot(send, "coupons_paid");

  // 7. 만기 상환.
  await forward(send, "만기 상환");
  await waitEnabled(send, "만기 상환", 120_000);
  await clickButton(send, "만기 상환");
  await waitFor(
    send,
    "principal redeemed",
    `(() => {
      const text = document.body.textContent;
      return ${receivedIs("1,255,000,000원")} && ${stepStatusIs("상환 완료 · 채권 소각")} && text.includes("원금 1,000,000,000원 + 이자 255,000,000원") && text.includes("이자 합계 (20회)") && text.includes("0 · 소각") && text.includes("redeem_principal");
    })()`,
    30_000,
  );
  console.log("redeemed: investor has received 1,255,000,000원 and holds no units");
  await shot(send, "principal_redeemed");
  ws.close();
} finally {
  chrome.kill();
}
