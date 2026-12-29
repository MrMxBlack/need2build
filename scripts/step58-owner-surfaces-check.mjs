// Step 58 owner and signed-in surfaces visual proof, sandbox only.
//
// Live NEED2BUILD honestly holds NEED-0001 only (counts 1, 0, 0, 0) and
// public sharing is off, so owner Moderation, author edit, builder
// workspace, feedback, held and suspended surfaces have never been
// screenshot-read filled. This script seeds an isolated in-memory
// database through the real handlers (plus direct hold/suspension rows in
// the exact shapes Step 48 used), serves the shipped bundle against those
// handlers, and drives headless Chrome at phone width (390x844) in
// English and Simplified Chinese across 12 surfaces per language:
// owner daily brief, risk holds, report queues, analytics, author edit,
// builder workspace, feedback form, held profile, held need, suspended
// profile, signed-in alerts and signed-in profile.
//
// Counts only: per surface and language it measures horizontal overflow,
// elements wider than the viewport, truncated text, touch targets under
// 44px, overlapping interactive controls in the viewport, controls with
// no accessible name, disabled controls, first action position, page
// height and console errors, and saves a screenshot per surface for eye
// reading. Sandbox records never ship: it never opens the live app.db,
// seeds no live activity and changes no sharing state. Build first so
// client/dist and server/dist match source.
// Run: bun scripts/step58-owner-surfaces-check.mjs
// Screenshots: $STEP58_OUT or /tmp/step58-owner
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.env.STEP58_OUT || "/tmp/step58-owner";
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

// ---- Sandbox database from shipped migrations -----------------------------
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
  author: peer("s58-author", "Maya Rahman Chowdhury"),
  builder: peer("s58-builder", "Arif Hossain Talukder"),
  builder2: peer("s58-builder2", "李伟强 Weiqiang Li"),
  tester: peer("s58-tester", "Sadia Islam Nabila"),
  tester2: peer("s58-tester2", "王小明 Xiaoming Wang"),
  spammer: peer("s58-spammer", "Link Heavy New Member With A Long Name"),
  suspended: peer("s58-suspended", "Suspended Member Example"),
  reporter1: peer("s58-reporter1", "Reporter One"),
  reporter2: peer("s58-reporter2", "Reporter Two"),
  reporter3: peer("s58-reporter3", "Reporter Three"),
};
function ctx(viewer) {
  return {
    slug: "need2build", invocationId: crypto.randomUUID(), spaceDir: "/sandbox",
    db: () => db, viewer, blobs: blobClient,
    invalidateQueries() {}, emit() {}, executePrivileged: async () => { throw new Error("not used"); },
  };
}
const as = Object.fromEntries(Object.entries(PEOPLE).map(([k, v]) => [k, ctx(v)]));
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
async function sql(text, args = []) { return (await client.execute({ sql: text, args })).rows; }
async function sqlOne(text, args = []) { return (await sql(text, args))[0] ?? {}; }

const bios = {
  owner: "Platform owner. Independent community platform, not official TapeOut.",
  author: "Community researcher documenting where new TapeOut members get stuck in their first week, from wallet setup to publishing a first circuit and finding someone to test it on a phone.",
  builder: "Phone-first web builder. I ship small tools for circuit creators, keep every record public, and write honest limitations before anyone has to ask for them.",
  builder2: "构建者，专注于移动端工具和中文社区支持。喜欢把复杂流程拆成一步一步可以验证的小任务，并公开每一次进度和失败记录。",
  tester: "Tester on a mid-range Android phone with a slow connection. I report exactly what I tapped, what I expected, and what actually happened, in that order.",
  tester2: "测试者，使用中文界面和普通安卓手机。关注长标题、长说明在小屏幕上是否挤压、截断或者把主要操作推到屏幕下方。",
  spammer: "New member whose first posts carried many links and are waiting for owner review.",
  suspended: "Member currently suspended from posting; browsing still works and the reason is shown on the profile.",
  reporter1: "", reporter2: "", reporter3: "",
};
for (const [key, bio] of Object.entries(bios)) {
  await call(as[key], "updateProfile", { displayName: PEOPLE[key].name, bio });
}
await sql("UPDATE profiles SET created_at = ?", [now - 40 * DAY]);
await call(as.builder, "updateAvailability", {
  openToBuild: true, openToTest: true,
  categories: ["Developer Tools", "User Experience", "Circuit Ecosystem"],
  skillsText: "Phone-first React, honest status pages, public progress records, small tools shipped in weekly slices",
  availabilityNote: "Open to one build at a time; replies within a day, testing help on weekends",
});
await call(as.author, "updateAvailability", {
  openToBuild: false, openToTest: true, categories: ["Community", "Education"],
  skillsText: "First-week member research, exact tap records, Chinese and English layout checks",
  availabilityNote: "Can test most evenings; needs clear instructions and a working demo link",
});

