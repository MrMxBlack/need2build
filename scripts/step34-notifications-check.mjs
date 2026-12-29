// Step 34 notifications and follow quality.
//
// Isolated in-memory database from the shipped migrations, built server
// actions, test identities only. Drives every notification kind through the
// real handlers and hunts: duplicate alerts for one event, alerts for a
// member's own action, alerts after unfollow, alerts pointing at hidden,
// withdrawn or deleted records, unread badge drift, mark-read races,
// ordering ties and cursor walks, matched tester alerts exactly once under
// concurrency, burst flooding of one member, stored alert language shapes,
// and deep-link fields for landing on the exact record and section. It
// never opens the live app.db and seeds no live activity.
// Build first so server/dist/actions.js matches source.
// Run: bun scripts/step34-notifications-check.mjs
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
let checks = 0;
let actionCalls = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}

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
const peer = (id, name) => ({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: id, name, role: "use", isOwner: false });
const anon = ctx(undefined);
const owner = ctx({ source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true });
const author = ctx(peer("author", "Author"));
const builder = ctx(peer("builder", "Builder"));
const follower = ctx(peer("follower", "Follower"));
const fan = ctx(peer("fan", "Fan"));
const commenter = ctx(peer("commenter", "Commenter"));
const supporter = ctx(peer("supporter", "Supporter"));
const tester = ctx(peer("tester", "Matched Tester"));
const tester2 = ctx(peer("tester2", "Follower Tester"));
const spammer = ctx(peer("spammer", "Spammer"));
const spammer2 = ctx(peer("spammer2", "Spammer Two"));

