// Step 61 inside solutions, sandbox only.
//
// The Step 55 NOT VERIFIED list named four inside-solvable gaps: exact
// alert landing beyond the workspace bounds (milestones past the first
// 100, progress past the newest 50, testing past the newest 20, feedback
// past the newest 100), browsing comments earlier than the newest 100
// without an alert, the launch invite carrying only a marked place for
// the real public link, and a bundle with almost no headroom under the
// Step 57 bound. This script seeds an isolated in-memory database
// (volume rows by SQL, records and writes through the real handlers),
// measures each gap before and after through the real actions, drives
// the phone interface in English and Simplified Chinese (earlier
// comments, four alert landings, owner link entry and invite copy), and
// measures the shipped bundle. It never opens the live app.db, seeds no
// live activity and changes no sharing state. Build first so client/dist
// and server/dist match source.
// Run: bun scripts/step61-inside-solutions-check.mjs
// Screenshots: $STEP61_OUT or /tmp/step61-inside
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";
import { buildInviteText } from "../client/src/share-card.tsx";
import { loadZh } from "./zh-dict.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.env.STEP61_OUT || "/tmp/step61-inside";
fs.mkdirSync(outDir, { recursive: true });
let checks = 0;
let actionCalls = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}

const migrationDir = new URL("drizzle/", new URL("..", import.meta.url));
const client = createClient({ url: ":memory:" });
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
  owner: { source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true },
  author: peer("step61-author", "Step61 Author"),
  builder: peer("step61-builder", "Step61 Builder"),
  follower: peer("step61-follower", "Step61 Follower"),
};
const ctx = (viewer) => ({
  slug: "need2build", invocationId: crypto.randomUUID(), spaceDir: "/sandbox",
  db: () => db, viewer, blobs: blobClient,
  invalidateQueries() {}, emit() {}, executePrivileged: async () => { throw new Error("not used"); },
});
const owner = ctx(PEOPLE.owner);
const author = ctx(PEOPLE.author);
const builder = ctx(PEOPLE.builder);
const follower = ctx(PEOPLE.follower);
const anon = ctx(undefined);
async function call(c, name, args = {}) {
  actionCalls++;
  const action = Actions[name];
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
async function attempt(c, name, args = {}) {
  try { return { ok: true, value: await call(c, name, args) }; }
  catch (error) { return { ok: false, message: String(error?.message ?? error) }; }
}
const sql = async (text, args = []) => (await client.execute({ sql: text, args })).rows;
const words = (seed, n = 18) => Array.from({ length: n }, (_, i) => `step61word${seed}x${i}`).join(" ");

// ---- 1. Seed: real need and proposal, volume rows by SQL -------------------
await call(owner, "updateProfile", { displayName: "Rohan", bio: "Platform owner." });
await call(author, "updateProfile", { displayName: "Step61 Author", bio: "" });
await call(builder, "updateProfile", { displayName: "Step61 Builder", bio: "" });
await call(follower, "updateProfile", { displayName: "Step61 Follower", bio: "" });
const need = await call(author, "submitNeed", {
  title: "Active project directory for the ecosystem",
  description: `People cannot tell which TapeOut ecosystem projects are active today, so useful work stays hidden. ${words(1)}`,
  whyItMatters: "A trusted directory helps members find active projects and builders find real users.",
  whoExperiences: "TapeOut community members, builders and testers",
  successDefinition: "A visitor can find an active project, its owner and its current status within one minute.",
  category: "Circuit Ecosystem",
  referenceUrl: "",
});
await call(follower, "setFollow", { needId: need.id, following: true });
const proposal = await call(builder, "submitProposal", {
  needId: need.id,
  title: "Verified directory build for active projects",
  solution: `Build a public directory where every project record carries owner, status and evidence. ${words(2)}`,
  whatWillBeBuilt: "Searchable project records and status filters.",
  technicalApproach: "Server stored records with append only history.",
  timeline: "Two weeks",
  limitations: "Project owners must keep their own status current.",
  demoUrl: "https://example.com/demo",
  repoUrl: "",
});
const now = Date.now() - 100000;
const builderKey = "peer:step61-builder";
const authorKey = "peer:step61-author";
const followerKey = "peer:step61-follower";
// 105 milestones, 55 progress, 25 testing: each window bound exceeded.
for (let i = 1; i <= 105; i++)
  await sql("INSERT INTO milestones (proposal_id, title, done, created_at) VALUES (?, ?, ?, ?)",
    [proposal.id, `Milestone number ${i}`, i % 2, now + i]);
for (let i = 1; i <= 55; i++)
  await sql("INSERT INTO progress_updates (proposal_id, author_key, content, evidence_url, created_at) VALUES (?, ?, ?, NULL, ?)",
    [proposal.id, builderKey, `Progress update number ${i} with real evidence words.`, now + i]);
const testingIds = [];
for (let i = 1; i <= 25; i++) {
  const rows = await sql(
    `INSERT INTO testing_requests (proposal_id, product_name, what_to_test, who_can_test, instructions, limitations, demo_url, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?) RETURNING id`,
    [proposal.id, `Directory test build ${i}`, "Search for an active project and check its status.",
     "Phone and desktop members", "Open the demo, search, then report what worked and failed.",
     "Only the first public records are included.", "https://example.com/demo", now + i]);
  testingIds.push(Number(rows[0].id));
}
// Feedback: one focused row on the oldest request, 105 across the newest 20.
const feedbackInsert = async (testingId, n) => {
  const rows = await sql(
    `INSERT INTO feedback (testing_request_id, author_key, easy_to_use, solved_problem, what_worked, what_failed, improvements, use_again, device, platform, issue_type, rating, created_at)
     VALUES (?, ?, 'yes', 'partly', ?, 'One status label was hard to understand.', 'Explain each status.', 'yes', 'phone', 'android', 'usability', 4, ?) RETURNING id`,
    [testingId, `peer:step61-tester-${n}`, `Feedback number ${n} found the active project quickly.`, now + n]);
  return Number(rows[0].id);
};
const focusedFeedbackId = await feedbackInsert(testingIds[0], 1);
for (let i = 2; i <= 106; i++)
  await feedbackInsert(testingIds[5 + (i % 20)], i);
// 230 comments: one hidden early, one deleted tombstone, the rest visible.
const commentIds = [];
for (let i = 1; i <= 230; i++) {
  const hidden = i === 3 ? 1 : 0;
  const deleted = i === 5 ? now + i : null;
  const rows = await sql(
    "INSERT INTO comments (need_id, author_key, content, hidden, deleted_at, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
    [need.id, i % 3 ? authorKey : builderKey, deleted ? "" : `Comment number ${i} with real discussion words.`, hidden, deleted, now + i]);
  commentIds.push(Number(rows[0].id));
}
const milestoneRows = await sql("SELECT id FROM milestones WHERE proposal_id = ? ORDER BY id", [proposal.id]);
const progressRows = await sql("SELECT id FROM progress_updates WHERE proposal_id = ? ORDER BY id", [proposal.id]);
const focusMilestoneId = Number(milestoneRows[104].id);
const focusProgressId = Number(progressRows[0].id);
const focusTestingId = testingIds[0];
// Alerts for the follower naming each beyond-bound row, newest last.
const alert = async (type, sourceId, body, at) =>
  sql(`INSERT INTO notifications (recipient_key, actor_key, need_id, proposal_id, type, source_id, body, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [followerKey, builderKey, need.id, type === "comment" ? null : proposal.id, type, sourceId, body, at]);
await alert("comment", commentIds[0], "Comment number 1 with real discussion words.", now + 1000);
await alert("feedback", focusedFeedbackId, "Feedback number 1 found the active project quickly.", now + 1001);
await alert("testing", focusTestingId, "Directory test build 1", now + 1002);
await alert("progress", focusProgressId, "Progress update number 1 with real evidence words.", now + 1003);
await alert("milestone", focusMilestoneId, "Milestone number 105", now + 1004);
console.log(`seeded: milestones=105 progress=55 testing=25 feedback=106 comments=230 alerts=5`);

// ---- 2. Workspace exact landing beyond the bounds --------------------------
const plain = await call(follower, "getProposal", { id: proposal.id });
check("unfocused workspace keeps the window bounds",
  plain.milestones.length === 100 && plain.updates.length === 50 &&
  plain.testing.length === 20 && plain.feedback.length === 100,
  `${plain.milestones.length}/${plain.updates.length}/${plain.testing.length}/${plain.feedback.length}`);
check("unfocused workspace truncation flags all true",
  plain.truncation.milestones && plain.truncation.updates && plain.truncation.testing && plain.truncation.feedback);
check("beyond-bound rows absent before the fix path",
  !plain.milestones.some((m) => m.id === focusMilestoneId) &&
  !plain.updates.some((u) => u.id === focusProgressId) &&
  !plain.testing.some((t) => t.id === focusTestingId) &&
  !plain.feedback.some((f) => f.id === focusedFeedbackId));

const fMile = await call(follower, "getProposal", { id: proposal.id, focusMilestoneId });
check("milestone 105 lands exactly",
  fMile.milestones.length === 101 && fMile.milestones.some((m) => m.id === focusMilestoneId && m.title === "Milestone number 105"));
check("milestone focus keeps truncation honest", fMile.truncation.milestones === true);
const fProg = await call(follower, "getProposal", { id: proposal.id, focusProgressId });
check("oldest progress update lands exactly",
  fProg.updates.length === 51 && fProg.updates.some((u) => u.id === focusProgressId));
const fTest = await call(follower, "getProposal", { id: proposal.id, focusTestingId });
check("oldest testing request lands exactly",
  fTest.testing.length === 21 && fTest.testing.some((t) => t.id === focusTestingId));
const fFeed = await call(follower, "getProposal", { id: proposal.id, focusFeedbackId: focusedFeedbackId });
check("focused feedback lands with its testing request",
  fFeed.feedback.length === 101 &&
  fFeed.feedback.some((f) => f.id === focusedFeedbackId) &&
  fFeed.testing.some((t) => t.id === focusTestingId));
check("focused feedback summary matches the unfocused summary",
  JSON.stringify(fFeed.feedbackSummary) === JSON.stringify(plain.feedbackSummary));
check("focused testing summary matches the unfocused summary",
  JSON.stringify(fTest.feedbackSummary) === JSON.stringify(plain.feedbackSummary));
// Foreign and unknown focus ids reveal nothing.
const foreign = await call(follower, "getProposal", {
  id: proposal.id, focusMilestoneId: 999999, focusProgressId: 999999,
  focusTestingId: 999999, focusFeedbackId: 999999,
});
check("unknown focus ids add nothing",
  foreign.milestones.length === 100 && foreign.updates.length === 50 &&
  foreign.testing.length === 20 && foreign.feedback.length === 100);

// ---- 3. Browsing comments earlier than the newest 100 ---------------------
const detail = await call(follower, "getNeed", { id: need.id });
check("need page carries the newest 100 visible comments",
  detail.comments.length === 100 && detail.truncation.comments === true,
  `${detail.comments.length}`);
check("discussion total is exact and live", detail.commentsTotal === 228, `${detail.commentsTotal}`);
const windowOldest = Math.min(...detail.comments.map((c) => c.id));
const page1 = await call(follower, "getNeedComments", { id: need.id, beforeId: windowOldest, limit: 100 });
check("earlier page 1 returns 100 with more behind it",
  page1.comments.length === 100 && page1.hasMore === true && page1.total === 228);
const page2 = await call(follower, "getNeedComments", {
  id: need.id, beforeId: Math.min(...page1.comments.map((c) => c.id)), limit: 100,
});
check("earlier page 2 reaches the first comment and ends",
  page2.hasMore === false && page2.comments.some((c) => c.id === commentIds[0]),
  `${page2.comments.length}`);
const allShown = [...page2.comments, ...page1.comments, ...detail.comments];
check("pages cover every visible comment once, chronological",
  allShown.length === 229 &&
  new Set(allShown.map((c) => c.id)).size === 229 &&
  allShown.every((c, i) => i === 0 || allShown[i - 1].id < c.id) &&
  !allShown.some((c) => c.id === commentIds[2]),
  `${allShown.length}`);
check("deleted tombstone travels without words or author",
  allShown.some((c) => c.id === commentIds[4] && c.deleted && c.content === "" && c.authorName === ""));
const ownerPage = await call(owner, "getNeedComments", { id: need.id, beforeId: commentIds[10], limit: 100 });
check("owner earlier page includes the hidden comment",
  ownerPage.comments.some((c) => c.id === commentIds[2]));
// Hidden and withdrawn needs keep their gates on the pager.
await sql("UPDATE needs SET hidden = 1 WHERE id = ?", [need.id]);
const hiddenAttempt = await attempt(follower, "getNeedComments", { id: need.id, beforeId: windowOldest });
check("hidden need earlier comments refused to a stranger", !hiddenAttempt.ok);
await sql("UPDATE needs SET hidden = 0, withdrawn_at = ? WHERE id = ?", [now, need.id]);
const withdrawnPage = await call(follower, "getNeedComments", { id: need.id, beforeId: windowOldest });
check("withdrawn need earlier comments empty for a stranger",
  withdrawnPage.comments.length === 0 && withdrawnPage.total === 0 && withdrawnPage.hasMore === false);
await sql("UPDATE needs SET withdrawn_at = NULL WHERE id = ?", [need.id]);

// ---- 4. Owner launch link and invite copy ---------------------------------
const before = await call(anon, "getLaunchLink", {});
check("launch link starts unset, placeholder honest", before.url === null && before.viewerIsOwner === false);
const memberSet = await attempt(follower, "setLaunchLink", { url: "https://example.com/need2build" });
const anonSet = await attempt(anon, "setLaunchLink", { url: "https://example.com/need2build" });
check("non-owner and anonymous launch link writes refused", !memberSet.ok && !anonSet.ok);
const httpSet = await attempt(owner, "setLaunchLink", { url: "http://example.com/need2build" });
const privateSet = await attempt(owner, "setLaunchLink", { url: "https://127.0.0.1/need2build" });
check("http and private launch links refused", !httpSet.ok && !privateSet.ok,
  `${httpSet.message} | ${privateSet.message}`);
const saved = await call(owner, "setLaunchLink", { url: "https://example.com/need2build#need/NEED-0001" });
check("owner launch link saved without its fragment",
  saved.url === "https://example.com/need2build", `${saved.url}`);
const after = await call(follower, "getLaunchLink", {});
check("members read the entered launch link", after.url === saved.url && after.viewerIsOwner === false);
const logRows = await sql("SELECT action, details FROM moderation_log WHERE action = 'launch_link'");
check("launch link change entered the moderation log", logRows.length === 1 && logRows[0].details === "example.com");
const inviteData = {
  kind: "need", code: "NEED-0001", title: "Active project directory", subtitle: "",
  categories: ["Circuit Ecosystem"], status: "open", personName: "Step61 Author",
  personRole: "author", date: new Date(now).toISOString(), fragment: "#need/NEED-0001",
  stats: [{ key: "supporters", value: 0 }],
};
const trEn = (en, vars) => en.replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? ""));
const inviteWith = buildInviteText(trEn, "en", inviteData, saved.url);
const inviteWithout = buildInviteText(trEn, "en", inviteData, null);
check("share-card invite carries the real link plus fragment",
  inviteWith.includes("https://example.com/need2build#need/NEED-0001") &&
  !inviteWith.includes("[paste the platform link here]"));
check("share-card invite without a link keeps the marked place",
  inviteWithout.includes("[paste the platform link here]"));
const cleared = await call(owner, "setLaunchLink", { url: "" });
const afterClear = await call(owner, "getLaunchLink", {});
check("owner can clear the launch link back to the marked place",
  cleared.url === null && afterClear.url === null && afterClear.viewerIsOwner === true);
await call(owner, "setLaunchLink", { url: "https://example.com/need2build" });

// ---- 5. Phone renders: landings, earlier comments, invite -----------------
const distDir = path.join(root, "client/dist");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };
const base = "https://need2build.sandbox/";
async function fulfil(request) {
  const url = new URL(request.url);
  if (url.pathname === "/actions" && request.method === "POST") {
    const body = JSON.parse(request.postData || "{}");
    const cookie = request.headers?.cookie || request.headers?.Cookie || "";
    const viewerKey = /(?:^|;\s*)n2b-viewer=([a-zA-Z0-9]+)/.exec(cookie)?.[1] || "owner";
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
  if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
    return { status: 404, contentType: "text/plain", body: "not found" };
  return { status: 200, contentType: mime[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) };
}
const chromeBin = process.env.CHROME_BIN || "/opt/meta-chromium/chrome";
const debugPort = 24000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step61-chrome-"));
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
  await new Promise((r) => setTimeout(r, 1000));
}
async function setViewerLang(viewer, lang) {
  await navigate(base);
  await evaluate(`document.cookie = "n2b-viewer=${viewer}; path=/"; localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
}
async function clickText(texts) {
  // Step 86: under chain load the target can render after the fixed
  // sleeps; wait for the exact target instead of failing the gate
  // on timing. The target itself is unchanged.
  let clicked = null;
  for (let attempt = 0; attempt < 120 && !clicked; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 500));
    clicked = await evaluate(`(() => {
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
  }
  if (!clicked) throw new Error(`click target not found: ${texts.join(" / ")}`);
  await new Promise((r) => setTimeout(r, 1100));
  return clicked;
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
  const unnamed = interactives.filter(({ e }) =>
    ((e.getAttribute("aria-label") || e.textContent || e.value || e.placeholder || "").trim().length === 0));
  return {
    overflowX: document.documentElement.scrollWidth - vw,
    wide: wide.length,
    unnamed: unnamed.length,
    text: main.textContent.replace(/\\s+/g, " "),
  };
})()`;
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(shot.data, "base64"));
}
let renders = 0;
async function measureAndShoot(name, expectTexts) {
  const errorsBefore = consoleErrors.length;
  const m = await evaluate(MEASURE);
  await shoot(name);
  renders++;
  const errors = consoleErrors.length - errorsBefore;
  console.log(`${name}: overflowX=${m.overflowX} wide=${m.wide} unnamed=${m.unnamed} console=${errors}`);
  check(`${name} overflow 0`, m.overflowX <= 0 && m.wide === 0, `overflowX=${m.overflowX} wide=${m.wide}`);
  check(`${name} console 0`, errors === 0, `${errors}`);
  check(`${name} unnamed 0`, m.unnamed === 0, `${m.unnamed}`);
  for (const text of expectTexts) check(`${name} shows ${text}`, m.text.includes(text));
  return m;
}

