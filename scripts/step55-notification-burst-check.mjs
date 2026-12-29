// Step 55 notification burst day, sandbox only.
//
// One busy day in an isolated in-memory database through the real
// handlers: exactly 200 burst events (20 follows, 110 comments, 15
// proposals, 25 milestone adds/completions, 10 progress updates and 20
// tester feedback responses) land on one need, plus small coalescing,
// suspended-member and hidden-record probes. Counts only: focal badge
// truth against list, unread-only list and stored rows, alert breakdown
// by kind, ordering and cursor walk over the whole burst, coalesced
// alert count and rank, exact-record landing payloads for comment,
// milestone, progress, testing and feedback alerts, mark-read exactness
// including withheld rows, suspended and hidden privacy, and the phone
// Alerts list rendered in English and Simplified Chinese with the long
// list in place (cards shown, card heights, page height, badge text,
// overflow, console errors) plus one real tap on a comment alert to
// measure where it lands. It never opens the live app.db and seeds no
// live activity. Build first so client/dist and server/dist match source.
// Run: bun scripts/step55-notification-burst-check.mjs
// Screenshots: $STEP55_OUT or /tmp/step55-alerts
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";
import { loadZh } from "./zh-dict.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.env.STEP55_OUT || "/tmp/step55-alerts";
fs.mkdirSync(outDir, { recursive: true });
let checks = 0;
let actionCalls = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}
const DAY = 24 * 60 * 60 * 1000;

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
const PEOPLE = { author: peer("s55-author", "Maya Rahman Chowdhury") };
function ctx(viewer) {
  return {
    slug: "need2build", invocationId: crypto.randomUUID(), spaceDir: "/sandbox",
    db: () => db, viewer, blobs: blobClient,
    invalidateQueries() {}, emit() {}, executePrivileged: async () => { throw new Error("not used"); },
  };
}
const owner = ctx({ source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true });
const author = ctx(PEOPLE.author);
const builder = ctx(peer("s55-builder", "Arif Hossain Talukder"));
const suspended = ctx(peer("s55-suspended", "Suspended Follower"));
async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  actionCalls++;
  try {
    return action.response.parse(await action.handler(c, action.request.parse(args)));
  } catch (error) {
    error.message = `${name}: ${error.message}`;
    throw error;
  }
}
async function sql(sqlText, args = []) {
  return (await client.execute({ sql: sqlText, args })).rows;
}
async function sqlCount(sqlText, args = []) {
  return Number((await sql(sqlText, args))[0]?.n ?? 0);
}
const admin = (kind, rest = {}) =>
  call(owner, "adminAction", { kind, id: 0, relatedId: 0, targetKey: "", reason: "", ...rest });
async function walkAlerts(c, unreadOnly = false, pageSize = 50) {
  const seen = [];
  let cursor = "";
  let total = -1;
  let unreadCount = -1;
  let pages = 0;
  for (let page = 0; page < 40; page++) {
    const part = await call(c, "listNotifications", { page: page + 1, pageSize, unreadOnly, cursor });
    pages++;
    total = part.total;
    unreadCount = part.unreadCount;
    seen.push(...part.notifications);
    if (!part.hasMore || !part.nextCursor) break;
    cursor = part.nextCursor;
  }
  return { seen, total, unreadCount, pages };
}

// ---- Setup (not part of the 200): one need, main proposal building -------
const need = await call(author, "submitNeed", {
  title: "New members cannot tell which ecosystem projects are active, maintained and safe to try this week",
  description: "A first-week member opens the community spaces and finds dozens of project names with no reliable signal about which ones are active today, who maintains them, when they last shipped, or whether a beginner can try them without a wallet. Useful work stays hidden and the same questions repeat every day.",
  whyItMatters: "Discovery is the front door of the ecosystem. If a newcomer cannot find one active, maintained project to try in the first session, every later feature and tool is invisible to them.",
  whoExperiences: "First-week members, returning members, builders looking for testers, and Chinese-interface readers on phones",
  successDefinition: "A signed-out visitor on a phone can open one record, see who maintains it, when it last changed and what state it is in, within one minute, without an account or a wallet.",
  category: "Circuit Ecosystem",
  referenceUrl: "",
});
await call(suspended, "setFollow", { needId: need.id, following: true });
await admin("suspend_user", { targetKey: "peer:s55-suspended", reason: "Step 55 burst check" });

