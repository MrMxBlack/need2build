// Step 40 history and timeline truth.
//
// Isolated in-memory database from the shipped migrations, built server
// actions, test identities only. Drives a full need life and verifies every
// history event appended once, in order, with the correct actor; no event
// for refused or no-op actions; edit events naming changed fields only;
// moderation and hidden or withdrawn history visible to the right people
// only; support and follow counts reconciling with history; the milestone,
// progress, testing, feedback and completion chain; damaged and future
// event rows; long-history pagination; and owner history export matching
// the screen. It never opens the live app.db.
// Build first so server/dist/actions.js matches source.
// Run: bun scripts/step40-history-timeline-check.mjs
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";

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
const peer = (id, name) => ({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: id, name: name ?? id.replaceAll("-", " "), role: "use", isOwner: false });
const anon = ctx(undefined);
const owner = ctx({ source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true });
const person = (id, name) => ctx(peer(id, name));

async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  actionCalls++;
  try {
    return action.response.parse(await action.handler(c, action.request.parse(args)));
  } catch (error) {
    if (process.env.STEP40_DEBUG) console.error("call failed", name, JSON.stringify(args), String(error?.message ?? error));
    throw error;
  }
}
async function attempt(c, name, args = {}) {
  try {
    return { ok: true, value: await call(c, name, args) };
  } catch (error) {
    return { ok: false, message: String(error?.message ?? error) };
  }
}
async function expectError(name, promise, includes = "") {
  let r;
  try {
    r = { ok: true, value: await promise };
  } catch (error) {
    r = { ok: false, message: String(error?.message ?? error) };
  }
  check(name, !r.ok && (!includes || r.message.includes(includes)), r.ok ? "expected an error" : r.message);
}
async function sql(text, args = []) {
  return (await client.execute({ sql: text, args })).rows;
}
async function sqlOne(text, args = []) {
  return (await sql(text, args))[0] ?? {};
}
const admin = (kind, rest = {}) =>
  call(owner, "adminAction", { kind, id: 0, relatedId: 0, targetKey: "", reason: "", ...rest });
const detail = (c, id) => call(c, "getNeed", { id });
const rawEvents = (needId) =>
  sql("SELECT id, proposal_id, event_type, description, actor_key, evidence_url, created_at FROM timeline_events WHERE need_id = ? ORDER BY id", [needId]);
const rawCount = async (needId) =>
  Number((await sqlOne("SELECT COUNT(*) AS n FROM timeline_events WHERE need_id = ?", [needId])).n);
async function expectNoEvent(name, needId, promise) {
  const before = await rawCount(needId);
  let result;
  try {
    result = { ok: true, value: await promise };
  } catch (error) {
    result = { ok: false, message: String(error?.message ?? error) };
  }
  const after = await rawCount(needId);
  check(name, after === before, `events ${before} -> ${after}${result.ok ? "" : ` (${result.message})`}`);
  return result;
}

let seq = 0;
const uniqueWords = (seed, n = 18) => Array.from({ length: n }, (_, i) => `topic${seed}word${i}`).join(" ");
const needArgs = (overrides = {}) => {
  seq++;
  return {
    title: `History truth discovery variant ${seq} for projects`,
    description: `People cannot tell which TapeOut ecosystem projects are active today in variant ${seq}, so useful work stays hidden and repeated questions fill community spaces. ${uniqueWords(seq)}`,
    whyItMatters: "A trusted directory helps members find active projects and builders find real users.",
    whoExperiences: "TapeOut community members, builders and testers",
    successDefinition: "A visitor can find an active project, its owner and its current status within one minute.",
    category: "Circuit Ecosystem",
    referenceUrl: "",
    ...overrides,
  };
};
const proposalArgs = (needId, overrides = {}) => {
  seq++;
  return {
    needId,
    title: `Verified history directory build ${seq}`,
    solution: `Build a public directory variant ${seq} where every project record carries owner, status, evidence links and a visible update history for community checking. ${uniqueWords(seq + 500)}`,
    whatWillBeBuilt: "Searchable project records, status filters and public evidence pages.",
    technicalApproach: "Server stored records with append only history and moderation controls.",
    timeline: "Two weeks",
    limitations: "Project owners must keep their own status current.",
    demoUrl: "https://example.com/directory",
    repoUrl: "",
    ...overrides,
  };
};
const testingArgs = (proposalId, overrides = {}) => ({
  proposalId,
  productName: "History Directory test build",
  whatToTest: "Search for an active project and check whether its status and evidence are clear.",
  whoCanTest: "Phone and desktop community members",
  instructions: "Open the demo, search in English and Chinese, then report what worked and what failed.",
  limitations: "Only the first public records are included in this test build.",
  demoUrl: "https://example.com/directory",
  deadline: "",
  testerTarget: 3,
  ...overrides,
});
let fbSeq = 0;
const feedbackArgs = (testingRequestId, overrides = {}) => {
  fbSeq++;
  return {
    testingRequestId, easyToUse: "yes", solvedProblem: "partly",
    whatWorked: `The directory search found the active project quickly in round ${fbSeq}. ${uniqueWords(fbSeq + 900, 10)}`,
    whatFailed: `One status label was hard to understand on a phone in round ${fbSeq}.`,
    improvements: `Explain each status beside the project record in round ${fbSeq}.`,
    useAgain: "yes", bugReport: "", device: "phone", platform: "android",
    issueType: "usability", rating: 4,
    ...overrides,
  };
};
const move = (c, proposalId, status, extra = {}) =>
  call(c, "updateProposalStatus", { proposalId, status, evidenceUrl: "", completionNote: "", ...extra });
