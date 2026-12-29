// Step 68 failed-load honesty, script first, counts only.
//
// The hunt measured four inside defects before fixing: a cold detail
// load failing with a server error claimed NEED-0001 was not found
// with no retry (5,705 ms, 13 requests); offline said nothing while a
// tapped Follow sat disabled for 3,500 ms, then quietly went out on
// reconnect; a failed background refresh replaced loaded home content
// with an error while its counts stood unlabelled; a bundle that
// failed to load left the shell on Loading at 8,000 ms with no
// recovery line. Home cold network failure already had an honest
// error with a working retry, and retry showed a skeleton.
//
// This script proves, against an isolated in-memory sandbox holding
// one need in the live shape (counts 1, 0, 0, 0, supporter 1,
// timeline 3): a failed detail load says could not be loaded with a
// retry that shows Retrying and recovers, in English and Simplified
// Chinese; a true unknown code still says was not found; loaded home
// content stays under a stale banner with retry after a failed
// refresh; the offline banner names the waiting write and the paused
// follow completes on reconnect in both languages; a failed bundle
// swaps the shell to the bilingual failure line; Documentation Step
// 68 and register 17 items, 9 fixed, 5 NOT VERIFIED, 3 NOT READY in
// both languages; i18n parity; bundle headroom at least 6,000 under
// the 392,537 bound. It never opens the live app.db and seeds no live
// activity. Build first so client/dist and server/dist match source.
// Run: bun scripts/step68-failed-load-check.mjs
// Screenshots: $STEP68_OUT or /tmp/step68-failure
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";
import { loadZh } from "./zh-dict.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const outDir = process.env.STEP68_OUT || "/tmp/step68-failure";
fs.mkdirSync(outDir, { recursive: true });
let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}

// ---- Source truth -------------------------------------------------------------
const app = read("client/src/App.tsx");
const server = read("server/src/actions.ts");
check("detail not-found claim tied to the server answer only",
  server.includes('throw new Error("This need does not exist or was removed by moderation.")')
    && app.includes('detail.error.message === "This need does not exist or was removed by moderation."')
    && app.includes("detail.error && !detail.data"));
check("offline and stale banners present with retry",
  app.includes('data-connection-banner={online ? "stale" : "offline"}')
    && app.includes("You are offline. This is the last loaded copy")
    && app.includes("Part of this page could not refresh"));
const keepData = (app.match(/\.error && !\w+\.data/g) ?? []).length;
check("loaded copies kept on refresh failure across surfaces", keepData >= 14, `${keepData}`);
const regStart = app.indexOf("function ShortcomingsRegister()");
const regEnd = app.indexOf("function AdminView(", regStart);
const reg = regStart >= 0 && regEnd > regStart ? app.slice(regStart, regEnd) : "";
const countStatus = (s) => (reg.match(new RegExp(`status: "${s}"`, "g")) ?? []).length;
check("register 21 items 13 fixed 5 NOT VERIFIED 3 NOT READY",
  countStatus("fixed") === 13 && countStatus("not_verified") === 5 && countStatus("not_ready") === 3,
  `${countStatus("fixed")}/${countStatus("not_verified")}/${countStatus("not_ready")}`);
check("failed load register item present", reg.includes('tr("Failed load honesty")'));
check("published actions number 51", Object.keys(Actions).length === 51,
  `${Object.keys(Actions).length}`);
for (const [label, html] of [["source", read("client/index.html")], ["dist", read("client/dist/index.html")]]) {
  check(`shell failure guard inline in ${label} html`,
    html.includes("Still loading, or the load failed")
      && html.includes("仍在加载，或加载失败")
      && html.includes("n2b-shell"));
}

// ---- i18n parity ---------------------------------------------------------------
let i18nKeys = 0;
try {
  const out = execFileSync(process.execPath, ["scripts/check-i18n.mjs"],
    { cwd: root, encoding: "utf8", timeout: 300_000 });
  const m = out.match(/interface keys: (\d+), zh entries: (\d+)/);
  const clean = out.match(/missing: (\d+), empty: (\d+), placeholder mismatches: (\d+), unused entries: (\d+)/);
  i18nKeys = m ? Number(m[1]) : 0;
  check("i18n parity clean",
    m !== null && clean !== null && clean[1] === "0" && clean[2] === "0"
      && clean[3] === "0" && clean[4] === "0" && m[1] === m[2],
    out.slice(-300));
} catch (error) {
  check("i18n parity clean", false, String(error?.stdout ?? error).slice(-300));
}

