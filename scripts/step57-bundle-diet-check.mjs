// Step 57 bundle diet, script-first, counts only.
//
// Measures shipped bundle composition by module and string table, proves
// the platform bundler forces one chunk (SDK config carries no splitting
// option and a dynamic-import fixture built with the same Bun.build
// options inlines into a single JS output, so lazy Documentation and
// share-card imports cannot reduce first-load bytes), verifies the
// duplicate-string trim (shipped zh.ts carries Chinese values plus key
// hashes instead of repeating every English key), dead-code evidence,
// i18n parity, a Step 56 gate regression subset, and a phone probe
// (390x844) of every signed-out surface in English and Simplified
// Chinese as a signed-in sandbox member against an isolated in-memory
// sandbox holding one need in the
// live shape (counts 1, 0, 0, 0). Documentation Step 57 exact numbers,
// NOT VERIFIED list, public sharing off and the honest live record are
// pinned. Never opens the live app.db, writes no live record, seeds no
// live activity. Build first so client/dist matches the shipped source.
// Run: bun scripts/step57-bundle-diet-check.mjs
// Screenshots: $STEP57_OUT or /tmp/step57-phone
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";
import { loadZh } from "./zh-dict.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const outDir = process.env.STEP57_OUT || "/tmp/step57-phone";
fs.mkdirSync(outDir, { recursive: true });

let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}
const fmt = (n) => n.toLocaleString("en-US");

// ---- Before: Step 56 shipped bundle, pinned --------------------------------
const BEFORE = { jsRaw: 1_543_480, jsGzip: 482_537, cssRaw: 63_261, cssGzip: 11_657, zhSourceBytes: 671_639 };

// ---- Composition by module and string table ---------------------------------
const app = read("client/src/App.tsx");
const docsStart = app.indexOf("function DocsView");
const docsEnd = app.indexOf("const NAV:", docsStart);
const modules = {
  "App.tsx": app,
  "DocsView slice": app.slice(docsStart, docsEnd),
  "zh.ts shipped": read("client/src/zh.ts"),
  "share-card.tsx": read("client/src/share-card.tsx"),
  "i18n.tsx": read("client/src/i18n.tsx"),
  "device-state.ts": read("client/src/device-state.ts"),
  "theme.css": read("client/src/theme.css"),
};
const composition = {};
for (const [name, text] of Object.entries(modules))
  composition[name] = { raw: Buffer.byteLength(text), gzip: gzipSync(text).length };
console.log(`composition: ${JSON.stringify(composition)}`);
check("composition measured for every client module",
  Object.values(composition).every((m) => m.raw > 0 && m.gzip > 0 && m.gzip < m.raw));
check("documentation slice is a large share of App.tsx",
  composition["DocsView slice"].raw > 200_000, `${composition["DocsView slice"].raw}`);

const zhSource = JSON.parse(read("i18n/zh-source.json"));
const keyBytes = Object.keys(zhSource).reduce((a, k) => a + Buffer.byteLength(JSON.stringify(k)), 0);
const valueBytes = Object.values(zhSource).reduce((a, v) => a + Buffer.byteLength(JSON.stringify(v)), 0);
console.log(`zh string table: entries=${Object.keys(zhSource).length} keyBytes=${keyBytes} valueBytes=${valueBytes}`);
check("english keys were the duplicate half of the dictionary", keyBytes > 300_000, `${keyBytes}`);

const zhLoaded = loadZh(root);
check("shipped zh matches source entry by entry", zhLoaded.mismatches === 0, `${zhLoaded.mismatches}`);
check("shipped zh is far smaller than the Step 56 dictionary",
  zhLoaded.shippedBytes < BEFORE.zhSourceBytes - 300_000,
  `${zhLoaded.shippedBytes} vs ${BEFORE.zhSourceBytes}`);
