// Step 21 sandbox verification only. This script creates an isolated
// in-memory database from the shipped migrations and calls the built server
// actions with test identities. It never opens the live app.db and its rows
// never ship. Build first so server/dist/actions.js is current.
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
const ownerViewer = { source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true };
const anon = ctx(undefined);
const owner = ctx(ownerViewer);
const author = ctx(peer("author", "Author"));
const builder = ctx(peer("builder", "Builder"));
const builder2 = ctx(peer("builder2", "Builder Two"));
const tester = ctx(peer("tester", "Tester"));
const reporter = ctx(peer("reporter", "Reporter"));
const reporter2 = ctx(peer("reporter2", "Reporter Two"));
const matchedTester = ctx(peer("matched-tester", "Matched Tester"));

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
  const row = await sqlOne(sql, args);
  return Number(row.n ?? 0);
}
const needArgs = (overrides = {}) => ({
  title: "电路生态项目目录需要可信发现入口 Circuit directory discovery",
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

// Signed-out writes and cold start.
const emptyHome = await call(anon, "getHome");
check("cold home honest zeros", emptyHome.counts.totalNeeds === 0 && emptyHome.counts.building === 0 && emptyHome.counts.testing === 0 && emptyHome.counts.completed === 0);
await expectError("signed-out submit refused", call(anon, "submitNeed", needArgs()), "signed in");
await expectError("signed-out profile save refused", call(anon, "updateProfile", { displayName: "Visitor", bio: "" }), "signed in");
await expectError("signed-out availability refused", call(anon, "updateAvailability", { openToBuild: true, openToTest: false, categories: [], skillsText: "", availabilityNote: "" }), "signed in");

// Long profile text and opt-in tester.
const longName = "电路生态测试者".repeat(7) + "🧪".repeat(4);
const longBio = "真实测试记录与中文说明。".repeat(24).slice(0, 300);
await call(tester, "updateProfile", { displayName: longName.slice(0, 60), bio: longBio });
await call(tester, "updateAvailability", { openToBuild: false, openToTest: true, categories: ["Circuit Ecosystem"], skillsText: "手机测试与中文界面检查", availabilityNote: "每周可以测试真实产品" });
await call(matchedTester, "updateProfile", { displayName: "Matched Tester", bio: "Opted in for category alerts." });
await call(matchedTester, "updateAvailability", { openToBuild: false, openToTest: true, categories: ["Circuit Ecosystem"], skillsText: "Category testing", availabilityNote: "Available" });
await call(builder, "updateProfile", { displayName: "Builder 构建者 With A Long Public Name For Layout", bio: "Builds public tools." });
const people = await call(anon, "listPeople", { role: "tester", category: "Circuit Ecosystem", search: "电路", page: 99, pageSize: 20 });
check("people Chinese search and page clamp", people.total === 2 && people.page === 1 && people.people.some((p) => p.displayName.length > 20));
const peopleWildcard = await call(anon, "listPeople", { role: "all", category: "All", search: "%_%", page: 1, pageSize: 20 });
check("people wildcard matches nobody", peopleWildcard.total === 0);

// Main need, search, similar.
const submitted = await call(author, "submitNeed", needArgs());
const needId = submitted.id;
check("need submitted visible", submitted.held === false && submitted.code === "NEED-0001");
for (const [label, search] of [["Chinese category", "电路生态"], ["mixed typo punctuation", "电路 directori!!!"], ["single Chinese character", "电"], ["code", "NEED-0001"]]) {
  const found = await call(anon, "listNeeds", { search, filter: "latest", category: "All", page: 99, pageSize: 20 });
  check(`search ${label}`, found.total >= 1 && found.needs.some((n) => n.id === needId) && found.page === 1, JSON.stringify(found.needs.map((n) => n.id)));
}
const wildcard = await call(anon, "listNeeds", { search: "%_%", filter: "latest", category: "All", page: 1, pageSize: 20 });
check("need wildcard does not dump board", wildcard.total === 0);
const similar = await call(author, "findSimilar", {
  title: "电路生态项目目录需要可信的发现入口",
  description: needArgs().description, whyItMatters: needArgs().whyItMatters,
  whoExperiences: needArgs().whoExperiences, successDefinition: needArgs().successDefinition,
  category: "Circuit Ecosystem",
});
check("Chinese similar detection", similar.similar.some((n) => n.id === needId), JSON.stringify(similar.similar));

// Support and follow races / idempotence.
const supportResults = await Promise.allSettled(Array.from({ length: 5 }, () => call(tester, "toggleSupport", { needId, supported: true })));
check("concurrent desired support all settle", supportResults.every((r) => r.status === "fulfilled"), JSON.stringify(supportResults.map((r) => r.status)));
check("support stored once", await sqlCount("SELECT COUNT(*) n FROM supports WHERE need_id=? AND user_key='peer:tester'", [needId]) === 1);
check("first support timeline once", await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE need_id=? AND actor_key='peer:tester' AND event_type='community_support'", [needId]) === 1);
const supportAgain = await call(tester, "toggleSupport", { needId, supported: true });
check("support repeat idempotent", supportAgain.supported && supportAgain.supporterCount === 1);
const followResults = await Promise.allSettled(Array.from({ length: 5 }, () => call(tester, "setFollow", { needId, following: true })));
check("concurrent desired follow all settle", followResults.every((r) => r.status === "fulfilled"), JSON.stringify(followResults.map((r) => r.status === "rejected" ? String(r.reason?.message ?? r.reason) : r.status)));
check("follow stored once active", await sqlCount("SELECT COUNT(*) n FROM follows WHERE need_id=? AND user_key='peer:tester' AND active=1", [needId]) === 1);

// Comment notification duplication and ordering.
await call(builder, "addComment", { needId, content: "I can build the first public directory record and keep its evidence visible." });
await call(builder2, "addComment", { needId, content: "A second builder view: status freshness matters as much as search." });
const comment = await sqlOne("SELECT id FROM comments WHERE need_id=? AND author_key='peer:builder' ORDER BY id LIMIT 1", [needId]);
const comment2 = await sqlOne("SELECT id FROM comments WHERE need_id=? AND author_key='peer:builder2' ORDER BY id LIMIT 1", [needId]);
let notifications = await call(tester, "listNotifications", { page: 99, pageSize: 20, unreadOnly: false });
const commentNotices = notifications.notifications.filter((n) => n.type === "comment");
check("comment notifications one each", commentNotices.length === 2, JSON.stringify(commentNotices.map((n) => n.id)));
check("notifications newest first and page clamp", notifications.page === 1 && notifications.notifications.every((n, i, a) => i === 0 || a[i - 1].id > n.id));
check("comment ids distinct", comment.id !== comment2.id);

// Concurrent comment edit: one wins, one stale.
const commentEdits = await Promise.allSettled([
  call(builder, "editComment", { commentId: comment.id, content: "Edited once with a clearer public evidence plan for the directory." }),
  call(builder, "editComment", { commentId: comment.id, content: "Edited twice with a different plan that must not overwrite silently." }),
]);
check("concurrent comment edit one wins", commentEdits.filter((r) => r.status === "fulfilled").length === 1 && commentEdits.filter((r) => r.status === "rejected").length === 1, JSON.stringify(commentEdits.map((r) => r.status)));

// Proposals, status no-op/evidence/race, milestone desired state.
const proposal = await call(builder, "submitProposal", proposalArgs(needId));
const proposal2 = await call(builder2, "submitProposal", proposalArgs(needId, { title: "Community maintained project atlas with status checks" }));
const timelineBeforeNoop = await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=?", [proposal.id]);
await call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "submitted", evidenceUrl: "https://example.com/directory", completionNote: "" });
check("unchanged proposal status adds no history", await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=?", [proposal.id]) === timelineBeforeNoop);
await call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "submitted", evidenceUrl: "https://example.com/directory-v2", completionNote: "" });
check("evidence-only update history", await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=? AND event_type='proposal_evidence_updated'", [proposal.id]) === 1);
const statusRace = await Promise.allSettled([
  call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "accepted", evidenceUrl: "https://example.com/directory-v2", completionNote: "" }),
  call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "under_review", evidenceUrl: "https://example.com/directory-v2", completionNote: "" }),
]);
check("concurrent proposal status one wins", statusRace.filter((r) => r.status === "fulfilled").length === 1, JSON.stringify(statusRace.map((r) => r.status === "rejected" ? String(r.reason?.message ?? r.reason) : r.status)));
let workspace = await call(builder, "getProposal", { id: proposal.id });
if (workspace.proposal.status === "under_review") {
  await call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "accepted", evidenceUrl: "https://example.com/directory-v2", completionNote: "" });
}
await call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "in_progress", evidenceUrl: "https://example.com/directory-v2", completionNote: "" });
await call(builder, "addMilestone", { proposalId: proposal.id, title: "Publish searchable project records" });
const milestone = await sqlOne("SELECT id FROM milestones WHERE proposal_id=? ORDER BY id LIMIT 1", [proposal.id]);
const milestoneResults = await Promise.allSettled(Array.from({ length: 4 }, () => call(builder, "toggleMilestone", { milestoneId: milestone.id, done: true })));
check("concurrent milestone desired state", milestoneResults.every((r) => r.status === "fulfilled"));
check("milestone completion timeline once", await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=? AND event_type='milestone_completed'", [proposal.id]) === 1);

// Complete second proposal, then testing on first must not unsolve need.
await call(builder2, "updateProposalStatus", { proposalId: proposal2.id, status: "accepted", evidenceUrl: "https://example.com/atlas", completionNote: "" });
await call(builder2, "updateProposalStatus", { proposalId: proposal2.id, status: "in_progress", evidenceUrl: "https://example.com/atlas", completionNote: "" });
await call(builder2, "updateProposalStatus", { proposalId: proposal2.id, status: "completed", evidenceUrl: "https://example.com/atlas", completionNote: "Delivered a public atlas with checked project status records." });
let detail = await call(anon, "getNeed", { id: needId });
check("need solved by completed proposal", detail.need.status === "solved", detail.need.status);

const testingArgs = {
  proposalId: proposal.id,
  productName: "电路生态目录测试版 Circuit Directory Test Build With A Long Product Name",
  whatToTest: "Search for an active project and check whether its status and evidence are clear.",
  whoCanTest: "Phone and desktop community members",
  instructions: "Open the demo, search in English and Chinese, then report what worked and what failed.",
  limitations: "Only the first public records are included in this test build.",
  demoUrl: "https://example.com/directory-v2",
  deadline: "2027-01-15T12:00:00+08:00",
  testerTarget: 3,
};
await expectError("naive deadline rejected", call(builder, "createTestingRequest", { ...testingArgs, deadline: "2027-01-15T12:00" }), "must include a timezone");
const testing = await call(builder, "createTestingRequest", testingArgs);
detail = await call(anon, "getNeed", { id: needId });
check("testing another proposal keeps solved need", detail.need.status === "solved", detail.need.status);
notifications = await call(matchedTester, "listNotifications", { page: 1, pageSize: 50, unreadOnly: false });
const matched = notifications.notifications.filter((n) => n.type === "testing_match");
check("matched tester alert exactly once", matched.length === 1, JSON.stringify(matched));
check("matched alert complete body", matched[0]?.body.includes("2027-01-15T04:00:00.000Z") && matched[0]?.body.includes("3 tester responses") && matched[0]?.body.includes("Open to test"), matched[0]?.body);
const testingList = await call(anon, "listTesting", { filter: "all", category: "All", page: 99, pageSize: 20 });
check("testing list counts and clamp", testingList.total === 1 && testingList.page === 1 && testingList.counts.open === 1 && testingList.counts.all === 1);

// Feedback duplicate race.
const feedbackRace = await Promise.allSettled([
  call(tester, "submitFeedback", feedbackArgs(testing.id)),
  call(tester, "submitFeedback", feedbackArgs(testing.id, { whatWorked: "The Chinese search found the project without extra steps." })),
]);
check("concurrent feedback one wins", feedbackRace.filter((r) => r.status === "fulfilled").length === 1 && feedbackRace.filter((r) => r.status === "rejected").length === 1, JSON.stringify(feedbackRace.map((r) => r.status === "rejected" ? String(r.reason?.message ?? r.reason) : r.status)));
check("feedback stored once", await sqlCount("SELECT COUNT(*) n FROM feedback WHERE testing_request_id=? AND author_key='peer:tester'", [testing.id]) === 1);

// Report duplicate race.
const reportRace = await Promise.allSettled([
  call(reporter, "submitReport", { targetType: "comment", targetId: comment2.id, reason: "other", details: "Please check this comment." }),
  call(reporter, "submitReport", { targetType: "comment", targetId: comment2.id, reason: "other", details: "Duplicate report attempt." }),
]);
check("concurrent open report one wins", reportRace.filter((r) => r.status === "fulfilled").length === 1 && reportRace.filter((r) => r.status === "rejected").length === 1, JSON.stringify(reportRace.map((r) => r.status === "rejected" ? String(r.reason?.message ?? r.reason) : r.status)));
check("open report stored once", await sqlCount("SELECT COUNT(*) n FROM reports WHERE target_type='comment' AND target_id=? AND reporter_key='peer:reporter' AND status='open'", [comment2.id]) === 1);
await call(reporter2, "submitReport", { targetType: "need", targetId: needId, reason: "other", details: "Older queue ordering check." });
await client.execute({ sql: "UPDATE reports SET created_at = created_at - 86400000 WHERE reporter_key='peer:reporter2'", args: [] });
let admin = await call(owner, "getAdmin");
check("admin queue counts exact", admin.queueCounts.reports === 2 && admin.reports.length === 2, JSON.stringify(admin.queueCounts));
check("admin reports oldest first", admin.reports[0]?.targetType === "need" && admin.reports[1]?.targetType === "comment", JSON.stringify(admin.reports.map((r) => [r.targetType, r.reporterName, r.createdAt])));
const reportId = admin.reports.find((r) => r.targetType === "comment")?.id;
await call(owner, "adminAction", { kind: "resolve_report", id: reportId, relatedId: 0, targetKey: "", reason: "" });
const logAfterResolve = await sqlCount("SELECT COUNT(*) n FROM moderation_log WHERE action='resolve_report' AND target_id=?", [String(reportId)]);
await call(owner, "adminAction", { kind: "resolve_report", id: reportId, relatedId: 0, targetKey: "", reason: "" });
check("resolve report repeat no duplicate log", await sqlCount("SELECT COUNT(*) n FROM moderation_log WHERE action='resolve_report' AND target_id=?", [String(reportId)]) === logAfterResolve);

// Closing the last open request returns proposal to in progress; reopening returns it to testing.
await call(builder, "manageTestingRequest", { testingRequestId: testing.id, action: "close", deadline: "" });
workspace = await call(builder, "getProposal", { id: proposal.id });
check("close last testing returns proposal to in progress", workspace.proposal.status === "in_progress", workspace.proposal.status);
await call(builder, "manageTestingRequest", { testingRequestId: testing.id, action: "extend", deadline: "2027-01-20T12:00:00+08:00" });
workspace = await call(builder, "getProposal", { id: proposal.id });
check("reopen testing returns proposal to testing", workspace.proposal.status === "testing", workspace.proposal.status);

// Expiry, reopen, close, feedback after completion.
const past = Date.now() - 60_000;
await client.execute({ sql: "UPDATE testing_requests SET deadline_at=?, deadline=? WHERE id=?", args: [past, new Date(past).toISOString(), testing.id] });
const lateTester = ctx(peer("late-tester", "Late Tester"));
await expectError("expired feedback closed-at instant", call(lateTester, "submitFeedback", feedbackArgs(testing.id)), `closed at ${new Date(past).toISOString()}`);
const reopened = await call(builder, "manageTestingRequest", { testingRequestId: testing.id, action: "extend", deadline: "2027-02-01T09:30:00+06:00" });
check("expired testing reopened with timezone instant", reopened.status === "open" && reopened.deadline === "2027-02-01T03:30:00.000Z", JSON.stringify(reopened));
await call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "completed", evidenceUrl: "https://example.com/directory-v2", completionNote: "Delivered the directory with public evidence and status history." });
await expectError("feedback after proposal completion refused", call(lateTester, "submitFeedback", feedbackArgs(testing.id)), "proposal was completed");
// Step 35: completion itself closed the open request, so a manual close
// afterwards is an honest already-closed refusal, never a second close.
await expectError("testing already closed by completion",
  call(builder, "manageTestingRequest", { testingRequestId: testing.id, action: "close", deadline: "" }), "already closed");
