// Step 83 worst-defects pass, script first, counts only.
//
// Hunt counts before the fix (scripts/step83-hunt-counts.mjs):
// bundle gzip 383,701, headroom 8,836 against the 6,000 guard;
// 36 inputs, 20 textareas, 27 counter templates naming only the
// maximum, 10 need guidance hints naming the minimum. The worst
// measured defect left: 17 fields with a server minimum above 1
// (proposal 6, testing 5, feedback 3, milestone, progress and
// completion note) looked valid while short until submit refused
// them, and the counter counted raw length while the server trims
// first, so padded spaces inflated the shown count.
// Implemented: every minimum field counter names the exact
// minimum and counts the trimmed length the server measures,
// described by its field. Need submit and edit guidance kept.
// Sandbox proof: live shape counts 1, 0, 0, 0, supporter 1,
// timeline 3, phone 390x844 Home, Explore, detail, People,
// Documentation and register in English and Simplified
// Chinese, then a seeded sandbox proposal proves proposal,
// testing, feedback and workspace minimum counters exact after
// typing, padded spaces trimmed, in English and Chinese. Plus
// standalone i18n parity, bundle headroom at least 6,000,
// dead-control counts, malformed input across all 51 actions,
// register and Documentation Step 83 exact numbers with the
// ordered remaining NOT VERIFIED list and public sharing off.
// Never opens the live app.db. Build first.
// Run: bun scripts/step83-worst-defects-check.mjs
// Screenshots: $STEP83_OUT or /tmp/step83-phone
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
const outDir = process.env.STEP83_OUT || "/tmp/step83-phone";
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

// ---- Minimum-counter coverage: every silent minimum named exact ------------------
check("proposal minimum counters exact minima and maxima described",
  app.includes('id="proposal-title-count" value={form.title} max={120} min={8}')
    && app.includes('id="proposal-solution-count" value={form.solution} max={2000} min={30}')
    && app.includes('id="proposal-whatWillBeBuilt-count" value={form.whatWillBeBuilt} max={1500} min={10}')
    && app.includes('id="proposal-technicalApproach-count" value={form.technicalApproach} max={1500} min={10}')
    && app.includes('id="proposal-timeline-count" value={form.timeline} max={300} min={3}')
    && app.includes('id="proposal-limitations-count" value={form.limitations} max={1000} min={3}')
    && count(/aria-describedby="proposal-[a-zA-Z]+-count"/g) === 8);
check("testing minimum counters shared template exact minima described",
  app.includes('key === "productName" ? 2')
    && app.includes('key === "whatToTest" || key === "instructions" ? 10')
    && app.includes('key === "whoCanTest" || key === "limitations" ? 3')
    && app.includes('aria-describedby={`testing-${key}-count`}'));
check("feedback and workspace minimum counters exact minima described",
  app.includes('min={key === "bugReport" ? undefined : 3}')
    && app.includes('id="workspace-milestone-count" value={milestone} max={160} min={3}')
    && app.includes('id="workspace-progress-count" value={update} max={1500} min={3}')
    && app.includes('id="workspace-completionNote-count" value={completionNote} max={1500} min={10}'));
check("minimum counter counts trimmed length, wording exact both languages keyed",
  app.includes('"{a} of {b} characters, minimum {c}"')
    && app.includes("a: value.trim().length")
    && app.includes('"{a} of {b} characters"')
    && app.includes("a: value.length"));