const dayIso = (days) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
// New accounts may post two needs an hour; each extra sandbox need gets its
// own author so the history checks never trip the honest rate limit.
let authorSeq = 0;
const freshAuthor = (label) => person(`history-${label}-${++authorSeq}`, `History ${label} ${authorSeq}`);

// ---- 1. A full need life, exact event sequence and actors -----------------
const author = person("history-author", "History Author");
const supporter = person("history-supporter", "History Supporter");
const follower = person("history-follower", "History Follower");
const builder = person("history-builder", "History Builder");
const tester = person("history-tester", "History Tester");
const other = person("history-other", "History Other");

const mainNeedArgs = needArgs({ referenceUrl: "https://example.com/original-reference" });
const mainNeed = await call(author, "submitNeed", mainNeedArgs);
check("need submission is not held and starts history with one event",
  !mainNeed.held && (await rawCount(mainNeed.id)) === 1);
{
  const [event] = await rawEvents(mainNeed.id);
  const shown = await detail(anon, mainNeed.id);
  check("submitted event actor, evidence and screen copy agree",
    event.event_type === "need_submitted" && event.actor_key === "peer:history-author" &&
    event.evidence_url === "https://example.com/original-reference" &&
    shown.timeline.length === 1 && shown.timeline[0].actorName === "History Author" &&
    shown.timeline[0].evidenceUrl === event.evidence_url);
  check("detail carries the exact visible history total", shown.timelineTotal === 1,
    `timelineTotal=${shown.timelineTotal}`);
}

// Refused and no-op actions before any real activity append nothing.
await expectNoEvent("signed-out support appends no event", mainNeed.id,
  call(anon, "toggleSupport", { needId: mainNeed.id, supported: true }));
await expectNoEvent("non-author need edit appends no event", mainNeed.id,
  call(other, "editNeed", { needId: mainNeed.id, ...mainNeedArgs, title: "A title another member tries to set" }));
const noopNeedEdit = await expectNoEvent("unchanged need edit appends no event", mainNeed.id,
  call(author, "editNeed", { needId: mainNeed.id, ...mainNeedArgs }));
check("unchanged need edit reports changed false", noopNeedEdit.ok && noopNeedEdit.value.changed === false);
await expectNoEvent("invalid need edit appends no event", mainNeed.id,
  call(author, "editNeed", { needId: mainNeed.id, ...mainNeedArgs, title: "short" }));

// Support, withdrawal, re-support and follow reconcile with counts.
// Step 65: the author cannot support their own need, so the second
// supporter is another member; author refusal is proven in Step 65.
const support1 = await call(supporter, "toggleSupport", { needId: mainNeed.id, supported: true });
const support2 = await call(other, "toggleSupport", { needId: mainNeed.id, supported: true });
check("two supports count two", support1.supporterCount === 1 && support2.supporterCount === 2);
await expectNoEvent("repeat desired support appends no event", mainNeed.id,
  call(supporter, "toggleSupport", { needId: mainNeed.id, supported: true }));
const unsupport = await call(supporter, "toggleSupport", { needId: mainNeed.id, supported: false });
{
  const events = await rawEvents(mainNeed.id);
  const net = events.filter((e) => ["community_support", "support_restored"].includes(e.event_type)).length -
    events.filter((e) => e.event_type === "support_withdrawn").length;
  check("support withdrawal enters history and net events match the count",
    unsupport.supporterCount === 1 && events.at(-1).event_type === "support_withdrawn" &&
    events.at(-1).actor_key === "peer:history-supporter" && net === unsupport.supporterCount,
    events.map((e) => e.event_type).join(","));
}
await expectNoEvent("repeat desired unsupport appends no event", mainNeed.id,
  call(supporter, "toggleSupport", { needId: mainNeed.id, supported: false }));
const resupport = await call(supporter, "toggleSupport", { needId: mainNeed.id, supported: true });
{
  const events = await rawEvents(mainNeed.id);
  const net = events.filter((e) => ["community_support", "support_restored"].includes(e.event_type)).length -
    events.filter((e) => e.event_type === "support_withdrawn").length;
  check("re-support enters history once and net events match the count again",
    resupport.supporterCount === 2 && events.at(-1).event_type === "support_restored" && net === 2,
    events.map((e) => e.event_type).join(","));
}
const follow1 = await expectNoEvent("follow creates no public history event", mainNeed.id,
  call(follower, "setFollow", { needId: mainNeed.id, following: true }));
const followAgain = await expectNoEvent("repeat follow appends no event", mainNeed.id,
  call(follower, "setFollow", { needId: mainNeed.id, following: true }));
const unfollow = await expectNoEvent("unfollow creates no public history event", mainNeed.id,
  call(follower, "setFollow", { needId: mainNeed.id, following: false }));
const refollow = await expectNoEvent("re-follow creates no public history event", mainNeed.id,
  call(follower, "setFollow", { needId: mainNeed.id, following: true }));
check("follower counts follow the real follow state at every step",
  follow1.value.followerCount === 1 && followAgain.value.followerCount === 1 &&
  unfollow.value.followerCount === 0 && refollow.value.followerCount === 1 &&
  (await detail(anon, mainNeed.id)).need.followerCount === 1);

// Discussion stays in the discussion: markers, no timeline rows.
const commentText = `I can reproduce this discovery problem on my phone today. ${uniqueWords(7001, 8)}`;
await expectNoEvent("comment creation appends no timeline event", mainNeed.id,
  call(other, "addComment", { needId: mainNeed.id, content: commentText }));