const needArgs = (over = {}) => ({
  title: "New members cannot tell which ecosystem projects are active, maintained and safe to try this week",
  description: "A first-week member opens the community spaces and finds dozens of project names with no reliable signal about which ones are active today, who maintains them, when they last shipped, or whether a beginner can try them without a wallet. Useful work stays hidden, the same questions repeat every day, and people give up before their first circuit.",
  whyItMatters: "Discovery is the front door of the ecosystem. If a newcomer cannot find one active, maintained project to try in the first session, every later feature, contest and tool is invisible to them, and builders lose the testers they keep asking for.",
  whoExperiences: "First-week members, returning members after a break, builders looking for testers, and testers looking for something real to try on a phone",
  successDefinition: "A signed-out visitor on a phone can open one record, see who maintains it, when it last changed, what state it is in, and reach the maintainer profile and a testing request within one minute, without an account or a wallet.",
  category: "Circuit Ecosystem", referenceUrl: "", ...over,
});
const need1 = await call(as.author, "submitNeed", needArgs());
const need2 = await call(as.tester, "submitNeed", needArgs({
  title: "中文新成员找不到活跃项目，也分不清哪些工具还在维护、哪些已经停止更新",
  description: "刚加入社区的中文成员打开页面时，只看到很多项目名称，却不知道哪些项目本周还在更新、维护者是谁、是否适合新手在手机上直接尝试。相同的问题每天重复出现，有用的工作被埋没，新成员在完成第一个电路之前就放弃了。",
  whyItMatters: "发现入口决定了新成员能否留下来。如果第一周找不到一个活跃且有人维护的项目，后面的工具、活动和测试机会对他们来说都不存在，构建者也找不到愿意帮忙的测试者。",
  whoExperiences: "中文新成员、间隔一段时间后回来的成员、寻找测试者的构建者，以及想在手机上尝试真实工具的测试者",
  successDefinition: "未登录访客在手机上打开一条记录，就能看到维护者、最近更新时间、当前状态，并在一分钟内到达维护者主页和测试请求，不需要账号，也不需要钱包。",
  category: "Community",
}));
for (const key of ["builder", "builder2", "tester", "tester2"]) {
  await call(as[key], "toggleSupport", { needId: need1.id, supported: true });
  await call(as[key], "setFollow", { needId: need1.id, following: true });
}
await call(as.builder, "addComment", {
  needId: need1.id,
  content: "I hit exactly this in my first week: three project names, no dates, no maintainer, and I could not tell whether trying them would waste an evening. A record with last-change time and a named maintainer would have kept me here. Happy to build the first version if the scope stays phone-first and public.",
});
await call(as.tester2, "addComment", {
  needId: need1.id,
  content: "中文成员也有同样的问题：项目名称很多，但不知道哪个还在维护。希望记录里有维护者、最近更新时间和当前状态，长标题在手机上不要把按钮挤到屏幕下面。我可以负责中文界面的实测。",
});

