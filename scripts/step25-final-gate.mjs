// Step 25 combined final gate. Isolated in-memory database from the shipped
// migrations, built server actions, test identities, plus source scans for
// dead controls, unsafe HTML sinks, launch documentation and i18n parity.
// It never opens the live app.db and its rows never ship. Build first.
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import ts from "../node_modules/typescript/lib/typescript.js";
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
const supporter2 = ctx(peer("supporter2", "Supporter Two"));
const commenter = ctx(peer("commenter", "Commenter"));
const member = ctx(peer("member", "Member"));
const reporter = ctx(peer("reporter", "Reporter"));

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
async function sqlCount(sql, args = []) {
  return Number((await sqlOne(sql, args)).n ?? 0);
}
const publicIdOf = async (c) => (await call(c, "getProfile")).publicId;
const needArgs = (title, description, category = "Circuit Ecosystem", referenceUrl = "") => ({
  title,
  description,
  whyItMatters: "A clear public record helps the community decide what to build next without guessing or repeating work.",
  whoExperiences: "TapeOut community members, builders and testers",
  successDefinition: "A member can complete the named task and show the result within one minute.",
  category,
  referenceUrl,
});
const proposalArgs = (needId, title, overrides = {}) => ({
  needId,
  title,
  solution: "Build a public record with owner, status, evidence links and a visible update history for community checking.",
  whatWillBeBuilt: "Searchable records, status filters and public evidence pages.",
  technicalApproach: "Server stored records with append only history and moderation controls.",
  timeline: "Two weeks",
  limitations: "Project owners must keep their own status current.",
  demoUrl: "https://example.com/build",
  repoUrl: "",
  ...overrides,
});
const feedbackArgs = (testingRequestId, overrides = {}) => ({
  testingRequestId,
  easyToUse: "yes",
  solvedProblem: "partly",
  whatWorked: "The main task was easy to find and complete on a phone.",
  whatFailed: "One label was hard to read at small width.",
  improvements: "Explain the deadline beside the product name.",
  useAgain: "yes",
  bugReport: "",
  device: "phone",
  platform: "android",
  issueType: "usability",
  rating: 4,
  ...overrides,
});

// Blueprint 19 first: an empty platform is honestly empty everywhere.
const emptyHome = await call(anon, "getHome");
check("empty home counts are zero", JSON.stringify(emptyHome.counts) === JSON.stringify({ totalNeeds: 0, building: 0, testing: 0, completed: 0 }), JSON.stringify(emptyHome.counts));
check("empty home lists are empty", emptyHome.recent.length === 0 && emptyHome.activeBuilds.length === 0 && emptyHome.lookingForTesters.length === 0 && emptyHome.recentlyCompleted.length === 0);
check("empty board total zero", (await call(anon, "listNeeds", { search: "", filter: "latest", category: "All", page: 1, pageSize: 20 })).total === 0);
check("empty builds solutions testing people zero",
  (await call(anon, "listBuilds", { page: 1, pageSize: 20 })).total === 0 &&
  (await call(anon, "listSolutions", { search: "", page: 1, pageSize: 20 })).total === 0 &&
  (await call(anon, "listTesting", { filter: "all", category: "All", page: 1, pageSize: 20 })).total === 0 &&
  (await call(anon, "listPeople", { role: "all", category: "All", search: "", page: 1, pageSize: 20 })).total === 0);

// Blueprint 6 and 7: empty, short and unsafe submissions are refused.
await expectError("anonymous need refused", call(anon, "submitNeed", needArgs("Anonymous circuit directory request", "Anonymous members describe a real discovery problem with enough detail for validation.")), "sign");
await expectError("empty need refused", call(author, "submitNeed", { title: "", description: "", whyItMatters: "", whoExperiences: "", successDefinition: "", category: "Other", referenceUrl: "" }));
await expectError("short need refused", call(author, "submitNeed", needArgs("Short", "Too short.")), "at least");
for (const badUrl of ["javascript:alert(1)", "data:text/html,hello", "ftp://example.com/file", "https://user:pass@example.com/", "http://127.0.0.1/admin", "http://[::1]/admin", "not a url"]) {
  await expectError(`invalid reference URL refused ${badUrl}`, call(author, "submitNeed", needArgs("Circuit reference link safety request", "Members need a safe reference link rule so malicious destinations never enter the public record.", "Security and Reliability", badUrl)));
}
check("refused submissions wrote no needs", (await sqlCount("SELECT count(*) n FROM needs")) === 0);

// Main blueprint journey: need, search, support, discussion, proposal,
// workspace, testing, feedback, completion, solution and share records.
await call(owner, "updateProfile", { displayName: "Rohan", bio: "Platform owner." });
await call(author, "updateProfile", { displayName: "Author", bio: "Submits real problems." });
await call(builder, "updateProfile", { displayName: "Builder", bio: "Builds public tools." });
await call(tester, "updateProfile", { displayName: "Tester", bio: "Tests on a phone." });
const mainNeed = await call(author, "submitNeed", needArgs(
  "电路生态项目目录需要可信发现入口 Circuit directory discovery",
  "People cannot tell which TapeOut ecosystem projects are active today, so useful work stays hidden and repeated questions fill community spaces.",
  "Circuit Ecosystem",
  "https://example.com/directory",
));
check("main need published with code", mainNeed.code === "NEED-0001" && mainNeed.held === false, JSON.stringify(mainNeed));
const homeAfterNeed = await call(anon, "getHome");
check("home counts one real need", homeAfterNeed.counts.totalNeeds === 1 && homeAfterNeed.recent[0]?.code === "NEED-0001");
check("board lists the need", (await call(anon, "listNeeds", { search: "", filter: "latest", category: "All", page: 1, pageSize: 20 })).needs[0]?.id === mainNeed.id);
for (const [label, search] of [["phrase", "circuit directory"], ["typo", "circut directory"], ["Chinese", "电路生态"], ["code", "NEED-0001"], ["bare number", "1"]]) {
  const found = await call(anon, "listNeeds", { search, filter: "latest", category: "All", page: 1, pageSize: 20 });
  check(`search finds need by ${label}`, found.total === 1 && found.needs[0]?.id === mainNeed.id, JSON.stringify({ total: found.total, search }));
}
const noMatch = await call(anon, "listNeeds", { search: "underwater basket weaving", filter: "latest", category: "All", page: 1, pageSize: 20 });
check("non-matching search honestly empty", noMatch.total === 0 && noMatch.needs.length === 0);
check("category filter exact", (await call(anon, "listNeeds", { search: "", filter: "latest", category: "Circuit Ecosystem", page: 1, pageSize: 20 })).total === 1 &&
  (await call(anon, "listNeeds", { search: "", filter: "latest", category: "Education", page: 1, pageSize: 20 })).total === 0);