const proposalText = (i) => ({
  title: `Active project signal plan ${i}: maintainer, state and last change on every record`,
  solution: `Plan ${i} builds a public signal for every project record: who maintains it, what state it is in, when it last changed and where the evidence lives, ordered by recent real activity. A first-week member opens one record on a phone, judges whether the project is alive, and reaches the maintainer or an open testing request in one tap without an account or a wallet. Variant ${i} keeps its own scope, rollout order and honesty rules so proposals can be compared fairly.`,
  whatWillBeBuilt: `Searchable records with maintainer and state, last-change ordering, category filters, public evidence pages and an append-only history for variant ${i}.`,
  technicalApproach: `Server-stored records with exact counts, cursor paging, relevance search and moderation holds, phone-first list for variant ${i}.`,
  timeline: `First version in ${i + 1} weeks, testing round after that, fixes in the following week`,
  limitations: `Maintainers must keep status current; variant ${i} shows last-change evidence honestly and never ranks by payment or promotion.`,
  demoUrl: `https://example.com/signal-plan-${i}`,
  repoUrl: "",
});
let events = { follows: 0, comments: 0, proposals: 0, milestones: 0, progress: 0, feedback: 0 };
const mainProposal = await call(builder, "submitProposal", { needId: need.id, ...proposalText(1) });
events.proposals++;
await call(author, "updateProposalStatus", { proposalId: mainProposal.id, status: "accepted", evidenceUrl: "", completionNote: "" });
await call(builder, "updateProposalStatus", { proposalId: mainProposal.id, status: "in_progress", evidenceUrl: "", completionNote: "" });
// First milestone completes before the burst so a later re-completion is
// the coalescing probe: its unread alert must not stay buried.
await call(builder, "addMilestone", { proposalId: mainProposal.id, title: "Publish searchable project records with maintainer names" });
events.milestones++;
const milestone1 = Number((await sql("SELECT id FROM milestones WHERE proposal_id=? ORDER BY id LIMIT 1", [mainProposal.id]))[0].id);
await call(builder, "toggleMilestone", { milestoneId: milestone1, done: true });
events.milestones++;

// ---- Burst: 20 follows ------------------------------------------------------
const followers = [];
for (let i = 0; i < 20; i++) {
  const f = ctx(peer(`s55-follower-${i}`, `Follower Member ${i + 1}`));
  followers.push(f);
  await call(f, "setFollow", { needId: need.id, following: true });
  events.follows++;
}

// ---- Burst: 110 comments, 22 members x 5 ------------------------------------
const TOPICS = ["search filters", "maintainer names", "last change dates", "Chinese labels", "phone layout", "stale badges", "evidence links", "category pages", "beginner flags", "weekly digest", "quiet projects", "testing links", "profile pages", "share cards", "offline reading", "slow connections", "report buttons", "sorting order", "verified dates", "newcomer tour", "status chips"];
const FRAMES = [
  (t, i) => `On ${t}, a first-week member needs the signal before the long description, otherwise the record reads like promotion. Round ${i} of checking this on a small phone screen.`,
  (t, i) => `What would convince me about ${t} is a dated example beside the claim, not another badge. Checking ${i} records today, the dated ones were the only ones I trusted.`,
  (t, i) => `Chinese readers in our group keep asking about ${t}; the label has to say the same thing in both languages. This is note ${i} from translating the discussion.`,
  (t, i) => `If ${t} stays vague, builders will game it within a week. A public history of every change, entry ${i} included, is what keeps the signal honest.`,
  (t, i) => `Testing ${t} with one thumb on the bus: the primary action must stay reachable and the text must not shrink. Attempt ${i} still needed two hands, sadly.`,
];
let firstCommentId = null;
let lastCommentId = null;
for (let round = 0; round < 5; round++) {
  for (let m = 0; m < 22; m++) {
    const commenter = ctx(peer(`s55-commenter-${m}`, `Commenter Member ${m + 1}`));
    const topic = TOPICS[(m + round * 7) % TOPICS.length];
    const res = await call(commenter, "addComment", { needId: need.id, content: FRAMES[round](topic, round * 22 + m + 1) });
    if (res.held) throw new Error(`comment held unexpectedly round=${round} member=${m}`);
    events.comments++;
  }
}
{
  const rows = await sql("SELECT min(id) lo, max(id) hi, COUNT(*) n FROM comments WHERE need_id=?", [need.id]);
  firstCommentId = Number(rows[0].lo);
  lastCommentId = Number(rows[0].hi);
  check("110 comments stored", Number(rows[0].n) === 110, `${rows[0].n}`);
}