workspace = await call(builder, "getProposal", { id: proposal.id });
check("closing request never uncompletes proposal", workspace.proposal.status === "completed", workspace.proposal.status);

// Solutions builder-name search and wildcard.
const solutions = await call(anon, "listSolutions", { search: "构建者", page: 99, pageSize: 20 });
check("solution builder name search", solutions.total >= 1 && solutions.page === 1 && solutions.solutions.some((p) => p.id === proposal.id), JSON.stringify(solutions.solutions.map((p) => p.builderName)));
const solutionWildcard = await call(anon, "listSolutions", { search: "%_\\", page: 1, pageSize: 20 });
check("solution wildcard matches nobody", solutionWildcard.total === 0);

// Screenshot edge cases.
const png1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
function pngWithSize(width, height) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, "ascii"); data.copy(out, 8);
    return out;
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk("IHDR", ihdr), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}
const shotAuthor = ctx(peer("shot-author", "Shot Author"));
const shotNeed = await call(shotAuthor, "submitNeed", needArgs({
  title: "Screenshot evidence should stay readable on small phones",
  description: "Members attach screenshots to explain a problem, but the evidence must remain readable and safe when the need is opened on a small phone.",
  category: "User Experience",
  screenshot: { dataBase64: png1x1, mimeType: "image/png" },
}));
check("valid screenshot stored as blob", blobs.size === 1 && shotNeed.id > needId);
await expectError("screenshot wrong mime refused", call(ctx(peer("shot-wrong", "Shot Wrong")), "submitNeed", needArgs({ title: "Wrong screenshot type should be refused clearly", screenshot: { dataBase64: png1x1, mimeType: "image/jpeg" } })), "does not match");
await expectError("screenshot damaged refused", call(ctx(peer("shot-damaged", "Shot Damaged")), "submitNeed", needArgs({ title: "Damaged screenshot should be refused clearly", screenshot: { dataBase64: Buffer.from("not an image").toString("base64"), mimeType: "image/png" } })), "not a real");
await expectError("screenshot dimensions refused", call(ctx(peer("shot-huge", "Shot Huge")), "submitNeed", needArgs({ title: "Huge screenshot dimensions should be refused", screenshot: { dataBase64: pngWithSize(8001, 10), mimeType: "image/png" } })), "dimensions are too large");
const oversized = Buffer.alloc(2_100_000, 1).toString("base64");
await expectError("screenshot oversized refused", call(ctx(peer("shot-large", "Shot Large")), "submitNeed", needArgs({ title: "Oversized screenshot should be refused clearly", screenshot: { dataBase64: oversized, mimeType: "image/png" } })), "too large");