const proposalArgs = (needId, over = {}) => ({
  needId,
  title: "Verified active-project directory with maintainer, state and last-change evidence on every record",
  solution: "Build a public directory where every project record carries its maintainer, current state, last-change time and evidence links, ordered by recent real activity instead of promotion. A first-week member opens one record, sees whether the project is alive, and reaches the maintainer and any open testing request in one tap, all readable on a small phone without an account.",
  whatWillBeBuilt: "Searchable project records with maintainer and state, last-change ordering, category filters, public evidence pages, a testing-request link on every active record, and an append-only history so status changes can never be quietly rewritten.",
  technicalApproach: "Server-stored records with exact counts and cursor paging, relevance search over title and maintainer, moderation holds for link-heavy first posts, and a phone-first list that shows name, state, maintainer and last change before any long text.",
  timeline: "First public version in two weeks, testing round in week three, fixes and a second testing round in week four",
  limitations: "Maintainers must keep their own status current; the directory can show last-change evidence honestly but cannot invent activity for a quiet project, and it never ranks by payment or promotion.",
  demoUrl: "https://example.com/active-project-directory",
  repoUrl: "https://example.com/repos/active-project-directory",
  ...over,
});
const proposal1 = await call(as.builder, "submitProposal", proposalArgs(need1.id));
await call(as.author, "updateProposalStatus", { proposalId: proposal1.id, status: "accepted", evidenceUrl: "", completionNote: "" });
await call(as.builder, "updateProposalStatus", { proposalId: proposal1.id, status: "in_progress", evidenceUrl: "", completionNote: "" });
for (const title of [
  "Record shape agreed: maintainer, state, last change and evidence on every project",
  "Phone list showing name, state, maintainer and last change before long text",
  "Search and category filters with exact counts at phone width",
  "Public evidence pages and append-only status history",
  "Testing round with first-week members on real phones, then fixes",
]) await call(as.builder, "addMilestone", { proposalId: proposal1.id, title });
const workspace = await call(as.builder, "getProposal", { id: proposal1.id });
for (const m of (workspace.milestones ?? []).slice(0, 2)) {
  await call(as.builder, "toggleMilestone", { milestoneId: m.id, done: true });
}
await call(as.builder, "addProgressUpdate", {
  proposalId: proposal1.id,
  content: "Record shape is live in the sandbox: every project now carries maintainer, state, last-change time and evidence links, and the phone list shows those four signals before any description. Next is search with exact counts, then the evidence pages.",
  evidenceUrl: "https://example.com/active-project-directory/progress-1",
});
const testing1 = await call(as.builder, "createTestingRequest", {
  proposalId: proposal1.id,
  productName: "Active Project Directory, first public version for phone testing",
  whatToTest: "Open the directory on your phone, find one project that is active this week, check who maintains it and when it last changed, then reach the maintainer profile. Tell us the exact moment you felt sure or unsure that the project is alive.",
  whoCanTest: "Anyone with a phone, especially first-week members and Chinese-interface readers; no account and no wallet needed to read",
  instructions: "1. Open the demo link on your phone. 2. Without searching, name the first project you believe is active and say why. 3. Open its record and find the maintainer and last-change time. 4. Use one category filter and one search. 5. Report exact taps, anything truncated or crowded, and whether the first useful action was reachable without scrolling.",
  limitations: "Sandbox records only in this round; maintainer status is self-reported, so judge the signals and layout, not whether a listed project is truly active in the live community.",
  demoUrl: "https://example.com/active-project-directory",
  deadline: new Date(now + 3 * DAY).toISOString(), testerTarget: 8,
});
await call(as.tester, "submitFeedback", {
  testingRequestId: testing1.id, easyToUse: "partly", solvedProblem: "yes",
  whatWorked: "The first record showed maintainer, state and last change before any long text, so I could judge it was alive within seconds on a slow connection.",
  whatFailed: "The category filter row and the search box together pushed the first record down; with a long Chinese title the maintainer link was close to the bottom navigation.",
  improvements: "Keep the four signals together on every card, shorten the filter area on phones, and make sure long titles never push the maintainer action below the fold.",
  useAgain: "yes", bugReport: "", device: "phone", platform: "android", issueType: "usability", rating: 4,
});

