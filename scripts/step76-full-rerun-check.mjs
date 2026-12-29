// Step 76 full rerun and worst-area pass, script-first, counts only.
//
// Reruns the complete Step 74 and 75 gate in full as a separate
// process (exact total 1,142 pinned, Step 67 FCP marks propagated
// into every summary), no termination: every sub-gate full output
// and, on failure, its failure log are recorded beside the
// screenshots, pass or fail. The pre-Step 76 rerun finished at
// 1,142 combined with 1 failure tracing to Step 67 FCP 7,212 ms
// over the 3,500 bound (shell 2,228, heading 24,395); an earlier
// run was killed by a service restart at Step 62 with a 0-byte
// buffered log, which is why full logs are now always written.
// Then Step 76 own checks on the worst measured inside areas:
// shell pulse animation removed, URL fields autocorrect and
// capitalise off including the testing demo field that had no URL
// keyboard at all, search type semantics, every image decoding
// async, FCP marks and full-log recording, design depth retained.
// Plus standalone i18n parity, bundle headroom at least 6,000,
// dead-control evidence, malformed input across all 51 actions,
// and a phone probe (390x844) Home, Explore, detail, Documentation
// and register in English and Simplified Chinese, overflow and
// console errors counted, against an isolated sandbox in the live
// shape (counts 1, 0, 0, 0, supporter 1, timeline 3).
// Documentation Step 76 exact numbers, remaining NOT VERIFIED
// list, public sharing off and the honest live record are pinned.
// Never opens the live app.db. Build first.
// Run: bun scripts/step76-full-rerun-check.mjs
// Screenshots: $STEP76_OUT or /tmp/step76-phone
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";
import { loadZh } from "./zh-dict.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const outDir = process.env.STEP76_OUT || "/tmp/step76-phone";
// Chrome profile paths must stay short: a deeply nested TMPDIR under the
// gate output tree breaks Chrome startup (proven Step 75: Step 57 to 61
// waitFor timeouts in chain, green standalone). Short home tmp instead.
const gateTmpDir = path.join(process.env.HOME || "/tmp", ".n2b-gate-tmp");
fs.mkdirSync(gateTmpDir, { recursive: true });
fs.mkdirSync(path.join(outDir, "tmp"), { recursive: true });

let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}

function runGate(file) {
  try {
    const stdout = execFileSync(process.execPath, [`scripts/${file}`], {
      cwd: root,
      encoding: "utf8",
      // The Step 71 chain alone measured over 40 minutes on this
      // throttled host and timed out at the inherited 2,400,000 ms
      // budget with every finished sub-gate green; the budget is
      // harness time only, no check is loosened by waiting longer.
      timeout: 7_200_000,
      maxBuffer: 32 * 1024 * 1024,
      // Step 75: sub-gate screenshots and chrome profiles go under
      // this gate's output directory, not the 512 MB tmpfs, whose
      // ENOSPC killed finished-green chains twice.
      env: {
        ...process.env,
        TMPDIR: gateTmpDir,
        ...Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`STEP${51 + i}_OUT`, path.join(outDir, `step${51 + i}`)])),
      },
    });
    return { ok: true, stdout };
  } catch (error) {
    return {
      ok: false,
      stdout: String(error?.stdout ?? ""),
      detail: String(error?.message ?? error).slice(0, 400),
    };
  }
}
// Sub-gates report in three shapes: a JSON object with checks and a
// failures array, a "stepNN checks: N, failures: M" line, and a
// "passed/total" line. Parse each shape strictly (same parser as Step 42).
function parseGate(run) {
  const jsonStart = run.stdout.startsWith("{") ? -1 : run.stdout.lastIndexOf("\n{");
  if (jsonStart >= -1) {
    try {
      const parsed = JSON.parse(run.stdout.slice(jsonStart + 1));
      if (typeof parsed.checks === "number" && Array.isArray(parsed.failures))
        return { checks: parsed.checks, failures: parsed.failures.length, raw: parsed };
    } catch { /* fall through to line shapes */ }
  }
  let match = run.stdout.match(/checks[:=] ?(\d+)[^\n]*failures[:=] ?(\d+)/i)
    ?? run.stdout.match(/(\d+) checks,[^\n]*?(\d+) failures/i);
  if (match) return { checks: Number(match[1]), failures: Number(match[2]), raw: null };
  match = run.stdout.match(/checks: (\d+)\/(\d+) passed/i);
  if (match)
    return { checks: Number(match[2]), failures: Number(match[2]) - Number(match[1]), raw: null };
  // Step 52 shape: checks=149 defects=0.
  match = run.stdout.match(/checks=(\d+) defects=(\d+)/);
  if (match) return { checks: Number(match[1]), failures: Number(match[2]), raw: null };
  // Step 49 shape: entries scanned is its exact workload, defects its
  // failure count; the gate line must also be present.
  const scanned = run.stdout.match(/zh entries scanned: (\d+)/);
  const defects = run.stdout.match(/banned-variant defects: (\d+)/);
  if (scanned && defects && run.stdout.includes("terminology gate OK"))
    return { checks: Number(scanned[1]), failures: Number(defects[1]), raw: null };
  return null;
}

