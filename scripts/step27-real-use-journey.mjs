// Step 27 deep real-use journey.
//
// Isolated in-memory database from the shipped migrations, built server
// actions, test identities only. It drives the full member journey end to
// end and reload-reads every record back by its identifier after each
// mutation: need with screenshot, duplicate warning, support and withdraw,
// follow, comment edit and delete, proposal in every state, comparison,
// milestone, progress, testing deadline and target, feedback summary,
// completion with evidence, solution library, share cards, notifications
// order and mark read, profile and availability, People directory, edit
// and withdraw need, report, anti-spam hold approval, moderation hide,
// restore, suspend and lift, analytics, daily brief, and owner and member
// export with continuation. It counts only actions that actually ran and
// fails if any published action was not exercised. It never opens the
// live app.db and its rows never ship. Build first.
// Run: bun scripts/step27-real-use-journey.mjs
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";

const startedAt = Date.now();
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
const anon = ctx(undefined);
const owner = ctx({ source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true });
const author = ctx(peer("author", "Author"));
const author2 = ctx(peer("author2", "Author Two"));
const builder = ctx(peer("builder", "Builder"));
const builder2 = ctx(peer("builder2", "Builder Two"));
const tester = ctx(peer("tester", "Tester"));
const tester2 = ctx(peer("tester2", "Tester Two"));
const supporter = ctx(peer("supporter", "Supporter"));
const commenter = ctx(peer("commenter", "Commenter"));
const reporter = ctx(peer("reporter", "Reporter"));
const heldAuthor = ctx(peer("held-author", "Held Author"));
const modTarget = ctx(peer("mod-target", "Mod Target"));

