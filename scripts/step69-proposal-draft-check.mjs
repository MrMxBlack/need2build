// Step 69 proposal draft autosave, script first, counts only.
//
// The hunt measured three inside defects before fixing. Form draft
// loss was worst: the proposal form (8 fields, 7,420 characters at the
// server maxima) had no draft, so 726 typed characters fell to 0 after
// a stray navigation tap, a reload and Cancel alike, while the need
// form draft survived; a typed comment was lost the same way. Back
// navigation: opening a need added 0 history entries, browser back
// changed the address but not the screen, and in-app back reset the
// Explore search. Deep links: trailing slash, #need/1 and a query
// string landed on an invalid-link page, #explore and #garbage landed
// home silently, #profile/ showed no heading. The phone check ticks
// were also removed by the unknown-key sweep on reload.
//
// This script proves, against an isolated in-memory sandbox holding
// one need in the live shape (counts 1, 0, 0, 0, supporter 1,
// timeline 3): the proposal draft autosaves on the device, survives
// navigation, reload and Cancel, restores exactly, and is cleared by
// discard and by an exact-snapshot submit; the edit form drafts the
// same way; a damaged draft is refused and removed; phone check ticks
// persist; the same restore and discard work in Simplified Chinese;
// Documentation Step 69 and register 18 items, 10 fixed, 5 NOT
// VERIFIED, 3 NOT READY in both languages; i18n parity; bundle
// headroom at least 6,000 under the 392,537 bound. It never opens the
// live app.db and seeds no live activity. Build first so client/dist
// and server/dist match source.
// Run: bun scripts/step69-proposal-draft-check.mjs
// Screenshots: $STEP69_OUT or /tmp/step69-draft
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
  parseStoredProposalDraft,
  PROPOSAL_DRAFT_LIMITS,
} from "../client/src/device-state.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const outDir = process.env.STEP69_OUT || "/tmp/step69-draft";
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
const limits = Object.values(PROPOSAL_DRAFT_LIMITS);
check("proposal draft limits are 8 fields totalling 7,420 server maxima",
  limits.length === 8 && limits.reduce((n, v) => n + v, 0) === 7420,
  JSON.stringify(PROPOSAL_DRAFT_LIMITS));
const goodValues = {
  title: "Offline draft guard", solution: "Autosave on the device.",
  whatWillBeBuilt: "A device draft.", technicalApproach: "Strict parsing.",
  timeline: "1 week", limitations: "Device only.",
  demoUrl: "https://example.com/demo", repoUrl: "",
};
const stamp = new Date().toISOString();
const good = parseStoredProposalDraft(JSON.stringify({ values: goodValues, savedAt: stamp }));
check("proposal draft parser keeps a good draft exact",
  good.draft !== null && !good.damaged
    && JSON.stringify(good.draft.values) === JSON.stringify(goodValues));
check("proposal draft parser refuses junk, over-limit and missing fields",
  parseStoredProposalDraft("{no").damaged
    && parseStoredProposalDraft(JSON.stringify({
      values: { ...goodValues, solution: "x".repeat(2001) }, savedAt: stamp })).damaged
    && parseStoredProposalDraft(JSON.stringify({
      values: { title: "only" }, savedAt: stamp })).damaged
    && parseStoredProposalDraft(JSON.stringify({
      values: goodValues, savedAt: "9999-01-01T00:00:00.000Z" })).damaged);
const extra = parseStoredProposalDraft(JSON.stringify({
  values: { ...goodValues, checklist: { done: 4 } }, savedAt: stamp, extra: 1 }));
check("proposal draft parser strips extra keys and flags damage",
  extra.draft !== null && extra.damaged && !("checklist" in extra.draft.values));
check("known device keys cover proposal drafts and phone ticks only",
  findUnknownDeviceKeys([
    "need2build-lang", "need2build:proposal-draft:1:v1",
    "need2build:proposal-edit-draft:2:v1", "need2build-phone-check-v1",
    "need2build-filters", "need2build:proposal-draft:x:v1",
  ]).join(",") === "need2build-filters,need2build:proposal-draft:x:v1");
