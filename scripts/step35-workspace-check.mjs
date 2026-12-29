// Step 35 builder workspace and proposal lifecycle depth.
//
// Isolated in-memory database from the shipped migrations, built server
// actions, test identities only. Drives the full proposal state matrix
// (legal and illegal, builder, author and owner), milestone order and
// completion history, progress order and correction by append, completion
// evidence and verification reset, reopen after completion, cancel with
// open testing dependents, two builders on one need, author acceptance
// while another builder builds, stale active proposals, workspace deep
// links, comparison after edits, history order and attribution, and count
// agreement across board, detail, workspace, builds, solutions, testing,
// home and profiles. It never opens the live app.db.
// Build first so server/dist/actions.js matches source.
// Run: bun scripts/step35-workspace-check.mjs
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
const author = ctx(peer("author", "Need Author"));
const author2 = ctx(peer("author2", "Second Author"));
const builder = ctx(peer("builder", "Builder One"));
const builder2 = ctx(peer("builder2", "Builder Two"));
const builder3 = ctx(peer("builder3", "Builder Three"));
const builder4 = ctx(peer("builder4", "Builder Four"));
const tester = ctx(peer("tester", "Tester"));
const stranger = ctx(peer("stranger", "Stranger"));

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
let proposalSeq = 0;
const proposalArgs = (needId, overrides = {}) => {
  proposalSeq++;
  return {
    needId,
    title: `Verified ecosystem directory build ${proposalSeq}`,
    solution: `Build a public directory variant ${proposalSeq} where every project record carries owner, status, evidence links and a visible update history for community checking.`,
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
const move = (c, proposalId, status, extra = {}) =>
  call(c, "updateProposalStatus", { proposalId, status, evidenceUrl: "", completionNote: "", ...extra });
const workspace = (c, id) => call(c, "getProposal", { id });

// ---- 1. Full builder transition matrix ------------------------------------
// One fresh stored proposal per cell, a distinct builder per from-state so
// the hourly status allowance never masks a transition result.
const matrixNeed = (await call(author, "submitNeed", needArgs())).id;
const STATES = ["submitted", "under_review", "accepted", "in_progress", "testing", "completed", "cancelled"];
const LEGAL = {
  submitted: ["under_review", "accepted", "cancelled"],
  under_review: ["submitted", "accepted", "cancelled"],
  accepted: ["in_progress", "cancelled"],
  in_progress: ["completed", "cancelled"],
  testing: ["in_progress", "completed", "cancelled"],
  completed: [],
  cancelled: [],
};
async function storedProposal(needId, builderKey, status) {
  const now = Date.now();
  const row = await sqlOne(
    `INSERT INTO proposals (need_id, builder_key, title, solution, what_will_be_built, technical_approach, timeline, limitations, demo_url, repo_url, status, completion_note, verified, hidden, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?) RETURNING id`,
    [needId, builderKey, `Matrix proposal ${status} ${Math.random()}`,
     "Matrix solution text that is long enough for the stored record.",
     "Matrix scope", "Matrix approach", "One week", "Matrix limits",
     "https://example.com/matrix", null, status,
     status === "completed" ? "Matrix delivery note for the stored record." : null, now, now],
  );
  return Number(row.id);
}
for (const from of STATES) {
  const c = ctx(peer(`matrix-${from}`, `Matrix ${from}`));
  for (const to of STATES) {
    if (to === from) continue;
    const id = await storedProposal(matrixNeed, `peer:matrix-${from}`, from);
    const attempt = move(c, id, to, {
      evidenceUrl: "https://example.com/matrix",
      completionNote: "Matrix delivery note for the stored record.",
    });
    if (LEGAL[from].includes(to)) {
      try {
        await attempt;
        const after = await sqlOne("SELECT status FROM proposals WHERE id=?", [id]);
        check(`builder ${from} to ${to} legal`, after.status === to, String(after.status));
      } catch (error) {
        check(`builder ${from} to ${to} legal`, false, String(error?.message ?? error));
      }
    } else {
      await expectError(`builder ${from} to ${to} refused`, attempt);
      const after = await sqlOne("SELECT status FROM proposals WHERE id=?", [id]);
      check(`builder ${from} to ${to} leaves state`, after.status === from, String(after.status));
    }
  }
}
// Same-state saves are honest no-ops with no new history, except a
// cancelled record refuses evidence changes.
for (const from of STATES) {
  const c = ctx(peer(`noop-${from}`, `Noop ${from}`));
  const id = await storedProposal(matrixNeed, `peer:noop-${from}`, from);
  const before = await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=?", [id]);
  await move(c, id, from, {
    evidenceUrl: "https://example.com/matrix",
    completionNote: from === "completed" ? "Matrix delivery note for the stored record." : "",
  });
  check(`same state ${from} adds no history`,
    (await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=?", [id])) === before);
}
{
  const id = await storedProposal(matrixNeed, "peer:noop-cancelled", "cancelled");
  await expectError("cancelled evidence change refused",
    move(ctx(peer("noop-cancelled", "Noop cancelled")), id, "cancelled", { evidenceUrl: "https://example.com/changed" }),
    "cancelled");
  const after = await sqlOne("SELECT demo_url FROM proposals WHERE id=?", [id]);
  check("cancelled demo link unchanged", after.demo_url === "https://example.com/matrix", String(after.demo_url));
}
// Owner extras: reopen completed into testing and revive cancelled into
// submitted are the only owner-only moves; skipping the graph is refused.
{
  const done = await storedProposal(matrixNeed, "peer:owner-extra", "completed");
  await move(owner, done, "testing");
  check("owner reopens completed into testing",
    (await sqlOne("SELECT status, verified, completion_note FROM proposals WHERE id=?", [done])).status === "testing");
  const done2 = await storedProposal(matrixNeed, "peer:owner-extra", "completed");
  await expectError("owner completed to in_progress refused", move(owner, done2, "in_progress"));
  const cancelled = await storedProposal(matrixNeed, "peer:owner-extra", "cancelled");
  await move(owner, cancelled, "submitted");
  check("owner revives cancelled into submitted",
    (await sqlOne("SELECT status FROM proposals WHERE id=?", [cancelled])).status === "submitted");
  const cancelled2 = await storedProposal(matrixNeed, "peer:owner-extra", "cancelled");
  await expectError("owner cancelled to accepted refused", move(owner, cancelled2, "accepted"));
  const fresh = await storedProposal(matrixNeed, "peer:owner-extra", "submitted");
  await expectError("owner cannot skip submitted to completed",
    move(owner, fresh, "completed", { evidenceUrl: "https://example.com/matrix", completionNote: "Owner skip attempt delivery note." }));
  const building = await storedProposal(matrixNeed, "peer:owner-extra", "in_progress");
  await expectError("owner cannot enter testing without an open request", move(owner, building, "testing"), "testing request");
}

// ---- 2. Two builders, author acceptance while another builds --------------
const need1 = (await call(author, "submitNeed", needArgs({
  title: "Phone friendly project status board for builders",
  description: "Builders on phones cannot see which ecosystem projects need help, so effort is duplicated and good projects wait without testers or feedback.",
}))).id;
const p1 = (await call(builder, "submitProposal", proposalArgs(need1))).id;
const p2 = (await call(builder2, "submitProposal", proposalArgs(need1, {
  title: "Lightweight status board with checked records",
  solution: "Build a lightweight board variant where each project row shows a checked status, the checker name and the evidence link beside it.",
}))).id;
await move(builder, p1, "accepted");
await move(builder, p1, "in_progress");
let authorReviewed = true;
try { await move(author, p2, "under_review"); } catch { authorReviewed = false; }
check("author can mark second proposal under review while first builds", authorReviewed);
let authorAccepted = true;
try { await move(author, p2, "accepted"); } catch { authorAccepted = false; }
check("author can accept second proposal while first builds", authorAccepted);
let ws2 = await workspace(anon, p2);
check("author acceptance lands while first builder builds", ws2.proposal.status === "accepted");
check("workspace tells the author they can review", (await workspace(author, p2)).viewerIsNeedAuthor === true);
check("workspace tells the owner who they are", (await workspace(owner, p2)).viewerIsOwner === true);
check("workspace does not call a stranger owner or reviewer",
  (await workspace(stranger, p2)).viewerIsOwner === false && (await workspace(stranger, p2)).viewerIsNeedAuthor === false);
await expectError("author cannot start building for the builder", move(author, p2, "in_progress"));
await expectError("author cannot cancel a proposal", move(author, p2, "cancelled"));
await expectError("author cannot complete a proposal",
  move(author, p2, "completed", { evidenceUrl: "https://example.com/x", completionNote: "Author completion attempt note." }));
await expectError("stranger cannot accept a proposal", move(stranger, p2, "accepted"));
const builder2Alerts = await call(builder2, "listNotifications", { page: 1, pageSize: 50, unreadOnly: false, cursor: "" });
check("builder is alerted about author acceptance",
  builder2Alerts.notifications.some((n) => n.type === "proposal_status" && n.proposalId === p2 && /accepted/.test(n.body)));
const detail1 = await call(anon, "getNeed", { id: need1 });
const acceptEvent = detail1.timeline.filter((t) => t.eventType === "proposal_accepted").at(-1);
check("history attributes acceptance to the author", Boolean(acceptEvent) && acceptEvent.actorName === "Need Author",
  JSON.stringify(detail1.timeline.map((t) => [t.eventType, t.actorName])));

// ---- 3. Milestones: order, completion, reopen history, counts -------------
await call(builder, "addMilestone", { proposalId: p1, title: "Prototype records" });
await call(builder, "addMilestone", { proposalId: p1, title: "Public status pages" });
await call(builder, "addMilestone", { proposalId: p1, title: "Prototype records" });
let ws1 = await workspace(anon, p1);
check("milestones keep insertion order with duplicate titles distinct",
  ws1.milestones.map((m) => m.title).join("|") === "Prototype records|Public status pages|Prototype records" &&
  new Set(ws1.milestones.map((m) => m.id)).size === 3);
const [m1, m2, m3] = ws1.milestones.map((m) => m.id);
await call(builder, "toggleMilestone", { milestoneId: m3, done: true });
await call(builder, "toggleMilestone", { milestoneId: m1, done: true });
ws1 = await workspace(anon, p1);
check("milestone counts agree in workspace summary",
  ws1.proposal.milestonesDone === 2 && ws1.proposal.milestonesTotal === 3,
  JSON.stringify([ws1.proposal.milestonesDone, ws1.proposal.milestonesTotal]));
const compare1 = await call(anon, "compareProposals", { needId: need1 });
const cmp1 = compare1.proposals.find((p) => p.id === p1);
check("milestone counts agree in comparison",
  cmp1.milestonesDone === 2 && cmp1.milestonesTotal === 3 && cmp1.milestones.map((m) => m.done).join() === "true,false,true");
check("milestone additions enter history",
  (await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=? AND event_type='milestone_added'", [p1])) === 3);
await call(builder, "toggleMilestone", { milestoneId: m3, done: false });
check("reopening a milestone enters history",
  (await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=? AND event_type='milestone_reopened'", [p1])) === 1);
const concurrent = await Promise.allSettled(Array.from({ length: 4 }, () =>
  call(builder, "toggleMilestone", { milestoneId: m2, done: true })));
check("concurrent milestone desired state settles", concurrent.every((r) => r.status === "fulfilled"));
check("concurrent milestone completion history once",
  (await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=? AND event_type='milestone_completed' AND description LIKE '%Public status pages%'", [p1])) === 1);

// ---- 4. Progress order, correction by append, comparison ------------------
await call(builder, "addProgressUpdate", { proposalId: p1, content: "First progress: records import works on a phone.", evidenceUrl: "" });
await call(builder, "addProgressUpdate", { proposalId: p1, content: "Correction to the first update: import works, status labels are next.", evidenceUrl: "https://example.com/directory" });
ws1 = await workspace(anon, p1);
check("progress lists newest first", ws1.updates[0].content.startsWith("Correction") && ws1.updates[1].content.startsWith("First"));
check("progress count agrees in workspace summary", ws1.proposal.progressCount === 2, String(ws1.proposal.progressCount));
const compare2 = await call(anon, "compareProposals", { needId: need1 });
const cmp1b = compare2.proposals.find((p) => p.id === p1);
check("progress count and latest agree in comparison",
  cmp1b.progressCount === 2 && cmp1b.latestProgress.content.startsWith("Correction"));
check("progress has no silent edit action", !("editProgressUpdate" in Actions) && !("deleteProgressUpdate" in Actions));
check("fresh progress is not stale", ws1.proposal.stale === false && ws1.proposal.daysSinceProgress === 0,
  JSON.stringify([ws1.proposal.stale, ws1.proposal.daysSinceProgress]));

// ---- 5. Testing guards, completion closes dependents ----------------------
const t1 = (await call(builder, "createTestingRequest", testingArgs(p1))).id;
ws1 = await workspace(anon, p1);
check("creating testing moves proposal to testing", ws1.proposal.status === "testing");
await expectError("manual testing to in_progress refused while request open",
  move(builder, p1, "in_progress"), "Close the open testing request");
await call(tester, "submitFeedback", feedbackArgs(t1));
await move(builder, p1, "completed", {
  evidenceUrl: "https://example.com/directory-v1",
  completionNote: "Directory delivered with public evidence and status history.",
});
ws1 = await workspace(anon, p1);
check("completion closes the open testing request",
  ws1.testing.length === 1 && ws1.testing[0].status === "closed" && ws1.testing[0].closedReason === "proposal_completed",
  JSON.stringify(ws1.testing.map((t) => [t.status, t.closedReason])));
check("testing closure enters history",
  (await sqlCount("SELECT COUNT(*) n FROM timeline_events WHERE proposal_id=? AND event_type='testing_closed'", [p1])) >= 1);
await expectError("feedback refused after completion closed testing",
  call(stranger, "submitFeedback", feedbackArgs(t1, { whatWorked: "Late feedback that must not land anywhere." })));
const testingOpen = await call(anon, "listTesting", { filter: "open", category: "All", page: 1, pageSize: 20, cursor: "" });
check("testing center open count excludes completed proposal request",
  !testingOpen.requests.some((r) => r.id === t1) && testingOpen.counts.open === testingOpen.total);
const home1 = await call(anon, "getHome", {});
check("home testing count agrees with testing center", home1.counts.testing === testingOpen.counts.open,
  `${home1.counts.testing} vs ${testingOpen.counts.open}`);
check("need solved by first completion while second still accepted",
  (await call(anon, "getNeed", { id: need1 })).need.status === "solved");

// ---- 6. Closed record: completed work is frozen, evidence resets verify ---
await admin("verify_proposal", { id: p1 });
ws1 = await workspace(anon, p1);
check("verified badge on completed evidence", ws1.proposal.verified === true);
await expectError("completed milestone add refused", call(builder, "addMilestone", { proposalId: p1, title: "Late milestone" }), "completed");
await expectError("completed milestone toggle refused", call(builder, "toggleMilestone", { milestoneId: m2, done: false }), "completed");
await expectError("completed progress refused",
  call(builder, "addProgressUpdate", { proposalId: p1, content: "Late progress after completion.", evidenceUrl: "" }), "completed");
await move(builder, p1, "completed", {
  evidenceUrl: "https://example.com/directory-v1",
  completionNote: "Directory delivered with public evidence and status history.",
});
check("same evidence keeps verification", (await workspace(anon, p1)).proposal.verified === true);
await move(builder, p1, "completed", {
  evidenceUrl: "https://example.com/directory-v2",
  completionNote: "Directory delivered with public evidence and status history.",
});
ws1 = await workspace(anon, p1);
check("changed evidence resets verification", ws1.proposal.verified === false && ws1.proposal.demoUrl.endsWith("directory-v2"));
const compare3 = await call(anon, "compareProposals", { needId: need1 });
check("comparison shows unverified after evidence change",
  compare3.proposals.find((p) => p.id === p1).verified === false);
await admin("verify_proposal", { id: p1 });
await move(builder, p1, "completed", {
  evidenceUrl: "https://example.com/directory-v2",
  completionNote: "Delivery note corrected after verification.",
});
check("note-only change resets verification", (await workspace(anon, p1)).proposal.verified === false);
await admin("verify_proposal", { id: p1 });
await move(owner, p1, "testing");
ws1 = await workspace(anon, p1);
check("owner reopen clears verification and delivery note",
  ws1.proposal.status === "testing" && ws1.proposal.verified === false && !ws1.proposal.completionNote);
await call(builder, "addProgressUpdate", { proposalId: p1, content: "Reopened for a second checking round.", evidenceUrl: "" });
check("reopened workspace accepts progress again", (await workspace(anon, p1)).proposal.progressCount === 3);
await move(builder, p1, "in_progress");
check("testing with no open request can return to in progress",
  (await workspace(anon, p1)).proposal.status === "in_progress");
await move(builder, p1, "completed", {
  evidenceUrl: "https://example.com/directory-v2",
  completionNote: "Second checking round delivered and recorded.",
});
check("recompletion after reopen works", (await workspace(anon, p1)).proposal.status === "completed");

// ---- 7. Cancel with dependents, then owner revive -------------------------
const need2 = (await call(author2, "submitNeed", needArgs({
  title: "Offline reading list for circuit learners",
  description: "Learners with weak connections cannot keep circuit lessons available offline, so study stops whenever the network drops during travel.",
  category: "Education",
}))).id;
const p3 = (await call(builder3, "submitProposal", proposalArgs(need2, {
  title: "Offline lesson pack with checked downloads",
  solution: "Build downloadable lesson packs where each pack lists its lessons, size and a checksum so learners can trust the offline copy.",
}))).id;
await move(builder3, p3, "accepted");
const t3 = (await call(builder3, "createTestingRequest", testingArgs(p3, {
  productName: "Offline lesson pack",
  demoUrl: "https://example.com/lessons",
}))).id;
await move(builder3, p3, "cancelled");
let ws3 = await workspace(anon, p3);
check("cancel closes the open testing request",
  ws3.testing[0].status === "closed" && ws3.testing[0].closedReason === "proposal_cancelled",
  JSON.stringify(ws3.testing.map((t) => [t.status, t.closedReason])));
await expectError("feedback refused after cancel closed testing",
  call(tester, "submitFeedback", feedbackArgs(t3, { whatWorked: "Feedback for a cancelled build must not land." })));
await expectError("cancelled milestone add refused", call(builder3, "addMilestone", { proposalId: p3, title: "Late milestone" }), "cancelled");
await expectError("cancelled progress refused",
  call(builder3, "addProgressUpdate", { proposalId: p3, content: "Late progress after cancellation.", evidenceUrl: "" }), "cancelled");
await expectError("builder cannot leave cancelled", move(builder3, p3, "submitted"));
await move(owner, p3, "submitted");
ws3 = await workspace(anon, p3);
check("owner revive reopens the workspace record", ws3.proposal.status === "submitted");
await call(builder3, "addMilestone", { proposalId: p3, title: "Restart checklist" });
check("revived workspace accepts milestones", (await workspace(anon, p3)).milestones.length === 1);
check("revived testing request stays closed until reopened on purpose",
  (await workspace(anon, p3)).testing[0].status === "closed");

// ---- 8. Expired testing exit and reopen -----------------------------------
const p4 = (await call(builder4, "submitProposal", proposalArgs(need2, {
  title: "Printable circuit worksheets for classrooms",
  solution: "Build printable worksheets where each exercise carries a worked answer key and a difficulty label for classroom teachers.",
}))).id;
await move(builder4, p4, "accepted");
const t4 = (await call(builder4, "createTestingRequest", testingArgs(p4, {
  productName: "Circuit worksheets",
  demoUrl: "https://example.com/worksheets",
  deadline: new Date(Date.now() + DAY).toISOString(),
}))).id;
await sql("UPDATE testing_requests SET deadline_at=?, deadline=? WHERE id=?",
  [Date.now() - 1000, new Date(Date.now() - 1000).toISOString(), t4]);
let ws4 = await workspace(anon, p4);
check("expired request reads closed while proposal still testing",
  ws4.testing[0].status === "closed" && ws4.testing[0].expired === true && ws4.proposal.status === "testing");
await move(builder4, p4, "in_progress");
check("expired testing can return to in progress", (await workspace(anon, p4)).proposal.status === "in_progress");
await call(builder4, "manageTestingRequest", {
  testingRequestId: t4, action: "extend", deadline: new Date(Date.now() + 2 * DAY).toISOString(),
});
ws4 = await workspace(anon, p4);
check("extending an expired request reopens testing",
  ws4.testing[0].status === "open" && ws4.proposal.status === "testing");
await call(builder4, "manageTestingRequest", { testingRequestId: t4, action: "close", deadline: "" });
ws4 = await workspace(anon, p4);
check("closing the last request returns proposal to in progress",
  ws4.testing[0].status === "closed" && ws4.proposal.status === "in_progress");

// ---- 9. Stale active proposal surfacing -----------------------------------
const staleId = await storedProposal(need2, "peer:builder4", "in_progress");
await sql("UPDATE proposals SET created_at=?, updated_at=? WHERE id=?",
  [Date.now() - 20 * DAY, Date.now() - 20 * DAY, staleId]);
let wsStale = await workspace(anon, staleId);
check("active proposal with no progress for 20 days is stale",
  wsStale.proposal.stale === true && wsStale.proposal.daysSinceProgress >= 20 && wsStale.proposal.lastProgressAt === null,
  JSON.stringify([wsStale.proposal.stale, wsStale.proposal.daysSinceProgress, wsStale.proposal.lastProgressAt]));
await call(builder4, "addProgressUpdate", { proposalId: staleId, content: "Progress resumed after a quiet period.", evidenceUrl: "" });
wsStale = await workspace(anon, staleId);
check("new progress clears staleness", wsStale.proposal.stale === false && wsStale.proposal.daysSinceProgress === 0);
await sql("UPDATE progress_updates SET created_at=? WHERE proposal_id=?", [Date.now() - 15 * DAY, staleId]);
wsStale = await workspace(anon, staleId);
check("old progress is stale again at 15 days",
  wsStale.proposal.stale === true && wsStale.proposal.daysSinceProgress >= 15);
await sql("UPDATE progress_updates SET created_at=? WHERE proposal_id=?", [Date.now() + DAY, staleId]);
wsStale = await workspace(anon, staleId);
check("future dated progress never reads stale or negative",
  wsStale.proposal.stale === false && wsStale.proposal.daysSinceProgress === 0);
const doneStale = await storedProposal(need2, "peer:builder4", "completed");
await sql("UPDATE proposals SET created_at=? WHERE id=?", [Date.now() - 40 * DAY, doneStale]);
check("completed proposal is never stale", (await workspace(anon, doneStale)).proposal.stale === false);

// ---- 10. Comparison after edits -------------------------------------------
await call(builder2, "editProposal", {
  proposalId: p2,
  title: "Lightweight status board with checked records v2",
  solution: "Build a lightweight board variant where each project row shows a checked status, the checker name, the evidence link and the last checked date beside it.",
  whatWillBeBuilt: "Searchable project records, status filters and public evidence pages.",
  technicalApproach: "Server stored records with append only history and moderation controls.",
  timeline: "Three weeks",
  limitations: "Project owners must keep their own status current.",
  demoUrl: "https://example.com/board-v2",
  repoUrl: "",
});
const compare4 = await call(anon, "compareProposals", { needId: need1 });
const cmp2 = compare4.proposals.find((p) => p.id === p2);
check("comparison carries edited values and edited marker",
  cmp2.title.endsWith("v2") && cmp2.demoUrl === "https://example.com/board-v2" && Boolean(cmp2.editedAt));
check("comparison keeps chronological order, no winner",
  compare4.proposals.map((p) => p.id).join() === [p1, p2].join());

// ---- 11. Counts agree across surfaces -------------------------------------
const detailCounts = await call(anon, "getNeed", { id: need1 });
const builds = await call(anon, "listBuilds", { page: 1, pageSize: 50, cursor: "" });
const solutions = await call(anon, "listSolutions", { search: "", page: 1, pageSize: 50, cursor: "" });
check("need proposal count agrees with detail and comparison",
  detailCounts.need.proposalCount === 2 && detailCounts.proposals.length === 2 && compare4.totalVisible === 2,
  JSON.stringify([detailCounts.need.proposalCount, detailCounts.proposals.length, compare4.totalVisible]));
check("builds total equals stored visible proposals on visible needs",
  builds.total >= builds.proposals.length && builds.proposals.length === 50 && builds.proposals.every((p) => !p.hidden && !p.needWithdrawn));
check("solutions are only testing or completed",
  solutions.solutions.every((p) => p.status === "testing" || p.status === "completed") &&
  solutions.total === solutions.solutions.length);
const builderProfile = await call(builder, "getProfile", {});
check("own profile proposal count agrees with its list",
  builderProfile.counts.myProposals === builderProfile.myProposals.length,
  `${builderProfile.counts.myProposals} vs ${builderProfile.myProposals.length}`);
const builderPublicId = builderProfile.publicId;
check("builder has a public profile id", Boolean(builderPublicId));
const publicProfile = await call(anon, "getPublicProfile", {
  publicId: builderPublicId, needsPage: 1, proposalsPage: 1, completedPage: 1, feedbackPage: 1,
  needsCursor: "", proposalsCursor: "", completedCursor: "", feedbackCursor: "",
});
check("public profile proposal states sum to its total",
  Object.values(publicProfile.counts.proposalsByState).reduce((a, b) => a + b, 0) === publicProfile.counts.proposalsTotal &&
  publicProfile.proposalsTotal === publicProfile.counts.proposalsTotal);
// Hidden proposal: public surfaces drop it, the builder own profile keeps
// the record and its count together.
await admin("hide_proposal", { id: p2 });
const detailHidden = await call(anon, "getNeed", { id: need1 });
check("hidden proposal leaves public detail and count",
  detailHidden.need.proposalCount === 1 && detailHidden.proposals.length === 1);
const compareHidden = await call(anon, "compareProposals", { needId: need1 });
check("hidden proposal leaves comparison for everyone", compareHidden.totalVisible === 1);
const builder2Profile = await call(builder2, "getProfile", {});
check("own hidden proposal stays listed and counted together",
  builder2Profile.counts.myProposals === builder2Profile.myProposals.length &&
  builder2Profile.myProposals.some((p) => p.id === p2 && p.hidden));
await admin("restore_proposal", { id: p2 });
check("restored proposal returns to public count",
  (await call(anon, "getNeed", { id: need1 })).need.proposalCount === 2);
// Proposal on a moderation-hidden need: own profile count and list agree.
await admin("hide_need", { id: need2 });
const builder3Profile = await call(builder3, "getProfile", {});
check("proposal on hidden need count agrees with own list",
  builder3Profile.counts.myProposals === builder3Profile.myProposals.length,
  `${builder3Profile.counts.myProposals} vs ${builder3Profile.myProposals.length}`);
await admin("restore_need", { id: need2 });

// ---- 12. History chain order and attribution ------------------------------
const finalDetail = await call(anon, "getNeed", { id: need1 });
const ids = finalDetail.timeline.map((t) => t.id);
check("history is strictly oldest first", ids.every((id, i) => i === 0 || id > ids[i - 1]));
const types = finalDetail.timeline.map((t) => t.eventType);
for (const expected of ["proposal_submitted", "proposal_accepted", "milestone_added", "milestone_completed",
  "milestone_reopened", "progress_update", "testing_started", "tester_feedback", "proposal_completed",
  "testing_closed", "completion_verified", "proposal_testing", "proposal_edited"]) {
  check(`history carries ${expected}`, types.includes(expected), types.join(","));
}
check("every history event names an actor",
  finalDetail.timeline.every((t) => typeof t.actorName === "string" && t.actorName.length > 0));

// ---- 13. Workspace deep link and solution share fragment ------------------
const card = await call(anon, "getShareCard", { kind: "solution", id: p1, publicId: "" });
check("solution share fragment opens the workspace", card.fragment === `#proposal/${p1}`, card.fragment);
const deviceState = read("client/src/device-state.ts");
const app = read("client/src/App.tsx");
check("deep link parser accepts proposal fragments",
  deviceState.includes('"proposal"') && /proposal\\\//.test(deviceState));
check("opening a workspace writes its fragment",
  app.includes("`#proposal/${id}`"));
check("workspace status choices are the legal next states only",
  app.includes("legalNextStates") && !app.includes("{PROPOSAL_STATES.map((s) => ("));
check("closed workspace hides work forms",
  app.includes("closedRecord") && app.includes("This workspace is a closed record"));
check("author review controls exist on the need page",
  app.includes("Accept proposal") && app.includes("Mark under review"));

console.log(`step35 checks=${checks} actionCalls=${actionCalls} failures=${failures.length}`);
for (const failure of failures) console.log(`FAIL ${failure}`);
process.exit(failures.length ? 1 : 0);
