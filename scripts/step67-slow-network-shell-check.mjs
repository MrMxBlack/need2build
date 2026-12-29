// Step 67 slow network shell, script first, counts only.
//
// The hunt measured three inside defects on the shipped bundle before
// fixing: slow network (slow 3G cold load blank 10,163 ms to first
// text, 64 of 65 samples empty), screen reader semantics (unnamed
// controls 0 on Home, Explore, detail and Documentation in both
// languages, one heading skip on Explore), and premium phone design
// (overflow 0, past-edge 0, small targets only the skip link, one
// 42 px card button and labelled checkboxes, tiny chip text). Slow
// network was worst by far, so this step fixes that one: an inline
// shell in index.html paints the wordmark and a bilingual loading
// line while the bundle loads, and React replaces it on first render.
// Bundle diet keeps headroom: phrase tokens moved from the three-byte
// private-use range to two-byte U+0100 to U+01FF, wording exact, and
// the identical Steps 64 to 67 NOT VERIFIED wording ships once.
//
// This script proves, against an isolated in-memory sandbox holding
// one need in the live shape (counts 1, 0, 0, 0, supporter 1,
// timeline 3): the shell is inline in source and shipped HTML with no
// extra request; on a simulated slow 3G link (400 kbps, 400 ms
// latency, CPU throttled 4x, fulfilment delayed by latency plus
// gzipped bytes over rate, the transfer completion time a real slow
// link takes) shell text lands within 3,000 ms, first contentful
// paint follows, the heading lands after 6,000 ms, and the shell is
// replaced; semantics and design counts on Home in both languages;
// phone Home, detail and Documentation register in English and
// Simplified Chinese with overflow and console errors counted;
// register 16 items, 8 fixed, 5 NOT VERIFIED, 3 NOT READY; i18n
// parity; bundle headroom at least 6,000 under the 392,537 bound.
// It never opens the live app.db and seeds no live activity. Build
// first so client/dist and server/dist match source.
// Run: bun scripts/step67-slow-network-shell-check.mjs
// Screenshots: $STEP67_OUT or /tmp/step67-shell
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
const outDir = process.env.STEP67_OUT || "/tmp/step67-shell";
fs.mkdirSync(outDir, { recursive: true });
let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}

// ---- Shell inline in source and shipped HTML -------------------------------
const indexSrc = read("client/index.html");
const indexDist = read("client/dist/index.html");
for (const [label, html] of [["source", indexSrc], ["dist", indexDist]]) {
  check(`shell present in ${label} html with bilingual loading line`,
    html.includes("n2b-shell") && html.includes('role="status"')
      && html.includes("Loading… · 加载中…")
      && html.includes("正在加载 NEED2BUILD")
      && html.includes("<noscript>"));
}
check("shell adds no extra request: module script plus Step 68 inline failure guard, inline style only",
  (indexSrc.match(/<script/g) ?? []).length === 2
    && indexSrc.includes("Still loading, or the load failed")
    && indexSrc.includes("<style>")
    && !indexSrc.includes('rel="stylesheet"'));
check("shell colours match theme tokens",
  indexSrc.includes("#0c1f18") && indexSrc.includes("#ff8a66")
    && indexSrc.includes("prefers-reduced-motion"));

// ---- Register, actions, token range -----------------------------------------
const app = read("client/src/App.tsx");
const regStart = app.indexOf("function ShortcomingsRegister()");
const regEnd = app.indexOf("function AdminView(", regStart);
const reg = regStart >= 0 && regEnd > regStart ? app.slice(regStart, regEnd) : "";
const countStatus = (s) => (reg.match(new RegExp(`status: "${s}"`, "g")) ?? []).length;
check("register 21 items 13 fixed 5 NOT VERIFIED 3 NOT READY",
  countStatus("fixed") === 13 && countStatus("not_verified") === 5 && countStatus("not_ready") === 3,
  `${countStatus("fixed")}/${countStatus("not_verified")}/${countStatus("not_ready")}`);