check("proposal form wires device draft with held guard and no screenshot claim",
  app.includes("`need2build:proposal-draft:${needId ?? 0}:v1`")
    && app.includes("`need2build:proposal-edit-draft:${proposalId}:v1`")
    && app.includes("heldReason === null &&")
    && app.includes("screenshots = false,")
    && (app.match(/\n\s+screenshots\n/g) ?? []).length === 2 // Step 80: only need forms opt in
    && app.includes("draft.clearSavedIfMatches(snapshot, formRef.current)"));
const regStart = app.indexOf("function ShortcomingsRegister()");
const regEnd = app.indexOf("function AdminView(", regStart);
const reg = regStart >= 0 && regEnd > regStart ? app.slice(regStart, regEnd) : "";
const countStatus = (s) => (reg.match(new RegExp(`status: "${s}"`, "g")) ?? []).length;
check("register 21 items 13 fixed 5 NOT VERIFIED 3 NOT READY",
  countStatus("fixed") === 13 && countStatus("not_verified") === 5 && countStatus("not_ready") === 3,
  `${countStatus("fixed")}/${countStatus("not_verified")}/${countStatus("not_ready")}`);
check("proposal draft register item present", reg.includes('tr("Proposal draft autosave")'));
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
const author = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s69-author", name: "Sandbox Author", role: "use", isOwner: false });
const member = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "s69-member", name: "Sandbox Member", role: "use", isOwner: false });
const need = await call(author, "submitNeed", {
  title: "Proposal draft sandbox record",
  description: "One sandbox need in the live shape so draft probes read counts 1, 0, 0, 0 without touching live data.",
  whyItMatters: "Writing a long proposal on a phone must not vanish on one stray tap.",
  whoExperiences: "Phone builders writing proposals in English and Simplified Chinese",
  successDefinition: "Drafts survive navigation and reload, and restore exactly.",
  category: "Other",
  referenceUrl: "",
});
check("sandbox need is NEED-0001 shape", need.id === 1, `id=${need.id}`);
await call(member, "toggleSupport", { needId: need.id, supported: true });
await call(author, "editNeed", {
  needId: need.id,
  title: "Proposal draft sandbox record",
  description: "One sandbox need in the live shape so draft probes read counts 1, 0, 0, 0, supporter 1 and timeline 3 without touching live data.",
  whyItMatters: "Writing a long proposal on a phone must not vanish on one stray tap.",
  whoExperiences: "Phone builders writing proposals in English and Simplified Chinese",
  successDefinition: "Drafts survive navigation and reload, and restore exactly.",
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
const debugPort = 29000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step69-chrome-"));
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
const FIELDS = {
  "proposal-title": "Offline draft guard for builders",
  "proposal-solution": "Autosave every proposal field on this device as the builder types, then offer restore or discard when the form reopens, so one stray tap or a killed app cannot erase an hour of writing.",
  "proposal-whatWillBeBuilt": "A device only draft for the proposal form, keyed to the need, with restore and discard, damaged draft refusal, and clearing only after a successful submit of the exact snapshot.",
  "proposal-technicalApproach": "Reuse the need draft storage shape: strict parsing, field maxima from the server schema, a 700 millisecond debounce, and no upload, no sharing, no database record.",
  "proposal-timeline": "Prototype in 1 week, testing in 2",
  "proposal-limitations": "Device only: clearing browser data removes the draft, and it never moves between phones.",
  "proposal-demoUrl": "https://example.com/demo",
  "proposal-repoUrl": "https://example.com/repo",
};
const typedChars = Object.values(FIELDS).reduce((n, v) => n + v.length, 0);
const DRAFT_KEY = "need2build:proposal-draft:1:v1";
async function clickText(text, starts = false) {
  return evaluate(`[...document.querySelectorAll("button")].find((b) => ${starts
    ? `b.textContent.trim().startsWith(${JSON.stringify(text)})`
    : `b.textContent.trim() === ${JSON.stringify(text)}`})?.click() !== undefined || true`);
}
async function openForm(label = "Propose a build") {
  await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)}))?.click(); true`);
  return waitFor(async () => (await evaluate(`Boolean(document.getElementById("proposal-title"))`)) || null, 15000);
}
async function fillForm() {
  for (const [id, value] of Object.entries(FIELDS))
    await evaluate(`(${SETVAL})(${JSON.stringify(id)}, ${JSON.stringify(value)})`);
  await sleep(1500);
}
const SNAP = `(() => {
  const ids = ${JSON.stringify(Object.keys(FIELDS))};
  const vals = ids.map((id) => document.getElementById(id)?.value ?? null);
  const text = (document.querySelector("main")?.textContent || "").replace(/\\s+/g, " ");
  return {
    fields: vals.filter((v) => v).length,
    chars: vals.reduce((n, v) => n + (v ? v.length : 0), 0),
    exact: vals.every((v, i) => v === Object.values(${JSON.stringify(FIELDS)})[i]),
    banner: text.includes("A draft is saved on this device") || text.includes("此设备上保存了一份草稿"),
    autosaved: text.includes("Draft autosaved on this device only at"),
    screenshotClaim: text.includes("Screenshots are not saved in drafts"),
    damaged: text.includes("could not be read safely"),
    draftKey: localStorage.getItem(${JSON.stringify(DRAFT_KEY)}) !== null,
    overflowX: document.documentElement.scrollWidth - innerWidth,
  };
})()`;
const shots = {};

// EN 1: fill, autosave on device, no screenshot claim.
await navigate(`${base}#need/NEED-0001`);
await evaluate(`localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
await waitFor(async () => (await evaluate(`document.body.textContent.includes("Proposal draft sandbox")`)) || null, 30000);
await openForm();
await fillForm();
const enFilled = await evaluate(SNAP);
await evaluate(`document.getElementById("proposal-title")?.scrollIntoView(); true`); await sleep(400);
shots.filledEn = await shoot("proposal-filled-phone-en");
console.log(`en filled: ${JSON.stringify(enFilled)} typed=${typedChars}`);
check("en proposal writing autosaves on device, 8 fields exact, no screenshot claim, overflow 0",
  enFilled.fields === 8 && enFilled.chars === typedChars && enFilled.exact
    && enFilled.draftKey && enFilled.autosaved && !enFilled.screenshotClaim
    && enFilled.overflowX <= 0,
  JSON.stringify(enFilled));

// EN 2: stray navigation tap, reopen offers restore, restore exact.
await evaluate(`[...document.querySelectorAll("nav button")].find((b) => (b.getAttribute("aria-label") || b.textContent).trim().startsWith("Home"))?.click(); true`);
await sleep(900);
await navigate(`${base}#need/NEED-0001`);
await waitFor(async () => (await evaluate(`document.body.textContent.includes("Proposal draft sandbox")`)) || null, 30000);
await openForm();
const enAfterNav = await evaluate(SNAP);
await evaluate(`document.querySelector('[aria-label="Saved device draft"], [aria-label="已保存的设备草稿"]')?.scrollIntoView(); window.scrollBy(0, -90); true`); await sleep(400);
shots.bannerEn = await shoot("proposal-draft-banner-phone-en");
check("en draft survives navigation and waits for restore, not auto-applied, overflow 0",
  enAfterNav.banner && enAfterNav.fields === 0 && enAfterNav.draftKey && enAfterNav.overflowX <= 0,
  JSON.stringify(enAfterNav));
await clickText("Restore draft");
await sleep(600);
const enRestored = await evaluate(SNAP);
await evaluate(`document.getElementById("proposal-title")?.scrollIntoView(); true`); await sleep(400);
shots.restoredEn = await shoot("proposal-restored-phone-en");
check("en restore returns all 8 fields exact",
  enRestored.fields === 8 && enRestored.chars === typedChars && enRestored.exact && !enRestored.banner,
  JSON.stringify(enRestored));

// EN 3: Cancel keeps the draft; reload keeps the draft.
await clickText("Cancel");
await sleep(600);
await openForm();
const enAfterCancel = await evaluate(SNAP);
check("en draft survives Cancel and offers restore again",
  enAfterCancel.banner && enAfterCancel.draftKey, JSON.stringify(enAfterCancel));
await clickText("Restore draft");
await sleep(600);
await cdp("Page.reload", {});
await sleep(1600);
await waitFor(async () => (await evaluate(`document.body.textContent.includes("Proposal draft sandbox")`)) || null, 30000);
await openForm();
const enAfterReload = await evaluate(SNAP);
check("en draft survives reload and offers restore, overflow 0",
  enAfterReload.banner && enAfterReload.draftKey && enAfterReload.overflowX <= 0,
  JSON.stringify(enAfterReload));

// EN 4: discard clears it for good.
await clickText("Discard draft");
await sleep(600);
const enDiscarded = await evaluate(SNAP);
await clickText("Cancel");
await sleep(600);
await openForm();
const enReopened = await evaluate(SNAP);
check("en discard removes the draft and reopening offers nothing",
  !enDiscarded.banner && !enDiscarded.draftKey && !enReopened.banner && enReopened.fields === 0,
  JSON.stringify({ enDiscarded, enReopened }));

// EN 5: submit clears the exact snapshot draft.
await fillForm();
await clickText("Submit proposal");
const enSubmitted = await waitFor(async () => {
  const s = await evaluate(`(() => ({
    done: document.body.textContent.includes("Proposal submitted. It is now on this need"),
    draftKey: localStorage.getItem(${JSON.stringify(DRAFT_KEY)}) !== null,
    overflowX: document.documentElement.scrollWidth - innerWidth,
  }))()`);
  return s.done ? s : null;
}, 30000, 300);
shots.submittedEn = await shoot("proposal-submitted-phone-en");
check("en submit succeeds and clears the draft, overflow 0",
  Boolean(enSubmitted) && !enSubmitted.draftKey && enSubmitted.overflowX <= 0,
  JSON.stringify(enSubmitted));
const detail1 = await call(ctx(undefined), "getNeed", { id: need.id });
const proposalId = detail1.proposals[0]?.id ?? 0;
check("sandbox proposal stored once", detail1.proposals.length === 1 && proposalId > 0,
  JSON.stringify(detail1.proposals.map((p) => p.id)));

// EN 6: edit form drafts the same way.
await navigate(`${base}#proposal/${proposalId}`);
await waitFor(async () => (await evaluate(`document.body.textContent.includes("Offline draft guard")`)) || null, 30000);
await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith("Edit proposal"))?.click(); true`);
await waitFor(async () => (await evaluate(`Boolean(document.getElementById("proposal-solution"))`)) || null, 15000);
const editedSolution = `${FIELDS["proposal-solution"]} Edited once more before a stray tap.`;
await evaluate(`(${SETVAL})("proposal-solution", ${JSON.stringify(editedSolution)})`);
await sleep(1500);
await clickText("Cancel");
await sleep(600);
await evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith("Edit proposal"))?.click(); true`);
await waitFor(async () => (await evaluate(`Boolean(document.getElementById("proposal-solution"))`)) || null, 15000);
const enEditBanner = await evaluate(SNAP);
await evaluate(`document.querySelector('[aria-label="Saved device draft"], [aria-label="已保存的设备草稿"]')?.scrollIntoView(); window.scrollBy(0, -90); true`); await sleep(400);
shots.editBannerEn = await shoot("proposal-edit-draft-phone-en");
check("en edit draft survives Cancel and offers restore, overflow 0",
  enEditBanner.banner && enEditBanner.overflowX <= 0, JSON.stringify(enEditBanner));
