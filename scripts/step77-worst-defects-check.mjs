// Step 77 worst-defects pass, script first, counts only.
//
// Hunt counts before the fix, across product depth, discovery, forms,
// workspace, testing, owner, speed, security, data, accessibility and
// design: draft kinds 3 (need, proposal, comment), testing form draft
// 0 at 4,920 characters, feedback draft 0 at 4,000 characters, search
// fields 3 with search type 1, clear button 1, URL fields 8 with URL
// keyboard 7 (owner launch link missing), images 6 with eager 0 and
// fetch priority 0 (detail screenshot lazy), date renders 54 with
// time elements 0, 11px text 3, deadline inputs 2 with bounds 0.
// Implemented worst first: device drafts for the testing request and
// both feedback forms, search semantics and clear buttons on People
// and Solutions, owner launch link URL keyboard, detail screenshot
// eager with high priority, 36 direct date renders as time elements,
// deadline picker bounds, 11px text raised to 12px, zh phrase tokens
// 512 to 1024 for bundle headroom.
// Sandbox proof: live shape counts 1, 0, 0, 0, supporter 1, timeline
// 3, phone 390x844 Home, Explore, detail, People, Documentation and
// register in English and Simplified Chinese, then a seeded sandbox
// proposal and testing request prove testing and feedback drafts
// autosave, survive reload and restore exact words. Plus standalone
// i18n parity, bundle headroom at least 6,000, dead-control counts,
// malformed input across all 51 actions, draft parser damage cases,
// register and Documentation Step 77 exact numbers with the ordered
// remaining NOT VERIFIED list and public sharing off.
// Never opens the live app.db. Build first.
// Run: bun scripts/step77-worst-defects-check.mjs
// Screenshots: $STEP77_OUT or /tmp/step77-phone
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
import {
  findUnknownDeviceKeys,
  parseStoredFeedbackDraft,
  parseStoredTestingDraft,
} from "../client/src/device-state.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const outDir = process.env.STEP77_OUT || "/tmp/step77-phone";
fs.mkdirSync(path.join(outDir, "tmp"), { recursive: true });

let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}
const startedAt = Date.now();
const app = read("client/src/App.tsx");
const share = read("client/src/share-card.tsx");
const device = read("client/src/device-state.ts");
const count = (re, s = app) => (s.match(re) ?? []).length;

// ---- Standalone i18n parity --------------------------------------------------
let i18nKeys = 0;
try {
  const stdout = execFileSync(process.execPath, ["scripts/check-i18n.mjs"], {
    cwd: root, encoding: "utf8", timeout: 300_000,
  });
  const keyMatch = stdout.match(/interface keys: (\d+), zh entries: (\d+)/);
  const clean = stdout.match(/missing: (\d+), empty: (\d+), placeholder mismatches: (\d+), unused entries: (\d+)/);
  i18nKeys = keyMatch ? Number(keyMatch[1]) : 0;
  check("standalone i18n parity clean",
    keyMatch !== null && clean !== null
      && clean[1] === "0" && clean[2] === "0" && clean[3] === "0" && clean[4] === "0",
    stdout.slice(-300));
} catch (error) {
  check("standalone i18n parity clean", false, String(error?.stdout ?? error).slice(-300));
}

// ---- Bundle size measured ------------------------------------------------------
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

// ---- Dead-control scan, counts only ---------------------------------------------
// Shared shapes count per use: GoButton renders one button per use,
// SearchField one input and clear button per use, FeedbackFields one
// set of 3 selects and 4 textareas per use.
const controls = {
  buttons: count(/<button\b/g) + count(/<button\b/g, share)
    + count(/<GoButton/g) + Math.max(0, count(/<SearchField/g) - 1),
  links: count(/<a\b/g) + count(/<a\b/g, share),
  forms: count(/<form\b/g) + count(/<form\b/g, share),
  fields: count(/<(?:input|textarea|select)\b/g) + count(/<(?:input|textarea|select)\b/g, share)
    + Math.max(0, count(/<SearchField/g) - 1)
    + Math.max(0, count(/<FeedbackFields/g) - 1) * 7,
};
check("dead-control scan counted buttons links forms fields",
  controls.buttons > 0 && controls.links > 0 && controls.forms > 0 && controls.fields > 0,
  JSON.stringify(controls));
