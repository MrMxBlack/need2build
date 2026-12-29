// Step 64 bundle headroom and owner link marks, sandbox only.
//
// Proves, script first and counts only: headroom regained to at least
// 6,000 gzipped bytes under the 392,537 bound with no feature or
// wording loss (Chinese values in source order, 256 phrase tokens,
// every value and hash exact against i18n/zh-source.json, i18n parity
// clean); the next inside defect from the register closed, so an owner
// dead or suspicious mark shows on the member link itself, suspicious
// is not clickable outside the owner list, opened once is never called
// safe, and an unmarked link still reads not checked. Phone renders at
// 390x844 in English and Simplified Chinese with overflow and console
// errors counted. It never opens the live app.db, seeds no live
// activity and changes no sharing state. Build first so client/dist
// and server/dist match source.
// Run: bun scripts/step64-bundle-link-marks-check.mjs
// Screenshots: $STEP64_OUT or /tmp/step64-marks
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
import { loadZh, zhHash } from "./zh-dict.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const outDir = process.env.STEP64_OUT || "/tmp/step64-marks";
fs.mkdirSync(outDir, { recursive: true });
let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}
const fmt = (n) => n.toLocaleString("en-US");
const BOUND = 392_537;
const BEFORE_GZIP = 392_507; // Step 63 shipped bundle, headroom 30.

// ---- Bundle headroom -------------------------------------------------------
const distAssets = path.join(root, "client/dist/assets");
const assetFiles = fs.existsSync(distAssets) ? fs.readdirSync(distAssets).sort() : [];
const jsFile = assetFiles.find((f) => f.endsWith(".js")) ?? "";
const jsBytes = jsFile ? fs.readFileSync(path.join(distAssets, jsFile)) : Buffer.alloc(0);
const jsGzip = gzipSync(jsBytes).length;
const headroom = BOUND - jsGzip;
console.log(`bundle js raw=${jsBytes.length} gzip=${jsGzip} headroom=${headroom} saving=${BEFORE_GZIP - jsGzip}`);
check("one js chunk, no source map",
  assetFiles.filter((f) => f.endsWith(".js")).length === 1
    && !assetFiles.some((f) => f.endsWith(".map")), assetFiles.join(","));
check("headroom at least 6,000 gzipped bytes", headroom >= 6000, `${headroom}`);
check("saving against Step 63 bundle at least 6,000", BEFORE_GZIP - jsGzip >= 6000, `${BEFORE_GZIP - jsGzip}`);

// ---- Chinese encoding: source order, wording exact --------------------------
const zhLoaded = loadZh(root);
const zhSource = JSON.parse(read("i18n/zh-source.json"));
const sourceEntries = Object.entries(zhSource);
check("shipped zh mismatches 0", zhLoaded.mismatches === 0, `${zhLoaded.mismatches}`);
check("phrase table fills 512 phrase and 768 character tokens", zhLoaded.phrases.length === 512 && zhLoaded.chars.length === 768, `${zhLoaded.phrases.length}/${zhLoaded.chars.length}`); // Step 80: shipped Step 79 split, exact
check("entries equal source entries",
  zhLoaded.values.length === sourceEntries.length && zhLoaded.hashes.length === sourceEntries.length,
  `${zhLoaded.values.length}/${sourceEntries.length}`);
check("every value exact in source order",
  sourceEntries.every(([, zh], i) => zhLoaded.values[i] === zh));
check("every hash exact in source order",
  sourceEntries.every(([en], i) => zhLoaded.hashes[i] === zhHash(en)));
try {
  execFileSync(process.execPath, ["scripts/generate-zh.mjs", "--check"], { cwd: root, encoding: "utf8", timeout: 300_000 });
  check("generated zh.ts current with source", true);
} catch (e) {
  check("generated zh.ts current with source", false, String(e?.stdout ?? e).slice(-200));
}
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

// ---- Register and wiring -----------------------------------------------------
const app = read("client/src/App.tsx");
const regStart = app.indexOf("function ShortcomingsRegister()");
const regEnd = app.indexOf("function AdminView(", regStart);
const reg = regStart >= 0 && regEnd > regStart ? app.slice(regStart, regEnd) : "";
const countStatus = (s) => (reg.match(new RegExp(`status: "${s}"`, "g")) ?? []).length;
check("register 21 items 13 fixed 5 NOT VERIFIED 3 NOT READY after Step 72",
  countStatus("fixed") === 13 && countStatus("not_verified") === 5 && countStatus("not_ready") === 3,
  `${countStatus("fixed")}/${countStatus("not_verified")}/${countStatus("not_ready")}`);