const commentId = Number((await sqlOne("SELECT id FROM comments WHERE need_id = ?", [mainNeed.id])).id);
await expectNoEvent("comment edit appends no timeline event", mainNeed.id,
  call(other, "editComment", { commentId, content: `${commentText} Edited with the exact phone model.` }));
{
  const shown = await detail(anon, mainNeed.id);
  check("edited comment carries its Edited marker in discussion",
    shown.comments.length === 1 && shown.comments[0].editedAt !== null && shown.need.commentCount === 1);
}
await expectNoEvent("comment delete appends no timeline event", mainNeed.id,
  call(other, "deleteComment", { commentId }));
{
  const shown = await detail(anon, mainNeed.id);
  check("deleted comment is a content-free tombstone and leaves the count",
    shown.comments.length === 1 && shown.comments[0].deleted && shown.comments[0].content === "" &&
    shown.comments[0].authorName === "" && shown.need.commentCount === 0);
}

// Need edits name changed fields only.
const editedTitle = "History truth directory needs a trusted discovery entry";
await call(author, "editNeed", { needId: mainNeed.id, ...mainNeedArgs, title: editedTitle });
{
  const events = await rawEvents(mainNeed.id);
  check("need title edit names title and no other field",
    events.at(-1).event_type === "need_edited" &&
    events.at(-1).description === "Need edited by its author. Changed: title." &&
    events.at(-1).actor_key === "peer:history-author", events.at(-1).description);
}
await call(author, "editNeed", {
  needId: mainNeed.id, ...mainNeedArgs, title: editedTitle,
  category: "Developer Tools", referenceUrl: "https://example.com/new-reference",
});
{
  const events = await rawEvents(mainNeed.id);
  check("need category and reference edit names exactly those fields",
    events.at(-1).description === "Need edited by its author. Changed: category, reference link.",
    events.at(-1).description);
}

// Proposal, edit, review, build, milestone, progress, testing, feedback.
const mainProposalArgs = proposalArgs(mainNeed.id);
const mainProposal = await call(builder, "submitProposal", mainProposalArgs);
check("proposal submission enters history with the builder as actor", !mainProposal.held &&
  (await rawEvents(mainNeed.id)).at(-1).event_type === "proposal_submitted" &&
  (await rawEvents(mainNeed.id)).at(-1).actor_key === "peer:history-builder");
await expectNoEvent("illegal proposal transition appends no event", mainNeed.id,
  move(builder, mainProposal.id, "completed", {
    evidenceUrl: "https://example.com/directory", completionNote: "Trying to skip the whole graph.",
  }));
await expectNoEvent("non-builder proposal edit appends no event", mainNeed.id,
  call(other, "editProposal", { proposalId: mainProposal.id, ...mainProposalArgs, title: "A title another member sets here" }));
const noopProposalEdit = await expectNoEvent("unchanged proposal edit appends no event", mainNeed.id,
  call(builder, "editProposal", { proposalId: mainProposal.id, ...mainProposalArgs }));
check("unchanged proposal edit reports changed false", noopProposalEdit.ok && noopProposalEdit.value.changed === false);
const editedSolution = `${mainProposalArgs.solution} The first release also names every record owner.`;
await call(builder, "editProposal", { proposalId: mainProposal.id, ...mainProposalArgs, solution: editedSolution });
{
  const events = await rawEvents(mainNeed.id);
  check("proposal solution edit names proposed solution only",
    events.at(-1).event_type === "proposal_edited" &&
    events.at(-1).description === "Build proposal edited by its builder. Changed: proposed solution.",
    events.at(-1).description);
}
await move(author, mainProposal.id, "under_review");
await move(author, mainProposal.id, "accepted");
await move(builder, mainProposal.id, "in_progress");
{
  const events = await rawEvents(mainNeed.id);
  const last3 = events.slice(-3);
  check("author review and builder start are attributed to the right actors",
    last3.map((e) => e.event_type).join(",") === "proposal_under_review,proposal_accepted,proposal_in_progress" &&
    last3[0].actor_key === "peer:history-author" && last3[1].actor_key === "peer:history-author" &&
    last3[2].actor_key === "peer:history-builder");
}
await call(builder, "addMilestone", { proposalId: mainProposal.id, title: "Directory records searchable" });
const milestoneId = Number((await sqlOne("SELECT id FROM milestones WHERE proposal_id = ?", [mainProposal.id])).id);
await call(builder, "toggleMilestone", { milestoneId, done: true });
await expectNoEvent("repeat milestone done appends no event", mainNeed.id,
  call(builder, "toggleMilestone", { milestoneId, done: true }));
await call(builder, "toggleMilestone", { milestoneId, done: false });
await call(builder, "toggleMilestone", { milestoneId, done: true });
await call(builder, "addProgressUpdate", {
  proposalId: mainProposal.id,
  content: `Search now returns the active directory records on a phone. ${uniqueWords(7002, 6)}`,
  evidenceUrl: "https://example.com/progress-evidence",
});
const testing = await call(builder, "createTestingRequest", testingArgs(mainProposal.id, { deadline: dayIso(2) }));
await expectNoEvent("builder self-feedback appends no event", mainNeed.id,
  call(builder, "submitFeedback", feedbackArgs(testing.id)));
const testerFeedback = feedbackArgs(testing.id);
await call(tester, "submitFeedback", testerFeedback);
const feedbackId = Number((await sqlOne("SELECT id FROM feedback WHERE testing_request_id = ?", [testing.id])).id);
await expectNoEvent("duplicate feedback appends no event", mainNeed.id,
  call(tester, "submitFeedback", feedbackArgs(testing.id)));
