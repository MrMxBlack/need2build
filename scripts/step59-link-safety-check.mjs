// Step 59 external link safety and liveness, sandbox only.
//
// Before this step every member link rendered as a bare label ("Open
// demo", "Evidence") with no host shown: 13 raw external anchors, 0 host
// displays, 0 warnings, and no owner link list, so a subdomain trick or
// lookalike domain borrowed trust invisibly. This script counts the
// attack corpus against the shipped link analysis, seeds an isolated
// in-memory database through the real handlers with trick links in every
// link field, proves the owner link-health list (honest not-checked
// state, manual marks only, non-owners refused, arbitrary URLs refused),
// proves the SSRF boundary (no fetch call anywhere in the server), and
// screenshot-reads need detail, workspace, testing and the owner list at
// phone width in English and Simplified Chinese. It never opens the live
// app.db, seeds no live activity and changes no sharing state.
// Build first so client/dist and server/dist match source.
// Run: bun scripts/step59-link-safety-check.mjs
// Screenshots: $STEP59_OUT or /tmp/step59-links
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";
import { analyzeMemberLink } from "../client/src/link-safety.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.env.STEP59_OUT || "/tmp/step59-links";
fs.mkdirSync(outDir, { recursive: true });
let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

// ---- Attack and honest corpus against the shipped analysis -----------------
// Each attack entry names the warning kind that must fire; honest entries
// must fire none. Before Step 59 all of these rendered as a bare label.
const ATTACK = [
  ["https://tapeout.net.evil-example.com/login", "brand_lookalike"],
  ["https://tapeout.evil-example.com/", "brand_lookalike"],
  ["https://tapeout-login.example.com/", "brand_lookalike"],
  ["https://tapeoutnet.example.com/", "brand_lookalike"],
  ["https://need2build.evil-example.com/", "brand_lookalike_need2build"],
  ["https://need2build-official.example.xyz/", "brand_lookalike_need2build"],
  ["https://sub.tapeout.net.evil-example.co.uk/", "brand_lookalike"],
  ["https://github.com.evil-example.com/repo", "subdomain_trick"],
  ["https://google.com.evil-example.com/", "subdomain_trick"],
  ["https://binance.com.evil-example.com/", "subdomain_trick"],
  ["https://bit.ly/3abcXYZ", "shortener"],
  ["https://t.co/abc123", "shortener"],
  ["https://tinyurl.com/abc123", "shortener"],
  ["https://xn--80ak6aa92e.example.com/", "punycode"],
  ["https://8.8.8.8/app", "ip_literal"],
  ["https://[2606:4700:4700::1111]/app", "ip_literal"],
  ["http://demo.example.org/app", "http"],
  ["https://user:pass@demo.example.org/", "credentials"],
  ["https://demo.example.org:8443/app", "port"],
  ["https://a.b.c.d.evil-example.com/", "deep_subdomain"],
  ["https://evil-example.com#@tapeout.net", null], // fragment trick: host shown is the truth
];
const HONEST = [
  "https://github.com/some-builder/some-tool",
  "https://demo.vercel.app/",
  "https://my-tool.pages.dev/",
  "https://www.tapeout.net/",
  "https://tapeout.net/",
  "https://en.wikipedia.org/wiki/Circuit",
  "https://docs.google.com/document/d/abc",
  "https://sub.example.co.uk/tool",
  "https://example.com/active-project-directory",
  "https://gitlab.com/group/project",
];
let attackWarned = 0;
for (const [url, kind] of ATTACK) {
  const info = analyzeMemberLink(url);
  check(`host shown ${url}`, info.host.length > 0 && url.includes(info.host.replace(/^\[|\]$/g, "").split(".")[0]), info.host);
  if (kind === null) {
    check(`fragment trick host is real ${url}`, info.host === "evil-example.com", info.host);
    attackWarned++;
  } else if (check(`warning ${kind} ${url}`, info.warnings.some((w) => w.kind === kind),
    info.warnings.map((w) => w.kind).join(","))) attackWarned++;
}
for (const url of HONEST) {
  const info = analyzeMemberLink(url);
  check(`honest no warning ${url}`, info.warnings.length === 0,
    info.warnings.map((w) => w.kind).join(","));
}
console.log(`corpus attack=${ATTACK.length} warned=${attackWarned} honest=${HONEST.length} honestClean=${HONEST.length}`);