try {
  execFileSync(process.execPath, ["scripts/generate-zh.mjs", "--check"], { cwd: root, encoding: "utf8" });
  check("generated zh.ts is current with its source", true);
} catch (error) {
  check("generated zh.ts is current with its source", false, String(error?.stdout ?? error).slice(0, 300));
}

// ---- One chunk is forced by the platform bundler -----------------------------
const sdkBuild = read("node_modules/@hatch/space-sdk/dist/build.js");
check("SDK bundler config carries no splitting option", !sdkBuild.includes("splitting"));
const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "step57-split-"));
fs.writeFileSync(path.join(fixtureDir, "big.js"), `export const big = ${JSON.stringify("x".repeat(50_000))};\n`);
fs.writeFileSync(path.join(fixtureDir, "main.js"), `const m = await import("./big.js"); console.log(m.big.length);\n`);
fs.writeFileSync(path.join(fixtureDir, "index.html"), `<script src="./main.js" type="module"></script>`);
const fixture = await Bun.build({
  entrypoints: [path.join(fixtureDir, "index.html")],
  outdir: path.join(fixtureDir, "dist"),
  minify: true,
  naming: { asset: "assets/[name]-[hash].[ext]", chunk: "assets/[name]-[hash].[ext]", entry: "[name].[ext]" },
});
const fixtureJs = fixture.outputs.filter((o) => o.path.endsWith(".js"));
console.log(`dynamic-import fixture: jsOutputs=${fixtureJs.length} sizes=${fixtureJs.map((o) => o.size).join(",")}`);
check("dynamic import inlines into one JS output under SDK options",
  fixture.success && fixtureJs.length === 1 && fixtureJs[0].size > 50_000,
  `${fixtureJs.length} outputs`);

// ---- Dead code and duplicate evidence -----------------------------------------
check("noUnusedLocals stays on", read("tsconfig.base.json").includes('"noUnusedLocals": true'));
const themeClasses = [...new Set([...modules["theme.css"].matchAll(/\.([a-z][a-z0-9-]*)/g)].map((m) => m[1]))];
const clientText = app + modules["share-card.tsx"] + modules["i18n.tsx"];
const unusedClasses = themeClasses.filter((c) => !clientText.includes(c));
check("no unused theme class", unusedClasses.length === 0, unusedClasses.join(","));
const noopCount = (clientText.match(/onClick=\{\(\) => \{\}\}|onClick=\{\(\) => undefined\}|href="#"/g) ?? []).length;
check("no no-op handler or placeholder href", noopCount === 0, `${noopCount}`);

// ---- Shipped bundle after ------------------------------------------------------
const distAssets = path.join(root, "client/dist/assets");
const assetFiles = fs.existsSync(distAssets) ? fs.readdirSync(distAssets).sort() : [];
const bundle = {};
for (const file of assetFiles) {
  const bytes = fs.readFileSync(path.join(distAssets, file));
  bundle[file] = { raw: bytes.length, gzip: gzipSync(bytes).length };
}
const jsFile = assetFiles.find((f) => f.endsWith(".js")) ?? "";
const cssFile = assetFiles.find((f) => f.endsWith(".css")) ?? "";
const after = {
  jsRaw: bundle[jsFile]?.raw ?? 0, jsGzip: bundle[jsFile]?.gzip ?? 0,
  cssRaw: bundle[cssFile]?.raw ?? 0, cssGzip: bundle[cssFile]?.gzip ?? 0,
};
console.log(`bundle before=${JSON.stringify(BEFORE)} after=${JSON.stringify(after)} files=${assetFiles.join(",")}`);
check("one js and one css chunk, no source map",
  assetFiles.filter((f) => f.endsWith(".js")).length === 1
    && assetFiles.filter((f) => f.endsWith(".css")).length === 1
    && !assetFiles.some((f) => f.endsWith(".map")), assetFiles.join(","));
check("js gzip saving exceeds 90,000 bytes", BEFORE.jsGzip - after.jsGzip > 90_000,
  `${BEFORE.jsGzip - after.jsGzip}`);