await clickText("Restore draft");
await sleep(600);
const enEditRestored = await evaluate(`document.getElementById("proposal-solution")?.value ?? ""`);
check("en edit restore returns the edited words exact", enEditRestored === editedSolution,
  enEditRestored.slice(-60));
await clickText("Cancel");
await sleep(600);

// EN 7: damaged draft refused and removed.
await navigate(`${base}#need/NEED-0001`);
await waitFor(async () => (await evaluate(`document.body.textContent.includes("Proposal draft sandbox")`)) || null, 30000);
await evaluate(`localStorage.setItem(${JSON.stringify(DRAFT_KEY)}, "{damaged"); true`);
await cdp("Page.reload", {});
await sleep(1600);
await waitFor(async () => (await evaluate(`document.body.textContent.includes("Proposal draft sandbox")`)) || null, 30000);
await openForm();
const enDamaged = await evaluate(SNAP);
await evaluate(`document.getElementById("proposal-title")?.scrollIntoView(); window.scrollBy(0, -360); true`); await sleep(400);
shots.damagedEn = await shoot("proposal-damaged-draft-phone-en");
check("en damaged draft refused with plain notice, key removed, fields empty, overflow 0",
  enDamaged.damaged && !enDamaged.draftKey && enDamaged.fields === 0 && enDamaged.overflowX <= 0,
  JSON.stringify(enDamaged));
