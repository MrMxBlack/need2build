// Step 24 sandbox verification only. Isolated in-memory database from the
// shipped migrations, built server actions, test identities. It never opens
// the live app.db and its rows never ship. Build first.
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";

const root = new URL("..", import.meta.url);
const client = createClient({ url: ":memory:" });
const migrationDir = new URL("drizzle/", root);
for (const file of (await readdir(migrationDir)).filter((f) => f.endsWith(".sql")).sort()) {
  const sql = (await readFile(new URL(file, migrationDir), "utf8")).replaceAll("--> statement-breakpoint", "");
  await client.executeMultiple(sql);
}
const db = drizzle(client);
const blobs = new Map();
const blobClient = {
  async put(key, data, options) { blobs.set(key, { data, contentType: options?.contentType }); },
  async getUrl(key) { if (!blobs.has(key)) throw new Error("missing blob"); return `sandbox://blob/${encodeURIComponent(key)}`; },
  async delete(key) { blobs.delete(key); },
  async head(key) { const b = blobs.get(key); return b ? { key, contentType: b.contentType ?? "application/octet-stream", size: 0, sizeBytes: 0, etag: "sandbox", visibility: "private", createdAtMs: 0, updatedAtMs: 0, public: false } : null; },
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
const owner = ctx({ source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true });
const anon = ctx(undefined);
const author = ctx(peer("author", "Author"));
const builder = ctx(peer("builder", "Builder"));
const tester = ctx(peer("tester", "Tester"));
const supporter = ctx(peer("supporter", "Supporter"));
const commenter = ctx(peer("commenter", "Commenter"));
const reporter = ctx(peer("reporter", "Reporter"));
const heldAuthor = ctx(peer("held-author", "Held Author"));
const member = ctx(peer("member", "Member"));
const author2 = ctx(peer("author2", "Second Author"));

let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}
async function call(c, name, args = {}) {
  const action = Actions[name];
  const parsed = action.request.parse(args);
  const result = await action.handler(c, parsed);
  return action.response.parse(result);
}
async function expectError(name, promise, includes) {
  try {
    await promise;
    check(name, false, "expected an error");
  } catch (error) {
    check(name, String(error?.message ?? error).includes(includes), String(error?.message ?? error));
  }
}
async function sqlOne(sql, args = []) {
  const result = await client.execute({ sql, args });
  return result.rows[0] ?? {};
}
async function sqlCount(sql, args = []) {
  return Number((await sqlOne(sql, args)).n ?? 0);
}
const HOUR = 3600;
const DAY = 86400;
const near = (actual, expected, tolerance = 180) =>
  actual !== null && Math.abs(actual - expected) <= tolerance;
const needArgs = (title, description) => ({
  title,
  description,
  whyItMatters: "A clear record helps the community decide what to build next without guessing.",
  whoExperiences: "TapeOut community members, builders and testers",
  successDefinition: "A member can complete the named task and show the result within one minute.",
  category: "Circuit Ecosystem",
  referenceUrl: "",
});
const proposalArgs = (needId, title) => ({
  needId,
  title,
  solution: "Build a public record with owner, status, evidence links and a visible update history for community checking.",
  whatWillBeBuilt: "Searchable records, status filters and public evidence pages.",
  technicalApproach: "Server stored records with append only history and moderation controls.",
  timeline: "Two weeks",
  limitations: "Project owners must keep their own status current.",
  demoUrl: "https://example.com/build",
  repoUrl: "",
});