let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}
const exercised = new Set();
let actionCalls = 0;
async function call(c, name, args = {}) {
  const action = Actions[name];
  const parsed = action.request.parse(args);
  exercised.add(name);
  actionCalls++;
  const result = await action.handler(c, parsed);
  return action.response.parse(result);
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
async function sqlOne(sql, args = []) {
  const result = await client.execute({ sql, args });
  return result.rows[0] ?? {};
}
const png1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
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
const needById = (c, id) => call(c, "getNeed", { id });
const proposalById = (c, id) => call(c, "getProposal", { id });

// Profiles and availability first, each reload-read by public id.
await call(owner, "updateProfile", { displayName: "Rohan", bio: "Platform owner." });
await call(author, "updateProfile", { displayName: "Author", bio: "Submits real problems." });
await call(builder, "updateProfile", { displayName: "Builder", bio: "Builds public tools." });
await call(builder2, "updateProfile", { displayName: "Builder Two", bio: "Builds alternatives." });
await call(tester, "updateProfile", { displayName: "Tester", bio: "Tests on a phone." });
await call(tester2, "updateProfile", { displayName: "Tester Two", bio: "Tests on desktop." });
await call(builder, "updateAvailability", { openToBuild: true, openToTest: false, categories: ["Circuit Ecosystem"], skillsText: "Directory tools", availabilityNote: "Open to real needs." });
await call(tester, "updateAvailability", { openToBuild: false, openToTest: true, categories: ["Circuit Ecosystem"], skillsText: "Phone testing", availabilityNote: "Open to test." });
await call(tester2, "updateAvailability", { openToBuild: false, openToTest: true, categories: ["Circuit Ecosystem"], skillsText: "Desktop testing", availabilityNote: "Open to test." });
const builderProfile0 = await call(builder, "getProfile");
check("builder profile reload by identity", builderProfile0.displayName === "Builder" && builderProfile0.availability.openToBuild === true && Boolean(builderProfile0.publicId));
const builderPublic = await call(anon, "getPublicProfile", { publicId: builderProfile0.publicId });
check("builder public profile reload by public id", builderPublic.displayName === "Builder" && builderPublic.availability.openToBuild === true);
const people0 = await call(anon, "listPeople", { role: "all", category: "All", search: "", page: 1, pageSize: 20 });
check("people directory lists only opted in", people0.total === 3 && people0.people.some((p) => p.publicId === builderProfile0.publicId));
const peopleBuilders = await call(anon, "listPeople", { role: "builder", category: "Circuit Ecosystem", search: "Directory", page: 1, pageSize: 20 });
check("people builder filter and skill search", peopleBuilders.total === 1 && peopleBuilders.people[0]?.displayName === "Builder");
const peopleTesters = await call(anon, "listPeople", { role: "tester", category: "All", search: "", page: 1, pageSize: 20 });
check("people tester filter", peopleTesters.total === 2);

// Submit need with screenshot, reload by id.
const mainNeed = await call(author, "submitNeed", needArgs({
  referenceUrl: "https://example.com/directory-evidence",
  screenshot: { dataBase64: png1x1, mimeType: "image/png" },
}));
check("need with screenshot published", mainNeed.code === "NEED-0001" && mainNeed.held === false, JSON.stringify(mainNeed));
const mainDetail0 = await needById(anon, mainNeed.id);
check("need reload by id carries screenshot and reference", mainDetail0.need.id === mainNeed.id && Boolean(mainDetail0.need.screenshotUrl) && mainDetail0.need.referenceUrl === "https://example.com/directory-evidence" && blobs.size === 1);
check("need history starts with screenshot event", mainDetail0.timeline.length === 1 && mainDetail0.timeline[0]?.description.includes("screenshot"));
const home0 = await call(anon, "getHome");
check("home counts one need", home0.counts.totalNeeds === 1 && home0.recent[0]?.id === mainNeed.id);
const board0 = await call(anon, "listNeeds", { search: "电路生态", filter: "latest", category: "All", page: 1, pageSize: 20 });
check("board Chinese search finds need by id", board0.total === 1 && board0.needs[0]?.id === mainNeed.id);

// Duplicate warning before a second similar submission.
const similar = await call(author2, "findSimilar", {
  title: "Circuit directory discovery for ecosystem projects",
  description: "People cannot tell which ecosystem projects are active, so useful work stays hidden.",
  whyItMatters: "A trusted directory helps members find active projects.",
  whoExperiences: "Community members",
  successDefinition: "Find an active project within one minute.",
  category: "Circuit Ecosystem",
});
check("duplicate warning surfaces original by id", similar.similar.some((n) => n.id === mainNeed.id && n.similarity > 0 && n.sharedTerms.length > 0), JSON.stringify(similar.similar));

// Support, withdraw support, support again; follow, unfollow, follow again.
const support1 = await call(supporter, "toggleSupport", { needId: mainNeed.id, supported: true });
check("support recorded", support1.supported === true && support1.supporterCount === 1);
check("support reload count", (await needById(anon, mainNeed.id)).need.supporterCount === 1);
const supportOff = await call(supporter, "toggleSupport", { needId: mainNeed.id, supported: false });
check("support withdrawn", supportOff.supported === false && supportOff.supporterCount === 0);
check("support withdraw reload count zero", (await needById(anon, mainNeed.id)).need.supporterCount === 0);
await call(supporter, "toggleSupport", { needId: mainNeed.id, supported: true });
check("support again reload count one", (await needById(anon, mainNeed.id)).need.supporterCount === 1);
const follow1 = await call(supporter, "setFollow", { needId: mainNeed.id, following: true });
check("follow recorded", follow1.following === true && follow1.followerCount === 1);
const followOff = await call(supporter, "setFollow", { needId: mainNeed.id, following: false });
check("unfollow recorded", followOff.following === false && followOff.followerCount === 0);
await call(supporter, "setFollow", { needId: mainNeed.id, following: true });
check("follow again reload count one", (await needById(anon, mainNeed.id)).need.followerCount === 1);

// Comment, edit it, second comment, delete it; reload each by comment id.
await call(commenter, "addComment", { needId: mainNeed.id, content: "A directory would help me find active projects." });
const commentId = Number((await sqlOne("SELECT id FROM comments WHERE need_id = ? ORDER BY id DESC LIMIT 1", [mainNeed.id])).id);
let detail = await needById(anon, mainNeed.id);
check("comment reload by id", detail.comments.some((c) => c.id === commentId && c.content.includes("directory would help")));
const commentEdit = await call(commenter, "editComment", { commentId, content: "A directory would help me find active projects and their demos." });
check("comment edit changed", commentEdit.changed === true);
detail = await needById(anon, mainNeed.id);
const editedComment = detail.comments.find((c) => c.id === commentId);
check("comment edit reload by id with edited mark", editedComment?.content.includes("and their demos") && Boolean(editedComment?.editedAt));
await call(commenter, "addComment", { needId: mainNeed.id, content: "This second comment will be deleted by its author." });
const deleteCommentId = Number((await sqlOne("SELECT id FROM comments WHERE need_id = ? ORDER BY id DESC LIMIT 1", [mainNeed.id])).id);
await call(commenter, "deleteComment", { commentId: deleteCommentId });
detail = await needById(anon, mainNeed.id);
const tombstone = detail.comments.find((c) => c.id === deleteCommentId);
check("comment delete reload tombstone by id", tombstone?.deleted === true && tombstone?.content === "" && tombstone?.authorName === "");

// Two proposals, edit one, compare, every state across both records.
const proposal = await call(builder, "submitProposal", proposalArgs(mainNeed.id));
check("proposal submitted", proposal.id > 0 && proposal.held === false);
let workspace = await proposalById(anon, proposal.id);
check("proposal reload by id submitted", workspace.proposal.id === proposal.id && workspace.proposal.status === "submitted" && workspace.proposal.needCode === "NEED-0001");
const proposalEdit = await call(builder, "editProposal", {
  proposalId: proposal.id,
  ...proposalArgs(mainNeed.id, { title: "Verified ecosystem directory with public evidence and status" }),
  needId: undefined,
});
check("proposal edit changed", proposalEdit.changed === true);
workspace = await proposalById(anon, proposal.id);
check("proposal edit reload by id", workspace.proposal.title.includes("and status") && Boolean(workspace.proposal.editedAt));
const proposal2 = await call(builder2, "submitProposal", proposalArgs(mainNeed.id, {
  title: "Simple ecosystem project list with manual checks",
  solution: "Build a simple public list where each project is checked by hand and marked active, quiet or unknown with the check date shown.",
  demoUrl: "https://example.com/list",
}));
check("second proposal submitted", proposal2.id > proposal.id && proposal2.held === false);
const compare0 = await call(anon, "compareProposals", { needId: mainNeed.id });
check("compare reload both proposals by id", compare0.totalVisible === 2 && compare0.proposals.some((p) => p.id === proposal.id) && compare0.proposals.some((p) => p.id === proposal2.id));
const builds0 = await call(anon, "listBuilds", { page: 1, pageSize: 20 });
check("builds list carries both proposals", builds0.total === 2 && builds0.proposals.some((p) => p.id === proposal.id));

async function moveProposal(c, proposalId, status, extra = {}) {
  await call(c, "updateProposalStatus", { proposalId, status, evidenceUrl: "", completionNote: "", ...extra });
  const reloaded = await proposalById(anon, proposalId);
  check(`proposal ${proposalId} reload state ${status}`, reloaded.proposal.status === status, reloaded.proposal.status);
  return reloaded;
}
await moveProposal(builder, proposal.id, "under_review");
await moveProposal(builder, proposal.id, "accepted");
await moveProposal(builder, proposal.id, "in_progress");
await moveProposal(builder2, proposal2.id, "cancelled");
const compare1 = await call(anon, "compareProposals", { needId: mainNeed.id });
check("compare keeps cancelled state honest", compare1.proposals.find((p) => p.id === proposal2.id)?.status === "cancelled");

// Milestone and progress, reload by their ids in the workspace.
await call(builder, "addMilestone", { proposalId: proposal.id, title: "Publish searchable directory" });
const milestoneId = Number((await sqlOne("SELECT id FROM milestones WHERE proposal_id = ? ORDER BY id DESC LIMIT 1", [proposal.id])).id);
workspace = await proposalById(anon, proposal.id);
check("milestone reload by id not done", workspace.milestones.some((m) => m.id === milestoneId && m.done === false));
await call(builder, "toggleMilestone", { milestoneId, done: true });
workspace = await proposalById(anon, proposal.id);
check("milestone toggle reload by id done", workspace.milestones.find((m) => m.id === milestoneId)?.done === true);
await call(builder, "addProgressUpdate", { proposalId: proposal.id, content: "First searchable directory is ready for community testing.", evidenceUrl: "https://example.com/directory" });
const progressId = Number((await sqlOne("SELECT id FROM progress_updates WHERE proposal_id = ? ORDER BY id DESC LIMIT 1", [proposal.id])).id);
workspace = await proposalById(anon, proposal.id);
check("progress reload by id", workspace.updates.some((u) => u.id === progressId && u.content.includes("ready for community testing")));

// Testing request with deadline and target; extend, close, reopen.
const deadline1 = new Date(Date.now() + 7 * 86400000).toISOString();
const testing = await call(builder, "createTestingRequest", {
  proposalId: proposal.id,
  productName: "Circuit Directory Test Build",
  whatToTest: "Find an active project and its current status on a phone.",
  whoCanTest: "Phone and desktop community members",
  instructions: "Open the demo, search for a project, then report what worked and what failed.",
  limitations: "Only the first public records are included.",
  demoUrl: "https://example.com/directory",
  deadline: deadline1,
  testerTarget: 2,
});
check("testing request created", testing.id > 0);
workspace = await proposalById(anon, proposal.id);
check("creating testing moves proposal to testing state", workspace.proposal.status === "testing");
let testingList = await call(anon, "listTesting", { filter: "open", category: "All", page: 1, pageSize: 20 });
let testingRow = testingList.requests.find((r) => r.id === testing.id);
check("testing reload by id deadline and target", Boolean(testingRow) && testingRow.testerTarget === 2 && testingRow.deadline === deadline1 && testingRow.needsMoreTesters === true && testingRow.targetRemaining === 2, JSON.stringify(testingRow));
const deadline2 = new Date(Date.now() + 14 * 86400000).toISOString();
const extended = await call(builder, "manageTestingRequest", { testingRequestId: testing.id, action: "extend", deadline: deadline2 });
check("testing extend result", extended.status === "open" && extended.deadline === deadline2);
testingList = await call(anon, "listTesting", { filter: "open", category: "All", page: 1, pageSize: 20 });
testingRow = testingList.requests.find((r) => r.id === testing.id);
check("testing extend reload by id", testingRow?.deadline === deadline2);

// Feedback one, close early, feedback refused, reopen, feedback two.
await call(tester, "submitFeedback", feedbackArgs(testing.id));
const feedback1Id = Number((await sqlOne("SELECT id FROM feedback WHERE testing_request_id = ? ORDER BY id DESC LIMIT 1", [testing.id])).id);
workspace = await proposalById(anon, proposal.id);
check("feedback reload by id and summary one", workspace.feedback.some((f) => f.id === feedback1Id && f.rating === 4) && workspace.feedbackSummary.total === 1 && workspace.feedbackSummary.rating.average === 4);
// Step 36 feedback edit and Step 40 history paging are published actions too.
const feedbackEdit = await call(tester, "editFeedback", {
  feedbackId: feedback1Id, ...feedbackArgs(testing.id, { whatWorked: "The directory search found the active project quickly on my phone." }),
});
check("feedback edit inside window lands", feedbackEdit.changed === true);
const historyPage = await call(anon, "getNeedTimeline", { id: mainNeed.id, afterId: 0, limit: 5 });
check("history page carries events and exact total", historyPage.events.length === 5 && historyPage.total > 5 && historyPage.hasMore === true);
const closed = await call(builder, "manageTestingRequest", { testingRequestId: testing.id, action: "close", deadline: "" });
check("testing close result", closed.status === "closed");
await expectError("feedback refused while closed", call(tester2, "submitFeedback", feedbackArgs(testing.id, { whatWorked: "Desktop search found the project and status quickly." })), "closed");
const deadline3 = new Date(Date.now() + 21 * 86400000).toISOString();
const reopened = await call(builder, "manageTestingRequest", { testingRequestId: testing.id, action: "extend", deadline: deadline3 });
check("testing reopen result", reopened.status === "open" && reopened.deadline === deadline3);
await call(tester2, "submitFeedback", feedbackArgs(testing.id, {
  whatWorked: "Desktop search found the project and status quickly.",
  device: "desktop", platform: "web", rating: 5,
}));
const feedback2Id = Number((await sqlOne("SELECT id FROM feedback WHERE testing_request_id = ? ORDER BY id DESC LIMIT 1", [testing.id])).id);
workspace = await proposalById(anon, proposal.id);
check("second feedback reload by id and summary exact", workspace.feedback.some((f) => f.id === feedback2Id && f.rating === 5) && workspace.feedbackSummary.total === 2 && workspace.feedbackSummary.rating.average === 4.5 && workspace.feedbackSummary.rating.count === 2);
testingList = await call(anon, "listTesting", { filter: "all", category: "All", page: 1, pageSize: 20 });
testingRow = testingList.requests.find((r) => r.id === testing.id);
check("tester target reached reload", testingRow?.feedbackCount === 2 && testingRow?.targetReached === true && testingRow?.needsMoreTesters === false);

// Completion needs evidence note, then completes; solution library + cards.
await expectError("completion without note refused", call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "completed", evidenceUrl: "https://example.com/directory", completionNote: "" }), "at least 10");
await moveProposal(builder, proposal.id, "completed", {
  evidenceUrl: "https://example.com/directory",
  completionNote: "Directory is live with searchable records and public evidence.",
});
detail = await needById(anon, mainNeed.id);
check("need solved after completion reload", detail.need.status === "solved");
const solutions = await call(anon, "listSolutions", { search: "circuit directory", page: 1, pageSize: 20 });
check("solution library reload by proposal id", solutions.solutions.some((p) => p.id === proposal.id && p.needCode === "NEED-0001" && p.status === "completed"));
const needCard = await call(anon, "getShareCard", { kind: "need", id: mainNeed.id, publicId: "" });
check("need share card real counts", needCard.code === "NEED-0001" && needCard.stats.find((s) => s.key === "supporters")?.value === 1 && needCard.stats.find((s) => s.key === "proposals")?.value === 2 && needCard.stats.find((s) => s.key === "testerFeedback")?.value === 2, JSON.stringify(needCard.stats));
const solutionCard = await call(anon, "getShareCard", { kind: "solution", id: proposal.id, publicId: "" });
check("solution share card real record", solutionCard.code === "NEED-0001" && solutionCard.personName === "Builder" && solutionCard.status === "completed");
const profileCard = await call(anon, "getShareCard", { kind: "profile", id: 0, publicId: builderProfile0.publicId });
check("profile share card real record", profileCard.title === "Builder" && profileCard.stats.find((s) => s.key === "completed")?.value === 1);
const builderPublicAfter = await call(anon, "getPublicProfile", { publicId: builderProfile0.publicId });
check("builder public counts after completion", builderPublicAfter.counts.completedSolutions === 1 && builderPublicAfter.counts.proposalsByState.completed === 1 && builderPublicAfter.counts.proposalsByState.cancelled === 0);
const authorProfile = await call(author, "getProfile");
check("author profile counts reload", authorProfile.counts.myNeeds === 1 && authorProfile.counts.supportedNeeds === 0);