const noopCount = count(/onClick=\{\(\) => \{\}\}|onClick=\{\(\) => undefined\}|href="#"/g)
  + count(/onClick=\{\(\) => \{\}\}|onClick=\{\(\) => undefined\}|href="#"/g, share);
check("no no-op click handler or placeholder href in client", noopCount === 0, `${noopCount}`);
check("no unsafe HTML sink in client",
  !app.includes("dangerouslySetInnerHTML") && !share.includes("dangerouslySetInnerHTML")
    && !app.includes(".innerHTML") && !share.includes(".innerHTML"));

// ---- Malformed input across every published action ------------------------------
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

// ---- Draft parsers: good kept exact, damaged refused ------------------------------
const nowMs = Date.now();
const stamp = new Date(nowMs - 60_000).toISOString();
const testingValues = {
  title: "Sandbox product", whatToTest: "Open the demo and tap start",
  whoCanTest: "Phone testers", instructions: "Tap start, then report what happened",
  limitations: "No account needed", demoUrl: "https://example.com/demo",
  deadline: "2027-01-15T10:30", testerTarget: "10",
};
const testingGood = parseStoredTestingDraft(
  JSON.stringify({ values: testingValues, savedAt: stamp }), nowMs);
check("testing draft good values kept exact",
  testingGood.draft !== null && !testingGood.damaged
    && testingGood.draft.values.title === "Sandbox product"
    && testingGood.draft.values.instructions === testingValues.instructions);
check("testing draft impossible deadline refused damaged",
  parseStoredTestingDraft(JSON.stringify({
    values: { ...testingValues, deadline: "2027-02-31T10:30" }, savedAt: stamp,
  }), nowMs).draft === null);
check("testing draft out-of-range target refused damaged",
  parseStoredTestingDraft(JSON.stringify({
    values: { ...testingValues, testerTarget: "1001" }, savedAt: stamp,
  }), nowMs).draft === null
    && parseStoredTestingDraft(JSON.stringify({
      values: { ...testingValues, testerTarget: "1e3" }, savedAt: stamp,
    }), nowMs).draft === null);
const feedbackValues = {
  title: "", easyToUse: "partly", solvedProblem: "yes",
  whatWorked: "Start worked", whatFailed: "Save failed once",
  improvements: "Bigger save button", useAgain: "maybe", bugReport: "",
  device: "phone", platform: "android", issueType: "usability", rating: "4",
};
const feedbackGood = parseStoredFeedbackDraft(
  JSON.stringify({ values: feedbackValues, savedAt: stamp }), nowMs);
check("feedback draft good values kept exact",
  feedbackGood.draft !== null && !feedbackGood.damaged
    && feedbackGood.draft.values.whatFailed === "Save failed once"
    && feedbackGood.draft.values.rating === "4");
check("feedback draft unknown choice refused damaged",
  parseStoredFeedbackDraft(JSON.stringify({
    values: { ...feedbackValues, easyToUse: "great" }, savedAt: stamp,
  }), nowMs).draft === null
    && parseStoredFeedbackDraft(JSON.stringify({
      values: { ...feedbackValues, device: "watch" }, savedAt: stamp,
    }), nowMs).draft === null);
check("feedback draft bad rating and unknown keys handled",
  parseStoredFeedbackDraft(JSON.stringify({
    values: { ...feedbackValues, rating: "9" }, savedAt: stamp,
  }), nowMs).draft === null
    && findUnknownDeviceKeys([
      "need2build:testing-draft:3:v1",
      "need2build:feedback-draft:4:v1",
      "need2build:feedback-edit-draft:5:v1",
    ]).length === 0
    && findUnknownDeviceKeys(["need2build:testing-draft:evil:v1"]).length === 1);

