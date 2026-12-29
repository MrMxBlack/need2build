// Step 36 testing and feedback quality.
//
// Isolated in-memory database from the shipped migrations, built server
// actions, test identities only. Drives testing request open, extend,
// reopen, close and expire; tester target reached and exceeded; the
// feedback edit window; duplicate feedback from one tester; builder
// self-feedback; verdict and rating summary math with small samples;
// device, platform and issue grouping; the readiness line; feedback on
// hidden or completed proposals; matched tester alerts after a category
// change; and Testing Center filters and counts agreeing with the
// workspace and Home. It never opens the live app.db.
// Build first so server/dist/actions.js matches source.
// Run: bun scripts/step36-testing-feedback-check.mjs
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
const person = (id) => ctx(peer(id, id.replaceAll("-", " ")));

async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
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
async function sql(text, args = []) {
  return (await client.execute({ sql: text, args })).rows;
}
async function sqlOne(text, args = []) {
  return (await sql(text, args))[0] ?? {};
}
async function sqlCount(text, args = []) {
  return Number((await sqlOne(text, args)).n ?? 0);
}
const admin = (kind, rest = {}) =>
  call(owner, "adminAction", { kind, id: 0, relatedId: 0, targetKey: "", reason: "", ...rest });
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

let seq = 0;
const needArgs = (overrides = {}) => {
  seq++;
  return {
    title: `Circuit directory discovery variant ${seq} for projects`,
    description: `People cannot tell which TapeOut ecosystem projects are active today in variant ${seq}, so useful work stays hidden and repeated questions fill community spaces.`,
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
    title: `Verified ecosystem directory build ${seq}`,
    solution: `Build a public directory variant ${seq} where every project record carries owner, status, evidence links and a visible update history for community checking.`,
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
  productName: "Circuit Directory test build",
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
    testingRequestId,
    easyToUse: "yes", solvedProblem: "partly",
    whatWorked: `The directory search found the active project quickly in round ${fbSeq}.`,
    whatFailed: `One status label was hard to understand on a phone in round ${fbSeq}.`,
    improvements: `Explain each status beside the project record in round ${fbSeq}.`,
    useAgain: "yes", bugReport: "", device: "phone", platform: "android",
    issueType: "usability", rating: 4,
    ...overrides,
  };
};
const move = (c, proposalId, status, extra = {}) =>
  call(c, "updateProposalStatus", { proposalId, status, evidenceUrl: "", completionNote: "", ...extra });
const workspace = (c, id) => call(c, "getProposal", { id });
const listTesting = (filter = "open", category = "All") =>
  call(anon, "listTesting", { filter, category, page: 1, pageSize: 50, cursor: "" });

async function openTesting(authorId, builderId, needOverrides = {}, testingOverrides = {}) {
  const author = person(authorId);
  const builder = person(builderId);
  const needId = (await call(author, "submitNeed", needArgs(needOverrides))).id;
  const proposalId = (await call(builder, "submitProposal", proposalArgs(needId))).id;
  await move(builder, proposalId, "accepted");
  const testingId = (await call(builder, "createTestingRequest", testingArgs(proposalId, testingOverrides))).id;
  return { author, builder, needId, proposalId, testingId };
}