check("counter templates twenty-seven, textareas twenty, need guidance kept",
  count(/<CharCount[\s>]/g) === 27
    && count(/<textarea\b/g) === 20
    && count(/charGuidance\(tr, \w+\.trim\(\)\.length/g) === 10
    && app.includes('"{a}/{b} characters, minimum {c}. {d}"'));
check("server minima match counter minima",
  read("server/src/actions.ts").includes('solution: z.string().trim().min(30')
    && read("server/src/actions.ts").includes("whoCanTest: z.string().trim().min(3).max(300)")
    && read("server/src/actions.ts").includes("productName: z.string().trim().min(2)")
    && read("server/src/actions.ts").includes("whatWorked: z.string().trim().min(3)")
    && read("server/src/actions.ts").includes("content: z.string().trim().min(3).max(1500)"));

// ---- Worst measured areas, fixed ---------------------------------------------------
check("bundle diet: zh 512 phrase and 768 character tokens, guard 6000, register updated, wording kept",
  loadZh(root).phrases.length === 512
    && loadZh(root).chars.length === 768
    && loadZh(root).mismatches === 0
    && app.includes("headroom at least 6,000 bytes, measured each step")
    && !app.includes("headroom at least 4,500 bytes")
    && app.includes("stepEvidence(82,"));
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
check("forms: exact minimum counters, twenty-seven templates, trimmed count",
  count(/<CharCount[\s>]/g) === 27
    && app.includes('min={30}') && app.includes('min={10}')
    && app.includes('min={8}') && app.includes('min={3}')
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
check("accessibility: new counters described, no 11px text",
  count(/aria-describedby="[a-zA-Z-]+-count"/g) >= 21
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
const author = person("s83-author", "Sandbox Author");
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
const member = person("s83-member", "Sandbox Member");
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
const profileDir = fs.mkdtempSync(path.join(outDir, "tmp", "step83-chrome-"));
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

// ---- Counter browser proof on a seeded sandbox proposal ------------------------------
const builder = person("s83-builder", "Sandbox Builder");
const proposal = await call(builder, "submitProposal", {
  needId: need.id,
  title: "Sandbox build for counter proof",
  solution: "A sandbox proposal so the workspace testing form can prove exact character counters.",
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
const testingReq = await call(builder, "createTestingRequest", {
  proposalId: proposal.id,
  productName: "Sandbox counter demo",
  whatToTest: "Whether counters stay exact while typing",
  whoCanTest: "Anyone on a phone",
  instructions: "Open the demo and type in the feedback fields",
  limitations: "Sandbox only",
  demoUrl: "https://example.com/demo",
  deadline: "",
  testerTarget: null,
});
probeViewer = {
  source: "peer", authenticated: true, spaceSlug: "need2build",
  museId: "s83-builder", name: "Sandbox Builder", role: "use", isOwner: false,
};
const counterErrorsBefore = consoleErrors.length;
const counterText = async (id) => evaluate(
  `document.getElementById(${JSON.stringify(id)})?.textContent.trim() || ""`);
await navigate(base);
await evaluate(`localStorage.setItem("need2build-lang", "en"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
// Comment counter on the detail page.
await navigate("about:blank");
await navigate(`${base}#need/NEED-0001`);
await new Promise((r) => setTimeout(r, 1200));
await evaluate(`document.getElementById("need-comment")?.scrollIntoView({ block: "center" }); true`);
await setField("need-comment", "Counter proof comment");
await new Promise((r) => setTimeout(r, 500));
const commentCounter = await counterText("need-comment-count");
await shoot("comment-counter-phone-en");
check("browser comment counter exact after typing",
  commentCounter === "21 of 1000 characters", commentCounter);
// Proposal counters.
await clickButtonText("Propose a build");
await new Promise((r) => setTimeout(r, 900));
await setField("proposal-title", "  Counter proof title  ");
await setField("proposal-timeline", "Prototype in 1 week");
await setField("proposal-demoUrl", "https://example.com/demo");
await setField("proposal-solution", "Counter proof solution words");
await setField("proposal-limitations", "None known");
await new Promise((r) => setTimeout(r, 500));
const proposalCounters = {
  title: await counterText("proposal-title-count"),
  timeline: await counterText("proposal-timeline-count"),
  demo: await counterText("proposal-demoUrl-count"),
  repo: await counterText("proposal-repoUrl-count"),
  solution: await counterText("proposal-solution-count"),
  built: await counterText("proposal-whatWillBeBuilt-count"),
  approach: await counterText("proposal-technicalApproach-count"),
  limitations: await counterText("proposal-limitations-count"),
  described: await evaluate(`document.getElementById("proposal-solution")?.getAttribute("aria-describedby") || ""`),
  overflowX: await evaluate(`document.documentElement.scrollWidth - innerWidth`),
};
await evaluate(`document.getElementById("proposal-solution")?.scrollIntoView({ block: "center" }); true`);
await new Promise((r) => setTimeout(r, 400));
await shoot("proposal-counters-phone-en");
check("browser proposal minimum counters exact, padded title trimmed",
  proposalCounters.title === "19 of 120 characters, minimum 8"
    && proposalCounters.timeline === "19 of 300 characters, minimum 3"
    && proposalCounters.demo === "24 of 500 characters"
    && proposalCounters.repo === "0 of 500 characters"
    && proposalCounters.solution === "28 of 2000 characters, minimum 30"
    && proposalCounters.built === "0 of 1500 characters, minimum 10"
    && proposalCounters.approach === "0 of 1500 characters, minimum 10"
    && proposalCounters.limitations === "10 of 1000 characters, minimum 3"
    && proposalCounters.described.includes("proposal-solution-count")
    && proposalCounters.overflowX <= 0,
  JSON.stringify(proposalCounters));
// Testing form counters in the workspace.
await navigate("about:blank");
await navigate(`${base}#proposal/${proposal.id}`);
await new Promise((r) => setTimeout(r, 1400));
await clickButtonText("Request testing");
await new Promise((r) => setTimeout(r, 900));
await setField("testing-productName", "Counter demo");
await setField("testing-whoCanTest", "Anyone on a phone");
await setField("testing-demoUrl", "https://example.com/demo");
await setField("testing-instructions", "Counter proof instructions");
await new Promise((r) => setTimeout(r, 500));
const testingCounters = {
  product: await counterText("testing-productName-count"),
  who: await counterText("testing-whoCanTest-count"),
  demo: await counterText("testing-demoUrl-count"),
  what: await counterText("testing-whatToTest-count"),
  instructions: await counterText("testing-instructions-count"),
  limitations: await counterText("testing-limitations-count"),
  overflowX: await evaluate(`document.documentElement.scrollWidth - innerWidth`),
};
await evaluate(`document.getElementById("testing-instructions")?.scrollIntoView({ block: "center" }); true`);
await new Promise((r) => setTimeout(r, 400));
await shoot("testing-counters-phone-en");
check("browser testing minimum counters exact after typing",
  testingCounters.product === "12 of 120 characters, minimum 2"
    && testingCounters.who === "17 of 300 characters, minimum 3"
    && testingCounters.demo === "24 of 500 characters"
    && testingCounters.what === "0 of 1000 characters, minimum 10"
    && testingCounters.instructions === "26 of 2000 characters, minimum 10"
    && testingCounters.limitations === "0 of 1000 characters, minimum 3"
    && testingCounters.overflowX <= 0,
  JSON.stringify(testingCounters));
// Feedback counters on the open testing request.
await clickButtonText("Cancel");
await new Promise((r) => setTimeout(r, 700));
// Workspace milestone, progress and completion minimum counters.
await setField("workspace-milestone", "  Ship it  ");
await setField("workspace-progress-text", "Progress proof words");
await evaluate(`(() => {
  const sel = [...document.querySelectorAll("select")].find((el) =>
    [...el.options].some((o) => o.value === "completed"));
  if (!sel) return null;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(sel, "completed");
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  sel.dispatchEvent(new Event("input", { bubbles: true }));
  return sel.value;
})()`);
await new Promise((r) => setTimeout(r, 700));
await setField("workspace-completionNote", "Delivered proof");
await new Promise((r) => setTimeout(r, 500));
const workspaceCounters = {
  milestone: await counterText("workspace-milestone-count"),
  progress: await counterText("workspace-progress-count"),
  completion: await counterText("workspace-completionNote-count"),
  overflowX: await evaluate(`document.documentElement.scrollWidth - innerWidth`),
};
await evaluate(`document.getElementById("workspace-completionNote")?.scrollIntoView({ block: "center" }); true`);
await new Promise((r) => setTimeout(r, 400));
await shoot("workspace-counters-phone-en");
check("browser workspace minimum counters exact, padded milestone trimmed",
  workspaceCounters.milestone === "7 of 160 characters, minimum 3"
    && workspaceCounters.progress === "20 of 1500 characters, minimum 3"
    && workspaceCounters.completion === "15 of 1500 characters, minimum 10"
    && workspaceCounters.overflowX <= 0,
  JSON.stringify(workspaceCounters));
probeViewer = {
  source: "peer", authenticated: true, spaceSlug: "need2build",
  museId: "s83-tester", name: "Sandbox Tester", role: "use", isOwner: false,
};
await navigate("about:blank");
await navigate(`${base}#proposal/${proposal.id}`);
await new Promise((r) => setTimeout(r, 1400));
await evaluate(`document.getElementById("feedback-trigger-${testingReq.id}")?.scrollIntoView({ block: "center" }); true`);
await clickButtonText("Submit feedback");
await new Promise((r) => setTimeout(r, 900));
await setField(`feedback-${testingReq.id}-whatWorked`, "Counters stayed exact");
await new Promise((r) => setTimeout(r, 500));
const feedbackCounters = {
  worked: await counterText(`feedback-${testingReq.id}-whatWorked-count`),
  failed: await counterText(`feedback-${testingReq.id}-whatFailed-count`),
  improvements: await counterText(`feedback-${testingReq.id}-improvements-count`),
  bug: await counterText(`feedback-${testingReq.id}-bugReport-count`),
  overflowX: await evaluate(`document.documentElement.scrollWidth - innerWidth`),
};
await evaluate(`document.getElementById("feedback-${testingReq.id}-whatWorked")?.scrollIntoView({ block: "center" }); true`);
await new Promise((r) => setTimeout(r, 400));
await shoot("feedback-counters-phone-en");
check("browser feedback minimum counters exact, bug optional no minimum",
  feedbackCounters.worked === "21 of 1000 characters, minimum 3"
    && feedbackCounters.failed === "0 of 1000 characters, minimum 3"
    && feedbackCounters.improvements === "0 of 1000 characters, minimum 3"
    && feedbackCounters.bug === "0 of 1000 characters"
    && feedbackCounters.overflowX <= 0,
  JSON.stringify(feedbackCounters));
// Chinese proposal counter surface.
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
await setField("proposal-title", "Counter proof");
await new Promise((r) => setTimeout(r, 500));
const zhCounter = {
  text: await counterText("proposal-title-count"),
  overflowX: await evaluate(`document.documentElement.scrollWidth - innerWidth`),
};
await evaluate(`document.getElementById("proposal-title")?.scrollIntoView({ block: "center" }); true`);
await new Promise((r) => setTimeout(r, 400));
await shoot("proposal-counters-phone-zh");
check("browser Chinese proposal minimum counter exact overflow 0 console 0",
  Boolean(zhPropose) && zhCounter.text === "13 / 120 字符，最少 8 个"
    && zhCounter.overflowX <= 0
    && consoleErrors.length - counterErrorsBefore === 0,
  JSON.stringify({ zhPropose, zhCounter, errors: consoleErrors.slice(counterErrorsBefore) }));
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

// ---- Documentation Step 83 tells the truth about this run -----------------------------
const step83Start = app.indexOf("stepSection(83,");
const deploymentStart = app.indexOf('id: "deployment"', step83Start);
const step83 = step83Start >= 0 && deploymentStart > step83Start
  ? app.slice(step83Start, deploymentStart) : "";
check("step 83 documentation section present", step83.length > 0);
check("step 83 improvements present",
  step83.includes("stepImprovements(83,") && app.includes("Step {a} improvements, worst first")
    && step83.includes("17 fields with a server minimum above 1")
    && step83.includes("27 counter templates"));
const notVerifiedLabels = [
  "Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED",
  "Phone pack unticked on a real phone",
  "Chinese review, unopened link liveness, automatic restore, email or push alerts as registered",
];
const nvPositions = notVerifiedLabels.map((label) => app.indexOf(label));
check("step 83 ordered remaining NOT VERIFIED list present in exact order",
  step83.includes("nvRow(83)") && app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:")
    && nvPositions.every((pos) => pos >= 0)
    && nvPositions.every((pos, i) => i === 0 || pos > nvPositions[i - 1]),
  nvPositions.join(","));
check("public sharing still off stated in step 83",
  (step83.includes("liveIntro(") || step83.includes("huntIntro(")) && app.includes("public sharing still off"));
check("live record and honest counts stated in step 83",
  app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));

const fmt = (n) => n.toLocaleString("en-US");
// Own checks: i18n, 3 bundle, 3 dead-control, 2 malformed, 6 minimum
// coverage, 12 areas, 3 sandbox, 7 phone per language, 7 counter browser,
// 5 documentation, 1 exact-numbers, 1 zh title.
const ownChecks = 1 + 3 + 3 + 2 + 6 + 12 + 3 + 14 + 7 + 5 + 1 + 1;
// Step 86 combined gate: the Step 83 sentence keeps its exact
// historical numbers (parity 2,740 keys, bundle about
// 384,300 gzipped, 261 buttons); current keys, bundle and
// button counts are measured and guarded by their own checks
// above and by the Step 86 gate, never read against history.
check("documentation exact final numbers match this run",
  step83.includes(`stepEvidence(83, ${ownChecks},`)
    && step83.includes('"2,740", "384,300"')
    && app.includes("headroom at least 6,000 under the 392,537 bound")
    && (app.includes("Register 21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY") || step83.includes("21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY"))
    && app.includes("actions 51")
    && app.includes("204 malformed") && malformedRejected === 204
    && (step83.includes('"261",') || app.includes("261 buttons"))
    && app.includes("12 surfaces")
    && !step83.includes("STEP83_"),
  JSON.stringify({ ownChecks, i18nKeys, bundle, malformedRejected, controls }));
check("step 83 title translated in Simplified Chinese dictionary",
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