// Notifications: newest first, mark one by id, then mark all.
const authorAlerts = await call(author, "listNotifications", { page: 1, pageSize: 50 });
check("author notifications exist", authorAlerts.total > 0 && authorAlerts.unreadCount > 0, JSON.stringify({ total: authorAlerts.total, unread: authorAlerts.unreadCount }));
const alertIds = authorAlerts.notifications.map((n) => n.id);
check("notifications newest first by id", alertIds.every((id, i) => i === 0 || id < alertIds[i - 1]), alertIds.join(","));
check("notification ids unique", new Set(alertIds).size === alertIds.length);
const unreadBefore = (await call(author, "getUnreadNotificationCount")).unreadCount;
check("unread badge matches list", unreadBefore === authorAlerts.unreadCount);
const firstUnread = authorAlerts.notifications.find((n) => !n.read);
await call(author, "markNotificationRead", { id: firstUnread.id });
const authorAlertsAfterOne = await call(author, "listNotifications", { page: 1, pageSize: 50 });
check("mark one read reload by id", authorAlertsAfterOne.notifications.find((n) => n.id === firstUnread.id)?.read === true);
check("unread drops by one", (await call(author, "getUnreadNotificationCount")).unreadCount === unreadBefore - 1);
const markedAll = await call(author, "markAllNotificationsRead");
check("mark all read count", markedAll.marked === unreadBefore - 1, JSON.stringify(markedAll));
check("unread zero after mark all", (await call(author, "getUnreadNotificationCount")).unreadCount === 0);
const testerAlerts = await call(tester, "listNotifications", { page: 1, pageSize: 50 });
check("matched tester alert recorded", testerAlerts.notifications.some((n) => n.type === "testing_match" && n.needId === mainNeed.id), JSON.stringify(testerAlerts.notifications.map((n) => n.type)));

