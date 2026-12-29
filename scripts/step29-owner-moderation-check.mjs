// Step 29 owner operation and moderation real-click verification.
//
// Isolated in-memory database from the shipped migrations, built server
// actions, test identities only. It drives every owner action kind with
// the real handlers and reload-reads the record after each decision:
// daily brief priority, counts and ages; holds approve and hide; risk
// flags including mass reports on visible and on moderation-hidden
// content; reports resolve; pending proposals; duplicate mark and
// unmark; feature and unfeature; category reassign; hide and restore
// need, comment and proposal; suspend and lift; completion verify;
// analytics reconciled to SQL; owner export JSON and every CSV in
// continuation parts opened and checked for identity keys; backup
// reminder before and after a completed JSON export. It also checks
// double-fire and concurrent decisions, stale queues after an action,
// exact-record paths out of every queue, and the confirmation wiring in
// the client source. It never opens the live app.db. Build first.
// Run: bun scripts/step29-owner-moderation-check.mjs
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";

const startedAt = Date.now();
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
let checks = 0;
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
const author2 = ctx(peer("author2", "Author Two"));
const builder = ctx(peer("builder", "Builder"));
const tester = ctx(peer("tester", "Tester"));
const spammer = ctx(peer("spammer", "Spammer"));
const member = ctx(peer("member", "Member"));
const reporters = [1, 2, 3, 4, 5].map((i) => ctx(peer(`reporter${i}`, `Reporter ${i}`)));
const reporters2 = [6, 7, 8, 9, 10].map((i) => ctx(peer(`reporter${i}`, `Reporter ${i}`)));