// Concurrent need and proposal edits.
const editBase = needArgs({ title: "Concurrent need edit must keep one clear winner" });
const editAuthor = ctx(peer("edit-author", "Edit Author"));
const editNeed = await call(editAuthor, "submitNeed", editBase);
const needEdits = await Promise.allSettled([
  call(editAuthor, "editNeed", { needId: editNeed.id, ...editBase, title: "Concurrent need edit winner alpha stays visible", screenshotAction: "keep" }),
  call(editAuthor, "editNeed", { needId: editNeed.id, ...editBase, title: "Concurrent need edit winner beta stays visible", screenshotAction: "keep" }),
]);
check("concurrent need edit one wins", needEdits.filter((r) => r.status === "fulfilled").length === 1 && needEdits.filter((r) => r.status === "rejected").length === 1, JSON.stringify(needEdits.map((r) => r.status === "rejected" ? String(r.reason?.message ?? r.reason) : r.status)));
const proposalEdits = await Promise.allSettled([
  call(builder, "editProposal", { proposalId: proposal2.id, ...proposalArgs(needId, { title: "Completed atlas edit alpha should not silently win" }) }),
  call(builder, "editProposal", { proposalId: proposal2.id, ...proposalArgs(needId, { title: "Completed atlas edit beta should not silently win" }) }),
]);
check("completed proposal edits refused", proposalEdits.every((r) => r.status === "rejected"));