// Edit and withdraw a second need, reload each state by id.
const secondNeed = await call(author2, "submitNeed", needArgs({
  title: "Telescope lending needs a trusted booking record",
  description: "Astronomy members cannot borrow telescopes safely because nobody knows who holds each telescope or when it returns.",
  whyItMatters: "A booking record keeps shared telescopes available and accounted for.",
  whoExperiences: "Astronomy club members",
  successDefinition: "A member can see who holds a telescope and book the next free night.",
  category: "Education",
  screenshot: { dataBase64: png1x1, mimeType: "image/png" },
}));
check("second need published with screenshot", secondNeed.held === false && Boolean((await needById(anon, secondNeed.id)).need.screenshotUrl));
const secondEdit = await call(author2, "editNeed", {
  needId: secondNeed.id,
  ...needArgs({
    title: "Telescope lending needs a trusted booking and return record",
    description: "Astronomy members cannot borrow telescopes safely because nobody knows who holds each telescope or when it returns.",
    whyItMatters: "A booking record keeps shared telescopes available and accounted for.",
    whoExperiences: "Astronomy club members",
    successDefinition: "A member can see who holds a telescope and book the next free night.",
    category: "Education",
  }),
  screenshotAction: "remove",
  screenshot: null,
});
check("need edit changed", secondEdit.changed === true);
const secondDetail = await needById(anon, secondNeed.id);
check("need edit reload by id screenshot removed", secondDetail.need.title.includes("booking and return") && secondDetail.need.screenshotUrl === null && Boolean(secondDetail.need.editedAt));
await call(author2, "withdrawNeed", { needId: secondNeed.id });
const withdrawnTombstone = await needById(anon, secondNeed.id);
check("withdraw reload tombstone leaks no content", withdrawnTombstone.need.withdrawn === true && withdrawnTombstone.need.title === "This need was withdrawn by its author" && withdrawnTombstone.comments.length === 0 && withdrawnTombstone.timeline.length === 0);
const withdrawnAuthorView = await needById(author2, secondNeed.id);
check("withdrawn history reload for author", withdrawnAuthorView.timeline.length >= 3 && withdrawnAuthorView.need.title.includes("Telescope"));
check("withdrawn absent from board search", (await call(anon, "listNeeds", { search: "telescope lending", filter: "latest", category: "All", page: 1, pageSize: 20 })).total === 0);

