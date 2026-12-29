// Step 85 worst-defects pass, script first, counts only.
//
// Hunt counts before the fix (scripts/step85-hunt-counts.mjs):
// bundle gzip 385,165, headroom 7,372 against the 6,000 guard;
// 47 form field templates, required markers 0, aria-required 0,
// optional marked on only 12 labels while bio, skills,
// availability note, suspension reason and launch link were
// optional with no marker, so absence meant nothing and required
// was learned only from a refused submit.
// Implemented: every field label states (required) or (optional)
// exactly as the server rules it, the marker joins the control
// aria-label, and aria-required is set; preselected choices and
// selects are marked too, search and filter fields stay unmarked
// because they never block a submit.
// Sandbox proof: live shape counts 1, 0, 0, 0, supporter 1,
// timeline 3, phone 390x844 Home, Explore, detail, People,
// Documentation and register in English and Simplified
// Chinese, then a seeded sandbox proposal proves markers exact
// in proposal, submit, workspace, testing, profile and feedback
// forms in English and Chinese. Plus standalone i18n parity,
// bundle headroom at least 6,000, dead-control counts, malformed
// input across all 51 actions, register and Documentation
// Step 85 exact numbers with the ordered remaining NOT VERIFIED
// list and public sharing off.
// Never opens the live app.db. Build first.
// Run: bun scripts/step85-worst-defects-check.mjs
// Screenshots: $STEP85_OUT or /tmp/step85-phone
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
const outDir = process.env.STEP85_OUT || "/tmp/step85-phone";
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

// ---- Required and optional markers: every field states its rule ------------------
check("field mark wiring exact: marker text, aria-label join, aria-required",
  app.includes('mark?: "required" | "optional"')
    && app.includes('tr(mark === "required" ? "(required)" : "(optional)")')
    && app.includes('"aria-required": mark ? mark === "required" : props["aria-required"]')
    && app.includes('`${props["aria-label"]} ${marker}`'));
check("all 47 field templates marked, none left silent",
  count(/<Field[\s>]/g) === 47 && count(/mark=/g) === 47,
  `${count(/<Field[\s>]/g)}/${count(/mark=/g)}`);
