// Drives the production preview (vite preview) through the met-then-miss demo.
// Requires a local validator on :8899 and `vite preview` on :4173.
// Uses the system Chrome so the built bundle, not the dev server, sends the transactions.

import { spawn } from "node:child_process";
import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const previewUrl = process.env.PREVIEW_URL ?? "http://127.0.0.1:4173";
const debugPort = 9222;
const shotsDir = process.env.PREVIEW_SHOTS ?? "/tmp/preview-shots";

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
    `document.body.innerText.includes("balance 1000") && document.body.innerText.includes("thawed") && document.body.innerText.includes("balance 0") && document.body.innerText.includes("frozen") && document.body.innerText.includes("Bond.current_rate_bps 500 · mint current_rate 500")`,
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
      return Boolean(next && next.textContent.includes("rating A"));
    })()`,
    30_000,
  );
  console.log("submit met: on-time rating A");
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
      return Boolean(next && next.textContent.includes("rating E"));
    })()`,
    30_000,
  );
  console.log("submit miss: on-time rating E");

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
      const text = document.body.innerText;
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