// Pending proposals waiting on the author, and one completed unverified.
const pending1 = await call(as.builder2, "submitProposal", proposalArgs(need1.id, {
  title: "手机优先的活跃项目发现页：维护者、状态和最近更新一目了然",
  solution: "做一个手机优先的发现页面：每条项目记录都显示维护者、当前状态、最近更新时间和证据链接，按真实活动排序而不是按推广排序。新成员打开一条记录就能判断项目是否还活着，并一键到达维护者主页和开放的测试请求，不需要账号，也不需要钱包。",
  demoUrl: "https://example.com/zh-active-projects", repoUrl: "",
}));
const pending2 = await call(as.builder2, "submitProposal", proposalArgs(need2.id, {
  title: "中文活跃项目记录页：维护者、状态、最近更新和测试入口放在同一屏",
  demoUrl: "https://example.com/zh-project-record", repoUrl: "",
}));
const completed = await call(as.builder2, "submitProposal", proposalArgs(need2.id, {
  title: "Guided first-circuit path with a check after every step and exact recovery guidance",
  demoUrl: "https://example.com/first-circuit-path", repoUrl: "",
}));
await call(as.tester, "updateProposalStatus", { proposalId: completed.id, status: "accepted", evidenceUrl: "", completionNote: "" });
await call(as.builder2, "updateProposalStatus", { proposalId: completed.id, status: "in_progress", evidenceUrl: "", completionNote: "" });
await call(as.builder2, "updateProposalStatus", {
  proposalId: completed.id, status: "completed",
  evidenceUrl: "https://example.com/first-circuit-path/evidence",
  completionNote: "First-circuit path delivered: every step checked before the next opens, mistakes name the exact step to revisit, and two beginner testing rounds on phones passed without a restart from zero.",
});

// Held content and risk flags, in the exact shapes the anti-spam layer
// writes (Step 48): hidden row plus pending hold; flags hold nothing back.
const heldNeed = await sqlOne(
  `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, 'Other', 'peer:s58-spammer', 'open', 1, 0, ?, ?) RETURNING id`,
  [
    "Link heavy first post with many external links held for owner review before it can go public",
    "First post carrying many external links, held so the owner can check every link before members see it. ".repeat(3),
    "Unchecked links are how new members get sent to fake pages.",
    "New members reading first posts",
    "Owner reviews the links and either publishes exactly as written or keeps it hidden with the reason recorded.",
    now - 5 * 60 * 60 * 1000, now - 5 * 60 * 60 * 1000,
  ],
);
const heldComment = await sqlOne(
  `INSERT INTO comments (need_id, author_key, content, hidden, created_at) VALUES (?, 'peer:s58-spammer', ?, 1, ?) RETURNING id`,
  [need1.id, "Repeated link comment held for review. ".repeat(4), now - 3 * 60 * 60 * 1000],
);
const heldProposal = await sqlOne(
  `INSERT INTO proposals (need_id, builder_key, title, solution, what_will_be_built, technical_approach, timeline, limitations, demo_url, repo_url, status, hidden, created_at, updated_at)
   VALUES (?, 'peer:s58-spammer', ?, ?, ?, ?, ?, ?, ?, '', 'submitted', 1, ?, ?) RETURNING id`,
  [
    need1.id,
    "Link heavy proposal held for owner review with external demo and repository links to check first",
    "Solution text with many external links that the owner must check before this proposal can appear in public lists or comparison.".repeat(2),
    "What will be built, held until review.", "Technical approach, held until review.",
    "Two weeks", "Limitations stated before review.", "https://example.com/held-demo",
    now - 2 * 60 * 60 * 1000, now - 2 * 60 * 60 * 1000,
  ],
);
const holdRows = [];
for (const [targetType, targetId, reason, ageH, detail] of [
  ["need", Number(heldNeed.id), "link_heavy_first_post", 5, "First post with many external links."],
  ["comment", Number(heldComment.id), "near_identical_repeat", 3, "Near-identical repeated comment."],
  ["proposal", Number(heldProposal.id), "link_heavy_first_post", 2, "First proposal with many external links."],
  ["account", null, "support_burst", 2, "Support burst flag; nothing held back."],
  ["need", need1.id, "mass_reports", 1, "Mass reports flag; reports alone never hide content."],
]) {
  const row = await sqlOne(
    `INSERT INTO moderation_holds (target_type, target_id, author_key, reason, detail, status, created_at)
     VALUES (?, ?, 'peer:s58-spammer', ?, ?, 'pending', ?) RETURNING id`,
    [targetType, targetId, reason, detail, now - ageH * 60 * 60 * 1000],
  );
  holdRows.push(Number(row.id));
}