const noopFeedbackEdit = await expectNoEvent("unchanged feedback edit appends no event", mainNeed.id,
  call(tester, "editFeedback", { feedbackId, ...testerFeedback, testingRequestId: undefined }));
check("unchanged feedback edit reports changed false", noopFeedbackEdit.ok && noopFeedbackEdit.value.changed === false);
await call(tester, "editFeedback", { feedbackId, ...testerFeedback, rating: 5 });
{
  const events = await rawEvents(mainNeed.id);
  check("feedback rating edit names rating only",
    events.at(-1).event_type === "tester_feedback_edited" &&
    events.at(-1).description.includes("Changed: rating.") &&
    !events.at(-1).description.includes("what worked"), events.at(-1).description);
}
await call(builder, "manageTestingRequest", { testingRequestId: testing.id, action: "extend", deadline: dayIso(4) });
await call(builder, "manageTestingRequest", { testingRequestId: testing.id, action: "close", deadline: "" });
await expectNoEvent("closing closed testing appends no event", mainNeed.id,
  call(builder, "manageTestingRequest", { testingRequestId: testing.id, action: "close", deadline: "" }));
await call(builder, "manageTestingRequest", { testingRequestId: testing.id, action: "extend", deadline: dayIso(6) });
await expectNoEvent("completion without a note appends no event", mainNeed.id,
  move(builder, mainProposal.id, "completed", { evidenceUrl: "https://example.com/directory", completionNote: "" }));
await move(builder, mainProposal.id, "completed", {
  evidenceUrl: "https://example.com/directory",
  completionNote: "Delivered the directory with public evidence and status history.",
});
{
  const events = await rawEvents(mainNeed.id);
  check("completion closes testing after the completed event, in order",
    events.at(-2).event_type === "proposal_completed" && events.at(-1).event_type === "testing_closed" &&
    events.at(-2).actor_key === "peer:history-builder" && events.at(-1).actor_key === "peer:history-builder",
    events.slice(-3).map((e) => e.event_type).join(","));
}
await admin("verify_proposal", { id: mainProposal.id });
await expectNoEvent("repeat verification appends no event", mainNeed.id,
  admin("verify_proposal", { id: mainProposal.id }));
await move(builder, mainProposal.id, "completed", {
  evidenceUrl: "https://example.com/directory-v2",
  completionNote: "Delivered the directory with public evidence and status history.",
});
{
  const events = await rawEvents(mainNeed.id);
  check("completion evidence correction names the demo link only",
    events.at(-1).event_type === "proposal_evidence_updated" &&
    events.at(-1).description.includes("Changed: demo link.") &&
    !events.at(-1).description.includes("completion note"), events.at(-1).description);
}
await admin("verify_proposal", { id: mainProposal.id });

const expectedLife = [
  "need_submitted",
  "community_support", "community_support", "support_withdrawn", "support_restored",
  "need_edited", "need_edited",
  "proposal_submitted", "proposal_edited",
  "proposal_under_review", "proposal_accepted", "proposal_in_progress",
  "milestone_added", "milestone_completed", "milestone_reopened", "milestone_completed",
  "progress_update", "testing_started", "tester_feedback", "tester_feedback_edited",
  "testing_deadline_extended", "testing_closed", "testing_reopened",
  "proposal_completed", "testing_closed", "completion_verified",
  "proposal_evidence_updated", "completion_verified",
];
{
  const events = await rawEvents(mainNeed.id);
  const shown = await detail(anon, mainNeed.id);
  check("full life event sequence is exact, once each, oldest first",
    events.map((e) => e.event_type).join(",") === expectedLife.join(",") &&
    events.every((e, i) => i === 0 || Number(e.id) > Number(events[i - 1].id)),
    events.map((e) => e.event_type).join(","));
  check("screen history equals stored history for the full life",
    shown.timeline.map((t) => t.id).join(",") === events.map((e) => Number(e.id)).join(",") &&
    shown.timelineTotal === events.length && !shown.truncation.timeline);
  check("every life event carries a named actor on screen",
    shown.timeline.every((t) => t.actorName.trim().length > 0));
  check("need reads solved with reconciled counts after completion",
    shown.need.status === "solved" && shown.need.supporterCount === 2 &&
    shown.need.followerCount === 1 && shown.need.proposalCount === 1);
}

// Concurrent desired-state calls still append once.
{
  const raceNeed = await call(freshAuthor("race"), "submitNeed", needArgs());
  const racers = Array.from({ length: 5 }, () =>
    attempt(supporter, "toggleSupport", { needId: raceNeed.id, supported: true }));
  const results = await Promise.all(racers);
  const events = await rawEvents(raceNeed.id);
  check("five concurrent supports append one support event",
    results.every((r) => r.ok) &&
    events.filter((e) => e.event_type === "community_support").length === 1 &&
    (await detail(anon, raceNeed.id)).need.supporterCount === 1);
  const raceProposal = await call(builder, "submitProposal", proposalArgs(raceNeed.id));
  await move(builder, raceProposal.id, "accepted");
  await call(builder, "addMilestone", { proposalId: raceProposal.id, title: "Concurrent milestone" });
  const raceMilestone = Number((await sqlOne("SELECT id FROM milestones WHERE proposal_id = ?", [raceProposal.id])).id);
  await Promise.all(Array.from({ length: 5 }, () =>
    attempt(builder, "toggleMilestone", { milestoneId: raceMilestone, done: true })));
  const raceEvents = await rawEvents(raceNeed.id);
  check("five concurrent milestone completions append one event",
    raceEvents.filter((e) => e.event_type === "milestone_completed").length === 1);
}