check("open filter exact", (await call(anon, "listNeeds", { search: "", filter: "open", category: "All", page: 1, pageSize: 20 })).total === 1);
const similar = await call(member, "findSimilar", {
  title: "Circuit directory discovery for ecosystem projects",
  description: "People cannot tell which ecosystem projects are active, so useful work stays hidden.",
  whyItMatters: "A trusted directory helps members find active projects.",
  whoExperiences: "Community members",
  successDefinition: "Find an active project within one minute.",
  category: "Circuit Ecosystem",
});
check("duplicate suggestion surfaces original", similar.similar.some((n) => n.id === mainNeed.id && n.similarity > 0 && n.sharedTerms.length > 0), JSON.stringify(similar.similar));
const detailBefore = await call(anon, "getNeed", { id: mainNeed.id });
check("need detail matches record", detailBefore.need.code === "NEED-0001" && detailBefore.need.authorName === "Author" && detailBefore.need.referenceUrl === "https://example.com/directory" && detailBefore.timeline.length === 1);
await expectError("unknown need refused", call(anon, "getNeed", { id: 999999 }), "does not exist");

const support1 = await call(supporter, "toggleSupport", { needId: mainNeed.id, supported: true });
const supportRepeat = await call(supporter, "toggleSupport", { needId: mainNeed.id, supported: true });
const support2 = await call(supporter2, "toggleSupport", { needId: mainNeed.id, supported: true });
check("support once per account", support1.supporterCount === 1 && supportRepeat.supporterCount === 1 && support2.supporterCount === 2);
check("supported filter exact", (await call(anon, "listNeeds", { search: "", filter: "supported", category: "All", page: 1, pageSize: 20 })).total === 1);
const follow = await call(supporter, "setFollow", { needId: mainNeed.id, following: true });
const followRepeat = await call(supporter, "setFollow", { needId: mainNeed.id, following: true });
check("follow once per account", follow.followerCount === 1 && followRepeat.followerCount === 1);
const payload = "<script>alert(1)</script><img src=x onerror=alert(2)>";
await call(commenter, "addComment", { needId: mainNeed.id, content: payload });
const detailWithComment = await call(anon, "getNeed", { id: mainNeed.id });
check("stored payload returned as inert text", detailWithComment.comments[0]?.content === payload && detailWithComment.need.commentCount === 1);
check("discussed filter exact", (await call(anon, "listNeeds", { search: "", filter: "discussed", category: "All", page: 1, pageSize: 20 })).total === 1);

const proposal = await call(builder, "submitProposal", proposalArgs(mainNeed.id, "Trusted circuit directory with evidence"));
check("proposal published", proposal.id > 0 && proposal.held === false);
const detailWithProposal = await call(anon, "getNeed", { id: mainNeed.id });
check("proposal appears on need", detailWithProposal.proposals.length === 1 && detailWithProposal.need.proposalCount === 1 && detailWithProposal.proposals[0]?.status === "submitted");
await expectError("illegal status jump refused", call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "completed", evidenceUrl: "https://example.com/build", completionNote: "Done." }));
await expectError("non-builder status refused", call(member, "updateProposalStatus", { proposalId: proposal.id, status: "accepted", evidenceUrl: "", completionNote: "" }));
await call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "accepted", evidenceUrl: "", completionNote: "" });
await call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "in_progress", evidenceUrl: "", completionNote: "" });
check("builds list reflects status", (await call(anon, "listBuilds", { page: 1, pageSize: 20 })).proposals[0]?.status === "in_progress");
check("building count and filter exact", (await call(anon, "getHome")).counts.building === 1 &&
  (await call(anon, "listNeeds", { search: "", filter: "building", category: "All", page: 1, pageSize: 20 })).total === 1);
