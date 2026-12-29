// Step 60 backup restore stronger, sandbox only.
//
// Before this step the owner backup was version 2 with 15 tables: the
// Step 59 owner link checks were not in the file at all, there was no
// checksum manifest, and no validator, so a tampered or truncated file
// looked exactly like a good one until a manual restore failed. This
// script seeds an isolated in-memory database through the real handlers,
// marks owner link checks, exports the version 3 backup in parts, merges
// it the way the interface does, applies the shipped SHA-256 manifest,
// validates the restore preview counts against stored rows, runs a
// tamper corpus that must all refuse with plain reasons (including files
// whose manifest was recomputed over damaged rows), rebuilds a fresh
// database from the file alone including link_checks, and screenshot-
// reads the owner restore preview and refusal at phone width in English
// and Simplified Chinese. It never opens the live app.db, seeds no live
// activity, changes no sharing state and restores nothing live.
// Build first so client/dist and server/dist match source.
// Run: bun scripts/step60-backup-restore-check.mjs
// Screenshots: $STEP60_OUT or /tmp/step60-backup
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";
import {
  applyBackupManifest,
  canonicalBackupText,
  validateBackupText,
  BACKUP_TABLES,
  BACKUP_VERSION,
} from "../client/src/backup-file.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.env.STEP60_OUT || "/tmp/step60-backup";
fs.mkdirSync(outDir, { recursive: true });
let checks = 0;
let actionCalls = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}

const migrationDir = new URL("drizzle/", new URL("..", import.meta.url));
async function freshDb() {
  const client = createClient({ url: ":memory:" });
  for (const file of (await readdir(migrationDir)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = (await readFile(new URL(file, migrationDir), "utf8")).replaceAll("--> statement-breakpoint", "");
    await client.executeMultiple(sql);
  }
  return { client, db: drizzle(client) };
}
const { client, db } = await freshDb();
const blobs = new Map();
const blobClient = {
  async put(key, data, options) { blobs.set(key, { data, contentType: options?.contentType }); },
  async getUrl(key) { return `sandbox://blob/${encodeURIComponent(key)}`; },
  async delete(key) { blobs.delete(key); },
  async head(key) { return blobs.has(key) ? { key, contentType: "application/octet-stream", size: 0 } : null; },
  async list(prefix = "") { return [...blobs.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })); },
};
function ctxFor(database, viewer) {
  return {
    slug: "need2build", invocationId: crypto.randomUUID(), spaceDir: "/sandbox",
    db: () => database, viewer, blobs: blobClient,
    invalidateQueries() {}, emit() {}, executePrivileged: async () => { throw new Error("not used"); },
  };
}
const peer = (id, name) => ({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: id, name, role: "use", isOwner: false });
const PEOPLE = {
  owner: { source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true },
  author: peer("step60-author", "Step60 Author"),
  builder: peer("step60-builder", "Step60 Builder"),
  tester: peer("step60-tester", "测试员"),
};
const ctx = (viewer) => ctxFor(db, viewer);
const owner = ctx(PEOPLE.owner);
const author = ctx(PEOPLE.author);
const builder = ctx(PEOPLE.builder);
const tester = ctx(PEOPLE.tester);
const anon = ctx(undefined);