// Empty platform: honest zeros, owner excluded from new members, backup due.
await call(owner, "updateProfile", { displayName: "Rohan", bio: "Platform owner." });
const emptyBrief = await call(owner, "getOwnerDailyBrief");
check(
  "empty priority order",
  JSON.stringify(emptyBrief.priorities.map((p) => p.key)) ===
    JSON.stringify(["holds", "flags", "reports", "pending_proposals", "testing_closing", "stale_needs", "new_members", "new_activity"]),
  emptyBrief.priorities.map((p) => p.key).join(","),
);
check("empty counts are zero", emptyBrief.priorities.every((p) => p.count === 0 && p.oldestAt === null && p.waitingSeconds === null));
check("empty activity zero", emptyBrief.activity.total === 0 && emptyBrief.newMembers.length === 0);
check(
  "empty checklist clear except backup due",
  emptyBrief.checklist.slice(0, 5).every((item) => item.status === "clear" && item.count === 0) &&
    emptyBrief.checklist[5].status === "due",
  JSON.stringify(emptyBrief.checklist),
);
check("backup tracked but none recorded", emptyBrief.backup.tracked === true && emptyBrief.backup.lastCompleteJsonExportAt === null && emptyBrief.backup.due === true);
check("window is stated 24 hours", emptyBrief.windowHours === 24 && Date.parse(emptyBrief.generatedAt) - Date.parse(emptyBrief.windowStart) === DAY * 1000);

// Non-owners are refused the brief and see no private moderation data.
await expectError("anonymous brief refused", call(anon, "getOwnerDailyBrief"), "restricted to the platform owner");
await expectError("member brief refused", call(member, "getOwnerDailyBrief"), "restricted to the platform owner");
const memberAdmin = await call(member, "getAdmin", { cursors: {} });
check(
  "non-owner admin queues empty",
  memberAdmin.isOwner === false &&
    memberAdmin.riskQueue.length === 0 &&
    memberAdmin.reports.length === 0 &&
    memberAdmin.hiddenComments.length === 0 &&
    Object.values(memberAdmin.queueCounts).every((n) => n === 0),
);
const logBeforeRefusal = await sqlCount("SELECT count(*) AS n FROM moderation_log");
await expectError(
  "non-owner moderation action refused",
  call(member, "adminAction", { kind: "hide_need", id: 1 }),
  "restricted to the platform owner",
);
check("refused action wrote no log", (await sqlCount("SELECT count(*) AS n FROM moderation_log")) === logBeforeRefusal);

// Real records for every priority row.
const staleNeed = await call(author, "submitNeed", needArgs(
  "Stale circuit repair directory for workshop benches",
  "Workshop members cannot find who repairs circuit benches, so broken equipment stays unused and repair knowledge stays hidden.",
));
await call(supporter, "toggleSupport", { needId: staleNeed.id, supported: true });
await call(supporter, "setFollow", { needId: staleNeed.id, following: true });
await call(commenter, "addComment", { needId: staleNeed.id, content: "This would help our workshop find repair help faster." });
const commentId = Number((await sqlOne("SELECT id FROM comments ORDER BY id DESC LIMIT 1")).id);

const pendingNeed = await call(author, "submitNeed", needArgs(
  "Pending proposal review board for community builds",
  "Builders cannot tell which community build proposals still wait for review, so useful work sits unseen for days.",
));
const pendingProposal = await call(builder, "submitProposal", proposalArgs(pendingNeed.id, "Review board with oldest proposal first"));