// ---- Burst: 14 more proposals ------------------------------------------------
const otherProposals = [];
for (let i = 2; i <= 15; i++) {
  const b = ctx(peer(`s55-builder-${i}`, `Builder Member ${i}`));
  const p = await call(b, "submitProposal", { needId: need.id, ...proposalText(i) });
  if (p.held) throw new Error(`proposal ${i} held unexpectedly`);
  otherProposals.push(p.id);
  events.proposals++;
}

// ---- Burst: 14 milestone adds + 9 completions --------------------------------
const milestoneIds = [milestone1];
for (let i = 2; i <= 15; i++) {
  await call(builder, "addMilestone", { proposalId: mainProposal.id, title: `Milestone ${i}: verifiable slice ${i} members can check on a phone` });
  events.milestones++;
}
for (const row of await sql("SELECT id FROM milestones WHERE proposal_id=? ORDER BY id", [mainProposal.id]))
  if (!milestoneIds.includes(Number(row.id))) milestoneIds.push(Number(row.id));
for (let i = 1; i <= 9; i++) {
  await call(builder, "toggleMilestone", { milestoneId: milestoneIds[i], done: true });
  events.milestones++;
}

// ---- Burst: 10 progress updates ----------------------------------------------
for (let i = 1; i <= 10; i++) {
  await call(builder, "addProgressUpdate", {
    proposalId: mainProposal.id,
    content: `Progress ${i}: signal records batch ${i} is readable on a 390 pixel phone, maintainer and last change above the description, stale rules next.`,
    evidenceUrl: "",
  });
  events.progress++;
}

// ---- Setup: testing opens; burst: 20 feedback --------------------------------
const testing = await call(builder, "createTestingRequest", {
  proposalId: mainProposal.id,
  productName: "Active project signals, first phone testing round",
  whatToTest: "Open three project records on your phone and say which looks alive this week and why, naming the exact signal you trusted.",
  whoCanTest: "Anyone with a phone; no account and no wallet needed to read",
  instructions: "1. Open the demo. 2. Judge three records by signals alone. 3. Open one and check the signal against the record. 4. Report exact taps.",
  limitations: "Sandbox records only; judge the signal and layout, not real project activity.",
  demoUrl: "https://example.com/signal-plan-1",
  deadline: new Date(Date.now() + 4 * DAY).toISOString(),
  testerTarget: 20,
});
for (let i = 0; i < 20; i++) {
  const tester = ctx(peer(`s55-tester-${i}`, `Tester Member ${i + 1}`));
  await call(tester, "submitFeedback", {
    testingRequestId: testing.id,
    easyToUse: i % 3 === 0 ? "partly" : "yes",
    solvedProblem: i % 4 === 0 ? "partly" : "yes",
    whatWorked: `Tester ${i + 1} found the maintainer and last change for record ${i + 1} without opening the long description first.`,
    whatFailed: `Tester ${i + 1} hesitated over one status label on a small screen before trusting the signal.`,
    improvements: `Explain each status beside the record, suggestion from tester ${i + 1}.`,
    useAgain: "yes", bugReport: "", device: "phone", platform: "android",
    issueType: "usability", rating: 3 + (i % 3),
  });
  events.feedback++;
}
const totalEvents = Object.values(events).reduce((a, b) => a + b, 0);
console.log(`burst events: ${JSON.stringify(events)} total=${totalEvents}`);
check("exactly 200 burst events", totalEvents === 200, `${totalEvents}`);