// Report, owner queue reload by report id, resolve.
await call(reporter, "submitReport", { targetType: "need", targetId: mainNeed.id, reason: "other", details: "Step 27 sandbox report visibility check." });
let admin = await call(owner, "getAdmin", { cursors: {} });
const reportRow = admin.reports.find((r) => r.targetId === mainNeed.id && r.targetType === "need");
check("report reload in owner queue by id", Boolean(reportRow) && admin.queueCounts.reports >= 1);
await call(owner, "adminAction", { kind: "resolve_report", id: reportRow.id });
admin = await call(owner, "getAdmin", { cursors: {} });
check("report resolved reload queue", !admin.reports.some((r) => r.id === reportRow.id));

// Anti-spam hold, approve from risk queue by hold id, reload published.
const heldNeed = await call(heldAuthor, "submitNeed", needArgs({
  title: "Orchard irrigation links need reviewed guidance",
  description: "Orchard growers share irrigation links https://example.com/one and https://example.com/two without context, so readers cannot tell which guidance is safe.",
  whyItMatters: "Reviewed guidance stops growers following unsafe irrigation advice.",
  whoExperiences: "Orchard growers",
  successDefinition: "A grower can find reviewed irrigation guidance in one place.",
  category: "Other",
  referenceUrl: "https://example.com/three",
}));
check("link-heavy first need held", heldNeed.held === true && heldNeed.holdReason === "link_heavy_first_post", JSON.stringify(heldNeed));
check("held need absent from board", (await call(anon, "listNeeds", { search: "orchard irrigation", filter: "latest", category: "All", page: 1, pageSize: 20 })).total === 0);
admin = await call(owner, "getAdmin", { cursors: {} });
const holdRow = admin.riskQueue.find((r) => r.targetType === "need" && r.targetId === heldNeed.id);
check("hold reload in risk queue by id", Boolean(holdRow) && holdRow.contentHeld === true && holdRow.reason === "link_heavy_first_post");
await call(owner, "adminAction", { kind: "approve_hold", id: holdRow.id });
check("hold approved need reload published", (await needById(anon, heldNeed.id)).need.held === false);
check("hold approved need on board", (await call(anon, "listNeeds", { search: "orchard irrigation", filter: "latest", category: "All", page: 1, pageSize: 20 })).total === 1);