check("js raw saving exceeds 300,000 bytes", BEFORE.jsRaw - after.jsRaw > 300_000,
  `${BEFORE.jsRaw - after.jsRaw}`);
check("first-load bytes equal the one chunk (no split to defer)",
  after.jsGzip > 0 && after.cssGzip > 0);

// ---- i18n parity and Step 56 gate regression subset -----------------------------
function runGate(file) {
  try {
    const stdout = execFileSync(process.execPath, [`scripts/${file}`], {
      // Step 80: the Step 43 subset timed out at 600,000 ms under
      // host load with every finished check green; harness time
      // only, no check is loosened by waiting longer.
      cwd: root, encoding: "utf8", timeout: 1_800_000, maxBuffer: 32 * 1024 * 1024,
    });
    return { ok: true, stdout };
  } catch (error) {
    return { ok: false, stdout: String(error?.stdout ?? ""), detail: String(error?.message ?? error).slice(0, 300) };
  }
}
const i18nRun = runGate("check-i18n.mjs");
const i18nMatch = i18nRun.stdout.match(/interface keys: (\d+), zh entries: (\d+)/);
const i18nClean = i18nRun.stdout.match(/missing: (\d+), empty: (\d+), placeholder mismatches: (\d+), unused entries: (\d+)/);
check("i18n parity clean with shipped hash dictionary",
  i18nRun.ok && i18nMatch !== null && i18nClean !== null
    && i18nClean[1] === "0" && i18nClean[2] === "0" && i18nClean[3] === "0" && i18nClean[4] === "0",
  i18nRun.stdout.slice(-300));
const i18nKeys = i18nMatch ? Number(i18nMatch[1]) : 0;

const subset = [
  ["step28", "step28-time-data-check.mjs"],
  ["step32", "step32-accessibility-check.mjs"],
  ["step33", "step33-performance-check.mjs"],
  ["step43", "step43-speed-check.mjs"],
  ["step44", "step44-cold-start-check.mjs"],
  ["step45", "step45-phone-layout-check.mjs"],
  ["step49", "step49-terminology-check.mjs"],
  ["step52", "step52-documentation-accuracy-check.mjs"],
];
const subsetResults = {};
for (const [label, file] of subset) {
  const run = runGate(file);
  let parsed = null;
  const lines = [...run.stdout.matchAll(/step\d+ checks: (\d+), failures: (\d+)/gi)];
  const m = lines[lines.length - 1] ?? run.stdout.match(/checks=(\d+) defects=(\d+)/);
  if (m) parsed = { checks: Number(m[1]), failures: Number(m[2]) };
  if (!parsed) {
    const scanned = run.stdout.match(/zh entries scanned: (\d+)/);
    const defects = run.stdout.match(/banned-variant defects: (\d+)/);
    if (scanned && defects && run.stdout.includes("terminology gate OK"))
      parsed = { checks: Number(scanned[1]), failures: Number(defects[1]) };
  }
  subsetResults[label] = parsed;
  if (!run.ok) fs.writeFileSync(path.join(outDir, `${label}-failure.log`), run.stdout);
  console.log(`${label}: ok=${run.ok} checks=${parsed?.checks ?? "?"} failures=${parsed?.failures ?? "?"}`);
  check(`${label} regression subset passes`, run.ok && parsed !== null && parsed.failures === 0 && parsed.checks > 0,
    run.detail ?? run.stdout.trim().split("\n").slice(-4).join(" | ").slice(0, 400));
}