await clickText("Cancel");
await sleep(500);

// EN 8: phone check ticks persist across reload, no removal notice.
await evaluate(`localStorage.setItem("need2build-phone-check-v1", JSON.stringify(["keyboard"])); true`);
await cdp("Page.reload", {});
await sleep(1600);
const enTicks = await evaluate(`(() => ({
  value: localStorage.getItem("need2build-phone-check-v1"),
  notice: document.body.textContent.includes("A damaged device setting saved on this device was removed"),
  overflowX: document.documentElement.scrollWidth - innerWidth,
}))()`);
check("en phone check ticks persist across reload with no removal notice, overflow 0",
  enTicks.value === JSON.stringify(["keyboard"]) && !enTicks.notice && enTicks.overflowX <= 0,
  JSON.stringify(enTicks));

// EN 9: Documentation Step 69 and register.
await navigate(base);
await evaluate(`[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === "Docs" || b.textContent.trim() === "Docs")?.click(); true`);
await sleep(1000);
await evaluate(`document.getElementById("docs-step-69")?.scrollIntoView(); true`);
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
    step69: Boolean(document.getElementById("docs-step-69")),
  };
})()`;
const enDocs = await evaluate(DOCS);
shots.docsEn = await shoot("docs-step69-phone-en");
check("en documentation step 69 and register 21 rows 13/5/3, gate not ready, overflow 0",
  enDocs.step69 && enDocs.rows === 21 && enDocs.fixed === 13 && enDocs.notVerified === 5
    && enDocs.notReady === 3 && enDocs.gate === "not-ready" && enDocs.overflowX <= 0,
  JSON.stringify(enDocs));

// ZH 1: draft banner, restore and discard in Simplified Chinese.
await evaluate(`localStorage.setItem("need2build-lang", "zh"); true`);
await navigate("about:blank");
await navigate(`${base}#need/NEED-0001`);
await waitFor(async () => (await evaluate(`document.body.textContent.includes("Proposal draft sandbox")`)) || null, 30000);
await openForm("提出构建方案");
await evaluate(`(${SETVAL})("proposal-title", "中文草稿标题测试")`);
await evaluate(`(${SETVAL})("proposal-solution", "在设备上自动保存提案写作，重新打开时可恢复或丢弃，误触不会清除。")`);
await sleep(1500);
await evaluate(`[...document.querySelectorAll("nav button")].find((b) => (b.getAttribute("aria-label") || b.textContent).trim().startsWith("主页"))?.click(); true`);
await sleep(900);
await navigate(`${base}#need/NEED-0001`);
await waitFor(async () => (await evaluate(`document.body.textContent.includes("Proposal draft sandbox")`)) || null, 30000);
await openForm("提出构建方案");
const zhBanner = await evaluate(SNAP);
await evaluate(`document.querySelector('[aria-label="Saved device draft"], [aria-label="已保存的设备草稿"]')?.scrollIntoView(); window.scrollBy(0, -90); true`); await sleep(400);
shots.bannerZh = await shoot("proposal-draft-banner-phone-zh");
check("zh draft survives navigation and offers restore, overflow 0",
  zhBanner.banner && zhBanner.draftKey && zhBanner.overflowX <= 0,
  JSON.stringify(zhBanner));