async function call(c, name, args = {}) {
  const action = Actions[name];
  actionCalls++;
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
async function expectError(name, promise, includes = "") {
  try {
    await promise;
    check(name, false, "expected an error");
  } catch (error) {
    const message = String(error?.message ?? error);
    check(name, !includes || message.includes(includes), message);
  }
}
async function sql(sqlText, args = []) {
  return (await client.execute({ sql: sqlText, args })).rows;
}
async function sqlOne(sqlText, args = []) {
  return (await sql(sqlText, args))[0] ?? {};
}
async function sqlCount(sqlText, args = []) {
  return Number((await sqlOne(sqlText, args)).n ?? 0);
}
const alerts = async (c, unreadOnly = false) =>
  call(c, "listNotifications", { page: 1, pageSize: 50, unreadOnly, cursor: "" });
const ofType = (list, type, needId) =>
  list.notifications.filter((n) => n.type === type && (needId === undefined || n.needId === needId));
async function badgeAgrees(name, c) {
  const [badge, list, unread] = await Promise.all([
    call(c, "getUnreadNotificationCount", {}),
    alerts(c),
    alerts(c, true),
  ]);
  check(
    `badge agrees ${name}`,
    badge.unreadCount === list.unreadCount && list.unreadCount === unread.total,
    `badge ${badge.unreadCount} list ${list.unreadCount} unreadOnly ${unread.total}`,
  );
  return badge.unreadCount;
}
const admin = (kind, rest = {}) =>
  call(owner, "adminAction", { kind, id: 0, relatedId: 0, targetKey: "", reason: "", ...rest });

const needArgs = (overrides = {}) => ({
  title: "Circuit directory discovery for ecosystem projects",
  description: "People cannot tell which TapeOut ecosystem projects are active today, so useful work stays hidden and repeated questions fill community spaces.",
  whyItMatters: "A trusted directory helps members find active projects and builders find real users.",
  whoExperiences: "TapeOut community members, builders and testers",
  successDefinition: "A visitor can find an active project, its owner and its current status within one minute.",
  category: "Circuit Ecosystem",
  referenceUrl: "",
  ...overrides,
});
const proposalArgs = (needId, overrides = {}) => ({
  needId,
  title: "Verified ecosystem directory with public evidence",
  solution: "Build a public directory where every project record carries owner, status, evidence links and a visible update history for community checking.",
  whatWillBeBuilt: "Searchable project records, status filters and public evidence pages.",
  technicalApproach: "Server stored records with append only history and moderation controls.",
  timeline: "Two weeks",
  limitations: "Project owners must keep their own status current.",
  demoUrl: "https://example.com/directory",
  repoUrl: "",
  ...overrides,
});
const feedbackArgs = (testingRequestId, overrides = {}) => ({
  testingRequestId,
  easyToUse: "yes", solvedProblem: "partly",
  whatWorked: "The directory search found the active project quickly.",
  whatFailed: "One status label was hard to understand on a phone.",
  improvements: "Explain each status beside the project record.",
  useAgain: "yes", bugReport: "", device: "phone", platform: "android",
  issueType: "usability", rating: 4,
  ...overrides,
});

// Matched-tester opt-ins: tester (not a follower), tester2 (will follow),
// the builder and the author (both must still get at most one alert).
for (const c of [tester, tester2, builder, author]) {
  await call(c, "updateAvailability", {
    openToBuild: false, openToTest: true, categories: ["Circuit Ecosystem"],
    skillsText: "Phone testing", availabilityNote: "Available",
  });
}

const need1 = (await call(author, "submitNeed", needArgs())).id;
await call(follower, "setFollow", { needId: need1, following: true });
await call(fan, "setFollow", { needId: need1, following: true });
await call(fan, "setFollow", { needId: need1, following: false });
await call(supporter, "toggleSupport", { needId: need1, supported: true });
await call(author, "setFollow", { needId: need1, following: true });
await call(builder, "setFollow", { needId: need1, following: true });

// Comment: author follows their own need and must still get exactly one.
await call(commenter, "addComment", { needId: need1, content: "A public directory record should show when each project was last verified by a real person." });
const c1 = Number((await sqlOne("SELECT id FROM comments WHERE need_id=? ORDER BY id LIMIT 1", [need1])).id);
let list = await alerts(author);
check("author one comment alert despite following own need", ofType(list, "comment", need1).length === 1);
check("follower one comment alert", ofType(await alerts(follower), "comment", need1).length === 1);
check("unfollowed fan gets no comment alert", ofType(await alerts(fan), "comment", need1).length === 0);
check("commenter gets no own-action alert", ofType(await alerts(commenter), "comment", need1).length === 0);
await badgeAgrees("after first comment", follower);

// Editing the comment must refresh the copy carried by its alerts: the old
// words must not keep circulating after the author replaced them.
await call(commenter, "editComment", { commentId: c1, content: "Edited wording: every directory record needs a visible last checked date and a named checker." });
list = await alerts(follower);
const c1Alert = ofType(list, "comment", need1)[0];
check("comment edit refreshes alert body", c1Alert?.body.includes("Edited wording"), c1Alert?.body);
check("comment alert deep link carries source id", c1Alert?.sourceId === c1, JSON.stringify(c1Alert));

// Proposal, proposal edit, need edit, status moves.
const proposal1 = (await call(builder, "submitProposal", proposalArgs(need1))).id;
check("author proposal alert once", ofType(await alerts(author), "proposal", need1).length === 1);
check("builder no own proposal alert despite following", ofType(await alerts(builder), "proposal", need1).length === 0);
{
  const { needId: _drop, ...rest } = proposalArgs(need1, { title: "Verified ecosystem directory with dated public evidence" });
  await call(builder, "editProposal", { proposalId: proposal1, ...rest });
}
check("follower proposal_edited alert", ofType(await alerts(follower), "proposal_edited", need1).length === 1);
await call(author, "editNeed", {
  needId: need1, ...needArgs({ description: "People cannot tell which TapeOut ecosystem projects are active today, so useful work stays hidden, repeated questions fill community spaces, and newcomers give up before finding a real project to try." }),
});
check("follower need_edited alert", ofType(await alerts(follower), "need_edited", need1).length === 1);
check("builder need_edited alert", ofType(await alerts(builder), "need_edited", need1).length === 1);
check("author no own need_edited alert", ofType(await alerts(author), "need_edited", need1).length === 0);
await call(builder, "updateProposalStatus", { proposalId: proposal1, status: "accepted", evidenceUrl: "", completionNote: "" });
await call(builder, "updateProposalStatus", { proposalId: proposal1, status: "in_progress", evidenceUrl: "", completionNote: "" });
check("follower two proposal_status alerts", ofType(await alerts(follower), "proposal_status", need1).length === 2);

// Milestone add, complete, progress.
await call(builder, "addMilestone", { proposalId: proposal1, title: "Publish searchable project records" });
const milestone1 = Number((await sqlOne("SELECT id FROM milestones WHERE proposal_id=? ORDER BY id LIMIT 1", [proposal1])).id);
await call(builder, "toggleMilestone", { milestoneId: milestone1, done: true });
list = await alerts(follower);
check("follower milestone add and complete alerts", ofType(list, "milestone", need1).length === 2);
check("milestone alert source is the milestone", ofType(list, "milestone", need1).every((n) => n.sourceId === milestone1));
await call(builder, "addProgressUpdate", { proposalId: proposal1, content: "First directory records are live with dated evidence links for checking.", evidenceUrl: "" });
check("follower progress alert", ofType(await alerts(follower), "progress", need1).length === 1);
check("builder no own milestone or progress alert",
  ofType(await alerts(builder), "milestone", need1).length === 0 &&
  ofType(await alerts(builder), "progress", need1).length === 0);

// Testing opened twice at once: one request wins, matched tester alerted
// exactly once, follower-tester and author get the plain alert only.
await call(tester2, "setFollow", { needId: need1, following: true });
const testingArgs = {
  proposalId: proposal1,
  productName: "Circuit Directory Test Build",
  whatToTest: "Search for an active project and check whether its status and evidence are clear.",
  whoCanTest: "Phone and desktop community members",
  instructions: "Open the demo, search in English and Chinese, then report what worked and what failed.",
  limitations: "Only the first public records are included in this test build.",
  demoUrl: "https://example.com/directory",
  deadline: "2027-01-15T12:00:00+08:00",
  testerTarget: 3,
};
const createRace = await Promise.allSettled([
  call(builder, "createTestingRequest", testingArgs),
  call(builder, "createTestingRequest", testingArgs),
]);
check("concurrent testing create one wins", createRace.filter((r) => r.status === "fulfilled").length === 1,
  JSON.stringify(createRace.map((r) => r.status)));
const testing1 = createRace.find((r) => r.status === "fulfilled")?.value.id;
check("one testing request stored", await sqlCount("SELECT COUNT(*) n FROM testing_requests WHERE proposal_id=?", [proposal1]) === 1);
check("matched tester exactly one testing_match", ofType(await alerts(tester), "testing_match", need1).length === 1);
check("matched tester no plain testing alert", ofType(await alerts(tester), "testing", need1).length === 0);
list = await alerts(tester2);
check("follower tester one plain alert and no matched duplicate",
  ofType(list, "testing", need1).length === 1 && ofType(list, "testing_match", need1).length === 0);
list = await alerts(author);
check("author one plain alert and no matched duplicate",
  ofType(list, "testing", need1).length === 1 && ofType(list, "testing_match", need1).length === 0);
check("builder no own testing or matched alert",
  ofType(await alerts(builder), "testing", need1).length === 0 &&
  ofType(await alerts(builder), "testing_match", need1).length === 0);
const matchAlert = ofType(await alerts(tester), "testing_match", need1)[0];
check("matched alert source is the testing request", matchAlert?.sourceId === testing1, JSON.stringify(matchAlert));
await badgeAgrees("after testing opened", tester);

// Feedback.
await call(tester, "submitFeedback", feedbackArgs(testing1));
check("builder feedback alert", ofType(await alerts(builder), "feedback", need1).length === 1);
check("author feedback alert", ofType(await alerts(author), "feedback", need1).length === 1);
check("tester no own feedback alert", ofType(await alerts(tester), "feedback", need1).length === 0);

// Follow, unfollow, refollow around new comments.
await call(fan, "setFollow", { needId: need1, following: true });
await call(commenter, "addComment", { needId: need1, content: "Screenshots beside each record would help phone users judge a project before opening it." });
const c2 = Number((await sqlOne("SELECT id FROM comments WHERE need_id=? ORDER BY id DESC LIMIT 1", [need1])).id);
check("refollowed fan gets the new comment alert", ofType(await alerts(fan), "comment", need1).length === 1);
await call(fan, "setFollow", { needId: need1, following: false });
await call(commenter, "addComment", { needId: need1, content: "A weekly freshness sweep by volunteers could keep stale records from misleading newcomers." });
const c3 = Number((await sqlOne("SELECT id FROM comments WHERE need_id=? ORDER BY id DESC LIMIT 1", [need1])).id);
check("unfollowed fan gets nothing new", ofType(await alerts(fan), "comment", need1).length === 1);
check("follower has three distinct comment alerts", ofType(await alerts(follower), "comment", need1).length === 3);

// Held comment: silent until approval, then exactly one alert, and a second
// approval attempt changes nothing.
const heldComment = await call(spammer, "addComment", {
  needId: need1,
  content: "Great directory idea, see https://example.com/one and https://example.com/two for the full launch plan today.",
});
check("link heavy first comment held", heldComment.held === true, JSON.stringify(heldComment));
check("held comment sends no alert", ofType(await alerts(follower), "comment", need1).length === 3);
const commentHold = Number((await sqlOne(
  "SELECT id FROM moderation_holds WHERE target_type='comment' AND status='pending' ORDER BY id DESC LIMIT 1")).id);
await admin("approve_hold", { id: commentHold });
check("approved held comment alerts once", ofType(await alerts(follower), "comment", need1).length === 4);
await expectError("second hold approval refused", admin("approve_hold", { id: commentHold }), "already decided");
check("still one alert after second approval attempt", ofType(await alerts(follower), "comment", need1).length === 4);

// Held proposal approved through the hidden-proposals restore path must
// publish exactly like approve_hold: submitted history plus one alert.
// Step 38: validated demo and repo link fields no longer count toward
// link-heavy holds, so the held case stuffs links into the free text.
const heldProposal = await call(spammer2, "submitProposal", proposalArgs(need1, {
  title: "Community maintained project atlas with status checks",
  solution: "Build a community maintained project atlas with status checks, see https://spam-one.example.com and https://spam-two.example.net for the full plan and evidence.",
  demoUrl: "https://example.com/atlas",
  repoUrl: "https://example.com/atlas-repo",
}));
check("link heavy first proposal held", heldProposal.held === true, JSON.stringify(heldProposal));
check("held proposal sends no alert", ofType(await alerts(follower), "proposal", need1).length === 1);
await admin("restore_proposal", { id: heldProposal.id });
check("restored held proposal alerts once", ofType(await alerts(follower), "proposal", need1).length === 2);
check("restored held proposal has submitted history",
  await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=? AND event_type='proposal_submitted'", [heldProposal.id]) === 1);
await admin("restore_proposal", { id: heldProposal.id });
check("second restore adds no duplicate alert", ofType(await alerts(follower), "proposal", need1).length === 2);

// Hidden, restored and deleted sources withhold and return their alerts.
const badgeBeforeHide = await badgeAgrees("before hiding proposal", follower);
await admin("hide_proposal", { id: proposal1 });
list = await alerts(follower);
check("hidden proposal withholds its alerts",
  list.notifications.every((n) => n.proposalId !== proposal1));
check("comment alerts survive proposal hiding", ofType(list, "comment", need1).length === 4);
const badgeHidden = await badgeAgrees("proposal hidden", follower);
check("badge drops while proposal hidden", badgeHidden < badgeBeforeHide, `${badgeBeforeHide} -> ${badgeHidden}`);
await admin("restore_proposal", { id: proposal1 });
check("restored proposal alerts return, badge restored",
  (await badgeAgrees("proposal restored", follower)) === badgeBeforeHide);
await admin("hide_comment", { id: c2 });
check("hidden comment alert withheld",
  ofType(await alerts(follower), "comment", need1).length === 3);
await admin("restore_comment", { id: c2 });
check("restored comment alert returns once",
  ofType(await alerts(follower), "comment", need1).length === 4);
await call(commenter, "deleteComment", { commentId: c3 });
check("deleted comment alert withheld",
  ofType(await alerts(follower), "comment", need1).length === 3);
check("deleted comment text scrubbed from stored alerts",
  await sqlCount("SELECT COUNT(*) n FROM notifications WHERE type='comment' AND source_id=? AND body<>''", [c3]) === 0);
await badgeAgrees("after delete", follower);

// Suspension: no new alerts while suspended, and the member can still clear
// the badge and unfollow (opting out is never blocked).
await admin("suspend_user", { targetKey: "peer:follower", reason: "Step 34 check" });
const badgeSuspendedBefore = (await call(follower, "getUnreadNotificationCount", {})).unreadCount;
await call(commenter, "addComment", { needId: need1, content: "Search filters by category would make the directory useful during a short phone session." });
check("suspended follower receives no new alert",
  (await call(follower, "getUnreadNotificationCount", {})).unreadCount === badgeSuspendedBefore);
let markedWhileSuspended = null;
try {
  markedWhileSuspended = await call(follower, "markAllNotificationsRead", {});
} catch (error) {
  check("suspended member can mark all read", false, String(error?.message ?? error));
}
if (markedWhileSuspended)
  check("suspended member can mark all read", markedWhileSuspended.marked === badgeSuspendedBefore,
    JSON.stringify(markedWhileSuspended));
check("badge cleared while suspended",
  (await call(follower, "getUnreadNotificationCount", {})).unreadCount === 0);
let unfollowSuspended = null;
try {
  unfollowSuspended = await call(follower, "setFollow", { needId: need1, following: false });
} catch (error) {
  check("suspended member can unfollow", false, String(error?.message ?? error));
}
if (unfollowSuspended)
  check("suspended member can unfollow", unfollowSuspended.following === false);
await expectError("suspended member cannot follow again",
  call(follower, "setFollow", { needId: need1, following: true }), "suspended");
await admin("lift_suspension", { targetKey: "peer:follower" });
// Restore a known state for the burst section whatever happened above.
await call(follower, "markAllNotificationsRead", {});
await call(follower, "setFollow", { needId: need1, following: true });

// Burst flooding: flipping the same milestone and re-editing the same need
// while the alert is unread must not stack copies; distinct comments are
// distinct content and still alert one by one.
for (let i = 0; i < 4; i++) {
  await call(builder, "toggleMilestone", { milestoneId: milestone1, done: false });
  await call(builder, "toggleMilestone", { milestoneId: milestone1, done: true });
}
list = await alerts(follower, true);
check("milestone flip burst coalesces to one unread alert",
  ofType(list, "milestone", need1).length === 1,
  JSON.stringify(ofType(list, "milestone", need1).map((n) => n.id)));
const editBodies = [
  "People cannot tell which TapeOut ecosystem projects are active today, so useful work stays hidden and repeated questions fill community spaces every week.",
  "People cannot tell which TapeOut ecosystem projects are active today, so useful work stays hidden, repeated questions fill community spaces, and newcomers give up before finding a real project to try.",
  "People cannot tell which TapeOut ecosystem projects are active today, so useful work stays hidden and repeated questions fill community spaces every single week.",
];
for (const description of editBodies)
  await call(author, "editNeed", { needId: need1, ...needArgs({ description }) });
list = await alerts(follower, true);
check("need edit burst coalesces to one unread alert",
  ofType(list, "need_edited", need1).length === 1,
  JSON.stringify(ofType(list, "need_edited", need1).map((n) => n.id)));
const burstComments = [
  "Offline reading of saved records would help members on slow rural connections a great deal.",
  "A simple report button on each record could flag stale links before they mislead anyone.",
  "Chinese and English names side by side would welcome both halves of this community warmly.",
  "Sorting by last verified date puts the freshest projects in front of every visitor first.",
];
for (const content of burstComments) await call(commenter, "addComment", { needId: need1, content });
list = await alerts(follower, true);
check("distinct comments still alert one by one",
  ofType(list, "comment", need1).length === 4,
  JSON.stringify(ofType(list, "comment", need1).map((n) => n.id)));
await badgeAgrees("after bursts", follower);

// Mark-read races: the same alert marked from many tabs, then mark-all from
// many tabs; every row is counted exactly once.
const unreadBeforeRaces = (await call(follower, "getUnreadNotificationCount", {})).unreadCount;
const oneUnread = (await alerts(follower, true)).notifications[0];
const markRace = await Promise.allSettled(
  Array.from({ length: 8 }, () => call(follower, "markNotificationRead", { id: oneUnread.id })));
check("concurrent mark one read all settle", markRace.every((r) => r.status === "fulfilled"),
  JSON.stringify(markRace.map((r) => r.status)));
check("badge drops by exactly one", (await call(follower, "getUnreadNotificationCount", {}))
  .unreadCount === unreadBeforeRaces - 1);
const markAllRace = await Promise.allSettled(
  Array.from({ length: 5 }, () => call(follower, "markAllNotificationsRead", {})));
const markedSum = markAllRace.reduce((sum, r) => sum + (r.status === "fulfilled" ? r.value.marked : 0), 0);
check("concurrent mark all counts each row once", markedSum === unreadBeforeRaces - 1,
  `marked sum ${markedSum}, expected ${unreadBeforeRaces - 1}`);
check("badge zero after mark all race",
  (await call(follower, "getUnreadNotificationCount", {})).unreadCount === 0);

// Ordering ties and cursor walk: newest activity first by (createdAt, id)
// since Step 55 resurfaces coalesced repeats, no overlap, no skip.
{
  const seen = [];
  let cursor = "";
  let total = -1;
  for (let page = 0; page < 20; page++) {
    const part = await call(author, "listNotifications", { page: page + 1, pageSize: 3, unreadOnly: false, cursor });
    total = part.total;
    seen.push(...part.notifications);
    if (!part.hasMore || !part.nextCursor) break;
    cursor = part.nextCursor;
  }
  check("cursor walk covers the total exactly", seen.length === total, `${seen.length} of ${total}`);
  check("cursor walk ids unique and strictly newest activity first",
    new Set(seen.map((n) => n.id)).size === seen.length &&
    seen.every((n, i) => i === 0 ||
      n.createdAt < seen[i - 1].createdAt ||
      (n.createdAt === seen[i - 1].createdAt && n.id < seen[i - 1].id)));
}

// Withdrawal: one notice to supporter, follower and builder (who also
// follows), earlier alerts withheld for them, author keeps their record.
const need2 = (await call(author, "submitNeed", needArgs({
  title: "Phone friendly circuit sharing for new creators",
  description: "New creators on phones cannot share a circuit link that opens cleanly for friends, so their first work gets ignored instead of tested and improved together.",
  category: "User Experience",
}))).id;
await call(supporter, "toggleSupport", { needId: need2, supported: true });
await call(follower, "setFollow", { needId: need2, following: true });
await call(builder, "setFollow", { needId: need2, following: true });
const proposal2 = (await call(builder, "submitProposal", proposalArgs(need2, {
  title: "Clean circuit share links for phone creators",
}))).id;
await call(commenter, "addComment", { needId: need2, content: "A short share link with a preview card would make first circuits far easier to pass around." });
await call(author, "withdrawNeed", { needId: need2 });
for (const [name, c] of [["supporter", supporter], ["follower", follower], ["builder", builder]]) {
  const mine = (await alerts(c)).notifications.filter((n) => n.needId === need2);
  check(`withdrawn need leaves only the withdrawal notice for ${name}`,
    mine.length === 1 && mine[0].type === "need_withdrawn", JSON.stringify(mine.map((n) => n.type)));
}
check("author gets no own withdrawal notice",
  ofType(await alerts(author), "need_withdrawn", need2).length === 0);
check("author keeps earlier alerts on withdrawn need",
  (await alerts(author)).notifications.some((n) => n.needId === need2 && n.type === "comment"));
await expectError("withdrawn need cannot be followed",
  call(fan, "setFollow", { needId: need2, following: true }), "withdrawn");
const unfollowWithdrawn = await call(follower, "setFollow", { needId: need2, following: false });
check("unfollow after withdrawal still works", unfollowWithdrawn.following === false);

// Matched alerts stay exactly once across close, opt-out, reopen and a
// concurrent double reopen; plain followers still hear about reopening.
const need3 = (await call(owner, "submitNeed", needArgs({
  title: "Owner check need for hidden follow refusal",
  description: "A sandbox only need used to prove a moderation hidden need cannot be followed and reads as nonexistent to members.",
  category: "Other",
}))).id;
await admin("hide_need", { id: need3 });
await expectError("hidden need cannot be followed",
  call(fan, "setFollow", { needId: need3, following: true }), "does not exist");
await admin("restore_need", { id: need3 });
await call(builder, "manageTestingRequest", { testingRequestId: testing1, action: "close", deadline: "" });
await call(tester, "updateAvailability", {
  openToBuild: false, openToTest: false, categories: [], skillsText: "", availabilityNote: "",
});
await call(builder, "manageTestingRequest", {
  testingRequestId: testing1, action: "extend", deadline: "2027-02-15T12:00:00+08:00",
});
check("opted out tester gets no new matched alert",
  ofType(await alerts(tester), "testing_match", need1).length === 1);
await call(tester, "updateAvailability", {
  openToBuild: false, openToTest: true, categories: ["Circuit Ecosystem"],
  skillsText: "Phone testing", availabilityNote: "Available",
});
await call(builder, "manageTestingRequest", { testingRequestId: testing1, action: "close", deadline: "" });
const reopenRace = await Promise.allSettled([
  call(builder, "manageTestingRequest", { testingRequestId: testing1, action: "extend", deadline: "2027-03-15T12:00:00+08:00" }),
  call(builder, "manageTestingRequest", { testingRequestId: testing1, action: "extend", deadline: "2027-03-15T12:00:00+08:00" }),
]);
check("concurrent reopen one wins", reopenRace.filter((r) => r.status === "fulfilled").length === 1,
  JSON.stringify(reopenRace.map((r) => r.status)));
check("matched alert still exactly once after reopens",
  ofType(await alerts(tester), "testing_match", need1).length === 1);
check("plain follower heard about testing changes",
  ofType(await alerts(follower), "testing", need1).length >= 3,
  JSON.stringify(ofType(await alerts(follower), "testing", need1).map((n) => n.body)));

// Follow races and counts.
const followRace = await Promise.allSettled(
  Array.from({ length: 5 }, () => call(fan, "setFollow", { needId: need1, following: true })));
check("concurrent follow all settle", followRace.every((r) => r.status === "fulfilled"));
check("follow stored once active",
  await sqlCount("SELECT COUNT(*) n FROM follows WHERE need_id=? AND user_key='peer:fan' AND active=1", [need1]) === 1);
const detail = await call(fan, "getNeed", { id: need1 });
const sqlFollowers = await sqlCount("SELECT COUNT(*) n FROM follows WHERE need_id=? AND active=1", [need1]);
check("follower count matches stored rows", detail.need.followerCount === sqlFollowers,
  `${detail.need.followerCount} vs ${sqlFollowers}`);
check("followedByMe true after race", detail.need.followedByMe === true);
const unfollowRace = await Promise.allSettled(
  Array.from({ length: 5 }, () => call(fan, "setFollow", { needId: need1, following: false })));
check("concurrent unfollow all settle", unfollowRace.every((r) => r.status === "fulfilled"));
check("follow inactive after race",
  await sqlCount("SELECT COUNT(*) n FROM follows WHERE need_id=? AND user_key='peer:fan' AND active=1", [need1]) === 0);

// Whole-database sweeps: every kind driven, nobody alerted for their own
// action, no duplicate dedupe rows, suspended members hold no fresh alerts.
const kinds = (await sql("SELECT DISTINCT type FROM notifications ORDER BY type")).map((r) => r.type);
check("every notification kind driven", JSON.stringify(kinds) === JSON.stringify([
  "comment", "feedback", "milestone", "need_edited", "need_withdrawn", "progress",
  "proposal", "proposal_edited", "proposal_status", "testing", "testing_match",
]), JSON.stringify(kinds));
check("no own-action alerts anywhere",
  await sqlCount("SELECT COUNT(*) n FROM notifications WHERE recipient_key=actor_key") === 0);
check("no duplicate dedupe rows anywhere",
  await sqlCount(`SELECT COUNT(*) n FROM (
    SELECT recipient_key, dedupe_key FROM notifications
    WHERE dedupe_key IS NOT NULL GROUP BY recipient_key, dedupe_key HAVING COUNT(*)>1)`) === 0);
check("anonymous never alerted",
  await sqlCount("SELECT COUNT(*) n FROM notifications WHERE recipient_key='anonymous'") === 0);
await badgeAgrees("final follower", follower);
await badgeAgrees("final author", author);
await badgeAgrees("final tester", tester);

// Stored alert language: system bodies keep the exact shapes the client
// translates into the viewer's language; member bodies stay verbatim.
const systemShapes = [
  /^Build proposal submitted: /,
  /^Build proposal ".+" was edited\. Changed: .+\.$/,
  /^The author edited NEED-\d+\. Changed: .+\.$/,
  /^NEED-\d+ was withdrawn by its author and has left the public board\.$/,
  /^Proposal ".+" moved to [a-z ]+\.( .+)?$/,
  /^Proposal ".+" evidence was updated\.$/,
  /^Milestone (added|completed|reopened): /,
  /^Community testing opened for .+\./,
  /^Community testing for .+ was closed early by the builder\.$/,
  /^Community testing for .+ reopened with a new feedback deadline: .+\.$/,
  /^Feedback deadline for .+ extended to .+\.$/,
  /^Testing opened for .+ in .+, a category you chose for testing alerts\./,
  /^Tester feedback received for .+: solved the problem: (yes|partly|no), would use again: (yes|maybe|no)\.$/,
];
const storedBodies = await sql(
  "SELECT DISTINCT type, body FROM notifications WHERE body<>'' AND type NOT IN ('comment','progress')");
const unshaped = storedBodies.filter((r) => !systemShapes.some((re) => re.test(r.body)));
check("every stored system body matches a translatable shape", unshaped.length === 0,
  JSON.stringify(unshaped.slice(0, 3)));
const i18n = read("client/src/i18n.tsx");
for (const marker of ["Build proposal submitted:", "Milestone completed:", "Testing opened for",
  "Tester feedback received for", "was withdrawn by its author", "reopened with a new feedback deadline"])
  check(`client translates shape ${marker}`, i18n.includes(marker));

// Deep-link wiring in the client: exact record anchors exist and the
// notification opener passes the source through.
const app = read("client/src/App.tsx");
for (const marker of ["comment-${", "milestone-${", "progress-${", "testing-request-${",
  "feedback-${", "notificationAnchor", "sourceId"])
  check(`client deep link marker ${marker}`, app.includes(marker));

console.log(`step34 notifications: ${checks} checks, ${actionCalls} action calls, ${failures.length} failures`);
for (const failure of failures) console.log(`FAIL ${failure}`);
if (failures.length > 0) process.exit(1);
console.log("step34 notifications check passed");