await expectError("non-builder milestone refused", call(member, "addMilestone", { proposalId: proposal.id, title: "Member milestone attempt" }));
await call(builder, "addMilestone", { proposalId: proposal.id, title: "Publish searchable directory" });
const milestoneId = Number((await sqlOne("SELECT id FROM milestones WHERE proposal_id = ?", [proposal.id])).id);
await call(builder, "toggleMilestone", { milestoneId, done: true });
await call(builder, "addProgressUpdate", { proposalId: proposal.id, content: "First searchable directory is ready for community testing.", evidenceUrl: "https://example.com/build" });
const workspace = await call(anon, "getProposal", { id: proposal.id });
check("workspace milestone and progress visible", workspace.milestones[0]?.done === true && workspace.updates.length === 1 && workspace.proposal.needCode === "NEED-0001");
const deadline = new Date(Date.now() + 7 * 86400000).toISOString();
const testing = await call(builder, "createTestingRequest", {
  proposalId: proposal.id,
  productName: "Circuit Directory Test Build",
  whatToTest: "Find an active project and its current status on a phone.",
  whoCanTest: "Phone and desktop community members",
  instructions: "Open the demo, search for a project, then report what worked and what failed.",
  limitations: "Only the first public records are included.",
  demoUrl: "https://example.com/build",
  deadline,
  testerTarget: 3,
});
check("testing request listed", (await call(anon, "listTesting", { filter: "open", category: "All", page: 1, pageSize: 20 })).requests[0]?.id === testing.id);
check("testing home count exact", (await call(anon, "getHome")).counts.testing === 1);
await call(tester, "submitFeedback", feedbackArgs(testing.id));
await expectError("second feedback refused", call(tester, "submitFeedback", feedbackArgs(testing.id, { whatWorked: "A second response from the same account must not count twice." })));
const workspaceAfterFeedback = await call(anon, "getProposal", { id: proposal.id });
check("feedback summary exact", workspaceAfterFeedback.feedback.length === 1 && workspaceAfterFeedback.feedbackSummary.total === 1 && workspaceAfterFeedback.feedbackSummary.rating.average === 4 && workspaceAfterFeedback.feedbackSummary.rating.count === 1);
await expectError("completion without note refused", call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "completed", evidenceUrl: "https://example.com/build", completionNote: "" }));
await call(builder, "updateProposalStatus", { proposalId: proposal.id, status: "completed", evidenceUrl: "https://example.com/build", completionNote: "Directory is live with searchable records and public evidence." });
const solutions = await call(anon, "listSolutions", { search: "circuit directory", page: 1, pageSize: 20 });
check("completed solution links original need", solutions.total === 1 && solutions.solutions[0]?.needCode === "NEED-0001" && solutions.solutions[0]?.status === "completed");
check("need solved and completed count exact", (await call(anon, "getNeed", { id: mainNeed.id })).need.status === "solved" && (await call(anon, "getHome")).counts.completed === 1);
const needCard = await call(anon, "getShareCard", { kind: "need", id: mainNeed.id, publicId: "" });
const solutionCard = await call(anon, "getShareCard", { kind: "solution", id: proposal.id, publicId: "" });
check("need share card real counts", needCard.code === "NEED-0001" && needCard.stats.find((s) => s.key === "supporters")?.value === 2 && needCard.stats.find((s) => s.key === "proposals")?.value === 1 && needCard.stats.find((s) => s.key === "testerFeedback")?.value === 1);
check("solution share card real record", solutionCard.code === "NEED-0001" && solutionCard.personName === "Builder" && solutionCard.status === "completed");
await call(builder, "updateAvailability", { openToBuild: true, openToTest: false, categories: ["Circuit Ecosystem"], skillsText: "Directory tools", availabilityNote: "Open to real needs." });
await call(tester, "updateAvailability", { openToBuild: false, openToTest: true, categories: ["Circuit Ecosystem"], skillsText: "Phone testing", availabilityNote: "Open to test." });
check("people directory opt-in only", (await call(anon, "listPeople", { role: "all", category: "All", search: "", page: 1, pageSize: 20 })).total === 2);
const authorPublicId = await publicIdOf(author);
const builderPublicId = await publicIdOf(builder);
const authorProfile = await call(anon, "getPublicProfile", { publicId: authorPublicId });
const builderProfile = await call(anon, "getPublicProfile", { publicId: builderPublicId });
check("public profile counts visible only", authorProfile.counts.needsSubmitted === 1 && builderProfile.counts.completedSolutions === 1 && builderProfile.counts.proposalsByState.completed === 1);
const profileCard = await call(anon, "getShareCard", { kind: "profile", id: 0, publicId: builderPublicId });
check("profile share card real record", profileCard.title === "Builder" && profileCard.stats.find((s) => s.key === "completed")?.value === 1);
const authorAlerts = await call(author, "listNotifications", { page: 1, pageSize: 20 });
check("author notifications recorded once per event", authorAlerts.total > 0 && new Set(authorAlerts.notifications.map((n) => n.id)).size === authorAlerts.notifications.length);
check("unread count matches list total before reading", (await call(author, "getUnreadNotificationCount")).unreadCount === authorAlerts.unreadCount);
await call(author, "markAllNotificationsRead");
check("mark all read clears unread", (await call(author, "getUnreadNotificationCount")).unreadCount === 0);
const ownerExport = await call(owner, "exportOwnerData", { format: "json", cursor: "", pageSize: 1000 });
check("owner export complete without identity keys", ownerExport.complete === true && !ownerExport.content.includes("peer:author") && !ownerExport.content.includes("peer:builder"));
const memberExport = await call(author, "exportMyData", { cursor: "", pageSize: 1000 });
check("member export own records only", memberExport.complete === true && memberExport.content.includes("NEED-0001") && !memberExport.content.includes("peer:builder"));
check("owner analytics and brief load", (await call(owner, "getOwnerAnalytics")).needsVisible >= 1 && (await call(owner, "getOwnerDailyBrief")).priorities.length === 8);

// Privacy: hidden, withdrawn, held and suspended content.
const hiddenAuthor = ctx(peer("hidden-author", "Hidden Author"));
await call(hiddenAuthor, "updateProfile", { displayName: "Hidden Author", bio: "Privacy check." });
const hiddenNeed = await call(hiddenAuthor, "submitNeed", needArgs(
  "Hidden moderation privacy record for lantern repairs",
  "Workshop members cannot find lantern repair help, so this record checks moderation hiding across every public surface.",
  "Community",
));
await call(supporter, "toggleSupport", { needId: hiddenNeed.id, supported: true });
await call(commenter, "addComment", { needId: hiddenNeed.id, content: "This comment must disappear with the hidden need." });
const hiddenNeedProposal = await call(builder, "submitProposal", proposalArgs(hiddenNeed.id, "Lantern repair directory proposal"));
await call(owner, "adminAction", { kind: "hide_need", id: hiddenNeed.id });
check("hidden need absent from board search and home",
  (await call(anon, "listNeeds", { search: "lantern repairs", filter: "latest", category: "All", page: 1, pageSize: 20 })).total === 0 &&
  !(await call(anon, "getHome")).recent.some((n) => n.id === hiddenNeed.id));