async function call(c, name, args = {}) {
  actionCalls++;
  const action = Actions[name];
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
async function attempt(c, name, args = {}) {
  try { return { ok: true, value: await call(c, name, args) }; }
  catch (error) { return { ok: false, message: String(error?.message ?? error) }; }
}
const sql = async (text, args = []) => (await client.execute({ sql: text, args })).rows;
const countSql = async (table) =>
  Number((await sql(`SELECT COUNT(*) AS n FROM ${table}`))[0].n);

let seq = 0;
const words = (seed, n = 18) => Array.from({ length: n }, (_, i) => `step60word${seed}x${i}`).join(" ");
const needArgs = (overrides = {}) => {
  seq++;
  return {
    title: `Backup restore discovery variant ${seq} for projects`,
    description: `People cannot tell which TapeOut ecosystem projects are active today in variant ${seq}, so useful work stays hidden. ${words(seq)}`,
    whyItMatters: "A trusted directory helps members find active projects and builders find real users.",
    whoExperiences: "TapeOut community members, builders and testers",
    successDefinition: "A visitor can find an active project, its owner and its current status within one minute.",
    category: "Circuit Ecosystem",
    referenceUrl: "https://example.com/reference",
    ...overrides,
  };
};

// ---- 1. Seed through real handlers, mark link checks ---------------------
await call(owner, "updateProfile", { displayName: "Rohan", bio: "Platform owner." });
await call(author, "updateProfile", { displayName: "Step60 Author", bio: "" });
await call(builder, "updateProfile", { displayName: "Step60 Builder", bio: "" });
await call(tester, "updateProfile", { displayName: "测试员", bio: "" });
const need = await call(author, "submitNeed", needArgs());
const need2 = await call(builder, "submitNeed", needArgs({ referenceUrl: "" }));
await call(tester, "toggleSupport", { needId: need.id, supported: true });
await call(tester, "setFollow", { needId: need.id, following: true });
await call(builder, "addComment", {
  needId: need.id,
  content: `I can reproduce this on my phone today. ${words(700, 8)}`,
});
seq++;
const proposal = await call(builder, "submitProposal", {
  needId: need.id,
  title: `Verified backup directory build ${seq}`,
  solution: `Build a public directory variant ${seq} where every project record carries owner, status and evidence. ${words(seq + 500)}`,
  whatWillBeBuilt: "Searchable project records and status filters.",
  technicalApproach: "Server stored records with append only history.",
  timeline: "Two weeks",
  limitations: "Project owners must keep their own status current.",
  demoUrl: "https://example.com/demo",
  repoUrl: "",
});
const move = (c, status) =>
  call(c, "updateProposalStatus", { proposalId: proposal.id, status, evidenceUrl: "", completionNote: "" });
await move(author, "under_review");
await move(author, "accepted");
await move(builder, "in_progress");
await call(builder, "addMilestone", { proposalId: proposal.id, title: "Directory records live" });
await call(builder, "addProgressUpdate", {
  proposalId: proposal.id,
  content: "First records are live for community checking.",
  evidenceUrl: "https://example.com/progress",
});
const testing = await call(builder, "createTestingRequest", {
  proposalId: proposal.id,
  productName: "Backup Directory test build",
  whatToTest: "Search for an active project and check its status.",
  whoCanTest: "Phone and desktop community members",
  instructions: "Open the demo, search, then report what worked and what failed.",
  limitations: "Only the first public records are included.",
  demoUrl: "https://example.com/demo",
  deadline: "",
  testerTarget: 3,
});
await move(builder, "testing");
await call(tester, "submitFeedback", {
  testingRequestId: testing.id, easyToUse: "yes", solvedProblem: "partly",
  whatWorked: `The directory search found the active project quickly. ${words(900, 10)}`,
  whatFailed: "One status label was hard to understand on a phone.",
  improvements: "Explain each status beside the project record.",
  useAgain: "yes", bugReport: "", device: "phone", platform: "android",
  issueType: "usability", rating: 4,
});
await call(owner, "setOwnerLinkCheck", { url: "https://example.com/reference", status: "suspicious" });
await call(owner, "setOwnerLinkCheck", { url: "https://example.com/demo", status: "opened_ok" });
await call(owner, "setOwnerLinkCheck", { url: "https://example.com/progress", status: "dead" });

const sqlTables = {
  profiles: "profiles", needs: "needs", supports: "supports", comments: "comments",
  proposals: "proposals", milestones: "milestones", progressUpdates: "progress_updates",
  testingRequests: "testing_requests", feedback: "feedback", timelineEvents: "timeline_events",
  reports: "reports", follows: "follows", suspensions: "suspensions",
  moderationLog: "moderation_log", moderationHolds: "moderation_holds",
  linkChecks: "link_checks",
};
check("backup format is version 3 with 16 tables including linkChecks",
  BACKUP_VERSION === 3 && BACKUP_TABLES.length === 16 && BACKUP_TABLES.includes("linkChecks"));
const storedCounts = {};
for (const [table, sqlName] of Object.entries(sqlTables)) storedCounts[table] = await countSql(sqlName);
check("sandbox holds 3 owner link checks before export", storedCounts.linkChecks === 3);

// ---- 2. Export in parts, merge like the interface, apply manifest ---------
const parts = [];
{
  let cursor = "";
  for (let i = 0; i < 60; i++) {
    const part = await call(owner, "exportOwnerData", { format: "json", cursor, pageSize: 2 });
    parts.push(part);
    if (part.complete) break;
    cursor = part.nextCursor;
  }
}
check("owner backup completes in parts", parts.at(-1).complete && parts.length > 1, `parts=${parts.length}`);
let merged = null;
for (const part of parts) {
  const payload = JSON.parse(part.content);
  if (!merged) merged = payload;
  else for (const [table, rows] of Object.entries(payload.tables))
    merged.tables[table] = [...(merged.tables[table] ?? []), ...rows];
}
const totals = parts.at(-1).totalRowCounts;
merged.complete = true;
merged.nextCursor = null;
merged.rowCounts = totals;
merged.totalRowCounts = totals;
merged.exportedRowCounts = totals;
merged.truncatedTables = [];
check("export payload is version 3", merged.version === 3);
check("merged rows equal stored counts for every table",
  Object.entries(storedCounts).every(([table, n]) =>
    table === "moderationLog" ? merged.tables[table].length >= n : merged.tables[table].length === n),
  Object.entries(storedCounts).map(([t, n]) => `${t}:${merged.tables[t]?.length}/${n}`).join(" "));
check("link checks ride in the backup with status, checker handle and time",
  merged.tables.linkChecks.length === 3 &&
  merged.tables.linkChecks.every((l) =>
    l.checkedBy.displayName === "Rohan" && typeof l.checkedAt === "string") &&
  merged.tables.linkChecks.map((l) => l.status).sort().join(",") === "dead,opened_ok,suspicious",
  JSON.stringify(merged.tables.linkChecks));
const mergedText = JSON.stringify(merged);
check("backup carries no identity keys",
  !mergedText.includes("peer:step60-") && !mergedText.includes("local:owner") &&
  !mergedText.includes("checkedByKey") && !mergedText.includes("identityKey"));

const withManifest = await applyBackupManifest(merged);
const fileText = JSON.stringify(withManifest, null, 2);
check("manifest carries sha256, per-table checksums and row counts",
  withManifest.manifest.algorithm === "sha256" &&
  Object.keys(withManifest.manifest.tableChecksums).length === 16 &&
  /^[0-9a-f]{64}$/.test(withManifest.manifest.checksum));
const independentNeedsHash = createHash("sha256")
  .update(canonicalBackupText(withManifest.tables.needs)).digest("hex");
check("manifest table checksum matches an independent SHA-256",
  independentNeedsHash === withManifest.manifest.tableChecksums.needs);

const valid = await validateBackupText(fileText);
check("downloaded file validates", valid.ok,
  valid.ok ? "" : JSON.stringify(valid.refusals));
if (valid.ok) {
  const preview = valid.preview;
  check("preview table counts equal the file rows",
    preview.tableCounts.every(({ table, rows }) => rows === merged.tables[table].length) &&
    preview.totalRows === Object.values(merged.tables).reduce((a, r) => a + r.length, 0));
  check("preview names link checks by status",
    preview.linkChecksByStatus.opened_ok === 1 &&
    preview.linkChecksByStatus.dead === 1 &&
    preview.linkChecksByStatus.suspicious === 1);
  check("preview names excluded notifications and version",
    preview.notificationsExcludedCount === merged.notificationsExcludedCount &&
    preview.version === 3 && preview.exportedAt === merged.exportedAt);
}

// ---- 3. Tamper corpus: every file must refuse with a plain reason ---------
const clone = () => JSON.parse(fileText);
const recompute = async (payload) => JSON.stringify(await applyBackupManifest(payload));
const corpus = [];
const addCase = (name, text, code) => corpus.push({ name, text, code });

{ const p = clone(); p.tables.needs[0].title = "Tampered title"; addCase("title changed", JSON.stringify(p), "table_checksum_mismatch"); }
{ const p = clone(); p.tables.comments.pop(); addCase("row deleted", JSON.stringify(p), "count_mismatch"); }
addCase("truncated file", fileText.slice(0, Math.floor(fileText.length * 0.6)), "not_json");
{ const p = clone(); p.version = 2; delete p.tables.linkChecks; delete p.manifest; addCase("old version 2 file", JSON.stringify(p), "wrong_version"); }
{ const p = clone(); p.version = 99; addCase("future version 99", JSON.stringify(p), "wrong_version"); }
{ const p = clone(); delete p.manifest; addCase("manifest removed", JSON.stringify(p), "manifest_missing"); }
{ const p = clone(); p.complete = false; addCase("incomplete export", JSON.stringify(p), "incomplete"); }
{ const p = clone(); p.format = "something-else"; addCase("wrong format", JSON.stringify(p), "wrong_format"); }
{ const p = clone(); p.rowCounts = p.rowCounts.map((r) => ({ ...r, rows: r.rows + 1 })); addCase("counts inflated", JSON.stringify(p), "count_mismatch"); }
{ const p = clone(); p.tables.linkChecks[0].status = "opened_ok"; addCase("link check status flipped", JSON.stringify(p), "table_checksum_mismatch"); }
{ const p = clone(); p.exportedAt = "2020-01-01T00:00:00.000Z"; addCase("export time changed", JSON.stringify(p), "checksum_mismatch"); }
{ const p = clone(); p.notificationsExcludedCount += 5; addCase("excluded count changed", JSON.stringify(p), "checksum_mismatch"); }
{ const p = clone(); delete p.tables.feedback; addCase("table missing", JSON.stringify(p), "missing_tables"); }
addCase("garbage text", "not a backup at all {{{", "not_json");
addCase("empty object", "{}", "wrong_format");
// Manifest recomputed over damaged rows: structure must still refuse.
{ const p = clone(); p.tables.needs.push({ ...p.tables.needs[0] });
  p.rowCounts = p.rowCounts.map((r) => r.table === "needs" ? { ...r, rows: r.rows + 1 } : r);
  p.totalRowCounts = p.rowCounts; p.exportedRowCounts = p.rowCounts;
  addCase("duplicate id, manifest recomputed", await recompute(p), "duplicate_ids"); }
{ const p = clone(); p.tables.proposals[0].needId = 99999;
  addCase("orphan proposal, manifest recomputed", await recompute(p), "orphan_refs"); }
{ const p = clone(); p.tables.linkChecks[0].status = "verified_safe";
  addCase("bad link status, manifest recomputed", await recompute(p), "bad_link_check"); }
{ const p = clone(); p.tables.secretTable = [{ id: 1 }];
  addCase("unknown table, manifest recomputed", await recompute(p), "unknown_tables"); }
{ const p = clone(); p.tables.needs[0] = "damaged row";
  addCase("damaged row, manifest recomputed", await recompute(p), "bad_rows"); }

let refused = 0;
for (const testCase of corpus) {
  const result = await validateBackupText(testCase.text);
  const codes = result.ok ? [] : result.refusals.map((r) => r.code);
  if (!result.ok && codes.includes(testCase.code)) refused++;
  check(`tamper refused: ${testCase.name}`, !result.ok && codes.includes(testCase.code),
    `codes=${codes.join(",")}`);
}
console.log(`tamper corpus: ${refused}/${corpus.length} refused with the expected reason`);

// ---- 4. Restore rehearsal from the file alone, link checks included -------
const restored = await freshDb();
const rsql = async (text, args = []) => (await restored.client.execute({ sql: text, args })).rows;
const tables = withManifest.tables;
const ms = (iso) => (iso ? Date.parse(iso) : null);
const personKey = (ref) =>
  ref?.publicId ? `restored:${ref.publicId}` : `restored:unnamed:${ref?.displayName ?? "Community member"}`;
for (const p of tables.profiles)
  await rsql(
    `INSERT INTO profiles (identity_key, public_id, display_name, bio, open_to_build, open_to_test,
       directory_categories, skills_text, availability_note, profile_set_at, availability_chosen_at,
       created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [personKey(p), p.publicId, p.displayName, p.bio, p.openToBuild ? 1 : 0, p.openToTest ? 1 : 0,
     JSON.stringify(p.directoryCategories ?? []), p.skillsText, p.availabilityNote,
     ms(p.profileSetAt), ms(p.availabilityChosenAt), ms(p.createdAt), ms(p.updatedAt)]);
for (const n of tables.needs)
  await rsql(
    `INSERT INTO needs (id, title, description, why_it_matters, who_experiences, success_definition,
       category, reference_url, screenshot_blob_key, screenshot_content_type, author_key, status,
       hidden, featured, duplicate_of_id, edited_at, withdrawn_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [n.id, n.title, n.description, n.whyItMatters, n.whoExperiences, n.successDefinition,
     n.category, n.referenceUrl, n.screenshotContentType, personKey(n.author), n.status,
     n.hidden ? 1 : 0, n.featured ? 1 : 0, n.duplicateOfId, ms(n.editedAt), ms(n.withdrawnAt),
     ms(n.createdAt), ms(n.updatedAt)]);
for (const s of tables.supports)
  await rsql("INSERT INTO supports (id, need_id, user_key, created_at) VALUES (?, ?, ?, ?)",
    [s.id, s.needId, personKey(s.supporter), ms(s.createdAt)]);
for (const c of tables.comments)
  await rsql("INSERT INTO comments (id, need_id, author_key, content, hidden, edited_at, deleted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [c.id, c.needId, personKey(c.author), c.content, c.hidden ? 1 : 0, ms(c.editedAt), ms(c.deletedAt), ms(c.createdAt)]);
for (const p of tables.proposals)
  await rsql(
    `INSERT INTO proposals (id, need_id, builder_key, title, solution, what_will_be_built,
       technical_approach, timeline, limitations, demo_url, repo_url, status, completion_note,
       verified, hidden, edited_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.id, p.needId, personKey(p.builder), p.title, p.solution, p.whatWillBeBuilt,
     p.technicalApproach, p.timeline, p.limitations, p.demoUrl, p.repoUrl, p.status,
     p.completionNote, p.verified ? 1 : 0, p.hidden ? 1 : 0, ms(p.editedAt), ms(p.createdAt), ms(p.updatedAt)]);
for (const m of tables.milestones)
  await rsql("INSERT INTO milestones (id, proposal_id, title, done, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?)",
    [m.id, m.proposalId, m.title, m.done ? 1 : 0, ms(m.createdAt), ms(m.completedAt)]);
for (const u of tables.progressUpdates)
  await rsql("INSERT INTO progress_updates (id, proposal_id, author_key, content, evidence_url, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [u.id, u.proposalId, personKey(u.author), u.content, u.evidenceUrl, ms(u.createdAt)]);
for (const t of tables.testingRequests)
  await rsql(
    `INSERT INTO testing_requests (id, proposal_id, product_name, what_to_test, who_can_test,
       instructions, limitations, demo_url, deadline, deadline_at, tester_target, status,
       closed_at, closed_reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [t.id, t.proposalId, t.productName, t.whatToTest, t.whoCanTest, t.instructions,
     t.limitations, t.demoUrl, t.deadlineAt, ms(t.deadlineAt), t.testerTarget, t.status,
     ms(t.closedAt), t.closedReason, ms(t.createdAt)]);
for (const f of tables.feedback)
  await rsql(
    `INSERT INTO feedback (id, testing_request_id, author_key, easy_to_use, solved_problem,
       what_worked, what_failed, improvements, use_again, bug_report, device, platform,
       issue_type, rating, edited_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [f.id, f.testingRequestId, personKey(f.author), f.easyToUse, f.solvedProblem, f.whatWorked,
     f.whatFailed, f.improvements, f.useAgain, f.bugReport, f.device, f.platform,
     f.issueType, f.rating, ms(f.editedAt), ms(f.createdAt)]);
for (const e of tables.timelineEvents)
  await rsql(
    "INSERT INTO timeline_events (id, need_id, proposal_id, event_type, description, actor_key, evidence_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [e.id, e.needId, e.proposalId, e.eventType, e.description, personKey(e.actor), e.evidenceUrl, ms(e.createdAt)]);
for (const r of tables.reports)
  await rsql("INSERT INTO reports (id, target_type, target_id, reporter_key, reason, details, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [r.id, r.targetType, r.targetId, personKey(r.reporter), r.reason, r.details, r.status, ms(r.createdAt)]);
for (const f of tables.follows)
  await rsql("INSERT INTO follows (id, need_id, user_key, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    [f.id, f.needId, personKey(f.follower), f.active ? 1 : 0, ms(f.createdAt), ms(f.updatedAt)]);
for (const s of tables.suspensions)
  await rsql("INSERT INTO suspensions (identity_key, reason, suspended_by, created_at) VALUES (?, ?, ?, ?)",
    [personKey(s.member), s.reason, personKey(s.suspendedBy), ms(s.createdAt)]);
for (const l of tables.moderationLog)
  await rsql("INSERT INTO moderation_log (id, action, target_type, target_id, details, actor_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [l.id, l.action, l.targetType, String(l.targetId ?? ""), l.details, personKey(l.actor), ms(l.createdAt)]);
for (const h of tables.moderationHolds)
  await rsql(
    `INSERT INTO moderation_holds (id, target_type, target_id, author_key, reason, detail, status,
       created_at, resolved_at, resolved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [h.id, h.targetType, h.targetId, personKey(h.author), h.reason, h.detail, h.status,
     ms(h.createdAt), ms(h.resolvedAt), h.resolvedBy ? personKey(h.resolvedBy) : null]);
for (const l of tables.linkChecks)
  await rsql("INSERT INTO link_checks (url, status, checked_by, checked_at) VALUES (?, ?, ?, ?)",
    [l.url, l.status, personKey(l.checkedBy), ms(l.checkedAt)]);

const restoredCounts = {};
for (const [table, sqlName] of Object.entries(sqlTables))
  restoredCounts[table] = Number((await rsql(`SELECT COUNT(*) AS n FROM ${sqlName}`))[0].n);
check("restore rehearsal rebuilds all 16 tables row for row, link checks included",
  Object.entries(tables).every(([table, rows]) => restoredCounts[table] === rows.length),
  Object.entries(tables).map(([t, rows]) => `${t}:${restoredCounts[t]}/${rows.length}`).join(" "));
const restoredLinkHealth = await call(ctxFor(restored.db, PEOPLE.owner), "getOwnerLinkHealth");
check("restored link checks read back in the owner link list",
  restoredLinkHealth.items.filter((i) => i.checkStatus !== null).length === 3 &&
  restoredLinkHealth.uncheckedLinks === restoredLinkHealth.totalLinks - 3,
  JSON.stringify(restoredLinkHealth.items.map((i) => [i.url, i.checkStatus])));

// ---- 5. Boundaries: owner only, no automatic restore ----------------------
const memberExport = await attempt(author, "exportOwnerData", { format: "json", cursor: "", pageSize: 2 });
const anonExport = await attempt(anon, "exportOwnerData", { format: "json", cursor: "", pageSize: 2 });
check("non-owner and anonymous backup export refused", !memberExport.ok && !anonExport.ok);
check("no restore action is published",
  !Object.keys(Actions).some((name) => /restore/i.test(name)),
  Object.keys(Actions).join(","));
const appSource = fs.readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
check("interface applies the manifest only to the owner backup format",
  appSource.includes("mergedJson.format === BACKUP_FORMAT") &&
  appSource.includes("applyBackupManifest(mergedJson)"));
check("backup check reads the file locally and uploads nothing",
  appSource.includes("validateBackupText(await file.text())") &&
  !appSource.includes("api.restore"));

// ---- 6. Phone renders: preview and refusal, English and Chinese -----------
const distDir = path.join(root, "client/dist");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };
const base = "https://need2build.sandbox/";
async function fulfil(request) {
  const url = new URL(request.url);
  if (url.pathname === "/actions" && request.method === "POST") {
    const body = JSON.parse(request.postData || "{}");
    const cookie = request.headers?.cookie || request.headers?.Cookie || "";
    const viewerKey = /(?:^|;\s*)n2b-viewer=([a-zA-Z0-9]+)/.exec(cookie)?.[1] || "owner";
    const action = Actions[body.action];
    if (!action) return { status: 404, contentType: "application/json", body: JSON.stringify({ error: `unknown action ${body.action}` }) };
    try {
      const data = await action.handler(ctx(PEOPLE[viewerKey]), action.request.parse(body.args ?? {}));
      return { status: 200, contentType: "application/json", body: JSON.stringify({ data: action.response.parse(data) }) };
    } catch (error) {
      return { status: 400, contentType: "application/json", body: JSON.stringify({ error: String(error?.message || error) }) };
    }
  }
  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.join(distDir, rel);
  if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
    return { status: 404, contentType: "text/plain", body: "not found" };
  return { status: 200, contentType: mime[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) };
}

const chromeBin = process.env.CHROME_BIN || "/opt/meta-chromium/chrome";
const debugPort = 23000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step60-chrome-"));
const policyPath = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const policyArgs = [];
if (fs.existsSync(policyPath)) {
  const policy = fs.readFileSync(policyPath);
  policyArgs.push(
    `--hatch-webgl-allowed-domains-file=${policyPath}`,
    `--hatch-webgl-allowed-domains-sha256=${createHash("sha256").update(policy).digest("hex")}`,
  );
}
const chrome = spawn(chromeBin, [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
  "--disable-sync", "--disable-component-update", "--no-proxy-server", "--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights", "--allow-insecure-localhost",
  ...policyArgs,
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`,
  "--window-size=390,844", "about:blank",
], { stdio: "ignore" });

async function waitFor(fn, timeoutMs = 180000, stepMs = 150) {
  const start = Date.now();
  for (;;) {
    const value = await fn().catch(() => null);
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, stepMs));
  }
}
const targets = await waitFor(async () => {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
  const list = await res.json();
  return list.find((t) => t.type === "page") ? list : null;
});
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let nextId = 1;
const pending = new Map();
const consoleErrors = [];
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
    consoleErrors.push(msg.params.args?.map((a) => a.value ?? a.description ?? "").join(" ") || "console error");
  } else if (msg.method === "Runtime.exceptionThrown") {
    consoleErrors.push(msg.params.exceptionDetails?.text || "exception");
  } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
    consoleErrors.push(msg.params.entry.text || "log error");
  } else if (msg.method === "Fetch.requestPaused") {
    const { requestId, request } = msg.params;
    fulfil(request)
      .then((res) => cdp("Fetch.fulfillRequest", {
        requestId,
        responseCode: res.status,
        responseHeaders: [{ name: "content-type", value: res.contentType }],
        body: Buffer.from(res.body).toString("base64"),
      }))
      .catch(() => cdp("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => {}));
  }
};
function cdp(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
await cdp("Page.enable");
await cdp("Runtime.enable");
await cdp("Log.enable");
await cdp("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });

async function evaluate(expression) {
  const result = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluate failed");
  return result.result.value;
}
async function navigate(url) {
  const nav = await cdp("Page.navigate", { url });
  if (nav.errorText) console.log(`navigate ${url}: ${nav.errorText}`);
  await waitFor(async () => (await evaluate("document.readyState")) === "complete");
  await new Promise((r) => setTimeout(r, 900));
}
async function setViewerLang(lang) {
  await navigate(base);
  await evaluate(`document.cookie = "n2b-viewer=owner; path=/"; localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
}
async function clickText(texts) {
  const clicked = await evaluate(`(() => {
    const wanted = ${JSON.stringify(texts)};
    const els = [...document.querySelectorAll("button, a")].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    for (const text of wanted) {
      const label = (e) => (e.getAttribute("aria-label") || "").trim();
      const body = (e) => e.textContent.trim().replace(/\\s+/g, " ");
      const hit = els.find((e) => label(e) === text)
        || els.find((e) => body(e) === text)
        || els.find((e) => label(e).startsWith(text))
        || els.find((e) => body(e).includes(text));
      if (hit) { hit.scrollIntoView({ block: "center" }); hit.click(); return text; }
    }
    return null;
  })()`);
  if (!clicked) throw new Error(`click target not found: ${texts.join(" / ")}`);
  await new Promise((r) => setTimeout(r, 900));
  return clicked;
}
const MEASURE = `(() => {
  const vw = innerWidth;
  const main = document.querySelector("#main-content") || document.body;
  const els = [...main.querySelectorAll("*")];
  const wide = els.filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && (r.right > vw + 1 || r.left < -1);
  });
  const interactives = [...main.querySelectorAll("button, a, select, input, textarea, summary")]
    .map((e) => ({ e, r: e.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.height > 0);
  const small = interactives.filter(({ r }) => r.height < 43.5);
  const unnamed = interactives.filter(({ e }) =>
    ((e.getAttribute("aria-label") || e.textContent || e.value || e.placeholder || "").trim().length === 0));
  return {
    overflowX: document.documentElement.scrollWidth - vw,
    wide: wide.length,
    small: small.length,
    unnamed: unnamed.length,
    text: main.textContent.replace(/\\s+/g, " "),
  };
})()`;
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(shot.data, "base64"));
}
async function feedBackupFile(text, name) {
  return evaluate(`(() => {
    const input = document.querySelector('input[type="file"][accept*="json"]');
    if (!input) return false;
    const file = new File([${JSON.stringify(text)}], ${JSON.stringify(name)}, { type: "application/json" });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    Object.defineProperty(input, "files", { value: transfer.files, configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
}

const tampered = clone();
tampered.tables.needs[0].title = "Tampered title";
const tamperedText = JSON.stringify(tampered);
const LABELS = { en: ["Profile", "Moderation"], zh: ["主页", "审核"] };
const EXPECT = {
  en: {
    preview: ["Preview only: nothing restored", "linkChecks", "no automatic restore"],
    refusal: ["Backup refused. Do not restore from it."],
  },
  zh: {
    preview: ["仅预览", "linkChecks"],
    refusal: ["备份文件已被拒绝"],
  },
};
let renders = 0;
for (const lang of ["en", "zh"]) {
  for (const kind of ["preview", "refusal"]) {
    const errorsBefore = consoleErrors.length;
    await setViewerLang(lang);
    await clickText([LABELS[lang][0]]);
    await clickText([LABELS[lang][1]]);
    await evaluate(`(() => {
      const el = document.getElementById("admin-export");
      if (el) { el.scrollIntoView({ block: "start" }); scrollBy(0, -110); }
      return Boolean(el);
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    const fed = await feedBackupFile(kind === "preview" ? fileText : tamperedText, "need2build-backup.json");
    check(`${kind} ${lang} file input fed`, fed === true);
    await new Promise((r) => setTimeout(r, 900));
    await evaluate(`(() => {
      const els = [...document.querySelectorAll("p, h3")];
      const hit = els.find((e) => e.textContent.includes("Preview only") || e.textContent.includes("仅预览") || e.textContent.includes("Backup refused") || e.textContent.includes("备份文件已被拒绝"));
      if (hit) hit.scrollIntoView({ block: "center" });
      return true;
    })()`);
    await new Promise((r) => setTimeout(r, 400));
    const m = await evaluate(MEASURE);
    await shoot(`${kind}-${lang}`);
    renders++;
    const errors = consoleErrors.length - errorsBefore;
    console.log(`${kind} ${lang}: overflowX=${m.overflowX} wide=${m.wide} small=${m.small} unnamed=${m.unnamed} console=${errors}`);
    check(`${kind} ${lang} overflow 0`, m.overflowX <= 0 && m.wide === 0, `overflowX=${m.overflowX} wide=${m.wide}`);
    check(`${kind} ${lang} console 0`, errors === 0, `${errors}`);
    check(`${kind} ${lang} unnamed 0`, m.unnamed === 0, `${m.unnamed}`);
    for (const text of EXPECT[lang][kind])
      check(`${kind} ${lang} shows ${text}`, m.text.includes(text));
  }
}
check("4 surface renders", renders === 4, `${renders}`);

const jsFiles = fs.readdirSync(path.join(distDir, "assets")).filter((f) => f.endsWith(".js"));
const jsGzip = jsFiles.reduce((a, f) => a + gzipSync(fs.readFileSync(path.join(distDir, "assets", f))).length, 0);
console.log(`bundle js gzip=${jsGzip} bound=392537 renders=${renders} actionCalls=${actionCalls}`);
check("bundle under step 57 bound", jsGzip > 0 && jsGzip < 392_537, `${jsGzip}`);

const zhSource = JSON.parse(fs.readFileSync(path.join(root, "i18n/zh-source.json"), "utf8"));
if (appSource.includes("Step 60 backup restore stronger")) {
  check("documentation step 60 translated", Boolean(zhSource["Step 60 backup restore stronger"]));
  check("documentation step 60 NOT VERIFIED named", appSource.includes("Step 60 remaining NOT VERIFIED list"));
  check("documentation step 60 live unchanged named",
    appSource.includes("NEED-0001 only") && appSource.includes("public sharing still off"));
}

console.log(`step60 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`screenshots: ${outDir}`);
ws.close();
chrome.kill();
if (failures.length) process.exit(1);