// English: four alert landings beyond the bounds, then earlier comments.
await setViewerLang("follower", "en");
const landings = [
  ["milestone", `milestone-${focusMilestoneId}`, "Milestone number 105"],
  ["progress", `progress-${focusProgressId}`, "Progress update number 1"],
  ["testing", `testing-request-${focusTestingId}`, "Directory test build 1"],
  ["feedback", `feedback-${focusedFeedbackId}`, "Feedback number 1"],
];
for (const [kind, elementId, text] of landings) {
  await clickText(["Alerts"]);
  const tapped = await evaluate(`(() => {
    const cards = [...document.querySelectorAll("button")];
    const hit = cards.find((e) => e.textContent.includes(${JSON.stringify(text)}));
    if (!hit) return false;
    hit.scrollIntoView({ block: "center" });
    hit.click();
    return true;
  })()`);
  check(`${kind} alert card tappable`, tapped === true);
  const landed = await waitFor(async () => {
    const state = await evaluate(`(() => {
      const el = document.getElementById(${JSON.stringify(elementId)});
      if (!el) return { found: false };
      const r = el.getBoundingClientRect();
      return { found: true, top: Math.round(r.top), highlighted: el.classList.contains("deep-link-highlight") };
    })()`);
    return state.found && state.top > -50 && state.top < 844 ? state : null;
  }, 8000).catch(() => ({ found: false, top: -1, highlighted: false }));
  console.log(`${kind} landing: ${JSON.stringify(landed)}`);
  check(`${kind} alert lands on the exact row`, landed.found && landed.top > -50 && landed.top < 844,
    JSON.stringify(landed));
  await measureAndShoot(`landing-${kind}-en`, [text]);
}
await navigate(`${base}#need/NEED-0001`);
await clickText(["Show earlier comments"]);
await clickText(["Show earlier comments"]);
const earliest = await evaluate(`(() => {
  const el = document.getElementById(${JSON.stringify(`comment-${commentIds[0]}`)});
  return Boolean(el);
})()`);
check("earliest comment reachable by browsing", earliest === true);
await evaluate(`document.getElementById(${JSON.stringify(`comment-${commentIds[0]}`)})?.scrollIntoView({ block: "center" }); true`);
await new Promise((r) => setTimeout(r, 400));
await measureAndShoot("earlier-comments-en", ["Comment number 1", "Every comment visible to you is now shown"]);