// Admin no-op actions on separate need.
await call(owner, "adminAction", { kind: "feature_need", id: shotNeed.id, relatedId: 0, targetKey: "", reason: "" });
const featureLogs = await sqlCount("SELECT COUNT(*) n FROM moderation_log WHERE action='feature_need' AND target_id=?", [String(shotNeed.id)]);
await call(owner, "adminAction", { kind: "feature_need", id: shotNeed.id, relatedId: 0, targetKey: "", reason: "" });
check("feature repeat no duplicate log", await sqlCount("SELECT COUNT(*) n FROM moderation_log WHERE action='feature_need' AND target_id=?", [String(shotNeed.id)]) === featureLogs);
await call(owner, "adminAction", { kind: "set_category", id: shotNeed.id, relatedId: 0, targetKey: "", category: "User Experience", reason: "" });
check("same category no log", await sqlCount("SELECT COUNT(*) n FROM moderation_log WHERE action='set_category' AND target_id=?", [String(shotNeed.id)]) === 0);
await call(owner, "adminAction", { kind: "hide_need", id: shotNeed.id, relatedId: 0, targetKey: "", reason: "" });
const hideLogs = await sqlCount("SELECT COUNT(*) n FROM moderation_log WHERE action='hide_need' AND target_id=?", [String(shotNeed.id)]);
await call(owner, "adminAction", { kind: "hide_need", id: shotNeed.id, relatedId: 0, targetKey: "", reason: "" });
check("hide repeat no duplicate log", await sqlCount("SELECT COUNT(*) n FROM moderation_log WHERE action='hide_need' AND target_id=?", [String(shotNeed.id)]) === hideLogs);
await call(owner, "adminAction", { kind: "restore_need", id: shotNeed.id, relatedId: 0, targetKey: "", reason: "" });