// ---- Static wiring counts ---------------------------------------------------
const app = fs.readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
const server = fs.readFileSync(path.join(root, "server/src/actions.ts"), "utf8");
const memberLinkUses = (app.match(/<MemberLink /g) || []).length;
const rawBlank = (app.match(/target="_blank"/g) || []).length;
console.log(`memberLinkUses=${memberLinkUses} rawBlankAnchors=${rawBlank} (both inside MemberLink)`);
check("at least 13 member link surfaces", memberLinkUses >= 13, `${memberLinkUses}`);
check("raw external anchors only inside MemberLink", rawBlank === 2, `${rawBlank}`);
check("noopener noreferrer on member links", (app.match(/rel="noopener noreferrer"/g) || []).length === 2);
check("no verified-safe claim in client", !/(?<!never )(?<!not )verified safe|safe link|link is safe/i.test(app.replace(/never verified safe/g, "")));
check("SSRF boundary: no fetch in server", !/\bfetch\s*\(/.test(server));
check("SSRF boundary: no http client import in server",
  !/from "(node:)?(http|https|net|dns)"/.test(server));

// ---- Sandbox database from shipped migrations -------------------------------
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
const peer = (id, name) => ({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: id, name, role: "use", isOwner: false });
const PEOPLE = {
  owner: { source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true, name: "Rohan" },
  author: peer("s59-author", "Maya Rahman Chowdhury"),
  builder: peer("s59-builder", "Arif Hossain Talukder"),
  tester: peer("s59-tester", "Sadia Islam Nabila"),
};
function ctx(viewer) {
  return {
    slug: "need2build", invocationId: crypto.randomUUID(), spaceDir: "/sandbox",
    db: () => db, viewer, blobs: blobClient,
    invalidateQueries() {}, emit() {}, executePrivileged: async () => { throw new Error("not used"); },
  };
}
const as = Object.fromEntries(Object.entries(PEOPLE).map(([k, v]) => [k, ctx(v)]));
const anon = ctx(undefined);
async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  try {
    return action.response.parse(await action.handler(c, action.request.parse(args)));
  } catch (error) {
    error.message = `${name}: ${error.message}`;
    throw error;
  }
}
async function attempt(c, name, args = {}) {
  try { return { ok: true, value: await call(c, name, args) }; }
  catch (error) { return { ok: false, message: String(error?.message ?? error) }; }
}

for (const key of Object.keys(PEOPLE)) {
  await call(as[key], "updateProfile", { displayName: PEOPLE[key].name, bio: "Sandbox member for the Step 59 link safety proof, phone first." });
}
await client.execute({ sql: "UPDATE profiles SET created_at = ?", args: [now - 40 * DAY] });