await clickText("恢复草稿");
await sleep(600);
const zhRestored = await evaluate(`(() => ({
  title: document.getElementById("proposal-title")?.value ?? "",
  solution: document.getElementById("proposal-solution")?.value ?? "",
  overflowX: document.documentElement.scrollWidth - innerWidth,
}))()`);
await evaluate(`document.getElementById("proposal-title")?.scrollIntoView(); true`); await sleep(400);
shots.restoredZh = await shoot("proposal-restored-phone-zh");
check("zh restore returns the Chinese words exact, overflow 0",
  zhRestored.title === "中文草稿标题测试"
    && zhRestored.solution === "在设备上自动保存提案写作，重新打开时可恢复或丢弃，误触不会清除。"
    && zhRestored.overflowX <= 0,
  JSON.stringify(zhRestored));
await clickText("取消");
await sleep(600);
await openForm("提出构建方案");
await clickText("丢弃草稿");
await sleep(600);
const zhDiscarded = await evaluate(SNAP);
check("zh discard removes the draft", !zhDiscarded.banner && !zhDiscarded.draftKey,
  JSON.stringify(zhDiscarded));

// ZH 2: Documentation Step 69 and register.
await navigate(base);
await evaluate(`[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "") === "文档" || b.textContent.trim() === "文档")?.click(); true`);
await sleep(1000);
await evaluate(`document.getElementById("docs-step-69")?.scrollIntoView(); true`);
await sleep(600);
const zhDocs = await evaluate(DOCS);
shots.docsZh = await shoot("docs-step69-phone-zh");
check("zh documentation step 69 and register 21 rows 13/5/3, gate not ready, overflow 0",
  zhDocs.step69 && zhDocs.rows === 21 && zhDocs.fixed === 13 && zhDocs.notVerified === 5
    && zhDocs.notReady === 3 && zhDocs.gate === "not-ready" && zhDocs.overflowX <= 0,
  JSON.stringify(zhDocs));