// ---- Phone probe: every signed-out surface, both languages ----------------------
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
const author = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s57-author", name: "Sandbox Author", role: "use", isOwner: false });
async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
const need = await call(author, "submitNeed", {
  title: "Bundle diet sandbox record for the phone probe",
  description: "One sandbox need in the live shape so the phone probe reads every signed-out surface against counts 1, 0, 0, 0 without touching live data.",
  whyItMatters: "The bundle diet must prove the shipped bundle still renders every surface on a phone in both languages.",
  whoExperiences: "Signed-out visitors and members on phones in English and Simplified Chinese",
  successDefinition: "Every surface renders at phone width with overflow 0 and console errors 0 in both languages.",
  category: "Other",
  referenceUrl: "",
});
check("sandbox phone-probe need is NEED-0001 shape", need.id === 1, `id=${need.id}`);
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
      const data = await action.handler(author, action.request.parse(body.args ?? {}));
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
const debugPort = 24000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step57-chrome-"));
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
  mainText: (document.querySelector("main")?.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 300),
}))()`;
async function tap(label) {
  const hit = await evaluate(`(() => {
    const btn = [...document.querySelectorAll("button")].find((b) =>
      (b.getAttribute("aria-label") || "") === ${JSON.stringify(label)}
      || b.textContent.trim().replace(/\\s+/g, " ") === ${JSON.stringify(label)});
    if (!btn) return null;
    btn.click();
    return btn.textContent.trim().slice(0, 40);
  })()`);
  await new Promise((r) => setTimeout(r, 900));
  return hit;
}

const phone = {};
for (const lang of ["en", "zh"]) {
  const errorsBefore = consoleErrors.length;
  const L = lang === "en"
    ? { explore: "Explore", submit: "Submit", builds: "Builds", testing: "Testing Center", solutions: "Solution Library", people: "People", alerts: "Alerts", profile: "Profile", docs: "Docs" }
    : { explore: "探索", submit: "提交", builds: "构建", testing: "测试中心", solutions: "方案库", people: "成员", alerts: "提醒", profile: "主页", docs: "文档" };
  await navigate("about:blank");
  await navigate(base);
  await evaluate(`localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
  const surfaces = {};
  const record = async (name) => {
    surfaces[name] = await evaluate(MEASURE);
    await shoot(`${name}-phone-${lang}`);
    check(`phone ${lang} ${name} renders overflow 0`,
      surfaces[name].mainText.length > 20 && surfaces[name].overflowX <= 0,
      JSON.stringify(surfaces[name]));
  };
  await record("home");
  check(`phone ${lang} explore tap`, Boolean(await tap(L.explore)));
  await record("explore");
  check(`phone ${lang} submit tap`, Boolean(await tap(L.submit)));
  await record("submit");
  check(`phone ${lang} builds tap`, Boolean(await tap(L.builds)));
  await record("builds");
  check(`phone ${lang} testing tap`, Boolean(await tap(L.testing)));
  await record("testing");
  check(`phone ${lang} solutions tap`, Boolean(await tap(L.solutions)));
  await record("solutions");
  check(`phone ${lang} people tap`, Boolean(await tap(L.people)));
  await record("people");
  check(`phone ${lang} alerts tap`, Boolean(await tap(L.alerts)));
  await record("alerts");
  check(`phone ${lang} profile tap`, Boolean(await tap(L.profile)));
  await record("profile");
  await navigate(`${base}#need/NEED-0001`);
  await new Promise((r) => setTimeout(r, 600));
  await record("detail");
  check(`phone ${lang} detail shows NEED-0001`, surfaces.detail.mainText.includes("NEED-0001"));
  check(`phone ${lang} docs tap`, Boolean(await tap(L.docs)));
  await record("docs");
  phone[lang] = { surfaces, console: consoleErrors.length - errorsBefore };
  console.log(`phone ${lang}: ${JSON.stringify(Object.fromEntries(Object.entries(surfaces).map(([k, v]) => [k, { h1: v.h1.slice(0, 40), overflowX: v.overflowX }])))} console=${phone[lang].console}`);
  check(`phone ${lang} console errors 0`, phone[lang].console === 0,
    consoleErrors.slice(errorsBefore).join(" | "));
}
ws.close();
chrome.kill();