await expectError("hidden need detail refused to visitor", call(anon, "getNeed", { id: hiddenNeed.id }), "does not exist");
await expectError("hidden need detail refused to author", call(hiddenAuthor, "getNeed", { id: hiddenNeed.id }), "does not exist");
check("hidden need detail owner only", (await call(owner, "getNeed", { id: hiddenNeed.id })).need.hidden === true);
await expectError("hidden need share refused even owner", call(owner, "getShareCard", { kind: "need", id: hiddenNeed.id, publicId: "" }), "not available");
await expectError("hidden need support refused", call(member, "toggleSupport", { needId: hiddenNeed.id, supported: true }), "does not exist");
await expectError("hidden need comment refused", call(member, "addComment", { needId: hiddenNeed.id, content: "A comment on hidden content must be refused." }), "does not exist");
await expectError("hidden proposal workspace refused", call(anon, "getProposal", { id: hiddenNeedProposal.id }));
const hiddenAuthorProfile = await call(anon, "getPublicProfile", { publicId: await publicIdOf(hiddenAuthor) });
check("hidden need excluded from author profile counts", hiddenAuthorProfile.counts.needsSubmitted === 0 && hiddenAuthorProfile.needs.length === 0);

const withdrawnAuthor = ctx(peer("withdrawn-author", "Withdrawn Author"));
await call(withdrawnAuthor, "updateProfile", { displayName: "Withdrawn Author", bio: "Privacy check." });
const withdrawnNeed = await call(withdrawnAuthor, "submitNeed", needArgs(
  "Withdrawn author privacy record for telescope lending",
  "Astronomy members cannot borrow telescopes safely, so this record checks withdrawal privacy across public surfaces.",
  "Education",
));
await call(supporter, "toggleSupport", { needId: withdrawnNeed.id, supported: true });
await call(commenter, "addComment", { needId: withdrawnNeed.id, content: "This withdrawn discussion must stay private." });
await call(withdrawnAuthor, "withdrawNeed", { needId: withdrawnNeed.id });
const withdrawnTombstone = await call(anon, "getNeed", { id: withdrawnNeed.id });
check("withdrawn tombstone leaks no content", withdrawnTombstone.need.withdrawn === true && withdrawnTombstone.need.title === "This need was withdrawn by its author" && withdrawnTombstone.need.description === "" && withdrawnTombstone.need.authorName === "" && withdrawnTombstone.comments.length === 0 && withdrawnTombstone.timeline.length === 0);
check("withdrawn need absent from board and home",
  (await call(anon, "listNeeds", { search: "telescope lending", filter: "latest", category: "All", page: 1, pageSize: 20 })).total === 0 &&
  !(await call(anon, "getHome")).recent.some((n) => n.id === withdrawnNeed.id));
check("withdrawn history author and owner only",
  (await call(withdrawnAuthor, "getNeed", { id: withdrawnNeed.id })).timeline.length >= 2 &&
  (await call(owner, "getNeed", { id: withdrawnNeed.id })).timeline.length >= 2);
await expectError("withdrawn share refused", call(anon, "getShareCard", { kind: "need", id: withdrawnNeed.id, publicId: "" }), "not available");
await expectError("withdrawn support refused", call(member, "toggleSupport", { needId: withdrawnNeed.id, supported: true }), "withdrawn");
await expectError("withdrawn comment refused", call(member, "addComment", { needId: withdrawnNeed.id, content: "A comment after withdrawal must be refused." }), "withdrawn");
const withdrawnProfile = await call(anon, "getPublicProfile", { publicId: await publicIdOf(withdrawnAuthor) });
check("withdrawn need excluded from profile counts", withdrawnProfile.counts.needsSubmitted === 0 && withdrawnProfile.needs.length === 0);

const heldAuthor = ctx(peer("held-author", "Held Author"));
await call(heldAuthor, "updateProfile", { displayName: "Held Author", bio: "Privacy check." });
const heldNeed = await call(heldAuthor, "submitNeed", needArgs(
  "Held link review record for orchard irrigation",
  "Orchard growers share irrigation links https://example.com/one and https://example.com/two without context, so readers cannot tell which guidance is safe.",
  "Other",
  "https://example.com/three",
));
check("link-heavy first need held", heldNeed.held === true && heldNeed.holdReason === "link_heavy_first_post");
check("held need absent from board and home",
  (await call(anon, "listNeeds", { search: "orchard irrigation", filter: "latest", category: "All", page: 1, pageSize: 20 })).total === 0 &&
  !(await call(anon, "getHome")).recent.some((n) => n.id === heldNeed.id));
await expectError("held need detail refused to visitor", call(anon, "getNeed", { id: heldNeed.id }), "does not exist");
await expectError("held need detail refused to member", call(member, "getNeed", { id: heldNeed.id }), "does not exist");
const heldAuthorDetail = await call(heldAuthor, "getNeed", { id: heldNeed.id });
check("held need visible to author with reason", heldAuthorDetail.need.held === true && heldAuthorDetail.need.holdReason === "link_heavy_first_post");
check("held need visible to owner", (await call(owner, "getNeed", { id: heldNeed.id })).need.held === true);
await expectError("held share refused", call(heldAuthor, "getShareCard", { kind: "need", id: heldNeed.id, publicId: "" }), "not available");
const heldProfile = await call(anon, "getPublicProfile", { publicId: await publicIdOf(heldAuthor) });
check("held need excluded from profile counts", heldProfile.counts.needsSubmitted === 0);