// ---- Badge truth --------------------------------------------------------------
const badge = (await call(author, "getUnreadNotificationCount", {})).unreadCount;
const walk = await walkAlerts(author);
const unreadWalk = await walkAlerts(author, true);
const storedUnread = await sqlCount(
  "SELECT COUNT(*) n FROM notifications WHERE recipient_key='peer:s55-author' AND read_at IS NULL");
const byType = {};
for (const n of walk.seen) byType[n.type] = (byType[n.type] || 0) + 1;
console.log(`focal badge=${badge} listTotal=${walk.total} listUnread=${walk.unreadCount} unreadOnlyTotal=${unreadWalk.total} storedUnread=${storedUnread} pages50=${walk.pages} byType=${JSON.stringify(byType)}`);
check("badge equals list unread", badge === walk.unreadCount, `${badge} vs ${walk.unreadCount}`);
check("badge equals unread-only total", badge === unreadWalk.total, `${badge} vs ${unreadWalk.total}`);
check("badge equals stored unread rows", badge === storedUnread, `${badge} vs ${storedUnread}`);
check("cursor walk covers total exactly", walk.seen.length === walk.total, `${walk.seen.length} of ${walk.total}`);
check("cursor walk ids unique", new Set(walk.seen.map((n) => n.id)).size === walk.seen.length);
check("ordering newest activity first by createdAt then id",
  walk.seen.every((n, i) => i === 0 ||
    n.createdAt < walk.seen[i - 1].createdAt ||
    (n.createdAt === walk.seen[i - 1].createdAt && n.id < walk.seen[i - 1].id)));
check("110 comment alerts for focal author", byType.comment === 110, `${byType.comment}`);
check("15 proposal alerts", byType.proposal === 15, `${byType.proposal}`);
check("25 milestone alerts", byType.milestone === 25, `${byType.milestone}`);
check("20 feedback alerts", byType.feedback === 20, `${byType.feedback}`);
check("10 progress alerts", byType.progress === 10, `${byType.progress}`);
check("no own-action alerts anywhere",
  await sqlCount("SELECT COUNT(*) n FROM notifications WHERE recipient_key=actor_key") === 0);
check("suspended follower received nothing during burst",
  await sqlCount("SELECT COUNT(*) n FROM notifications WHERE recipient_key='peer:s55-suspended'") === 0);
const followerBadge = (await call(followers[0], "getUnreadNotificationCount", {})).unreadCount;
console.log(`one follower badge=${followerBadge} builder badge=${(await call(builder, "getUnreadNotificationCount", {})).unreadCount}`);

// ---- Exact-record landing payloads --------------------------------------------
const detail = await call(author, "getNeed", { id: need.id });
const detailFocusNew = await call(author, "getNeed", { id: need.id, focusCommentId: lastCommentId });
const detailFocusOld = await call(author, "getNeed", { id: need.id, focusCommentId: firstCommentId });
console.log(`getNeed comments shown=${detail.comments.length} firstShown=${detail.comments[0]?.id} lastShown=${detail.comments.at(-1)?.id} commentRange=${firstCommentId}..${lastCommentId} truncation=${detail.truncation.comments} headingCountField=${detail.commentsTotal ?? "absent"}`);
check("newest comment visible in need discussion",
  detail.comments.some((c) => c.id === lastCommentId), `last shown ${detail.comments.at(-1)?.id}`);
check("focused newest comment included", detailFocusNew.comments.some((c) => c.id === lastCommentId));
check("focused oldest comment included", detailFocusOld.comments.some((c) => c.id === firstCommentId));
check("comment total reported exactly", detail.commentsTotal === 110, `${detail.commentsTotal}`);
const workspace = await call(author, "getProposal", { id: mainProposal.id });
const newestFeedback = Number((await sql("SELECT max(id) hi FROM feedback"))[0].hi);
const newestProgress = Number((await sql("SELECT max(id) hi FROM progress_updates"))[0].hi);
console.log(`workspace milestones=${workspace.milestones.length} updates=${workspace.updates.length} testing=${workspace.testing.length} feedback=${workspace.feedback.length}`);
check("newest milestone in workspace", workspace.milestones.some((m) => m.id === milestoneIds.at(-1)));
check("newest progress in workspace", workspace.updates.some((u) => u.id === newestProgress));
check("testing request in workspace", workspace.testing.some((t) => t.id === testing.id));
check("newest feedback in workspace", workspace.feedback.some((f) => f.id === newestFeedback));