const testingNeed = await call(author2, "submitNeed", needArgs(
  "Testing deadline board for first public builds",
  "Testers cannot tell which first public builds close feedback soon, so evidence arrives too late to fix problems.",
));
const testingProposal = await call(builder, "submitProposal", proposalArgs(testingNeed.id, "Deadline board with feedback evidence"));
await call(builder, "updateProposalStatus", { proposalId: testingProposal.id, status: "accepted", evidenceUrl: "https://example.com/build", completionNote: "" });
await call(builder, "updateProposalStatus", { proposalId: testingProposal.id, status: "in_progress", evidenceUrl: "https://example.com/build", completionNote: "" });
const deadline = new Date(Date.now() + 2 * DAY * 1000).toISOString();
const testing = await call(builder, "createTestingRequest", {
  proposalId: testingProposal.id,
  productName: "Deadline Board Test Build",
  whatToTest: "Check whether the closing deadline and feedback count are clear on a phone.",
  whoCanTest: "Phone and desktop community members",
  instructions: "Open the demo, find the deadline, then report what worked and what failed.",
  limitations: "Only the first public records are included.",
  demoUrl: "https://example.com/build",
  deadline,
  testerTarget: 3,
});
await call(tester, "submitFeedback", {
  testingRequestId: testing.id,
  easyToUse: "yes", solvedProblem: "partly",
  whatWorked: "The deadline was easy to find.",
  whatFailed: "One label was hard to read.",
  improvements: "Explain the deadline beside the product name.",
  useAgain: "yes", bugReport: "", device: "phone", platform: "android",
  issueType: "usability", rating: 4,
});
await call(reporter, "submitReport", {
  targetType: "proposal", targetId: pendingProposal.id, reason: "misleading",
  details: "Please check whether this proposal claim is supported by evidence.",
});
const heldNeed = await call(heldAuthor, "submitNeed", {
  ...needArgs(
    "Link heavy first post about circuit links",
    "New members are sharing circuit links at https://example.com/one and https://example.com/two without context, so readers cannot tell which link is safe or useful.",
  ),
  referenceUrl: "https://example.com/three",
});
check("link-heavy first post held", heldNeed.held === true);

// One explained risk flag from the anti-spam model, with an old profile so
// it does not also count as a new member.
const now = Date.now();
await client.execute({
  sql: "INSERT INTO profiles (identity_key, public_id, display_name, bio, created_at, updated_at) VALUES ('peer:flagged', 'uflagged123456', 'Flagged Member', '', ?, ?)",
  args: [now - 30 * DAY * 1000, now - 30 * DAY * 1000],
});
await client.execute({
  sql: "INSERT INTO moderation_holds (target_type, target_id, author_key, reason, detail, status, created_at) VALUES ('account', NULL, 'peer:flagged', 'support_burst', '15 supports in 10 minutes.', 'pending', ?)",
  args: [now - 3 * HOUR * 1000],
});

// Age the queues so waiting times are provable, oldest first.
await client.execute({ sql: "UPDATE needs SET created_at = ? WHERE id = ?", args: [now - 20 * DAY * 1000, staleNeed.id] });
await client.execute({ sql: "UPDATE moderation_holds SET created_at = ? WHERE target_type = 'need' AND target_id = ?", args: [now - 26 * HOUR * 1000, heldNeed.id] });
await client.execute({ sql: "UPDATE reports SET created_at = ?", args: [now - 5 * HOUR * 1000] });
await client.execute({ sql: "UPDATE proposals SET created_at = ? WHERE id = ?", args: [now - 2 * DAY * 1000, pendingProposal.id] });
await client.execute({ sql: "UPDATE testing_requests SET created_at = ? WHERE id = ?", args: [now - 4 * DAY * 1000, testing.id] });
await client.execute({ sql: "UPDATE supports SET created_at = ?", args: [now - 23 * HOUR * 1000] });
await client.execute({ sql: "UPDATE profiles SET created_at = ? WHERE identity_key = 'peer:author'", args: [now - 23 * HOUR * 1000] });
await client.execute({ sql: "UPDATE profiles SET created_at = ? WHERE identity_key IN ('peer:member','peer:author2','peer:builder','peer:tester','peer:supporter','peer:commenter','peer:reporter')", args: [now - 2 * HOUR * 1000] });
await client.execute({ sql: "UPDATE profiles SET created_at = ? WHERE identity_key = 'peer:held-author'", args: [now - HOUR * 1000] });