// Moderation hide and restore: comment, proposal, need. Reload each time.
await call(owner, "adminAction", { kind: "hide_comment", id: commentId });
detail = await needById(anon, mainNeed.id);
check("hidden comment reload absent publicly", !detail.comments.some((c) => c.id === commentId));
await call(owner, "adminAction", { kind: "restore_comment", id: commentId });
detail = await needById(anon, mainNeed.id);
check("restored comment reload present by id", detail.comments.some((c) => c.id === commentId));
await call(owner, "adminAction", { kind: "hide_proposal", id: proposal2.id });
check("hidden proposal reload absent from compare", !(await call(anon, "compareProposals", { needId: mainNeed.id })).proposals.some((p) => p.id === proposal2.id));
await call(owner, "adminAction", { kind: "restore_proposal", id: proposal2.id });
check("restored proposal reload present in compare", (await call(anon, "compareProposals", { needId: mainNeed.id })).proposals.some((p) => p.id === proposal2.id && p.status === "cancelled"));
await call(owner, "adminAction", { kind: "hide_need", id: heldNeed.id });
await expectError("hidden need detail refused to visitor", needById(anon, heldNeed.id), "does not exist");
check("hidden need reload owner only", (await needById(owner, heldNeed.id)).need.hidden === true);
await call(owner, "adminAction", { kind: "restore_need", id: heldNeed.id });
check("restored need reload public", (await needById(anon, heldNeed.id)).need.hidden === false);

// Feature, duplicate mark, category, verify completion. Reload each.
await call(owner, "adminAction", { kind: "feature_need", id: mainNeed.id });
check("featured reload by id", (await needById(anon, mainNeed.id)).need.featured === true);
await call(owner, "adminAction", { kind: "unfeature_need", id: mainNeed.id });
check("unfeatured reload by id", (await needById(anon, mainNeed.id)).need.featured === false);
await call(owner, "adminAction", { kind: "mark_duplicate", id: heldNeed.id, relatedId: mainNeed.id });
check("duplicate mark reload by id", (await needById(anon, heldNeed.id)).need.duplicateOfId === mainNeed.id);
await call(owner, "adminAction", { kind: "unmark_duplicate", id: heldNeed.id });
check("duplicate unmark reload by id", (await needById(anon, heldNeed.id)).need.duplicateOfId === null);
await call(owner, "adminAction", { kind: "set_category", id: heldNeed.id, category: "Education" });
check("category change reload by id", (await needById(anon, heldNeed.id)).need.category === "Education");
await call(owner, "adminAction", { kind: "verify_proposal", id: proposal.id });
workspace = await proposalById(anon, proposal.id);
check("verified completion reload by id", workspace.proposal.verified === true);

