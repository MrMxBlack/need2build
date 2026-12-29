// Step 63 shortcomings register and launch gate, sandbox only.
//
// Proves, script first and counts only: the register inside the product
// reconciles at 16 items (8 fixed, 5 NOT VERIFIED, 3 NOT READY; Step 64
// added the link-marks item, Step 65 the self-support item, Step 67
// the slow-network shell item) in
// English and Simplified Chinese, in Documentation for everyone and in
// Moderation for the owner; the launch readiness gate cannot read ready
// while sharing is off/unconfirmed or the real public link is absent,
// reads ready only with both, falls back when the link clears, and
// refuses non-owners; the owner phone check pack carries 6 steps and
// ticks persist on the device. Phone renders at 390x844 with overflow
// and console errors counted. It never opens the live app.db, seeds no
// live activity and changes no sharing state. Build first so
// client/dist and server/dist match source.
// Run: bun scripts/step63-shortcomings-register-check.mjs
// Screenshots: $STEP63_OUT or /tmp/step63-register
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
const outDir = process.env.STEP63_OUT || "/tmp/step63-register";
fs.mkdirSync(outDir, { recursive: true });
let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}

// ---- Register source counts reconcile --------------------------------------
const app = read("client/src/App.tsx");
const regStart = app.indexOf("function ShortcomingsRegister()");
const regEnd = app.indexOf("function AdminView(", regStart);
const reg = regStart >= 0 && regEnd > regStart ? app.slice(regStart, regEnd) : "";
check("register component present", reg.length > 0);
const countStatus = (s) => (reg.match(new RegExp(`status: "${s}"`, "g")) ?? []).length;
check("register source 13 fixed after Step 73", countStatus("fixed") === 13, `${countStatus("fixed")}`);
check("register source 5 NOT VERIFIED", countStatus("not_verified") === 5, `${countStatus("not_verified")}`);
check("register source 3 NOT READY", countStatus("not_ready") === 3, `${countStatus("not_ready")}`);
check("every register item carries reason and next owner action",
  (reg.match(/reason: tr\(/g) ?? []).length === 21 && (reg.match(/next: tr\(/g) ?? []).length === 21);
check("phone pack source 6 steps", (reg.match(/id: "(screenshot-publish|share-download|invite-copy|keyboard|landscape|large-text)"/g) ?? []).length === 6);
check("register rendered in owner Moderation and Documentation",
  app.includes('id="admin-shortcomings"') && app.includes('{ kind: "register" }'));

// ---- i18n parity ------------------------------------------------------------
let i18nKeys = 0;
try {
  const out = execFileSync(process.execPath, ["scripts/check-i18n.mjs"], { cwd: root, encoding: "utf8", timeout: 300_000 });
  const m = out.match(/interface keys: (\d+), zh entries: (\d+)/);
  const clean = out.match(/missing: (\d+), empty: (\d+), placeholder mismatches: (\d+), unused entries: (\d+)/);
  i18nKeys = m ? Number(m[1]) : 0;
  check("i18n parity 0 missing empty placeholder unused",
    Boolean(m && clean) && m[1] === m[2] && clean.slice(1).every((n) => n === "0"), out.slice(-200));
} catch (e) {
  check("i18n parity 0 missing empty placeholder unused", false, String(e?.stdout ?? e).slice(-200));
}
const zh = loadZh(root).map;
check("register title translated", zh.get("Shortcomings register and launch gate") === "不足登记与发布门禁");
check("gate NOT READY translated", zh.get("NOT READY") === "未就绪" && zh.get("NOT VERIFIED") === "未验证");

// ---- Bundle under bound ------------------------------------------------------
const distAssets = path.join(root, "client/dist/assets");
const assetFiles = fs.existsSync(distAssets) ? fs.readdirSync(distAssets).sort() : [];
const jsFile = assetFiles.find((f) => f.endsWith(".js")) ?? "";
const jsBytes = jsFile ? fs.readFileSync(path.join(distAssets, jsFile)) : Buffer.alloc(0);
const jsGzip = gzipSync(jsBytes).length;
console.log(`bundle js raw=${jsBytes.length} gzip=${jsGzip} headroom=${392_537 - jsGzip}`);
check("one js chunk, gzip under 392,537 bound", assetFiles.filter((f) => f.endsWith(".js")).length === 1 && jsGzip > 0 && jsGzip < 392_537, `${jsGzip}`);

// ---- Sandbox gate sequence ---------------------------------------------------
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
const ownerViewer = { source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true };
const memberViewer = { source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s63-member", name: "Sandbox Member", role: "use", isOwner: false };
const owner = ctx(ownerViewer);
const member = ctx(memberViewer);
async function call(c, name, args = {}) {
  const action = Actions[name];
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
async function attempt(c, name, args = {}) {
  try { return { ok: true, data: await call(c, name, args) }; }
  catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
}
const initial = await call(ctx(undefined), "getLaunchLink");
check("gate starts not ready, no link, unconfirmed",
  initial.url === null && initial.sharingConfirmed === false && initial.launchReady === false, JSON.stringify(initial));
const memberSet = await attempt(member, "setLaunchLink", { url: "https://example.com/need2build", sharingConfirmed: true });
check("non-owner cannot set link or confirm sharing", memberSet.ok === false, JSON.stringify(memberSet));
const linkOnly = await call(owner, "setLaunchLink", { url: "https://example.com/need2build" });
check("link alone cannot read ready", linkOnly.launchReady === false && linkOnly.sharingConfirmed === false, JSON.stringify(linkOnly));
const confirmed = await call(owner, "setLaunchLink", { url: "https://example.com/need2build", sharingConfirmed: true });
check("link plus confirmation reads ready", confirmed.launchReady === true && confirmed.sharingConfirmed === true, JSON.stringify(confirmed));
const unconfirmed = await call(owner, "setLaunchLink", { url: "https://example.com/need2build", sharingConfirmed: false });
check("withdrawing confirmation drops ready", unconfirmed.launchReady === false, JSON.stringify(unconfirmed));
await call(owner, "setLaunchLink", { url: "https://example.com/need2build", sharingConfirmed: true });
const cleared = await call(owner, "setLaunchLink", { url: "" });
check("clearing link clears confirmation and ready",
  cleared.url === null && cleared.sharingConfirmed === false && cleared.launchReady === false, JSON.stringify(cleared));
const relinked = await call(owner, "setLaunchLink", { url: "https://example.com/need2build" });
check("re-entered link alone still not ready", relinked.launchReady === false && relinked.sharingConfirmed === false, JSON.stringify(relinked));
await call(owner, "setLaunchLink", { url: "" });
const need = await call(member, "submitNeed", {
  title: "Register sandbox record for the phone probe",
  description: "One sandbox need in the live shape so the phone probe reads Documentation and Moderation against counts 1, 0, 0, 0 without touching live data.",
  whyItMatters: "The register and gate must render on a phone in both languages against the honest near-empty state.",
  whoExperiences: "The owner and signed-out visitors on phones in English and Simplified Chinese",
  successDefinition: "Documentation and Moderation show the register, gate and phone pack at phone width with overflow 0 and console errors 0.",
  category: "Other",
  referenceUrl: "",
});
check("sandbox need is NEED-0001 shape", need.id === 1, `id=${need.id}`);
const home = await call(ctx(undefined), "getHome");
check("sandbox home counts 1,0,0,0",
  home.counts.totalNeeds === 1 && home.counts.building === 0 && home.counts.testing === 0 && home.counts.completed === 0,
  JSON.stringify(home.counts));

// ---- Phone probe --------------------------------------------------------------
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
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step63-chrome-"));
const policyPath = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const policyArgs = [];
if (fs.existsSync(policyPath)) {
  policyArgs.push(
    `--hatch-webgl-allowed-domains-file=${policyPath}`,
    `--hatch-webgl-allowed-domains-sha256=${createHash("sha256").update(fs.readFileSync(policyPath)).digest("hex")}`,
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
const MEASURE = `(() => {
  const rows = [...document.querySelectorAll("[data-shortcoming]")];
  const gate = document.querySelector("[data-launch-gate]");
  return {
    overflowX: document.documentElement.scrollWidth - innerWidth,
    rows: rows.length,
    fixed: rows.filter((r) => r.dataset.shortcoming === "fixed").length,
    notVerified: rows.filter((r) => r.dataset.shortcoming === "not_verified").length,
    notReady: rows.filter((r) => r.dataset.shortcoming === "not_ready").length,
    gate: gate ? gate.dataset.launchGate : null,
    counts: document.querySelector("[data-register-counts]")?.textContent.trim().replace(/\\s+/g, " ") || "",
    phoneSteps: [...document.querySelectorAll("input[type=checkbox]")].length,
    mainHas: (document.querySelector("main")?.textContent || "").includes("NEED-0001"),
  };
})()`;
const phone = {};
for (const lang of ["en", "zh"]) {
  const errorsBefore = consoleErrors.length;
  const docsLabel = lang === "en" ? "Docs" : "文档";
  probeViewer = undefined;
  await navigate("about:blank");
  await navigate(base);
  await evaluate(`localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
  await evaluate(`(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(docsLabel)} || b.textContent.trim() === ${JSON.stringify(docsLabel)});
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  await new Promise((r) => setTimeout(r, 1200));
  await evaluate(`document.getElementById("docs-step-63")?.scrollIntoView(); true`);
  await new Promise((r) => setTimeout(r, 500));
  const docs = await evaluate(MEASURE);
  await shoot(`docs-register-phone-${lang}`);
  phone[lang] = { docs, console: consoleErrors.length - errorsBefore };
  console.log(`phone ${lang} docs: ${JSON.stringify(docs)} console=${phone[lang].console}`);
  check(`phone ${lang} docs register 21 rows 13/5/3`,
    docs.rows === 21 && docs.fixed === 13 && docs.notVerified === 5 && docs.notReady === 3, JSON.stringify(docs));
  check(`phone ${lang} docs gate not ready`, docs.gate === "not-ready", JSON.stringify(docs));
  check(`phone ${lang} docs counts line present`, docs.counts.includes("21") && docs.counts.includes("13") && docs.counts.includes("5") && docs.counts.includes("3"), docs.counts);
  check(`phone ${lang} docs overflow 0 console 0`, docs.overflowX <= 0 && phone[lang].console === 0,
    `overflow=${docs.overflowX} console=${consoleErrors.slice(errorsBefore).join(" | ")}`);
}
// Owner Moderation surface, English: register present, gate not ready,
// confirmation locked while no link is entered, phone tick persists.
{
  const errorsBefore = consoleErrors.length;
  probeViewer = ownerViewer;
  await navigate("about:blank");
  await navigate(base);
  await evaluate(`localStorage.setItem("need2build-lang", "en"); localStorage.setItem("need2build-start-guide-dismissed", "1"); localStorage.removeItem("need2build-phone-check-v1"); true`);
  await navigate(base);
  await evaluate(`(() => {
    const btn = [...document.querySelectorAll("nav button")].find((b) => (b.getAttribute("aria-label") || "") === "Profile");
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  await new Promise((r) => setTimeout(r, 1000));
  const modTap = await evaluate(`(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Moderation");
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  await new Promise((r) => setTimeout(r, 1500));
  await evaluate(`document.getElementById("admin-shortcomings")?.scrollIntoView(); true`);
  await new Promise((r) => setTimeout(r, 500));
  const admin = await evaluate(MEASURE);
  const gateBox = await evaluate(`(() => {
    const label = [...document.querySelectorAll("label")].find((l) => l.textContent.includes("Sharing enabled"));
    const box = label?.querySelector("input[type=checkbox]");
    return box ? { disabled: box.disabled, checked: box.checked } : null;
  })()`);
  await shoot("owner-register-phone-en");
  console.log(`phone owner admin: ${JSON.stringify(admin)} gateBox=${JSON.stringify(gateBox)} modTap=${modTap}`);
  check("owner moderation register 21 rows 13/5/3",
    Boolean(modTap) && admin.rows === 21 && admin.fixed === 13 && admin.notVerified === 5 && admin.notReady === 3, JSON.stringify(admin));
  check("owner gate not ready and confirmation locked without link",
    admin.gate === "not-ready" && gateBox !== null && gateBox.disabled === true && gateBox.checked === false, JSON.stringify(gateBox));
  const ticked = await evaluate(`(() => {
    const label = [...document.querySelectorAll("label")].find((l) => l.textContent.includes("Screenshot publish"));
    const box = label?.querySelector("input[type=checkbox]");
    if (box) box.click();
    return box ? box.checked : null;
  })()`);
  await new Promise((r) => setTimeout(r, 300));
  const persisted = await evaluate(`localStorage.getItem("need2build-phone-check-v1")`);
  check("phone pack tick persists on device",
    ticked === true && String(persisted).includes("screenshot-publish"), `${ticked} ${persisted}`);
  check("owner surface overflow 0 console 0",
    admin.overflowX <= 0 && consoleErrors.length - errorsBefore === 0,
    `overflow=${admin.overflowX} console=${consoleErrors.slice(errorsBefore).join(" | ")}`);
}
ws.close();
chrome.kill();

// ---- Documentation Step 63 tells the truth about this run -------------------
const step63Start = app.indexOf('id: "step-63"');
const deploymentStart = app.indexOf("stepSection(64,", step63Start);
const step63 = step63Start >= 0 && deploymentStart > step63Start ? app.slice(step63Start, deploymentStart) : "";
check("step 63 documentation section present with register block",
  step63.length > 0 && step63.includes('{ kind: "register" }'));
check("step 63 remaining NOT VERIFIED list present",
  step63.includes("Step 63 remaining NOT VERIFIED list") && step63.includes("public sharing still off"));
check("step 63 live record honest", step63.includes("NEED-0001 only, counts 1, 0, 0, 0"));
const fmt = (n) => n.toLocaleString("en-US");
// Step 64: the Step 63 evidence sentence is historical and stays
// exactly as written then (36 checks, 13 items, 2,592 keys, bundle
// about 392,500); current totals are pinned by the Step 66 script.
check("documentation exact numbers match the Step 63 run",
  step63.includes("passes 36 checks, 0 failures")
    && step63.includes("13 items, 5 fixed, 5 NOT VERIFIED and 3 NOT READY")
    && step63.includes("phone pack carries 6 steps")
    && step63.includes("3 surfaces, overflow 0, console errors 0")
    && step63.includes("Language parity 2,592 keys, 0 missing")
    && step63.includes("bundle about 392,500 bytes gzipped, under the 392,537 bound")
    && !step63.includes("STEP63_"),
  JSON.stringify({ checks: checks + 1, i18nKeys, jsGzip }));

console.log(JSON.stringify({ checks, failures, i18nKeys, jsGzip, headroom: 392_537 - jsGzip, phone }));
if (failures.length) process.exit(1);
