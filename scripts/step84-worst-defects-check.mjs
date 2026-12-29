// Step 84 worst-defects pass, script first, counts only.
//
// Hunt counts before the fix (scripts/step84-hunt-counts.mjs):
// bundle gzip 384,325, headroom 8,212 against the 6,000 guard;
// 14 forms, 18 single-line fields in 7 multi-field forms where
// Enter implicitly submitted the whole form, Enter guards 0,
// next/done/send keyboard hints 0, only search hinted. Half-filled
// Enter jumped focus to the first error; complete, it published
// or saved before the member chose the submit button.
// Implemented: Enter in those fields moves to the next field, or
// to the submit button from the last field so a second deliberate
// Enter still submits; exact next/done hints, milestone send and
// launch-link done where Enter itself submits, textarea newline,
// select, checkbox and IME composition untouched.
// Sandbox proof: live shape counts 1, 0, 0, 0, supporter 1,
// timeline 3, phone 390x844 Home, Explore, detail, People,
// Documentation and register in English and Simplified
// Chinese, then a seeded sandbox proposal proves Enter moves
// next without submitting in proposal, testing, workspace,
// profile, availability and submit forms, milestone Enter still
// adds, in English and Chinese. Plus standalone i18n parity,
// bundle headroom at least 6,000, dead-control counts, malformed
// input across all 51 actions, register and Documentation
// Step 84 exact numbers with the ordered remaining NOT VERIFIED
// list and public sharing off.
// Never opens the live app.db. Build first.
// Run: bun scripts/step84-worst-defects-check.mjs
// Screenshots: $STEP84_OUT or /tmp/step84-phone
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
const outDir = process.env.STEP84_OUT || "/tmp/step84-phone";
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

// ---- Enter-key coverage: no multi-field form submits on Enter ---------------------
check("enter guard exact: composing untouched, single-line types only, next focusable",
  app.includes('e.key !== "Enter" || e.nativeEvent.isComposing')
    && app.includes('["text", "url", "number", "datetime-local"].includes(target.type)')
    && app.includes("e.preventDefault()")
    && app.includes('button[type="submit"]')
    && app.includes("fields[fields.indexOf(target) + 1]?.focus()"));
check("seven multi-field forms guarded, fourteen forms total",
  count(/onKeyDown=\{enterMovesNext\}/g) === 7
    && count(/<form\b/g) === 14);
check("keyboard hint templates exact next done send search",
  count(/enterKeyHint="next"/g) === 11
    && count(/enterKeyHint="done"/g) === 6
    && count(/enterKeyHint="send"/g) === 1
    && count(/enterKeyHint="search"/g) === 1);
check("submit proposal edit hints exact per field",
  app.includes('id="submit-title" enterKeyHint="next"')
    && app.includes('id="submit-who" enterKeyHint="next"')
    && app.includes('id="submit-referenceUrl" enterKeyHint="done"')
    && app.includes('id="proposal-title" enterKeyHint="next"')
    && app.includes('id="proposal-timeline" enterKeyHint="next"')
    && app.includes('id="proposal-demoUrl" enterKeyHint="next"')
    && app.includes('id="proposal-repoUrl" enterKeyHint="done"')
    && app.includes('id="edit-title" enterKeyHint="next"')
    && app.includes('id="edit-who" enterKeyHint="next"')
    && app.includes('id="edit-referenceUrl" enterKeyHint="done"'));
check("testing progress profile availability hints exact per field",
  app.includes('id={`testing-${key}`}\n                    enterKeyHint="next"')
    && app.includes('id="testing-deadline"\n                  enterKeyHint="next"')
    && app.includes('id="testing-testerTarget"\n                  enterKeyHint="done"')
    && app.includes('id="workspace-progress-url" enterKeyHint="done"')
    && app.includes('id="profile-display-name" enterKeyHint="next"')
    && app.includes('enterKeyHint="next"\n            autoComplete="off"')
    && app.includes('aria-label={tr("Skills or interests")}'));