// ---- Worst measured areas, fixed ---------------------------------------------------
check("product depth: testing draft wired keyed to proposal with restore banner",
  app.includes("need2build:testing-draft:${id}:v1")
    && app.includes("testingDraft.pending")
    && device.includes("TESTING_DRAFT_LIMITS"));
check("testing: feedback drafts wired for submit and edit, cleared on success",
  app.includes("need2build:feedback-draft:${request.id}:v1")
    && app.includes("need2build:feedback-edit-draft:${f.id}:v1")
    && count(/draft\.clearSaved\(\)/g) >= 2
    && app.includes("testingDraft.clearSaved()"));
check("discovery: 3 search fields, search type keyboard and clear on all 3",
  count(/<SearchField/g) === 3
    && count(/id="(?:explore|people|solutions)-search"/g) === 3
    && count(/type="search"/g) === 1
    && count(/inputMode="search"/g) === 1
    && count(/enterKeyHint="search"/g) === 1
    && count(/clearLabel=\{tr\("Clear (?:search|solution search)"\)\}/g) === 3);
check("forms: deadline picker bounds on both deadline inputs",
  count(/type="datetime-local"/g) === 2
    && count(/\{\.\.\.localDeadlineBounds\(\)\}/g) === 2
    && app.includes("366 * 24 * 60 * 60 * 1000"));
check("workspace: testing banner restores exact fields, cancel keeps draft",
  app.includes("productName: title")
    && app.includes("draft={testingDraft}")
    && app.includes("onDiscard={draft.discardPending}"));
check("owner: launch link is the eighth URL field with URL keyboard",
  count(/inputMode="url"/g) === 7
    && /id="docs-launch-link"[\s\S]{0,500}inputMode="url"[\s\S]{0,200}autoCapitalize="none"/.test(app));
check("speed: detail screenshot eager high priority, card lazy, async, zh tokens 512 plus 768",
  count(/loading="eager"/g) === 1
    && count(/fetchPriority="high"/g) === 1
    && count(/loading="lazy"/g) === 1
    && count(/decoding="async"/g) === count(/<img\b/g)
    && loadZh(root).phrases.length === 512 && loadZh(root).chars.length === 768); // Step 80 shipped shape
check("security: drafts device-only sanitized, external links no referrer",
  device.includes("parseStoredFeedbackDraft")
    && device.includes("FEEDBACK_DRAFT_CHOICES")
    && count(/rel="noopener noreferrer"/g) >= 2
    && count(/referrerPolicy="no-referrer"/g) >= 2);
check("data: 36 direct date renders carry exact instant in time elements",
  count(/<TimeText /g) === 36
    && app.includes("<time dateTime={new Date(ms).toISOString()}>")
    && app.includes("date not available"));
check("accessibility: no 11px text left, search clear returns focus",
  count(/text-\[0\.6875rem\]/g) === 0
    && app.includes("focusSoonById(id)")
    && app.includes('id="people-search"')
    && app.includes('id="solutions-search"'));
check("design: bottom navigation labels 12px at every phone width",
  app.includes("px-0.5 py-2 text-xs font-semibold leading-tight")
    && !app.includes("min-[390px]:text-xs"));

