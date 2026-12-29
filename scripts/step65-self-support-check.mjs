// Step 65 self-support honesty, sandbox only.
//
// Proves, script first and counts only: an author cannot add support
// to their own need (server refusal, count and timeline unchanged), a
// member support counts normally, a legacy self-support stays counted
// and is labelled as including the author, the author can withdraw it
// and cannot re-add it, and anonymous support stays refused. Bundle
// headroom stays at least 4,000 gzipped bytes under the 392,537 bound,
// Chinese values exact against i18n/zh-source.json, i18n parity
// clean. Phone renders at 390x844 in English and Simplified Chinese
// with overflow and console errors counted. It never opens the live
// app.db, seeds no live activity and changes no sharing state. Build
// first so client/dist and server/dist match source.
// Run: bun scripts/step65-self-support-check.mjs
// Screenshots: $STEP65_OUT or /tmp/step65-self-support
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
const outDir = process.env.STEP65_OUT || "/tmp/step65-self-support";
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
const BEFORE_GZIP = 384_900; // Step 64 shipped bundle, about.

// ---- Bundle headroom -------------------------------------------------------
const distAssets = path.join(root, "client/dist/assets");
const assetFiles = fs.existsSync(distAssets) ? fs.readdirSync(distAssets).sort() : [];
const jsFile = assetFiles.find((f) => f.endsWith(".js")) ?? "";
const jsBytes = jsFile ? fs.readFileSync(path.join(distAssets, jsFile)) : Buffer.alloc(0);
const jsGzip = gzipSync(jsBytes).length;
const headroom = BOUND - jsGzip;
console.log(`bundle js raw=${jsBytes.length} gzip=${jsGzip} headroom=${headroom} delta=${jsGzip - BEFORE_GZIP}`);
check("one js chunk, no source map",
  assetFiles.filter((f) => f.endsWith(".js")).length === 1
    && !assetFiles.some((f) => f.endsWith(".map")), assetFiles.join(","));
check("headroom at least 4,000 gzipped bytes", headroom >= 4000, `${headroom}`);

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
check("card and detail disable author support and label author counts",
  (app.match(/need\.isMine && !need\.supportedByMe/g) ?? []).length >= 4
    && app.includes('tr("This supporter count includes the author.")')
    && app.includes('tr("Authors cannot support their own need.")'));
check("server refuses new self-support with the plain reason",
  read("server/src/actions.ts").includes("You cannot support your own need. Support counts community interest, not the author."));

// ---- Sandbox: self-support through the real handlers --------------------------------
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
const author = ctx(peer("s65-author", "Sandbox Author"));
const builder = ctx(peer("s65-builder", "Sandbox Builder"));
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
  await call(c, "updateProfile", { displayName: name, bio: "Sandbox member for the Step 65 self-support proof." });
await client.execute({ sql: "UPDATE profiles SET created_at = ?", args: [Date.now() - 40 * 24 * 60 * 60 * 1000] });

const need = await call(author, "submitNeed", {
  title: "Supporter counts should not include the author of the need",
  description: "A member submits a need and can immediately support it themselves, so the supporter count reads as community interest even when nobody else has shown any, and the history calls the author a community member.",
  whyItMatters: "Builders choose what to build from supporter counts. A count the author can inflate alone misleads every builder and tester who reads it as demand from other people.",
  whoExperiences: "Builders and testers reading supporter counts on the board and need page, and authors whose honest needs compete with self-supported ones",
  successDefinition: "The author cannot add support to their own need, a legacy self-support is labelled as including the author until withdrawn, and member support counts exactly as before.",
  category: "Community",
});
check("sandbox need is NEED-0001 shape", need.id === 1, `id=${need.id}`);
const selfTry = await attempt(author, "toggleSupport", { needId: need.id, supported: true });
check("author self-support refused with the plain reason",
  selfTry.ok === false && selfTry.error.includes("You cannot support your own need"),
  selfTry.error ?? "");
const afterRefusal = await call(anon, "getNeed", { id: need.id });
check("refusal left count 0, authorSupported false, timeline 1",
  afterRefusal.need.supporterCount === 0 && afterRefusal.need.authorSupported === false
    && afterRefusal.timelineTotal === 1,
  JSON.stringify({ count: afterRefusal.need.supporterCount, timeline: afterRefusal.timelineTotal }));