// Exports report truncation honestly.
const ownerExport = await call(owner, "exportOwnerData", { format: "json" });
check("owner export truncation field", Array.isArray(ownerExport.truncatedTables) && ownerExport.truncatedTables.length === 0 && JSON.parse(ownerExport.content).truncatedTables.length === 0);
const memberExport = await call(tester, "exportMyData");
check("member export truncation field", Array.isArray(memberExport.truncatedTables) && memberExport.truncatedTables.length === 0);

// Direct sandbox volume: search truncation, pagination, truncation flags.
const now = Date.now();
const insertNeed = async (i, token = "volumeprobe") => {
  await client.execute({
    sql: `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, created_at, updated_at)
          VALUES (?, ?, 'Why this volume record matters for pagination checks.', 'Sandbox members', 'The list remains correct at volume.', 'Other', 'peer:volume', 'open', 0, 0, ?, ?)`,
    args: [`${token} record ${i}`, `${token} description ${i} with enough text for a realistic sandbox record.`, now - i, now - i],
  });
};
const volumeStart = performance.now();
await client.execute("BEGIN");
try {
  for (let i = 0; i < 5100; i++) await insertNeed(i);
  await client.execute("COMMIT");
} catch (error) { await client.execute("ROLLBACK"); throw error; }
const volumeInsertMs = Math.round(performance.now() - volumeStart);
const searchStart = performance.now();
const volumeSearch = await call(anon, "listNeeds", { search: "volumeprobe", filter: "latest", category: "All", page: 999, pageSize: 20 });
const volumeSearchMs = Math.round(performance.now() - searchStart);
// Step 22 replaced the bounded relevance scan with the inverted index, so
// this volume search is exact now: all 5,100 matches, no truncation flag.
check("search exact at volume after Step 22 index", volumeSearch.searchTruncated === false && volumeSearch.total === 5100 && volumeSearch.page === 255, JSON.stringify({ total: volumeSearch.total, page: volumeSearch.page, truncated: volumeSearch.searchTruncated }));
const latestStart = performance.now();
const latest = await call(anon, "listNeeds", { search: "", filter: "latest", category: "All", page: 999, pageSize: 20 });
const latestMs = Math.round(performance.now() - latestStart);
check("latest pagination clamps at volume", latest.total >= 5100 && latest.page === Math.ceil(latest.total / 20) && latest.needs.length > 0, JSON.stringify({ total: latest.total, page: latest.page }));