// ---- 1. Lifecycle: open, extend, close, reopen, expire --------------------
{
  const { builder, proposalId, testingId } = await openTesting("author-life", "builder-life", {}, {
    deadline: new Date(Date.now() + 2 * DAY).toISOString(),
  });
  let ws = await workspace(anon, proposalId);
  check("open request reads open and closing soon inside 7 days",
    ws.testing[0].status === "open" && ws.testing[0].closingSoon === true && ws.proposal.status === "testing");
  await expectError("extend to an earlier deadline refused",
    call(builder, "manageTestingRequest", { testingRequestId: testingId, action: "extend", deadline: new Date(Date.now() + DAY).toISOString() }),
    "later than the current deadline");
  await expectError("extend into the past refused",
    call(builder, "manageTestingRequest", { testingRequestId: testingId, action: "extend", deadline: new Date(Date.now() - DAY).toISOString() }),
    "future");
  await expectError("stranger cannot close testing",
    call(person("stranger-life"), "manageTestingRequest", { testingRequestId: testingId, action: "close", deadline: "" }),
    "Only the builder");
  await call(builder, "manageTestingRequest", {
    testingRequestId: testingId, action: "extend", deadline: new Date(Date.now() + 10 * DAY).toISOString(),
  });
  ws = await workspace(anon, proposalId);
  check("extend moves deadline out of closing soon",
    ws.testing[0].status === "open" && ws.testing[0].closingSoon === false);
  await call(builder, "manageTestingRequest", { testingRequestId: testingId, action: "close", deadline: "" });
  ws = await workspace(anon, proposalId);
  check("close early reads closed manual and proposal back in progress",
    ws.testing[0].status === "closed" && ws.testing[0].closedReason === "manual" && ws.proposal.status === "in_progress");
  await expectError("feedback refused after close",
    call(person("tester-life"), "submitFeedback", feedbackArgs(testingId)), "closed");
  await expectError("closing an already closed request refused",
    call(builder, "manageTestingRequest", { testingRequestId: testingId, action: "close", deadline: "" }),
    "already closed");
  await call(builder, "manageTestingRequest", {
    testingRequestId: testingId, action: "extend", deadline: new Date(Date.now() + 3 * DAY).toISOString(),
  });
  ws = await workspace(anon, proposalId);
  check("extend reopens a closed request and proposal returns to testing",
    ws.testing[0].status === "open" && ws.proposal.status === "testing" && ws.testing[0].closedReason === null);
  // Expire by moving the stored deadline into the past.
  await sql("UPDATE testing_requests SET deadline_at=?, deadline=? WHERE id=?",
    [Date.now() - 1000, new Date(Date.now() - 1000).toISOString(), testingId]);
  ws = await workspace(anon, proposalId);
  check("expired request reads closed with deadline reason",
    ws.testing[0].status === "closed" && ws.testing[0].expired === true && ws.testing[0].closedReason === "deadline_passed");
  await expectError("feedback refused after expiry names the deadline",
    call(person("tester-life2"), "submitFeedback", feedbackArgs(testingId)), "deadline passed");
  const open = await listTesting("open");
  check("expired request leaves Testing Center open list and count",
    !open.requests.some((r) => r.id === testingId) && open.counts.open === open.total);
  const all = await listTesting("all");
  check("expired request stays in Testing Center all list",
    all.requests.some((r) => r.id === testingId && r.status === "closed") && all.counts.all === all.total);
  await call(builder, "manageTestingRequest", {
    testingRequestId: testingId, action: "extend", deadline: new Date(Date.now() + 5 * DAY).toISOString(),
  });
  ws = await workspace(anon, proposalId);
  check("extend reopens an expired request", ws.testing[0].status === "open" && ws.testing[0].expired === false);
  const types = (await sql("SELECT event_type FROM timeline_events WHERE proposal_id=? ORDER BY id", [proposalId]))
    .map((r) => r.event_type);
  for (const expected of ["testing_started", "testing_deadline_extended", "testing_closed", "testing_reopened"])
    check(`history carries ${expected}`, types.includes(expected), types.join(","));
}

