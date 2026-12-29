// Step 73 accessibility semantics and focus, script-first, counts only.
//
// Every phone surface measured at 390x844 in English and Simplified
// Chinese against an isolated in-memory sandbox holding one need in
// the live shape (counts 1, 0, 0, 0, supporter 1, timeline 3):
// semantics, keyboard focus and announcements, screenshots read.
// Before this step focus loss was worst: clearing search, supporting
// a need and opening the report form each dropped keyboard focus on
// the page body. Card titles sat inside buttons (2 on Home, 1 on
// Explore), Explore and Profile skipped a heading level,
// Documentation jumps landed on 69 unnamed sections, the need page
// carried 2 aria-controls references to panels that did not exist
// yet, empty search and Builds results announced nothing, the
// writing checklist announced its count twice beside 2 progress
// bars, and the document title never changed. This script proves
// the fixes: heading skips 0, headings inside buttons 0, broken
// aria references 0, unnamed controls 0, focus kept through clear,
// support and report open/Escape, empty results announced, title
// naming the view; register 21 items, 13 fixed, 5 NOT VERIFIED,
// 3 NOT READY; i18n parity; bundle headroom at least 6,000 under
// the 392,537 bound. It never opens the live app.db and seeds no
// live activity. Build first so client/dist and server/dist match
// source.
// Run: bun scripts/step73-accessibility-check.mjs
// Screenshots: $STEP73_OUT or /tmp/step73-phone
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
const outDir = process.env.STEP73_OUT || "/tmp/step73-phone";
fs.mkdirSync(outDir, { recursive: true });
let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}


// ---- Source truth ---------------------------------------------------------------
const app = read("client/src/App.tsx");
const share = read("client/src/share-card.tsx");
const theme = read("client/src/theme.css");
const regStart = app.indexOf("function ShortcomingsRegister()");
const regEnd = app.indexOf("function AdminView(", regStart);
const reg = regStart >= 0 && regEnd > regStart ? app.slice(regStart, regEnd) : "";
const countStatus = (s) => (reg.match(new RegExp(`status: "${s}"`, "g")) ?? []).length;
check("register 21 items 13 fixed 5 NOT VERIFIED 3 NOT READY",
  countStatus("fixed") === 13 && countStatus("not_verified") === 5 && countStatus("not_ready") === 3,
  `${countStatus("fixed")}/${countStatus("not_verified")}/${countStatus("not_ready")}`);
check("accessibility register item present", reg.includes('tr("Accessibility and focus")'));
check("no heading inside a button in source",
  !/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*?<h[1-6]\b/.test(app + share));
check("pending toggles and pager ends stay focusable",
  app.includes('aria-disabled={isBusy(support') && app.includes('aria-disabled={!pager.canPrevious')
    && theme.includes('button[aria-disabled="true"]'));
check("documentation jump focuses the named heading",
  app.includes('docs-${id}-heading') && app.includes('headingId={`docs-${section.id}-heading`}'));
check("document title names the view", app.includes("document.title = `${viewLabel} · NEED2BUILD`"));
const themeCss = read("client/src/theme.css");
check("signature signal-loom visual identity present",
  themeCss.includes("Botanical Workshop") && themeCss.includes(".hero-shell::after")
    && app.includes('className="hero-shell'));
check("published actions number 51", Object.keys(Actions).length === 51,
  `${Object.keys(Actions).length}`);

// ---- i18n parity ------------------------------------------------------------------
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

// ---- Bundle headroom ----------------------------------------------------------------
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