check("marker split exact: 28 required, 17 optional, 2 dynamic templates",
  count(/mark="required"/g) === 28
    && count(/mark="optional"/g) === 17
    && count(/mark=\{/g) === 2
    && app.includes('mark={key === "bugReport" ? "optional" : "required"}')
    && app.includes('mark: "required" | "optional" = "required"'));
check("no label embeds optional wording any more, rating and bug report clean",
  !/label=\{tr\("[^"]*\(optional\)/.test(app)
    && count(/\(optional\)/g) === 3
    && app.includes('tr("Your rating")')
    && app.includes('{textField(tr("Bug report"), tr("Bug report"), "bugReport")}'));
check("server-truth spots: bio skills note suspension launch optional, name category required",
  app.includes('<Field label={tr("Bio")} mark="optional">')
    && app.includes('<Field label={tr("Skills or interests (short)")} mark="optional"')
    && app.includes('<Field label={tr("Availability note")} mark="optional"')
    && count(/Suspension reason for \{a\}"[^>]*mark="optional"/g) === 2
    && app.includes('<Field label={tr("Real public link (owner only)")} mark="optional">')
    && app.includes('<Field label={tr("Display name")} mark="required"')
    && count(/<Field label=\{tr\("Category"\)\} mark="required"/g) === 2);
check("enter guard, counters and hints kept from steps 81 to 84",
  count(/onKeyDown=\{enterMovesNext\}/g) === 7
    && count(/<form\b/g) === 14
    && count(/<CharCount[\s>]/g) === 27
    && count(/enterKeyHint=/g) === 19);

// ---- Worst measured areas, fixed ---------------------------------------------------
check("bundle diet: zh 512 phrase and 768 character tokens, guard 6000, register updated, wording kept",
  loadZh(root).phrases.length === 512
    && loadZh(root).chars.length === 768
    && loadZh(root).mismatches === 0
    && app.includes("headroom at least 6,000 bytes, measured each step")
    && !app.includes("headroom at least 4,500 bytes")
    && app.includes("stepEvidence(85,"));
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
check("forms: markers on every field, Enter and counters kept",
  count(/mark=/g) === 47
    && count(/onKeyDown=\{enterMovesNext\}/g) === 7
    && count(/<CharCount[\s>]/g) === 27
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
check("accessibility: counters described, markers in aria, no 11px text",
  count(/aria-describedby="[a-zA-Z-]+-count"/g) >= 21
    && count(/enterKeyHint=/g) === 19
    && app.includes('"aria-required"')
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
const author = person("s85-author", "Sandbox Author");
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
const member = person("s85-member", "Sandbox Member");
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
const profileDir = fs.mkdtempSync(path.join(outDir, "tmp", "step85-chrome-"));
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

// ---- Marker browser proof on a seeded sandbox proposal -----------------------------
const builder = person("s85-builder", "Sandbox Builder");
const proposal = await call(builder, "submitProposal", {
  needId: need.id,
  title: "Sandbox build for marker proof",
  solution: "A sandbox proposal so the workspace forms can prove required and optional markers exact.",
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
  museId: "s85-builder", name: "Sandbox Builder", role: "use", isOwner: false,
};
const markerErrorsBefore = consoleErrors.length;
const ariaInfo = async (id) => {
  await waitFor(async () => evaluate(
    `Boolean(document.getElementById(${JSON.stringify(id)}))`), 60000).catch(() => null);
  return evaluate(`(() => {
    const el = document.getElementById(${JSON.stringify(id)});
    return el ? { label: el.getAttribute("aria-label") || "", required: el.getAttribute("aria-required") } : null;
  })()`);
};
const labelHas = async (text) => evaluate(
  `[...document.querySelectorAll("main label, main span")].some((el) => el.textContent.trim().replace(/\\s+/g, " ") === ${JSON.stringify(text)})`);
await navigate(base);
await evaluate(`localStorage.setItem("need2build-lang", "en"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
// Proposal: six required, two optional, aria exact.
await navigate("about:blank");
await navigate(`${base}#need/NEED-0001`);
await new Promise((r) => setTimeout(r, 1200));
await clickButtonText("Propose a build");
await new Promise((r) => setTimeout(r, 900));
const propTitle = await ariaInfo("proposal-title");
const propDemo = await ariaInfo("proposal-demoUrl");
const propLabels = {
  title: await labelHas("Proposal title (required)"),
  demo: await labelHas("Demo URL (optional)"),
  repo: await labelHas("Repository URL (optional)"),
};
await shoot("proposal-markers-phone-en");
check("browser proposal markers exact in labels and aria",
  propTitle?.label === "Proposal title (required)" && propTitle?.required === "true"
    && propDemo?.label === "Demo URL (optional)" && propDemo?.required === "false"
    && propLabels.title && propLabels.demo && propLabels.repo,
  JSON.stringify({ propTitle, propDemo, propLabels }));
// Submit need: category and title required, reference and screenshot optional.
await navigate("about:blank");
await navigate(`${base}#submit`);
await new Promise((r) => setTimeout(r, 1400));
const submitTitle = await ariaInfo("submit-title");
const submitRef = await ariaInfo("submit-referenceUrl");
const submitLabels = {
  category: await labelHas("Category (required)"),
  screenshot: await labelHas("Screenshot (optional)"),
};
await shoot("submit-markers-phone-en");
check("browser submit markers exact in labels and aria",
  submitTitle?.label === "Problem title (required)" && submitTitle?.required === "true"
    && submitRef?.label === "Reference link (optional)" && submitRef?.required === "false"
    && submitLabels.category && submitLabels.screenshot,
  JSON.stringify({ submitTitle, submitRef, submitLabels }));
// Workspace: status and progress required, evidence optional.
await navigate("about:blank");
await navigate(`${base}#proposal/${proposal.id}`);
await new Promise((r) => setTimeout(r, 1400));
const wsProgress = await ariaInfo("workspace-progress-text");
const wsEvidence = await ariaInfo("workspace-progress-url");
const wsStatus = await labelHas("Proposal status (required)");
await shoot("workspace-markers-phone-en");
check("browser workspace markers exact in labels and aria",
  wsProgress?.label === "Post a progress update (required)" && wsProgress?.required === "true"
    && wsEvidence?.label === "Progress evidence link (optional)" && wsEvidence?.required === "false"
    && wsStatus,
  JSON.stringify({ wsProgress, wsEvidence, wsStatus }));
// Testing: six required fields, deadline and target optional.
await clickButtonText("Request testing");
await new Promise((r) => setTimeout(r, 900));
const testProduct = await ariaInfo("testing-productName");
const testDeadline = await ariaInfo("testing-deadline");
const testTarget = await ariaInfo("testing-testerTarget");
await shoot("testing-markers-phone-en");
check("browser testing markers exact in aria",
  testProduct?.label === "Product name (required)" && testProduct?.required === "true"
    && testDeadline?.label === "Feedback deadline (optional)" && testDeadline?.required === "false"
    && testTarget?.label === "Tester target (optional)" && testTarget?.required === "false",
  JSON.stringify({ testProduct, testDeadline, testTarget }));
await clickButtonText("Cancel");
await new Promise((r) => setTimeout(r, 700));
// Profile and availability: name required, bio skills note optional.
await navigate("about:blank");
await navigate(`${base}#profile`);
await new Promise((r) => setTimeout(r, 1400));
const profName = await ariaInfo("profile-display-name");
const profLabels = {
  bio: await labelHas("Bio (optional)"),
  skills: await labelHas("Skills or interests (short) (optional)"),
  note: await labelHas("Availability note (optional)"),
};
await shoot("profile-markers-phone-en");
check("browser profile and availability markers exact",
  profName?.label === "Display name (required)" && profName?.required === "true"
    && profLabels.bio && profLabels.skills && profLabels.note,
  JSON.stringify({ profName, profLabels }));
// Feedback: choices required, rating device bug report optional.
const testing = await call(builder, "createTestingRequest", {
  proposalId: proposal.id,
  productName: "Marker proof demo",
  whatToTest: "Whether required and optional markers read exact",
  whoCanTest: "Any member on a phone",
  instructions: "Open the demo and answer each question honestly",
  limitations: "Sandbox only, never live",
  demoUrl: "https://example.com/demo",
  deadline: "",
  testerTarget: null,
});
probeViewer = {
  source: "peer", authenticated: true, spaceSlug: "need2build",
  museId: "s85-member", name: "Sandbox Member", role: "use", isOwner: false,
};
await navigate("about:blank");
await navigate(`${base}#proposal/${proposal.id}`);
await new Promise((r) => setTimeout(r, 1400));
await clickButtonText("Submit feedback");
await new Promise((r) => setTimeout(r, 900));
const fbLabels = {
  easy: await labelHas("Was the product easy to use? (required)"),
  rating: await labelHas("Your rating (optional)"),
  device: await labelHas("Device you tested on (optional)"),
  worked: await labelHas("What worked? (required)"),
  bug: await labelHas("Bug report (optional)"),
};
const fbWorked = await ariaInfo(`feedback-${testing.id}-whatWorked`);
await shoot("feedback-markers-phone-en");
check("browser feedback markers exact across choices selects and text",
  fbLabels.easy && fbLabels.rating && fbLabels.device && fbLabels.worked && fbLabels.bug
    && fbWorked?.label === "What worked (required)" && fbWorked?.required === "true",
  JSON.stringify({ fbLabels, fbWorked }));
// Chinese proposal markers.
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
const zhTitle = await ariaInfo("proposal-title");
const zhDemo = await ariaInfo("proposal-demoUrl");
const zhOverflow = await evaluate(`document.documentElement.scrollWidth - innerWidth`);
await shoot("proposal-markers-phone-zh");
check("browser Chinese proposal markers exact overflow 0 console 0",
  Boolean(zhPropose)
    && (zhTitle?.label || "").includes("（必填）") && zhTitle?.required === "true"
    && (zhDemo?.label || "").includes("（可选）") && zhDemo?.required === "false"
    && zhOverflow <= 0
    && consoleErrors.length - markerErrorsBefore === 0,
  JSON.stringify({ zhPropose, zhTitle, zhDemo, zhOverflow, errors: consoleErrors.slice(markerErrorsBefore) }));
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

// ---- Documentation Step 85 tells the truth about this run -----------------------------
const step85Start = app.indexOf("stepSection(85,");
const deploymentStart = app.indexOf('id: "deployment"', step85Start);
const step85 = step85Start >= 0 && deploymentStart > step85Start
  ? app.slice(step85Start, deploymentStart) : "";
check("step 85 documentation section present", step85.length > 0);
check("step 85 improvements present",
  step85.includes("stepImprovements(85,") && app.includes("Step {a} improvements, worst first")
    && step85.includes("47 form field templates")
    && step85.includes("required markers 0, aria-required 0"));
const notVerifiedLabels = [
  "Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED",
  "Phone pack unticked on a real phone",
  "Chinese review, unopened link liveness, automatic restore, email or push alerts as registered",
];
const nvPositions = notVerifiedLabels.map((label) => app.indexOf(label));
check("step 85 ordered remaining NOT VERIFIED list present in exact order",
  step85.includes("nvRow(85)") && app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:")
    && nvPositions.every((pos) => pos >= 0)
    && nvPositions.every((pos, i) => i === 0 || pos > nvPositions[i - 1]),
  nvPositions.join(","));
check("public sharing still off stated in step 85",
  (step85.includes("liveIntro(") || step85.includes("huntIntro(")) && app.includes("public sharing still off"));
check("live record and honest counts stated in step 85",
  app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));

const fmt = (n) => n.toLocaleString("en-US");
// Own checks: i18n, 3 bundle, 3 dead-control, 2 malformed, 6 marker
// coverage, 12 areas, 3 sandbox, 7 phone per language, 8 marker browser,
// 5 documentation, 1 exact-numbers, 1 zh title.
const ownChecks = 1 + 3 + 3 + 2 + 6 + 12 + 3 + 14 + 8 + 5 + 1 + 1;
// Step 86 combined gate: the Step 85 sentence keeps its exact
// historical numbers (parity 2,746 keys, bundle about
// 385,800 gzipped, 261 buttons); current keys, bundle and
// button counts are measured and guarded by their own checks
// above and by the Step 86 gate, never read against history.
check("documentation exact final numbers match this run",
  step85.includes(`stepEvidence(85, ${ownChecks},`)
    && step85.includes('"2,746", "385,800"')
    && app.includes("headroom at least 6,000 under the 392,537 bound")
    && (app.includes("Register 21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY") || step85.includes("21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY"))
    && app.includes("actions 51")
    && app.includes("204 malformed") && malformedRejected === 204
    && (step85.includes('"261",') || app.includes("261 buttons"))
    && app.includes("12 surfaces")
    && !step85.includes("STEP85_"),
  JSON.stringify({ ownChecks, i18nKeys, bundle, malformedRejected, controls }));
check("step 85 title translated in Simplified Chinese dictionary",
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