// Open reports across need, comment and proposal.
const commentId = Number((await sqlOne("SELECT id FROM comments WHERE hidden = 0 ORDER BY id DESC LIMIT 1")).id);
await call(as.reporter1, "submitReport", { targetType: "comment", targetId: commentId, reason: "spam", details: "Looks like repeated promotional text with links; please check the wording against the need." });
await call(as.reporter2, "submitReport", { targetType: "need", targetId: need1.id, reason: "misleading", details: "The title may promise more than the success definition; owner should read both before featuring." });
await call(as.reporter3, "submitReport", { targetType: "proposal", targetId: pending1.id, reason: "other", details: "Please check the demo link opens the product described in the solution text." });

// One suspended account with a recorded reason, and an old backup so the
// daily brief shows its due state.
await sql(
  `INSERT INTO suspensions (identity_key, reason, suspended_by, created_at) VALUES ('peer:s58-suspended', ?, 'owner', ?)`,
  ["Repeated link posting after a warning; review after seven days.", now - DAY],
);
await sql(
  `INSERT INTO moderation_log (action, target_type, target_id, details, actor_key, created_at)
   VALUES ('owner_export', 'export', 'json', 'complete sandbox', 'owner', ?)`,
  [now - 10 * DAY],
);

// ---- Seed counts and owner queue reconciliation ---------------------------
const counts = {};
for (const table of ["needs", "proposals", "testing_requests", "feedback", "comments", "reports", "moderation_holds", "suspensions", "notifications"]) {
  counts[table] = Number((await sqlOne(`SELECT COUNT(*) AS n FROM ${table}`)).n);
}
const admin = await call(as.owner, "getAdmin", {});
const brief = await call(as.owner, "getOwnerDailyBrief", {});
const authorAlerts = await call(as.author, "getUnreadNotificationCount", {});
console.log(`seed counts: ${JSON.stringify(counts)} queues=${JSON.stringify(admin.queueCounts)} authorUnread=${authorAlerts.unreadCount}`);
check("seed risk queue 5", admin.queueCounts.riskQueue === 5, `${admin.queueCounts.riskQueue}`);
check("seed reports 3", admin.queueCounts.reports === 3, `${admin.queueCounts.reports}`);
check("seed pending proposals", admin.queueCounts.pendingProposals >= 2, `${admin.queueCounts.pendingProposals}`);
check("seed unverified completions 1", admin.queueCounts.unverifiedCompletions === 1, `${admin.queueCounts.unverifiedCompletions}`);
check("seed suspensions 1", admin.queueCounts.suspensions === 1, `${admin.queueCounts.suspensions}`);
check("brief priorities present", Array.isArray(brief.priorities) && brief.priorities.length >= 5, `${brief.priorities?.length}`);
check("author alerts filled", authorAlerts.unreadCount >= 5, `${authorAlerts.unreadCount}`);
check("held need code known", Number(heldNeed.id) > 0, `${heldNeed.id}`);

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
const debugPort = 21000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step58-chrome-"));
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
async function scrollToId(id) {
  // Step 71: the admin sections render after their data loads; under
  // combined-gate load that outlasted the fixed sleep and the scroll
  // target was missing. Wait for the element, still require it.
  await waitFor(async () => (await evaluate(
    `Boolean(document.getElementById(${JSON.stringify(id)}))`)) || null, 30000);
  const found = await evaluate(`(() => {
    const el = document.getElementById(${JSON.stringify(id)});
    if (!el) return false;
    el.scrollIntoView({ block: "start" });
    scrollBy(0, -110);
    return true;
  })()`);
  if (!found) throw new Error(`scroll target not found: ${id}`);
  await new Promise((r) => setTimeout(r, 500));
}
const MEASURE = `(() => {
  const vw = innerWidth, vh = innerHeight;
  const main = document.querySelector("#main-content") || document.body;
  const inSwipe = (e) => {
    let node = e.parentElement;
    while (node && node !== main) {
      const s = getComputedStyle(node);
      if ((s.overflowX === "auto" || s.overflowX === "scroll") && node.scrollWidth > node.clientWidth + 1) return true;
      node = node.parentElement;
    }
    return false;
  };
  const els = [...main.querySelectorAll("*")];
  const wide = els.filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && (r.right > vw + 1 || r.left < -1) && !inSwipe(e);
  });
  const truncated = els.filter((e) => {
    if (e.children.length > 0 || !e.textContent.trim()) return false;
    if (e.classList.contains("sr-only")) return false;
    const s = getComputedStyle(e);
    const clamp = s.webkitLineClamp && s.webkitLineClamp !== "none";
    return (e.scrollWidth > e.clientWidth + 1 && s.overflowX !== "visible")
      || (clamp && e.scrollHeight > e.clientHeight + 1);
  });
  const interactives = [...main.querySelectorAll("button, a, select, input, textarea, summary")]
    .map((e) => ({ e, r: e.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.height > 0);
  const smallTargets = interactives.filter(({ e, r }) => {
    if (r.height >= 43.5) return false;
    const label = e.closest("label");
    return !(label && label.getBoundingClientRect().height >= 43.5);
  });
  const unnamed = interactives.filter(({ e }) => {
    const name = (e.getAttribute("aria-label") || e.textContent || e.value || e.placeholder || "").trim();
    return name.length === 0;
  });
  const disabledEls = interactives.filter(({ e }) => e.disabled);
  const disabled = disabledEls.length;
  const disabledSample = disabledEls.slice(0, 3).map(({ e }) => (e.getAttribute("aria-label") || e.textContent).trim().slice(0, 30) || e.tagName);
  const inView = interactives.filter(({ r }) => r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw);
  let overlaps = 0;
  const overlapSample = [];
  for (let i = 0; i < inView.length; i++) {
    for (let j = i + 1; j < inView.length; j++) {
      const a = inView[i], b = inView[j];
      if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
      const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (x > 4 && y > 4) {
        overlaps++;
        if (overlapSample.length < 3)
          overlapSample.push(a.e.textContent.trim().slice(0, 20) + " x " + b.e.textContent.trim().slice(0, 20));
      }
    }
  }
  const firstAction = interactives
    .filter(({ r }) => r.bottom > 0)
    .map(({ e, r }) => ({ text: (e.getAttribute("aria-label") || e.textContent).trim().replace(/\\s+/g, " ").slice(0, 40), top: Math.round(r.top) }))
    .sort((a, b) => a.top - b.top)[0] || null;
  const primary = interactives
    .filter(({ e, r }) => r.bottom > 0 && String(e.className).includes("bg-[var(--accent)]"))
    .map(({ e, r }) => ({ text: (e.getAttribute("aria-label") || e.textContent).trim().replace(/\\s+/g, " ").slice(0, 40), top: Math.round(r.top) }))
    .sort((a, b) => a.top - b.top)[0] || null;
  const heading = main.querySelector("h1");
  return {
    vw, vh, scrollY: Math.round(scrollY),
    overflowX: document.documentElement.scrollWidth - vw,
    wide: wide.length,
    wideSample: wide.slice(0, 3).map((e) => e.tagName + "." + String(e.className).slice(0, 40)),
    truncated: truncated.length,
    truncatedSample: truncated.slice(0, 3).map((e) => e.textContent.trim().slice(0, 40)),
    smallTargets: smallTargets.length,
    smallSample: smallTargets.slice(0, 3).map(({ e, r }) => (e.textContent.trim().slice(0, 24) || e.tagName) + "@" + Math.round(r.height)),
    unnamed: unnamed.length,
    disabled, disabledSample, overlaps, overlapSample,
    interactives: interactives.length,
    firstAction, primary,
    headingTop: heading ? Math.round(heading.getBoundingClientRect().top) : null,
    rawIso: (main.textContent.match(/\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}/g) || []).length,
    pageHeight: Math.max(document.documentElement.scrollHeight, main.scrollHeight),
    textChars: main.textContent.trim().length,
  };
})()`;
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(shot.data, "base64"));
}

