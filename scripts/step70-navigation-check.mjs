// Step 70 back, links and comment draft, script first, counts only.
//
// Step 69 measured the leftovers: opening a need added 0 history
// entries and browser back changed the address but not the screen,
// Explore search reset after in-app back, a trailing slash, #need/1
// and a query string landed on an invalid-link page while #explore
// and #garbage landed home silently and #profile/ showed no heading,
// and a typed comment had no draft. This script proves, against an
// isolated in-memory sandbox holding one need in the live shape
// (counts 1, 0, 0, 0, supporter 1, timeline 3): browser back and
// forward restore screens, Explore search survives both backs,
// copied links normalise, unknown links are named, the incomplete
// profile link has a heading, and comment writing autosaves on the
// device with restore, discard and post clearing; the same back and
// draft work in Simplified Chinese; Documentation Step 70 and
// register 21 items, 13 fixed, 5 NOT VERIFIED, 3 NOT READY in both
// languages; i18n parity; bundle headroom at least 6,000 under the
// 392,537 bound. It never opens the live app.db and seeds no live
// activity. Build first so client/dist and server/dist match source.
// Run: bun scripts/step70-navigation-check.mjs
// Screenshots: $STEP70_OUT or /tmp/step70-navigation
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
import {
  findUnknownDeviceKeys,
  parseNeedHash,
  parseStoredCommentDraft,
} from "../client/src/device-state.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const outDir = process.env.STEP70_OUT || "/tmp/step70-navigation";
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
const parseCases = [
  ["#need/NEED-0001/", "need", 1], ["#need/1", "need", 1],
  ["#need/NEED-0001?x=1", "need", 1], ["#NEED-0001", "need", 1],
  ["#proposal/1/", "proposal", 1], ["#explore", "tab", "explore"],
  ["#garbage", "unknownLink", "#garbage"], ["#profile/", "profile", ""],
  ["#need/NEED-99999999999999999999", "unknownNeed", null],
  ["#main-content", null, null], ["", null, null],
];
check("link parser normalises copied links and names unknown ones",
  parseCases.every(([hash, kind, value]) => {
    const parsed = parseNeedHash(hash);
    if (kind === null) return parsed === null;
    if (!parsed || parsed.kind !== kind) return false;
    if (value === null) return true;
    return (parsed.id ?? parsed.tab ?? parsed.code ?? parsed.publicId) === value;
  }),
  JSON.stringify(parseCases.map(([h]) => [h, parseNeedHash(h)])));
const stamp = new Date().toISOString();
const commentText = "A comment draft that must survive navigation.";
check("comment draft parser keeps a good draft and refuses junk and over-limit",
  parseStoredCommentDraft(JSON.stringify({ values: { title: commentText }, savedAt: stamp })).draft?.values.title === commentText
    && parseStoredCommentDraft("{no").damaged
    && parseStoredCommentDraft(JSON.stringify({
      values: { title: "x".repeat(1001) }, savedAt: stamp })).damaged);
check("known device keys cover comment drafts only",
  findUnknownDeviceKeys([
    "need2build:comment-draft:1:v1", "need2build:comment-draft:x:v1",
  ]).join(",") === "need2build:comment-draft:x:v1");
check("shell pushes history, keeps Explore state and drafts comments",
  app.includes("window.history.pushState")
    && app.includes("navDepthRef")
    && app.includes("state={exploreState}")
    && app.includes("`need2build:comment-draft:${id}:v1`"));
const regStart = app.indexOf("function ShortcomingsRegister()");
const regEnd = app.indexOf("function AdminView(", regStart);
const reg = regStart >= 0 && regEnd > regStart ? app.slice(regStart, regEnd) : "";
const countStatus = (s) => (reg.match(new RegExp(`status: "${s}"`, "g")) ?? []).length;
check("register 21 items 13 fixed 5 NOT VERIFIED 3 NOT READY",
  countStatus("fixed") === 13 && countStatus("not_verified") === 5 && countStatus("not_ready") === 3,
  `${countStatus("fixed")}/${countStatus("not_verified")}/${countStatus("not_ready")}`);