// ---- Coalescing probes ---------------------------------------------------------
// Need-edit burst: 3 edits, one unread alert, badge grows by exactly 1.
const badgeBeforeEdits = (await call(author, "getUnreadNotificationCount", {})).unreadCount;
// Author editing own need alerts followers, not the author; measure a follower.
const followerBadgeBeforeEdits = (await call(followers[0], "getUnreadNotificationCount", {})).unreadCount;
const needArgs = {
  title: "New members cannot tell which ecosystem projects are active, maintained and safe to try this week",
  whyItMatters: "Discovery is the front door of the ecosystem. If a newcomer cannot find one active, maintained project to try in the first session, every later feature and tool is invisible to them.",
  whoExperiences: "First-week members, returning members, builders looking for testers, and Chinese-interface readers on phones",
  successDefinition: "A signed-out visitor on a phone can open one record, see who maintains it, when it last changed and what state it is in, within one minute, without an account or a wallet.",
  category: "Circuit Ecosystem",
  referenceUrl: "",
};
for (let i = 1; i <= 3; i++) {
  await call(author, "editNeed", {
    needId: need.id, ...needArgs,
    description: `A first-week member opens the community spaces and finds dozens of project names with no reliable signal about which ones are active today, who maintains them, when they last shipped, or whether a beginner can try them without a wallet. Useful work stays hidden and the same questions repeat every day. Edit ${i} adds one clarifying sentence for the burst day check.`,
  });
}
const followerBadgeAfterEdits = (await call(followers[0], "getUnreadNotificationCount", {})).unreadCount;
console.log(`need-edit burst: follower badge ${followerBadgeBeforeEdits} -> ${followerBadgeAfterEdits}, author badge unchanged check next`);
check("need-edit burst coalesces to one new alert", followerBadgeAfterEdits === followerBadgeBeforeEdits + 1,
  `${followerBadgeBeforeEdits} -> ${followerBadgeAfterEdits}`);
check("author badge unchanged by own edits",
  (await call(author, "getUnreadNotificationCount", {})).unreadCount === badgeBeforeEdits);

// Suspended member lifted: the next comment reaches them exactly once.
await admin("lift_suspension", { targetKey: "peer:s55-suspended" });
const lateCommenter = ctx(peer("s55-commenter-0", "Commenter Member 1"));
await call(lateCommenter, "addComment", {
  needId: need.id,
  content: "After the burst, one more note: the directory signal finally answers which project shipped this week without opening five pages first.",
});
check("lifted member receives the next alert once",
  await sqlCount("SELECT COUNT(*) n FROM notifications WHERE recipient_key='peer:s55-suspended'") === 1);

// Milestone flip burst last, so its coalesced alert should sit at the top.
const badgeBeforeFlips = (await call(author, "getUnreadNotificationCount", {})).unreadCount;
for (let i = 0; i < 5; i++) {
  await call(builder, "toggleMilestone", { milestoneId: milestone1, done: false });
  await call(builder, "toggleMilestone", { milestoneId: milestone1, done: true });
}
const badgeAfterFlips = (await call(author, "getUnreadNotificationCount", {})).unreadCount;
const afterFlips = await walkAlerts(author, true);
const m1Alerts = afterFlips.seen.filter((n) => n.type === "milestone" && n.sourceId === milestone1 && n.body.startsWith("Milestone completed:"));
const m1Rank = afterFlips.seen.findIndex((n) => n.id === m1Alerts[0]?.id) + 1;
console.log(`milestone flip burst x5: badge ${badgeBeforeFlips} -> ${badgeAfterFlips}, completion alerts=${m1Alerts.length}, rank in unread=${m1Rank} of ${afterFlips.seen.length}, alertCreatedAt=${m1Alerts[0]?.createdAt}`);
check("flip burst adds no badge count", badgeAfterFlips === badgeBeforeFlips, `${badgeBeforeFlips} -> ${badgeAfterFlips}`);
check("flip burst keeps one completion alert", m1Alerts.length === 1, `${m1Alerts.length}`);
check("coalesced alert resurfaces at top of unread", m1Rank >= 1 && m1Rank <= 3, `rank ${m1Rank}`);
check("unread ordering holds after resurface",
  afterFlips.seen.every((n, i) => i === 0 ||
    n.createdAt < afterFlips.seen[i - 1].createdAt ||
    (n.createdAt === afterFlips.seen[i - 1].createdAt && n.id < afterFlips.seen[i - 1].id)));