const startedAt = Date.now();
const gates = [
  ["step75", "step75-owner-verdict-check.mjs", 1142],
];
const gateTotal = (parsed) => parsed?.raw?.combinedTotal ?? parsed?.checks ?? 0;
const results = {};
for (const [label, file, expected] of gates) {
  const run = runGate(file);
  const parsed = parseGate(run);
  results[label] = { run, parsed };
  const tail = run.stdout.trim().split("\n").slice(-6).join(" | ").slice(0, 600);
  // A failing sub-gate keeps its full output beside the screenshots,
  // so the exact failed check is named, never guessed from a tail.
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${label}-full.log`), run.stdout);
  if (!run.ok) fs.writeFileSync(path.join(outDir, `${label}-failure.log`), run.stdout);
  console.log(`${label}: ok=${run.ok} checks=${parsed?.checks ?? "?"} failures=${parsed?.failures ?? "?"}${run.ok ? "" : ` tail=${tail}`}`);
  check(`${label} gate passes in full at its exact total`,
    run.ok && parsed !== null && parsed.failures === 0 && gateTotal(parsed) === expected,
    run.detail ?? tail);
}

const i18nRun = runGate("check-i18n.mjs");
const i18nMatch = i18nRun.stdout.match(/interface keys: (\d+), zh entries: (\d+)/);
const i18nClean = i18nRun.stdout.match(/missing: (\d+), empty: (\d+), placeholder mismatches: (\d+), unused entries: (\d+)/);
check("standalone i18n parity clean",
  i18nRun.ok && i18nMatch !== null && i18nClean !== null
    && i18nClean[1] === "0" && i18nClean[2] === "0" && i18nClean[3] === "0" && i18nClean[4] === "0",
  i18nRun.stdout.slice(-300));
const i18nKeys = i18nMatch ? Number(i18nMatch[1]) : 0;

// ---- Bundle size measured ---------------------------------------------------
const distAssets = path.join(root, "client/dist/assets");
const assetFiles = fs.existsSync(distAssets) ? fs.readdirSync(distAssets).sort() : [];
const bundle = {};
let bundleRaw = 0;
let bundleGzip = 0;
for (const file of assetFiles) {
  const bytes = fs.readFileSync(path.join(distAssets, file));
  const gz = gzipSync(bytes).length;
  bundle[file] = { raw: bytes.length, gzip: gz };
  bundleRaw += bytes.length;
  bundleGzip += gz;
}
const jsFile = assetFiles.find((f) => f.endsWith(".js")) ?? "";
const cssFile = assetFiles.find((f) => f.endsWith(".css")) ?? "";
const serverBytes = fs.existsSync(path.join(root, "server/dist/actions.js"))
  ? fs.statSync(path.join(root, "server/dist/actions.js")).size : 0;
console.log(`bundle: ${JSON.stringify(bundle)} totalRaw=${bundleRaw} totalGzip=${bundleGzip} serverRaw=${serverBytes}`);
check("client bundle has one js and one css asset",
  assetFiles.filter((f) => f.endsWith(".js")).length === 1
    && assetFiles.filter((f) => f.endsWith(".css")).length === 1,
  assetFiles.join(","));
check("bundle sizes measured, under step 57 bound with headroom",
  bundleRaw > 0 && bundleGzip > 0 && bundleGzip < bundleRaw && serverBytes > 0
    && (bundle[jsFile]?.gzip ?? 0) < 392_537
    && 392_537 - (bundle[jsFile]?.gzip ?? 0) >= 6000,
  `${bundleRaw}/${bundleGzip}/${serverBytes}`);
check("no source map shipped in client bundle",
  !assetFiles.some((f) => f.endsWith(".map")), assetFiles.join(","));

// ---- Dead-control scan --------------------------------------------------------
const step42raw = results.step75?.parsed?.raw ?? null;
check("dead-control scan ran inside step 42 via the step 75 chain with controls counted",
  step42raw !== null && step42raw.controls?.buttons > 0 && step42raw.controls?.links > 0
    && step42raw.controls?.forms > 0 && step42raw.controls?.fields > 0,
  JSON.stringify(step42raw?.controls ?? null));
const app = read("client/src/App.tsx");
const share = read("client/src/share-card.tsx");
const zh = read("client/src/zh.ts");
const noopCount = (app.match(/onClick=\{\(\) => \{\}\}|onClick=\{\(\) => undefined\}|href="#"/g) ?? []).length
  + (share.match(/onClick=\{\(\) => \{\}\}|onClick=\{\(\) => undefined\}|href="#"/g) ?? []).length;
check("no no-op click handler or placeholder href in client", noopCount === 0, `${noopCount}`);
check("no unsafe HTML sink in client",
  !app.includes("dangerouslySetInnerHTML") && !share.includes("dangerouslySetInnerHTML")
    && !app.includes(".innerHTML") && !share.includes(".innerHTML"));

// ---- Malformed input across every published action ---------------------------
const actionNames = Object.keys(Actions).sort();
let malformedRejected = 0;
for (const name of actionNames) {
  for (const bad of [null, [], "not-an-object", 42]) {
    try { Actions[name].request.parse(bad); } catch { malformedRejected++; }
  }
}
check("published actions number 51", actionNames.length === 51, `${actionNames.length}`);
check("malformed input rejected across every published action",
  malformedRejected === actionNames.length * 4,
  `${malformedRejected}/${actionNames.length * 4}`);

// ---- Phone probe: shipped bundle, sandbox with one need, signed-out ---------
const client = createClient({ url: ":memory:" });
const migrationDir = new URL("drizzle/", new URL("..", import.meta.url));
for (const file of (await readdir(migrationDir)).filter((f) => f.endsWith(".sql")).sort()) {
  const sql = (await readFile(new URL(file, migrationDir), "utf8")).replaceAll("--> statement-breakpoint", "");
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
    invalidateQueries() {}, emit() {}, executePrivileged: async () => { throw new Error("not used"); },
  };
}
const author = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s76-author", name: "Sandbox Author", role: "use", isOwner: false });
async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
const need = await call(author, "submitNeed", {
  title: "Combined gate sandbox record for the phone probe",
  description: "One sandbox need in the live shape so the phone probe reads Home, Explore, detail and Documentation against counts 1, 0, 0, 0 without touching live data.",
  whyItMatters: "The combined gate must prove the shipped bundle still renders the honest near-empty state on a phone in both languages.",
  whoExperiences: "Signed-out visitors and members on phones in English and Simplified Chinese",
  successDefinition: "Home, Explore, the need detail and Documentation render at phone width with overflow 0 and console errors 0 in both languages.",
  category: "Other",
  referenceUrl: "",
});
check("sandbox phone-probe need is NEED-0001 shape", need.id === 1, `id=${need.id}`);
const member = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s76-member", name: "Sandbox Member", role: "use", isOwner: false });
await call(member, "toggleSupport", { needId: need.id, supported: true });
await call(author, "editNeed", {
  needId: need.id,
  title: "Combined gate sandbox record for the phone probe",
  description: "One sandbox need in the live shape so the phone probe reads Home, Explore, detail, Documentation and the register against counts 1, 0, 0, 0, supporter 1 and timeline 3 without touching live data.",
  whyItMatters: "The combined gate must prove the shipped bundle still renders the honest near-empty state on a phone in both languages.",
  whoExperiences: "Signed-out visitors and members on phones in English and Simplified Chinese",
  successDefinition: "Home, Explore, the need detail, Documentation and the register render at phone width with overflow 0 and console errors 0 in both languages.",
  category: "Other",
  referenceUrl: "",
  screenshotAction: "keep",
});
const detail = await call(ctx(undefined), "getNeed", { id: need.id });
check("sandbox supporter 1 timeline 3 in the live shape",
  detail.need.supporterCount === 1 && detail.timelineTotal === 3,
  JSON.stringify({ supporter: detail.need.supporterCount, timeline: detail.timelineTotal }));
const home = await call(ctx(undefined), "getHome");
check("sandbox home counts 1,0,0,0",
  home.counts.totalNeeds === 1 && home.counts.building === 0
    && home.counts.testing === 0 && home.counts.completed === 0,
  JSON.stringify(home.counts));

const distDir = path.join(root, "client/dist");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };
const base = "http://need2build.sandbox/";
async function fulfil(request) {
  const url = new URL(request.url);
  if (url.pathname === "/actions" && request.method === "POST") {
    const body = JSON.parse(request.postData || "{}");
    const action = Actions[body.action];
    if (!action) return { status: 404, contentType: "application/json", body: JSON.stringify({ error: `unknown action ${body.action}` }) };
    try {
      const data = await action.handler(ctx(undefined), action.request.parse(body.args ?? {}));
      return { status: 200, contentType: "application/json", body: JSON.stringify({ data: action.response.parse(data) }) };
    } catch (error) {
      return { status: 400, contentType: "application/json", body: JSON.stringify({ error: String(error?.message || error) }) };
    }
  }
  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.join(distDir, rel);
  if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    return { status: 404, contentType: "text/plain", body: "not found" };
  }
  return { status: 200, contentType: mime[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) };
}

const chromeBin = process.env.CHROME_BIN || "/opt/meta-chromium/chrome";
const debugPort = 23000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(outDir, "tmp", "step76-chrome-"));
const policyPath = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const policyArgs = [];
if (fs.existsSync(policyPath)) {
  const { createHash } = await import("node:crypto");
  const policy = fs.readFileSync(policyPath);
  policyArgs.push(
    `--hatch-webgl-allowed-domains-file=${policyPath}`,
    `--hatch-webgl-allowed-domains-sha256=${createHash("sha256").update(policy).digest("hex")}`,
  );
}
const chrome = spawn(chromeBin, [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
  "--disable-sync", "--disable-component-update", "--no-proxy-server", "--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights", "--allow-insecure-localhost",
  ...policyArgs,
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`,
  "--window-size=390,844", "about:blank",
], { stdio: "ignore" });