check("slow network register item present",
  reg.includes('tr("Slow network first paint")'));
check("published actions number 51", Object.keys(Actions).length === 51,
  `${Object.keys(Actions).length}`);
const zhSrc = read("client/src/zh.ts");
const newTokens = (zhSrc.match(/[\u0100-\u02FF]/g) ?? []).length;
const oldTokens = (zhSrc.match(/[\uE000-\uE0FF]/g) ?? []).length;
check("phrase tokens in two-byte range, none in private-use range",
  newTokens > 10000 && oldTokens === 0, `${newTokens}/${oldTokens}`);

// ---- i18n parity -------------------------------------------------------------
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

// ---- Bundle headroom ----------------------------------------------------------
const distAssets = path.join(root, "client/dist/assets");
const assetFiles = fs.readdirSync(distAssets).sort();
const jsFile = assetFiles.find((f) => f.endsWith(".js")) ?? "";
const jsBytes = fs.readFileSync(path.join(distAssets, jsFile));
const jsGzip = gzipSync(jsBytes).length;
const headroom = 392_537 - jsGzip;
check("one js and one css asset, no source map",
  assetFiles.filter((f) => f.endsWith(".js")).length === 1
    && assetFiles.filter((f) => f.endsWith(".css")).length === 1
    && !assetFiles.some((f) => f.endsWith(".map")),
  assetFiles.join(","));
check("bundle headroom at least 6,000 under the 392,537 bound",
  headroom >= 6000, `gzip=${jsGzip} headroom=${headroom}`);