check("cursor walk still covers unread exactly after resurface",
  afterFlips.seen.length === afterFlips.total && new Set(afterFlips.seen.map((n) => n.id)).size === afterFlips.seen.length,
  `${afterFlips.seen.length} of ${afterFlips.total}`);

// ---- Serve shipped bundle against sandbox handlers ------------------------------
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

const chromeBin = process.env.CHROME_BIN || "/opt/meta-chromium/chrome";
const debugPort = 23000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step55-chrome-"));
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
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(shot.data, "base64"));
}

const MEASURE_ALERTS = `(() => {
  const cards = [...document.querySelectorAll("main ul li > button")];
  const heights = cards.map((c) => Math.round(c.getBoundingClientRect().height));
  const navBadge = [...document.querySelectorAll("nav span")].map((s) => s.textContent.trim()).find((t) => t === "99+" || /^\\d+$/.test(t)) || "";
  const heading = document.querySelector("main h1")?.parentElement?.textContent.trim().replace(/\\s+/g, " ") || "";
  const showing = [...document.querySelectorAll("main p")].map((p) => p.textContent.trim()).find((t) => /Showing|显示/.test(t)) || "";
  const markAll = [...document.querySelectorAll("main button")].find((b) => /Mark all read|全部标记已读/.test(b.textContent));
  return {
    cards: cards.length,
    cardHeightMin: heights.length ? Math.min(...heights) : 0,
    cardHeightMax: heights.length ? Math.max(...heights) : 0,
    cardHeightMean: heights.length ? Math.round(heights.reduce((a, b) => a + b, 0) / heights.length) : 0,
    pageHeight: document.documentElement.scrollHeight,
    listHeight: heights.reduce((a, b) => a + b, 0),
    overflowX: document.documentElement.scrollWidth - innerWidth,
    navBadge, heading, showing,
    markAllTop: markAll ? Math.round(markAll.getBoundingClientRect().top + scrollY) : null,
    firstCardText: cards[0]?.textContent.trim().replace(/\\s+/g, " ").slice(0, 120) || "",
  };
})()`;

