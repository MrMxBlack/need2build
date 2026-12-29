// Step 48 owner one-day operation simulation (sandbox only).
//
// A busy day arrives in an isolated in-memory database built from the
// shipped migrations: anti-spam holds, risk flags, open reports, pending
// proposals, testing closing soon, a stale need, new members and a backup
// ten days old. The owner clears every queue through the real handlers,
// re-reading the daily brief after each decision so a stale count fails
// here. Tap accounting is a static model of the shipped Moderation UI:
// before this round each queue decision cost 3 taps and 2 full screen
// jumps (action, scroll to the top confirmation, Yes, stranded at the
// top, brief button back to the queue); after, the confirmation is a
// bottom sheet in place, 2 taps and no jump. The script pins the wiring
// that makes the after model true. It never opens the live app.db.
// Build first. Run: bun scripts/step48-owner-day-check.mjs
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";
import { loadZh } from "./zh-dict.mjs";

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
const now = Date.now();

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
const owner = ctx({ source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true });
const author = ctx(peer("author", "Author"));
const builder = ctx(peer("builder", "Builder"));
const builder2 = ctx(peer("builder2", "Builder Two"));
const tester = ctx(peer("tester", "Tester"));
const spammer = ctx(peer("spammer", "Spammer"));
const reporters = [1, 2, 3, 4].map((i) => ctx(peer(`reporter${i}`, `Reporter ${i}`)));
const newcomers = [1, 2, 3, 4, 5, 6].map((i) => ctx(peer(`new${i}`, `New Member ${i}`)));