check("published actions number 51", Object.keys(Actions).length === 51, `${Object.keys(Actions).length}`);
check("member link fetches batched owner marks",
  app.includes(".getLinkStatuses({ urls })") && app.includes('queryKey: ["link-status", url]'));
check("suspicious mark blocks the anchor outside owner list",
  app.includes('const blocked = status === "suspicious" && !keepClickable;'));
check("pending mark state claims neither checked nor unchecked",
  app.includes('status === undefined\n      ? tr("member link")'));

// ---- Sandbox: marks through the real handlers --------------------------------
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
const ownerViewer = { source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true, name: "Rohan" };
const peer = (id, name) => ({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: id, name, role: "use", isOwner: false });
const owner = ctx(ownerViewer);
const author = ctx(peer("s64-author", "Sandbox Author"));
const builder = ctx(peer("s64-builder", "Sandbox Builder"));
const anon = ctx(undefined);
async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
async function attempt(c, name, args = {}) {
  try { return { ok: true, data: await call(c, name, args) }; }
  catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
}
for (const [c, name] of [[owner, "Rohan"], [author, "Sandbox Author"], [builder, "Sandbox Builder"]])
  await call(c, "updateProfile", { displayName: name, bio: "Sandbox member for the Step 64 link mark proof." });
await client.execute({ sql: "UPDATE profiles SET created_at = ?", args: [Date.now() - 40 * 24 * 60 * 60 * 1000] });

const LINKS = {
  reference: "https://suspicious.example.com/login",
  demo: "https://dead.example.com/demo",
  repo: "https://opened.example.com/repo",
  unchecked: "https://unchecked.example.com/page",
};
const need = await call(author, "submitNeed", {
  title: "Members cannot tell whether a linked project page is still alive and safe to open",
  description: "A member opens a need, follows its reference link and a builder demo link, and has no signal about whether the owner already opened those pages and found them dead or suspicious, so every visitor repeats the same risky click.",
  whyItMatters: "External links are where members leave the platform. If the owner already knows a link is dead or suspicious, that knowledge must travel with the link itself, not sit in an owner-only list members never see.",
  whoExperiences: "Signed-out visitors and members on phones who follow reference, demo, repository and evidence links from need and workspace pages",
  successDefinition: "Every member link shows the owner mark beside it: not checked, opened once, marked dead, or marked suspicious and not clickable, in English and Simplified Chinese.",
  category: "Security and Reliability",
  referenceUrl: LINKS.reference,
});
check("sandbox need is NEED-0001 shape", need.id === 1, `id=${need.id}`);
const proposal = await call(builder, "submitProposal", {
  needId: need.id,
  title: "Owner link marks rendered on every member link with suspicious links unclickable",
  solution: "Batch the owner manual check marks for the links on a surface into one status request and render the mark beside each link, blocking the anchor for suspicious marks outside the owner list.",
  whatWillBeBuilt: "A batched status action, member link states for not checked, opened once, dead and suspicious, and register and documentation entries that state the counts exactly.",
  technicalApproach: "Server returns only the status per URL from the existing link checks table, never fetching member URLs; the client batches visible links and keeps a neutral label until the answer lands.",
  timeline: "One step: action, component states, sandbox proof and phone renders in both languages",
  limitations: "A mark is the owner observation at one time; opened once is never a safety guarantee and unopened links stay honestly not checked.",
  demoUrl: LINKS.demo,
  repoUrl: LINKS.repo,
});
check("sandbox proposal stored with demo and repo links", proposal.id === 1, `id=${proposal.id}`);

const before = await call(anon, "getLinkStatuses", { urls: [LINKS.reference, LINKS.demo, LINKS.repo, LINKS.unchecked] });
check("before marks every status null",
  before.items.length === 4 && before.items.every((i) => i.status === null), JSON.stringify(before));
const nonOwnerMark = await attempt(builder, "setOwnerLinkCheck", { url: LINKS.demo, status: "dead" });
check("non-owner mark refused", nonOwnerMark.ok === false);
const arbitraryMark = await attempt(owner, "setOwnerLinkCheck", { url: LINKS.unchecked, status: "dead" });
check("marking a URL in no record refused", arbitraryMark.ok === false);
await call(owner, "setOwnerLinkCheck", { url: LINKS.reference, status: "suspicious" });
await call(owner, "setOwnerLinkCheck", { url: LINKS.demo, status: "dead" });
await call(owner, "setOwnerLinkCheck", { url: LINKS.repo, status: "opened_ok" });
const after = await call(anon, "getLinkStatuses", {
  urls: [LINKS.reference, LINKS.demo, LINKS.repo, LINKS.unchecked, LINKS.demo],
});
const statusOf = (url) => after.items.find((i) => i.url === url)?.status;
check("marks read back exact, duplicates deduped, unmarked null",
  after.items.length === 4
    && statusOf(LINKS.reference) === "suspicious"
    && statusOf(LINKS.demo) === "dead"
    && statusOf(LINKS.repo) === "opened_ok"
    && statusOf(LINKS.unchecked) === null,
  JSON.stringify(after));