// Detail/workspace/compare truncation with direct rows on main need/proposal.
await client.execute("BEGIN");
try {
  for (let i = 0; i < 205; i++) {
    if (i < 105) await client.execute({ sql: "INSERT INTO comments (need_id, author_key, content, hidden, created_at) VALUES (?, ?, ?, 0, ?)", args: [needId, `peer:volume-comment-${i}`, `Volume comment ${i}`, now + i] });
    await client.execute({ sql: "INSERT INTO timeline_events (need_id, proposal_id, event_type, description, actor_key, created_at) VALUES (?, NULL, 'volume_check', ?, 'peer:volume', ?)", args: [needId, `Volume history ${i}`, now + i] });
    if (i < 105) await client.execute({ sql: "INSERT INTO milestones (proposal_id, title, done, created_at) VALUES (?, ?, 0, ?)", args: [proposal.id, `Volume milestone ${i}`, now + i] });
  }
  for (let i = 0; i < 55; i++) {
    await client.execute({ sql: "INSERT INTO proposals (need_id, builder_key, title, solution, what_will_be_built, technical_approach, timeline, limitations, status, hidden, verified, created_at, updated_at) VALUES (?, ?, ?, 'Volume solution text for truncation checking.', 'Volume scope', 'Volume approach', 'One week', 'Sandbox only', 'submitted', 0, 0, ?, ?)", args: [needId, `peer:volume-builder-${i}`, `Volume proposal ${i}`, now + i, now + i] });
    await client.execute({ sql: "INSERT INTO progress_updates (proposal_id, author_key, content, created_at) VALUES (?, 'peer:builder', ?, ?)", args: [proposal.id, `Volume progress ${i}`, now + i] });
  }
  for (let i = 0; i < 25; i++) {
    await client.execute({ sql: "INSERT INTO testing_requests (proposal_id, product_name, what_to_test, who_can_test, instructions, limitations, demo_url, status, created_at) VALUES (?, ?, 'Volume testing request', 'Sandbox testers', 'Open the sandbox demo and check it.', 'Sandbox only', 'https://example.com/volume', 'closed', ?)", args: [proposal.id, `Volume product ${i}`, now + i] });
  }
  await client.execute("COMMIT");
} catch (error) { await client.execute("ROLLBACK"); throw error; }
detail = await call(anon, "getNeed", { id: needId });
check("need detail truncation flags", detail.truncation.comments && detail.truncation.proposals && detail.truncation.timeline && detail.comments.length === 100 && detail.proposals.length === 50 && detail.timeline.length === 200, JSON.stringify(detail.truncation));
workspace = await call(builder, "getProposal", { id: proposal.id });
check("workspace truncation flags", workspace.truncation.milestones && workspace.truncation.updates && workspace.truncation.testing && workspace.milestones.length === 100 && workspace.updates.length === 50 && workspace.testing.length === 20, JSON.stringify(workspace.truncation));
const compare = await call(anon, "compareProposals", { needId });
const comparedMain = compare.proposals.find((p) => p.id === proposal.id);
check("compare milestone truncation exact", compare.truncated === true && comparedMain?.milestonesTruncated === true && comparedMain.milestonesTotal >= 106 && comparedMain.milestones.length === 50, JSON.stringify(comparedMain && { total: comparedMain.milestonesTotal, shown: comparedMain.milestones.length, truncated: comparedMain.milestonesTruncated }));