const privacyNeedAuthor = ctx(peer("privacy-author", "Privacy Author"));
const privacyNeed = await call(privacyNeedAuthor, "submitNeed", needArgs(
  "Visible privacy host for railway timetable alerts",
  "Railway passengers cannot tell which timetable alert is current, so this visible record hosts held and hidden child content checks.",
  "User Experience",
));
const heldCommenter = ctx(peer("held-commenter", "Held Commenter"));
const heldComment = await call(heldCommenter, "addComment", { needId: privacyNeed.id, content: "Two links https://example.com/a and https://example.com/b need review first." });
check("link-heavy first comment held", heldComment.held === true);
const publicPrivacyDetail = await call(anon, "getNeed", { id: privacyNeed.id });
check("held comment excluded publicly and from count", publicPrivacyDetail.comments.length === 0 && publicPrivacyDetail.need.commentCount === 0);
const heldCommentAuthorDetail = await call(heldCommenter, "getNeed", { id: privacyNeed.id });
check("held comment visible to author with reason", heldCommentAuthorDetail.comments[0]?.held === true && Boolean(heldCommentAuthorDetail.comments[0]?.holdReason));
check("held comment visible to owner", (await call(owner, "getNeed", { id: privacyNeed.id })).comments[0]?.held === true);
const heldBuilder = ctx(peer("held-builder", "Held Builder"));
// Step 42 correction, proven not assumed: since Step 38 the validated
// demo and repository link fields do not count toward the link-heavy
// hold, so an honest new builder with both structured links publishes.
// The held case must carry two free-text links, which still hold.
const heldProposal = await call(heldBuilder, "submitProposal", proposalArgs(privacyNeed.id, "Railway alert record with reviewed links", {
  solution: "Build a public record with evidence at https://example.com/one and https://example.com/two for community checking today.",
  repoUrl: "https://example.com/repo",
}));
check("link-heavy first proposal held", heldProposal.held === true);
const publicAfterHeldProposal = await call(anon, "getNeed", { id: privacyNeed.id });
check("held proposal excluded publicly and from count", publicAfterHeldProposal.proposals.length === 0 && publicAfterHeldProposal.need.proposalCount === 0);
await expectError("held proposal workspace refused publicly", call(anon, "getProposal", { id: heldProposal.id }));
check("held proposal absent from builds and compare",
  !(await call(anon, "listBuilds", { page: 1, pageSize: 50 })).proposals.some((p) => p.id === heldProposal.id) &&
  !(await call(anon, "compareProposals", { needId: privacyNeed.id })).proposals.some((p) => p.id === heldProposal.id));

const visibleCommenter = ctx(peer("visible-commenter", "Visible Commenter"));
await call(visibleCommenter, "addComment", { needId: privacyNeed.id, content: "This visible comment will be hidden by moderation." });
const visibleCommentId = Number((await sqlOne("SELECT id FROM comments WHERE need_id = ? AND hidden = 0 ORDER BY id DESC LIMIT 1", [privacyNeed.id])).id);
await call(owner, "adminAction", { kind: "hide_comment", id: visibleCommentId });
const afterHiddenComment = await call(anon, "getNeed", { id: privacyNeed.id });
check("moderation-hidden comment excluded publicly and from count", !afterHiddenComment.comments.some((c) => c.id === visibleCommentId) && afterHiddenComment.need.commentCount === 0);
const visibleBuilder = ctx(peer("visible-builder", "Visible Builder"));
const visibleProposal = await call(visibleBuilder, "submitProposal", proposalArgs(privacyNeed.id, "Railway timetable alert workspace"));
await call(owner, "adminAction", { kind: "hide_proposal", id: visibleProposal.id });
const afterHiddenProposal = await call(anon, "getNeed", { id: privacyNeed.id });
check("moderation-hidden proposal excluded publicly and from count", !afterHiddenProposal.proposals.some((p) => p.id === visibleProposal.id) && afterHiddenProposal.need.proposalCount === 0);
await expectError("hidden proposal workspace refused publicly", call(anon, "getProposal", { id: visibleProposal.id }));
check("hidden proposal absent from builds compare solutions",
  !(await call(anon, "listBuilds", { page: 1, pageSize: 50 })).proposals.some((p) => p.id === visibleProposal.id) &&
  !(await call(anon, "compareProposals", { needId: privacyNeed.id })).proposals.some((p) => p.id === visibleProposal.id) &&
  !(await call(anon, "listSolutions", { search: "railway", page: 1, pageSize: 50 })).solutions.some((p) => p.id === visibleProposal.id));

const suspended = ctx(peer("suspended", "Suspended Member"));
await call(suspended, "updateProfile", { displayName: "Suspended Member", bio: "This bio must not leak while suspended." });
await call(suspended, "updateAvailability", { openToBuild: true, openToTest: true, categories: ["Education"], skillsText: "Suspended skills", availabilityNote: "Must disappear." });
const suspendedPublicId = await publicIdOf(suspended);
await call(owner, "adminAction", { kind: "suspend_user", targetKey: "peer:suspended", reason: "Step 25 sandbox suspension." });
const suspendedProfile = await call(anon, "getPublicProfile", { publicId: suspendedPublicId });
check("suspended profile neutral and empty", suspendedProfile.state === "unavailable" && suspendedProfile.displayName === "" && suspendedProfile.bio === "" && suspendedProfile.counts.needsSubmitted === 0);
check("suspended member absent from people", !(await call(anon, "listPeople", { role: "all", category: "All", search: "Suspended", page: 1, pageSize: 20 })).people.some((p) => p.publicId === suspendedPublicId));
await expectError("suspended share profile refused", call(anon, "getShareCard", { kind: "profile", id: 0, publicId: suspendedPublicId }));
await expectError("suspended need write refused", call(suspended, "submitNeed", needArgs("Suspended member need attempt", "A suspended account describes a problem but every write must be rejected on the server.")), "suspended");
await expectError("suspended comment refused", call(suspended, "addComment", { needId: privacyNeed.id, content: "Suspended comment attempt." }), "suspended");
await expectError("suspended support refused", call(suspended, "toggleSupport", { needId: privacyNeed.id, supported: true }), "suspended");
await expectError("suspended follow refused", call(suspended, "setFollow", { needId: privacyNeed.id, following: true }), "suspended");
await expectError("suspended proposal refused", call(suspended, "submitProposal", proposalArgs(privacyNeed.id, "Suspended proposal attempt")), "suspended");
await expectError("suspended report refused", call(suspended, "submitReport", { targetType: "need", targetId: privacyNeed.id, reason: "spam", details: "Suspended report attempt." }), "suspended");
await expectError("suspended profile edit refused", call(suspended, "updateProfile", { displayName: "Still Suspended", bio: "" }), "suspended");
await expectError("suspended availability opt-in refused", call(suspended, "updateAvailability", { openToBuild: true, openToTest: false, categories: [], skillsText: "", availabilityNote: "" }), "suspended");