// ---- 2. Moderation events and hidden history privacy ----------------------
{
  const needAuthor = freshAuthor("hidden-proposal");
  const need = await call(needAuthor, "submitNeed", needArgs());
  const secretTitle = "Secretlantern hidden proposal title";
  const proposal = await call(builder, "submitProposal", proposalArgs(need.id, { title: secretTitle }));
  await move(builder, proposal.id, "accepted");
  await call(builder, "addMilestone", { proposalId: proposal.id, title: "Secretlantern milestone" });
  await call(builder, "addProgressUpdate", {
    proposalId: proposal.id,
    content: `Secretlantern progress words that moderation later hides. ${uniqueWords(7003, 6)}`,
    evidenceUrl: "",
  });
  await admin("hide_proposal", { id: proposal.id });
  for (const [label, viewer] of [["anonymous", anon], ["other member", other], ["need author", needAuthor]]) {
    const shown = await detail(viewer, need.id);
    const text = JSON.stringify(shown.timeline);
    check(`hidden proposal history is withheld from ${label}`,
      !text.includes("Secretlantern") &&
      shown.timeline.every((t) => !t.eventType.startsWith("proposal_") && !t.eventType.startsWith("milestone_") && t.eventType !== "progress_update") &&
      shown.timelineTotal === shown.timeline.length,
      shown.timeline.map((t) => t.eventType).join(","));
  }
  for (const [label, viewer] of [["builder", builder], ["owner", owner]]) {
    const shown = await detail(viewer, need.id);
    check(`hidden proposal history stays readable by ${label}`,
      JSON.stringify(shown.timeline).includes("Secretlantern") &&
      shown.timeline.at(-1).eventType === "proposal_hidden" &&
      shown.timeline.at(-1).actorName.length > 0);
  }
  await expectNoEvent("repeat hide proposal appends no event", need.id,
    admin("hide_proposal", { id: proposal.id }));
  await admin("restore_proposal", { id: proposal.id });
  const restored = await detail(anon, need.id);
  check("restored proposal history returns in order with hidden then restored",
    restored.timeline.map((t) => t.eventType).join(",").endsWith("proposal_hidden,proposal_restored") &&
    JSON.stringify(restored.timeline).includes("Secretlantern"));
  await expectNoEvent("repeat restore proposal appends no event", need.id,
    admin("restore_proposal", { id: proposal.id }));
}

// Held proposal: nothing public until approval, edits kept, order honest.
{
  const need = await call(freshAuthor("held"), "submitNeed", needArgs());
  const heldBuilder = person("history-held-builder", "Held Builder");
  const heldArgs = proposalArgs(need.id, {
    title: "Heldlantern proposal awaiting review",
    solution: `Build the held directory variant with records at a.example.com and b.example.com for checking. ${uniqueWords(7004)}`,
  });
  const held = await call(heldBuilder, "submitProposal", heldArgs);
  check("link-heavy first proposal is held", held.held === true);
  const publicBefore = await detail(anon, need.id);
  check("held proposal leaves no public history before approval",
    !JSON.stringify(publicBefore.timeline).includes("Heldlantern") &&
    publicBefore.timeline.every((t) => t.eventType === "need_submitted"));
  await call(heldBuilder, "editProposal", {
    proposalId: held.id, ...heldArgs,
    solution: `${heldArgs.solution} One more honest limitation sentence for reviewers.`,
  });
  const hold = await sqlOne(
    "SELECT id FROM moderation_holds WHERE target_type = 'proposal' AND target_id = ? AND status = 'pending'", [held.id]);
  await admin("approve_hold", { id: Number(hold.id) });
  const publicAfter = await detail(anon, need.id);
  check("approved held proposal history reads submitted, edited, approved in order",
    publicAfter.timeline.map((t) => t.eventType).join(",") ===
      "need_submitted,proposal_submitted,proposal_edited,review_approved",
    publicAfter.timeline.map((t) => t.eventType).join(","));
  check("held proposal edit event names the changed field",
    Boolean(publicAfter.timeline[2]?.description.includes("Changed: proposed solution.")),
    publicAfter.timeline[2]?.description);
}

// Held proposal hidden by owner, and held proposal restored from queue.
{
  const needAuthor = freshAuthor("held-hidden");
  const need = await call(needAuthor, "submitNeed", needArgs());
  const heldBuilder = person("history-held-builder-two", "Held Builder Two");
  const held = await call(heldBuilder, "submitProposal", proposalArgs(need.id, {
    title: "Neverpublic lantern proposal",
    solution: `Build the never public variant with records at a.example.com and b.example.com today. ${uniqueWords(7005)}`,
  }));
  const hold = await sqlOne(
    "SELECT id FROM moderation_holds WHERE target_type = 'proposal' AND target_id = ? AND status = 'pending'", [held.id]);
  await admin("hide_hold", { id: Number(hold.id) });
  const shown = await detail(anon, need.id);
  const authorShown = await detail(needAuthor, need.id);
  check("held then hidden proposal leaves no public or author history trace",
    !JSON.stringify(shown.timeline).includes("Neverpublic") &&
    shown.timeline.every((t) => t.eventType === "need_submitted") &&
    authorShown.timeline.every((t) => t.eventType === "need_submitted"));
  const builderShown = await detail(heldBuilder, need.id);
  check("builder still reads their held then hidden proposal history",
    builderShown.timeline.map((t) => t.eventType).join(",") ===
      "need_submitted,proposal_submitted,proposal_hidden",
    builderShown.timeline.map((t) => t.eventType).join(","));
}
{
  const need = await call(freshAuthor("held-restored"), "submitNeed", needArgs());
  const heldBuilder = person("history-held-builder-three", "Held Builder Three");
  const held = await call(heldBuilder, "submitProposal", proposalArgs(need.id, {
    title: "Restoredlantern held proposal",
    solution: `Build the restored variant with records at a.example.com and b.example.com today. ${uniqueWords(7006)}`,
  }));
  await admin("restore_proposal", { id: held.id });
  const shown = await detail(anon, need.id);
  check("held proposal restored from queue reads submitted before restored, once each",
    shown.timeline.map((t) => t.eventType).join(",") ===
      "need_submitted,proposal_submitted,proposal_restored",
    shown.timeline.map((t) => t.eventType).join(","));
}