const timed = async (label, promise) => { const start = performance.now(); const value = await promise; return [label, Math.round(performance.now() - start), value]; };
const [homeLabel, homeMs, homeAtVolume] = await timed("home", call(anon, "getHome"));
const [trendingLabel, trendingMs, trendingAtVolume] = await timed("trending", call(anon, "listNeeds", { search: "", filter: "trending", category: "All", page: 1, pageSize: 20 }));
const [adminLabel, adminMs, adminAtVolume] = await timed("admin", call(owner, "getAdmin"));
const [testingLabel, testingMs, testingAtVolume] = await timed("testing", call(anon, "listTesting", { filter: "all", category: "All", page: 1, pageSize: 20 }));
check("home at volume", homeAtVolume.counts.totalNeeds >= 5100);
check("trending at volume returns bounded page", trendingAtVolume.needs.length <= 20);
check("admin at volume queue counts", adminAtVolume.queueCounts.recentNeeds >= 5100);
check("testing at volume bounded page", testingAtVolume.requests.length <= 20);
console.log(JSON.stringify({ checks, failures, timingsMs: { volumeInsertMs, volumeSearchMs, latestMs, [homeLabel]: homeMs, [trendingLabel]: trendingMs, [adminLabel]: adminMs, [testingLabel]: testingMs } }, null, 2));
if (failures.length) process.exitCode = 1;
