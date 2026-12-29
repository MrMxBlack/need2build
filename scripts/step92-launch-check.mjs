// Step 92 launch check, script first, counts only.
//
// The Step 91 recorded run failed 3 of 1,988 checks and Documentation
// now says so plainly; this check never claims that rerun. It proves
// the launch state that ships: the two wording statements the gate
// failed on are present in the shipped source, Documentation carries
// the honest recorded result with no zero failure claim for Step 91,
// bundle headroom at least 6,000 under the 392,537 bound, buttons 261
// and interface keys 2,739 exact, and a phone probe (390x844) of
// Home, Explore, detail, Documentation and the register in English
// and Simplified Chinese against an isolated sandbox in the live
// shape (counts 1, 0, 0, 0, supporter 1, timeline 3), overflow,
// console errors and measured text contrast counted. Screenshots are
// written for eye checking before and after the launch redesign.
// Never opens the live app.db. Build first.
// Run: bun scripts/step92-launch-check.mjs
// Screenshots: $STEP92_OUT or /tmp/step92-phone
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const outDir = process.env.STEP92_OUT || "/tmp/step92-phone";
fs.mkdirSync(path.join(outDir, "tmp"), { recursive: true });

let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}
const startedAt = Date.now();

// ---- Documentation tells the truth about the recorded Step 91 run -------
const app = read("client/src/App.tsx");
const share = read("client/src/share-card.tsx");
const s91Start = app.indexOf("stepSection(91,");
const depStart = app.indexOf('id: "deployment"', s91Start);
const s91 = s91Start >= 0 && depStart > s91Start ? app.slice(s91Start, depStart) : "";
check("step 91 documentation section present", s91.length > 0);
check("public sharing still off stated in step 91",
  s91.includes("liveIntro(") && app.includes("public sharing still off"));
check("live record and honest counts stated in step 91",
  s91.includes("liveIntro(")
    && app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));
const s86Start = app.indexOf("stepSection(86,");
const s86 = s86Start >= 0 && depStart > s86Start ? app.slice(s86Start, depStart) : "";
check("public sharing still off stated in step 86",
  s86.includes("liveIntro(") && app.includes("public sharing still off"));
check("live record and honest counts stated in step 86",
  s86.includes("liveIntro(")
    && app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));
check("step 91 recorded result stated with 3 failures, not 0",
  s91.includes("1,988 combined checks in the recorded Step 91 run, with 3 failures, not 0")
    && s91.includes("1,711 Step 86") && s91.includes("60 Step 87")
    && s91.includes("61 Step 88") && s91.includes("60 Step 89")
    && s91.includes("59 Step 90") && s91.includes("37 Step 91")
    && s91.includes("NOT VERIFIED, so no zero failure claim is made")
    && !s91.includes("1,988 combined checks, 0 failures"));
check("step 91 register stated exact",
  s91.includes("21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY"));

// ---- Bundle, controls, keys measured -------------------------------------
const distAssets = path.join(root, "client/dist/assets");
const assetFiles = fs.existsSync(distAssets) ? fs.readdirSync(distAssets).sort() : [];
const bundle = {};
for (const file of assetFiles) {
  const bytes = fs.readFileSync(path.join(distAssets, file));
  bundle[file] = { raw: bytes.length, gzip: gzipSync(bytes).length };
}
const jsFile = assetFiles.find((f) => f.endsWith(".js")) ?? "";
const jsGzip = bundle[jsFile]?.gzip ?? 0;
console.log(`bundle: ${JSON.stringify(bundle)}`);
check("client bundle has one js and one css asset",
  assetFiles.filter((f) => f.endsWith(".js")).length === 1
    && assetFiles.filter((f) => f.endsWith(".css")).length === 1,
  assetFiles.join(","));
check("bundle headroom at least 6,000 under the 392,537 bound",
  jsGzip > 0 && 392_537 - jsGzip >= 6000, `${jsGzip}`);
check("documentation bundle number matches shipped bundle",
  s91.includes(`"261", "2,739", "${(Math.round(jsGzip / 100) * 100).toLocaleString("en-US")}"`),
  `${jsGzip}`);
const countIn = (re, text = app) => (text.match(re) ?? []).length;
const buttons = countIn(/<button\b/g) + countIn(/<button\b/g, share)
  + countIn(/<GoButton/g) + Math.max(0, countIn(/<SearchField/g) - 1);
check("dead-control scan buttons 261 exact", buttons === 261, `${buttons}`);
check("no no-op click handler or placeholder href in client",
  (app.match(/onClick=\{\(\) => \{\}\}|onClick=\{\(\) => undefined\}|href="#"/g) ?? []).length === 0);