// Anonymous and non-owner refusal across write and owner surfaces.
const anonWrites = [
  ["toggleSupport", { needId: privacyNeed.id, supported: true }],
  ["setFollow", { needId: privacyNeed.id, following: true }],
  ["addComment", { needId: privacyNeed.id, content: "Anonymous comment attempt." }],
  ["submitProposal", proposalArgs(privacyNeed.id, "Anonymous proposal attempt")],
  ["submitFeedback", feedbackArgs(testing.id)],
  ["submitReport", { targetType: "need", targetId: privacyNeed.id, reason: "spam", details: "Anonymous report attempt." }],
  ["updateProfile", { displayName: "Anonymous", bio: "" }],
  ["updateAvailability", { openToBuild: true, openToTest: false, categories: [], skillsText: "", availabilityNote: "" }],
  ["markAllNotificationsRead", {}],
  ["exportMyData", { cursor: "", pageSize: 10 }],
];
for (const [name, args] of anonWrites) await expectError(`anonymous ${name} refused`, call(anon, name, args));
check("anonymous unread is signed-out zero", JSON.stringify(await call(anon, "getUnreadNotificationCount")) === JSON.stringify({ unreadCount: 0, signedIn: false }));
for (const [label, c] of [["anonymous", anon], ["member", member]]) {
  await expectError(`${label} analytics refused`, call(c, "getOwnerAnalytics"), "restricted to the platform owner");
  await expectError(`${label} daily brief refused`, call(c, "getOwnerDailyBrief"), "restricted to the platform owner");
  await expectError(`${label} owner export refused`, call(c, "exportOwnerData", { format: "json", cursor: "", pageSize: 10 }), "restricted to the platform owner");
  const admin = await call(c, "getAdmin", { cursors: {} });
  check(`${label} admin queues empty`, admin.isOwner === false && Object.values(admin.queueCounts).every((n) => n === 0) && admin.riskQueue.length === 0 && admin.reports.length === 0);
}
const logBeforeRefusal = await sqlCount("SELECT count(*) n FROM moderation_log");
await expectError("member moderation action refused", call(member, "adminAction", { kind: "hide_need", id: privacyNeed.id }), "restricted to the platform owner");
check("refused moderation wrote no log", (await sqlCount("SELECT count(*) n FROM moderation_log")) === logBeforeRefusal);
await expectError("non-author edit refused", call(member, "editNeed", { needId: privacyNeed.id, ...needArgs("Member edit attempt on railway alerts", "A non-author tries to rewrite the railway timetable problem and must be refused by the server.", "User Experience") }));
await expectError("non-author withdraw refused", call(member, "withdrawNeed", { needId: privacyNeed.id }));
await expectError("non-builder progress refused", call(member, "addProgressUpdate", { proposalId: proposal.id, content: "Member progress attempt.", evidenceUrl: "" }));
await expectError("non-builder testing manage refused", call(member, "manageTestingRequest", { testingRequestId: testing.id, action: "close", deadline: "" }));
await call(reporter, "submitReport", { targetType: "need", targetId: privacyNeed.id, reason: "other", details: "Owner-only report visibility check." });
check("report visible to owner only", (await call(owner, "getAdmin", { cursors: {} })).queueCounts.reports === 1 && (await call(member, "getAdmin", { cursors: {} })).queueCounts.reports === 0);

// Malformed input: every action schema plus field-level abuse cases.
const actionNames = Object.keys(Actions).sort();
let malformedRejected = 0;
for (const name of actionNames) {
  for (const bad of [null, [], "not-an-object", 42]) {
    try {
      Actions[name].request.parse(bad);
    } catch {
      malformedRejected++;
    }
  }
}
check("every action rejects malformed request bodies", malformedRejected === actionNames.length * 4, `${malformedRejected}/${actionNames.length * 4} across ${actionNames.length} actions`);
const malformedCases = [
  ["negative need id", () => call(anon, "getNeed", { id: -1 })],
  ["fractional proposal id", () => call(anon, "getProposal", { id: 1.5 })],
  ["oversized need title", () => call(author, "submitNeed", needArgs("x".repeat(101), "A long title case with enough description detail to isolate the title limit."))],
  ["invalid category", () => call(author, "submitNeed", needArgs("Invalid category record for testing", "A record with an invalid category must be refused before it reaches storage.", "Not A Category"))],
  ["oversized comment", () => call(commenter, "addComment", { needId: privacyNeed.id, content: "x".repeat(1001) })],
  ["invalid proposal demo URL", () => call(builder, "submitProposal", proposalArgs(privacyNeed.id, "Unsafe demo link proposal", { demoUrl: "javascript:alert(1)" }))],
  ["invalid progress evidence URL", () => call(builder, "addProgressUpdate", { proposalId: proposal.id, content: "Unsafe evidence link attempt.", evidenceUrl: "data:text/html,hello" })],
  ["invalid feedback rating", () => call(member, "submitFeedback", feedbackArgs(testing.id, { rating: 6 }))],
  ["invalid feedback enum", () => call(member, "submitFeedback", feedbackArgs(testing.id, { easyToUse: "maybe" }))],
  ["past testing deadline", () => call(builder, "createTestingRequest", { proposalId: proposal.id, productName: "Past Deadline", whatToTest: "Check a past deadline is refused clearly.", whoCanTest: "Members", instructions: "Open the demo and report the result.", limitations: "Sandbox only.", demoUrl: "https://example.com/build", deadline: new Date(Date.now() - 86400000).toISOString(), testerTarget: 1 })],
  ["invalid testing deadline text", () => call(builder, "createTestingRequest", { proposalId: proposal.id, productName: "Invalid Deadline", whatToTest: "Check an invalid deadline is refused clearly.", whoCanTest: "Members", instructions: "Open the demo and report the result.", limitations: "Sandbox only.", demoUrl: "https://example.com/build", deadline: "next Friday", testerTarget: 1 })],
  ["zero tester target", () => call(builder, "createTestingRequest", { proposalId: proposal.id, productName: "Zero Target", whatToTest: "Check a zero tester target is refused clearly.", whoCanTest: "Members", instructions: "Open the demo and report the result.", limitations: "Sandbox only.", demoUrl: "https://example.com/build", deadline: "", testerTarget: 0 })],
  ["invalid report reason", () => call(reporter, "submitReport", { targetType: "need", targetId: privacyNeed.id, reason: "rude", details: "" })],
  ["fake screenshot", () => call(ctx(peer("fake-shot", "Fake Shot")), "submitNeed", { ...needArgs("Fake screenshot record for upload safety", "A disguised screenshot file must be refused before any public record is created.", "Security and Reliability"), screenshot: { dataBase64: Buffer.from("not an image").toString("base64"), mimeType: "image/png" } })],
  ["oversized search", () => call(anon, "listNeeds", { search: "x".repeat(201), filter: "latest", category: "All", page: 1, pageSize: 20 })],
  ["oversized cursor", () => call(anon, "listNeeds", { search: "", filter: "latest", category: "All", page: 1, pageSize: 20, cursor: "x".repeat(2001) })],
];
for (const [name, run] of malformedCases) await expectError(`malformed ${name} refused`, run());