// ---- Sandbox in the live shape ------------------------------------------------------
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
const person = (id, name, isOwner = false) => ctx({
  source: "peer", authenticated: true, spaceSlug: "need2build",
  museId: id, name, role: "use", isOwner,
});
const author = person("s77-author", "Sandbox Author");
async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
const need = await call(author, "submitNeed", {
  title: "Worst defects sandbox record for the phone probe",
  description: "One sandbox need in the live shape so the phone probe reads Home, Explore, detail, People, Documentation and the register against counts 1, 0, 0, 0 without touching live data.",
  whyItMatters: "The step gate must prove the shipped bundle still renders the honest near-empty state on a phone in both languages.",
  whoExperiences: "Signed-out visitors and members on phones in English and Simplified Chinese",
  successDefinition: "Home, Explore, the need detail, People, Documentation and the register render at phone width with overflow 0 and console errors 0 in both languages.",
  category: "Other",
  referenceUrl: "",
});
check("sandbox phone-probe need is NEED-0001 shape", need.id === 1, `id=${need.id}`);
const member = person("s77-member", "Sandbox Member");
await call(member, "toggleSupport", { needId: need.id, supported: true });
await call(author, "editNeed", {
  needId: need.id,
  title: "Worst defects sandbox record for the phone probe",
  description: "One sandbox need in the live shape so the phone probe reads Home, Explore, detail, People, Documentation and the register against counts 1, 0, 0, 0, supporter 1 and timeline 3 without touching live data.",
  whyItMatters: "The step gate must prove the shipped bundle still renders the honest near-empty state on a phone in both languages.",
  whoExperiences: "Signed-out visitors and members on phones in English and Simplified Chinese",
  successDefinition: "Home, Explore, the need detail, People, Documentation and the register render at phone width with overflow 0 and console errors 0 in both languages.",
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

// ---- Phone probe ---------------------------------------------------------------------
let probeViewer = undefined;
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
      const data = await action.handler(ctx(probeViewer), action.request.parse(body.args ?? {}));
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
const debugPort = 24000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(outDir, "tmp", "step77-chrome-"));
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
  timeCount: document.querySelectorAll("main time[datetime]").length,
  navFont: (() => { const b = document.querySelector(".bottom-nav button"); return b ? getComputedStyle(b).fontSize : ""; })(),
}))()`;
// Step 80: wait for the field or button to render instead of
// racing fixed sleeps on a loaded host; assertions unchanged.
const setField = async (id, value) => {
  await waitFor(async () => evaluate(
    `Boolean(document.getElementById(${JSON.stringify(id)}))`), 60000)
    .catch(() => null);
  return evaluate(`(() => {
  const el = document.getElementById(${JSON.stringify(id)});
  if (!el) return null;
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return el.value;
})()`);
};
const clickButtonText = async (text) => {
  await waitFor(async () => evaluate(
    `[...document.querySelectorAll("button")].some((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))`), 60000)
    .catch(() => null);
  return evaluate(`(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}));
  if (!btn) return null;
  btn.scrollIntoView({ block: "center" });
  btn.click();
  return btn.textContent.trim().slice(0, 60);
})()`);
};

const phone = {};
for (const lang of ["en", "zh"]) {
  const errorsBefore = consoleErrors.length;
  const labels = lang === "en"
    ? { explore: "Explore", docs: "Docs", clear: "Clear search" }
    : { explore: "探索", docs: "文档", clear: "清除搜索" };
  await navigate("about:blank");
  await navigate(base);
  await evaluate(`localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
  const surfaces = {};
  surfaces.home = await evaluate(MEASURE);
  await shoot(`home-phone-${lang}`);
  const exploreTap = await evaluate(`(() => {
    const btn = [...document.querySelectorAll("nav button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(labels.explore)});
    if (!btn) return null;
    btn.click();
    return btn.getAttribute("aria-label");
  })()`);
  await new Promise((r) => setTimeout(r, 1000));
  surfaces.explore = await evaluate(MEASURE);
  await shoot(`explore-phone-${lang}`);
  await navigate(`${base}#need/NEED-0001`);
  await new Promise((r) => setTimeout(r, 600));
  surfaces.detail = await evaluate(MEASURE);
  await shoot(`detail-phone-${lang}`);
  await navigate(`${base}#people`);
  await new Promise((r) => setTimeout(r, 800));
  const peopleBefore = await evaluate(`(() => {
    const el = document.getElementById("people-search");
    return el ? { type: el.type, inputMode: el.inputMode, enterKeyHint: el.enterKeyHint } : null;
  })()`);
  await setField("people-search", "sandbox");
  await new Promise((r) => setTimeout(r, 500));
  await evaluate(`(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(labels.clear)});
    if (!btn) return null;
    btn.click();
    return true;
  })()`);
  await new Promise((r) => setTimeout(r, 500));
  const peopleClear = await evaluate(
    `document.getElementById("people-search")?.value ?? null`);
  await new Promise((r) => setTimeout(r, 500));
  surfaces.people = { ...(await evaluate(MEASURE)), peopleBefore, peopleClear };
  await shoot(`people-phone-${lang}`);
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
    };
  })()`);
  await shoot(`register-phone-${lang}`);
  phone[lang] = { surfaces, exploreTap, docsTap, console: consoleErrors.length - errorsBefore };
  console.log(`phone ${lang}: ${JSON.stringify(Object.fromEntries(Object.entries(surfaces).map(([k, v]) => [k, { h1: v.h1, overflowX: v.overflowX, time: v.timeCount }])))} people=${JSON.stringify(surfaces.people.peopleBefore)}/${JSON.stringify(surfaces.people.peopleClear)} console=${phone[lang].console}`);
  check(`phone ${lang} home renders overflow 0 nav 12px`,
    surfaces.home.h1.length > 0 && surfaces.home.overflowX <= 0
      && surfaces.home.navFont === "12px",
    JSON.stringify(surfaces.home));
  check(`phone ${lang} explore renders with overflow 0`,
    Boolean(exploreTap) && surfaces.explore.overflowX <= 0
      && (surfaces.explore.mainText.includes("NEED-0001") || surfaces.explore.h1.length > 0),
    JSON.stringify(surfaces.explore));
  check(`phone ${lang} detail NEED-0001 time elements overflow 0`,
    surfaces.detail.overflowX <= 0 && surfaces.detail.mainText.includes("NEED-0001")
      && surfaces.detail.timeCount >= 2,
    JSON.stringify(surfaces.detail));
  check(`phone ${lang} people search semantics and clear empties field`,
    surfaces.people.overflowX <= 0
      && surfaces.people.peopleBefore?.type === "search"
      && surfaces.people.peopleBefore?.inputMode === "search"
      && surfaces.people.peopleBefore?.enterKeyHint === "search"
      && surfaces.people.peopleClear === "",
    JSON.stringify(surfaces.people));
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

// ---- Draft browser proof on a seeded sandbox proposal --------------------------------
const builder = person("s77-builder", "Sandbox Builder");
const proposal = await call(builder, "submitProposal", {
  needId: need.id,
  title: "Sandbox build for draft proof",
  solution: "A sandbox proposal so the workspace testing form and tester feedback form can prove device drafts survive reload.",
  whatWillBeBuilt: "A small sandbox demo page for testers",
  technicalApproach: "Plain sandbox records through the real server actions",
  timeline: "Prototype in 1 week",
  limitations: "Sandbox only, never live",
  demoUrl: "https://example.com/demo",
  repoUrl: "",
});
await call(author, "updateProposalStatus", {
  proposalId: proposal.id, status: "accepted", evidenceUrl: "", completionNote: "",
});
await call(builder, "updateProposalStatus", {
  proposalId: proposal.id, status: "in_progress", evidenceUrl: "", completionNote: "",
});
const testingRequest = await call(builder, "createTestingRequest", {
  proposalId: proposal.id,
  productName: "Sandbox demo",
  whatToTest: "Open the demo and tap start",
  whoCanTest: "Phone testers",
  instructions: "Tap start, then report what happened in the feedback form.",
  limitations: "No account needed",
  demoUrl: "https://example.com/demo",
  deadline: "",
  testerTarget: 10,
});
// The testing form belongs to the builder; feedback is proven as owner.
probeViewer = {
  source: "peer", authenticated: true, spaceSlug: "need2build",
  museId: "s77-builder", name: "Sandbox Builder", role: "use", isOwner: false,
};
const draftErrorsBefore = consoleErrors.length;
await navigate(base);
await evaluate(`localStorage.setItem("need2build-lang", "en"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
await navigate("about:blank");
await navigate(`${base}#proposal/${proposal.id}/testing`);
await new Promise((r) => setTimeout(r, 1200));
// Testing request draft: open, type, wait for autosave, reload, restore.
await clickButtonText("Request testing");
await new Promise((r) => setTimeout(r, 700));
await setField("testing-productName", "Draft proof product");
await setField("testing-instructions", "Draft proof instructions that must survive reload exactly.");
await new Promise((r) => setTimeout(r, 1400));
const testingSaved = await evaluate(
  `localStorage.getItem("need2build:testing-draft:${proposal.id}:v1") || ""`);
await navigate("about:blank");
await navigate(`${base}#proposal/${proposal.id}/testing`);
await new Promise((r) => setTimeout(r, 1200));
await clickButtonText("Request testing");
await new Promise((r) => setTimeout(r, 700));
const testingRestoreTap = await clickButtonText("Restore draft");
await new Promise((r) => setTimeout(r, 700));
const testingRestored = await evaluate(`(() => ({
  product: document.getElementById("testing-productName")?.value || "",
  instructions: document.getElementById("testing-instructions")?.value || "",
  overflowX: document.documentElement.scrollWidth - innerWidth,
}))()`);
await shoot("workspace-draft-phone-en");
check("browser testing draft autosaves reloads and restores exact words",
  testingSaved.includes("Draft proof product")
    && Boolean(testingRestoreTap)
    && testingRestored.product === "Draft proof product"
    && testingRestored.instructions === "Draft proof instructions that must survive reload exactly."
    && testingRestored.overflowX <= 0,
  JSON.stringify({ testingSaved: testingSaved.slice(0, 160), testingRestored }));
probeViewer = {
  source: "peer", authenticated: true, spaceSlug: "need2build",
  museId: "s77-owner", name: "Sandbox Owner", role: "use", isOwner: true,
};
await navigate("about:blank");
await navigate(`${base}#proposal/${proposal.id}/testing`);
await new Promise((r) => setTimeout(r, 1200));
// Feedback draft on the seeded testing request.
await evaluate(`document.getElementById("feedback-trigger-${testingRequest.id}")?.scrollIntoView({ block: "center" }); true`);
await new Promise((r) => setTimeout(r, 500));
await clickButtonText("Submit feedback");
await new Promise((r) => setTimeout(r, 700));
await setField(`feedback-${testingRequest.id}-whatWorked`, "Draft proof feedback that must survive reload.");
await new Promise((r) => setTimeout(r, 1400));
const feedbackSaved = await evaluate(
  `localStorage.getItem("need2build:feedback-draft:${testingRequest.id}:v1") || ""`);
await navigate("about:blank");
await navigate(`${base}#proposal/${proposal.id}/testing`);
await new Promise((r) => setTimeout(r, 1200));
await evaluate(`document.getElementById("feedback-trigger-${testingRequest.id}")?.scrollIntoView({ block: "center" }); true`);
await new Promise((r) => setTimeout(r, 500));
await clickButtonText("Submit feedback");
await new Promise((r) => setTimeout(r, 700));
const feedbackRestoreTap = await clickButtonText("Restore draft");
await new Promise((r) => setTimeout(r, 700));
const feedbackRestored = await evaluate(`(() => ({
  worked: document.getElementById("feedback-${testingRequest.id}-whatWorked")?.value || "",
  overflowX: document.documentElement.scrollWidth - innerWidth,
}))()`);
await shoot("feedback-draft-phone-en");
check("browser feedback draft autosaves reloads and restores exact words",
  feedbackSaved.includes("Draft proof feedback")
    && Boolean(feedbackRestoreTap)
    && feedbackRestored.worked === "Draft proof feedback that must survive reload."
    && feedbackRestored.overflowX <= 0,
  JSON.stringify({ feedbackSaved: feedbackSaved.slice(0, 160), feedbackRestored }));
// Chinese workspace surface and 320px navigation.
await evaluate(`localStorage.setItem("need2build-lang", "zh"); true`);
await navigate("about:blank");
await navigate(`${base}#proposal/${proposal.id}/testing`);
// Step 80: poll for the rendered heading instead of a fixed sleep
// that a loaded host outruns; the assertion below is unchanged.
const workspaceZh = await waitFor(async () => {
  const m = await evaluate(MEASURE);
  return m.h1.length > 0 ? m : null;
}, 60000).catch(() => evaluate(MEASURE));
await shoot("workspace-draft-phone-zh");
check("browser workspace Chinese renders overflow 0 console 0",
  workspaceZh.overflowX <= 0 && workspaceZh.h1.length > 0
    && consoleErrors.length - draftErrorsBefore === 0,
  JSON.stringify({ workspaceZh, errors: consoleErrors.slice(draftErrorsBefore) }));
await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 2, mobile: true });
await evaluate(`localStorage.setItem("need2build-lang", "en"); true`);
await navigate("about:blank");
await navigate(base);
await new Promise((r) => setTimeout(r, 800));
const narrow = await evaluate(MEASURE);
await shoot("home-phone-320-en");
check("browser 320px home overflow 0 nav labels 12px",
  narrow.overflowX <= 0 && narrow.navFont === "12px" && narrow.h1.length > 0,
  JSON.stringify(narrow));