// ---- Bundle headroom ------------------------------------------------------------
const distAssets = path.join(root, "client/dist/assets");
const assetFiles = fs.readdirSync(distAssets).sort();
const jsFile = assetFiles.find((f) => f.endsWith(".js")) ?? "";
const jsGzip = gzipSync(fs.readFileSync(path.join(distAssets, jsFile))).length;
const headroom = 392_537 - jsGzip;
check("one js and one css asset, no source map",
  assetFiles.filter((f) => f.endsWith(".js")).length === 1
    && assetFiles.filter((f) => f.endsWith(".css")).length === 1
    && !assetFiles.some((f) => f.endsWith(".map")),
  assetFiles.join(","));
check("bundle headroom at least 6,000 under the 392,537 bound",
  headroom >= 6000, `gzip=${jsGzip} headroom=${headroom}`);

// ---- Sandbox: one need in the live shape ----------------------------------------
const client = createClient({ url: ":memory:" });
const migrationDir = new URL("drizzle/", new URL("..", import.meta.url));
for (const file of (await readdir(migrationDir)).filter((f) => f.endsWith(".sql")).sort()) {
  const sql = (await readFile(new URL(file, migrationDir), "utf8"))
    .replaceAll("--> statement-breakpoint", "");
  await client.executeMultiple(sql);
}
const db = drizzle(client);
const blobs = new Map();
const blobClient = {
  async put(key, data, options) { blobs.set(key, { data, contentType: options?.contentType }); },
  async getUrl(key) { return `sandbox://blob/${encodeURIComponent(key)}`; },
  async delete(key) { blobs.delete(key); },
  async head(key) { return blobs.has(key) ? { key, contentType: "application/octet-stream", size: 0 } : null; },
  async list(prefix = "") { return [...blobs.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })); },
};
function ctx(viewer) {
  return {
    slug: "need2build", invocationId: crypto.randomUUID(), spaceDir: "/sandbox",
    db: () => db, viewer, blobs: blobClient,
    invalidateQueries() {}, emit() {},
    executePrivileged: async () => { throw new Error("not used"); },
  };
}
async function call(c, name, args = {}) {
  const action = Actions[name];
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
const author = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s68-author", name: "Sandbox Author", role: "use", isOwner: false });
const member = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s68-member", name: "Sandbox Member", role: "use", isOwner: false });
const need = await call(author, "submitNeed", {
  title: "Failed load honesty sandbox record",
  description: "One sandbox need in the live shape so failure probes read counts 1, 0, 0, 0 without touching live data.",
  whyItMatters: "A failed load must never claim a real record does not exist.",
  whoExperiences: "Phone visitors whose connection drops in English and Simplified Chinese",
  successDefinition: "Failure states are honest, retry recovers, stale copies are labelled.",
  category: "Other",
  referenceUrl: "",
});
check("sandbox need is NEED-0001 shape", need.id === 1, `id=${need.id}`);
await call(member, "toggleSupport", { needId: need.id, supported: true });
await call(author, "editNeed", {
  needId: need.id,
  title: "Failed load honesty sandbox record",
  description: "One sandbox need in the live shape so failure probes read counts 1, 0, 0, 0, supporter 1 and timeline 3 without touching live data.",
  whyItMatters: "A failed load must never claim a real record does not exist.",
  whoExperiences: "Phone visitors whose connection drops in English and Simplified Chinese",
  successDefinition: "Failure states are honest, retry recovers, stale copies are labelled.",
  category: "Other",
  referenceUrl: "",
  screenshotAction: "keep",
});
const detail0 = await call(ctx(undefined), "getNeed", { id: need.id });
check("sandbox supporter 1 timeline 3 in the live shape",
  detail0.need.supporterCount === 1 && detail0.timelineTotal === 3,
  JSON.stringify({ supporter: detail0.need.supporterCount, timeline: detail0.timelineTotal }));
const home0 = await call(ctx(undefined), "getHome");
check("sandbox home counts 1,0,0,0",
  home0.counts.totalNeeds === 1 && home0.counts.building === 0
    && home0.counts.testing === 0 && home0.counts.completed === 0,
  JSON.stringify(home0.counts));

// ---- Browser harness with failure modes ------------------------------------------
let mode = { actions: "ok", bundle: "ok", delayMs: 0 };
const distDir = path.join(root, "client/dist");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const base = "http://need2build.sandbox/";
async function fulfil(request) {
  const url = new URL(request.url);
  if (url.pathname === "/actions" && request.method === "POST") {
    if (mode.delayMs) await new Promise((r) => setTimeout(r, mode.delayMs));
    if (mode.actions === "network") return { fail: true };
    if (mode.actions === "500")
      return { status: 500, contentType: "application/json", body: JSON.stringify({ error: "Internal Server Error" }) };
    const parsed = JSON.parse(request.postData || "{}");
    const action = Actions[parsed.action];
    if (!action) return { status: 404, contentType: "application/json", body: JSON.stringify({ error: "unknown action" }) };
    try {
      const data = await action.handler(member, action.request.parse(parsed.args ?? {}));
      return { status: 200, contentType: "application/json", body: JSON.stringify({ data: action.response.parse(data) }) };
    } catch (error) {
      return { status: 400, contentType: "application/json", body: JSON.stringify({ error: String(error?.message || error) }) };
    }
  }
  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.join(distDir, rel);
  if (mode.bundle === "network" && file.endsWith(".js")) return { fail: true };
  if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
    return { status: 404, contentType: "text/plain", body: "not found" };
  return { status: 200, contentType: mime[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) };
}

const chromeBin = process.env.CHROME_BIN || "/opt/meta-chromium/chrome";
const debugPort = 29000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step68-chrome-"));
const policyPath = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const policyArgs = [];
if (fs.existsSync(policyPath)) {
  const policy = fs.readFileSync(policyPath);
  policyArgs.push(
    `--hatch-webgl-allowed-domains-file=${policyPath}`,
    `--hatch-webgl-allowed-domains-sha256=${createHash("sha256").update(policy).digest("hex")}`,
  );
}
const chrome = spawn(chromeBin, [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
  "--disable-sync", "--disable-component-update", "--no-proxy-server",
  "--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights",
  "--allow-insecure-localhost", ...policyArgs,
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`,
  "--window-size=390,844", "about:blank",
], { stdio: "ignore" });

async function waitFor(fn, timeoutMs = 30000, stepMs = 250) {
  const start = Date.now();
  for (;;) {
    const value = await fn().catch(() => null);
    if (value) return value;
    if (Date.now() - start > timeoutMs) return null;
    await new Promise((r) => setTimeout(r, stepMs));
  }
}
const targets = await waitFor(async () => {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
  const list = await res.json();
  return list.find((t) => t.type === "page") ? list : null;
});
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let nextId = 1;
const pending = new Map();
const consoleErrors = [];
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
    consoleErrors.push(msg.params.args?.map((a) => a.value ?? a.description ?? "").join(" ") || "console error");
  } else if (msg.method === "Runtime.exceptionThrown") {
    consoleErrors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || "exception");
  } else if (msg.method === "Fetch.requestPaused") {
    const { requestId, request } = msg.params;
    fulfil(request)
      .then((res) => res.fail
        ? cdp("Fetch.failRequest", { requestId, errorReason: "InternetDisconnected" })
        : cdp("Fetch.fulfillRequest", {
            requestId, responseCode: res.status,
            responseHeaders: [{ name: "content-type", value: res.contentType }],
            body: Buffer.from(res.body).toString("base64"),
          }))
      .catch(() => cdp("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => {}));
  }
};
function cdp(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
await cdp("Page.enable");
await cdp("Runtime.enable");
await cdp("Network.enable");
await cdp("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
async function evaluate(expression) {
  const result = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails)
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluate failed");
  return result.result.value;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function navigate(url) {
  await cdp("Page.navigate", { url });
  await waitFor(async () => (await evaluate("location.href")) === url
    && (await evaluate("document.readyState")) === "complete", 30000);
  await sleep(700);
}
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const file = path.join(outDir, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  return fs.statSync(file).size;
}
const SNAP = `(() => {
  const main = document.querySelector("main");
  const text = (main?.textContent || document.body.textContent || "").replace(/\\s+/g, " ").trim();
  const buttons = [...document.querySelectorAll("button")].map((b) => ({
    label: (b.getAttribute("aria-label") || b.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 80),
    disabled: b.disabled || b.getAttribute("aria-disabled") === "true",
  }));
  return {
    h1: document.querySelector("main h1")?.textContent.trim().replace(/\\s+/g, " ") || "",
    text: text.slice(0, 900),
    banner: document.querySelector("[data-connection-banner]")?.dataset.connectionBanner || "",
    bannerText: (document.querySelector("[data-connection-banner]")?.textContent || "").replace(/\\s+/g, " ").trim(),
    tryAgain: buttons.filter((b) => /^(Try again|Retrying…|重试|重试中…)$/.test(b.label)),
    follow: buttons.find((b) => /^(Follow|Unfollow|关注|取消关注)/.test(b.label)) || null,
    overflowX: document.documentElement.scrollWidth - innerWidth,
  };
})()`;
const shots = {};

// EN 1: cold detail load fails honestly, retry shows Retrying, recovers.
mode = { actions: "500", bundle: "ok", delayMs: 0 };
await navigate(`${base}#need/NEED-0001`);
const enFail = await waitFor(async () => {
  const s = await evaluate(SNAP);
  return s.h1 === "NEED-0001 could not be loaded" ? s : null;
}, 40000, 300);
shots.detailFailEn = await shoot("detail-fail-phone-en");
console.log(`en detail fail: ${JSON.stringify(enFail)}`);
check("en failed detail load says could not be loaded, never was not found, retry offered, overflow 0",
  Boolean(enFail) && !enFail.text.includes("was not found")
    && enFail.tryAgain.length === 1 && enFail.overflowX <= 0,
  JSON.stringify(enFail));
mode = { actions: "ok", bundle: "ok", delayMs: 3000 };
await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Try again")?.click(); true`);
await sleep(900);
const enRetrying = await evaluate(SNAP);
check("en retry in flight shows loading skeleton, no second tap offered",
  enRetrying.tryAgain.length === 0 && enRetrying.text.includes("Loading…"),
  JSON.stringify(enRetrying));
mode.delayMs = 0;
const enRecovered = await waitFor(async () => {
  const s = await evaluate(SNAP);
  return s.text.includes("NEED-0001") && s.text.includes("Failed load honesty sandbox record")
    && !s.text.includes("could not be loaded") ? s : null;
}, 30000, 300);
shots.detailRecoveredEn = await shoot("detail-recovered-phone-en");
check("en retry recovers the real record, overflow 0",
  Boolean(enRecovered) && enRecovered.overflowX <= 0, JSON.stringify(enRecovered?.h1));

// EN 2: true unknown code still says was not found.
await navigate(`${base}#need/NEED-9999`);
const enNotFound = await waitFor(async () => {
  const s = await evaluate(SNAP);
  return s.h1 === "NEED-9999 was not found" ? s : null;
}, 30000, 300);
shots.notFoundEn = await shoot("notfound-phone-en");
check("en true unknown code says was not found with no retry, overflow 0",
  Boolean(enNotFound) && enNotFound.tryAgain.length === 0 && enNotFound.overflowX <= 0,
  JSON.stringify(enNotFound));

// EN 3: loaded home stays under a stale banner after a failed refresh.
await navigate(base);
const enHome = await waitFor(async () => {
  const s = await evaluate(SNAP);
  return s.text.includes("Needs submitted") ? s : null;
}, 30000, 300);
check("en home loads counts before stale probe", Boolean(enHome), JSON.stringify(enHome?.h1));
await sleep(32000);
mode = { actions: "500", bundle: "ok", delayMs: 0 };
await evaluate(`window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); true`);
const enStale = await waitFor(async () => {
  const s = await evaluate(SNAP);
  return s.banner === "stale" ? s : null;
}, 45000, 400);
shots.homeStaleEn = await shoot("home-stale-phone-en");
console.log(`en home stale: ${JSON.stringify(enStale && { banner: enStale.banner, bannerText: enStale.bannerText, overflowX: enStale.overflowX })}`);
check("en stale banner labels last loaded copy, counts and content stay, overflow 0",
  Boolean(enStale) && enStale.bannerText.includes("last loaded copy")
    && enStale.text.includes("Needs submitted")
    && enStale.text.includes("Failed load honesty sandbox record")
    && !enStale.text.includes("Something went wrong")
    && enStale.overflowX <= 0,
  JSON.stringify(enStale));
mode = { actions: "ok", bundle: "ok", delayMs: 3000 };
await evaluate(`document.querySelector("[data-connection-banner] button")?.click(); true`);
await sleep(900);
const enStaleRetrying = await evaluate(SNAP);
check("en stale retry in flight shows Retrying disabled, copy stays",
  enStaleRetrying.banner === "stale"
    && enStaleRetrying.tryAgain.length === 1
    && enStaleRetrying.tryAgain[0].label === "Retrying…"
    && enStaleRetrying.tryAgain[0].disabled
    && enStaleRetrying.text.includes("Needs submitted"),
  JSON.stringify(enStaleRetrying));
mode.delayMs = 0;
const enStaleGone = await waitFor(async () => {
  const s = await evaluate(SNAP);
  return s.banner === "" && s.text.includes("Needs submitted") ? s : null;
}, 30000, 300);
check("en stale retry refreshes and banner clears", Boolean(enStaleGone));

// EN 4: offline banner names the waiting write; paused follow completes.
await navigate(`${base}#need/NEED-0001`);
await waitFor(async () => (await evaluate(SNAP)).text.includes("Failed load honesty sandbox record"), 30000);
await sleep(800);
await cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
mode = { actions: "network", bundle: "ok", delayMs: 0 };
await sleep(700);
await evaluate(`[...document.querySelectorAll("button")].find((b) => /^Follow for updates/.test((b.getAttribute("aria-label") || b.textContent || "").trim()))?.click(); true`);
await sleep(2500);
const enOffline = await evaluate(SNAP);
shots.offlineEn = await shoot("offline-phone-en");
console.log(`en offline: ${JSON.stringify({ banner: enOffline.banner, follow: enOffline.follow })}`);
check("en offline banner shown, follow waits disabled, overflow 0",
  enOffline.banner === "offline" && enOffline.bannerText.includes("You are offline")
    && enOffline.follow?.disabled === true && enOffline.overflowX <= 0,
  JSON.stringify(enOffline));
mode = { actions: "ok", bundle: "ok", delayMs: 0 };
await cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
const enBackOnline = await waitFor(async () => {
  const s = await evaluate(SNAP);
  return s.banner === "" && /^Following/.test(s.follow?.label || "") ? s : null;
}, 30000, 300);
check("en reconnect sends the waiting follow and banner clears", Boolean(enBackOnline),
  JSON.stringify(enBackOnline?.follow));

// EN 5: Documentation Step 68 and register.
await navigate(base);
await evaluate(`localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
await navigate(base);
await evaluate(`[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === "Docs" || b.textContent.trim() === "Docs")?.click(); true`);
await sleep(1000);
await evaluate(`document.getElementById("docs-step-68")?.scrollIntoView(); true`);
await sleep(600);
const enDocs = await evaluate(`(() => {
  const rows = [...document.querySelectorAll("[data-shortcoming]")];
  return {
    overflowX: document.documentElement.scrollWidth - innerWidth,
    rows: rows.length,
    fixed: rows.filter((r) => r.dataset.shortcoming === "fixed").length,
    notVerified: rows.filter((r) => r.dataset.shortcoming === "not_verified").length,
    notReady: rows.filter((r) => r.dataset.shortcoming === "not_ready").length,
    gate: document.querySelector("[data-launch-gate]")?.dataset.launchGate || "",
    step68: Boolean(document.getElementById("docs-step-68")),
  };
})()`);
shots.docsEn = await shoot("docs-step68-phone-en");
check("en documentation step 68 and register 21 rows 13/5/3, gate not ready, overflow 0",
  enDocs.step68 && enDocs.rows === 21 && enDocs.fixed === 13 && enDocs.notVerified === 5
    && enDocs.notReady === 3 && enDocs.gate === "not-ready" && enDocs.overflowX <= 0,
  JSON.stringify(enDocs));

// Bundle failure: shell swaps to the bilingual failure line.
mode = { actions: "ok", bundle: "network", delayMs: 0 };
await navigate("about:blank");
await cdp("Page.navigate", { url: base });
const shellFail = await waitFor(async () => {
  const s = await evaluate(`(() => ({
    load: document.querySelector(".n2b-shell .load")?.textContent.trim() || "",
    shell: Boolean(document.querySelector(".n2b-shell")),
    bars: document.querySelectorAll(".n2b-shell .bar").length,
    overflowX: document.documentElement.scrollWidth - innerWidth,
  }))()`);
  return s.load.startsWith("Still loading, or the load failed") ? s : null;
}, 15000, 300);
shots.shellFail = await shoot("shell-fail-phone");
check("failed bundle swaps shell to bilingual failure line, Loading gone, overflow 0",
  Boolean(shellFail) && shellFail.shell && shellFail.load.includes("仍在加载，或加载失败")
    && !shellFail.load.includes("Loading…") && shellFail.bars === 0 && shellFail.overflowX <= 0,
  JSON.stringify(shellFail));
mode = { actions: "ok", bundle: "ok", delayMs: 0 };

// ZH 1: cold detail load fails honestly and recovers.
await navigate(base);
await evaluate(`localStorage.setItem("need2build-lang", "zh"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
mode = { actions: "500", bundle: "ok", delayMs: 0 };
await navigate("about:blank");
await navigate(`${base}#need/NEED-0001`);
const zhFail = await waitFor(async () => {
  const s = await evaluate(SNAP);
  return s.h1 === "NEED-0001 无法加载" ? s : null;
}, 40000, 300);
shots.detailFailZh = await shoot("detail-fail-phone-zh");
console.log(`zh detail fail: ${JSON.stringify(zhFail)}`);
check("zh failed detail load says 无法加载, never 未找到, retry offered, overflow 0",
  Boolean(zhFail) && !zhFail.text.includes("未找到 NEED-0001")
    && zhFail.tryAgain.length === 1 && zhFail.tryAgain[0].label === "重试"
    && zhFail.overflowX <= 0,
  JSON.stringify(zhFail));
mode = { actions: "ok", bundle: "ok", delayMs: 0 };
await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "重试")?.click(); true`);
const zhRecovered = await waitFor(async () => {
  const s = await evaluate(SNAP);
  return s.text.includes("NEED-0001") && !s.text.includes("无法加载") ? s : null;
}, 30000, 300);
check("zh retry recovers the real record, overflow 0",
  Boolean(zhRecovered) && zhRecovered.overflowX <= 0, JSON.stringify(zhRecovered?.h1));

// ZH 2: offline banner and waiting unfollow.
await sleep(800);
await cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
mode = { actions: "network", bundle: "ok", delayMs: 0 };
await sleep(700);
await evaluate(`[...document.querySelectorAll("button")].find((b) => /^关注中/.test((b.getAttribute("aria-label") || b.textContent || "").trim()))?.click(); true`);
await sleep(2500);
const zhOffline = await evaluate(SNAP);
shots.offlineZh = await shoot("offline-phone-zh");
console.log(`zh offline: ${JSON.stringify({ banner: zhOffline.banner, follow: zhOffline.follow })}`);
check("zh offline banner shown, unfollow waits disabled, overflow 0",
  zhOffline.banner === "offline" && zhOffline.bannerText.includes("你已离线")
    && zhOffline.follow?.disabled === true && zhOffline.overflowX <= 0,
  JSON.stringify(zhOffline));
mode = { actions: "ok", bundle: "ok", delayMs: 0 };
await cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
const zhBackOnline = await waitFor(async () => {
  const s = await evaluate(SNAP);
  return s.banner === "" && /^关注以获取更新/.test(s.follow?.label || "") ? s : null;
}, 30000, 300);
check("zh reconnect sends the waiting unfollow and banner clears", Boolean(zhBackOnline),
  JSON.stringify(zhBackOnline?.follow));

// ZH 3: Documentation Step 68 and register.
await navigate(base);
await evaluate(`[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === "文档" || b.textContent.trim() === "文档")?.click(); true`);
await sleep(1000);
await evaluate(`document.getElementById("docs-step-68")?.scrollIntoView(); true`);
await sleep(600);
const zhDocs = await evaluate(`(() => {
  const rows = [...document.querySelectorAll("[data-shortcoming]")];
  return {
    overflowX: document.documentElement.scrollWidth - innerWidth,
    rows: rows.length,
    fixed: rows.filter((r) => r.dataset.shortcoming === "fixed").length,
    notVerified: rows.filter((r) => r.dataset.shortcoming === "not_verified").length,
    notReady: rows.filter((r) => r.dataset.shortcoming === "not_ready").length,
    gate: document.querySelector("[data-launch-gate]")?.dataset.launchGate || "",
    step68: Boolean(document.getElementById("docs-step-68")),
  };
})()`);
shots.docsZh = await shoot("docs-step68-phone-zh");
check("zh documentation step 68 and register 21 rows 13/5/3, gate not ready, overflow 0",
  zhDocs.step68 && zhDocs.rows === 21 && zhDocs.fixed === 13 && zhDocs.notVerified === 5
    && zhDocs.notReady === 3 && zhDocs.gate === "not-ready" && zhDocs.overflowX <= 0,
  JSON.stringify(zhDocs));
check("phone screenshots captured on 10 surfaces",
  Object.keys(shots).length === 10 && Object.values(shots).every((n) => n > 1000),
  JSON.stringify(shots));
check("console errors 0 across failure scenarios", consoleErrors.length === 0,
  consoleErrors.slice(0, 5).join(" | "));
ws.close();
chrome.kill();

// ---- Documentation Step 68 tells the truth --------------------------------------
const step68Start = app.indexOf("stepSection(68,");
const deploymentStart = app.indexOf('id: "deployment"', step68Start);
const step68 = step68Start >= 0 && deploymentStart > step68Start
  ? app.slice(step68Start, deploymentStart) : "";
check("step 68 documentation section present", step68.length > 0);
check("step 68 defects found and fixed present with measured before counts",
  step68.includes("defectsRow(68,") && app.includes("Step {a} defects found and fixed. {b}")
    && step68.includes("claimed NEED-0001 was not found")
    && step68.includes("8,000 ms")
    && step68.includes("real shell NOT VERIFIED"));
const nvLabels = [
  "Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED",
  "Phone pack unticked on a real phone",
  "Chinese review, unopened link liveness, automatic restore, email or push alerts as registered",
];
const nvPositions = nvLabels.map((label) => app.indexOf(label));
check("step 68 ordered remaining NOT VERIFIED list present in exact order",
  step68.includes("nvRow(68)")
    && app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:")
    && nvPositions.every((pos) => pos >= 0)
    && nvPositions.every((pos, i) => i === 0 || pos > nvPositions[i - 1]),
  nvPositions.join(","));
check("public sharing still off and live record stated in step 68",
  (step68.includes("liveIntro(") || step68.includes("huntIntro(")) && app.includes("public sharing still off")
    && app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));
const fmt = (n) => n.toLocaleString("en-US");
// Step 71: the Step 68 evidence sentence is historical and stays
// exactly as written then (parity 2,648 keys, bundle about
// 384,600 gzipped); current totals are pinned by Step 71.
check("documentation exact numbers match this run",
  step68.includes(`Script passes ${checks + 2} checks, 0 failures`)
    && step68.includes("detail retry recovers, true not-found stays, offline and stale banners, bundle failure line")
    && step68.includes("register 17 items, 9 fixed, 5 NOT VERIFIED and 3 NOT READY")
    && step68.includes("actions 51")
    && step68.includes("Phone: 10 surfaces in English and Simplified Chinese, overflow 0, console errors 0")
    && step68.includes("Language parity 2,648 keys, 0 missing")
    && step68.includes("bundle about 384,600 bytes gzipped")
    && step68.includes("headroom at least 6,000 under the 392,537 bound")
    && !step68.includes("STEP68_"),
  JSON.stringify({ checks: checks + 2, i18nKeys, jsGzip, headroom }));
check("step 68 title translated in Simplified Chinese dictionary",
  loadZh(root).map.get("Step 68 failed load honesty") === "第 68 步加载失败诚实说明");

console.log(JSON.stringify({
  checks, failures, i18nKeys, jsGzip, headroom, shots,
}, null, 2));
if (failures.length) process.exitCode = 1;