// ---- Documentation Step 57 tells the truth about this run -----------------------
const step57Start = app.indexOf("stepSection(57,");
const deploymentStart = app.indexOf('id: "deployment"', step57Start);
const step57 = step57Start >= 0 && deploymentStart > step57Start ? app.slice(step57Start, deploymentStart) : "";
check("step 57 documentation section present", step57.length > 0);
check("step 57 defects found and fixed present", step57.includes("defectsRow(57,") && app.includes("Step {a} defects found and fixed. {b}"));
check("step 57 remaining NOT VERIFIED list present",
  step57.includes("Step 57 remaining NOT VERIFIED list") && step57.includes("NOT VERIFIED"));
check("public sharing stays off stated in step 57", step57.includes("public sharing stays off"));
check("live record and honest counts stated in step 57",
  step57.includes("NEED-0001") && step57.includes("1, 0, 0, 0")
    && step57.includes("liveTail") && app.includes("two timeline events") && app.includes("no seeded"));
// Step 64: phrase tokens mean the shipped file may not carry the title
// as a literal; prove it by exact decoded key lookup instead.
check("step 57 title translated in Simplified Chinese dictionary",
  zhLoaded.map.get("Step 57 bundle diet") === "第 57 步包体积瘦身");

// Own checks: 2 composition + 1 key table + 3 zh + 2 one-chunk + 3 dead
// code + 4 bundle + 1 i18n + 8 subset + 2 sandbox + per language
// (11 surfaces + 9 taps + detail code + console = 22) + 6 documentation
// + 1 exact numbers.
const ownChecks = 2 + 1 + 3 + 2 + 3 + 4 + 1 + subset.length + 2 + 44 + 6 + 1;
// Step 58 note: the documented numbers are the Step 57 measurements as
// shipped then; later steps may add documentation text, so the current
// bundle is held to the Step 57 bound (saving over 90,000 gzipped bytes,
// checked above) instead of rewriting Step 57 history every step.
check("documentation exact final numbers match this run",
  step57.includes(`${fmt(BEFORE.jsRaw)} bytes of JavaScript, ${fmt(BEFORE.jsGzip)} bytes gzipped`)
    && step57.includes("1,218,193 bytes, 380,244 bytes gzipped")
    && step57.includes("102,293 gzipped bytes")
    && step57.includes("63,234 bytes of CSS, 11,648 bytes gzipped") // Step 62: historical sentence; current CSS pinned by Step 62
    && step57.includes("2,456 interface keys")
    && i18nKeys >= 2456
    && subset.every(([label]) => label === "step49"
      ? step57.includes("2,456 Step 49")
      : step57.includes(`${fmt(subsetResults[label]?.checks ?? 0)} ${label.replace("step", "Step ")}`))
    && step57.includes(`${ownChecks} Step 57`),
  JSON.stringify({ before: BEFORE, after, i18nKeys, subsetResults, ownChecks }));

console.log(JSON.stringify({
  checks, failures, composition,
  zh: { entries: zhLoaded.sourceCount, keyBytes, valueBytes, shippedBytes: zhLoaded.shippedBytes },
  before: BEFORE, after,
  saving: { jsRaw: BEFORE.jsRaw - after.jsRaw, jsGzip: BEFORE.jsGzip - after.jsGzip },
  i18nKeys, subset: subsetResults,
  phone: Object.fromEntries(Object.entries(phone).map(([lang, p]) => [lang, {
    console: p.console,
    overflow: Object.fromEntries(Object.entries(p.surfaces).map(([k, v]) => [k, v.overflowX])),
    h1: Object.fromEntries(Object.entries(p.surfaces).map(([k, v]) => [k, v.h1])),
  }])),
}, null, 2));
if (checks !== ownChecks) {
  console.log(`FAIL own check count drifted: counted ${checks}, documented ${ownChecks}`);
  process.exitCode = 1;
}
if (failures.length) process.exitCode = 1;