const brief = await call(owner, "getOwnerDailyBrief");
const byKey = Object.fromEntries(brief.priorities.map((p) => [p.key, p]));
check("priority order fixed", brief.priorities.map((p) => p.priority).join(",") === "1,2,3,4,5,6,7,8");
check("hold count and age", byKey.holds.count === 1 && near(byKey.holds.waitingSeconds, 26 * HOUR), JSON.stringify(byKey.holds));
check("hold next record", byKey.holds.nextNeedId === heldNeed.id && byKey.holds.nextReason === "link_heavy_first_post" && byKey.holds.nextAuthorName === "Held Author");
check("flag count and age", byKey.flags.count === 1 && near(byKey.flags.waitingSeconds, 3 * HOUR), JSON.stringify(byKey.flags));
check("flag next record", byKey.flags.nextReason === "support_burst" && byKey.flags.nextAuthorName === "Flagged Member");
check("report count and age", byKey.reports.count === 1 && near(byKey.reports.waitingSeconds, 5 * HOUR), JSON.stringify(byKey.reports));
check("report next record", byKey.reports.nextProposalId === pendingProposal.id && byKey.reports.nextAuthorName === "Reporter");
check("pending proposal count and age", byKey.pending_proposals.count === 1 && near(byKey.pending_proposals.waitingSeconds, 2 * DAY), JSON.stringify(byKey.pending_proposals));
check("pending next record", byKey.pending_proposals.nextProposalId === pendingProposal.id && byKey.pending_proposals.nextCode === `NEED-${String(pendingNeed.id).padStart(4, "0")}`);
check("testing closing count and queue age", byKey.testing_closing.count === 1 && near(byKey.testing_closing.waitingSeconds, 4 * DAY), JSON.stringify(byKey.testing_closing));
check("testing next record", byKey.testing_closing.nextProposalId === testingProposal.id && byKey.testing_closing.nextCount === 1 && Math.abs(Date.parse(byKey.testing_closing.nextAt) - Date.parse(deadline)) < 1000);
check("stale count and age", byKey.stale_needs.count === 1 && near(byKey.stale_needs.waitingSeconds, 20 * DAY), JSON.stringify(byKey.stale_needs));
check("stale next record", byKey.stale_needs.nextNeedId === staleNeed.id && byKey.stale_needs.nextCount === 1);
check("new members count and oldest age", byKey.new_members.count === 9 && near(byKey.new_members.waitingSeconds, 23 * HOUR), JSON.stringify(byKey.new_members));
check("newest member named", byKey.new_members.nextTitle === "Held Author" && Boolean(byKey.new_members.nextPublicId) && brief.newMembers.length === 5);
check(
  "activity breakdown exact",
  brief.activity.needs === 3 && brief.activity.comments === 1 && brief.activity.proposals === 1 &&
    brief.activity.supports === 1 && brief.activity.follows === 1 && brief.activity.testingRequests === 0 &&
    brief.activity.feedback === 1 && brief.activity.reports === 1 && brief.activity.total === 9,
  JSON.stringify(brief.activity),
);
check("activity oldest age", byKey.new_activity.count === 9 && near(byKey.new_activity.waitingSeconds, 23 * HOUR), JSON.stringify(byKey.new_activity));
check(
  "checklist attention counts",
  JSON.stringify(brief.checklist.map((item) => [item.key, item.status, item.count])) ===
    JSON.stringify([
      ["review_holds", "attention", 2],
      ["clear_reports", "attention", 1],
      ["pending_proposals", "attention", 1],
      ["closing_testing", "attention", 1],
      ["stale_needs", "attention", 1],
      ["backup", "due", 1],
    ]),
  JSON.stringify(brief.checklist),
);

// Reading the brief changes nothing and logs nothing.
const logBeforeBrief = await sqlCount("SELECT count(*) AS n FROM moderation_log");
await call(owner, "getOwnerDailyBrief");
check("brief read is not a moderation action", (await sqlCount("SELECT count(*) AS n FROM moderation_log")) === logBeforeBrief);

// A completed JSON export is the tracked backup record.
const exported = await call(owner, "exportOwnerData", { format: "json", cursor: "", pageSize: 1000 });
check("owner export complete", exported.complete === true);
const afterExport = await call(owner, "getOwnerDailyBrief");
check("backup recorded after export", afterExport.backup.lastCompleteJsonExportAt !== null && afterExport.backup.due === false && near(afterExport.backup.ageSeconds, 0, 120));
check("backup checklist recorded", afterExport.checklist[5].status === "recorded" && afterExport.checklist[5].count === 0);
check("export logged", (await sqlCount("SELECT count(*) AS n FROM moderation_log WHERE action = 'owner_export' AND target_id = 'json' AND details LIKE 'complete %'")) === 1);