// English owner: docs invite carries the entered link.
await setViewerLang("owner", "en");
await clickText(["Documentation"]);
await evaluate(`document.getElementById("docs-launch-link")?.scrollIntoView({ block: "center" }); true`);
await new Promise((r) => setTimeout(r, 600));
await measureAndShoot("invite-owner-en", ["Real public link (owner only)", "https://example.com/need2build"]);
const inviteHasLink = await evaluate(`(() => {
  const areas = [...document.querySelectorAll("textarea")];
  return areas.some((a) => a.value.includes("Start here: https://example.com/need2build"));
})()`);
check("launch invite text carries the entered link", inviteHasLink === true);

// Chinese: earlier comments and the invite surface.
await setViewerLang("follower", "zh");
await navigate(`${base}#need/NEED-0001`);
await clickText(["显示更早的评论"]);
await clickText(["显示更早的评论"]);
await evaluate(`document.getElementById(${JSON.stringify(`comment-${commentIds[0]}`)})?.scrollIntoView({ block: "center" }); true`);
await new Promise((r) => setTimeout(r, 400));
await measureAndShoot("earlier-comments-zh", ["Comment number 1"]);
await setViewerLang("owner", "zh");
await clickText(["文档"]);
await evaluate(`document.getElementById("docs-launch-link")?.scrollIntoView({ block: "center" }); true`);
await new Promise((r) => setTimeout(r, 600));
await measureAndShoot("invite-owner-zh", ["真实公开链接（仅所有者）", "https://example.com/need2build"]);
check("8 surface renders", renders === 8, `${renders}`);