// ---- Sandbox: one need in the live shape --------------------------------------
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
const author = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s67-author", name: "Sandbox Author", role: "use", isOwner: false });
const member = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s67-member", name: "Sandbox Member", role: "use", isOwner: false });
const need = await call(author, "submitNeed", {
  title: "Slow network shell sandbox record",
  description: "One sandbox need in the live shape so the slow network probe and phone surfaces read counts 1, 0, 0, 0 without touching live data.",
  whyItMatters: "The shell must paint on a slow link while the bundle loads.",
  whoExperiences: "Phone visitors on slow networks in English and Simplified Chinese",
  successDefinition: "Shell text within 3,000 ms on slow 3G, heading after 6,000 ms, overflow 0, console errors 0.",
  category: "Other",
  referenceUrl: "",
});
check("sandbox need is NEED-0001 shape", need.id === 1, `id=${need.id}`);
await call(member, "toggleSupport", { needId: need.id, supported: true });
await call(author, "editNeed", {
  needId: need.id,
  title: "Slow network shell sandbox record",
  description: "One sandbox need in the live shape so the slow network probe and phone surfaces read counts 1, 0, 0, 0, supporter 1 and timeline 3 without touching live data.",
  whyItMatters: "The shell must paint on a slow link while the bundle loads.",
  whoExperiences: "Phone visitors on slow networks in English and Simplified Chinese",
  successDefinition: "Shell text within 3,000 ms on slow 3G, heading after 6,000 ms, overflow 0, console errors 0.",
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

// ---- Browser harness -----------------------------------------------------------
const distDir = path.join(root, "client/dist");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const base = "http://need2build.sandbox/";
let throttle = null;
async function fulfil(request) {
  const url = new URL(request.url);
  if (url.pathname === "/actions" && request.method === "POST") {
    const parsed = JSON.parse(request.postData || "{}");
    const action = Actions[parsed.action];
    if (throttle) await new Promise((r) => setTimeout(r, throttle.latencyMs));
    if (!action) return { status: 404, contentType: "application/json", body: JSON.stringify({ error: "unknown action" }) };
    try {
      const data = await action.handler(ctx(undefined), action.request.parse(parsed.args ?? {}));
      return { status: 200, contentType: "application/json", body: JSON.stringify({ data: action.response.parse(data) }) };
    } catch (error) {
      return { status: 400, contentType: "application/json", body: JSON.stringify({ error: String(error?.message || error) }) };
    }
  }
  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.join(distDir, rel);
  if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
    return { status: 404, contentType: "text/plain", body: "not found" };
  const bytes = fs.readFileSync(file);
  if (throttle) {
    const wire = /\.(js|css)$/.test(file) ? gzipSync(bytes).length : bytes.length;
    await new Promise((r) => setTimeout(r, throttle.latencyMs + (wire / throttle.rate) * 1000));
  }
  return { status: 200, contentType: mime[path.extname(file)] || "application/octet-stream", body: bytes };
}

const chromeBin = process.env.CHROME_BIN || "/opt/meta-chromium/chrome";
const debugPort = 27000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step67-chrome-"));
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

async function waitFor(fn, timeoutMs = 30000, stepMs = 150) {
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
    consoleErrors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || "exception");
  } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
    consoleErrors.push(msg.params.entry.text || "log error");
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
await cdp("Log.enable");
await cdp("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
// In-page marks: when shell text and the first heading appear, and FCP.
await cdp("Page.addScriptToEvaluateOnNewDocument", {
  source: `window.__marks = {};
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          if (e.name === "first-contentful-paint" && !window.__marks.fcp)
            window.__marks.fcp = e.startTime;
      }).observe({ type: "paint", buffered: true });
    } catch {}
    const timer = setInterval(() => {
      if (!window.__marks.shell && document.querySelector(".n2b-shell"))
        window.__marks.shell = performance.now();
      if (!window.__marks.h1 && document.querySelector("main h1")) {
        window.__marks.h1 = performance.now();
        clearInterval(timer);
      }
    }, 50);`,
});
async function evaluate(expression) {
  const result = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails)
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluate failed");
  return result.result.value;
}
async function navigate(url) {
  await cdp("Page.navigate", { url });
  await waitFor(async () => (await evaluate("location.href")) === url
    && (await evaluate("document.readyState")) === "complete");
  await new Promise((r) => setTimeout(r, 900));
}
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const file = path.join(outDir, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  return fs.statSync(file).size;
}

// ---- Slow 3G cold load ----------------------------------------------------------
throttle = { rate: 50_000, latencyMs: 400 };
await cdp("Emulation.setCPUThrottlingRate", { rate: 4 });
const slowErrorsBefore = consoleErrors.length;
const navPromise = cdp("Page.navigate", { url: base });
// Screenshot the shell mid-load, after CSS lands and before the bundle.
await new Promise((r) => setTimeout(r, 2600));
const shellShotBytes = await shoot("shell-slow3g-phone").catch(() => 0);
await navPromise;
await waitFor(async () => (await evaluate("document.readyState")) === "complete", 60000);
await new Promise((r) => setTimeout(r, 1500));
const marks = await evaluate(`({ ...window.__marks,
  shellGone: !document.querySelector(".n2b-shell"),
  h1Text: document.querySelector("main h1")?.textContent.trim().slice(0, 60) || "",
  overflowX: document.documentElement.scrollWidth - innerWidth })`);
const slowHomeShot = await shoot("home-slow3g-phone");
console.log(`slow3g marks: ${JSON.stringify(marks)}`);
check("shell text within 3,000 ms on slow 3G",
  marks.shell > 0 && marks.shell <= 3000, `shell=${Math.round(marks.shell ?? -1)}`);
check("first contentful paint within 3,500 ms, before heading",
  marks.fcp > 0 && marks.fcp <= 3500 && marks.fcp < marks.h1,
  `fcp=${Math.round(marks.fcp ?? -1)} h1=${Math.round(marks.h1 ?? -1)}`);
check("heading after 6,000 ms, shell at least 4,000 ms earlier",
  marks.h1 > 6000 && marks.h1 - marks.shell >= 4000,
  `shell=${Math.round(marks.shell ?? -1)} h1=${Math.round(marks.h1 ?? -1)}`);
check("shell replaced by the app, heading rendered, overflow 0",
  marks.shellGone && marks.h1Text.length > 0 && marks.overflowX <= 0,
  JSON.stringify(marks));
check("shell and slow home screenshots captured",
  shellShotBytes > 1000 && slowHomeShot > 1000, `${shellShotBytes}/${slowHomeShot}`);
check("slow load console errors 0", consoleErrors.length === slowErrorsBefore,
  consoleErrors.slice(slowErrorsBefore).join(" | "));
throttle = null;
await cdp("Emulation.setCPUThrottlingRate", { rate: 1 });

// ---- Phone surfaces, semantics and design counts, both languages ---------------
const MEASURE = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const interactive = [...document.querySelectorAll("button, a[href], input, select, textarea, summary")]
    .filter(vis).filter((el) => el.tabIndex >= 0);
  const unnamed = interactive.filter((el) =>
    !(el.getAttribute("aria-label") || el.innerText || el.value || "").trim()
    && !el.labels?.length && !el.getAttribute("aria-labelledby")).length;
  return {
    overflowX: document.documentElement.scrollWidth - innerWidth,
    h1: document.querySelector("main h1")?.textContent.trim().replace(/\\s+/g, " ") || "",
    mainText: (document.querySelector("main")?.textContent || "").replace(/\\s+/g, " ").slice(0, 300),
    unnamed,
    interactive: interactive.length,
  };
})()`;
const phone = {};
for (const lang of ["en", "zh"]) {
  const errorsBefore = consoleErrors.length;
  const labels = lang === "en" ? { docs: "Docs" } : { docs: "文档" };
  await navigate("about:blank");
  await navigate(base);
  await evaluate(`localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
  const surfaces = {};
  surfaces.home = await evaluate(MEASURE);
  await shoot(`home-phone-${lang}`);
  await navigate(`${base}#need/NEED-0001`);
  await new Promise((r) => setTimeout(r, 600));
  surfaces.detail = await evaluate(MEASURE);
  await shoot(`detail-phone-${lang}`);
  const docsTap = await evaluate(`(() => {
    const btn = [...document.querySelectorAll("button")].find((b) =>
      (b.getAttribute("aria-label") || "") === ${JSON.stringify(labels.docs)}
      || b.textContent.trim() === ${JSON.stringify(labels.docs)});
    if (!btn) return null;
    btn.click();
    return btn.textContent.trim().slice(0, 40);
  })()`);
  await new Promise((r) => setTimeout(r, 1000));
  await evaluate(`document.getElementById("docs-step-67")?.scrollIntoView(); true`);
  await new Promise((r) => setTimeout(r, 600));
  surfaces.docs = await evaluate(`(() => {
    const rows = [...document.querySelectorAll("[data-shortcoming]")];
    return {
      overflowX: document.documentElement.scrollWidth - innerWidth,
      h1: document.querySelector("main h1")?.textContent.trim() || "",
      rows: rows.length,
      fixed: rows.filter((r) => r.dataset.shortcoming === "fixed").length,
      notVerified: rows.filter((r) => r.dataset.shortcoming === "not_verified").length,
      notReady: rows.filter((r) => r.dataset.shortcoming === "not_ready").length,
      gate: document.querySelector("[data-launch-gate]")?.dataset.launchGate || "",
      step67: Boolean(document.getElementById("docs-step-67")),
    };
  })()`);
  await shoot(`docs-step67-phone-${lang}`);
  phone[lang] = { surfaces, console: consoleErrors.length - errorsBefore };
  console.log(`phone ${lang}: ${JSON.stringify(surfaces)} console=${phone[lang].console}`);
  check(`phone ${lang} home renders, unnamed controls 0, overflow 0`,
    surfaces.home.h1.length > 0 && surfaces.home.unnamed === 0 && surfaces.home.overflowX <= 0,
    JSON.stringify(surfaces.home));
  check(`phone ${lang} detail renders NEED-0001, overflow 0`,
    surfaces.detail.mainText.includes("NEED-0001") && surfaces.detail.overflowX <= 0,
    JSON.stringify(surfaces.detail));
  check(`phone ${lang} documentation step 67 and register 21 rows 13/5/3, gate not ready, overflow 0`,
    Boolean(docsTap) && surfaces.docs.step67 && surfaces.docs.rows === 21
      && surfaces.docs.fixed === 13 && surfaces.docs.notVerified === 5
      && surfaces.docs.notReady === 3 && surfaces.docs.gate === "not-ready"
      && surfaces.docs.overflowX <= 0,
    JSON.stringify(surfaces.docs));
  check(`phone ${lang} console errors 0`, phone[lang].console === 0,
    consoleErrors.slice(errorsBefore).join(" | "));
}
ws.close();
chrome.kill();