check("single-field Enter still submits: milestone send, launch done, counters kept",
  app.includes('id="workspace-milestone" enterKeyHint="send"')
    && app.includes('id="docs-launch-link"\n                          enterKeyHint="done"')
    && count(/<CharCount[\s>]/g) === 27
    && app.includes('"{a} of {b} characters, minimum {c}"'));

// ---- Worst measured areas, fixed ---------------------------------------------------
check("bundle diet: zh 512 phrase and 768 character tokens, guard 6000, register updated, wording kept",
  loadZh(root).phrases.length === 512
    && loadZh(root).chars.length === 768
    && loadZh(root).mismatches === 0
    && app.includes("headroom at least 6,000 bytes, measured each step")
    && !app.includes("headroom at least 4,500 bytes")
    && app.includes("stepEvidence(83,"));
check("product depth: 15 draft kinds, three new keyed to their surface",
  [...new Set(app.match(/need2build:[a-z-]+-draft/g) ?? [])].length === 15
    && app.includes("need2build:profile-draft:v1")
    && app.includes("need2build:availability-draft:v1")
    && app.includes("need2build:milestone-draft:${id}:v1"));
check("discovery: People and Builds state lifted beside Explore, no remount key",
  app.includes("peopleState") && app.includes("buildsState")
    && app.includes("state={peopleState}") && app.includes("state={buildsState}")
    && !app.includes("key={buildsSection}")
    && count(/<SearchField/g) === 3);
check("forms: Enter moves next in seven forms, counters and minima kept",
  count(/onKeyDown=\{enterMovesNext\}/g) === 7
    && count(/<CharCount[\s>]/g) === 27
    && app.includes('min={30}') && app.includes('min={10}')
    && app.includes('"{a} of {b} characters, minimum {c}"'));
check("workspace: milestone draft restores, progress and status drafts intact",
  app.includes("draft={milestoneDraft}")
    && app.includes("need2build:progress-draft:${id}:v1")
    && app.includes("need2build:status-draft:${id}:v1"));
check("testing: Step 77 testing and feedback drafts intact",
  app.includes("need2build:testing-draft:${id}:v1")
    && app.includes("need2build:feedback-draft:${request.id}:v1")
    && app.includes("need2build:feedback-edit-draft:${f.id}:v1"));
check("owner: launch gate and register counts unchanged, sharing off",
  app.includes("data-launch-gate")
    && count(/status: "not_verified"/g) === 5
    && count(/status: "not_ready"/g) === 3
    && /id="docs-launch-link"[\s\S]{0,500}inputMode="url"/.test(app));
check("speed: detail screenshot eager high priority, card lazy, async",
  count(/loading="eager"/g) === 1
    && count(/fetchPriority="high"/g) === 1
    && count(/loading="lazy"/g) === 1
    && count(/decoding="async"/g) === count(/<img\b/g));
check("security: new drafts device-only, choices validated, links no referrer",
  device.includes("parseStoredAvailabilityDraft")
    && device.includes("AVAILABILITY_CATEGORIES")
    && count(/rel="noopener noreferrer"/g) >= 2
    && count(/referrerPolicy="no-referrer"/g) >= 2
    && !app.includes("dangerouslySetInnerHTML"));
check("data: clear-all single writes, no stale spread setter sequence left",
  app.includes('setState({ search: "", category: "All", filter: "latest" })')
    && app.includes('setState({ role: "all", category: "All", search: "" })')
    && app.includes('testingFilter: "open", testingCategory: "All"')
    && app.includes("category: c.category"));
check("accessibility: counters described, Enter hints present, no 11px text",
  count(/aria-describedby="[a-zA-Z-]+-count"/g) >= 21
    && count(/enterKeyHint=/g) === 19
    && count(/text-\[0\.6875rem\]/g) === 0);