// ---- 2. Tester target reached and exceeded --------------------------------
{
  const { proposalId, testingId } = await openTesting("author-target", "builder-target", {}, { testerTarget: 2 });
  let card = (await workspace(anon, proposalId)).testing[0];
  check("below target needs more testers",
    card.needsMoreTesters === true && card.targetRemaining === 2 && card.targetReached === false);
  check("readiness at zero states no evidence and target progress",
    card.summary.readiness.includes("0 of the 2 target") && card.summary.readiness.includes("no tester evidence"));
  await call(person("tester-t1"), "submitFeedback", feedbackArgs(testingId));
  card = (await workspace(anon, proposalId)).testing[0];
  check("one of two still needs more", card.needsMoreTesters === true && card.targetRemaining === 1);
  check("readiness at one response says too little evidence",
    card.summary.readiness.includes("Only 1 tester response") && card.summary.readiness.includes("too little evidence"));
  await call(person("tester-t2"), "submitFeedback", feedbackArgs(testingId));
  card = (await workspace(anon, proposalId)).testing[0];
  check("target reached exactly stops needs-more",
    card.targetReached === true && card.needsMoreTesters === false && card.targetRemaining === 0);
  const needsMore = await listTesting("needs_more");
  check("reached target leaves needs-more filter and count agrees",
    !needsMore.requests.some((r) => r.id === testingId) && needsMore.counts.needsMore === needsMore.total);
  await call(person("tester-t3"), "submitFeedback", feedbackArgs(testingId));
  card = (await workspace(anon, proposalId)).testing[0];
  check("feedback beyond target is accepted and counted honestly",
    card.feedbackCount === 3 && card.targetReached === true && card.targetRemaining === 0 && card.status === "open");
  check("readiness beyond target states target reached without declaring success",
    card.summary.readiness.includes("target of 2") && card.summary.readiness.includes("has been reached") &&
    card.summary.readiness.includes("does not declare"));
}

// ---- 3. Self feedback, duplicate feedback, author feedback ----------------
{
  const { author, builder, proposalId, testingId } = await openTesting("author-self", "builder-self");
  await expectError("builder cannot give feedback on their own build",
    call(builder, "submitFeedback", feedbackArgs(testingId)), "own");
  check("builder self feedback stored nothing",
    (await sqlCount("SELECT COUNT(*) n FROM feedback WHERE testing_request_id=?", [testingId])) === 0);
  await call(author, "submitFeedback", feedbackArgs(testingId));
  check("need author feedback is real tester evidence and counts",
    (await workspace(anon, proposalId)).testing[0].feedbackCount === 1);
  await expectError("duplicate feedback from one tester refused",
    call(author, "submitFeedback", feedbackArgs(testingId)), "already submitted");
  const racer = person("tester-race");
  const settled = await Promise.allSettled([
    call(racer, "submitFeedback", feedbackArgs(testingId)),
    call(racer, "submitFeedback", feedbackArgs(testingId)),
    call(racer, "submitFeedback", feedbackArgs(testingId)),
  ]);
  check("concurrent duplicate feedback lands exactly once",
    settled.filter((r) => r.status === "fulfilled").length === 1 &&
    (await sqlCount("SELECT COUNT(*) n FROM feedback WHERE testing_request_id=? AND author_key='peer:tester-race'", [testingId])) === 1,
    JSON.stringify(settled.map((r) => r.status)));
  check("summary total equals distinct testers",
    (await workspace(anon, proposalId)).testing[0].summary.total === 2);
}