async function waitFor(fn, timeoutMs = 180000, stepMs = 150) {
  const start = Date.now();
  for (;;) {
    const value = await fn().catch(() => null);
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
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
    consoleErrors.push(msg.params.exceptionDetails?.text || "exception");
  } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
    consoleErrors.push(msg.params.entry.text || "log error");
  } else if (msg.method === "Fetch.requestPaused") {
    const { requestId, request } = msg.params;
    fulfil(request)
      .then((res) => cdp("Fetch.fulfillRequest", {
        requestId,
        responseCode: res.status,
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
await cdp("Log.enable");
await cdp("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });

async function evaluate(expression) {
  const result = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluate failed");
  return result.result.value;
}
async function navigate(url) {
  const nav = await cdp("Page.navigate", { url });
  if (nav.errorText) console.log(`navigate ${url}: ${nav.errorText}`);
  await waitFor(async () => (await evaluate("document.readyState")) === "complete");
  await new Promise((r) => setTimeout(r, 900));
}
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(shot.data, "base64"));
}
const MEASURE = `(() => ({
  overflowX: document.documentElement.scrollWidth - innerWidth,
  h1: document.querySelector("main h1")?.textContent.trim().replace(/\\s+/g, " ") || "",
  mainText: (document.querySelector("main")?.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 400),
  pageHeight: document.documentElement.scrollHeight,
}))()`;
async function tapNav(label) {
  return evaluate(`(() => {
    const btn = [...document.querySelectorAll("nav button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(label)});
    if (!btn) return null;
    btn.click();
    return btn.getAttribute("aria-label");
  })()`);
}

const phone = {};
for (const lang of ["en", "zh"]) {
  const errorsBefore = consoleErrors.length;
  const labels = lang === "en"
    ? { home: "Home", explore: "Explore", docs: "Docs" }
    : { home: "首页", explore: "探索", docs: "文档" };
  await navigate("about:blank");
  await navigate(base);
  await evaluate(`localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
  const surfaces = {};
  surfaces.home = await evaluate(MEASURE);
  await shoot(`home-phone-${lang}`);
  const exploreTap = await tapNav(labels.explore);
  await new Promise((r) => setTimeout(r, 1000));
  surfaces.explore = await evaluate(MEASURE);
  await shoot(`explore-phone-${lang}`);
  await navigate(`${base}#need/NEED-0001`);
  await new Promise((r) => setTimeout(r, 600));
  surfaces.detail = await evaluate(MEASURE);
  await shoot(`detail-phone-${lang}`);
  // Documentation is reached from the masthead docs button (aria-label).
  const docsTap = await evaluate(`(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(labels.docs)}
      || b.textContent.trim() === ${JSON.stringify(labels.docs)});
    if (!btn) return null;
    btn.click();
    return btn.textContent.trim().slice(0, 40);
  })()`);
  await new Promise((r) => setTimeout(r, 1000));
  surfaces.docs = await evaluate(MEASURE);
  await shoot(`docs-phone-${lang}`);
  await evaluate(`document.getElementById("docs-step-63")?.scrollIntoView(); true`);
  await new Promise((r) => setTimeout(r, 600));
  surfaces.register = await evaluate(`(() => {
    const rows = [...document.querySelectorAll("[data-shortcoming]")];
    return {
      overflowX: document.documentElement.scrollWidth - innerWidth,
      rows: rows.length,
      fixed: rows.filter((r) => r.dataset.shortcoming === "fixed").length,
      notVerified: rows.filter((r) => r.dataset.shortcoming === "not_verified").length,
      notReady: rows.filter((r) => r.dataset.shortcoming === "not_ready").length,
      gate: document.querySelector("[data-launch-gate]")?.dataset.launchGate || "",
      counts: document.querySelector("[data-register-counts]")?.textContent.trim().replace(/\\s+/g, " ") || "",
    };
  })()`);
  await shoot(`register-phone-${lang}`);
  phone[lang] = { surfaces, exploreTap, docsTap, console: consoleErrors.length - errorsBefore };
  console.log(`phone ${lang}: ${JSON.stringify(Object.fromEntries(Object.entries(surfaces).map(([k, v]) => [k, { h1: v.h1, overflowX: v.overflowX, pageHeight: v.pageHeight }])))} exploreTap=${exploreTap ? 1 : 0} docsTap=${docsTap ? 1 : 0} console=${phone[lang].console}`);
  check(`phone ${lang} home renders with overflow 0`,
    surfaces.home.h1.length > 0 && surfaces.home.overflowX <= 0, JSON.stringify(surfaces.home));
  check(`phone ${lang} explore renders with overflow 0`,
    Boolean(exploreTap) && surfaces.explore.overflowX <= 0
      && (surfaces.explore.mainText.includes("NEED-0001") || surfaces.explore.h1.length > 0),
    JSON.stringify(surfaces.explore));
  check(`phone ${lang} detail renders NEED-0001 with overflow 0`,
    surfaces.detail.overflowX <= 0 && surfaces.detail.mainText.includes("NEED-0001"),
    JSON.stringify(surfaces.detail));
  check(`phone ${lang} documentation renders with overflow 0`,
    Boolean(docsTap) && surfaces.docs.overflowX <= 0 && surfaces.docs.h1.length > 0,
    JSON.stringify(surfaces.docs));
  check(`phone ${lang} register 21 rows 13/5/3 gate not ready overflow 0`,
    surfaces.register.rows === 21 && surfaces.register.fixed === 13
      && surfaces.register.notVerified === 5 && surfaces.register.notReady === 3
      && surfaces.register.gate === "not-ready" && surfaces.register.overflowX <= 0,
    JSON.stringify(surfaces.register));
  check(`phone ${lang} console errors 0`, phone[lang].console === 0,
    consoleErrors.slice(errorsBefore).join(" | "));
}
ws.close();
chrome.kill();

// ---- Documentation Step 74 tells the truth about this run -------------------

// ---- Step 76 worst-area improvements, measured before and after ------------
const theme = read("client/src/theme.css");
const indexHtml = read("client/index.html");
check("speed: shell bars static, no pulse animation, identity colours kept",
  !indexHtml.includes("n2b-pulse") && indexHtml.includes("#0c1f18")
    && indexHtml.includes("#ff8a66") && indexHtml.includes("prefers-reduced-motion"));
check("forms: url fields autocorrect and capitalise off, testing demo included",
  (app.match(/autoCorrect="off"/g) ?? []).length >= 6
    && (app.match(/autoCapitalize="none"/g) ?? []).length >= 6
    && app.includes('inputMode={key === "demoUrl" ? "url" : undefined}'));
check("discovery: search type semantics with search keyboard and hint",
  app.includes('type="search"') && app.includes('inputMode="search"')
    && app.includes('enterKeyHint="search"') && app.includes('id="explore-search-hint"'));
check("images: every image decodes async",
  (app.match(/<img/g) ?? []).length > 0
    && (app.match(/decoding="async"/g) ?? []).length === (app.match(/<img/g) ?? []).length,
  `${(app.match(/decoding="async"/g) ?? []).length}/${(app.match(/<img/g) ?? []).length}`);
const fcpMarks = results.step75?.parsed?.raw?.marks ?? null;
check("harness: step 67 fcp marks propagated and full gate log recorded",
  fcpMarks !== null && fcpMarks.shell > 0 && fcpMarks.fcp > 0 && fcpMarks.h1 > fcpMarks.fcp
    && fs.existsSync(path.join(outDir, "step75-full.log"))
    && fs.readFileSync(path.join(outDir, "step75-full.log"), "utf8").includes("step74:"),
  JSON.stringify(fcpMarks));
check("design depth retained: card node, journey thread, 3px focus ring",
  theme.includes(".lab-card::after") && theme.includes(".journey-step")
    && theme.includes("outline-width: 3px") && app.includes("hero-actions"));

const step76Start = app.indexOf("stepSection(76,");
const deploymentStart = app.indexOf('id: "deployment"', step76Start);
const step76 = step76Start >= 0 && deploymentStart > step76Start
  ? app.slice(step76Start, deploymentStart) : "";
check("step 76 documentation section present", step76.length > 0);
check("step 76 worst-area improvements present",
  step76.includes("Step 76 improvements, worst measured first"));
const notVerifiedLabels = [
  "Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED",
  "Phone pack unticked on a real phone",
  "Chinese review, unopened link liveness, automatic restore, email or push alerts as registered",
];
const nvPositions = notVerifiedLabels.map((label) => app.indexOf(label));
check("step 76 ordered remaining NOT VERIFIED list present in exact order",
  step76.includes("nvRow(76)") && app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:")
    && nvPositions.every((pos) => pos >= 0)
    && nvPositions.every((pos, i) => i === 0 || pos > nvPositions[i - 1]),
  nvPositions.join(","));
check("public sharing still off stated in step 76",
  (step76.includes("liveIntro(") || step76.includes("huntIntro(")) && app.includes("public sharing still off"));
check("live record and honest counts stated in step 76",
  app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));

// A combined gate reports its own checks plus combinedTotal covering
// every sub-gate it reran; use that so the Step 75 total counts the
// whole chain once, exactly as the Step 71 sentence did.
const gateChecks = (label) =>
  results[label].parsed?.raw?.combinedTotal ?? results[label].parsed?.checks ?? 0;
const subTotal = gates.reduce((sum, [label]) => sum + gateChecks(label), 0);
const fmt = (n) => n.toLocaleString("en-US");
// Own checks: one per gate, i18n, 3 bundle, 3 dead-control/sink, 6 areas,
// 2 malformed, 3 sandbox, 6 phone per language, 5 documentation,
// 1 exact-numbers, 1 zh title.
const ownChecks = gates.length + 1 + 3 + 3 + 2 + 3 + 12 + 5 + 1 + 1 + 6; // + 6 area checks
const combinedTotal = subTotal + ownChecks;
check("documentation exact final numbers match this run",
  step76.includes(`${fmt(combinedTotal)} combined checks`)
    && gates.every(([label]) =>
      step76.includes(`${fmt(gateChecks(label))} ${label.replace("step", "Step ")}`))
    && step76.includes(`${ownChecks} Step 76`)
    && step76.includes("2,703 interface keys")
    && step76.includes("Bundle about 386,400 bytes gzipped")
    && step76.includes("headroom at least 6,000 under the 392,537 bound")
    && step76.includes("Register 21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY")
    && step76.includes("actions 51")
    && step76.includes(`${malformedRejected} malformed`)
    && step76.includes("259 buttons")
    && !step76.includes("STEP76_"),
  JSON.stringify({ combinedTotal, subTotal, i18nKeys, bundle, malformedRejected }));
check("step 76 title translated in Simplified Chinese dictionary",
  loadZh(root).map.get("Step 76 full rerun and worst-area pass") === "第 76 步完整复跑与最弱项改进");

console.log(JSON.stringify({
  checks,
  failures,
  subGates: Object.fromEntries(gates.map(([label]) => [label, gateChecks(label)])),
  subTotal,
  ownChecks,
  combinedTotal,
  i18nKeys,
  bundle,
  bundleRaw,
  bundleGzip,
  serverBytes,
  controls: step42raw?.controls ?? null,
  marks: results.step75?.parsed?.raw?.marks ?? null,
  actions: actionNames.length,
  malformedRejected,
  phone: Object.fromEntries(Object.entries(phone).map(([lang, p]) => [lang, {
    console: p.console,
    overflow: Object.fromEntries(Object.entries(p.surfaces).map(([k, v]) => [k, v.overflowX])),
    h1: Object.fromEntries(Object.entries(p.surfaces).map(([k, v]) => [k, v.h1])),
  }])),
  durationMs: Date.now() - startedAt,
}, null, 2));
if (checks !== ownChecks) {
  console.log(`FAIL own check count drifted: counted ${checks}, documented ${ownChecks}`);
  process.exitCode = 1;
}
if (failures.length) process.exitCode = 1;