// Counts reconciled against SQL after the full mixed-visibility run.
const visibleNeeds = await sqlCount("SELECT count(*) n FROM needs WHERE hidden = 0 AND withdrawn_at IS NULL");
const buildingNeeds = await sqlCount("SELECT count(*) n FROM needs WHERE hidden = 0 AND withdrawn_at IS NULL AND status = 'building'");
const openTesting = await sqlCount(`SELECT count(*) n FROM testing_requests tr
  JOIN proposals p ON p.id = tr.proposal_id JOIN needs n ON n.id = p.need_id
  WHERE tr.status = 'open' AND (tr.deadline_at IS NULL OR tr.deadline_at > ?) AND p.hidden = 0 AND n.hidden = 0 AND n.withdrawn_at IS NULL`, [Date.now()]);
const completedSolutions = await sqlCount(`SELECT count(*) n FROM proposals p JOIN needs n ON n.id = p.need_id
  WHERE p.hidden = 0 AND p.status = 'completed' AND n.hidden = 0 AND n.withdrawn_at IS NULL`);
const finalHome = await call(anon, "getHome");
check("home counts reconcile with SQL", finalHome.counts.totalNeeds === visibleNeeds && finalHome.counts.building === buildingNeeds && finalHome.counts.testing === openTesting && finalHome.counts.completed === completedSolutions,
  JSON.stringify({ home: finalHome.counts, visibleNeeds, buildingNeeds, openTesting, completedSolutions }));
check("board total reconciles with SQL", (await call(anon, "listNeeds", { search: "", filter: "latest", category: "All", page: 1, pageSize: 50 })).total === visibleNeeds);
const visibleProposals = await sqlCount(`SELECT count(*) n FROM proposals p JOIN needs n ON n.id = p.need_id
  WHERE p.hidden = 0 AND n.hidden = 0 AND n.withdrawn_at IS NULL`);
check("builds total reconciles with SQL", (await call(anon, "listBuilds", { page: 1, pageSize: 50 })).total === visibleProposals);
const solutionProposals = await sqlCount(`SELECT count(*) n FROM proposals p JOIN needs n ON n.id = p.need_id
  WHERE p.hidden = 0 AND p.status IN ('testing','completed') AND n.hidden = 0 AND n.withdrawn_at IS NULL`);
check("solutions total reconciles with SQL", (await call(anon, "listSolutions", { search: "", page: 1, pageSize: 50 })).total === solutionProposals);
const allTesting = await sqlCount(`SELECT count(*) n FROM testing_requests tr
  JOIN proposals p ON p.id = tr.proposal_id JOIN needs n ON n.id = p.need_id
  WHERE p.hidden = 0 AND n.hidden = 0 AND n.withdrawn_at IS NULL`);
check("testing total reconciles with SQL", (await call(anon, "listTesting", { filter: "all", category: "All", page: 1, pageSize: 50 })).total === allTesting);
const directoryPeople = await sqlCount(`SELECT count(*) n FROM profiles p
  WHERE (p.open_to_build = 1 OR p.open_to_test = 1)
  AND NOT EXISTS (SELECT 1 FROM suspensions s WHERE s.identity_key = p.identity_key)`);
check("people total reconciles with SQL", (await call(anon, "listPeople", { role: "all", category: "All", search: "", page: 1, pageSize: 50 })).total === directoryPeople);
const mainDetailFinal = await call(anon, "getNeed", { id: mainNeed.id });
check("main need child counts reconcile with SQL",
  mainDetailFinal.need.supporterCount === await sqlCount("SELECT count(*) n FROM supports WHERE need_id = ?", [mainNeed.id]) &&
  mainDetailFinal.need.followerCount === await sqlCount("SELECT count(*) n FROM follows WHERE need_id = ? AND active = 1", [mainNeed.id]) &&
  mainDetailFinal.need.commentCount === await sqlCount("SELECT count(*) n FROM comments WHERE need_id = ? AND hidden = 0 AND deleted_at IS NULL", [mainNeed.id]) &&
  mainDetailFinal.need.proposalCount === await sqlCount("SELECT count(*) n FROM proposals WHERE need_id = ? AND hidden = 0", [mainNeed.id]));