// ---- 4. Feedback edit window ----------------------------------------------
{
  const { builder, proposalId, testingId } = await openTesting("author-edit", "builder-edit");
  const tester = person("tester-edit");
  await call(tester, "submitFeedback", feedbackArgs(testingId, { solvedProblem: "no", rating: 2, issueType: "bug" }));
  let ws = await workspace(tester, proposalId);
  const mine = ws.feedback[0];
  check("own feedback carries an edit affordance while the window is open", mine.canEdit === true, JSON.stringify(mine));
  check("editFeedback action exists", "editFeedback" in Actions);
  const editArgs = (overrides = {}) => ({
    feedbackId: mine.id,
    easyToUse: "yes", solvedProblem: "yes",
    whatWorked: "After a second try the directory search found the project and status was clear.",
    whatFailed: "The first status label still needed a second look on my phone.",
    improvements: "Keep the status explanation beside every project record.",
    useAgain: "yes", bugReport: "", device: "phone", platform: "android",
    issueType: "usability", rating: 5,
    ...overrides,
  });
  let edited = null;
  try { edited = await call(tester, "editFeedback", editArgs()); } catch (error) { edited = { error: String(error?.message ?? error) }; }
  check("tester can edit own feedback inside the window", edited?.ok === true && edited?.changed === true, JSON.stringify(edited));
  ws = await workspace(anon, proposalId);
  check("edited feedback shows edited marker and new verdict",
    Boolean(ws.feedback[0].editedAt) && ws.feedback[0].solvedProblem === "yes" && ws.feedback[0].rating === 5);
  check("summary math follows the edit, still one response",
    ws.testing[0].summary.total === 1 && ws.testing[0].summary.solvedProblem.yes === 1 &&
    ws.testing[0].summary.solvedProblem.no === 0 && ws.testing[0].summary.rating.average === 5);
  check("feedback edit enters history",
    (await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=? AND event_type='tester_feedback_edited'", [proposalId])) === 1);
  const alertBodies = (await sql(
    "SELECT body FROM notifications WHERE type='feedback' AND source_id=?", [mine.id])).map((r) => r.body);
  check("feedback alert copy follows the edited verdict",
    alertBodies.length > 0 && alertBodies.every((b) => b.includes("solved the problem: yes")), alertBodies.join(" | "));
  let unchanged = null;
  try { unchanged = await call(tester, "editFeedback", editArgs()); } catch (error) { unchanged = { error: String(error?.message ?? error) }; }
  check("unchanged edit is an honest no-op", unchanged?.ok === true && unchanged?.changed === false, JSON.stringify(unchanged));
  check("unchanged edit adds no second history event",
    (await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=? AND event_type='tester_feedback_edited'", [proposalId])) === 1);
  await expectError("stranger cannot edit someone else feedback",
    call(person("tester-other"), "editFeedback", editArgs({ whatWorked: "A stranger rewriting this feedback completely." })),
    "Only");
  await expectError("builder cannot edit tester feedback",
    call(builder, "editFeedback", editArgs({ whatWorked: "The builder rewriting tester words completely." })),
    "Only");
  // Window closes 24 hours after submission even while testing stays open.
  await sql("UPDATE feedback SET created_at=? WHERE id=?", [Date.now() - 25 * HOUR, mine.id]);
  ws = await workspace(tester, proposalId);
  check("edit affordance closes after 24 hours", ws.feedback[0].canEdit === false);
  await expectError("edit after the 24 hour window refused",
    call(tester, "editFeedback", editArgs({ rating: 1 })), "24 hours");
  await sql("UPDATE feedback SET created_at=? WHERE id=?", [Date.now() - HOUR, mine.id]);
  await call(builder, "manageTestingRequest", { testingRequestId: testingId, action: "close", deadline: "" });
  await expectError("edit after testing closes refused",
    call(tester, "editFeedback", editArgs({ rating: 1 })), "closed");
  check("refused edits never changed the stored rating",
    Number((await sqlOne("SELECT rating FROM feedback WHERE id=?", [mine.id])).rating) === 5);
}

// ---- 5. Summary math: verdicts, ratings, grouping, readiness --------------
{
  const { proposalId, testingId } = await openTesting("author-math", "builder-math", {}, { testerTarget: null });
  const rows = [
    { solvedProblem: "yes", easyToUse: "yes", useAgain: "yes", device: "phone", platform: "android", issueType: "bug", rating: 5 },
    { solvedProblem: "yes", easyToUse: "partly", useAgain: "maybe", device: "phone", platform: "ios", issueType: "bug", rating: 4 },
    { solvedProblem: "partly", easyToUse: "yes", useAgain: "yes", device: "desktop", platform: "windows", issueType: "usability", rating: null },
    { solvedProblem: "no", easyToUse: "no", useAgain: "no", device: "not_specified", platform: "not_specified", issueType: "none", rating: 1 },
    { solvedProblem: "yes", easyToUse: "yes", useAgain: "yes", device: "tablet", platform: "web", issueType: "bug", rating: 4 },
  ];
  for (let i = 0; i < rows.length; i++)
    await call(person(`tester-math-${i}`), "submitFeedback", feedbackArgs(testingId, rows[i]));
  const summary = (await workspace(anon, proposalId)).testing[0].summary;
  check("verdict counts exact",
    summary.total === 5 && summary.solvedProblem.yes === 3 && summary.solvedProblem.partly === 1 && summary.solvedProblem.no === 1 &&
    summary.easyToUse.yes === 3 && summary.easyToUse.partly === 1 && summary.easyToUse.no === 1 &&
    summary.useAgain.yes === 3 && summary.useAgain.maybe === 1 && summary.useAgain.no === 1,
    JSON.stringify(summary));
  check("rating average over raters only with count",
    summary.rating.average === 3.5 && summary.rating.count === 4, JSON.stringify(summary.rating));
  const deviceMap = Object.fromEntries(summary.devices.map((d) => [d.value, d.count]));
  check("device grouping exact including not specified",
    deviceMap.phone === 2 && deviceMap.desktop === 1 && deviceMap.tablet === 1 && deviceMap.not_specified === 1 &&
    summary.devices.reduce((a, d) => a + d.count, 0) === 5, JSON.stringify(summary.devices));
  const platformMap = Object.fromEntries(summary.platforms.map((d) => [d.value, d.count]));
  check("platform grouping exact",
    platformMap.android === 1 && platformMap.ios === 1 && platformMap.windows === 1 && platformMap.web === 1 &&
    platformMap.not_specified === 1, JSON.stringify(summary.platforms));
  const issueMap = Object.fromEntries(summary.issues.map((d) => [d.value, d.count]));
  check("issue grouping excludes no-issue answers",
    issueMap.bug === 3 && issueMap.usability === 1 && !("none" in issueMap), JSON.stringify(summary.issues));
  check("readiness names the most reported issue with its count",
    summary.readiness.includes("Most reported issue type: bug (3 of 5)"), summary.readiness);
  check("readiness never declares success",
    !/\bis ready\b|\bsuccessful\b|\bready to ship\b/i.test(summary.readiness.replace("does not declare the product ready or successful", "")),
    summary.readiness);
  // Top issue must be the maximum even when a smaller issue sorts first.
  const second = await openTesting("author-math2", "builder-math2", {}, { testerTarget: null });
  const issueRows = ["accessibility", "bug", "bug", "bug"];
  for (let i = 0; i < issueRows.length; i++)
    await call(person(`tester-issue-${i}`), "submitFeedback", feedbackArgs(second.testingId, { issueType: issueRows[i] }));
  const summary2 = (await workspace(anon, second.proposalId)).testing[0].summary;
  check("readiness top issue is the maximum, not the first grouped row",
    summary2.readiness.includes("Most reported issue type: bug (3 of 4)"), summary2.readiness);
  // Proposal-level merged rating must be exact, not merged from rounded
  // per-request averages: [1] and [1,1,1,1,1,2] average 8/7 = 1.14.
  const third = await openTesting("author-math3", "builder-math3", {}, { testerTarget: null });
  await call(person("tester-merge-0"), "submitFeedback", feedbackArgs(third.testingId, { rating: 1 }));
  const secondRequest = (await call(third.builder, "createTestingRequest",
    testingArgs(third.proposalId, { productName: "Circuit Directory second round", testerTarget: null }))).id;
  const ratings = [1, 1, 1, 1, 1, 2];
  for (let i = 0; i < ratings.length; i++)
    await call(person(`tester-merge-${i + 1}`), "submitFeedback", feedbackArgs(secondRequest, { rating: ratings[i] }));
  const wsThird = await workspace(anon, third.proposalId);
  check("proposal rating merges exactly across requests",
    wsThird.feedbackSummary.rating.average === 1.14 && wsThird.feedbackSummary.rating.count === 7,
    JSON.stringify(wsThird.feedbackSummary.rating));
  check("proposal summary total spans both requests", wsThird.feedbackSummary.total === 7);
}

// ---- 6. Damaged and future feedback rows ----------------------------------
{
  const { proposalId, testingId } = await openTesting("author-damaged", "builder-damaged", {}, { testerTarget: 2 });
  await call(person("tester-damaged"), "submitFeedback", feedbackArgs(testingId, { rating: 4 }));
  const insert = (authorKey, fields) => sql(
    `INSERT INTO feedback (testing_request_id, author_key, easy_to_use, solved_problem, what_worked, what_failed, improvements, use_again, bug_report, device, platform, issue_type, rating, created_at)
     VALUES (?, ?, ?, ?, 'stored words', 'stored words', 'stored words', ?, NULL, ?, ?, ?, ?, ?)`,
    [testingId, authorKey, fields.easy ?? "yes", fields.solved ?? "yes", fields.again ?? "yes",
     fields.device ?? "phone", fields.platform ?? "android", fields.issue ?? "bug",
     fields.rating ?? null, fields.createdAt ?? Date.now()]);
  await insert("peer:future-tester", { rating: 5, createdAt: Date.now() + 2 * DAY });
  await insert("peer:bad-rating", { rating: 99 });
  await insert("peer:zero-rating", { rating: 0 });
  await insert("peer:bad-verdict", { solved: "definitely", easy: "maybe", again: "perhaps", rating: 5 });
  await insert("peer:unknown-fields", { device: "watch", platform: "symbian", issue: "vibes", rating: 3 });
  const card = (await workspace(anon, proposalId)).testing[0];
  check("future feedback does not count toward total or target",
    card.feedbackCount === 4 && card.summary.total === 4, JSON.stringify(card.summary));
  check("out of range ratings never enter the average",
    card.summary.rating.count === 2 && card.summary.rating.average === 3.5, JSON.stringify(card.summary.rating));
  check("damaged verdict row cannot split the totals",
    card.summary.solvedProblem.yes + card.summary.solvedProblem.partly + card.summary.solvedProblem.no === card.summary.total &&
    card.summary.devices.reduce((a, d) => a + d.count, 0) === card.summary.total &&
    card.summary.platforms.reduce((a, d) => a + d.count, 0) === card.summary.total,
    JSON.stringify(card.summary));
  check("unknown device and platform group as not specified, unknown issue is not an issue",
    card.summary.devices.some((d) => d.value === "not_specified" && d.count === 1) &&
    !card.summary.issues.some((d) => d.value === "vibes"), JSON.stringify(card.summary));
  const needsMore = await listTesting("needs_more");
  check("needs-more count uses the same feedback total as the card",
    needsMore.requests.some((r) => r.id === testingId) === card.needsMoreTesters,
    `card needsMore=${card.needsMoreTesters} total=${card.summary.total}`);
}

// ---- 7. Legacy text-only deadline counts agree ----------------------------
{
  const { proposalId, testingId } = await openTesting("author-legacy", "builder-legacy", {}, { testerTarget: null });
  await sql("UPDATE testing_requests SET deadline_at=NULL, deadline=? WHERE id=?",
    [new Date(Date.now() - DAY).toISOString(), testingId]);
  const ws = await workspace(anon, proposalId);
  check("legacy past text deadline reads expired in workspace",
    ws.testing[0].status === "closed" && ws.testing[0].expired === true);
  const open = await listTesting("open");
  check("legacy expired request leaves Testing Center open count",
    !open.requests.some((r) => r.id === testingId), JSON.stringify(open.requests.map((r) => r.id)));
  const home = await call(anon, "getHome", {});
  check("home testing count agrees with Testing Center open count",
    home.counts.testing === open.counts.open, `${home.counts.testing} vs ${open.counts.open}`);
  await expectError("feedback on legacy expired request refused",
    call(person("tester-legacy"), "submitFeedback", feedbackArgs(testingId)), "deadline passed");
  await sql("UPDATE testing_requests SET deadline=? WHERE id=?",
    [new Date(Date.now() + 2 * DAY).toISOString(), testingId]);
  const open2 = await listTesting("open");
  const closing = await listTesting("closing_soon");
  check("legacy future text deadline counts open and closing soon",
    open2.requests.some((r) => r.id === testingId) && closing.requests.some((r) => r.id === testingId) &&
    closing.counts.closingSoon === closing.total);
}

// ---- 8. Matched tester alert after category change ------------------------
{
  const matched = person("tester-matched-edu");
  await call(matched, "updateAvailability", {
    openToBuild: false, openToTest: true, categories: ["Education"], skillsText: "", availabilityNote: "",
  });
  const optedOut = person("tester-matched-off");
  await call(optedOut, "updateAvailability", {
    openToBuild: false, openToTest: true, categories: ["Education"], skillsText: "", availabilityNote: "",
  });
  const { author, needId, proposalId, testingId } = await openTesting("author-cat", "builder-cat");
  check("no matched alert before the category matches",
    (await sqlCount("SELECT COUNT(*) n FROM notifications WHERE type='testing_match' AND source_id=?", [testingId])) === 0);
  await call(optedOut, "updateAvailability", {
    openToBuild: false, openToTest: false, categories: ["Education"], skillsText: "", availabilityNote: "",
  });
  const detail = await call(author, "getNeed", { id: needId });
  await call(author, "editNeed", {
    needId,
    title: detail.need.title, description: detail.need.description,
    whyItMatters: detail.need.whyItMatters, whoExperiences: detail.need.whoExperiences,
    successDefinition: detail.need.successDefinition, category: "Education",
    referenceUrl: "", screenshotAction: "keep",
  });
  const matchRows = await sql(
    "SELECT recipient_key, body FROM notifications WHERE type='testing_match' AND source_id=?", [testingId]);
  check("category change alerts newly matched opted-in testers once",
    matchRows.length === 1 && matchRows[0].recipient_key === "peer:tester-matched-edu" &&
    String(matchRows[0].body).includes("Education"), JSON.stringify(matchRows));
  // Owner recategorization back and forth must not duplicate the alert.
  await admin("set_category", { id: needId, category: "Community" });
  await admin("set_category", { id: needId, category: "Education" });
  check("recategorizing again never duplicates the matched alert",
    (await sqlCount("SELECT COUNT(*) n FROM notifications WHERE type='testing_match' AND source_id=?", [testingId])) === 1);
  const edu = await listTesting("open", "Education");
  check("Testing Center category filter follows the new category",
    edu.requests.some((r) => r.id === testingId) && edu.counts.open === edu.total);
  const circuit = await listTesting("open", "Circuit Ecosystem");
  check("old category filter no longer lists the request",
    !circuit.requests.some((r) => r.id === testingId));
  check("workspace card category follows the change",
    (await workspace(anon, proposalId)).testing[0].category === "Education");
}

// ---- 9. Hidden and completed proposal feedback ----------------------------
{
  const { builder, proposalId, testingId } = await openTesting("author-hidden", "builder-hidden");
  await call(person("tester-hidden"), "submitFeedback", feedbackArgs(testingId));
  await admin("hide_proposal", { id: proposalId });
  await expectError("feedback on hidden proposal refused",
    call(person("tester-hidden2"), "submitFeedback", feedbackArgs(testingId)), "not open");
  const open = await listTesting("open");
  const all = await listTesting("all");
  check("hidden proposal request leaves every Testing Center filter",
    !open.requests.some((r) => r.id === testingId) && !all.requests.some((r) => r.id === testingId));
  await expectError("anonymous workspace of hidden proposal refused", workspace(anon, proposalId));
  const builderWs = await workspace(builder, proposalId);
  check("builder own workspace keeps testing and feedback together",
    builderWs.testing.length === 1 && builderWs.feedback.length === 1 && builderWs.feedbackSummary.total === 1,
    JSON.stringify([builderWs.testing.length, builderWs.feedback.length, builderWs.feedbackSummary.total]));
  await admin("restore_proposal", { id: proposalId });
  await move(builder, proposalId, "completed", {
    evidenceUrl: "https://example.com/directory-v1",
    completionNote: "Directory delivered with public evidence and status history.",
  });
  await expectError("feedback on completed proposal refused",
    call(person("tester-hidden3"), "submitFeedback", feedbackArgs(testingId)));
  const allAfter = await listTesting("all");
  const completedCard = allAfter.requests.find((r) => r.id === testingId);
  check("completed proposal request stays in all with honest closed reason",
    Boolean(completedCard) && completedCard.status === "closed" && completedCard.closedReason === "proposal_completed",
    JSON.stringify(completedCard ?? null));
  const openAfter = await listTesting("open");
  check("completed proposal request never counts open",
    !openAfter.requests.some((r) => r.id === testingId) && openAfter.counts.open === openAfter.total);
  const home = await call(anon, "getHome", {});
  check("home count still agrees after completion", home.counts.testing === openAfter.counts.open);
  const wsDone = await workspace(anon, proposalId);
  check("workspace and Testing Center agree on completed feedback count",
    wsDone.testing[0].feedbackCount === completedCard?.feedbackCount && wsDone.feedbackSummary.total === 1);
}

// ---- 10. Filters and counts agree with workspace --------------------------
{
  const open = await listTesting("open");
  const closing = await listTesting("closing_soon");
  const needsMore = await listTesting("needs_more");
  const all = await listTesting("all");
  check("every filter total equals its count",
    open.total === open.counts.open && closing.total === closing.counts.closingSoon &&
    needsMore.total === needsMore.counts.needsMore && all.total === all.counts.all);
  check("counts object identical across filters",
    JSON.stringify(open.counts) === JSON.stringify(closing.counts) &&
    JSON.stringify(open.counts) === JSON.stringify(needsMore.counts) &&
    JSON.stringify(open.counts) === JSON.stringify(all.counts),
    JSON.stringify([open.counts, closing.counts, needsMore.counts, all.counts]));
  check("closing soon is a subset of open, needs more is a subset of open",
    closing.requests.every((r) => open.requests.some((o) => o.id === r.id)) &&
    needsMore.requests.every((r) => open.requests.some((o) => o.id === r.id)));
  check("open cards all read open, all cards carry a summary",
    open.requests.every((r) => r.status === "open") &&
    all.requests.every((r) => r.summary && r.feedbackCount === r.summary.total));
  const home = await call(anon, "getHome", {});
  check("home testing count equals Testing Center open count", home.counts.testing === open.counts.open);
  check("home looking-for-testers cards are open requests",
    home.lookingForTesters.every((r) => r.status === "open" && open.requests.some((o) => o.id === r.id)));
}

// ---- 11. Client wiring -----------------------------------------------------
{
  const app = read("client/src/App.tsx");
  check("client offers feedback editing inside the window",
    app.includes("editFeedback") && app.includes("Edit your feedback"));
  check("client shows the edited marker on feedback", app.includes("feedbackEdited") || app.includes("Edited {a}"));
  check("client tells builders their own feedback does not count",
    app.includes("does not count as tester feedback") || app.includes("cannot submit tester feedback on your own build"));
  check("documentation carries the Step 36 section", app.includes("Step 36 testing and feedback quality"));
}

console.log(`step36 checks=${checks} actionCalls=${actionCalls} failures=${failures.length}`);
for (const failure of failures) console.log(`FAIL ${failure}`);
process.exit(failures.length ? 1 : 0);