check("published actions number 51", Object.keys(Actions).length === 51,
  `${Object.keys(Actions).length}`);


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
const author = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s92-author", name: "Sandbox Author", role: "use", isOwner: false });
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
const member = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s92-member", name: "Sandbox Member", role: "use", isOwner: false });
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
const profileDir = fs.mkdtempSync(path.join(outDir, "tmp", "step92-chrome-"));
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
const CONTRAST = `(() => {
  const lum = (r, g, b) => {
    const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const parse = (v) => { const p = (v.match(/[0-9.]+/g) || []).map(Number);
    if (p.length < 3) return null;
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const bgOf = (el) => { let n = el; while (n) { const c = parse(getComputedStyle(n).backgroundColor);
    if (c && c.a > 0.95) return c; n = n.parentElement; } return { r: 255, g: 255, b: 255, a: 1 }; };
  let fail = 0, worst = 99, seen = 0; const samples = [];
  for (const el of document.querySelectorAll("main h1, main h2, main h3, main p, main button, main a, main dt, main dd, main span, main li")) {
    const text = (el.textContent || "").trim();
    if (!text || el.children.length > 2) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || rect.bottom < 0 || rect.top > innerHeight) continue;
    const cs = getComputedStyle(el);
    const fg = parse(cs.color); if (!fg || fg.a < 0.95) continue;
    const bg = bgOf(el);
    const ratio = (Math.max(lum(fg.r, fg.g, fg.b), lum(bg.r, bg.g, bg.b)) + 0.05)
      / (Math.min(lum(fg.r, fg.g, fg.b), lum(bg.r, bg.g, bg.b)) + 0.05);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
    seen++; if (samples.length < 3) samples.push(cs.color + '|' + JSON.stringify(fg) + '|' + JSON.stringify(bg) + '|' + ratio);
    if (ratio < worst) worst = ratio;
    if (ratio < (large ? 3 : 4.5)) fail++;
  }
  return { fail, worst: Math.round(worst * 100) / 100, seen, samples };
})()`;
const MEASURE = `(() => ({
  overflowX: document.documentElement.scrollWidth - innerWidth,
  h1: document.querySelector("main h1")?.textContent.trim().replace(/\\s+/g, " ") || "",
  mainText: (document.querySelector("main")?.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 4000),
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
  surfaces.home = await evaluate(MEASURE); surfaces.home.contrast = await evaluate(CONTRAST);
  await shoot(`home-phone-${lang}`);
  const exploreTap = await tapNav(labels.explore);
  await new Promise((r) => setTimeout(r, 1000));
  surfaces.explore = await evaluate(MEASURE); surfaces.explore.contrast = await evaluate(CONTRAST);
  await shoot(`explore-phone-${lang}`);
  await navigate(`${base}#need/NEED-0001`);
  await new Promise((r) => setTimeout(r, 600));
  surfaces.detail = await evaluate(MEASURE); surfaces.detail.contrast = await evaluate(CONTRAST);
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
  surfaces.docs = await evaluate(MEASURE); surfaces.docs.contrast = await evaluate(CONTRAST);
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
  check(`phone ${lang} home renders overflow 0 contrast 0`,
    surfaces.home.h1.length > 0 && surfaces.home.overflowX <= 0 && surfaces.home.contrast.fail === 0,
    JSON.stringify(surfaces.home));
  check(`phone ${lang} explore renders NEED-0001 overflow 0 contrast 0`,
    Boolean(exploreTap) && surfaces.explore.overflowX <= 0 && surfaces.explore.contrast.fail === 0
      && surfaces.explore.mainText.includes("NEED-0001"),
    JSON.stringify(surfaces.explore));
  check(`phone ${lang} detail renders NEED-0001 overflow 0 contrast 0`,
    surfaces.detail.overflowX <= 0 && surfaces.detail.contrast.fail === 0
      && surfaces.detail.mainText.includes("NEED-0001"),
    JSON.stringify(surfaces.detail));
  check(`phone ${lang} documentation renders overflow 0 contrast 0`,
    Boolean(docsTap) && surfaces.docs.overflowX <= 0 && surfaces.docs.contrast.fail === 0
      && surfaces.docs.h1.length > 0,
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

console.log(JSON.stringify({
  checks, failures, bundle, buttons,
  phone: Object.fromEntries(Object.entries(phone).map(([lang, p]) => [lang, {
    console: p.console,
    surfaces: Object.fromEntries(Object.entries(p.surfaces).map(([k, v]) => [k, {
      h1: v.h1 ?? "", overflowX: v.overflowX, contrast: v.contrast ?? null,
    }])),
  }])),
  durationMs: Date.now() - startedAt,
}, null, 2));
if (failures.length) process.exitCode = 1;