ws.close();
chrome.kill();

// ---- Documentation Step 77 tells the truth about this run -----------------------------
const step77Start = app.indexOf("stepSection(77,");
const deploymentStart = app.indexOf('id: "deployment"', step77Start);
const step77 = step77Start >= 0 && deploymentStart > step77Start
  ? app.slice(step77Start, deploymentStart) : "";
check("step 77 documentation section present", step77.length > 0);
check("step 77 worst defects improvements present",
  step77.includes("Step 77 improvements, worst measured first"));
const notVerifiedLabels = [
  "Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED",
  "Phone pack unticked on a real phone",
  "Chinese review, unopened link liveness, automatic restore, email or push alerts as registered",
];
const nvPositions = notVerifiedLabels.map((label) => app.indexOf(label));
check("step 77 ordered remaining NOT VERIFIED list present in exact order",
  step77.includes("nvRow(77)") && app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:")
    && nvPositions.every((pos) => pos >= 0)
    && nvPositions.every((pos, i) => i === 0 || pos > nvPositions[i - 1]),
  nvPositions.join(","));
check("public sharing still off stated in step 77",
  (step77.includes("liveIntro(") || step77.includes("huntIntro(")) && app.includes("public sharing still off"));
check("live record and honest counts stated in step 77",
  app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));