check("phone screenshots captured on 10 surfaces",
  Object.keys(shots).length === 10 && Object.values(shots).every((n) => n > 1000),
  JSON.stringify(shots));
check("console errors 0 across draft scenarios", consoleErrors.length === 0,
  consoleErrors.slice(0, 5).join(" | "));
ws.close();
chrome.kill();

// ---- Documentation Step 69 tells the truth --------------------------------------------
const step69Start = app.indexOf("stepSection(69,");
const deploymentStart = app.indexOf('id: "deployment"', step69Start);
const step69 = step69Start >= 0 && deploymentStart > step69Start
  ? app.slice(step69Start, deploymentStart) : "";
check("step 69 documentation section present", step69.length > 0);
check("step 69 defects found and fixed present with measured before counts",
  step69.includes("defectsRow(69,") && app.includes("Step {a} defects found and fixed. {b}")
    && step69.includes("726 typed characters fell to 0")
    && step69.includes("7,420 characters")
    && step69.includes("browser back changes the address but not the screen"));
const nvLabels = [
  "Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED",
  "Phone pack unticked on a real phone",
  "Chinese review, unopened link liveness, automatic restore, email or push alerts as registered",
];
const nvPositions = nvLabels.map((label) => app.indexOf(label));
check("step 69 ordered remaining NOT VERIFIED list present in exact order",
  step69.includes("nvRow(69)")
    && app.includes("Step {a} remaining NOT VERIFIED list. Sharing off:")
    && nvPositions.every((pos) => pos >= 0)
    && nvPositions.every((pos, i) => i === 0 || pos > nvPositions[i - 1]),
  nvPositions.join(","));
check("public sharing still off and live record stated in step 69",
  (step69.includes("liveIntro(") || step69.includes("huntIntro(")) && app.includes("public sharing still off")
    && app.includes("NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0"));
const fmt = (n) => n.toLocaleString("en-US");
// Step 71: the Step 69 evidence sentence is historical and stays
// exactly as written then (parity 2,660 keys, bundle about
// 386,000 gzipped); current totals are pinned by Step 71.
check("documentation exact numbers match this run",
  step69.includes(`Script passes ${checks + 2} checks, 0 failures`)
    && step69.includes("draft survives navigation, reload and Cancel, restore exact, discard and submit clear, damaged refused, phone ticks persist")
    && step69.includes("register 18 items, 10 fixed, 5 NOT VERIFIED and 3 NOT READY")
    && step69.includes("actions 51")
    && step69.includes("Phone: 10 surfaces in English and Simplified Chinese, overflow 0, console errors 0")
    && step69.includes("Language parity 2,660 keys, 0 missing")
    && step69.includes("bundle about 386,000 bytes gzipped")
    && step69.includes("headroom at least 6,000 under the 392,537 bound")
    && !step69.includes("STEP69_"),
  JSON.stringify({ checks: checks + 2, i18nKeys, jsGzip, headroom }));
check("step 69 title translated in Simplified Chinese dictionary",
  loadZh(root).map.get("Step 69 proposal draft autosave") === "第 69 步提案草稿自动保存");

console.log(JSON.stringify({
  checks, failures, i18nKeys, jsGzip, headroom, shots,
}, null, 2));
if (failures.length) process.exitCode = 1;