// Deliberate moderation actions: each real change is logged exactly once.
const holdId = Number((await sqlOne("SELECT id FROM moderation_holds WHERE target_type = 'need' AND target_id = ?", [heldNeed.id])).id);
const flagId = Number((await sqlOne("SELECT id FROM moderation_holds WHERE reason = 'support_burst'")).id);
const reportId = Number((await sqlOne("SELECT id FROM reports ORDER BY id DESC LIMIT 1")).id);
await call(owner, "adminAction", { kind: "approve_hold", id: holdId });
await call(owner, "adminAction", { kind: "approve_hold", id: flagId });
await call(owner, "adminAction", { kind: "resolve_report", id: reportId });
check("approve hold logged", (await sqlCount("SELECT count(*) AS n FROM moderation_log WHERE action = 'approve_hold'")) === 2);
check("resolve report logged", (await sqlCount("SELECT count(*) AS n FROM moderation_log WHERE action = 'resolve_report'")) === 1);
const cleared = await call(owner, "getOwnerDailyBrief");
const clearedByKey = Object.fromEntries(cleared.priorities.map((p) => [p.key, p]));
check("urgent queues clear honestly", clearedByKey.holds.count === 0 && clearedByKey.flags.count === 0 && clearedByKey.reports.count === 0);
check("held need published by approval", (await sqlCount("SELECT count(*) AS n FROM needs WHERE id = ? AND hidden = 0", [heldNeed.id])) === 1);

// Hidden comment restore path: hide, queue, restore, history and log.
await call(owner, "adminAction", { kind: "hide_comment", id: commentId });
const adminWithHiddenComment = await call(owner, "getAdmin", { cursors: {} });
check(
  "hidden comment queue exact",
  adminWithHiddenComment.queueCounts.hiddenComments === 1 &&
    adminWithHiddenComment.hiddenComments[0]?.id === commentId &&
    adminWithHiddenComment.hiddenComments[0]?.needId === staleNeed.id,
);
await call(owner, "adminAction", { kind: "restore_comment", id: commentId });
check("comment restored", (await sqlCount("SELECT count(*) AS n FROM comments WHERE id = ? AND hidden = 0", [commentId])) === 1);
check("comment hide and restore logged", (await sqlCount("SELECT count(*) AS n FROM moderation_log WHERE action IN ('hide_comment','restore_comment')")) === 2);
check("comment restore in need history", (await sqlCount("SELECT count(*) AS n FROM timeline_events WHERE need_id = ? AND event_type = 'comment_restored'", [staleNeed.id])) === 1);

// Hide and restore a need, suspend and lift: restore paths stay logged.
await call(owner, "adminAction", { kind: "hide_need", id: pendingNeed.id });
await call(owner, "adminAction", { kind: "restore_need", id: pendingNeed.id });
await call(owner, "adminAction", { kind: "suspend_user", targetKey: "peer:reporter", reason: "Sandbox suspension check" });
await call(owner, "adminAction", { kind: "lift_suspension", targetKey: "peer:reporter" });
for (const action of ["hide_need", "restore_need", "suspend_user", "lift_suspension"]) {
  check(`${action} logged`, (await sqlCount("SELECT count(*) AS n FROM moderation_log WHERE action = ?", [action])) === 1);
}
check("suspension lifted", (await sqlCount("SELECT count(*) AS n FROM suspensions WHERE identity_key = 'peer:reporter'")) === 0);

// A no-op restore is not dressed up as a new moderation decision.
const logBeforeNoop = await sqlCount("SELECT count(*) AS n FROM moderation_log");
await call(owner, "adminAction", { kind: "restore_need", id: pendingNeed.id });
check("no-op writes no log", (await sqlCount("SELECT count(*) AS n FROM moderation_log")) === logBeforeNoop);

console.log(JSON.stringify({ checks, failures }, null, 2));
if (failures.length) process.exitCode = 1;