const analytics = await call(owner, "getOwnerAnalytics");
check("analytics totals reconcile with SQL", analytics.needsVisible === visibleNeeds && analytics.proposalsByState.find((row) => row.state === "completed")?.count === completedSolutions,
  JSON.stringify({ needsVisible: analytics.needsVisible, proposalsByState: analytics.proposalsByState, visibleNeeds, completedSolutions }));

// Source gate: dead controls, unsafe HTML sinks, labels and launch docs.
const appSource = await readFile(new URL("client/src/App.tsx", root), "utf8");
const shareSource = await readFile(new URL("client/src/share-card.tsx", root), "utf8");
let buttonCount = 0;
let linkCount = 0;
let formCount = 0;
let fieldCount = 0;
const controlIssues = [];
for (const [file, source] of [["client/src/App.tsx", appSource], ["client/src/share-card.tsx", shareSource]]) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const labelTargets = new Set();
  const collectLabels = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (node.tagName.getText(sf) === "label") {
        const htmlFor = node.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.text === "htmlFor");
        if (htmlFor?.initializer) labelTargets.add(htmlFor.initializer.getText(sf));
      }
    }
    node.forEachChild(collectLabels);
  };
  collectLabels(sf);
  const attr = (node, name) => node.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.text === name);
  const attrValue = (node, name) => {
    const found = attr(node, name);
    if (!found) return "";
    if (!found.initializer) return "true";
    return ts.isStringLiteral(found.initializer) ? found.initializer.text : found.initializer.getText(sf);
  };
  const visit = (node, parents = []) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      if (tag === "button") {
        buttonCount++;
        if (!attr(node, "onClick") && attrValue(node, "type") !== "submit") controlIssues.push(`${file}:${line} button without handler`);
        if (attrValue(node, "type") === "submit" && !parents.includes("form")) controlIssues.push(`${file}:${line} submit outside form`);
      }
      if (tag === "a") {
        linkCount++;
        const href = attrValue(node, "href");
        if (!href || href === "#" || href.startsWith("javascript:")) controlIssues.push(`${file}:${line} placeholder link`);
      }
      if (tag === "form") {
        formCount++;
        if (!attr(node, "onSubmit")) controlIssues.push(`${file}:${line} form without onSubmit`);
      }
      if (["input", "select", "textarea"].includes(tag)) {
        fieldCount++;
        const idSource = attr(node, "id")?.initializer?.getText(sf) ?? "";
        const labelled = attr(node, "aria-label") || attr(node, "aria-labelledby") || parents.includes("label") || (idSource && labelTargets.has(idSource));
        if (!labelled) controlIssues.push(`${file}:${line} ${tag} without label`);
      }
    }
    const tag = ts.isJsxElement(node) ? node.openingElement.tagName.getText(sf) : null;
    node.forEachChild((child) => visit(child, tag ? [...parents, tag] : parents));
  };
  visit(sf);
}
check("dead control scan clean", controlIssues.length === 0, controlIssues.join("; "));
check("no unsafe HTML sink in client", !appSource.includes("dangerouslySetInnerHTML") && !shareSource.includes("dangerouslySetInnerHTML") && !appSource.includes(".innerHTML") && !shareSource.includes(".innerHTML"));
const gateLabels = [
  "1. Owner enables public sharing",
  "2. Visitor retest: home, NEED-0001 and profile",
  "3. Launch announcement by Rohan himself",
  "4. Invite first builders and testers",
  "5. Watch the moderation daily brief",
  "6. Export the first backup",
];
const gatePositions = gateLabels.map((label) => appSource.indexOf(label));
check("launch gate list present in order", gatePositions.every((pos) => pos >= 0) && gatePositions.every((pos, i) => i === 0 || pos > gatePositions[i - 1]), gatePositions.join(","));
check("English launch invite ready with marked link place",
  appSource.includes("[PASTE THE REAL PUBLIC LINK HERE]") &&
  appSource.includes("independent community project, not official") &&
  appSource.includes("no wallet, payments or rewards"));
check("Chinese launch invite ready with marked link place",
  appSource.includes("[在此粘贴真实公开链接]") &&
  appSource.includes("独立社区项目，并非 TapeOut 官方项目") &&
  appSource.includes("不需要钱包，没有付款或奖励承诺"));
check("step 25 documentation present", appSource.includes("Step 25 final verification and launch preparation") && appSource.includes("Still NOT VERIFIED after Step 25"));

let i18n = { keys: 0, missing: -1, empty: -1, placeholders: -1 };
try {
  const output = execFileSync(process.execPath, ["scripts/check-i18n.mjs"], { cwd: new URL(".", root), encoding: "utf8" });
  const keyMatch = output.match(/interface keys: (\d+)/);
  const parityMatch = output.match(/missing: (\d+), empty: (\d+), placeholder mismatches: (\d+)/);
  i18n = {
    keys: Number(keyMatch?.[1] ?? 0),
    missing: Number(parityMatch?.[1] ?? -1),
    empty: Number(parityMatch?.[2] ?? -1),
    placeholders: Number(parityMatch?.[3] ?? -1),
  };
} catch (error) {
  failures.push(`i18n parity command failed: ${String(error?.stdout ?? error?.message ?? error).slice(0, 500)}`);
}
check("i18n parity clean", i18n.keys > 0 && i18n.missing === 0 && i18n.empty === 0 && i18n.placeholders === 0, JSON.stringify(i18n));

console.log(JSON.stringify({
  checks,
  failures,
  actions: actionNames.length,
  malformedRejected,
  controls: { buttons: buttonCount, links: linkCount, forms: formCount, fields: fieldCount },
  i18n,
  reconciled: { visibleNeeds, buildingNeeds, openTesting, completedSolutions, visibleProposals, solutionProposals, allTesting, directoryPeople },
}, null, 2));
if (failures.length) process.exitCode = 1;