// ---- 6. Bundle, parity, documentation --------------------------------------
const jsFiles = fs.readdirSync(path.join(distDir, "assets")).filter((f) => f.endsWith(".js"));
const jsGzip = jsFiles.reduce((a, f) => a + gzipSync(fs.readFileSync(path.join(distDir, "assets", f))).length, 0);
console.log(`bundle js gzip=${jsGzip} bound=392537 before=391869 renders=${renders} actionCalls=${actionCalls}`);
check("bundle under step 57 bound with headroom regained",
  jsGzip > 0 && jsGzip < 392_537 && 392_537 - jsGzip >= 6000, `${jsGzip}`);
const zhLoaded = loadZh(root);
check("shipped zh matches source entry by entry", zhLoaded.mismatches === 0, `${zhLoaded.mismatches}`);
const appSource = fs.readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
check("documentation step 61 present in both languages",
  appSource.includes("Step 61 inside solutions") && Boolean(zhLoaded.map.get("Step 61 inside solutions")));
check("documentation step 61 NOT VERIFIED and live unchanged named",
  appSource.includes("Step 61 remaining NOT VERIFIED list") &&
  appSource.includes("NEED-0001 only") && appSource.includes("public sharing still off"));
check("published actions number 51 after Step 64", Object.keys(Actions).length === 51, `${Object.keys(Actions).length}`);

console.log(`step61 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`screenshots: ${outDir}`);
ws.close();
chrome.kill();
if (failures.length) process.exit(1);