for (const lang of ["en", "zh"]) {
  const errorsBefore = consoleErrors.length;
  await navigate("about:blank");
  await navigate(base);
  await evaluate(`document.cookie = "n2b-viewer=author; path=/"; localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
  const navLabel = lang === "en" ? "Notifications," : "通知，";
  // Step 74: under combined-gate load the unread-count query outlasted
  // the fixed navigate wait, so the nav button still read plain
  // "Notifications" and the tap target was missed. Poll for the
  // badge label, then tap exactly once, still requiring 20 cards.
  let tapped = null;
  for (let attempt = 0; attempt < 60 && !tapped; attempt++) {
    tapped = await evaluate(`(() => {
      const btn = [...document.querySelectorAll("nav button")].find((b) => (b.getAttribute("aria-label") || "").startsWith(${JSON.stringify(navLabel)}));
      if (!btn) return null;
      btn.click();
      return btn.getAttribute("aria-label");
    })()`);
    if (!tapped) await new Promise((r) => setTimeout(r, 300));
  }
  // Step 71: under combined-gate load the alerts list outlasted a
  // fixed 1,200 ms wait and measured 0 cards. Poll for the cards,
  // still requiring exactly 20 in one tap.
  let m = await evaluate(MEASURE_ALERTS);
  for (let attempt = 0; attempt < 60 && m.cards !== 20; attempt++) {
    await new Promise((r) => setTimeout(r, 300));
    m = await evaluate(MEASURE_ALERTS);
  }
  await shoot(`alerts-phone-${lang}`);
  console.log(`phone ${lang}: navTap=${tapped ? 1 : 0} cards=${m.cards} cardH=${m.cardHeightMin}..${m.cardHeightMax} mean=${m.cardHeightMean} listH=${m.listHeight} navBadge=${m.navBadge} heading="${m.heading}" showing="${m.showing}" markAllTop=${m.markAllTop} overflowX=${m.overflowX} first="${m.firstCardText}"`);
  check(`phone ${lang} alerts opened in 1 tap`, Boolean(tapped) && m.cards === 20, `${m.cards} cards`);
  check(`phone ${lang} overflow 0`, m.overflowX <= 0, `${m.overflowX}`);
  check(`phone ${lang} nav badge capped display`, m.navBadge === "99+", m.navBadge);
  check(`phone ${lang} console 0`, consoleErrors.length - errorsBefore === 0,
    consoleErrors.slice(errorsBefore).join(" | "));

  if (lang === "en") {
    // One real tap on the newest comment alert: it must land on that exact
    // comment, highlighted, not on the discussion heading fallback.
    const badgeBeforeTap = (await call(author, "getUnreadNotificationCount", {})).unreadCount;
    const clicked = await evaluate(`(() => {
      const btn = [...document.querySelectorAll("main ul li > button")]
        .find((b) => (b.getAttribute("aria-label") || b.textContent || "").includes("commented on")); // Step 74: visible title is the name since Step 73
      if (!btn) return null;
      btn.scrollIntoView({ block: "center" });
      btn.click();
      return (btn.getAttribute("aria-label") || btn.textContent || "").trim().slice(0, 80);
    })()`);
    // Step 71: under combined-gate load the detail load outlasted a
    // fixed 1,800 ms wait and the highlight was measured before it
    // landed. Poll for the highlight, still requiring the exact one.
    let landed = null;
    for (let attempt = 0; attempt < 60; attempt++) {
      await new Promise((r) => setTimeout(r, 300));
      landed = await evaluate(`(() => {
      const exact = document.getElementById(${JSON.stringify(`comment-${lastCommentId + 1}`)}) ||
        [...document.querySelectorAll('[id^="comment-"]')].at(-1);
      const highlighted = document.querySelector(".deep-link-highlight");
      return {
        exactId: exact?.id || null,
        highlightedId: highlighted?.id || null,
        scrollY: Math.round(scrollY),
        exactTop: exact ? Math.round(exact.getBoundingClientRect().top) : null,
        overflowX: document.documentElement.scrollWidth - innerWidth,
      };
    })()`);
      if (landed.highlightedId) break;
    }
    await shoot("alerts-phone-en-landed");
    const badgeAfterTap = (await call(author, "getUnreadNotificationCount", {})).unreadCount;
    console.log(`exact landing tap: clicked=${clicked ? 1 : 0} exactId=${landed.exactId} highlighted=${landed.highlightedId} scrollY=${landed.scrollY} exactTop=${landed.exactTop} badge ${badgeBeforeTap} -> ${badgeAfterTap}`);
    check("comment alert tap lands on exact comment",
      landed.highlightedId === landed.exactId && /^comment-\d+$/.test(landed.highlightedId || ""),
      `highlighted ${landed.highlightedId}`);
    check("opening alert marks exactly one read", badgeAfterTap === badgeBeforeTap - 1,
      `${badgeBeforeTap} -> ${badgeAfterTap}`);
    check("landed page overflow 0", landed.overflowX <= 0, `${landed.overflowX}`);
  }
}
ws.close();
chrome.kill();

// ---- Mark-read exactness, hidden privacy ---------------------------------------
const stranger = ctx(peer("s55-stranger", "Stranger Member"));
const oneUnread = (await walkAlerts(author, true, 1)).seen[0];
let strangerError = "";
try {
  await call(stranger, "markNotificationRead", { id: oneUnread.id });
} catch (error) {
  strangerError = String(error?.message ?? error);
}
check("another member cannot mark focal alert read", strangerError.includes("does not exist"), strangerError);
check("stranger list contains no focal alerts",
  (await walkAlerts(stranger)).seen.every((n) => n.id !== oneUnread.id));

const badgeBeforeMarkOne = (await call(author, "getUnreadNotificationCount", {})).unreadCount;
const markRace = await Promise.allSettled(
  Array.from({ length: 8 }, () => call(author, "markNotificationRead", { id: oneUnread.id })));
check("concurrent mark one all settle", markRace.every((r) => r.status === "fulfilled"));
check("concurrent mark one drops badge by exactly one",
  (await call(author, "getUnreadNotificationCount", {})).unreadCount === badgeBeforeMarkOne - 1);

// Hide one other proposal and the newest burst comment: their alerts are
// withheld from list and badge, mark-all cannot touch them, restore
// returns exactly those counts.
const badgeBeforeHide = (await call(author, "getUnreadNotificationCount", {})).unreadCount;
await admin("hide_proposal", { id: otherProposals[0] });
await admin("hide_comment", { id: lastCommentId });
const badgeHidden = (await call(author, "getUnreadNotificationCount", {})).unreadCount;
const hiddenList = await walkAlerts(author);
console.log(`hidden privacy: badge ${badgeBeforeHide} -> ${badgeHidden}, list mentions hidden proposal=${hiddenList.seen.some((n) => n.proposalId === otherProposals[0])}, hidden comment=${hiddenList.seen.some((n) => n.type === "comment" && n.sourceId === lastCommentId)}`);
check("hidden proposal and comment alerts withheld from list",
  !hiddenList.seen.some((n) => n.proposalId === otherProposals[0]) &&
  !hiddenList.seen.some((n) => n.type === "comment" && n.sourceId === lastCommentId));
check("badge drops by exactly the withheld unread", badgeHidden === badgeBeforeHide - 2,
  `${badgeBeforeHide} -> ${badgeHidden}`);
const markedVisible = await call(author, "markAllNotificationsRead", {});
console.log(`mark all while hidden: marked=${markedVisible.marked} visibleUnreadWas=${badgeHidden}`);
check("mark all marks exactly the visible unread", markedVisible.marked === badgeHidden,
  `${markedVisible.marked} vs ${badgeHidden}`);
check("badge zero after mark all",
  (await call(author, "getUnreadNotificationCount", {})).unreadCount === 0);
check("withheld rows stay unread in storage",
  await sqlCount("SELECT COUNT(*) n FROM notifications WHERE recipient_key='peer:s55-author' AND read_at IS NULL") === 2);
await admin("restore_proposal", { id: otherProposals[0] });
await admin("restore_comment", { id: lastCommentId });
check("restored alerts return to badge exactly",
  (await call(author, "getUnreadNotificationCount", {})).unreadCount === 2);
const markedRestored = await call(author, "markAllNotificationsRead", {});
check("final mark all clears restored two", markedRestored.marked === 2, `${markedRestored.marked}`);
check("final badge zero", (await call(author, "getUnreadNotificationCount", {})).unreadCount === 0);
const markedAgain = await call(author, "markAllNotificationsRead", {});
check("mark all again marks zero", markedAgain.marked === 0, `${markedAgain.marked}`);

// Documentation Step 55 wiring is pinned once the section ships.
const app = fs.readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
const zh = fs.readFileSync(path.join(root, "client/src/zh.ts"), "utf8");
if (app.includes("Step 55 notification burst day")) {
  check("documentation step 55 translated", loadZh(root).map.get("Step 55 notification burst day") === "第 55 步通知爆发日");
  check("documentation step 55 NOT VERIFIED named", app.includes("Step 55 remaining NOT VERIFIED list"));
}

console.log(`step55 checks: ${checks}, action calls: ${actionCalls}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`screenshots: ${outDir}`);
if (failures.length) process.exit(1);
console.log("step55 notification burst check passed");
