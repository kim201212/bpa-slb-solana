// Drives the production preview (vite preview) through the met-then-miss demo.
// Requires a local validator on :8899 and `vite preview` on :4173.
// Uses the system Chrome so the built bundle, not the dev server, sends the transactions.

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
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ED25519_PROGRAM = "Ed25519SigVerify111111111111111111111111111";

function launchChrome() {
  fs.rmSync("/tmp/chrome-preview-demo", { recursive: true, force: true });
  return spawn(
    "google-chrome",
    [
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`,
      "--window-size=1280,1000",
      "--window-position=0,0",
      "--user-data-dir=/tmp/chrome-preview-demo",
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
      const button = [...document.querySelectorAll("button")].find((node) => node.textContent.trim() === ${JSON.stringify(label)});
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

function commitmentOf(relativeFile) {
  const canonical = fs.readFileSync(path.join(repoRoot, relativeFile), "utf8").trim();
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

async function lastSignature(send) {
  const signature = await evaluate(
    send,
    `(() => {
      const line = [...document.querySelectorAll("p")].find((node) => node.textContent.startsWith("Last signature"));
      const code = line?.querySelector("code");
      return code ? code.textContent.trim() : "";
    })()`,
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
  if (messageSize !== 97 || data.length < messageOffset + messageSize) {
    throw new Error(`ed25519 message is ${messageSize} bytes, expected 97`);
  }
  const signed = data.subarray(messageOffset, messageOffset + messageSize);
  if (signed.subarray(0, 8).toString("ascii") !== "SLBKPI_1") {
    throw new Error("signed message is not the SLBKPI_1 layout");
  }
  return signed;
}

async function assertSignedCommitment(send, period, fixture) {
  const signature = await lastSignature(send);
  const tx = await fetchTransaction(signature);
  const message = signedMessage(tx);
  const gotPeriod = Number(message.readBigUInt64LE(48));
  const got = message.subarray(65, 97);
  const expected = commitmentOf(fixture);
  if (gotPeriod !== period || !got.equals(expected)) {
    throw new Error(
      `signed period ${gotPeriod} commitment ${got.toString("hex")} does not match ${fixture} period ${period} ${expected.toString("hex")}`,
    );
  }
  console.log(`signed message period ${period} matches ${fixture}`);
}

async function shot(send, name) {
  fs.mkdirSync(shotsDir, { recursive: true });
  const image = await send("Page.captureScreenshot", { format: "png" });
  const file = `${shotsDir}/${name}.png`;
  fs.writeFileSync(file, Buffer.from(image.data, "base64"));
  console.log(`screenshot ${file}`);
}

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
  await waitFor(send, "start button", `Boolean([...document.querySelectorAll("button")].find((node) => node.textContent.trim() === "Start local demo"))`, 20_000);

  await clickButton(send, "Start local demo");
  await waitFor(
    send,
    "demo bond",
    `document.body.textContent.includes("balance 1000") && document.body.textContent.includes("thawed") && document.body.textContent.includes("balance 0") && document.body.textContent.includes("frozen") && document.body.textContent.includes("Bond.current_rate_bps 500 · mint current_rate 500")`,
    60_000,
  );
  console.log("start: rate 500, allowlisted 1000 thawed, second wallet frozen at 0");

  await clickButton(send, "Submit met");
  await waitFor(
    send,
    "on-time met report",
    `(() => {
      const heading = [...document.querySelectorAll("h2")].find((node) => node.textContent === "On-time report");
      const next = heading?.nextElementSibling;
      return Boolean(next && next.textContent.includes("3.114%") && !next.textContent.includes("rating"));
    })()`,
    30_000,
  );
  console.log("submit met: on-time 3.114%");
  await assertSignedCommitment(send, 0, "fixtures/auditor/matching.json");
  await clickButton(send, "Check commitment");
  await waitFor(
    send,
    "auditor match",
    `document.querySelector("p.match")?.textContent.trim() === "match"`,
    10_000,
  );
  console.log("auditor: matching fixture matches the on-time commitment");
  await clickButton(send, "Tampered fixture");
  await clickButton(send, "Check commitment");
  const mismatchStarted = Date.now();
  let mismatchText = "";
  while (Date.now() - mismatchStarted < 10_000) {
    mismatchText = await bodyText(send);
    const mismatch = await evaluate(
      send,
      `document.querySelector("p.mismatch")?.textContent.trim() === "mismatch"`,
    );
    if (mismatch && mismatchText.includes("b2d6f4a1fab0de09524d53ce3a60d4907e3e74d06eb4eb004abe01585a7863e9")) {
      break;
    }
    await delay(200);
  }
  if (!mismatchText.includes("b2d6f4a1fab0de09524d53ce3a60d4907e3e74d06eb4eb004abe01585a7863e9")) {
    throw new Error(`auditor mismatch did not show the tampered hash\n${mismatchText}`);
  }
  console.log("auditor: tampered fixture mismatches");
  await clickButton(send, "Matching fixture");
  await clickButton(send, "Check commitment");
  await waitFor(
    send,
    "auditor match restored",
    `document.querySelector("p.match")?.textContent.trim() === "match"`,
    10_000,
  );
  await shot(send, "submit_met");

  await waitFor(
    send,
    "crank after met",
    `(() => {
      const button = [...document.querySelectorAll("button")].find((node) => node.textContent.trim() === "Crank");
      return Boolean(button && !button.disabled);
    })()`,
    75_000,
  );
  await clickButton(send, "Crank");
  await waitFor(
    send,
    "met crank at 500",
    `(() => {
      const text = document.body.innerText;
      return text.includes("0 · Met") && text.includes("Bond.current_rate_bps 500 · mint current_rate 500") && !text.includes("stepped_up");
    })()`,
    30_000,
  );
  console.log("met crank: both rates stay 500");
  await shot(send, "met_crank_500");

  await clickButton(send, "Open next period");
  await waitFor(send, "period 1", `document.body.innerText.includes("1 · Open")`, 30_000);
  console.log("opened period 1");

  await clickButton(send, "Submit miss");
  await waitFor(
    send,
    "on-time miss report",
    `(() => {
      const heading = [...document.querySelectorAll("h2")].find((node) => node.textContent === "On-time report");
      const next = heading?.nextElementSibling;
      return Boolean(next && next.textContent.includes("6.228%") && !next.textContent.includes("rating"));
    })()`,
    30_000,
  );
  console.log("submit miss: on-time 6.228%");
  await assertSignedCommitment(send, 1, "fixtures/bunkering/share-miss-period-1.json");

  await waitFor(
    send,
    "crank after miss",
    `(() => {
      const button = [...document.querySelectorAll("button")].find((node) => node.textContent.trim() === "Crank");
      return Boolean(button && !button.disabled);
    })()`,
    75_000,
  );
  await clickButton(send, "Crank");
  await waitFor(
    send,
    "miss crank at 525",
    `(() => {
      const text = document.body.textContent;
      return text.includes("1 · MissedAboveTarget") && text.includes("Bond.current_rate_bps 525 · mint current_rate 525") && text.includes("stepped_up") && text.includes("balance 1000") && text.includes("thawed") && text.includes("balance 0") && text.includes("frozen");
    })()`,
    30_000,
  );
  console.log("miss crank: both rates 525, allowlisted 1000 thawed, second wallet frozen at 0");
  await shot(send, "miss_crank_525");
  ws.close();
} finally {
  chrome.kill();
}