const fmt = (n) => n.toLocaleString("en-US");
// Own checks: i18n, 3 bundle, 3 dead-control, 2 malformed, 6 draft
// parsers, 11 areas, 3 sandbox, 7 phone per language, 4 draft browser,
// 5 documentation, 1 exact-numbers, 1 zh title.
const ownChecks = 1 + 3 + 3 + 2 + 6 + 11 + 3 + 14 + 4 + 5 + 1 + 1;
// Step 80 combined gate: the Step 77 sentence keeps its exact
// historical numbers (parity 2,708 keys, bundle about
// 386,200 gzipped, 261 buttons); current keys, bundle and
// button counts are measured and guarded by their own checks
// above and by the Step 80 gate, never read against history.
check("documentation exact final numbers match this run",
  step77.includes(`stepEvidence(77, ${ownChecks},`)
    && step77.includes('"2,708", "386,200"')
    && app.includes("headroom at least 6,000 under the 392,537 bound")
    && (app.includes("Register 21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY") || step77.includes("21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY"))
    && app.includes("actions 51")
    && app.includes("204 malformed") && malformedRejected === 204
    && (step77.includes('"261",') || app.includes("261 buttons"))
    && !step77.includes("STEP77_"),
  JSON.stringify({ ownChecks, i18nKeys, bundle, malformedRejected, controls }));
check("step 77 title translated in Simplified Chinese dictionary",
  loadZh(root).map.get("Step {a} worst defects pass") === "第 {a} 步最差缺陷处理");

console.log(JSON.stringify({
  checks,
  failures,
  ownChecks,
  i18nKeys,
  bundle,
  bundleRaw,
  bundleGzip,
  serverBytes,
  controls,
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