const LABELS = {
  en: {
    profile: ["Profile"], moderation: ["Moderation"], alerts: ["Alerts"],
    builds: ["Builds"], testing: ["Testing Center"],
    editNeed: ["Edit need"], submitFeedback: ["Submit feedback"],
  },
  zh: {
    profile: ["主页"], moderation: ["审核"], alerts: ["提醒"],
    builds: ["构建"], testing: ["测试中心"],
    editNeed: ["编辑需求"], submitFeedback: ["提交反馈"],
  },
};
const results = [];
async function surface(lang, name, viewer, drive, keepScroll = false) {
  const errorsBefore = consoleErrors.length;
  await setViewerLang(viewer, lang);
  await drive(LABELS[lang]);
  if (!keepScroll) await evaluate("scrollTo(0, 0); true");
  await new Promise((r) => setTimeout(r, 400));
  const m = await evaluate(MEASURE);
  await shoot(`${name}-${lang}`);
  const errors = consoleErrors.length - errorsBefore;
  results.push({ lang, name, ...m, consoleErrors: errors });
  console.log(`${name} ${lang}: overflowX=${m.overflowX} wide=${m.wide} truncated=${m.truncated} small=${m.smallTargets} unnamed=${m.unnamed} disabled=${m.disabled} overlaps=${m.overlaps} firstActionTop=${m.firstAction?.top} primaryTop=${m.primary?.top ?? "none"} scrollY=${m.scrollY} pageHeight=${m.pageHeight} console=${errors}`);
  if (m.wideSample.length) console.log(`  wide sample: ${m.wideSample.join(" | ")}`);
  if (m.truncatedSample.length) console.log(`  truncated sample: ${m.truncatedSample.join(" | ")}`);
  if (m.smallSample.length) console.log(`  small sample: ${m.smallSample.join(" | ")}`);
  if (m.overlapSample.length) console.log(`  overlap sample: ${m.overlapSample.join(" | ")}`);
  if (m.disabledSample?.length) console.log(`  disabled sample: ${m.disabledSample.join(" | ")}`);
  check(`${name} ${lang} overflow 0`, m.overflowX <= 0 && m.wide === 0, `overflowX=${m.overflowX} wide=${m.wide}`);
  check(`${name} ${lang} console 0`, errors === 0, `${errors}`);
  check(`${name} ${lang} no raw ISO instant`, m.rawIso === 0, `${m.rawIso}`);
  check(`${name} ${lang} small targets 0`, m.smallTargets === 0, `${m.smallTargets}`);
  check(`${name} ${lang} unnamed controls 0`, m.unnamed === 0, `${m.unnamed}`);
  check(`${name} ${lang} overlaps 0`, m.overlaps === 0, `${m.overlaps}`);
  check(`${name} ${lang} filled`, m.textChars > 500, `chars=${m.textChars}`);
}
async function openAdmin(L) {
  await clickText(L.profile);
  await clickText(L.moderation);
}