check("navigation register item present", reg.includes('tr("Back, links and comment draft")'));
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
async function call(c, name, args = {}) {
  const action = Actions[name];
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
const author = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s70-author", name: "Sandbox Author", role: "use", isOwner: false });
const member = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s70-member", name: "Sandbox Member", role: "use", isOwner: false });
const need = await call(author, "submitNeed", {
  title: "Navigation sandbox record",
  description: "One sandbox need in the live shape so navigation probes read counts 1, 0, 0, 0 without touching live data.",
  whyItMatters: "Browser back must restore the screen a member came from.",
  whoExperiences: "Phone members moving between Explore, needs and discussion",
  successDefinition: "Back, forward, copied links and comment drafts all behave.",
  category: "Other",
  referenceUrl: "",
});
check("sandbox need is NEED-0001 shape", need.id === 1, `id=${need.id}`);
await call(member, "toggleSupport", { needId: need.id, supported: true });
await call(author, "editNeed", {
  needId: need.id,
  title: "Navigation sandbox record",
  description: "One sandbox need in the live shape so navigation probes read counts 1, 0, 0, 0, supporter 1 and timeline 3 without touching live data.",
  whyItMatters: "Browser back must restore the screen a member came from.",
  whoExperiences: "Phone members moving between Explore, needs and discussion",
  successDefinition: "Back, forward, copied links and comment drafts all behave.",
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
const distDir = path.join(root, "client/dist");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const base = "http://need2build.sandbox/";
async function fulfil(request) {
  const url = new URL(request.url);
  if (url.pathname === "/actions" && request.method === "POST") {
    const parsed = JSON.parse(request.postData || "{}");
    const action = Actions[parsed.action];
    if (!action) return { status: 404, contentType: "application/json", body: JSON.stringify({ error: "unknown action" }) };
    try {
      const data = await action.handler(member, action.request.parse(parsed.args ?? {}));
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
const debugPort = 31000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step70-chrome-"));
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
  await sleep(800);
}
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const file = path.join(outDir, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  return fs.statSync(file).size;
}
const SETVAL = `(id, value) => {
  const el = document.getElementById(id);
  if (!el) return false;
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return el.value === value;
}`;
const SNAP = `(() => {
  const text = (document.querySelector("main")?.textContent || "").replace(/\\s+/g, " ");
  const search = document.querySelector('[aria-label="Search needs"], [aria-label="搜索需求"]');
  return {
    hash: location.hash,
    historyLength: history.length,
    heading: document.querySelector("main h1")?.textContent?.trim() || "",
    search: search ? search.value : null,
    needShown: text.includes("Navigation sandbox record"),
    boardShown: text.includes("Need Board") || text.includes("需求板"),
    banner: text.includes("A draft is saved on this device") || text.includes("此设备上保存了一份草稿"),
    comment: document.getElementById("need-comment")?.value ?? null,
    draftKey: localStorage.getItem("need2build:comment-draft:1:v1") !== null,
    overflowX: document.documentElement.scrollWidth - innerWidth,
  };
})()`;
async function clickNav(label) {
  await evaluate(`[...document.querySelectorAll("nav button")].find((b) => (b.getAttribute("aria-label") || b.textContent).trim().startsWith(${JSON.stringify(label)}))?.click(); true`);
  await sleep(900);
}
async function clickText(text) {
  await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))?.click(); true`);
  await sleep(700);
}
const shots = {};

// EN 1: Explore search, open need, history grows, browser back and
// forward restore screens with the search intact.
await navigate(base);
await evaluate(`localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
await clickNav("Explore");
await evaluate(`(() => {
  const el = document.querySelector('[aria-label="Search needs"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "navigation");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
})()`);
await waitFor(async () => (await evaluate(`document.body.textContent.includes("Navigation sandbox")`)) || null, 30000);
await sleep(600);
const enExplore = await evaluate(SNAP);
shots.exploreEn = await shoot("explore-search-phone-en");
check("en explore search finds the sandbox need, hash names the screen, overflow 0",
  enExplore.boardShown && enExplore.search === "navigation" && enExplore.hash === "#explore"
    && enExplore.overflowX <= 0,
  JSON.stringify(enExplore));
await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Navigation sandbox record"))?.click(); true`);
await waitFor(async () => (await evaluate(`location.hash === "#need/NEED-0001"`)) || null, 15000);
await sleep(800);
const enNeed = await evaluate(SNAP);
shots.needEn = await shoot("need-phone-en");
check("en opening a need pushes one history entry",
  enNeed.needShown && enNeed.historyLength === enExplore.historyLength + 1
    && enNeed.overflowX <= 0,
  JSON.stringify({ enExplore, enNeed }));
await evaluate(`history.back(); true`);
await waitFor(async () => (await evaluate(`location.hash === "#explore"`)) || null, 15000);
await sleep(800);
const enBack = await evaluate(SNAP);
shots.backEn = await shoot("browser-back-explore-phone-en");
check("en browser back restores Explore with search intact, overflow 0",
  enBack.boardShown && enBack.search === "navigation" && enBack.overflowX <= 0,
  JSON.stringify(enBack));
await evaluate(`history.forward(); true`);
await waitFor(async () => (await evaluate(`location.hash === "#need/NEED-0001"`)) || null, 15000);
await sleep(800);
const enForward = await evaluate(SNAP);
check("en browser forward restores the need screen",
  enForward.needShown && enForward.hash === "#need/NEED-0001", JSON.stringify(enForward));
await clickText("Back");
await waitFor(async () => (await evaluate(`location.hash === "#explore"`)) || null, 15000);
await sleep(800);
const enInAppBack = await evaluate(SNAP);
check("en in-app back restores Explore with search intact, overflow 0",
  enInAppBack.boardShown && enInAppBack.search === "navigation" && enInAppBack.overflowX <= 0,
  JSON.stringify(enInAppBack));

// EN 2: malformed and copied links.
await evaluate(`location.hash = "#garbage"; true`);
await sleep(900);
const enGarbage = await evaluate(SNAP);
shots.garbageEn = await shoot("garbage-link-phone-en");
check("en unknown link is named, not silent home, overflow 0",
  enGarbage.heading.includes("#garbage") && enGarbage.heading.includes("not a valid")
    && enGarbage.overflowX <= 0,
  JSON.stringify(enGarbage));
const variants = [];
for (const hash of ["#need/NEED-0001/", "#need/1", "#need/NEED-0001?x=1"]) {
  await evaluate(`location.hash = "#explore"; true`);
  await sleep(700);
  await evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
  await sleep(900);
  variants.push(await evaluate(SNAP));
}
check("en trailing slash, short code and query links open the need",
  variants.every((v) => v.needShown), JSON.stringify(variants));
await evaluate(`location.hash = "#profile/"; true`);
await sleep(900);
const enProfile = await evaluate(SNAP);
shots.profileEn = await shoot("profile-incomplete-phone-en");
check("en incomplete profile link has a heading, overflow 0",
  enProfile.heading === "Profile not found" && enProfile.overflowX <= 0,
  JSON.stringify(enProfile));

// EN 3: comment draft survives navigation and reload, restore exact,
// discard clears, post clears.
await evaluate(`location.hash = "#need/NEED-0001"; true`);
await waitFor(async () => (await evaluate(`Boolean(document.getElementById("need-comment"))`)) || null, 30000);
await evaluate(`(${SETVAL})("need-comment", ${JSON.stringify(commentText)})`);
await sleep(1500);
const enTyped = await evaluate(SNAP);
check("en comment writing autosaves on the device",
  enTyped.comment === commentText && enTyped.draftKey, JSON.stringify(enTyped));
await clickNav("Home");
await evaluate(`history.back(); true`);
await waitFor(async () => (await evaluate(`Boolean(document.getElementById("need-comment"))`)) || null, 30000);
await sleep(700);
const enDraftBack = await evaluate(SNAP);
await evaluate(`document.querySelector('[aria-label="Saved device draft"]')?.scrollIntoView(); window.scrollBy(0, -90); true`);
await sleep(400);
shots.commentEn = await shoot("comment-draft-phone-en");
check("en comment draft survives navigation and waits for restore, overflow 0",
  enDraftBack.banner && enDraftBack.comment === "" && enDraftBack.draftKey
    && enDraftBack.overflowX <= 0,
  JSON.stringify(enDraftBack));
await cdp("Page.reload", {});
await sleep(1600);
await waitFor(async () => (await evaluate(`Boolean(document.getElementById("need-comment"))`)) || null, 30000);
const enDraftReload = await evaluate(SNAP);
check("en comment draft survives reload", enDraftReload.banner && enDraftReload.draftKey,
  JSON.stringify(enDraftReload));
await clickText("Restore draft");
const enRestored = await evaluate(SNAP);
check("en comment restore returns the words exact",
  enRestored.comment === commentText && !enRestored.banner, JSON.stringify(enRestored));
await clickNav("Home");
await evaluate(`location.hash = "#need/NEED-0001"; true`);
await waitFor(async () => (await evaluate(`Boolean(document.getElementById("need-comment"))`)) || null, 30000);
await sleep(700);
await clickText("Discard draft");
const enDiscarded = await evaluate(SNAP);
check("en comment discard removes the draft",
  !enDiscarded.banner && !enDiscarded.draftKey && enDiscarded.comment === "",
  JSON.stringify(enDiscarded));
await evaluate(`(${SETVAL})("need-comment", ${JSON.stringify(commentText)})`);
await sleep(1500);
await clickText("Post comment");
const enPosted = await waitFor(async () => {
  const s = await evaluate(`(() => ({
    done: document.body.textContent.includes("Comment posted"),
    draftKey: localStorage.getItem("need2build:comment-draft:1:v1") !== null,
    shown: document.body.textContent.includes(${JSON.stringify(commentText)}),
    overflowX: document.documentElement.scrollWidth - innerWidth,
  }))()`);
  return s.done && s.shown && !s.draftKey ? s : null; // Step 75: notice can land before the list refetch
}, 30000, 300);
check("en comment post succeeds, shows once and clears the draft, overflow 0",
  Boolean(enPosted) && enPosted.shown && !enPosted.draftKey && enPosted.overflowX <= 0,
  JSON.stringify(enPosted));

// EN 4: Documentation Step 70 and register.
await navigate(base);
await evaluate(`[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === "Docs" || b.textContent.trim() === "Docs")?.click(); true`);
await sleep(1000);
await evaluate(`document.getElementById("docs-step-70")?.scrollIntoView(); true`);
await sleep(600);
const DOCS = `(() => {
  const rows = [...document.querySelectorAll("[data-shortcoming]")];
  return {
    overflowX: document.documentElement.scrollWidth - innerWidth,
    rows: rows.length,
    fixed: rows.filter((r) => r.dataset.shortcoming === "fixed").length,
    notVerified: rows.filter((r) => r.dataset.shortcoming === "not_verified").length,
    notReady: rows.filter((r) => r.dataset.shortcoming === "not_ready").length,
    gate: document.querySelector("[data-launch-gate]")?.dataset.launchGate || "",
    step70: Boolean(document.getElementById("docs-step-70")),
  };
})()`;
const enDocs = await evaluate(DOCS);
shots.docsEn = await shoot("docs-step70-phone-en");
check("en documentation step 70 and register 21 rows 13/5/3, gate not ready, overflow 0",
  enDocs.step70 && enDocs.rows === 21 && enDocs.fixed === 13 && enDocs.notVerified === 5
    && enDocs.notReady === 3 && enDocs.gate === "not-ready" && enDocs.overflowX <= 0,
  JSON.stringify(enDocs));

// ZH 1: browser back keeps Explore search; comment draft restores.
await evaluate(`localStorage.setItem("need2build-lang", "zh"); true`);
await navigate("about:blank");
await navigate(`${base}#explore`);
await waitFor(async () => (await evaluate(`Boolean(document.querySelector('[aria-label="搜索需求"]'))`)) || null, 30000);
await evaluate(`(() => {
  const el = document.querySelector('[aria-label="搜索需求"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "navigation");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
})()`);
await waitFor(async () => (await evaluate(`document.body.textContent.includes("Navigation sandbox")`)) || null, 30000);
await sleep(600);
await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Navigation sandbox record"))?.click(); true`);
await waitFor(async () => (await evaluate(`location.hash === "#need/NEED-0001"`)) || null, 15000);
await sleep(800);
await evaluate(`history.back(); true`);
await waitFor(async () => (await evaluate(`location.hash === "#explore"`)) || null, 15000);
await sleep(800);
const zhBack = await evaluate(SNAP);
shots.backZh = await shoot("browser-back-explore-phone-zh");
check("zh browser back restores Explore with search intact, overflow 0",
  zhBack.boardShown && zhBack.search === "navigation" && zhBack.overflowX <= 0,
  JSON.stringify(zhBack));
await evaluate(`location.hash = "#need/NEED-0001"; true`);
await waitFor(async () => (await evaluate(`Boolean(document.getElementById("need-comment"))`)) || null, 30000);
const zhComment = "中文评论草稿，导航后仍可恢复。";
await evaluate(`(${SETVAL})("need-comment", ${JSON.stringify(zhComment)})`);
await sleep(1500);
await clickNav("首页");
await evaluate(`location.hash = "#need/NEED-0001"; true`);
await waitFor(async () => (await evaluate(`Boolean(document.getElementById("need-comment"))`)) || null, 30000);
await sleep(700);
const zhBanner = await evaluate(SNAP);
await evaluate(`document.querySelector('[aria-label="已保存的设备草稿"]')?.scrollIntoView(); window.scrollBy(0, -90); true`);
await sleep(400);
shots.commentZh = await shoot("comment-draft-phone-zh");
check("zh comment draft survives navigation and offers restore, overflow 0",
  zhBanner.banner && zhBanner.draftKey && zhBanner.overflowX <= 0,
  JSON.stringify(zhBanner));
await clickText("恢复草稿");
const zhRestored = await evaluate(SNAP);
check("zh comment restore returns the Chinese words exact, overflow 0",
  zhRestored.comment === zhComment && zhRestored.overflowX <= 0,
  JSON.stringify(zhRestored));
await clickText("丢弃草稿").catch(() => {});
await evaluate(`localStorage.removeItem("need2build:comment-draft:1:v1"); true`);

// ZH 2: Documentation Step 70 and register.
await navigate(base);
await evaluate(`[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === "文档" || b.textContent.trim() === "文档")?.click(); true`);
await sleep(1000);
await evaluate(`document.getElementById("docs-step-70")?.scrollIntoView(); true`);
await sleep(600);
const zhDocs = await evaluate(DOCS);
shots.docsZh = await shoot("docs-step70-phone-zh");
check("zh documentation step 70 and register 21 rows 13/5/3, gate not ready, overflow 0",
  zhDocs.step70 && zhDocs.rows === 21 && zhDocs.fixed === 13 && zhDocs.notVerified === 5
    && zhDocs.notReady === 3 && zhDocs.gate === "not-ready" && zhDocs.overflowX <= 0,
  JSON.stringify(zhDocs));
check("phone screenshots captured on 10 surfaces",
  Object.keys(shots).length === 10 && Object.values(shots).every((n) => n > 1000),
  JSON.stringify(shots));
check("console errors 0 across navigation scenarios", consoleErrors.length === 0,
  consoleErrors.slice(0, 5).join(" | "));
ws.close();
chrome.kill();

// ---- Documentation Step 70 tells the truth --------------------------------------------
const step70Start = app.indexOf("stepSection(70,");
const deploymentStart = app.indexOf('id: "deployment"', step70Start);
const step70 = step70Start >= 0 && deploymentStart > step70Start
  ? app.slice(step70Start, deploymentStart) : "";
check("step 70 documentation section present with measured before counts",
  step70.length > 0
    && step70.includes("defectsRow(70,") && app.includes("Step {a} defects found and fixed. {b}")
    && step70.includes("added 0 history entries")
    && step70.includes("browser back changed the address but not the screen")
    && (step70.includes("liveIntro(") || step70.includes("huntIntro(")) && app.includes("public sharing still off")
    && app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0")
    && step70.includes("nvRow(70)"));
const nvLabels = [
  "Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED",
  "Phone pack unticked on a real phone",
  "Chinese review, unopened link liveness, automatic restore, email or push alerts as registered",
];
const nvPositions = nvLabels.map((label) => app.indexOf(label));
check("step 70 ordered remaining NOT VERIFIED list present in exact order",
  app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:")
    && nvPositions.every((pos) => pos >= 0)
    && nvPositions.every((pos, i) => i === 0 || pos > nvPositions[i - 1]),
  nvPositions.join(","));
const fmt = (n) => n.toLocaleString("en-US");
// Step 71: the Step 70 evidence sentence is historical and stays
// exactly as written then (parity 2,668 keys, bundle about
// 383,700 gzipped); current totals are pinned by Step 71.
check("documentation exact numbers match this run",
  step70.includes(`Script passes ${checks + 2} checks, 0 failures`)
    && step70.includes("back and forward restore screens, Explore search survives, malformed links named, comment draft survives, restore exact, discard and post clear")
    && step70.includes("register 19 items, 11 fixed, 5 NOT VERIFIED and 3 NOT READY")
    && step70.includes("actions 51")
    && step70.includes("Phone: 10 surfaces in English and Simplified Chinese, overflow 0, console errors 0")
    && step70.includes("Language parity 2,668 keys, 0 missing")
    && step70.includes("bundle about 383,700 bytes gzipped")
    && step70.includes("headroom at least 6,000 under the 392,537 bound")
    && !step70.includes("STEP70_"),
  JSON.stringify({ checks: checks + 2, i18nKeys, jsGzip, headroom }));
check("step 70 title translated in Simplified Chinese dictionary",
  loadZh(root).map.get("Step 70 back, links and comment draft") === "第 70 步返回、链接与评论草稿");

console.log(JSON.stringify({
  checks, failures, i18nKeys, jsGzip, headroom, shots,
}, null, 2));
if (failures.length) process.exitCode = 1;