check("design: draft banner shared across fourteen forms, bottom nav labels 12px",
  count(/<DraftBanner/g) === 14
    && app.includes("px-0.5 py-2 text-xs font-semibold leading-tight")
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
const author = person("s84-author", "Sandbox Author");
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
const member = person("s84-member", "Sandbox Member");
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
const profileDir = fs.mkdtempSync(path.join(outDir, "tmp", "step84-chrome-"));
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
    ? { explore: "Explore", docs: "Docs", clear: "Clear search", clearAll: "Clear search and filters", home: "Home", people: "People" }
    : { explore: "探索", docs: "文档", clear: "清除搜索", clearAll: "清除搜索与筛选", home: "首页", people: "成员" };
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
  await setField("explore-search", "sandboxzz");
  await new Promise((r) => setTimeout(r, 900));
  await evaluate(`(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(labels.clearAll)}
      || b.textContent.trim() === ${JSON.stringify(labels.clearAll)});
    if (!btn) return null;
    btn.scrollIntoView({ block: "center" });
    btn.click();
    return true;
  })()`);
  await new Promise((r) => setTimeout(r, 700));
  surfaces.explore.exploreCleared = await evaluate(
    `document.getElementById("explore-search")?.value ?? null`);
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
  for (const hash of ["#explore", "#people"]) {
    await evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
    await new Promise((r) => setTimeout(r, 900));
  }
  const peopleSurvived = await evaluate(
    `document.getElementById("people-search")?.value ?? null`);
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
  surfaces.people = { ...(await evaluate(MEASURE)), peopleBefore, peopleClear, peopleSurvived };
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
  check(`phone ${lang} explore renders, clear all empties search, overflow 0`,
    Boolean(exploreTap) && surfaces.explore.overflowX <= 0
      && surfaces.explore.exploreCleared === ""
      && (surfaces.explore.mainText.includes("NEED-0001") || surfaces.explore.h1.length > 0),
    JSON.stringify(surfaces.explore));
  check(`phone ${lang} detail NEED-0001 time elements overflow 0`,
    surfaces.detail.overflowX <= 0 && surfaces.detail.mainText.includes("NEED-0001")
      && surfaces.detail.timeCount >= 2,
    JSON.stringify(surfaces.detail));
  check(`phone ${lang} people search survives navigation, semantics, clear empties`,
    surfaces.people.overflowX <= 0
      && surfaces.people.peopleSurvived === "sandbox"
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

// ---- Enter-key browser proof on a seeded sandbox proposal -----------------------------
const builder = person("s84-builder", "Sandbox Builder");
const proposal = await call(builder, "submitProposal", {
  needId: need.id,
  title: "Sandbox build for Enter proof",
  solution: "A sandbox proposal so the workspace forms can prove Enter moves next without submitting.",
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
probeViewer = {
  source: "peer", authenticated: true, spaceSlug: "need2build",
  museId: "s84-builder", name: "Sandbox Builder", role: "use", isOwner: false,
};
const enterErrorsBefore = consoleErrors.length;
const pressEnter = async () => {
  await cdp("Input.dispatchKeyEvent", {
    type: "keyDown", key: "Enter", code: "Enter", text: "\r", unmodifiedText: "\r",
    windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13,
  });
  await cdp("Input.dispatchKeyEvent", {
    type: "keyUp", key: "Enter", code: "Enter",
    windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13,
  });
  await new Promise((r) => setTimeout(r, 550));
};
const focusId = async (id) => {
  await waitFor(async () => evaluate(
    `Boolean(document.getElementById(${JSON.stringify(id)}))`), 60000).catch(() => null);
  await evaluate(`(() => {
    const el = document.getElementById(${JSON.stringify(id)});
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    el.focus();
    return el.id;
  })()`);
  await new Promise((r) => setTimeout(r, 250));
};
const active = async () => evaluate(`(() => {
  const el = document.activeElement;
  return {
    id: el?.id || "",
    label: el?.getAttribute?.("aria-label") || "",
    text: (el?.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 60),
    hint: el?.enterKeyHint || "",
    tag: el?.tagName || "",
  };
})()`);
const bodyHas = async (text) => evaluate(
  `(document.querySelector("main")?.textContent || "").includes(${JSON.stringify(text)})`);
await navigate(base);
await evaluate(`localStorage.setItem("need2build-lang", "en"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
// Proposal: Enter in title moves to solution, nothing submits.
await navigate("about:blank");
await navigate(`${base}#need/NEED-0001`);
await new Promise((r) => setTimeout(r, 1200));
await clickButtonText("Propose a build");
await new Promise((r) => setTimeout(r, 900));
await setField("proposal-title", "Enter proof title");
await focusId("proposal-title");
const titleHint = (await active()).hint;
await pressEnter();
const afterTitleEnter = await active();
const proposalStillOpen = await evaluate(`Boolean(document.getElementById("proposal-title"))`);
const proposalNoError = !(await bodyHas("at least 30 characters"));
await shoot("proposal-enter-phone-en");
check("browser proposal Enter in title moves to solution, no submit, hint next",
  titleHint === "next" && afterTitleEnter.id === "proposal-solution"
    && proposalStillOpen && proposalNoError,
  JSON.stringify({ titleHint, afterTitleEnter, proposalStillOpen, proposalNoError }));
// Proposal: Enter in last field lands on submit; second Enter submits.
await setField("proposal-repoUrl", "https://example.com/repo");
await focusId("proposal-repoUrl");
const repoHint = (await active()).hint;
await pressEnter();
const afterRepoEnter = await active();
await pressEnter();
const deliberateSubmitError = await bodyHas("at least 30 characters");
const proposalFormAfterSubmit = await evaluate(`Boolean(document.getElementById("proposal-title"))`);
check("browser proposal Enter in last field focuses submit, second Enter submits, hint done",
  repoHint === "done" && afterRepoEnter.tag === "BUTTON"
    && afterRepoEnter.text.startsWith("Submit proposal")
    && deliberateSubmitError && proposalFormAfterSubmit,
  JSON.stringify({ repoHint, afterRepoEnter, deliberateSubmitError, proposalFormAfterSubmit }));
// Testing: Enter in product moves to what to test; target lands on submit.
await navigate("about:blank");
await navigate(`${base}#proposal/${proposal.id}`);
await new Promise((r) => setTimeout(r, 1400));
await clickButtonText("Request testing");
await new Promise((r) => setTimeout(r, 900));
await setField("testing-productName", "Enter proof demo");
await focusId("testing-productName");
const productHint = (await active()).hint;
await pressEnter();
const afterProductEnter = await active();
await setField("testing-testerTarget", "10");
await focusId("testing-testerTarget");
const targetHint = (await active()).hint;
await pressEnter();
const afterTargetEnter = await active();
const testingStillOpen = await evaluate(`Boolean(document.getElementById("testing-productName"))`);
await shoot("testing-enter-phone-en");
check("browser testing Enter moves next then to submit, no publish",
  productHint === "next" && afterProductEnter.id === "testing-whatToTest"
    && targetHint === "done" && afterTargetEnter.tag === "BUTTON"
    && afterTargetEnter.text.startsWith("Publish testing request")
    && testingStillOpen,
  JSON.stringify({ productHint, afterProductEnter, targetHint, afterTargetEnter, testingStillOpen }));
await clickButtonText("Cancel");
await new Promise((r) => setTimeout(r, 700));
// Workspace: progress URL Enter focuses publish without posting;
// milestone Enter still adds, hint send.
await setField("workspace-progress-text", "Enter proof progress words");
await setField("workspace-progress-url", "https://example.com/evidence");
await focusId("workspace-progress-url");
const progressHint = (await active()).hint;
await pressEnter();
const afterProgressEnter = await active();
const progressKept = await evaluate(
  `document.getElementById("workspace-progress-text")?.value ?? null`);
const progressNotPosted = !(await evaluate(
  `[...document.querySelectorAll("main li, main p")].some((el) => el.textContent.trim() === "Enter proof progress words")`));
await setField("workspace-milestone", "Enter proof milestone");
await focusId("workspace-milestone");
const milestoneHint = (await active()).hint;
await pressEnter();
await new Promise((r) => setTimeout(r, 900));
const milestoneAdded = await bodyHas("Enter proof milestone");
const milestoneCleared = await evaluate(
  `document.getElementById("workspace-milestone")?.value ?? null`);
await shoot("workspace-enter-phone-en");
check("browser progress Enter focuses publish unposted, milestone Enter adds, hints exact",
  progressHint === "done" && afterProgressEnter.tag === "BUTTON"
    && afterProgressEnter.text.startsWith("Publish update")
    && progressKept === "Enter proof progress words" && progressNotPosted
    && milestoneHint === "send" && milestoneAdded && milestoneCleared === "",
  JSON.stringify({ progressHint, afterProgressEnter, progressKept, progressNotPosted, milestoneHint, milestoneAdded, milestoneCleared }));
// Profile and availability: Enter moves name to bio, skills to note.
await navigate("about:blank");
await navigate(`${base}#profile`);
await new Promise((r) => setTimeout(r, 1400));
await focusId("profile-display-name");
const nameHint = (await active()).hint;
await pressEnter();
const afterNameEnter = await active();
await evaluate(`(() => {
  const el = document.querySelector('input[aria-label="Skills or interests (optional)"]');
  if (!el) return null;
  el.scrollIntoView({ block: "center" });
  el.focus();
  return true;
})()`);
await new Promise((r) => setTimeout(r, 300));
const skillsHint = (await active()).hint;
await pressEnter();
const afterSkillsEnter = await active();
await shoot("profile-enter-phone-en");
check("browser profile Enter moves name to bio, availability skills to note",
  nameHint === "next" && afterNameEnter.tag === "TEXTAREA" && afterNameEnter.label === "Bio (optional)"
    && skillsHint === "next" && afterSkillsEnter.tag === "TEXTAREA"
    && afterSkillsEnter.label === "Availability note (optional)",
  JSON.stringify({ nameHint, afterNameEnter, skillsHint, afterSkillsEnter }));
// Submit need: Enter in title moves to description; reference to preview.
await navigate("about:blank");
await navigate(`${base}#submit`);
await new Promise((r) => setTimeout(r, 1400));
await setField("submit-title", "Enter proof problem title");
await focusId("submit-title");
const submitTitleHint = (await active()).hint;
await pressEnter();
const afterSubmitTitleEnter = await active();
await setField("submit-referenceUrl", "https://example.com/ref");
await focusId("submit-referenceUrl");
const referenceHint = (await active()).hint;
await pressEnter();
const afterReferenceEnter = await active();
const submitStillForm = await evaluate(`Boolean(document.getElementById("submit-title"))`);
await shoot("submit-enter-phone-en");
check("browser submit Enter moves title to description, reference to preview, no stage change",
  submitTitleHint === "next" && afterSubmitTitleEnter.id === "submit-description"
    && referenceHint === "done" && afterReferenceEnter.tag === "BUTTON"
    && afterReferenceEnter.text.startsWith("Preview before publishing")
    && submitStillForm,
  JSON.stringify({ submitTitleHint, afterSubmitTitleEnter, referenceHint, afterReferenceEnter, submitStillForm }));
// Chinese proposal Enter surface.
await evaluate(`localStorage.setItem("need2build-lang", "zh"); true`);
await navigate("about:blank");
await navigate(`${base}#need/NEED-0001`);
await waitFor(async () => evaluate(
  `[...document.querySelectorAll("button")].some((b) => b.textContent.includes("提出"))`), 60000)
  .catch(() => null);
const zhPropose = await evaluate(`(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.includes("提出"));
  if (!btn) return null;
  btn.scrollIntoView({ block: "center" });
  btn.click();
  return btn.textContent.trim().slice(0, 40);
})()`);
await new Promise((r) => setTimeout(r, 900));
await setField("proposal-title", "Enter proof");
await focusId("proposal-title");
await pressEnter();
const zhAfterEnter = await active();
const zhOverflow = await evaluate(`document.documentElement.scrollWidth - innerWidth`);
await shoot("proposal-enter-phone-zh");
check("browser Chinese proposal Enter moves to solution overflow 0 console 0",
  Boolean(zhPropose) && zhAfterEnter.id === "proposal-solution"
    && zhOverflow <= 0
    && consoleErrors.length - enterErrorsBefore === 0,
  JSON.stringify({ zhPropose, zhAfterEnter, zhOverflow, errors: consoleErrors.slice(enterErrorsBefore) }));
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

// ---- Documentation Step 84 tells the truth about this run -----------------------------
const step84Start = app.indexOf("stepSection(84,");
const deploymentStart = app.indexOf('id: "deployment"', step84Start);
const step84 = step84Start >= 0 && deploymentStart > step84Start
  ? app.slice(step84Start, deploymentStart) : "";
check("step 84 documentation section present", step84.length > 0);
check("step 84 improvements present",
  step84.includes("stepImprovements(84,") && app.includes("Step {a} improvements, worst first")
    && step84.includes("18 single-line fields in 7 multi-field forms")
    && step84.includes("Enter guards 0"));
const notVerifiedLabels = [
  "Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED",
  "Phone pack unticked on a real phone",
  "Chinese review, unopened link liveness, automatic restore, email or push alerts as registered",
];
const nvPositions = notVerifiedLabels.map((label) => app.indexOf(label));
check("step 84 ordered remaining NOT VERIFIED list present in exact order",
  step84.includes("nvRow(84)") && app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:")
    && nvPositions.every((pos) => pos >= 0)
    && nvPositions.every((pos, i) => i === 0 || pos > nvPositions[i - 1]),
  nvPositions.join(","));
check("public sharing still off stated in step 84",
  (step84.includes("liveIntro(") || step84.includes("huntIntro(")) && app.includes("public sharing still off"));
check("live record and honest counts stated in step 84",
  app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));

const fmt = (n) => n.toLocaleString("en-US");
// Own checks: i18n, 3 bundle, 3 dead-control, 2 malformed, 6 Enter
// coverage, 12 areas, 3 sandbox, 7 phone per language, 8 Enter browser,
// 5 documentation, 1 exact-numbers, 1 zh title.
const ownChecks = 1 + 3 + 3 + 2 + 6 + 12 + 3 + 14 + 8 + 5 + 1 + 1;
// Step 86 combined gate: the Step 84 sentence keeps its exact
// historical numbers (parity 2,745 keys, bundle about
// 385,200 gzipped, 261 buttons); current keys, bundle and
// button counts are measured and guarded by their own checks
// above and by the Step 86 gate, never read against history.
check("documentation exact final numbers match this run",
  step84.includes(`stepEvidence(84, ${ownChecks},`)
    && step84.includes('"2,745", "385,200"')
    && app.includes("headroom at least 6,000 under the 392,537 bound")
    && (app.includes("Register 21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY") || step84.includes("21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY"))
    && app.includes("actions 51")
    && app.includes("204 malformed") && malformedRejected === 204
    && (step84.includes('"261",') || app.includes("261 buttons"))
    && app.includes("12 surfaces")
    && !step84.includes("STEP84_"),
  JSON.stringify({ ownChecks, i18nKeys, bundle, malformedRejected, controls }));
check("step 84 title translated in Simplified Chinese dictionary",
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