// ---- Documentation Step 67 tells the truth --------------------------------------
const step67Start = app.indexOf("stepSection(67,");
const deploymentStart = app.indexOf('id: "deployment"', step67Start);
const step67 = step67Start >= 0 && deploymentStart > step67Start
  ? app.slice(step67Start, deploymentStart) : "";
check("step 67 documentation section present", step67.length > 0);
check("step 67 defects found and fixed present with measured before counts",
  step67.includes("defectsRow(67,") && app.includes("Step {a} defects found and fixed. {b}")
    && step67.includes("10,163 ms")
    && step67.includes("64 of 65"));
const nvLabels = [
  "Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED",
  "Phone pack unticked on a real phone",
  "Chinese review, unopened link liveness, automatic restore, email or push alerts as registered",
];
const nvPositions = nvLabels.map((label) => app.indexOf(label));
check("step 67 ordered remaining NOT VERIFIED list present in exact order",
  step67.includes("nvRow(67)")
    && app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:")
    && nvPositions.every((pos) => pos >= 0)
    && nvPositions.every((pos, i) => i === 0 || pos > nvPositions[i - 1]),
  nvPositions.join(","));
check("public sharing still off and live record stated in step 67",
  (step67.includes("liveIntro(") || step67.includes("huntIntro(")) && app.includes("public sharing still off")
    && app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));