// ---- Sandbox: one need in the live shape ----------------------------------------------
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
const owner = ctx({ source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true, name: "Sandbox Owner" });
const author = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s73-author", name: "Sandbox Author", role: "use", isOwner: false });
const member = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s73-member", name: "Sandbox Member", role: "use", isOwner: false });
async function call(c, name, args = {}) {
  const action = Actions[name];
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
const need = await call(author, "submitNeed", {
  title: "Accessibility sandbox record",
  description: "One sandbox need in the live shape so accessibility probes read counts 1, 0, 0, 0 without touching live data.",
  whyItMatters: "Keyboard focus and announcements must stay honest on every surface.",
  whoExperiences: "Phone members on every screen",
  successDefinition: "Semantics, focus and announcements measured, worst fixed.",
  category: "Other",
  referenceUrl: "",
});
check("sandbox need is NEED-0001 shape", need.id === 1, `id=${need.id}`);
await call(member, "toggleSupport", { needId: need.id, supported: true });
await call(author, "editNeed", {
  needId: need.id,
  title: "Accessibility sandbox record",
  description: "One sandbox need in the live shape so accessibility probes read counts 1, 0, 0, 0, supporter 1 and timeline 3 without touching live data.",
  whyItMatters: "Keyboard focus and announcements must stay honest on every surface.",
  whoExperiences: "Phone members on every screen",
  successDefinition: "Semantics, focus and announcements measured, worst fixed.",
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

// ---- Browser harness ---------------------------------------------------------------------
let mode = "normal"; // normal | delay | fail
const distDir = path.join(root, "client/dist");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const base = "http://need2build.sandbox/";
async function fulfil(request) {
  const url = new URL(request.url);
  if (url.pathname === "/actions" && request.method === "POST") {
    if (mode === "delay") await new Promise((r) => setTimeout(r, 4000));
    if (mode === "fail")
      return { status: 500, contentType: "application/json", body: JSON.stringify({ error: "sandbox failure" }) };
    const parsed = JSON.parse(request.postData || "{}");
    const action = Actions[parsed.action];
    if (!action) return { status: 404, contentType: "application/json", body: JSON.stringify({ error: "unknown action" }) };
    try {
      const data = await action.handler(owner, action.request.parse(parsed.args ?? {}));
      return { status: 200, contentType: "application/json", body: JSON.stringify({ data: action.response.parse(data) }) };
    } catch (error) {
      return { status: 400, contentType: "application/json", body: JSON.stringify({ error: String(error?.message || error) }) };
    }
  }
  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.join(distDir, rel);
  if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
    return { status: 404, contentType: "text/plain", body: "not found" };
  return { status: 200, contentType: mime[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) };
}
const chromeBin = process.env.CHROME_BIN || "/opt/meta-chromium/chrome";
const debugPort = 33000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step73-chrome-"));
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
      .then((res) => cdp("Fetch.fulfillRequest", {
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
  await sleep(900);
}
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const file = path.join(outDir, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  return fs.statSync(file).size;
}


async function key(k, code = k, vk = 0) {
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  await sleep(300);
}
const AUDIT = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden"; };
  const name = (el) => (el.getAttribute("aria-label") || el.textContent || el.value || el.getAttribute("placeholder") || "").replace(/\\s+/g, " ").trim();
  const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
  const dupIds = [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))];
  const heads = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter(vis)
    .map((e) => ({ level: Number(e.tagName[1]), text: e.textContent.trim().slice(0, 60) }));
  let skips = 0;
  for (let i = 1; i < heads.length; i++) if (heads[i].level > heads[i - 1].level + 1) skips++;
  const controls = [...document.querySelectorAll("button,a[href],input,select,textarea,summary")].filter(vis);
  const unnamed = controls.filter((e) => !name(e)).map((e) => e.tagName + ":" + (e.id || ""));
  const unlabeled = [...document.querySelectorAll("input,select,textarea")].filter(vis)
    .filter((e) => !e.getAttribute("aria-label") && !e.getAttribute("aria-labelledby")
      && !(e.id && document.querySelector('label[for="' + CSS.escape(e.id) + '"]')) && !e.closest("label"))
    .map((e) => e.tagName + ":" + (e.id || e.type));
  const brokenRefs = [];
  for (const e of document.querySelectorAll("[aria-controls],[aria-describedby],[aria-labelledby]"))
    for (const attr of ["aria-controls", "aria-describedby", "aria-labelledby"]) {
      const v = e.getAttribute(attr);
      if (v) for (const id of v.split(/\\s+/)) if (id && !document.getElementById(id)) brokenRefs.push(attr + "=" + id);
    }
  return {
    title: document.title,
    lang: document.documentElement.lang,
    overflowX: document.documentElement.scrollWidth - innerWidth,
    h1: heads.filter((h) => h.level === 1).length,
    heads: heads.length,
    skips,
    headingInButton: [...document.querySelectorAll("button h1,button h2,button h3,button h4,button h5,button h6")].filter(vis).length,
    dupIds, unnamed, unlabeled, brokenRefs,
    nested: document.querySelectorAll("button button,button a,a button,a a").length,
    controls: controls.length,
    live: [...document.querySelectorAll("[role=status],[role=alert]")].filter(vis)
      .map((e) => e.textContent.replace(/\\s+/g, " ").trim().slice(0, 90)),
  };
})()`;
const shots = {};
const metrics = {};
let surfaces = 0;
async function surface(lang, name, hash) {
  if (hash) {
    await evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
    await sleep(1000);
  }
  const m = await evaluate(AUDIT);
  m.shot = await shoot(`${name}-${lang}`);
  shots[`${name}-${lang}`] = m.shot;
  metrics[`${name}-${lang}`] = m;
  surfaces++;
  check(`${lang} ${name} semantics clean, title named, overflow 0`,
    m.overflowX <= 0 && m.h1 === 1 && m.skips === 0 && m.headingInButton === 0
      && m.dupIds.length === 0 && m.unnamed.length === 0 && m.unlabeled.length === 0
      && m.brokenRefs.length === 0 && m.nested === 0
      && m.title.endsWith("· NEED2BUILD") && m.title !== "NEED2BUILD"
      && m.lang === (lang === "zh" ? "zh-CN" : "en"),
    JSON.stringify(m));
}
for (const lang of ["en", "zh"]) {
  await navigate(base);
  await evaluate(`localStorage.setItem("need2build-start-guide-dismissed","1"); localStorage.setItem("need2build-lang", ${JSON.stringify(lang)}); true`);
  await navigate("about:blank");
  await navigate(base);
  await sleep(800);
  await surface(lang, "home", null);
  for (const [name, hash] of [["explore", "#explore"], ["submit", "#submit"], ["builds", "#builds"],
    ["people", "#people"], ["notifications", "#notifications"], ["profile", "#profile"],
    ["docs", "#docs"], ["admin", "#admin"], ["need", "#need/NEED-0001"], ["unknown", "#garbage"]])
    await surface(lang, name, hash);
}

// ---- Keyboard focus and announcements --------------------------------------------
await navigate(base);
await evaluate(`localStorage.setItem("need2build-lang","en"); true`);
await navigate("about:blank");
await navigate(base);
await sleep(800);
await key("Tab", "Tab", 9);
const firstTab = await evaluate(`document.activeElement.textContent.trim() + "|" + document.activeElement.getAttribute("href") + "|" + getComputedStyle(document.activeElement).outlineStyle + "|" + getComputedStyle(document.activeElement).outlineWidth`);
check("skip link is first tab stop with visible ring", firstTab === "Skip to content|#main-content|solid|3px", firstTab);
await key("Enter", "Enter", 13);
const afterSkip = await evaluate(`document.activeElement.id + "|" + location.hash`);
check("skip link lands on main landmark", afterSkip === "main-content|#main-content", afterSkip);
await evaluate(`[...document.querySelectorAll(".bottom-nav button")].find((b) => b.getAttribute("aria-label") === "Explore")?.focus(); document.activeElement.click(); true`);
await sleep(800);
const route = await evaluate(`({ focus: document.activeElement.id, status: document.querySelector("[role=status]")?.textContent.trim(), title: document.title, h1: document.querySelector("h1")?.textContent })`);
check("route change focuses main, announces and titles the view",
  route.focus === "main-content" && route.status === "Explore" && route.title === "Explore · NEED2BUILD" && route.h1 === "Need Board",
  JSON.stringify(route));
// Search empty announcement + clear focus return.
await evaluate(`(() => { const el = document.getElementById("explore-search"); el.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "zzzznope");
  el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
await sleep(1600);
const searchEmpty = await evaluate(`({ active: document.activeElement.id,
  live: [...document.querySelectorAll("[role=status]")].map((e) => e.textContent.trim()),
  empty: document.querySelector(".empty-state h2")?.textContent })`);
check("empty search announces 0 results, focus stays in search",
  searchEmpty.active === "explore-search" && searchEmpty.empty === "No needs match"
    && searchEmpty.live.some((t) => t.includes('0 results for "zzzznope"')),
  JSON.stringify(searchEmpty));
await evaluate(`document.querySelector('[aria-label="Clear search"]')?.focus(); document.activeElement.click(); true`);
await sleep(900);
const clearFocus = await evaluate(`document.activeElement.id`);
check("clear search returns focus to the search field", clearFocus === "explore-search", clearFocus);
// Support pending/final focus, pressed state and count in the name.
await evaluate(`[...document.querySelectorAll("button[aria-pressed]")].find((b) => b.textContent.includes("supporter"))?.focus(); document.activeElement.click(); true`);
await sleep(150);
const supportPending = await evaluate(`document.activeElement.tagName + ":" + document.activeElement.textContent.replace(/\\s+/g, " ").trim()`);
await sleep(1400);
const supportAfter = await evaluate(`({ tag: document.activeElement.tagName,
  pressed: document.activeElement.getAttribute("aria-pressed"),
  name: document.activeElement.getAttribute("aria-label") || "" })`);
check("support keeps focus while pending and after, count in name",
  supportPending.startsWith("BUTTON:") && supportAfter.tag === "BUTTON" && supportAfter.pressed === "true"
    && supportAfter.name.includes("Withdraw support from NEED-0001") && supportAfter.name.includes("2 supporters"),
  JSON.stringify({ supportPending, supportAfter }));
shots["explore-focus-en"] = await shoot("explore-focus-phone-en");
// Builds section switch announcement.
await evaluate(`location.hash = "#builds"; true`);
await waitFor(async () => evaluate(`Boolean(document.getElementById("builds-tab-testing"))`), 60000);
await evaluate(`document.getElementById("builds-tab-testing")?.focus(); document.activeElement.click(); true`);
const buildsSwitch = await waitFor(async () => {
  const value = await evaluate(`({ active: document.activeElement.id,
    pressed: document.activeElement.getAttribute("aria-checked"),
    live: [...document.querySelectorAll("[role=status]")].map((e) => e.textContent.trim()) })`);
  return value.active === "builds-tab-testing" && value.pressed === "true"
    && value.live.some((t) => t.includes("Testing Center") && t.includes("0")) ? value : null;
}, 60000) ?? await evaluate(`({ active: document.activeElement.id,
  pressed: document.activeElement.getAttribute("aria-checked"),
  live: [...document.querySelectorAll("[role=status]")].map((e) => e.textContent.trim()) })`);
check("builds switch keeps focus and announces empty section",
  buildsSwitch.active === "builds-tab-testing" && buildsSwitch.pressed === "true"
    && buildsSwitch.live.some((t) => t.includes("Testing Center") && t.includes("0")),
  JSON.stringify(buildsSwitch));
// Report open focus + Escape return.
await evaluate(`location.hash = "#need/NEED-0001"; true`);
await sleep(1000);
await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Report")?.focus(); document.activeElement.click(); true`);
await sleep(600);
const reportOpen = await evaluate(`document.activeElement.tagName + ":" + document.activeElement.getAttribute("aria-label")`);
check("report form takes focus on open", reportOpen === "SELECT:Reason for report (required)", reportOpen);
await key("Escape", "Escape", 27);
await sleep(500);
const reportEscape = await evaluate(`document.activeElement.tagName + ":" + document.activeElement.textContent.trim()`);
check("report Escape returns focus to its trigger", reportEscape === "BUTTON:Report", reportEscape);
// Documentation jump lands on the named heading.
await evaluate(`location.hash = "#docs"; true`);
await sleep(900);
await evaluate(`(() => { const el = document.getElementById("docs-jump"); el.focus();
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, "step-73");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
await sleep(700);
const docsJump = await evaluate(`({ id: document.activeElement.id, tag: document.activeElement.tagName,
  text: document.activeElement.textContent.trim() })`);
check("documentation jump focuses the named Step 73 heading",
  docsJump.id === "docs-step-73-heading" && docsJump.tag === "H2" && docsJump.text.includes("Step 73"),
  JSON.stringify(docsJump));
shots["docs-step73-focus-en"] = await shoot("docs-step73-focus-phone-en");
// Submit validation + duplicate quality announcement gone.
await evaluate(`location.hash = "#submit"; true`);
await sleep(900);
const qualityLive = await evaluate(`({ status: [...document.querySelectorAll("[role=status]")].map((e) => e.textContent.trim()),
  progress: [...document.querySelectorAll("[role=progressbar]")].filter((e) => !e.closest('[aria-hidden="true"]')).length })`);
check("writing checklist announces its count at most once",
  qualityLive.status.filter((t) => t.includes("core parts ready")).length === 0 && qualityLive.progress === 1,
  JSON.stringify(qualityLive));
await evaluate(`[...document.querySelectorAll("main button")].find((b) => b.textContent.includes("Preview"))?.focus(); document.activeElement.click(); true`);
await sleep(700);
const validation = await evaluate(`({ id: document.activeElement.id,
  invalid: document.activeElement.getAttribute("aria-invalid"),
  describedby: document.activeElement.getAttribute("aria-describedby"),
  alerts: document.querySelectorAll("[role=alert]").length })`);
check("validation focuses first invalid field, described by hint and error",
  validation.id === "submit-title" && validation.invalid === "true"
    && validation.describedby.includes("-hint") && validation.describedby.includes("-error")
    && validation.alerts >= 5,
  JSON.stringify(validation));
// Language switch keeps focus, lang, title and announcement together.
await evaluate(`[...document.querySelectorAll("header button")].find((b) => b.getAttribute("aria-label") === "Simplified Chinese" && b.offsetParent !== null)?.focus(); document.activeElement.click(); true`);
await sleep(800);
const langSwitch = await evaluate(`({ label: document.activeElement.getAttribute("aria-label"),
  pressed: document.activeElement.getAttribute("aria-checked"),
  lang: document.documentElement.lang, title: document.title,
  status: document.querySelector("[role=status]")?.textContent.trim() })`);
check("language switch keeps focus and updates lang, title, announcement",
  langSwitch.pressed === "true" && langSwitch.lang === "zh-CN"
    && langSwitch.title === "提交 · NEED2BUILD" && langSwitch.status === "提交",
  JSON.stringify(langSwitch));

// Documentation Step 73 and register, both languages.
for (const lang of ["en", "zh"]) {
  await navigate(base);
  await evaluate(`localStorage.setItem("need2build-lang", ${JSON.stringify(lang)}); true`);
  await navigate("about:blank");
  await navigate(`${base}#docs`);
  await sleep(900);
  await evaluate(`document.getElementById("docs-step-73")?.scrollIntoView(); true`);
  await sleep(600);
  const docs = await evaluate(`(() => {
    const rows = [...document.querySelectorAll("[data-shortcoming]")];
    return {
      overflowX: document.documentElement.scrollWidth - innerWidth,
      rows: rows.length,
      fixed: rows.filter((r) => r.dataset.shortcoming === "fixed").length,
      notVerified: rows.filter((r) => r.dataset.shortcoming === "not_verified").length,
      notReady: rows.filter((r) => r.dataset.shortcoming === "not_ready").length,
      gate: document.querySelector("[data-launch-gate]")?.dataset.launchGate || "",
      step73: Boolean(document.getElementById("docs-step-73")),
      title: document.title,
    };
  })()`);
  shots[`docs-step73-${lang}`] = await shoot(`docs-step73-phone-${lang}`);
  check(`${lang} documentation step 73 and register 21 rows 13/5/3, gate not ready, overflow 0`,
    docs.step73 && docs.rows === 21 && docs.fixed === 13 && docs.notVerified === 5
      && docs.notReady === 3 && docs.gate === "not-ready" && docs.overflowX <= 0,
    JSON.stringify(docs));
}
const visual = await evaluate(`(() => { const card = document.querySelector(".lab-card,.doc-panel,.hero-ledger");
  const nav = document.querySelector(".bottom-nav");
  return { cardBg: card ? getComputedStyle(card).backgroundImage.slice(0, 30) : "",
    navRadius: nav ? getComputedStyle(nav).borderTopLeftRadius : "" }; })()`);
check("visual identity renders: gradient cards, floating nav",
  visual.cardBg.includes("gradient") && parseFloat(visual.navRadius) >= 18, JSON.stringify(visual));
check("phone screenshots captured on 26 surfaces",
  Object.keys(shots).length === 26 && Object.values(shots).every((n) => n > 1000),
  JSON.stringify(shots));
check("console errors 0 across accessibility scenarios", consoleErrors.length === 0,
  consoleErrors.slice(0, 5).join(" | "));
ws.close();
chrome.kill();

// ---- Documentation Step 73 tells the truth --------------------------------------------
const step73Start = app.indexOf("stepSection(73,");
const deploymentStart = app.indexOf('id: "deployment"', step73Start);
const step73 = step73Start >= 0 && deploymentStart > step73Start
  ? app.slice(step73Start, deploymentStart) : "";
check("step 73 documentation section present with measured before counts",
  step73.length > 0
    && step73.includes("defectsRow(73,") && app.includes("Step {a} defects found and fixed. {b}")
    && step73.includes("dropped keyboard focus on the page body")
    && step73.includes("2 on Home and 1 on Explore")
    && step73.includes("69 unnamed sections")
    && step73.includes("2 aria-controls references")
    && (step73.includes("liveIntro(") || step73.includes("huntIntro(")) && app.includes("public sharing still off")
    && app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0")
    && step73.includes("nvRow(73)"));
const nvLabels = [
  "Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED",
  "Phone pack unticked on a real phone",
  "Chinese review, unopened link liveness, automatic restore, email or push alerts as registered",
];
const nvPositions = nvLabels.map((label) => app.indexOf(label));
check("step 73 ordered remaining NOT VERIFIED list present in exact order",
  app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:")
    && nvPositions.every((pos) => pos >= 0)
    && nvPositions.every((pos, i) => i === 0 || pos > nvPositions[i - 1]),
  nvPositions.join(","));
// Step 74: the Step 73 evidence sentence is historical and stays
// exactly as written then (parity 2,688 keys, bundle about 386,500
// gzipped); current totals are pinned by the Step 74 combined gate,
// which reruns this script in full inside itself.
check("documentation exact numbers match this run",
  step73.includes(`Script passes ${checks + 2} checks, 0 failures`)
    && step73.includes(`${surfaces} surfaces, overflow 0, console errors 0, heading skips 0, headings inside buttons 0, broken aria references 0`)
    && step73.includes("register 21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY")
    && step73.includes("actions 51")
    && step73.includes("Language parity 2,688 keys, 0 missing")
    && step73.includes("bundle about 386,500 bytes gzipped")
    && step73.includes("headroom at least 6,000 under the 392,537 bound")
    && !step73.includes("STEP73_"),
  JSON.stringify({ checks: checks + 2, surfaces, i18nKeys, jsGzip, headroom }));
check("step 73 title translated in Simplified Chinese dictionary",
  loadZh(root).map.get("Step 73 accessibility semantics and focus") === "第 73 步无障碍语义与焦点");

const summary = {};
for (const [name, m] of Object.entries(metrics))
  summary[name] = { title: m.title, heads: m.heads, skips: m.skips, controls: m.controls, live: m.live.length };
console.log(JSON.stringify({ checks, failures, surfaces, i18nKeys, jsGzip, headroom, summary }, null, 2));
if (failures.length) process.exitCode = 1;