const memberSupport = await call(builder, "toggleSupport", { needId: need.id, supported: true });
check("member support counted", memberSupport.supported === true && memberSupport.supporterCount === 1,
  JSON.stringify(memberSupport));
const afterMember = await call(anon, "getNeed", { id: need.id });
check("member-only count carries no author label",
  afterMember.need.supporterCount === 1 && afterMember.need.authorSupported === false);
// Legacy self-support: a row written before the refusal existed. Insert
// it directly in the sandbox only, the way live history already holds one.
const authorKeyRow = (await client.execute({
  sql: "SELECT author_key FROM needs WHERE id = ?", args: [need.id],
})).rows[0];
const insertLegacy = () => client.execute({
  sql: "INSERT INTO supports (need_id, user_key, created_at) VALUES (?, ?, ?)",
  args: [need.id, authorKeyRow.author_key, Date.now()],
});
await insertLegacy();
const legacy = await call(anon, "getNeed", { id: need.id });
check("legacy self-support counted and labelled authorSupported",
  legacy.need.supporterCount === 2 && legacy.need.authorSupported === true,
  JSON.stringify({ count: legacy.need.supporterCount, authorSupported: legacy.need.authorSupported }));
const retry = await attempt(author, "toggleSupport", { needId: need.id, supported: true });
check("author retry of existing self-support stays idempotent",
  retry.ok === true && retry.data.supported === true && retry.data.supporterCount === 2,
  JSON.stringify(retry));
const withdrawn = await call(author, "toggleSupport", { needId: need.id, supported: false });
check("author can withdraw the legacy self-support",
  withdrawn.supported === false && withdrawn.supporterCount === 1, JSON.stringify(withdrawn));
const reAdd = await attempt(author, "toggleSupport", { needId: need.id, supported: true });
check("author cannot re-add self-support after withdrawal", reAdd.ok === false);
const memberOff = await call(builder, "toggleSupport", { needId: need.id, supported: false });
const memberBack = await call(builder, "toggleSupport", { needId: need.id, supported: true });
check("member withdraw and return still work",
  memberOff.supporterCount === 0 && memberBack.supported === true && memberBack.supporterCount === 1,
  JSON.stringify({ memberOff, memberBack }));
const finalDetail = await call(anon, "getNeed", { id: need.id });
check("timeline reconciles at 5 events, author label gone",
  finalDetail.timelineTotal === 5 && finalDetail.need.authorSupported === false
    && finalDetail.need.supporterCount === 1,
  JSON.stringify({ timeline: finalDetail.timelineTotal, count: finalDetail.need.supporterCount }));
const anonTry = await attempt(anon, "toggleSupport", { needId: need.id, supported: true });
check("anonymous support refused", anonTry.ok === false);
const need2 = await call(author, "submitNeed", {
  title: "Offline reading pack for long documentation pages on slow connections",
  description: "Documentation pages are long and a phone on a slow connection reloads them on every visit, so reading the launch checklist or a step report costs data and time each time it is opened.",
  whyItMatters: "Members on limited data skip long pages they cannot afford to reload, and the honest limits written there never reach the people they were written for.",
  whoExperiences: "Phone members on slow or metered connections reading documentation and step reports",
  successDefinition: "A member can save a documentation page once and reopen it offline with the same words, and the saved copy shows when it was saved.",
  category: "User Experience",
});
const need2Detail = await call(author, "getNeed", { id: need2.id });
check("second author need starts at 0 supporters, no author label",
  need2.id === 2 && need2Detail.need.supporterCount === 0 && need2Detail.need.authorSupported === false
    && need2Detail.need.isMine === true);