// Comments: held hide leaves no trace, public hide is generic.
{
  const need = await call(freshAuthor("comment"), "submitNeed", needArgs());
  const heldCommenter = person("history-held-commenter", "Held Commenter");
  const heldComment = await call(heldCommenter, "addComment", {
    needId: need.id,
    content: `Heldlantern comment with a.example.com and b.example.com inside it today. ${uniqueWords(7007, 6)}`,
  });
  check("link-heavy first comment is held", heldComment.held === true);
  const commentRow = await sqlOne("SELECT id FROM comments WHERE need_id = ?", [need.id]);
  const hold = await sqlOne(
    "SELECT id FROM moderation_holds WHERE target_type = 'comment' AND target_id = ? AND status = 'pending'",
    [Number(commentRow.id)]);
  await admin("hide_hold", { id: Number(hold.id) });
  const shown = await detail(anon, need.id);
  check("held then hidden comment leaves no public history trace",
    shown.timeline.every((t) => t.eventType === "need_submitted") &&
    !JSON.stringify(shown).includes("Heldlantern comment"));
  const publicComment = `A public comment that moderation will hide and restore. ${uniqueWords(7008, 6)}`;
  await call(other, "addComment", { needId: need.id, content: publicComment });
  const publicRow = await sqlOne("SELECT id FROM comments WHERE need_id = ? AND hidden = 0", [need.id]);
  await admin("hide_comment", { id: Number(publicRow.id) });
  const hiddenShown = await detail(anon, need.id);
  check("public comment hide is a generic event with no content or author",
    hiddenShown.timeline.at(-1).eventType === "comment_hidden" &&
    !JSON.stringify(hiddenShown.timeline).includes("public comment that moderation") &&
    hiddenShown.timeline.at(-1).actorName !== "History Other");
  await admin("restore_comment", { id: Number(publicRow.id) });
  const restoredShown = await detail(anon, need.id);
  check("comment restore follows hide in order",
    restoredShown.timeline.slice(-2).map((t) => t.eventType).join(",") === "comment_hidden,comment_restored");
}

// Need moderation: hide, restore, feature, duplicate, category, no-ops.
{
  const original = await call(freshAuthor("original"), "submitNeed", needArgs());
  const needAuthor = freshAuthor("curation");
  const need = await call(needAuthor, "submitNeed", needArgs());
  await admin("feature_need", { id: need.id });
  await expectNoEvent("repeat feature appends no event", need.id, admin("feature_need", { id: need.id }));
  await admin("unfeature_need", { id: need.id });
  await admin("mark_duplicate", { id: need.id, relatedId: original.id });
  await expectNoEvent("repeat duplicate mark appends no event", need.id,
    admin("mark_duplicate", { id: need.id, relatedId: original.id }));
  await admin("unmark_duplicate", { id: need.id });
  await expectNoEvent("repeat duplicate unmark appends no event", need.id,
    admin("unmark_duplicate", { id: need.id }));
  await admin("set_category", { id: need.id, category: "Education" });
  await expectNoEvent("same category appends no event", need.id,
    admin("set_category", { id: need.id, category: "Education" }));
  const shown = await detail(anon, need.id);
  check("moderation curation events are public, ordered and owner-attributed",
    shown.timeline.map((t) => t.eventType).join(",") ===
      "need_submitted,need_featured,need_unfeatured,marked_duplicate,duplicate_mark_removed,category_changed" &&
    shown.timeline.slice(1).every((t) => t.actorName === "Platform owner"),
    shown.timeline.map((t) => `${t.eventType}:${t.actorName}`).join(","));
  check("duplicate event names the original code",
    shown.timeline[3].description.includes(`NEED-${String(original.id).padStart(4, "0")}`));
  check("category event names from and to",
    shown.timeline[5].description.includes("Circuit Ecosystem") &&
    shown.timeline[5].description.includes("Education"));
  await admin("hide_need", { id: need.id });
  await expectError("hidden need history is refused to anonymous", detail(anon, need.id), "removed by moderation");
  await expectError("hidden need history is refused to its author", detail(needAuthor, need.id), "removed by moderation");
  const ownerShown = await detail(owner, need.id);
  check("owner reads hidden need history including the hide event",
    ownerShown.timeline.at(-1).eventType === "moderation_hidden");
  await expectNoEvent("repeat hide need appends no event", need.id, admin("hide_need", { id: need.id }));
  await admin("restore_need", { id: need.id });
  const restored = await detail(anon, need.id);
  check("restored need history shows hide then restore to the public",
    restored.timeline.slice(-2).map((t) => t.eventType).join(",") === "moderation_hidden,moderation_restored");
  await expectNoEvent("repeat restore need appends no event", need.id, admin("restore_need", { id: need.id }));
  await expectNoEvent("non-owner moderation appends no event", need.id,
    call(other, "adminAction", { kind: "hide_need", id: need.id, relatedId: 0, targetKey: "", reason: "" }));
}