async function call(c, name, args = {}) {
  const action = Actions[name];
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
const admin = (kind, rest = {}) => call(owner, "adminAction", { kind, id: 0, relatedId: 0, targetKey: "", reason: "", ...rest });
async function sql(text, args = []) { return (await client.execute({ sql: text, args })).rows; }
async function sqlOne(text, args = []) { return (await sql(text, args))[0] ?? {}; }
const needArgs = (overrides = {}) => ({
  title: "Circuit directory discovery for ecosystem projects",
  description: "People cannot tell which TapeOut ecosystem projects are active today, so useful work stays hidden and repeated questions fill community spaces.",
  whyItMatters: "A trusted directory helps members find active projects and builders find real users.",
  whoExperiences: "TapeOut community members, builders and testers",
  successDefinition: "A visitor can find an active project, its owner and its current status within one minute.",
  category: "Circuit Ecosystem", referenceUrl: "", ...overrides,
});
const proposalArgs = (needId, overrides = {}) => ({
  needId, title: "Verified ecosystem directory with public evidence",
  solution: "Build a public directory where every project record carries owner, status, evidence links and a visible update history for community checking.",
  whatWillBeBuilt: "Searchable project records, status filters and public evidence pages.",
  technicalApproach: "Server stored records with append only history and moderation controls.",
  timeline: "Two weeks", limitations: "Project owners must keep their own status current.",
  demoUrl: "https://example.com/directory", repoUrl: "", ...overrides,
});

// ---- The busy day arrives ----------------------------------------------
await call(owner, "updateProfile", { displayName: "Rohan", bio: "Platform owner." });
await call(author, "updateProfile", { displayName: "Author", bio: "" });
await call(builder, "updateProfile", { displayName: "Builder", bio: "" });
await call(builder2, "updateProfile", { displayName: "Builder Two", bio: "" });
await call(tester, "updateProfile", { displayName: "Tester", bio: "" });
await call(spammer, "updateProfile", { displayName: "Spammer", bio: "" });
for (const [i, r] of reporters.entries()) await call(r, "updateProfile", { displayName: `Reporter ${i + 1}`, bio: "" });
for (const [i, n] of newcomers.entries()) await call(n, "updateProfile", { displayName: `New Member ${i + 1}`, bio: "" });
// Established accounts are not new today; only the six newcomers are.
await sql("UPDATE profiles SET created_at = ? WHERE identity_key NOT LIKE 'peer:new%'", [now - 40 * DAY]);

const main = await call(author, "submitNeed", needArgs());
const stale = await sqlOne(
  `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, created_at, updated_at)
   VALUES ('Stale wallet backup reminder for new members', 'New members forget recovery words.', 'It prevents loss.', 'New members', 'A reminder is shown.', 'Education', 'peer:author', 'open', 0, 0, ?, ?) RETURNING id`,
  [now - 20 * DAY, now - 20 * DAY],
);
const staleId = Number(stale.id);

const pending = [];
const pendingTexts = [
  ["Searchable directory index with verified project records", "Build an index page where each ecosystem project record shows owner, current status, evidence links and update history for community checking."],
  ["Phone first project finder with status filters", "Create a lightweight finder that filters active projects by category and status, loads fast on small phones, and opens each record in one tap."],
  ["Weekly digest of newly active ecosystem builds", "Publish a weekly digest generated from real project records, listing newly active builds, recent evidence and maintainers who asked for testers."],
];
for (const [title, solution] of pendingTexts) {
  pending.push(await call(builder, "submitProposal", proposalArgs(main.id, { title, solution, demoUrl: "" })));
}
await sql("UPDATE proposals SET created_at = created_at - ? WHERE id IN (?, ?, ?)",
  [2 * DAY, pending[0].id, pending[1].id, pending[2].id]);

const completed = await call(builder2, "submitProposal", proposalArgs(main.id, { title: "Directory first version ready to verify" }));
for (const status of ["accepted", "in_progress"]) {
  await call(builder2, "updateProposalStatus", { proposalId: completed.id, status, evidenceUrl: "", completionNote: "" });
}
await call(builder2, "updateProposalStatus", {
  proposalId: completed.id, status: "completed",
  evidenceUrl: "https://example.com/directory-v1",
  completionNote: "First directory version delivered with public evidence pages.",
});

const testingProposal = await call(builder2, "submitProposal", proposalArgs(main.id, {
  title: "Directory search ready for phone testing", demoUrl: "https://example.com/directory-search",
}));
await call(builder2, "updateProposalStatus", { proposalId: testingProposal.id, status: "accepted", evidenceUrl: "", completionNote: "" });
const closing = await call(builder2, "createTestingRequest", {
  proposalId: testingProposal.id, productName: "Directory search",
  whatToTest: "Search for a project on a phone and open its record.",
  whoCanTest: "Anyone with a phone", instructions: "Open the demo, search, open one record.",
  limitations: "Early version.", demoUrl: "https://example.com/directory-search",
  deadline: new Date(now + 2 * DAY).toISOString(), testerTarget: 3,
});
await call(tester, "submitFeedback", {
  testingRequestId: closing.id, easyToUse: "yes", solvedProblem: "partly",
  whatWorked: "Search found the project quickly.", whatFailed: "One label was hard to read.",
  improvements: "Larger labels.", useAgain: "yes", bugReport: "", device: "phone",
  platform: "android", issueType: "usability", rating: 4,
});
await call(author, "addComment", { needId: main.id, content: "A directory with evidence would help our weekly review." });
const commentId = Number((await sqlOne("SELECT id FROM comments ORDER BY id DESC LIMIT 1")).id);

// Held content (hidden, pending hold) and risk flags (nothing held back).
const heldNeed = await sqlOne(
  `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, created_at, updated_at)
   VALUES ('Link heavy first post held for review', 'Many links.', 'Check first.', 'Members', 'Reviewed.', 'Other', 'peer:spammer', 'open', 1, 0, ?, ?) RETURNING id`,
  [now - 5 * 60 * 60 * 1000, now - 5 * 60 * 60 * 1000],
);
const heldNeed2 = await sqlOne(
  `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, created_at, updated_at)
   VALUES ('Second link heavy post held for review', 'Many links again.', 'Check first.', 'Members', 'Reviewed.', 'Other', 'peer:spammer', 'open', 1, 0, ?, ?) RETURNING id`,
  [now - 4 * 60 * 60 * 1000, now - 4 * 60 * 60 * 1000],
);
const heldComment = await sqlOne(
  `INSERT INTO comments (need_id, author_key, content, hidden, created_at) VALUES (?, 'peer:spammer', 'Repeated link comment held for review.', 1, ?) RETURNING id`,
  [main.id, now - 3 * 60 * 60 * 1000],
);
const holdRows = [];
for (const [targetType, targetId, reason, ageH] of [
  ["need", Number(heldNeed.id), "link_heavy_first_post", 5],
  ["need", Number(heldNeed2.id), "link_heavy_first_post", 4],
  ["comment", Number(heldComment.id), "near_identical_repeat", 3],
]) {
  const row = await sqlOne(
    `INSERT INTO moderation_holds (target_type, target_id, author_key, reason, detail, status, created_at)
     VALUES (?, ?, 'peer:spammer', ?, 'Sandbox busy day hold.', 'pending', ?) RETURNING id`,
    [targetType, targetId, reason, now - ageH * 60 * 60 * 1000],
  );
  holdRows.push(Number(row.id));
}
const flagRows = [];
for (const [targetType, targetId, reason, ageH] of [
  ["account", null, "support_burst", 2],
  ["need", main.id, "mass_reports", 1],
]) {
  const row = await sqlOne(
    `INSERT INTO moderation_holds (target_type, target_id, author_key, reason, detail, status, created_at)
     VALUES (?, ?, 'peer:spammer', ?, 'Sandbox busy day flag.', 'pending', ?) RETURNING id`,
    [targetType, targetId, reason, now - ageH * 60 * 60 * 1000],
  );
  flagRows.push(Number(row.id));
}

// Four open reports, oldest on the comment.
await call(reporters[0], "submitReport", { targetType: "comment", targetId: commentId, reason: "spam", details: "Looks like spam." });
await call(reporters[1], "submitReport", { targetType: "need", targetId: main.id, reason: "misleading", details: "" });
await call(reporters[2], "submitReport", { targetType: "proposal", targetId: pending[0].id, reason: "other", details: "Please check." });
await call(reporters[3], "submitReport", { targetType: "need", targetId: staleId, reason: "other", details: "" });
await sql("UPDATE reports SET created_at = ? WHERE target_type = 'comment'", [now - 6 * 60 * 60 * 1000]);

// Backup ten days old: reminder due.
await sql(
  `INSERT INTO moderation_log (action, target_type, target_id, details, actor_key, created_at)
   VALUES ('owner_export', 'export', 'json', 'complete sandbox', 'owner', ?)`,
  [now - 10 * DAY],
);

// ---- Brief at the start of the day --------------------------------------
const brief0 = await call(owner, "getOwnerDailyBrief", {});
const byKey = (b) => Object.fromEntries(b.priorities.map((p) => [p.key, p]));
const b0 = byKey(brief0);
check("priority order 1 to 8 unchanged",
  JSON.stringify(brief0.priorities.map((p) => p.key)) ===
    JSON.stringify(["holds", "flags", "reports", "pending_proposals", "testing_closing", "stale_needs", "new_members", "new_activity"]));
check("busy day counts exact",
  b0.holds.count === 3 && b0.flags.count === 2 && b0.reports.count === 4 &&
  b0.pending_proposals.count === 3 && b0.testing_closing.count === 1 &&
  b0.stale_needs.count === 1 && b0.new_members.count === 6,
  JSON.stringify(Object.fromEntries(Object.entries(b0).map(([k, v]) => [k, v.count]))));
check("oldest hold is the exact next record",
  b0.holds.nextTargetType === "need" && b0.holds.nextTargetId === Number(heldNeed.id) &&
  Math.abs(b0.holds.waitingSeconds - 5 * 3600) <= 10);
check("oldest report is the comment with its need path",
  b0.reports.nextTargetType === "comment" && b0.reports.nextTargetId === commentId && b0.reports.nextNeedId === main.id);
check("pending next is the oldest proposal", b0.pending_proposals.nextProposalId === pending[0].id);
check("closing next is the exact proposal with feedback count",
  b0.testing_closing.nextProposalId === testingProposal.id && b0.testing_closing.nextCount === 1);
check("stale next is the exact need", b0.stale_needs.nextNeedId === staleId);
check("backup due at ten days, reminder after seven",
  brief0.backup.due === true && brief0.backup.reminderAfterDays === 7 &&
  brief0.checklist.find((c) => c.key === "backup")?.status === "due");
check("checklist counts match queues",
  brief0.checklist.find((c) => c.key === "review_holds")?.count === 5 &&
  brief0.checklist.find((c) => c.key === "clear_reports")?.count === 4 &&
  brief0.checklist.find((c) => c.key === "pending_proposals")?.count === 3);

const admin0 = await call(owner, "getAdmin", {});
check("admin queues reconcile with brief",
  admin0.queueCounts.riskQueue === 5 && admin0.queueCounts.reports === 4 &&
  admin0.queueCounts.pendingProposals === 3 && admin0.queueCounts.unverifiedCompletions === 1);
check("risk queue oldest first, brief next is first row",
  admin0.riskQueue[0]?.id === holdRows[0]);
check("reports queue oldest first, brief next is first row",
  admin0.reports[0]?.targetType === "comment" && admin0.reports[0]?.needId === main.id);
check("pending queue oldest first", admin0.pendingProposals[0]?.id === pending[0].id);

// ---- Clear the day, brief re-read after every decision ------------------
let decisions = 0;
async function decide(label, kind, rest, key, expected) {
  await admin(kind, rest);
  decisions++;
  const brief = await call(owner, "getOwnerDailyBrief", {});
  const item = byKey(brief)[key];
  check(`${label}: brief count drops to ${expected} with no stale count`,
    item.count === expected, `${key}=${item.count}`);
  return brief;
}
await decide("approve oldest hold", "approve_hold", { id: holdRows[0] }, "holds", 2);
check("approved held need is public again",
  Number((await sqlOne("SELECT hidden FROM needs WHERE id = ?", [Number(heldNeed.id)])).hidden) === 0);
await decide("hide second hold", "hide_hold", { id: holdRows[1] }, "holds", 1);
await decide("approve held comment", "approve_hold", { id: holdRows[2] }, "holds", 0);
await decide("dismiss support burst flag", "approve_hold", { id: flagRows[0] }, "flags", 1);
await decide("dismiss mass reports flag", "approve_hold", { id: flagRows[1] }, "flags", 0);
const openReports = await sql("SELECT id FROM reports WHERE status = 'open' ORDER BY created_at, id");
for (const [i, row] of openReports.entries()) {
  await decide(`resolve report ${i + 1}`, "resolve_report", { id: Number(row.id) }, "reports", 3 - i);
}
await admin("verify_proposal", { id: completed.id });
decisions++;
const adminAfter = await call(owner, "getAdmin", {});
check("verify clears completions queue", adminAfter.queueCounts.unverifiedCompletions === 0);
check("risk and report queues empty after clearing",
  adminAfter.queueCounts.riskQueue === 0 && adminAfter.queueCounts.reports === 0);

// Pending proposals are the need author decision, not the owner queue to
// clear: they stay counted until the author acts, stated honestly.
const briefMid = await call(owner, "getOwnerDailyBrief", {});
check("pending proposals still counted for author review",
  byKey(briefMid).pending_proposals.count === 3);
await call(author, "updateProposalStatus", { proposalId: pending[0].id, status: "accepted", evidenceUrl: "", completionNote: "" });
const briefAuthor = await call(owner, "getOwnerDailyBrief", {});
check("author acceptance drops pending count at once",
  byKey(briefAuthor).pending_proposals.count === 2);

// Backup: complete JSON export clears the reminder.
let cursor = "";
let parts = 0;
do {
  const part = await call(owner, "exportOwnerData", { format: "json", cursor, pageSize: 50 });
  cursor = part.nextCursor ?? "";
  parts++;
  if (parts > 50) break;
} while (cursor);
const briefEnd = await call(owner, "getOwnerDailyBrief", {});
check("completed backup export clears due reminder",
  briefEnd.backup.due === false &&
  briefEnd.checklist.find((c) => c.key === "backup")?.status === "recorded");
check("urgent queues clear at day end",
  byKey(briefEnd).holds.count === 0 && byKey(briefEnd).flags.count === 0 && byKey(briefEnd).reports.count === 0);

// ---- Tap model wiring (client source invariants) ------------------------
// Before: 10 Moderation decisions (3 holds, 2 flags, 4 reports, 1 verify)
// at 3 taps and 2 screen jumps each = 30 taps, 20 jumps, because the
// confirmation sat at the page top and success stranded the owner there.
// After: bottom sheet confirmation in place = 2 taps, 0 jumps = 20 taps.
const app = read("client/src/App.tsx");
const zh = read("client/src/zh.ts");
check("decisions cleared in simulation", decisions === 10, String(decisions));
check("confirmation is a bottom sheet in place",
  /id="admin-confirm" className="fixed inset-x-0 bottom-0/.test(app) && app.includes("pb-safe"));
check("confirmation no longer scrolls to page top",
  !app.includes('getElementById("admin-confirm")?.scrollIntoView'));
check("confirmation keeps exact action and cancel focus return",
  app.includes("actLock.run((done) => act.mutate(pendingAction.args") &&
  app.includes("cancelConfirmAction"));
check("success returns focus to the queue worked in",
  app.includes("returnSectionId") && app.includes("getElementById(returnSectionId)?.focus({ preventScroll: true })"));
check("checklist closing testing opens exact proposal, not analytics",
  app.includes('case "closing_testing":') && app.includes("openProposal(byKey.get(\"testing_closing\")?.nextProposalId"));
check("checklist stale needs opens exact need, not analytics",
  app.includes('case "stale_needs":') && app.includes("openNeed(byKey.get(\"stale_needs\")?.nextNeedId"));
check("backup due banner at brief top with export jump",
  app.includes("d.backup.due &&") && app.includes('jumpTo("admin-export")'));
check("pending queue states acceptance belongs to need author",
  app.includes("Acceptance belongs to the need author"));
check("documentation step 48", app.includes("Step 48 owner one-day operation"));
check("documentation step 48 translated", loadZh(root).map.get("Step 48 owner one-day operation") === "第 48 步：所有者一日运营模拟");
check("no seeded activity claim kept",
  app.includes("no seeded live activity exists, and public sharing stays off"));

console.log(`step48 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
if (failures.length) process.exit(1);