// Restore the legacy row for the phone surfaces: the author view must
// show the counted, labelled state exactly as live NEED-0001 does.
await insertLegacy();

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
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step65-chrome-"));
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
const PAGE_MEASURE = `(() => {
  const text = (document.querySelector("main")?.textContent || "").replace(/\\s+/g, " ");
  const buttons = [...document.querySelectorAll("main button")].map((b) => ({
    text: b.textContent.replace(/\\s+/g, " ").trim(),
    disabled: b.disabled,
    ariaDisabled: b.getAttribute("aria-disabled") === "true",
  }));
  const rows = [...document.querySelectorAll("[data-shortcoming]")];
  return {
    overflowX: document.documentElement.scrollWidth - innerWidth,
    text,
    buttons,
    rows: rows.length,
    fixed: rows.filter((r) => r.dataset.shortcoming === "fixed").length,
    notVerified: rows.filter((r) => r.dataset.shortcoming === "not_verified").length,
    notReady: rows.filter((r) => r.dataset.shortcoming === "not_ready").length,
    gate: document.querySelector("[data-launch-gate]")?.dataset.launchGate ?? null,
  };
})()`;
let surfaces = 0;
for (const lang of ["en", "zh"]) {
  const docsLabel = lang === "en" ? "Docs" : "文档";
  const includesAuthor = lang === "en"
    ? "This supporter count includes the author."
    : "此支持者计数包含作者。";
  const authorsCannot = lang === "en"
    ? "Authors cannot support their own need."
    : "作者不能支持自己的需求。";
  const supportedLabel = lang === "en" ? "Supported" : "已支持";
  const supportLabel = lang === "en" ? "Support this need" : "支持这个需求";
  // Author view of the legacy self-supported need.
  let errorsBefore = consoleErrors.length;
  probeViewer = { source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s65-author", name: "Sandbox Author", role: "use", isOwner: false };
  await navigate("about:blank");
  await navigate(base);
  await evaluate(`localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
  await evaluate(`location.hash = "#need/NEED-0001"; true`);
  await waitFor(async () => {
    const t = await evaluate(`document.querySelector("main")?.textContent || ""`);
    return t.includes(includesAuthor) ? t : null;
  });
  await evaluate(`[...document.querySelectorAll("main *")].find((el) => el.children.length === 0 && el.textContent.includes(${JSON.stringify("includesAuthor")}))?.scrollIntoView({ block: "center" }); true`.replace("includesAuthor", includesAuthor));
  await new Promise((r) => setTimeout(r, 600));
  const legacyPage = await evaluate(PAGE_MEASURE);
  await shoot(`need-legacy-self-support-phone-${lang}`);
  surfaces++;
  console.log(`phone ${lang} legacy: includesAuthor=${legacyPage.text.includes(includesAuthor)} overflow=${legacyPage.overflowX} console=${consoleErrors.length - errorsBefore}`);
  check(`phone ${lang} legacy count labelled as including the author`,
    legacyPage.text.includes(includesAuthor));
  check(`phone ${lang} author withdraw button present and enabled`,
    legacyPage.buttons.some((b) => b.text.includes(supportedLabel) && !b.disabled && !b.ariaDisabled),
    JSON.stringify(legacyPage.buttons.slice(0, 6)));
  check(`phone ${lang} legacy overflow 0 console 0`,
    legacyPage.overflowX <= 0 && consoleErrors.length - errorsBefore === 0,
    `overflow=${legacyPage.overflowX} console=${consoleErrors.slice(errorsBefore).join(" | ")}`);
  // Author view of a need with no self-support: button disabled, reason shown.
  errorsBefore = consoleErrors.length;
  await evaluate(`location.hash = "#need/NEED-0002"; true`);
  await waitFor(async () => {
    const t = await evaluate(`document.querySelector("main")?.textContent || ""`);
    return t.includes(authorsCannot) ? t : null;
  });
  await evaluate(`[...document.querySelectorAll("main *")].find((el) => el.children.length === 0 && el.textContent.includes(${JSON.stringify("authorsCannot")}))?.scrollIntoView({ block: "center" }); true`.replace("authorsCannot", authorsCannot));
  await new Promise((r) => setTimeout(r, 600));
  const ownPage = await evaluate(PAGE_MEASURE);
  await shoot(`need-author-cannot-support-phone-${lang}`);
  surfaces++;
  console.log(`phone ${lang} own: authorsCannot=${ownPage.text.includes(authorsCannot)} overflow=${ownPage.overflowX} console=${consoleErrors.length - errorsBefore}`);
  check(`phone ${lang} author told they cannot support their own need`,
    ownPage.text.includes(authorsCannot));
  // Step 74: aria-disabled since Step 73, click guarded, server refuses.
  check(`phone ${lang} author support button disabled`,
    ownPage.buttons.some((b) => b.text.includes(supportLabel) && (b.disabled || b.ariaDisabled)),
    JSON.stringify(ownPage.buttons.slice(0, 6)));
  check(`phone ${lang} own overflow 0 console 0`,
    ownPage.overflowX <= 0 && consoleErrors.length - errorsBefore === 0,
    `overflow=${ownPage.overflowX} console=${consoleErrors.slice(errorsBefore).join(" | ")}`);
  // Documentation surface with the register.
  errorsBefore = consoleErrors.length;
  await navigate(base);
  await evaluate(`(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === ${JSON.stringify(docsLabel)} || b.textContent.trim() === ${JSON.stringify(docsLabel)});
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  await new Promise((r) => setTimeout(r, 1200));
  await evaluate(`document.getElementById("docs-step-65")?.scrollIntoView(); true`);
  await new Promise((r) => setTimeout(r, 500));
  const docs = await evaluate(PAGE_MEASURE);
  await shoot(`docs-step65-phone-${lang}`);
  surfaces++;
  const step65Title = lang === "en" ? "Step 65 self-support honesty" : "第 65 步自我支持诚实";
  console.log(`phone ${lang} docs: rows=${docs.rows} ${docs.fixed}/${docs.notVerified}/${docs.notReady} gate=${docs.gate} overflow=${docs.overflowX} console=${consoleErrors.length - errorsBefore}`);
  check(`phone ${lang} docs register 21 rows 13/5/3 gate not ready`,
    docs.rows === 21 && docs.fixed === 13 && docs.notVerified === 5 && docs.notReady === 3 && docs.gate === "not-ready",
    JSON.stringify({ rows: docs.rows, fixed: docs.fixed, gate: docs.gate }));
  check(`phone ${lang} docs step 65 section present`, docs.text.includes(step65Title));
  check(`phone ${lang} docs overflow 0 console 0`,
    docs.overflowX <= 0 && consoleErrors.length - errorsBefore === 0,
    `overflow=${docs.overflowX} console=${consoleErrors.slice(errorsBefore).join(" | ")}`);
}
ws.close();
chrome.kill();

// ---- Documentation Step 65 tells the truth about this run -------------------
const step65Start = app.indexOf("stepSection(65,");
const deploymentStart = app.indexOf('id: "deployment"', step65Start);
const step65 = step65Start >= 0 && deploymentStart > step65Start ? app.slice(step65Start, deploymentStart) : "";
check("step 65 documentation section present", step65.length > 0);
check("step 65 remaining NOT VERIFIED list present",
  step65.includes("nvRow(65)") && app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:") && (step65.includes("liveIntro(") || step65.includes("huntIntro(")) && app.includes("public sharing still off"));
check("step 65 live record honest",
  app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));
// Step 66: the Step 65 evidence sentence is historical and stays
// exactly as written then (48 checks, bundle about 386,000, parity
// 2,625 keys); current totals are pinned by the Step 66 script.
check("documentation exact numbers match the Step 65 run",
  step65.includes("passes 48 checks, 0 failures")
    && step65.includes("bundle about 386,000 bytes gzipped")
    && step65.includes("headroom at least 4,000 under the 392,537 bound")
    && step65.includes("register 15 items, 7 fixed, 5 NOT VERIFIED and 3 NOT READY")
    && step65.includes("actions 51")
    && step65.includes("Phone: 6 surfaces in English and Simplified Chinese, overflow 0, console errors 0")
    && step65.includes("Language parity 2,625 keys, 0 missing")
    && !step65.includes("STEP65_"),
  JSON.stringify({ checks: checks + 1, jsGzip, headroom, surfaces, i18nKeys }));

console.log(JSON.stringify({ checks, failures, jsGzip, headroom, surfaces, i18nKeys }));
if (failures.length) process.exit(1);