// Withdrawn history privacy and closed-record refusals.
{
  const needAuthor = freshAuthor("withdrawn");
  const need = await call(needAuthor, "submitNeed", needArgs());
  await call(supporter, "toggleSupport", { needId: need.id, supported: true });
  await call(follower, "setFollow", { needId: need.id, following: true });
  const withdrawnBuilder = person("history-withdrawn-builder", "Withdrawn Builder");
  await call(withdrawnBuilder, "submitProposal", proposalArgs(need.id));
  await call(needAuthor, "withdrawNeed", { needId: need.id });
  for (const [label, viewer] of [["anonymous", anon], ["other member", other], ["builder", builder]]) {
    const shown = await detail(viewer, need.id);
    check(`withdrawn history is a tombstone for ${label}`,
      shown.need.withdrawn && shown.timeline.length === 0 && shown.timelineTotal === 0 &&
      shown.comments.length === 0 && shown.proposals.length === 0);
  }
  for (const [label, viewer] of [["author", needAuthor], ["owner", owner]]) {
    const shown = await detail(viewer, need.id);
    check(`withdrawn full history stays readable by ${label}`,
      shown.timeline.at(-1).eventType === "need_withdrawn" &&
      shown.timelineTotal === shown.timeline.length && shown.timeline.length === 4,
      shown.timeline.map((t) => t.eventType).join(","));
  }
  await expectNoEvent("second withdrawal appends no event", need.id,
    call(needAuthor, "withdrawNeed", { needId: need.id }));
  await expectNoEvent("support after withdrawal appends no event", need.id,
    call(other, "toggleSupport", { needId: need.id, supported: true }));
  await expectNoEvent("follow after withdrawal appends no event", need.id,
    call(other, "setFollow", { needId: need.id, following: true }));
  await expectNoEvent("comment after withdrawal appends no event", need.id,
    call(other, "addComment", { needId: need.id, content: `A late comment on a withdrawn need. ${uniqueWords(7009, 6)}` }));
  await expectNoEvent("proposal after withdrawal appends no event", need.id,
    call(other, "submitProposal", proposalArgs(need.id)));
}

// ---- 3. Damaged and future rows -------------------------------------------
{
  const need = await call(freshAuthor("damaged"), "submitNeed", needArgs());
  const now = Date.now();
  await client.execute({
    sql: "UPDATE profiles SET display_name = '' WHERE identity_key = 'peer:history-author'",
  });
  const insert = (type, description, actor, evidence, createdAt, proposalId = null) =>
    client.execute({
      sql: "INSERT INTO timeline_events (need_id, proposal_id, event_type, description, actor_key, evidence_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      args: [need.id, proposalId, type, description, actor, evidence, createdAt],
    });
  await insert("future_event", "A future dated event row.", "peer:history-author", null, now + 365 * 24 * 60 * 60 * 1000);
  await insert("damaged_event", "<script>alert(1)</script> damaged description", "peer:no-such-member", "javascript:alert(1)", "not-a-date");
  await insert("orphan_proposal_event", "Orphanlantern event for a missing proposal.", "peer:history-builder", "https://example.com/orphan", now, 999999);
  await insert("need_edited", "Need edited by its author. Changed: title.", "peer:history-author", "data:text/html;base64,AAAA", now - 1000);
  const shown = await detail(anon, need.id);
  const types = shown.timeline.map((t) => t.eventType);
  check("damaged and future rows keep id order and never break the page",
    types.join(",") === "need_submitted,future_event,damaged_event,need_edited", types.join(","));
  check("orphan proposal event is withheld from the public",
    !JSON.stringify(shown.timeline).includes("Orphanlantern"));
  const ownerShown = await detail(owner, need.id);
  check("owner still reads the orphan proposal event in id order",
    ownerShown.timeline.map((t) => t.eventType).join(",") ===
      "need_submitted,future_event,damaged_event,orphan_proposal_event,need_edited");
  const damaged = shown.timeline.find((t) => t.eventType === "damaged_event");
  check("damaged evidence URL never reaches the screen as a link",
    damaged && damaged.evidenceUrl === null, JSON.stringify(damaged));
  const dataUrl = shown.timeline.at(-1);
  check("data URL evidence never reaches the screen as a link",
    dataUrl.evidenceUrl === null, JSON.stringify(dataUrl));
  check("damaged actor and empty stored name render a real label",
    damaged.actorName === "Community member" && shown.timeline.at(-1).actorName === "Community member",
    shown.timeline.map((t) => t.actorName).join("|"));
  check("invalid stored date renders as no date, future date stays ordered",
    damaged.createdAt === "" && shown.timeline[1].createdAt > new Date(now).toISOString());
  await client.execute({
    sql: "UPDATE profiles SET display_name = 'History Author' WHERE identity_key = 'peer:history-author'",
  });
}