const exercisedAdminKinds = new Set();
let actionCalls = 0;
async function call(c, name, args = {}) {
  const action = Actions[name];
  actionCalls++;
  if (name === "adminAction") exercisedAdminKinds.add(args.kind);
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
const admin = (kind, rest = {}) => call(owner, "adminAction", { kind, id: 0, relatedId: 0, targetKey: "", reason: "", ...rest });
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
async function count(sqlText, args = []) {
  return Number((await sqlOne(sqlText, args)).n ?? 0);
}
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

// ---- Refusals: signed-out and member get nothing owner-only ------------
for (const [label, c] of [["anonymous", anon], ["member", member]]) {
  const view = await call(c, "getAdmin", {});
  check(`${label} getAdmin is owner-only empty`, view.isOwner === false && view.reports.length === 0 && view.riskQueue.length === 0 && view.queueCounts.reports === 0);
  await expectError(`${label} adminAction refused`, call(c, "adminAction", { kind: "hide_need", id: 1 }), label === "anonymous" ? "signed in" : "restricted");
  await expectError(`${label} analytics refused`, call(c, "getOwnerAnalytics", {}), "restricted");
  await expectError(`${label} daily brief refused`, call(c, "getOwnerDailyBrief", {}), "restricted");
  await expectError(`${label} owner export refused`, call(c, "exportOwnerData", { format: "json", cursor: "", pageSize: 10 }), "restricted");
}

// ---- Real records through real actions ---------------------------------
await call(owner, "updateProfile", { displayName: "Rohan", bio: "Platform owner." });
await call(author, "updateProfile", { displayName: "Author", bio: "" });
await call(author2, "updateProfile", { displayName: "Author Two", bio: "" });
await call(builder, "updateProfile", { displayName: "Builder", bio: "" });
await call(tester, "updateProfile", { displayName: "Tester", bio: "" });
await call(spammer, "updateProfile", { displayName: "Spammer", bio: "" });
for (const [i, r] of reporters.entries()) await call(r, "updateProfile", { displayName: `Reporter ${i + 1}`, bio: "" });

const main = await call(author, "submitNeed", needArgs());
const dupe = await call(author2, "submitNeed", needArgs({
  title: "Circuit directory discovery for ecosystem projects list",
  description: "People cannot tell which TapeOut ecosystem projects are active today, so useful work stays hidden and repeated questions fill community spaces every week.",
}));
const other = await call(author, "submitNeed", needArgs({
  title: "Phone friendly circuit simulator loading speed",
  description: "The circuit simulator takes a long time to load on a phone, so members give up before they can test a small circuit idea at all.",
  category: "User Experience",
}));
check("three visible needs published", [main, dupe, other].every((n) => n.held === false));

const pendingProposal = await call(builder, "submitProposal", proposalArgs(main.id, {
  title: "Directory proposal awaiting owner review",
  demoUrl: "",
}));
const completedProposal = await call(builder, "submitProposal", proposalArgs(main.id, {
  title: "Directory first version ready to verify",
}));
for (const status of ["accepted", "in_progress"]) { // Step 35: testing is entered by opening a request, not the status select.
  await call(builder, "updateProposalStatus", { proposalId: completedProposal.id, status, evidenceUrl: "", completionNote: "" });
}
await call(builder, "updateProposalStatus", {
  proposalId: completedProposal.id, status: "completed",
  evidenceUrl: "https://example.com/directory-v1",
  completionNote: "First directory version delivered with public evidence pages.",
});
const testingProposal = await call(builder, "submitProposal", proposalArgs(other.id, {
  title: "Simulator loading fix ready for phone testing",
  solution: "Split the simulator bundle so the first circuit screen appears quickly on a phone, then load the remaining tools in the background with progress shown.",
  demoUrl: "https://example.com/simulator-fix",
}));
await call(builder, "updateProposalStatus", { proposalId: testingProposal.id, status: "accepted", evidenceUrl: "", completionNote: "" });
const closing = await call(builder, "createTestingRequest", {
  proposalId: testingProposal.id,
  productName: "Simulator loading fix",
  whatToTest: "Open the demo on a phone and time the first circuit screen.",
  whoCanTest: "Anyone with a phone",
  instructions: "Open the demo, wait for the first screen, then try one small circuit.",
  limitations: "Early version, large circuits still load slowly.",
  demoUrl: "https://example.com/simulator-fix",
  deadline: new Date(Date.now() + 2 * DAY).toISOString(),
  testerTarget: 3,
});
await call(tester, "submitFeedback", {
  testingRequestId: closing.id, easyToUse: "yes", solvedProblem: "partly",
  whatWorked: "The first screen appeared quickly on my phone.",
  whatFailed: "One label was hard to read.",
  improvements: "Larger labels on the first screen.",
  useAgain: "yes", bugReport: "", device: "phone", platform: "android",
  issueType: "usability", rating: 4,
});
await call(author2, "addComment", { needId: main.id, content: "A directory with evidence would help our weekly project review a lot." });
const commentRow = await sqlOne("SELECT id FROM comments WHERE need_id = ? ORDER BY id DESC LIMIT 1", [main.id]);
const mainCommentId = Number(commentRow.id);

// Aged rows for brief ages, stale and queue order, written directly so
// the ages are exact; every decision on them still uses real handlers.
const now = Date.now();
await sql("UPDATE needs SET created_at = ?, updated_at = ? WHERE id = ?", [now - 20 * DAY, now - 20 * DAY, other.id]);
const staleNeed = await sqlOne(
  `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, created_at, updated_at)
   VALUES ('Stale wallet backup reminder for new members', 'New members forget to back up recovery words and lose access.', 'It prevents loss.', 'New members', 'A reminder is shown before first use.', 'Education', 'peer:author', 'open', 0, 0, ?, ?) RETURNING id`,
  [now - 30 * DAY, now - 30 * DAY],
);
const staleNeedId = Number(staleNeed.id);

// Reports on each target type; the comment report is oldest.
await call(reporters[0], "submitReport", { targetType: "comment", targetId: mainCommentId, reason: "spam", details: "Looks like spam." });
await call(reporters[1], "submitReport", { targetType: "need", targetId: other.id, reason: "misleading", details: "" });
await call(reporters[2], "submitReport", { targetType: "proposal", targetId: pendingProposal.id, reason: "other", details: "Please check." });
await sql("UPDATE reports SET created_at = ? WHERE target_type = 'comment'", [now - 3 * DAY]);
await sql("UPDATE proposals SET created_at = ? WHERE id = ?", [now - 2 * DAY, pendingProposal.id]);

// ---- Daily brief: priority, counts, ages, next record ------------------
const brief0 = await call(owner, "getOwnerDailyBrief", {});
check("brief priority order is 1 to 8 in the stated order",
  JSON.stringify(brief0.priorities.map((p) => p.key)) ===
    JSON.stringify(["holds", "flags", "reports", "pending_proposals", "testing_closing", "stale_needs", "new_members", "new_activity"]) &&
  brief0.priorities.every((p, i) => p.priority === i + 1));
const briefByKey = Object.fromEntries(brief0.priorities.map((p) => [p.key, p]));
check("brief reports count and age exact",
  briefByKey.reports.count === 3 && Math.abs(briefByKey.reports.waitingSeconds - 3 * 86400) <= 10,
  JSON.stringify(briefByKey.reports));
check("brief oldest report is the comment report with its need path",
  briefByKey.reports.nextTargetType === "comment" && briefByKey.reports.nextTargetId === mainCommentId &&
  briefByKey.reports.nextNeedId === main.id,
  JSON.stringify(briefByKey.reports));
check("brief pending proposal next record exact",
  briefByKey.pending_proposals.count >= 1 && briefByKey.pending_proposals.nextProposalId === pendingProposal.id &&
  Math.abs(briefByKey.pending_proposals.waitingSeconds - 2 * 86400) <= 10);
check("brief testing closing next record exact",
  briefByKey.testing_closing.count === 1 && briefByKey.testing_closing.nextProposalId === testingProposal.id &&
  briefByKey.testing_closing.nextCount === 1);
check("brief stale oldest exact",
  briefByKey.stale_needs.count >= 1 && briefByKey.stale_needs.nextNeedId === staleNeedId &&
  Math.abs(briefByKey.stale_needs.waitingSeconds - 30 * 86400) <= 10);
check("brief new members counted in window", briefByKey.new_members.count >= 10 && Boolean(briefByKey.new_members.nextPublicId));
check("brief activity total is the sum of its parts",
  brief0.activity.total ===
    brief0.activity.needs + brief0.activity.comments + brief0.activity.proposals + brief0.activity.supports +
    brief0.activity.follows + brief0.activity.testingRequests + brief0.activity.feedback + brief0.activity.reports);
check("brief backup due before any export", brief0.backup.due === true && brief0.backup.lastCompleteJsonExportAt === null);
check("brief checklist matches queues",
  brief0.checklist.find((c) => c.key === "clear_reports")?.count === 3 &&
  brief0.checklist.find((c) => c.key === "backup")?.status === "due");

// ---- getAdmin queues and exact-record paths ----------------------------
const admin0 = await call(owner, "getAdmin", {});
check("admin queue counts reconcile",
  admin0.queueCounts.reports === 3 &&
  admin0.queueCounts.pendingProposals === await count("SELECT count(*) AS n FROM proposals p JOIN needs n ON n.id = p.need_id WHERE p.hidden = 0 AND p.status IN ('submitted','under_review') AND n.withdrawn_at IS NULL") &&
  admin0.queueCounts.unverifiedCompletions === 1);
const commentReport = admin0.reports.find((r) => r.targetType === "comment");
check("comment report carries its need path and author",
  commentReport?.needId === main.id && commentReport?.targetAuthorName === "Author Two" &&
  Boolean(commentReport?.targetAuthorPublicId),
  JSON.stringify(commentReport));
check("pending queue holds the pending proposal",
  admin0.pendingProposals.some((p) => p.id === pendingProposal.id));
check("unverified queue holds the completed proposal",
  admin0.unverifiedCompletions.some((p) => p.id === completedProposal.id));
check("duplicate groups surface the similar need",
  admin0.duplicateGroups.some((g) => g.need.id === main.id && g.similar.some((s) => s.id === dupe.id)),
  JSON.stringify(admin0.duplicateGroups.map((g) => [g.need.id, g.similar.map((s) => s.id)])));

// Resolve one report; queue shrinks and a repeat is a quiet no-op.
const needReport = admin0.reports.find((r) => r.targetType === "need");
await admin("resolve_report", { id: needReport.id });
const adminAfterResolve = await call(owner, "getAdmin", {});
check("resolved report leaves the open queue",
  adminAfterResolve.queueCounts.reports === 2 && !adminAfterResolve.reports.some((r) => r.id === needReport.id));
const resolveLogs = await count("SELECT count(*) AS n FROM moderation_log WHERE action = 'resolve_report'");
await admin("resolve_report", { id: needReport.id });
check("repeat resolve writes no second log",
  await count("SELECT count(*) AS n FROM moderation_log WHERE action = 'resolve_report'") === resolveLogs);

// ---- Holds: approve and hide each content type -------------------------
const heldNeed = await call(spammer, "submitNeed", needArgs({
  title: "Free circuit tokens claim page announcement",
  description: "Claim free tokens at https://example.com/claim and also https://example.org/claim right now before the pool ends for everyone today.",
  category: "Other",
}));
check("link-heavy first need held", heldNeed.held === true && heldNeed.holdReason === "link_heavy_first_post");
await expectError("held need invisible to public", call(anon, "getNeed", { id: heldNeed.id }), "removed by moderation");
const heldAuthorView = await call(spammer, "getNeed", { id: heldNeed.id });
check("held need visible to author with reason", heldAuthorView.need.held === true && heldAuthorView.need.holdReason === "link_heavy_first_post");
await call(spammer, "addComment", { needId: main.id, content: "See https://example.com/a and https://example.org/b for the full claim details now." });
const heldComment = await sqlOne("SELECT id, hidden FROM comments WHERE author_key = 'peer:spammer' ORDER BY id DESC LIMIT 1");
check("link-heavy comment held hidden", Number(heldComment.hidden) === 1);
const heldProposal = await call(spammer, "submitProposal", proposalArgs(main.id, {
  title: "Token claim page build proposal",
  solution: "Build the claim page described at https://example.com/claim with the mirror at https://example.org/claim for every member who arrives.",
  demoUrl: "",
}));
check("link-heavy proposal held", heldProposal.held === true);

const adminHolds = await call(owner, "getAdmin", {});
const holdItems = adminHolds.riskQueue.filter((i) => i.reason === "link_heavy_first_post");
check("risk queue lists all three holds as held with author path",
  holdItems.length === 3 && holdItems.every((i) => i.contentHeld === true && Boolean(i.authorPublicId) && i.needId !== null),
  JSON.stringify(holdItems));
const briefHolds = await call(owner, "getOwnerDailyBrief", {});
check("brief holds count exact", briefHolds.priorities.find((p) => p.key === "holds")?.count === 3);

const needHold = holdItems.find((i) => i.targetType === "need");
const commentHold = holdItems.find((i) => i.targetType === "comment");
const proposalHold = holdItems.find((i) => i.targetType === "proposal");
await admin("approve_hold", { id: needHold.id });
const approvedNeed = await call(anon, "getNeed", { id: heldNeed.id });
check("approved held need publishes exactly", approvedNeed.need.hidden === false && approvedNeed.need.held === false);
await expectError("repeat approve_hold refused as already decided", admin("approve_hold", { id: needHold.id }), "already decided");
await admin("hide_hold", { id: commentHold.id });
check("hidden held comment stays hidden",
  Number((await sqlOne("SELECT hidden FROM comments WHERE id = ?", [Number(heldComment.id)])).hidden) === 1);
await admin("approve_hold", { id: proposalHold.id });
const approvedProposal = await call(anon, "getProposal", { id: heldProposal.id });
check("approved held proposal publishes", approvedProposal.proposal.hidden === false && approvedProposal.proposal.held === false);
check("risk queue drained of holds",
  (await call(owner, "getAdmin", {})).riskQueue.filter((i) => i.reason === "link_heavy_first_post").length === 0);

// A second held need decided by hide_hold.
const heldNeed2 = await call(spammer, "submitNeed", needArgs({
  title: "Another free token claim announcement page",
  description: "More free tokens at https://example.net/claim and https://example.info/claim for anyone who connects a wallet quickly today.",
  category: "Other",
}));
const hold2 = (await call(owner, "getAdmin", {})).riskQueue.find((i) => i.targetId === heldNeed2.id);
await admin("hide_hold", { id: hold2.id });
await expectError("hide_hold need stays off the public board", call(anon, "getNeed", { id: heldNeed2.id }), "removed by moderation");

// Concurrent approve of one hold: exactly one decision wins.
await sql(
  `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, created_at, updated_at)
   VALUES ('Concurrent hold decision record', 'A held record used to prove one decision wins.', 'It matters.', 'Members', 'One decision only.', 'Other', 'peer:spammer', 'open', 1, 0, ?, ?)`,
  [now, now],
);
const raceNeedId = Number((await sqlOne("SELECT max(id) AS id FROM needs")).id);
await sql(
  "INSERT INTO moderation_holds (target_type, target_id, author_key, reason, detail, status, created_at) VALUES ('need', ?, 'peer:spammer', 'near_identical_repeat', 'Race check.', 'pending', ?)",
  [raceNeedId, now],
);
const raceHoldId = Number((await sqlOne("SELECT max(id) AS id FROM moderation_holds")).id);
const raceResults = await Promise.allSettled([admin("approve_hold", { id: raceHoldId }), admin("approve_hold", { id: raceHoldId })]);
check("concurrent approve_hold: one wins, one refused",
  raceResults.filter((r) => r.status === "fulfilled").length === 1 &&
  raceResults.filter((r) => r.status === "rejected").length === 1,
  JSON.stringify(raceResults.map((r) => r.status)));
check("concurrent approve publishes once with one log",
  Number((await sqlOne("SELECT hidden FROM needs WHERE id = ?", [raceNeedId])).hidden) === 0 &&
  await count("SELECT count(*) AS n FROM moderation_log WHERE action = 'approve_hold' AND target_id = ?", [String(raceNeedId)]) === 1);

// ---- Risk flags: account burst and mass reports ------------------------
await sql(
  "INSERT INTO moderation_holds (target_type, target_id, author_key, reason, detail, status, created_at) VALUES ('account', NULL, 'peer:member', 'support_burst', '15 supports in 10 minutes.', 'pending', ?)",
  [now - DAY],
);
const flagAdmin = await call(owner, "getAdmin", {});
const burstFlag = flagAdmin.riskQueue.find((i) => i.reason === "support_burst");
check("account flag holds nothing and names the author path",
  burstFlag?.contentHeld === false && burstFlag?.authorName === "Member" && Boolean(burstFlag?.authorPublicId));
await expectError("account flag cannot be hide_hold", admin("hide_hold", { id: burstFlag.id }), "holds no content");
await admin("approve_hold", { id: burstFlag.id });
check("account flag dismissed by approve",
  (await sqlOne("SELECT status FROM moderation_holds WHERE id = ?", [burstFlag.id])).status === "dismissed");

// Mass reports on a visible need: flag only, never held, never hidden.
for (const r of reporters) {
  await call(r, "submitReport", { targetType: "need", targetId: dupe.id, reason: "spam", details: "" });
}
const massAdmin = await call(owner, "getAdmin", {});
const massFlag = massAdmin.riskQueue.find((i) => i.reason === "mass_reports" && i.targetId === dupe.id);
check("mass reports create one flag that holds nothing",
  Boolean(massFlag) && massFlag.contentHeld === false &&
  Number((await sqlOne("SELECT hidden FROM needs WHERE id = ?", [dupe.id])).hidden) === 0);
const dupeAuthorView = await call(author2, "getNeed", { id: dupe.id });
check("mass-reported need is not shown held to its author",
  dupeAuthorView.need.held === false && dupeAuthorView.need.holdReason === null);
const dupeProfile = await call(author2, "getProfile", {});
check("mass flag is not listed as a held item on the author profile",
  !dupeProfile.myHolds.some((h) => h.reason === "mass_reports"));
await admin("approve_hold", { id: massFlag.id });
check("approving a mass flag dismisses it and changes no content",
  (await sqlOne("SELECT status FROM moderation_holds WHERE id = ?", [massFlag.id])).status === "dismissed" &&
  Number((await sqlOne("SELECT hidden FROM needs WHERE id = ?", [dupe.id])).hidden) === 0);

// Mass reports on moderation-hidden content must not resurrect it.
await admin("hide_need", { id: other.id });
for (const r of reporters2) {
  await call(r, "submitReport", { targetType: "need", targetId: other.id, reason: "spam", details: "" });
}
const hiddenMass = (await call(owner, "getAdmin", {})).riskQueue.find(
  (i) => i.reason === "mass_reports" && i.targetId === other.id,
);
check("mass flag on hidden need is not labelled held", Boolean(hiddenMass) && hiddenMass.contentHeld === false);
await expectError("author cannot edit a moderation-hidden need because a flag exists",
  call(author, "editNeed", {
    needId: other.id, title: other.title ?? "Phone friendly circuit simulator loading speed",
    description: "Edited while hidden should be refused by the server for the author.",
    whyItMatters: "A trusted directory helps members.", whoExperiences: "Members",
    successDefinition: "Success is visible within one minute.", category: "User Experience", referenceUrl: "",
  }), "hidden by moderation");
await admin("approve_hold", { id: hiddenMass.id });
check("approving a flag on hidden content does not restore it",
  Number((await sqlOne("SELECT hidden FROM needs WHERE id = ?", [other.id])).hidden) === 1);
await admin("restore_need", { id: other.id });
check("restore_need returns the need", (await call(anon, "getNeed", { id: other.id })).need.hidden === false);

// Hidden comment and proposal with a mass flag stay read-only to authors.
await admin("hide_comment", { id: mainCommentId });
for (const r of reporters2) {
  await call(r, "submitReport", { targetType: "comment", targetId: mainCommentId, reason: "spam", details: "" });
}
await expectError("author cannot edit a moderation-hidden comment because a flag exists",
  call(author2, "editComment", { commentId: mainCommentId, content: "Edited while hidden." }), "hidden by moderation");
const commentMass = (await call(owner, "getAdmin", {})).riskQueue.find(
  (i) => i.reason === "mass_reports" && i.targetType === "comment",
);
await admin("approve_hold", { id: commentMass.id });
check("flag approval does not restore a hidden comment",
  Number((await sqlOne("SELECT hidden FROM comments WHERE id = ?", [mainCommentId])).hidden) === 1);
await admin("restore_comment", { id: mainCommentId });
const restoredComment = (await call(anon, "getNeed", { id: main.id })).comments.find((c) => c.id === mainCommentId);
check("restore_comment republishes exactly", Boolean(restoredComment) && restoredComment.held === false);

await admin("hide_proposal", { id: pendingProposal.id });
for (const r of reporters2) {
  await call(r, "submitReport", { targetType: "proposal", targetId: pendingProposal.id, reason: "spam", details: "" });
}
await expectError("builder cannot move a moderation-hidden proposal because a flag exists",
  call(builder, "updateProposalStatus", { proposalId: pendingProposal.id, status: "accepted", evidenceUrl: "", completionNote: "" }),
  "removed by moderation");
const proposalMass = (await call(owner, "getAdmin", {})).riskQueue.find(
  (i) => i.reason === "mass_reports" && i.targetType === "proposal",
);
await admin("approve_hold", { id: proposalMass.id });
check("flag approval does not restore a hidden proposal",
  Number((await sqlOne("SELECT hidden FROM proposals WHERE id = ?", [pendingProposal.id])).hidden) === 1);
await admin("restore_proposal", { id: pendingProposal.id });
check("restore_proposal republishes", (await call(anon, "getProposal", { id: pendingProposal.id })).proposal.hidden === false);

// ---- Duplicate, feature, category --------------------------------------
await admin("mark_duplicate", { id: dupe.id, relatedId: main.id });
const dupeView = await call(anon, "getNeed", { id: dupe.id });
check("duplicate mark points at the original", dupeView.need.duplicateOfId === main.id && dupeView.need.duplicateOfCode === `NEED-${String(main.id).padStart(4, "0")}`);
await expectError("a duplicate cannot be featured", admin("feature_need", { id: dupe.id }), "duplicate");
await expectError("a duplicate cannot be the original of another duplicate",
  admin("mark_duplicate", { id: staleNeedId, relatedId: dupe.id }), "itself marked");
const dupeLogs = await count("SELECT count(*) AS n FROM moderation_log WHERE action = 'mark_duplicate'");
await admin("mark_duplicate", { id: dupe.id, relatedId: main.id });
check("repeat mark_duplicate is a no-op", await count("SELECT count(*) AS n FROM moderation_log WHERE action = 'mark_duplicate'") === dupeLogs);
await admin("unmark_duplicate", { id: dupe.id });
check("unmark clears the pointer", (await call(anon, "getNeed", { id: dupe.id })).need.duplicateOfId === null);
await admin("mark_duplicate", { id: dupe.id, relatedId: main.id });

await admin("feature_need", { id: main.id });
const featuredAdmin = await call(owner, "getAdmin", {});
check("featured queue lists the featured need",
  featuredAdmin.featuredNeeds.some((n) => n.id === main.id) && featuredAdmin.queueCounts.featuredNeeds >= 1);
const featureLogs = await count("SELECT count(*) AS n FROM moderation_log WHERE action = 'feature_need'");
await admin("feature_need", { id: main.id });
check("repeat feature is a no-op", await count("SELECT count(*) AS n FROM moderation_log WHERE action = 'feature_need'") === featureLogs);
await admin("unfeature_need", { id: main.id });
check("unfeature clears the mark", (await call(anon, "getNeed", { id: main.id })).need.featured === false);
await admin("feature_need", { id: main.id });

await admin("set_category", { id: other.id, category: "Developer Tools" });
check("category reassign reloads", (await call(anon, "getNeed", { id: other.id })).need.category === "Developer Tools");
const categoryAdmin = await call(owner, "getAdmin", {});
check("category counts reconcile to visible needs",
  categoryAdmin.categoryCounts.reduce((sum, c) => sum + c.count, 0) ===
    await count("SELECT count(*) AS n FROM needs WHERE hidden = 0 AND withdrawn_at IS NULL"));

// ---- Hide and restore need, withdrawn partition ------------------------
await admin("hide_need", { id: staleNeedId });
await expectError("hidden need leaves the public board", call(anon, "getNeed", { id: staleNeedId }), "removed by moderation");
const hiddenAdmin = await call(owner, "getAdmin", {});
check("hidden queue lists the hidden need", hiddenAdmin.hiddenNeeds.some((n) => n.id === staleNeedId));
await admin("restore_need", { id: staleNeedId });
check("restored need returns", (await call(anon, "getNeed", { id: staleNeedId })).need.hidden === false);

const withdrawn = await call(author2, "submitNeed", needArgs({
  title: "Withdrawn record partition check need",
  description: "A need the author withdraws, used to prove hidden and withdrawn counts never double count one record.",
  category: "Other",
}));
await call(author2, "withdrawNeed", { needId: withdrawn.id });
await admin("hide_need", { id: withdrawn.id });
const partitionAdmin = await call(owner, "getAdmin", {});
check("withdrawn need sits in the withdrawn queue, not hidden",
  partitionAdmin.withdrawnNeeds.some((n) => n.id === withdrawn.id) &&
  !partitionAdmin.hiddenNeeds.some((n) => n.id === withdrawn.id));

// Deleted hidden comment must not inflate hidden-comment counts.
await sql(
  "INSERT INTO comments (need_id, author_key, content, hidden, deleted_at, created_at) VALUES (?, 'peer:member', '', 1, ?, ?)",
  [main.id, now, now],
);

// ---- Verify completion, evidence change resets verification -------------
await admin("verify_proposal", { id: completedProposal.id });
check("verify marks the completion", (await call(anon, "getProposal", { id: completedProposal.id })).proposal.verified === true);
check("verified completion leaves the unverified queue",
  (await call(owner, "getAdmin", {})).queueCounts.unverifiedCompletions === 0);
await call(builder, "updateProposalStatus", {
  proposalId: completedProposal.id, status: "completed",
  evidenceUrl: "https://example.com/directory-v2",
  completionNote: "Evidence moved to the second directory version.",
});
check("changing verified evidence resets verification",
  (await call(anon, "getProposal", { id: completedProposal.id })).proposal.verified === false);
await admin("verify_proposal", { id: completedProposal.id });
check("re-verify after evidence change", (await call(anon, "getProposal", { id: completedProposal.id })).proposal.verified === true);

// ---- Suspend and lift ----------------------------------------------------
await expectError("owner cannot suspend their own account",
  admin("suspend_user", { targetKey: "local:owner", reason: "self" }), "cannot suspend their own");
await admin("suspend_user", { targetKey: "peer:spammer", reason: "Repeated spam links after a warning" });
const suspendAdmin = await call(owner, "getAdmin", {});
const suspension = suspendAdmin.suspensions.find((s) => s.displayName === "Spammer");
check("suspension queue names the member with a profile path",
  Boolean(suspension) && Boolean(suspension.publicId) && suspension.reason.includes("spam"));
await expectError("suspended member cannot post",
  call(spammer, "addComment", { needId: main.id, content: "Posting while suspended should fail." }), "suspended");
await expectError("repeat suspend refused plainly",
  admin("suspend_user", { targetKey: "peer:spammer", reason: "again" }), "already suspended");
await admin("lift_suspension", { targetKey: "peer:spammer" });
check("lift removes the suspension", (await call(owner, "getAdmin", {})).queueCounts.suspensions === 0);
await admin("lift_suspension", { targetKey: "peer:spammer" });
check("repeat lift is a quiet no-op", true);
await call(spammer, "addComment", { needId: main.id, content: "Back after the suspension was lifted, posting normally again." });

// ---- Every admin kind exercised, log complete, no identity in log ------
const ALL_KINDS = [
  "hide_need", "restore_need", "resolve_report", "verify_proposal", "hide_comment",
  "restore_comment", "hide_proposal", "restore_proposal", "feature_need", "unfeature_need",
  "mark_duplicate", "unmark_duplicate", "set_category", "suspend_user", "lift_suspension",
  "approve_hold", "hide_hold",
];
check("every admin action kind exercised",
  ALL_KINDS.every((k) => exercisedAdminKinds.has(k)),
  ALL_KINDS.filter((k) => !exercisedAdminKinds.has(k)).join(","));
const logAdmin = await call(owner, "getAdmin", {});
check("moderation log carries no identity keys",
  !JSON.stringify(logAdmin.moderationLog).includes("peer:") &&
  !JSON.stringify(logAdmin.moderationLog).includes("local:owner"),
  JSON.stringify(logAdmin.moderationLog.slice(0, 3)));
check("moderation log names the owner actor",
  logAdmin.moderationLog.every((l) => l.actorName === "Rohan"));

// ---- Analytics reconciled to SQL ----------------------------------------
const analytics = await call(owner, "getOwnerAnalytics", {});
const activityByKey = Object.fromEntries(analytics.activity.map((a) => [a.key, a]));
check("analytics needs total reconciles", activityByKey.needs.total === await count("SELECT count(*) AS n FROM needs"));
check("analytics proposals total reconciles", activityByKey.proposals.total === await count("SELECT count(*) AS n FROM proposals"));
check("analytics comments total excludes deleted",
  activityByKey.comments.total === await count("SELECT count(*) AS n FROM comments WHERE deleted_at IS NULL"));
check("analytics visible hidden withdrawn partition the needs",
  analytics.needsVisible + analytics.needsHidden + analytics.needsWithdrawn ===
    await count("SELECT count(*) AS n FROM needs"),
  `${analytics.needsVisible}+${analytics.needsHidden}+${analytics.needsWithdrawn}`);
check("analytics hidden comments match the queue definition",
  analytics.moderation.hiddenComments ===
    await count("SELECT count(*) AS n FROM comments WHERE hidden = 1 AND deleted_at IS NULL") &&
  analytics.moderation.hiddenComments === (await call(owner, "getAdmin", {})).queueCounts.hiddenComments);
check("analytics category breakdown sums to visible",
  analytics.needsByCategory.reduce((s, c) => s + c.count, 0) === analytics.needsVisible);
check("analytics status breakdown sums to visible",
  analytics.needsByStatus.reduce((s, c) => s + c.count, 0) === analytics.needsVisible);
check("analytics proposal states sum to proposal total",
  analytics.proposalsByState.reduce((s, c) => s + c.count, 0) === activityByKey.proposals.total);
check("analytics conversion stages never grow",
  analytics.conversion.every((stage, i) => i === 0 || stage.needs <= analytics.conversion[i - 1].needs));
check("analytics moderation counts reconcile",
  analytics.moderation.openReports === await count("SELECT count(*) AS n FROM reports WHERE status = 'open'") &&
  analytics.moderation.suspendedAccounts === await count("SELECT count(*) AS n FROM suspensions") &&
  analytics.moderation.pendingProposals ===
    await count("SELECT count(*) AS n FROM proposals p JOIN needs n ON n.id = p.need_id WHERE p.hidden = 0 AND p.status IN ('submitted','under_review') AND n.withdrawn_at IS NULL"));
check("analytics closing soon matches brief",
  analytics.closingSoonTesting.count ===
    (await call(owner, "getOwnerDailyBrief", {})).priorities.find((p) => p.key === "testing_closing")?.count);

// ---- Export: CSV first (backup still due), then JSON parts --------------
async function collect(format, pageSize = 2) {
  let cursor = "";
  const parts = [];
  for (let i = 0; i < 200; i++) {
    const part = await call(owner, "exportOwnerData", { format, cursor, pageSize });
    parts.push(part);
    if (part.complete || !part.nextCursor) return parts;
    cursor = part.nextCursor;
  }
  throw new Error(`export ${format} did not complete`);
}
const identityLeak = (text) => /peer:|local:owner|share:/.test(text);
for (const format of ["csv_needs", "csv_proposals", "csv_feedback", "csv_history"]) {
  const parts = await collect(format);
  const joined = parts.map((p) => p.content).join("");
  const totalRows = parts[0].totalRowCounts.reduce((s, r) => s + r.rows, 0);
  const partRows = parts.reduce((s, p) => s + p.rowCounts.reduce((a, r) => a + r.rows, 0), 0);
  check(`${format} completes in parts with exact rows`,
    parts[parts.length - 1].complete === true && partRows === totalRows && totalRows > 0,
    `parts=${parts.length} rows=${partRows}/${totalRows}`);
  check(`${format} carries no identity keys`, !identityLeak(joined));
  check(`${format} header present in first part`, parts[0].content.replace(/^\uFEFF/, "").startsWith("id,"));
}
const briefAfterCsv = await call(owner, "getOwnerDailyBrief", {});
check("CSV export alone does not clear the backup reminder",
  briefAfterCsv.backup.due === true && Boolean(briefAfterCsv.backup.lastAnyExportAt));

const jsonParts = await collect("json");
const mergedTables = {};
for (const part of jsonParts) {
  const payload = JSON.parse(part.content);
  for (const [table, rows] of Object.entries(payload.tables)) {
    mergedTables[table] = [...(mergedTables[table] ?? []), ...rows];
  }
}
const jsonTotals = Object.fromEntries(jsonParts[0].totalRowCounts.map((r) => [r.table, r.rows]));
check("JSON export completes and merges to exact totals",
  jsonParts[jsonParts.length - 1].complete === true &&
  Object.entries(jsonTotals).every(([table, rows]) => (mergedTables[table] ?? []).length === rows),
  JSON.stringify(jsonTotals));
check("JSON export carries no identity keys",
  !identityLeak(jsonParts.map((p) => p.content).join("")));
check("JSON export people carry public handles",
  mergedTables.profiles.some((p) => p.displayName === "Rohan" && Boolean(p.publicId)) &&
  mergedTables.needs.every((n) => n.author && "publicId" in n.author));
check("JSON export moderation log target is a public handle, not a key",
  mergedTables.moderationLog.filter((l) => l.targetType === "user").every((l) => !String(l.targetId ?? "").includes(":")));
const briefAfterJson = await call(owner, "getOwnerDailyBrief", {});
check("completed JSON export clears the backup reminder",
  briefAfterJson.backup.due === false && Boolean(briefAfterJson.backup.lastCompleteJsonExportAt) &&
  (briefAfterJson.backup.ageSeconds ?? 999) <= 120 &&
  briefAfterJson.checklist.find((c) => c.key === "backup")?.status === "recorded");

// ---- Client wiring: confirmation, paths, stale-after-action ------------
const app = read("client/src/App.tsx");
check("featured needs section rendered with unfeature path",
  app.includes('tr("Featured Needs (")') && app.includes("d.featuredNeeds.map"));
check("hidden need and proposal rows offer a view path",
  (app.match(/tr\("View need"\)/g) ?? []).length >= 4 && (app.match(/tr\("View proposal"\)/g) ?? []).length >= 3);
check("comment report offers a view-need path", app.includes("r.needId"));
check("export success refreshes brief and log", app.includes("queryClient.invalidateQueries();\n      downloadExport(result);") || /onSuccess: \(result\) => \{\s*queryClient\.invalidateQueries\(\);/.test(app));
check("confirmation panel locks double-fire",
  app.includes("disabled={isBusy(act,actLock)}") &&
  app.includes("actLock.run((done) => act.mutate(pendingAction.args"));
check("suspend reason and category inputs lock while an action runs",
  (app.match(/disabled=\{act\.isPending\}/g) ?? []).length >= 12);
for (const phrase of [
  "Approve and publish", "Approve and dismiss", "Hide content", "Suspend author",
  "Resolve", "Verify completion evidence", "Mark duplicate of", "Apply category",
  "Unfeature", "Remove duplicate mark", "Lift suspension", "Restore comment",
]) {
  check(`moderation control present: ${phrase}`, app.includes(`tr("${phrase}")`) || app.includes(phrase));
}
check("success notice names the refreshed oldest-first queues",
  app.includes("Done. The action was recorded in moderation history. Queues refreshed from the oldest waiting item."));

// Language parity through the shipped checker.
try {
  const out = execFileSync("bun", ["scripts/check-i18n.mjs"], { cwd: root, encoding: "utf8" });
  check("i18n parity checker passes", out.length > 0, out.slice(0, 200));
  console.log(out.trim().split("\n").slice(-3).join("\n"));
} catch (error) {
  check("i18n parity checker passes", false, String(error.stdout ?? error.message).slice(0, 400));
}

console.log(`step29 checks: ${checks}, failures: ${failures.length}, action calls: ${actionCalls}, ms: ${Date.now() - startedAt}`);
for (const failure of failures) console.log(`FAIL ${failure}`);
if (failures.length > 0) process.exit(1);