for (const lang of ["en", "zh"]) {
  await surface(lang, "owner-brief", "owner", async (L) => { await openAdmin(L); });
  await surface(lang, "owner-risk", "owner", async (L) => { await openAdmin(L); await scrollToId("admin-risk-queue"); }, true);
  await surface(lang, "owner-queues", "owner", async (L) => { await openAdmin(L); await scrollToId("admin-reports"); }, true);
  await surface(lang, "owner-analytics", "owner", async (L) => { await openAdmin(L); await scrollToId("admin-analytics"); }, true);
  await surface(lang, "author-edit", "author", async (L) => {
    await navigate(`${base}#need/NEED-0001`);
    await new Promise((r) => setTimeout(r, 700));
    await clickText(L.editNeed);
    await evaluate(`(() => {
      const target = document.querySelector('[aria-label="' + ${JSON.stringify(lang === "zh" ? "作者控制" : "Author controls")} + '"]');
      if (target) { target.scrollIntoView({ block: "start" }); scrollBy(0, -110); }
      return Boolean(target);
    })()`);
    await new Promise((r) => setTimeout(r, 400));
  }, true);
  await surface(lang, "builder-workspace", "builder", async () => {
    await navigate(`${base}#proposal/${proposal1.id}`);
    await new Promise((r) => setTimeout(r, 700));
  });
  await surface(lang, "feedback-form", "tester2", async (L) => {
    await clickText(L.builds);
    await clickText(L.testing);
    await clickText(L.submitFeedback);
    await evaluate(`(() => {
      const el = [...document.querySelectorAll("button")].find((b) => b.textContent.includes(${JSON.stringify(lang === "zh" ? "发送反馈" : "Send feedback")}));
      if (el) el.scrollIntoView({ block: "center" });
      return Boolean(el);
    })()`);
    await new Promise((r) => setTimeout(r, 400));
  }, true);
  await surface(lang, "held-profile", "spammer", async (L) => {
    await clickText(L.profile);
    await evaluate(`(() => {
      const el = [...document.querySelectorAll("h2, h3")].find((h) => h.textContent.includes(${JSON.stringify(lang === "zh" ? "等待所有者审核" : "Held for Owner Review")}));
      if (el) { el.scrollIntoView({ block: "start" }); scrollBy(0, -110); }
      return Boolean(el);
    })()`);
    await new Promise((r) => setTimeout(r, 400));
  }, true);
  await surface(lang, "held-need", "spammer", async () => {
    await navigate(`${base}#need/NEED-${String(Number(heldNeed.id)).padStart(4, "0")}`);
    await new Promise((r) => setTimeout(r, 700));
  });
  await surface(lang, "suspended-profile", "suspended", async (L) => { await clickText(L.profile); });
  await surface(lang, "alerts", "author", async (L) => { await clickText(L.alerts); });
  await surface(lang, "profile", "author", async (L) => { await clickText(L.profile); });
}