// ---- 4. Long history pagination -------------------------------------------
{
  const need = await call(freshAuthor("damaged"), "submitNeed", needArgs());
  const now = Date.now();
  for (let i = 0; i < 449; i++) {
    await client.execute({
      sql: "INSERT INTO timeline_events (need_id, proposal_id, event_type, description, actor_key, evidence_url, created_at) VALUES (?, NULL, 'progress_update', ?, 'peer:history-builder', NULL, ?)",
      args: [need.id, `Long history filler event ${i + 1}.`, now + i],
    });
  }
  const first = await detail(anon, need.id);
  check("long history first page is bounded with exact total and truncation",
    first.timeline.length === 200 && first.timelineTotal === 450 && first.truncation.timeline === true,
    `shown=${first.timeline.length} total=${first.timelineTotal}`);
  const page2 = await attempt(anon, "getNeedTimeline", { id: need.id, afterId: first.timeline.at(-1).id, limit: 200 });
  check("second history page continues exactly where the first stopped",
    page2.ok && page2.value.events.length === 200 &&
    page2.value.events[0].id > first.timeline.at(-1).id && page2.value.hasMore === true &&
    page2.value.total === 450,
    page2.ok ? `events=${page2.value.events.length}` : page2.message);
  const page3 = page2.ok
    ? await attempt(anon, "getNeedTimeline", { id: need.id, afterId: page2.value.events.at(-1).id, limit: 200 })
    : { ok: false, message: "no page 2" };
  check("third history page finishes the record with no overlap or skip",
    page3.ok && page3.value.events.length === 50 && page3.value.hasMore === false &&
    new Set([...first.timeline, ...page2.value.events, ...page3.value.events].map((t) => t.id)).size === 450,
    page3.ok ? `events=${page3.value.events.length}` : page3.message);
  const beyond = page3.ok
    ? await attempt(anon, "getNeedTimeline", { id: need.id, afterId: page3.value.events.at(-1).id, limit: 200 })
    : { ok: false, message: "no page 3" };
  check("paging beyond the end returns an honest empty page",
    beyond.ok && beyond.value.events.length === 0 && beyond.value.hasMore === false);
  const badCursor = await attempt(anon, "getNeedTimeline", { id: need.id, afterId: -5, limit: 200 });
  check("negative history cursor is refused", !badCursor.ok, badCursor.ok ? "accepted" : badCursor.message);
  const missing = await attempt(anon, "getNeedTimeline", { id: 999999, afterId: 0, limit: 200 });
  check("history page for a missing need is refused", !missing.ok);
}

// ---- 5. Export history matching the screen --------------------------------
{
  await expectError("non-owner history export refused",
    call(other, "exportOwnerData", { format: "csv_history", cursor: "", pageSize: 100 }), "restricted");
  await expectError("anonymous history export refused",
    call(anon, "exportOwnerData", { format: "csv_history", cursor: "", pageSize: 100 }), "restricted");
  // Walk the owner screen history for the main need in pages.
  const screen = [];
  let afterId = 0;
  for (let guard = 0; guard < 10; guard++) {
    const page = await attempt(owner, "getNeedTimeline", { id: mainNeed.id, afterId, limit: 7 });
    if (!page.ok) break;
    screen.push(...page.value.events);
    if (!page.value.hasMore) break;
    afterId = page.value.events.at(-1).id;
  }
  check("owner screen history pages to the full life record",
    screen.length === expectedLife.length, `screen=${screen.length}`);
  // Export the whole history CSV in continuation parts and compare the
  // main need rows field by field with the screen.
  const csvParts = [];
  let cursor = "";
  let complete = false;
  for (let guard = 0; guard < 60 && !complete; guard++) {
    const part = await call(owner, "exportOwnerData", { format: "csv_history", cursor, pageSize: 100 });
    csvParts.push(part.content);
    complete = part.complete;
    cursor = part.nextCursor ?? "";
    if (!complete && !cursor) break;
  }
  check("owner history CSV export completes in continuation parts", complete);
  const csvText = csvParts.join("\n");
  const mainRows = csvText.split("\n").filter((line) => line.includes(`,${mainNeed.id},NEED-${String(mainNeed.id).padStart(4, "0")},`));
  check("exported history row count for the main need matches the screen",
    mainRows.length === screen.length, `csv=${mainRows.length} screen=${screen.length}`);
  check("every exported main-need event type and actor matches the screen",
    screen.every((event) => mainRows.some((line) =>
      line.startsWith(`${event.id},`) && line.includes(`,${event.eventType},`) &&
      line.includes(event.actorName))));
  check("export carries no account identity keys",
    !csvText.includes("peer:history-") && !csvText.includes("local:owner"));
  // JSON backup history table agrees on totals.
  let jsonCursor = "";
  let jsonComplete = false;
  let jsonHistory = [];
  let jsonTotal = 0;
  for (let guard = 0; guard < 60 && !jsonComplete; guard++) {
    const part = await call(owner, "exportOwnerData", { format: "json", cursor: jsonCursor, pageSize: 200 });
    const payload = JSON.parse(part.content);
    jsonHistory.push(...(payload.tables.timelineEvents ?? []));
    jsonTotal = payload.totalRowCounts.find((r) => r.table === "timelineEvents")?.rows ?? 0;
    jsonComplete = part.complete;
    jsonCursor = part.nextCursor ?? "";
    if (!jsonComplete && !jsonCursor) break;
  }
  const storedTotal = Number((await sqlOne("SELECT COUNT(*) AS n FROM timeline_events")).n);
  check("JSON backup history total equals the stored event count",
    jsonComplete && jsonHistory.length === storedTotal && jsonTotal === storedTotal,
    `json=${jsonHistory.length} total=${jsonTotal} stored=${storedTotal}`);
  check("JSON backup main-need events match the screen ids in order",
    jsonHistory.filter((r) => r.needId === mainNeed.id).map((r) => r.id).join(",") ===
      screen.map((e) => e.id).join(","));
  const memberExport = await call(author, "exportMyData", { cursor: "", pageSize: 1000 });
  check("member export carries no other member history or identity keys",
    !memberExport.content.includes("peer:history-") &&
    !memberExport.content.includes("Secretlantern") &&
    !memberExport.content.includes("Neverpublic"));
}

console.log(`Step 40 history timeline checks: ${checks - failures.length}/${checks} passed, ${actionCalls} action calls.`);
if (failures.length) {
  console.log(`Failures (${failures.length}):`);
  for (const failure of failures) console.log(`- ${failure}`);
  process.exit(1);
}