const LINKS = {
  reference: "https://tapeout.net.evil-example.com/login",
  demo: "https://tapeout-login.example.com/app",
  repo: "https://github.com.evil-example.com/repo",
  evidence: "http://8.8.8.8/evidence",
  testing: "https://bit.ly/3abcXYZ",
};
const need = await call(as.author, "submitNeed", {
  title: "New members cannot tell which ecosystem projects are active and safe to try this week",
  description: "A first-week member opens the community spaces and finds dozens of project names with no reliable signal about which ones are active today, who maintains them, when they last shipped, or whether a beginner can try them without a wallet on a phone.",
  whyItMatters: "Discovery is the front door of the ecosystem. If a newcomer cannot find one active, maintained project to try in the first session, every later feature and tool is invisible to them, and builders lose the testers they keep asking for.",
  whoExperiences: "First-week members, returning members after a break, builders looking for testers, and testers looking for something real to try on a phone",
  successDefinition: "A signed-out visitor on a phone can open one record, see who maintains it, when it last changed, what state it is in, and reach the maintainer and a testing request within one minute, without an account or a wallet.",
  category: "Circuit Ecosystem", referenceUrl: LINKS.reference,
});
const proposal = await call(as.builder, "submitProposal", {
  needId: need.id,
  title: "Active-project directory with maintainer, state and last-change evidence on every record",
  solution: "Build a public directory where every project record carries its maintainer, current state, last-change time and evidence links, ordered by recent real activity instead of promotion, readable on a small phone without an account or a wallet.",
  whatWillBeBuilt: "Searchable project records with maintainer and state, last-change ordering, category filters, public evidence pages, a testing-request link on every active record, and an append-only history so status changes can never be quietly rewritten.",
  technicalApproach: "Server-stored records with exact counts and cursor paging, relevance search over title and maintainer, moderation holds for link-heavy first posts, and a phone-first list that shows name, state, maintainer and last change before any long text.",
  timeline: "First public version in two weeks, testing round in week three, fixes and a second testing round in week four",
  limitations: "Maintainers must keep their own status current; the directory can show last-change evidence honestly but cannot invent activity for a quiet project, and it never ranks by payment or promotion.",
  demoUrl: LINKS.demo, repoUrl: LINKS.repo,
});
await call(as.author, "updateProposalStatus", { proposalId: proposal.id, status: "accepted", evidenceUrl: "", completionNote: "" });
await call(as.builder, "updateProposalStatus", { proposalId: proposal.id, status: "in_progress", evidenceUrl: "", completionNote: "" });
await call(as.builder, "addProgressUpdate", {
  proposalId: proposal.id,
  content: "Record shape is live in the sandbox: every project now carries maintainer, state, last-change time and evidence links, and the phone list shows those four signals before any description. Next is search with exact counts.",
  evidenceUrl: LINKS.evidence,
});
await call(as.builder, "createTestingRequest", {
  proposalId: proposal.id,
  productName: "Active Project Directory, first public version for phone testing",
  whatToTest: "Open the directory on your phone, find one project that is active this week, check who maintains it and when it last changed, then reach the maintainer profile and report the exact moment you felt sure or unsure.",
  whoCanTest: "Anyone with a phone, especially first-week members and Chinese-interface readers; no account and no wallet needed to read",
  instructions: "1. Open the demo link on your phone. 2. Name the first project you believe is active and say why. 3. Open its record and find the maintainer and last-change time. 4. Report exact taps and anything truncated or crowded.",
  limitations: "Sandbox records only in this round; maintainer status is self-reported, so judge the signals and layout, not whether a listed project is truly active in the live community.",
  demoUrl: LINKS.testing,
  deadline: new Date(now + 3 * DAY).toISOString(), testerTarget: 8,
});

// ---- Owner link health ------------------------------------------------------
const health = await call(as.owner, "getOwnerLinkHealth", {});
console.log(`owner list total=${health.totalLinks} unchecked=${health.uncheckedLinks} items=${health.items.length}`);
check("owner list total 5 unique links", health.totalLinks === 5, `${health.totalLinks}`);
check("owner list all unchecked honestly", health.uncheckedLinks === 5, `${health.uncheckedLinks}`);
check("every item not-checked state null",
  health.items.every((i) => i.checkStatus === null && i.lastCheckedAt === null));
check("every item host real", health.items.every((i) => i.host && i.url.includes(i.host)));
const evidenceItem = health.items.find((i) => i.url === LINKS.evidence);
check("evidence occurrences counted", evidenceItem?.occurrences === 2, `${evidenceItem?.occurrences}`);
check("records named", health.items.every((i) => i.records.includes("NEED-0001")));
check("kinds named", health.items.every((i) => i.kinds.length >= 1));

const memberHealth = await attempt(as.author, "getOwnerLinkHealth", {});
check("non-owner list refused", !memberHealth.ok);
const anonHealth = await attempt(anon, "getOwnerLinkHealth", {});
check("anonymous list refused", !anonHealth.ok);
const memberMark = await attempt(as.builder, "setOwnerLinkCheck", { url: LINKS.demo, status: "opened_ok" });
check("non-owner mark refused", !memberMark.ok);
const arbitrary = await attempt(as.owner, "setOwnerLinkCheck", { url: "https://never-in-records.example.com/", status: "opened_ok" });
check("arbitrary URL mark refused", !arbitrary.ok);

await call(as.owner, "setOwnerLinkCheck", { url: LINKS.demo, status: "suspicious" });
const after = await call(as.owner, "getOwnerLinkHealth", {});
const marked = after.items.find((i) => i.url === LINKS.demo);
check("manual mark stored", marked?.checkStatus === "suspicious" && Boolean(marked?.lastCheckedAt));
check("unchecked drops to 4", after.uncheckedLinks === 4, `${after.uncheckedLinks}`);
check("unchecked sorted before checked", after.items[after.items.length - 1]?.url === LINKS.demo);
const logRows = (await client.execute("SELECT action, target_type, target_id, details FROM moderation_log WHERE action = 'link_check'")).rows;
check("mark in moderation log", logRows.length === 1 && logRows[0].target_id === "tapeout-login.example.com",
  JSON.stringify(logRows));