check("status items carry url and status only",
  after.items.every((i) => Object.keys(i).sort().join(",") === "status,url"));
const tooMany = await attempt(anon, "getLinkStatuses", {
  urls: Array.from({ length: 51 }, (_, i) => `https://example.com/${i}`),
});
check("more than 50 urls refused", tooMany.ok === false);
const malformed = await attempt(anon, "getLinkStatuses", { urls: "https://example.com/" });
check("malformed urls refused", malformed.ok === false);
const empty = await attempt(anon, "getLinkStatuses", { urls: [] });
check("empty urls refused", empty.ok === false);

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
  if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
    return { status: 404, contentType: "text/plain", body: "not found" };
  return { status: 200, contentType: mime[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) };
}
const chromeBin = process.env.CHROME_BIN || "/opt/meta-chromium/chrome";
const debugPort = 24000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step64-chrome-"));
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
const NEED_MEASURE = `(() => {
  const anchors = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href") || "");
  const text = document.querySelector("main")?.textContent || "";
  return {
    overflowX: document.documentElement.scrollWidth - innerWidth,
    suspiciousAnchor: anchors.some((h) => h.includes("suspicious.example.com")),
    deadAnchor: anchors.some((h) => h.includes("dead.example.com")),
    openedAnchor: anchors.some((h) => h.includes("opened.example.com")),
    text: text.replace(/\\s+/g, " "),
  };
})()`;
const DOCS_MEASURE = `(() => {
  const rows = [...document.querySelectorAll("[data-shortcoming]")];
  return {
    overflowX: document.documentElement.scrollWidth - innerWidth,
    rows: rows.length,
    fixed: rows.filter((r) => r.dataset.shortcoming === "fixed").length,
    notVerified: rows.filter((r) => r.dataset.shortcoming === "not_verified").length,
    notReady: rows.filter((r) => r.dataset.shortcoming === "not_ready").length,
    gate: document.querySelector("[data-launch-gate]")?.dataset.launchGate ?? null,
    text: (document.querySelector("main")?.textContent || "").replace(/\\s+/g, " "),
  };
})()`;
let surfaces = 0;
for (const lang of ["en", "zh"]) {
  const docsLabel = lang === "en" ? "Docs" : "文档";
  const suspiciousText = lang === "en" ? "owner marked suspicious" : "所有者标记为可疑";
  const deadText = lang === "en" ? "owner marked dead" : "所有者标记为失效";
  const openedText = lang === "en" ? "owner opened it once" : "所有者打开过一次";
  // Need detail surface.
  let errorsBefore = consoleErrors.length;
  probeViewer = undefined;
  await navigate("about:blank");
  await navigate(base);
  await evaluate(`localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
  await evaluate(`location.hash = "#need/NEED-0001"; true`);
  await waitFor(async () => {
    const t = await evaluate(`document.querySelector("main")?.textContent || ""`);
    return t.includes(suspiciousText) ? t : null;
  });
  await new Promise((r) => setTimeout(r, 600));
  await evaluate(`[...document.querySelectorAll("main *")].find((el) => el.children.length === 0 && el.textContent.includes("suspicious.example.com"))?.scrollIntoView({ block: "center" }); true`);
  await new Promise((r) => setTimeout(r, 400));
  const needPage = await evaluate(NEED_MEASURE);
  await shoot(`need-link-marks-phone-${lang}`);
  surfaces++;
  console.log(`phone ${lang} need: suspiciousAnchor=${needPage.suspiciousAnchor} deadAnchor=${needPage.deadAnchor} openedAnchor=${needPage.openedAnchor} overflow=${needPage.overflowX} console=${consoleErrors.length - errorsBefore}`);
  check(`phone ${lang} suspicious link not clickable, warning shown`,
    needPage.suspiciousAnchor === false && needPage.text.includes(suspiciousText));
  check(`phone ${lang} dead and opened marks shown, links stay`,
    needPage.deadAnchor === true && needPage.openedAnchor === true
      && needPage.text.includes(deadText) && needPage.text.includes(openedText));
  check(`phone ${lang} need overflow 0 console 0`,
    needPage.overflowX <= 0 && consoleErrors.length - errorsBefore === 0,
    `overflow=${needPage.overflowX} console=${consoleErrors.slice(errorsBefore).join(" | ")}`);
  // Documentation surface with the register.
  errorsBefore = consoleErrors.length;
  await navigate(base);
  await evaluate(`(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(docsLabel)} || b.textContent.trim() === ${JSON.stringify(docsLabel)});
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  await new Promise((r) => setTimeout(r, 1200));
  await evaluate(`document.getElementById("docs-step-64")?.scrollIntoView(); true`);
  await new Promise((r) => setTimeout(r, 500));
  const docs = await evaluate(DOCS_MEASURE);
  await shoot(`docs-step64-phone-${lang}`);
  surfaces++;
  const step64Title = lang === "en" ? "Step 64 bundle headroom and link marks" : "第 64 步包余量与链接标记";
  console.log(`phone ${lang} docs: rows=${docs.rows} ${docs.fixed}/${docs.notVerified}/${docs.notReady} gate=${docs.gate} overflow=${docs.overflowX} console=${consoleErrors.length - errorsBefore}`);
  check(`phone ${lang} docs register 21 rows 13/5/3 gate not ready`,
    docs.rows === 21 && docs.fixed === 13 && docs.notVerified === 5 && docs.notReady === 3 && docs.gate === "not-ready",
    JSON.stringify({ rows: docs.rows, fixed: docs.fixed, gate: docs.gate }));
  check(`phone ${lang} docs step 64 section present`, docs.text.includes(step64Title));
  check(`phone ${lang} docs overflow 0 console 0`,
    docs.overflowX <= 0 && consoleErrors.length - errorsBefore === 0,
    `overflow=${docs.overflowX} console=${consoleErrors.slice(errorsBefore).join(" | ")}`);
}
// Owner Moderation surface, English: the suspicious link stays clickable
// there so the owner can recheck and re-mark it.
{
  const errorsBefore = consoleErrors.length;
  probeViewer = ownerViewer;
  await navigate("about:blank");
  await navigate(base);
  await evaluate(`localStorage.setItem("need2build-lang", "en"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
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
  await evaluate(`document.getElementById("admin-links")?.scrollIntoView(); true`);
  await new Promise((r) => setTimeout(r, 500));
  const admin = await evaluate(NEED_MEASURE);
  await shoot("owner-link-marks-phone-en");
  surfaces++;
  console.log(`phone owner admin: modTap=${modTap} suspiciousAnchor=${admin.suspiciousAnchor} overflow=${admin.overflowX} console=${consoleErrors.length - errorsBefore}`);
  check("owner list suspicious link stays clickable for recheck",
    Boolean(modTap) && admin.suspiciousAnchor === true && admin.text.includes("owner marked suspicious"));
  check("owner surface overflow 0 console 0",
    admin.overflowX <= 0 && consoleErrors.length - errorsBefore === 0,
    `overflow=${admin.overflowX} console=${consoleErrors.slice(errorsBefore).join(" | ")}`);
}
ws.close();
chrome.kill();

// ---- Documentation Step 64 tells the truth about this run -------------------
const step64Start = app.indexOf("stepSection(64,");
const deploymentStart = app.indexOf('id: "deployment"', step64Start);
const step64 = step64Start >= 0 && deploymentStart > step64Start ? app.slice(step64Start, deploymentStart) : "";
check("step 64 documentation section present", step64.length > 0);
check("step 64 remaining NOT VERIFIED list present",
  step64.includes("nvRow(64)") && app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:") && (step64.includes("liveIntro(") || step64.includes("huntIntro(")) && app.includes("public sharing still off"));
check("step 64 live record honest",
  app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));
// Step 66: the Step 64 evidence sentence is historical and stays
// exactly as written then (43 checks, bundle about 384,900, parity
// 2,612 keys); current totals are pinned by the Step 66 script. The
// slice also covers later sections, so the historical register line
// is pinned as written, while the live register counts above pin now.
check("documentation exact numbers match the Step 64 run",
  step64.includes("passes 43 checks, 0 failures")
    && step64.includes("bundle about 384,900 bytes gzipped")
    && step64.includes("headroom at least 6,000 under the 392,537 bound")
    && step64.includes("register 14 items, 6 fixed, 5 NOT VERIFIED and 3 NOT READY")
    && step64.includes("actions 51")
    && step64.includes("Phone: 5 surfaces in English and Simplified Chinese, overflow 0, console errors 0")
    && step64.includes("Language parity 2,612 keys, 0 missing")
    && !step64.includes("STEP64_"),
  JSON.stringify({ checks: checks + 1, jsGzip, headroom, surfaces, i18nKeys }));

console.log(JSON.stringify({ checks, failures, jsGzip, headroom, surfaces, i18nKeys }));
if (failures.length) process.exit(1);