const fmt = (n) => n.toLocaleString("en-US");
// Step 71: the Step 67 evidence sentence is historical and stays
// exactly as written then (parity 2,636 keys, bundle about
// 385,500 gzipped); current totals are pinned by Step 71.
check("documentation exact numbers match this run",
  step67.includes(`Script passes ${checks + 2} checks, 0 failures`)
    && step67.includes("shell text within 3,000 ms on slow 3G, heading after 6,000 ms")
    && step67.includes("register 16 items, 8 fixed, 5 NOT VERIFIED and 3 NOT READY")
    && step67.includes("actions 51")
    && step67.includes("Phone: 6 surfaces in English and Simplified Chinese, overflow 0, console errors 0")
    && step67.includes("Language parity 2,636 keys, 0 missing")
    && step67.includes("bundle about 385,500 bytes gzipped")
    && step67.includes("headroom at least 6,000 under the 392,537 bound")
    && !step67.includes("STEP67_"),
  JSON.stringify({ checks: checks + 2, i18nKeys, jsGzip, headroom }));
check("step 67 title translated in Simplified Chinese dictionary",
  loadZh(root).map.get("Step 67 slow network shell") === "第 67 步慢网络外壳");

console.log(JSON.stringify({
  checks, failures,
  marks: { shell: Math.round(marks.shell ?? -1), fcp: Math.round(marks.fcp ?? -1), h1: Math.round(marks.h1 ?? -1) },
  i18nKeys, jsGzip, headroom, newTokens,
  phone: Object.fromEntries(Object.entries(phone).map(([lang, p]) => [lang, {
    console: p.console,
    overflow: Object.fromEntries(Object.entries(p.surfaces).map(([k, v]) => [k, v.overflowX])),
  }])),
}, null, 2));
if (failures.length) process.exitCode = 1;