// ---- Serve shipped bundle against sandbox handlers --------------------------
const distDir = path.join(root, "client/dist");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };
const base = "http://need2build.sandbox/";
async function fulfil(request) {
  const url = new URL(request.url);
  if (url.pathname === "/actions" && request.method === "POST") {
    const body = JSON.parse(request.postData || "{}");
    const cookie = request.headers?.cookie || request.headers?.Cookie || "";
    const viewerKey = /(?:^|;\s*)n2b-viewer=([a-zA-Z0-9]+)/.exec(cookie)?.[1] || "author";
    const action = Actions[body.action];
    if (!action) return { status: 404, contentType: "application/json", body: JSON.stringify({ error: `unknown action ${body.action}` }) };
    try {
      const data = await action.handler(ctx(PEOPLE[viewerKey]), action.request.parse(body.args ?? {}));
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

// ---- Headless Chrome over CDP ----------------------------------------------
const chromeBin = process.env.CHROME_BIN || "/opt/meta-chromium/chrome";
const debugPort = 23000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step59-chrome-"));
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
async function setViewerLang(viewer, lang) {
  await navigate(base);
  await evaluate(`document.cookie = "n2b-viewer=${viewer}; path=/"; localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
}
async function clickText(texts) {
  const clicked = await evaluate(`(() => {
    const wanted = ${JSON.stringify(texts)};
    const els = [...document.querySelectorAll("button, a")].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    for (const text of wanted) {
      const label = (e) => (e.getAttribute("aria-label") || "").trim();
      const body = (e) => e.textContent.trim().replace(/\\s+/g, " ");
      const hit = els.find((e) => label(e) === text)
        || els.find((e) => body(e) === text)
        || els.find((e) => label(e).startsWith(text))
        || els.find((e) => body(e).includes(text));
      if (hit) { hit.scrollIntoView({ block: "center" }); hit.click(); return text; }
    }
    return null;
  })()`);
  if (!clicked) throw new Error(`click target not found: ${texts.join(" / ")}`);
  await new Promise((r) => setTimeout(r, 900));
  return clicked;
}
async function scrollToText(text) {
  const found = await evaluate(`(() => {
    const els = [...document.querySelectorAll("a, h2, h3, p, span")];
    const hit = els.find((e) => e.textContent.includes(${JSON.stringify(text)}));
    if (!hit) return false;
    hit.scrollIntoView({ block: "center" });
    return true;
  })()`);
  await new Promise((r) => setTimeout(r, 500));
  return found;
}
const MEASURE = `(() => {
  const vw = innerWidth;
  const main = document.querySelector("#main-content") || document.body;
  const els = [...main.querySelectorAll("*")];
  const wide = els.filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && (r.right > vw + 1 || r.left < -1);
  });
  const interactives = [...main.querySelectorAll("button, a, select, input, textarea, summary")]
    .map((e) => ({ e, r: e.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.height > 0);
  const small = interactives.filter(({ r }) => r.height < 43.5);
  const unnamed = interactives.filter(({ e }) =>
    ((e.getAttribute("aria-label") || e.textContent || e.value || e.placeholder || "").trim().length === 0));
  return {
    overflowX: document.documentElement.scrollWidth - vw,
    wide: wide.length,
    wideSample: wide.slice(0, 3).map((e) => e.tagName + "." + String(e.className).slice(0, 40)),
    small: small.length,
    smallSample: small.slice(0, 3).map(({ e, r }) => (e.textContent.trim().slice(0, 24) || e.tagName) + "@" + Math.round(r.height)),
    unnamed: unnamed.length,
    text: main.textContent.replace(/\\s+/g, " "),
  };
})()`;
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(shot.data, "base64"));
}
const LABELS = {
  en: { profile: ["Profile"], moderation: ["Moderation"], builds: ["Builds"], testing: ["Testing Center"] },
  zh: { profile: ["主页"], moderation: ["审核"], builds: ["构建"], testing: ["测试中心"] },
};
const EXPECT = {
  en: {
    need: ["tapeout.net.evil-example.com", "not tapeout.net"],
    workspace: ["bit.ly", "member link, not checked"],
    testing: ["bit.ly", "shortener"],
    owner: ["Member Link Health", "Not checked yet. Liveness unknown."],
  },
  zh: {
    need: ["tapeout.net.evil-example.com", "不是 tapeout.net"],
    workspace: ["bit.ly", "成员链接，未核查"],
    testing: ["bit.ly", "短链接"],
    owner: ["成员链接健康状况", "尚未核查"],
  },
};
let renders = 0;
async function surface(lang, name, viewer, drive) {
  const errorsBefore = consoleErrors.length;
  await setViewerLang(viewer, lang);
  await drive(LABELS[lang]);
  await new Promise((r) => setTimeout(r, 400));
  const m = await evaluate(MEASURE);
  await shoot(`${name}-${lang}`);
  renders++;
  const errors = consoleErrors.length - errorsBefore;
  console.log(`${name} ${lang}: overflowX=${m.overflowX} wide=${m.wide} small=${m.small} unnamed=${m.unnamed} console=${errors}`);
  if (m.wideSample.length) console.log(`  wide sample: ${m.wideSample.join(" | ")}`);
  if (m.smallSample.length) console.log(`  small sample: ${m.smallSample.join(" | ")}`);
  check(`${name} ${lang} overflow 0`, m.overflowX <= 0 && m.wide === 0, `overflowX=${m.overflowX} wide=${m.wide}`);
  check(`${name} ${lang} console 0`, errors === 0, `${errors}`);
  check(`${name} ${lang} unnamed 0`, m.unnamed === 0, `${m.unnamed}`);
  for (const text of EXPECT[lang][name]) {
    check(`${name} ${lang} shows ${text}`, m.text.includes(text));
  }
}
for (const lang of ["en", "zh"]) {
  await surface(lang, "need", "author", async () => {
    await navigate(`${base}#need/NEED-0001`);
    await new Promise((r) => setTimeout(r, 700));
    await scrollToText("tapeout.net.evil-example.com");
  });
  await surface(lang, "workspace", "builder", async () => {
    await navigate(`${base}#proposal/${proposal.id}`);
    await new Promise((r) => setTimeout(r, 700));
    await scrollToText("bit.ly");
  });
  await surface(lang, "testing", "tester", async (L) => {
    await clickText(L.builds);
    await clickText(L.testing);
    await scrollToText("bit.ly");
  });
  await surface(lang, "owner", "owner", async (L) => {
    await clickText(L.profile);
    await clickText(L.moderation);
    const found = await evaluate(`(() => {
      const el = document.getElementById("admin-links");
      if (!el) return false;
      el.scrollIntoView({ block: "start" });
      scrollBy(0, -110);
      return true;
    })()`);
    check(`owner ${lang} link section present`, found === true);
    await new Promise((r) => setTimeout(r, 500));
  });
}
check("8 surface renders", renders === 8, `${renders}`);

const jsFiles = fs.readdirSync(path.join(distDir, "assets")).filter((f) => f.endsWith(".js"));
const jsGzip = jsFiles.reduce((a, f) => a + gzipSync(fs.readFileSync(path.join(distDir, "assets", f))).length, 0);
console.log(`bundle js gzip=${jsGzip} bound=392537 renders=${renders}`);
check("bundle under step 57 bound", jsGzip > 0 && jsGzip < 392_537, `${jsGzip}`);

// Documentation Step 59 wiring is pinned once the section ships.
const zhSource = JSON.parse(fs.readFileSync(path.join(root, "i18n/zh-source.json"), "utf8"));
if (app.includes("Step 59 external link safety")) {
  check("documentation step 59 translated", Boolean(zhSource["Step 59 external link safety"]));
  check("documentation step 59 NOT VERIFIED named", app.includes("Step 59 remaining NOT VERIFIED list"));
  check("documentation step 59 live unchanged named",
    app.includes("NEED-0001 only") && app.includes("public sharing still off"));
}

console.log(`step59 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`screenshots: ${outDir}`);
ws.close();
chrome.kill();
if (failures.length) process.exit(1);