// Suspend, write refused, lift, write succeeds.
await call(modTarget, "updateProfile", { displayName: "Mod Target", bio: "Suspension journey check." });
await call(owner, "adminAction", { kind: "suspend_user", targetKey: "peer:mod-target", reason: "Step 27 sandbox suspension." });
admin = await call(owner, "getAdmin", { cursors: {} });
check("suspension reload in owner queue", admin.suspensions.some((s) => s.identityKey === "peer:mod-target"));
await expectError("suspended comment refused", call(modTarget, "addComment", { needId: mainNeed.id, content: "Suspended comment attempt." }), "suspended");
await call(owner, "adminAction", { kind: "lift_suspension", targetKey: "peer:mod-target" });
admin = await call(owner, "getAdmin", { cursors: {} });
check("suspension lifted reload queue", !admin.suspensions.some((s) => s.identityKey === "peer:mod-target"));
await call(modTarget, "addComment", { needId: mainNeed.id, content: "After the lift, this member can comment again." });
detail = await needById(anon, mainNeed.id);
check("comment after lift reload present", detail.comments.some((c) => c.content.includes("can comment again")));

// Analytics and daily brief.
const analytics = await call(owner, "getOwnerAnalytics");
check("analytics reload real totals", analytics.needsVisible === 2 && analytics.proposalsByState.find((r) => r.state === "completed")?.count === 1, JSON.stringify({ needsVisible: analytics.needsVisible, proposalsByState: analytics.proposalsByState }));
const brief = await call(owner, "getOwnerDailyBrief");
check("daily brief eight priorities", brief.priorities.length === 8 && brief.priorities.every((p) => typeof p.count === "number"));

// Export with continuation: owner JSON, owner CSV, member JSON.
async function exportAll(c, name, args) {
  const parts = [];
  let cursor = "";
  for (let guard = 0; guard < 200; guard++) {
    const part = await call(c, name, { ...args, cursor, pageSize: 2 });
    parts.push(part);
    if (part.complete) return parts;
    if (!part.nextCursor) break;
    cursor = part.nextCursor;
  }
  return parts;
}
const ownerParts = await exportAll(owner, "exportOwnerData", { format: "json" });
check("owner export continuation completes in parts", ownerParts.length > 1 && ownerParts[ownerParts.length - 1].complete === true, `parts=${ownerParts.length}`);
check("owner export no identity keys in any part", ownerParts.every((p) => !p.content.includes("peer:author") && !p.content.includes("peer:builder")));
check("owner export totals stable across parts", ownerParts.every((p) => JSON.stringify(p.totalRowCounts) === JSON.stringify(ownerParts[0].totalRowCounts)));
const ownerCsvParts = await exportAll(owner, "exportOwnerData", { format: "csv_needs" });
check("owner CSV export continuation completes", ownerCsvParts.length >= 1 && ownerCsvParts[ownerCsvParts.length - 1].complete === true && ownerCsvParts.some((p) => p.content.includes("NEED-0001")));
const memberParts = await exportAll(author, "exportMyData", {});
check("member export continuation completes in parts", memberParts.length > 1 && memberParts[memberParts.length - 1].complete === true, `parts=${memberParts.length}`);
check("member export own records only", memberParts.some((p) => p.content.includes("NEED-0001")) && memberParts.every((p) => !p.content.includes("peer:builder")));

// Step 62: the journey also exercises the actions Steps 59 and 61
// published after this script was written, so the every-action check
// below covers all 51 again instead of silently shrinking.
const earlierComments = await call(author, "getNeedComments", { id: mainNeed.id, beforeId: 999999, limit: 100 });
check("earlier comments page reads the discussion", earlierComments.total >= 1 && earlierComments.comments.length >= 1,
  `total=${earlierComments.total} page=${earlierComments.comments.length}`);
const linkHealth = await call(owner, "getOwnerLinkHealth", {});
check("owner link health lists journey links unchecked",
  linkHealth.totalLinks >= 1 && linkHealth.uncheckedLinks === linkHealth.totalLinks,
  `total=${linkHealth.totalLinks} unchecked=${linkHealth.uncheckedLinks}`);
const firstLink = linkHealth.items[0];
await call(owner, "setOwnerLinkCheck", { url: firstLink.url, status: "opened_ok" });
const linkHealthAfter = await call(owner, "getOwnerLinkHealth", {});
check("owner link mark stored and unchecked drops by one",
  linkHealthAfter.uncheckedLinks === linkHealth.uncheckedLinks - 1
    && linkHealthAfter.items.find((i) => i.url === firstLink.url)?.checkStatus === "opened_ok");