// Bundle stays under the Step 57 bound: saving versus Step 56 over 90,000
// gzipped bytes, i.e. JS gzip below 392,537.
const jsFiles = fs.readdirSync(path.join(distDir, "assets")).filter((f) => f.endsWith(".js"));
const jsGzip = jsFiles.reduce((a, f) => a + gzipSync(fs.readFileSync(path.join(distDir, "assets", f))).length, 0);
console.log(`bundle js gzip=${jsGzip} bound=392537 surfaces=${results.length}`);
check("bundle under step 57 bound", jsGzip > 0 && jsGzip < 392_537, `${jsGzip}`);
check("24 surface renders", results.length === 24, `${results.length}`);

// Documentation Step 58 wiring is pinned once the section ships.
const app = fs.readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
const zhSource = JSON.parse(fs.readFileSync(path.join(root, "i18n/zh-source.json"), "utf8"));
if (app.includes("Step 58 owner and signed-in surfaces")) {
  check("documentation step 58 translated", Boolean(zhSource["Step 58 owner and signed-in surfaces"]));
  check("documentation step 58 NOT VERIFIED named", app.includes("Step 58 remaining NOT VERIFIED list"));
  check("documentation step 58 live unchanged named",
    app.includes("live platform still holds NEED-0001 only") && app.includes("public sharing is still off"));
}

console.log(`step58 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`screenshots: ${outDir}`);
ws.close();
chrome.kill();
if (failures.length) process.exit(1);