const launchBefore = await call(author, "getLaunchLink", {});
check("launch link starts unset in the journey", launchBefore.url === null);
// Step 64: owner link marks read back through the public status action.
const linkStatuses = await call(author, "getLinkStatuses", { urls: [firstLink.url] });
check("link status reads the owner mark back",
  linkStatuses.items.length === 1 && linkStatuses.items[0].status === "opened_ok",
  JSON.stringify(linkStatuses));
const launchSaved = await call(owner, "setLaunchLink", { url: "https://example.com/need2build" });
check("owner launch link saved and readable",
  launchSaved.url === "https://example.com/need2build"
    && (await call(author, "getLaunchLink", {})).url === launchSaved.url);

// Every published action actually ran.
const allActions = Object.keys(Actions).sort();
const missingActions = allActions.filter((name) => !exercised.has(name));
check("every published action exercised", missingActions.length === 0, missingActions.join(","));

// Form-friction source wiring (Step 27 fixes).
const appSource = await readFile(new URL("client/src/App.tsx", root), "utf8");
const sourceChecks = [
  ["field errors store keys", appSource.includes("type FieldErrors = Record<string, NoticeState | undefined>;")],
  ["focus first invalid helper", appSource.includes("function firstFieldError(") && appSource.includes("function focusField(")],
  ["submit focuses first invalid", appSource.includes("focusField(`submit-${first}`)")],
  ["edit focuses first invalid", appSource.includes("focusField(`edit-${first}`)")],
  ["proposal focuses first invalid", appSource.includes("focusField(`proposal-${first}`)")],
  ["testing focuses first invalid", appSource.includes("focusField(`testing-${first}`)")],
  ["feedback focuses first invalid", appSource.includes("focusField(`feedback-${request.id}-${first}`)")],
  ["profile name focuses field", appSource.includes('focusField("profile-display-name")')],
  ["no translated snapshot field errors", !appSource.includes("next.title = tr(") && !appSource.includes("next.description = tr(")],
  ["testing inputs carry server limits", appSource.includes("{...FIELDS.createTestingRequest[key]}")],
  ["proposal success next action", appSource.includes("Open your workspace") && appSource.includes("setSubmittedProposalId(proposalId)")],
  ["comment success local notice", appSource.includes("Comment posted. It is now in the discussion above.")],
  ["workspace local notices", appSource.includes("setMilestoneNotice({") && appSource.includes("setProgressNotice({") && appSource.includes("setTestingNotice({") && appSource.includes("setStatusNotice({")],
  ["focusable notice for far results", appSource.includes("function FocusableNotice(")],
  ["step 27 documentation section", appSource.includes("stepSection(27,")],
  ["step 27 not verified list", appSource.includes("nvLabel(27)") && appSource.includes("Step {a} remaining NOT VERIFIED list")],
];
for (const [name, ok] of sourceChecks) check(`source: ${name}`, ok);

let i18n = { keys: 0, missing: -1, empty: -1, placeholders: -1 };
try {
  const output = execFileSync(process.execPath, ["scripts/check-i18n.mjs"], { cwd: new URL(".", root), encoding: "utf8" });
  i18n = {
    keys: Number(output.match(/interface keys: (\d+)/)?.[1] ?? 0),
    missing: Number(output.match(/missing: (\d+),/)?.[1] ?? -1),
    empty: Number(output.match(/empty: (\d+),/)?.[1] ?? -1),
    placeholders: Number(output.match(/placeholder mismatches: (\d+)/)?.[1] ?? -1),
  };
} catch (error) {
  failures.push(`i18n parity command failed: ${String(error?.stdout ?? error?.message ?? error).slice(0, 500)}`);
}
check("i18n parity clean", i18n.keys > 0 && i18n.missing === 0 && i18n.empty === 0 && i18n.placeholders === 0, JSON.stringify(i18n));

console.log(JSON.stringify({
  checks,
  failures,
  actionCalls,
  exercisedActions: [...exercised].sort(),
  exercisedCount: exercised.size,
  allActions: allActions.length,
  missingActions,
  exportParts: { ownerJson: ownerParts.length, ownerCsvNeeds: ownerCsvParts.length, memberJson: memberParts.length },
  records: { mainNeed: mainNeed.id, secondNeed: secondNeed.id, heldNeed: heldNeed.id, proposal: proposal.id, proposal2: proposal2.id, testing: testing.id, comment: commentId, milestone: milestoneId },
  i18n,
  durationMs: Date.now() - startedAt,
}, null, 2));
if (failures.length) process.exitCode = 1;
