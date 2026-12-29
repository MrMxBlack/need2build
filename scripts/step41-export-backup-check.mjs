// Step 41 export, backup and restore readiness.
//
// Isolated in-memory database from the shipped migrations, built server
// actions, test identities only. Builds a full record set, exports the
// owner JSON backup and every CSV in continuation parts, opens and parses
// every part, merges to exact snapshot totals, and checks that no identity
// keys, secrets, screenshot bytes or private notification content leave.
// CSV quoting is round-tripped with commas, quotes, newlines, Chinese and
// formula-leading cells. Member export carries only own records. Forged,
// cross-kind, cross-format, cross-member, expired and stale-replay
// continuations must refuse; a retry of the last part must return the same
// part. Writes during an export must never produce a file stamped complete
// that mixes snapshot states. Backup reminder states are read before any
// export, after CSV only and after a completed JSON backup. Finally a
// restore rehearsal rebuilds a fresh database from the exported JSON alone
// and proves what can and cannot come back. It never opens the live app.db.
// Build first so server/dist/actions.js matches source.
// Run: bun scripts/step41-export-backup-check.mjs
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
const peer = (id, name) => ({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: id, name: name ?? id.replaceAll("-", " "), role: "use", isOwner: false });
const anon = ctxFor(db, undefined);
const owner = ctxFor(db, { source: "local", authenticated: true, spaceSlug: "need2build", userId: "owner", ownerUserId: "owner", isOwner: true });
const person = (id, name) => ctxFor(db, peer(id, name));

async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  actionCalls++;
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
async function attempt(c, name, args = {}) {
  try {
    return { ok: true, value: await call(c, name, args) };
  } catch (error) {
    return { ok: false, message: String(error?.message ?? error) };
  }
}
async function sql(text, args = []) {
  return (await client.execute({ sql: text, args })).rows;
}
async function sqlOne(text, args = []) {
  return (await sql(text, args))[0] ?? {};
}
const countSql = async (table) => Number((await sqlOne(`SELECT COUNT(*) AS n FROM ${table}`)).n);

let seq = 0;
const uniqueWords = (seed, n = 18) => Array.from({ length: n }, (_, i) => `export${seed}word${i}`).join(" ");
const needArgs = (overrides = {}) => {
  seq++;
  return {
    title: `Export readiness discovery variant ${seq} for projects`,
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
    title: `Verified export directory build ${seq}`,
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
  productName: "Export Directory test build",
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
const admin = (kind, rest = {}) =>
  call(owner, "adminAction", { kind, id: 0, relatedId: 0, targetKey: "", reason: "", ...rest });

// CSV parser that honours quoted commas, doubled quotes and newlines.
function parseCsv(text) {
  const body = text.startsWith("﻿") ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell.replace(/\r$/, "")); cell = ""; rows.push(row); row = []; }
    else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

// Collect every continuation part exactly as the client does, parsing each.
async function collectParts(c, name, baseArgs, pageSize, guard = 60) {
  const parts = [];
  let cursor = "";
  for (let i = 0; i < guard; i++) {
    const part = await call(c, name, { ...baseArgs, cursor, pageSize });
    parts.push(part);
    if (part.complete) return { parts, complete: true };
    if (!part.nextCursor) return { parts, complete: false };
    cursor = part.nextCursor;
  }
  return { parts, complete: false };
}
function mergeJsonParts(parts) {
  const merged = { tables: {} };
  for (const part of parts) {
    const payload = JSON.parse(part.content);
    for (const [table, rows] of Object.entries(payload.tables ?? {})) {
      if (Array.isArray(rows)) merged.tables[table] = [...(merged.tables[table] ?? []), ...rows];
      else if (merged.tables[table] == null && rows != null) merged.tables[table] = rows;
    }
    merged.payload = payload;
  }
  return merged;
}
function mergeCsvParts(parts) {
  let merged = "";
  parts.forEach((part, index) => {
    if (index === 0) merged = part.content;
    else {
      const newline = part.content.indexOf("\n");
      const body = newline >= 0 ? part.content.slice(newline + 1) : "";
      if (body) merged += (merged.endsWith("\n") || merged === "" ? "" : "\n") + body;
    }
  });
  return merged;
}
const totalsOf = (part) => Object.fromEntries(part.totalRowCounts.map((r) => [r.table, r.rows]));

// ---- 1. A full record set through real actions ---------------------------
const author = person("export-author", "Export Author");
const builder = person("export-builder", "Export Builder");
const tester = person("export-tester", "测试员小明");
const other = person("export-other", "Export Other");
const supporter = person("export-supporter", "Export Supporter");

await call(owner, "updateProfile", { displayName: "Rohan", bio: "Platform owner." });
await call(author, "updateProfile", { displayName: "Export Author", bio: "作者简介, with comma" });
await call(author, "updateAvailability", {
  openToBuild: false, openToTest: true, categories: ["Education"],
  skillsText: "中文测试", availabilityNote: "周末有空",
});
await call(builder, "updateProfile", { displayName: "Export Builder", bio: "" });
await call(tester, "updateProfile", { displayName: "测试员小明", bio: "" });

const mainNeed = await call(author, "submitNeed", needArgs({ referenceUrl: "https://example.com/ref" }));
const secondNeed = await call(other, "submitNeed", needArgs());
const thirdNeed = await call(supporter, "submitNeed", needArgs());
await call(supporter, "toggleSupport", { needId: mainNeed.id, supported: true });
await call(tester, "toggleSupport", { needId: mainNeed.id, supported: true });
await call(other, "setFollow", { needId: mainNeed.id, following: true });
await call(other, "addComment", {
  needId: mainNeed.id,
  content: `I can reproduce this on my phone, today. ${uniqueWords(7001, 8)}`,
});
const comment = { id: Number((await sqlOne("SELECT id FROM comments WHERE need_id = ?", [mainNeed.id])).id) };
const proposal = await call(builder, "submitProposal", proposalArgs(mainNeed.id));
await move(author, proposal.id, "under_review");
await move(author, proposal.id, "accepted");
await move(builder, proposal.id, "in_progress");
await call(builder, "addMilestone", { proposalId: proposal.id, title: "Directory records live" });
const milestoneId = Number((await sqlOne("SELECT id FROM milestones WHERE proposal_id = ?", [proposal.id])).id);
await call(builder, "toggleMilestone", { milestoneId, done: true });
await call(builder, "addProgressUpdate", {
  proposalId: proposal.id,
  content: "First records are live for community checking.",
  evidenceUrl: "https://example.com/progress",
});
const testing = await call(builder, "createTestingRequest", testingArgs(proposal.id));
await move(builder, proposal.id, "testing");
await call(tester, "submitFeedback", feedbackArgs(testing.id));
const feedback = { id: Number((await sqlOne("SELECT id FROM feedback WHERE testing_request_id = ?", [testing.id])).id) };
await call(author, "submitReport", {
  targetType: "comment", targetId: comment.id, reason: "other",
  details: "Author filed report marker for member export.",
});
await admin("feature_need", { id: mainNeed.id });
await admin("suspend_user", { targetKey: "peer:export-other", reason: "Sandbox suspension record." });
await admin("lift_suspension", { targetKey: "peer:export-other" });
// Step 60: an owner manual link check must ride in the backup too.
await call(owner, "setOwnerLinkCheck", { url: "https://example.com/ref", status: "suspicious" });

// Tricky stored text and private markers, written directly so the export
// layer itself is what is measured (commas, quotes, newlines, Chinese,
// formula-leading cells, a screenshot blob key, a private notification).
const trickyTitle = '=2+2 "quoted", 中文标题\nsecond line';
const trickyDescription = ' =cmd|calc, "needs, commas"\n中文说明 with "quotes"';
await sql("UPDATE needs SET title = ?, description = ?, screenshot_blob_key = ?, screenshot_content_type = ?, duplicate_of_id = -3 WHERE id = ?",
  [trickyTitle, trickyDescription, "need-screenshots/SECRET_BLOB_KEY_MARKER.png", "image/png", mainNeed.id]);
await sql("UPDATE needs SET title = ? WHERE id = ?", ["+SUM(A1:A9) plus formula need", secondNeed.id]);
await sql("UPDATE proposals SET title = ? WHERE id = ?", ["@mention formula proposal, 中文", proposal.id]);
await sql("UPDATE feedback SET what_worked = ? WHERE id = ?",
  ['-2+3 minus formula, "worked"\n中文反馈', feedback.id]);
await sql("UPDATE timeline_events SET description = ? WHERE id = (SELECT MIN(id) FROM timeline_events WHERE need_id = ?)",
  ["\t=cmd tab formula history, 中文", mainNeed.id]);
const nowMs = Date.now();
await sql(
  "INSERT INTO notifications (recipient_key, actor_key, need_id, proposal_id, type, source_id, body, read_at, created_at) VALUES (?, ?, ?, NULL, 'comment', NULL, ?, NULL, ?)",
  ["peer:export-author", "peer:export-other", mainNeed.id, "PRIVATE_NOTIFICATION_MARKER body", nowMs],
);
// A supporter with no profile row and a profile with a damaged handle:
// restore must name both gaps instead of inventing people.
await sql("INSERT INTO supports (need_id, user_key, created_at) VALUES (?, ?, ?)",
  [mainNeed.id, "peer:export-ghost", nowMs]);
await sql(
  "INSERT INTO profiles (identity_key, public_id, display_name, bio, created_at, updated_at) VALUES (?, NULL, ?, '', ?, ?)",
  ["peer:export-damaged", "Damaged Handle", nowMs, nowMs],
);
await sql(
  "INSERT INTO comments (need_id, author_key, content, hidden, created_at) VALUES (?, ?, ?, 0, ?)",
  [mainNeed.id, "peer:export-damaged", "Comment from a damaged handle profile.", nowMs],
);

// ---- 2. Backup reminder before any export, then CSV only -----------------
const brief0 = await call(owner, "getOwnerDailyBrief");
check("backup reminder due with no export recorded",
  brief0.backup.due === true && brief0.backup.lastCompleteJsonExportAt === null &&
  brief0.checklist.find((i) => i.key === "backup")?.status === "due",
  JSON.stringify(brief0.backup));

const sqlTables = {
  profiles: "profiles", needs: "needs", supports: "supports", comments: "comments",
  proposals: "proposals", milestones: "milestones", progressUpdates: "progress_updates",
  testingRequests: "testing_requests", feedback: "feedback", timelineEvents: "timeline_events",
  reports: "reports", follows: "follows", suspensions: "suspensions",
  moderationLog: "moderation_log", moderationHolds: "moderation_holds",
  linkChecks: "link_checks",
};
const countsBefore = {};
for (const [table, sqlName] of Object.entries(sqlTables)) countsBefore[table] = await countSql(sqlName);
const notificationsBefore = await countSql("notifications");

const csvNeeds = await collectParts(owner, "exportOwnerData", { format: "csv_needs" }, 2);
check("needs CSV completes in parts", csvNeeds.complete && csvNeeds.parts.length > 1,
  `parts=${csvNeeds.parts.length}`);
const brief1 = await call(owner, "getOwnerDailyBrief");
check("backup reminder still due after CSV only, last export named",
  brief1.backup.due === true && brief1.backup.lastCompleteJsonExportAt === null &&
  brief1.backup.lastAnyExportAt !== null,
  JSON.stringify(brief1.backup));

// ---- 3. Owner JSON backup in parts, parsed and merged --------------------
const ownerJson = await collectParts(owner, "exportOwnerData", { format: "json" }, 2);
check("owner JSON completes in parts with a null final cursor",
  ownerJson.complete && ownerJson.parts.length > 1 &&
  ownerJson.parts.at(-1).nextCursor === null && ownerJson.parts.at(-1).complete === true,
  `parts=${ownerJson.parts.length}`);
check("every incomplete JSON part says so in response and content",
  ownerJson.parts.slice(0, -1).every((p) => p.complete === false && p.nextCursor &&
    JSON.parse(p.content).complete === false && p.truncatedTables.length > 0));
const merged = mergeJsonParts(ownerJson.parts);
const totals = totalsOf(ownerJson.parts[0]);
check("merged JSON rows equal snapshot totals for every table",
  Object.entries(totals).every(([table, n]) => (merged.tables[table]?.length ?? -1) === n),
  Object.entries(totals).map(([t, n]) => `${t}:${merged.tables[t]?.length}/${n}`).join(" "));
check("snapshot totals equal stored counts at export start",
  Object.entries(countsBefore).every(([table, n]) =>
    table === "moderationLog" ? totals[table] >= n : totals[table] === n),
  Object.entries(countsBefore).map(([t, n]) => `${t}:${totals[t]}/${n}`).join(" "));
const allJsonText = ownerJson.parts.map((p) => p.content).join("\n");
const forbidden = [
  "peer:export-author", "peer:export-builder", "peer:export-tester", "peer:export-other",
  "peer:export-ghost", "peer:export-damaged", "local:owner", "SECRET_BLOB_KEY_MARKER",
  "need-screenshots/", "PRIVATE_NOTIFICATION_MARKER", "identityKey", "authorKey",
  "builderKey", "actorKey", "reporterKey", "userKey", "screenshotBlobKey", "recipientKey",
];
check("owner JSON carries no identity keys, blob keys or notification content",
  forbidden.every((marker) => !allJsonText.includes(marker)),
  forbidden.filter((m) => allJsonText.includes(m)).join(","));
check("notifications excluded by count only, exact at snapshot",
  merged.payload.notificationsExcludedCount === notificationsBefore &&
  merged.payload.excluded.some((line) => line.includes("notification")),
  `count=${merged.payload.notificationsExcludedCount} stored=${notificationsBefore}`);
check("screenshot exported as flag and type only",
  merged.tables.needs.find((n) => n.id === mainNeed.id)?.hasScreenshot === true &&
  merged.tables.needs.find((n) => n.id === mainNeed.id)?.screenshotContentType === "image/png");
const authorProfile = merged.tables.profiles.find((p) => p.displayName === "Export Author");
check("profile onboarding markers survive into the backup",
  Boolean(authorProfile?.profileSetAt) && Boolean(authorProfile?.availabilityChosenAt),
  JSON.stringify(authorProfile));
check("people appear by public handle and display name",
  merged.tables.needs.find((n) => n.id === mainNeed.id)?.author?.displayName === "Export Author" &&
  typeof merged.tables.needs.find((n) => n.id === mainNeed.id)?.author?.publicId === "string");
check("backup is version 3 and carries the owner link check by public handle",
  merged.payload.version === 3 &&
  merged.tables.linkChecks?.length === 1 &&
  merged.tables.linkChecks[0].url === "https://example.com/ref" &&
  merged.tables.linkChecks[0].status === "suspicious" &&
  merged.tables.linkChecks[0].checkedBy.displayName === "Rohan" &&
  typeof merged.tables.linkChecks[0].checkedAt === "string",
  JSON.stringify(merged.tables.linkChecks));
check("ghost supporter exports as an unnamed member, not an identity",
  merged.tables.supports.some((s) => s.supporter.displayName === "Community member" && s.supporter.publicId === null));
const brief2 = await call(owner, "getOwnerDailyBrief");
check("backup reminder recorded after completed JSON backup",
  brief2.backup.due === false && brief2.backup.lastCompleteJsonExportAt !== null &&
  brief2.checklist.find((i) => i.key === "backup")?.status === "recorded",
  JSON.stringify(brief2.backup));

// ---- 4. Every CSV in parts, parsed, quoting round-tripped ----------------
const csvFormats = {
  csv_needs: "needs", csv_proposals: "proposals",
  csv_feedback: "feedback", csv_history: "timelineEvents",
};
const csvMerged = { csv_needs: mergeCsvParts(csvNeeds.parts) };
for (const format of ["csv_proposals", "csv_feedback", "csv_history"]) {
  const collected = await collectParts(owner, "exportOwnerData", { format }, 2);
  check(`${format} completes in parts`, collected.complete, `parts=${collected.parts.length}`);
  csvMerged[format] = mergeCsvParts(collected.parts);
  const t = totalsOf(collected.parts[0]);
  check(`${format} total equals stored count`,
    t[csvFormats[format]] === countsBefore[csvFormats[format]],
    `${t[csvFormats[format]]} vs ${countsBefore[csvFormats[format]]}`);
}
for (const [format, table] of Object.entries(csvFormats)) {
  const rows = parseCsv(csvMerged[format]);
  check(`${format} merged rows equal the snapshot total`,
    rows.length - 1 === totals[table], `${rows.length - 1} vs ${totals[table]}`);
  check(`${format} carries a UTF-8 BOM so Chinese opens correctly in spreadsheets`,
    csvMerged[format].startsWith("﻿"));
  check(`${format} leaks no identity or blob markers`,
    forbidden.every((marker) => !csvMerged[format].includes(marker)));
}
{
  const rows = parseCsv(csvMerged.csv_needs);
  const header = rows[0];
  const main = rows.find((r) => r[header.indexOf("id")] === String(mainNeed.id));
  const second = rows.find((r) => r[header.indexOf("id")] === String(secondNeed.id));
  check("CSV formula title neutralised, quotes commas newline Chinese round-trip",
    main?.[header.indexOf("title")] === `'${trickyTitle}`,
    JSON.stringify(main?.[header.indexOf("title")]));
  check("CSV space-then-formula description neutralised",
    main?.[header.indexOf("description")] === `'${trickyDescription}`,
    JSON.stringify(main?.[header.indexOf("description")]));
  check("CSV plus-formula title neutralised",
    second?.[header.indexOf("title")] === "'+SUM(A1:A9) plus formula need",
    JSON.stringify(second?.[header.indexOf("title")]));
  check("CSV negative number stays a number, not text",
    main?.[header.indexOf("duplicate_of_id")] === "-3",
    JSON.stringify(main?.[header.indexOf("duplicate_of_id")]));
  check("CSV Chinese author and values intact",
    csvMerged.csv_feedback.includes("测试员小明") || csvMerged.csv_needs.includes("中文标题"));
  const fbRows = parseCsv(csvMerged.csv_feedback);
  const fbHeader = fbRows[0];
  check("CSV minus-formula feedback neutralised with newline round-trip",
    fbRows[1]?.[fbHeader.indexOf("what_worked")] === "'-2+3 minus formula, \"worked\"\n中文反馈",
    JSON.stringify(fbRows[1]?.[fbHeader.indexOf("what_worked")]));
  const histRows = parseCsv(csvMerged.csv_history);
  const histHeader = histRows[0];
  check("CSV tab-formula history neutralised",
    histRows.some((r) => r[histHeader.indexOf("description")] === "'\t=cmd tab formula history, 中文"));
  const propRows = parseCsv(csvMerged.csv_proposals);
  const propHeader = propRows[0];
  check("CSV at-formula proposal neutralised",
    propRows.some((r) => r[propHeader.indexOf("title")] === "'@mention formula proposal, 中文"));
}

// ---- 5. Member export: only own records ----------------------------------
const memberJson = await collectParts(author, "exportMyData", {}, 2);
check("member export completes in parts", memberJson.complete, `parts=${memberJson.parts.length}`);
const memberMerged = mergeJsonParts(memberJson.parts);
const memberText = memberJson.parts.map((p) => p.content).join("\n");
check("member export carries own need, comment-free record and own notification",
  memberMerged.tables.myNeeds?.some((n) => n.id === mainNeed.id) &&
  memberText.includes("PRIVATE_NOTIFICATION_MARKER"));
check("member export carries no other member private record or identity",
  !memberMerged.tables.myNeeds?.some((n) => n.id === secondNeed.id) &&
  !memberText.includes("peer:export-") && !memberText.includes("SECRET_BLOB_KEY_MARKER") &&
  !memberText.includes("identityKey"));
check("member export includes own filed report",
  Array.isArray(memberMerged.tables.myReports) &&
  memberMerged.tables.myReports.some((r) => String(r.details).includes("Author filed report marker")),
  JSON.stringify(Object.keys(memberMerged.tables)));
check("member profile onboarding markers exported",
  Boolean(memberMerged.tables.profile?.profileSetAt) &&
  Boolean(memberMerged.tables.profile?.availabilityChosenAt),
  JSON.stringify(memberMerged.tables.profile));
const memberTotals = totalsOf(memberJson.parts[0]);
check("member merged rows equal member snapshot totals",
  Object.entries(memberTotals).every(([table, n]) =>
    table === "profile" ? n === 1 : (memberMerged.tables[table]?.length ?? -1) === n),
  Object.entries(memberTotals).map(([t, n]) => `${t}:${memberMerged.tables[t]?.length}/${n}`).join(" "));
const anonExport = await attempt(anon, "exportMyData", { cursor: "", pageSize: 2 });
const memberOwnerExport = await attempt(author, "exportOwnerData", { format: "json", cursor: "", pageSize: 2 });
check("anonymous member export and member owner export refused",
  !anonExport.ok && !memberOwnerExport.ok);

// ---- 6. Forged, crossed, expired and replayed continuations --------------
function tamperCursor(cursor, mutate) {
  try {
    const padded = cursor.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (cursor.length % 4)) % 4);
    const parsed = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
    if (parsed && typeof parsed === "object" && ("counts" in parsed || "totals" in parsed)) {
      mutate(parsed);
      return Buffer.from(JSON.stringify(parsed), "utf8").toString("base64url");
    }
  } catch { /* opaque token: fall through to character tampering */ }
  const mid = Math.floor(cursor.length / 2);
  const flipped = cursor[mid] === "A" ? "B" : "A";
  return cursor.slice(0, mid) + flipped + cursor.slice(mid + 1);
}
const forgeStart = await call(owner, "exportOwnerData", { format: "json", cursor: "", pageSize: 1 });
const realCursor = forgeStart.nextCursor;
check("continuation issued for a multi-part export", Boolean(realCursor) && !forgeStart.complete);
const forgedCounts = await attempt(owner, "exportOwnerData", {
  format: "json", pageSize: 1,
  cursor: tamperCursor(realCursor, (p) => { for (const k of Object.keys(p.counts)) p.counts[k] = 99999; }),
});
check("forged continuation claiming complete counts refused",
  !forgedCounts.ok, forgedCounts.ok ? `complete=${forgedCounts.value.complete}` : forgedCounts.message);
const forgedTotals = await attempt(owner, "exportOwnerData", {
  format: "json", pageSize: 1,
  cursor: tamperCursor(realCursor, (p) => { for (const k of Object.keys(p.totals)) p.totals[k] = 0; }),
});
check("forged continuation shrinking totals refused", !forgedTotals.ok);
const forgedSnapshot = await attempt(owner, "exportOwnerData", {
  format: "json", pageSize: 1,
  cursor: tamperCursor(realCursor, (p) => { for (const k of Object.keys(p.snapshot)) p.snapshot[k] = 0; }),
});
check("forged continuation shrinking the snapshot refused", !forgedSnapshot.ok);
const garbage = await attempt(owner, "exportOwnerData", {
  format: "json", pageSize: 1, cursor: "not-a-real-continuation!!!",
});
check("garbage continuation refused", !garbage.ok);
const crossFormat = await attempt(owner, "exportOwnerData", {
  format: "csv_needs", pageSize: 1, cursor: realCursor,
});
check("JSON continuation refused for a CSV export", !crossFormat.ok);
const crossKind = await attempt(author, "exportMyData", { pageSize: 1, cursor: realCursor });
check("owner continuation refused for a member export", !crossKind.ok);
const memberStart = await call(author, "exportMyData", { cursor: "", pageSize: 1 });
const crossMember = await attempt(other, "exportMyData", {
  pageSize: 1, cursor: memberStart.nextCursor,
});
check("another member cannot continue someone else's export", !crossMember.ok,
  crossMember.ok ? "accepted" : crossMember.message);
// Retry of the last served part returns the same part; older replay refuses.
const part2 = await call(owner, "exportOwnerData", { format: "json", cursor: realCursor, pageSize: 1 });
const part2Retry = await attempt(owner, "exportOwnerData", { format: "json", cursor: realCursor, pageSize: 1 });
check("retrying the last part returns the identical part",
  part2Retry.ok && part2Retry.value.content === part2.content &&
  part2Retry.value.nextCursor === part2.nextCursor);
if (part2.nextCursor) {
  await call(owner, "exportOwnerData", { format: "json", cursor: part2.nextCursor, pageSize: 1 });
  const staleReplay = await attempt(owner, "exportOwnerData", { format: "json", cursor: realCursor, pageSize: 1 });
  check("replaying an older part after advancing refused", !staleReplay.ok,
    staleReplay.ok ? "accepted" : staleReplay.message);
}
// Expiry: age the stored session when one exists, else forge an old stamp.
const sessionTable = await sqlOne(
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'export_sessions'");
if (sessionTable.name) {
  await sql("UPDATE export_sessions SET expires_at = ? WHERE kind = 'owner' AND format = 'json'",
    [Date.now() - 1000]);
  const expired = await attempt(owner, "exportOwnerData", {
    format: "json", pageSize: 1, cursor: part2.nextCursor ?? realCursor,
  });
  check("expired continuation refused", !expired.ok);
} else {
  const expired = await attempt(owner, "exportOwnerData", {
    format: "json", pageSize: 1,
    cursor: tamperCursor(realCursor, (p) => { p.issuedAt = Date.now() - 2 * 60 * 60 * 1000; }),
  });
  check("expired continuation refused", !expired.ok);
  const refreshed = await attempt(owner, "exportOwnerData", {
    format: "json", pageSize: 1,
    cursor: tamperCursor(realCursor, (p) => { p.issuedAt = Date.now(); }),
  });
  check("continuation with a refreshed forged stamp refused", !refreshed.ok);
}

// ---- 7. Writes during an export never stamp a mixed file complete --------
const concurrentStart = await call(owner, "exportOwnerData", { format: "json", cursor: "", pageSize: 1 });
const lateAuthor = person("export-late", "Export Late");
const lateNeed = await call(lateAuthor, "submitNeed", needArgs());
await sql("UPDATE needs SET title = ? WHERE id = ?", ["Edited during export title", thirdNeed.id]);
await call(supporter, "toggleSupport", { needId: mainNeed.id, supported: false });
let concurrentOutcome = { refused: false, complete: false, text: concurrentStart.content, parts: 1 };
{
  let cursor = concurrentStart.nextCursor;
  for (let i = 0; i < 40 && cursor; i++) {
    const result = await attempt(owner, "exportOwnerData", { format: "json", cursor, pageSize: 1 });
    if (!result.ok) {
      concurrentOutcome.refused = /changed|start the export again/i.test(result.message);
      concurrentOutcome.message = result.message;
      break;
    }
    concurrentOutcome.parts++;
    concurrentOutcome.text += result.value.content;
    concurrentOutcome.complete = result.value.complete;
    cursor = result.value.nextCursor;
    if (result.value.complete) break;
  }
}
check("export during concurrent writes refuses plainly or stays one snapshot",
  concurrentOutcome.refused ||
  (concurrentOutcome.complete &&
    !concurrentOutcome.text.includes("Edited during export title") &&
    !concurrentOutcome.text.includes(`"id": ${lateNeed.id}`)),
  JSON.stringify({ refused: concurrentOutcome.refused, complete: concurrentOutcome.complete, parts: concurrentOutcome.parts, message: concurrentOutcome.message ?? "" }));
const briefAfterConcurrent = await call(owner, "getOwnerDailyBrief");
check("a refused concurrent export never clears the backup reminder by itself",
  briefAfterConcurrent.backup.lastCompleteJsonExportAt === brief2.backup.lastCompleteJsonExportAt,
  JSON.stringify(briefAfterConcurrent.backup));

// ---- 8. Restore rehearsal from the exported JSON alone -------------------
const restored = await freshDb();
const rsql = async (text, args = []) => (await restored.client.execute({ sql: text, args })).rows;
const tables = merged.tables;
const ms = (iso) => (iso ? Date.parse(iso) : null);
const personKey = (ref) =>
  ref?.publicId ? `restored:${ref.publicId}` : `restored:unnamed:${ref?.displayName ?? "Community member"}`;
let ambiguousRefs = 0;
const noteRef = (ref) => { if (ref && !ref.publicId) ambiguousRefs++; return personKey(ref); };
for (const p of tables.profiles) {
  await rsql(
    `INSERT INTO profiles (identity_key, public_id, display_name, bio, open_to_build, open_to_test,
       directory_categories, skills_text, availability_note, profile_set_at, availability_chosen_at,
       created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.publicId ? `restored:${p.publicId}` : `restored:unnamed:${p.displayName}`,
     p.publicId, p.displayName, p.bio, p.openToBuild ? 1 : 0, p.openToTest ? 1 : 0,
     JSON.stringify(p.directoryCategories ?? []), p.skillsText, p.availabilityNote,
     ms(p.profileSetAt), ms(p.availabilityChosenAt), ms(p.createdAt), ms(p.updatedAt)],
  );
}
for (const n of tables.needs) {
  await rsql(
    `INSERT INTO needs (id, title, description, why_it_matters, who_experiences, success_definition,
       category, reference_url, screenshot_blob_key, screenshot_content_type, author_key, status,
       hidden, featured, duplicate_of_id, edited_at, withdrawn_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [n.id, n.title, n.description, n.whyItMatters, n.whoExperiences, n.successDefinition,
     n.category, n.referenceUrl, n.screenshotContentType, noteRef(n.author), n.status,
     n.hidden ? 1 : 0, n.featured ? 1 : 0, n.duplicateOfId, ms(n.editedAt), ms(n.withdrawnAt),
     ms(n.createdAt), ms(n.updatedAt)],
  );
}
for (const s of tables.supports)
  await rsql("INSERT INTO supports (id, need_id, user_key, created_at) VALUES (?, ?, ?, ?)",
    [s.id, s.needId, noteRef(s.supporter), ms(s.createdAt)]);
for (const c of tables.comments)
  await rsql("INSERT INTO comments (id, need_id, author_key, content, hidden, edited_at, deleted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [c.id, c.needId, noteRef(c.author), c.content, c.hidden ? 1 : 0, ms(c.editedAt), ms(c.deletedAt), ms(c.createdAt)]);
for (const p of tables.proposals)
  await rsql(
    `INSERT INTO proposals (id, need_id, builder_key, title, solution, what_will_be_built,
       technical_approach, timeline, limitations, demo_url, repo_url, status, completion_note,
       verified, hidden, edited_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.id, p.needId, noteRef(p.builder), p.title, p.solution, p.whatWillBeBuilt,
     p.technicalApproach, p.timeline, p.limitations, p.demoUrl, p.repoUrl, p.status,
     p.completionNote, p.verified ? 1 : 0, p.hidden ? 1 : 0, ms(p.editedAt), ms(p.createdAt), ms(p.updatedAt)],
  );
for (const m of tables.milestones)
  await rsql("INSERT INTO milestones (id, proposal_id, title, done, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?)",
    [m.id, m.proposalId, m.title, m.done ? 1 : 0, ms(m.createdAt), ms(m.completedAt)]);
for (const u of tables.progressUpdates)
  await rsql("INSERT INTO progress_updates (id, proposal_id, author_key, content, evidence_url, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [u.id, u.proposalId, noteRef(u.author), u.content, u.evidenceUrl, ms(u.createdAt)]);
for (const t of tables.testingRequests)
  await rsql(
    `INSERT INTO testing_requests (id, proposal_id, product_name, what_to_test, who_can_test,
       instructions, limitations, demo_url, deadline, deadline_at, tester_target, status,
       closed_at, closed_reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [t.id, t.proposalId, t.productName, t.whatToTest, t.whoCanTest, t.instructions,
     t.limitations, t.demoUrl, t.deadlineAt, ms(t.deadlineAt), t.testerTarget, t.status,
     ms(t.closedAt), t.closedReason, ms(t.createdAt)],
  );
for (const f of tables.feedback)
  await rsql(
    `INSERT INTO feedback (id, testing_request_id, author_key, easy_to_use, solved_problem,
       what_worked, what_failed, improvements, use_again, bug_report, device, platform,
       issue_type, rating, edited_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [f.id, f.testingRequestId, noteRef(f.author), f.easyToUse, f.solvedProblem, f.whatWorked,
     f.whatFailed, f.improvements, f.useAgain, f.bugReport, f.device, f.platform,
     f.issueType, f.rating, ms(f.editedAt), ms(f.createdAt)],
  );
for (const e of tables.timelineEvents)
  await rsql(
    "INSERT INTO timeline_events (id, need_id, proposal_id, event_type, description, actor_key, evidence_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [e.id, e.needId, e.proposalId, e.eventType, e.description, noteRef(e.actor), e.evidenceUrl, ms(e.createdAt)],
  );
for (const r of tables.reports)
  await rsql("INSERT INTO reports (id, target_type, target_id, reporter_key, reason, details, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [r.id, r.targetType, r.targetId, noteRef(r.reporter), r.reason, r.details, r.status, ms(r.createdAt)]);
for (const f of tables.follows)
  await rsql("INSERT INTO follows (id, need_id, user_key, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    [f.id, f.needId, noteRef(f.follower), f.active ? 1 : 0, ms(f.createdAt), ms(f.updatedAt)]);
for (const s of tables.suspensions)
  await rsql("INSERT INTO suspensions (identity_key, reason, suspended_by, created_at) VALUES (?, ?, ?, ?)",
    [noteRef(s.member), s.reason, noteRef(s.suspendedBy), ms(s.createdAt)]);
for (const l of tables.moderationLog)
  await rsql("INSERT INTO moderation_log (id, action, target_type, target_id, details, actor_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [l.id, l.action, l.targetType, String(l.targetId ?? ""), l.details, noteRef(l.actor), ms(l.createdAt)]);
for (const h of tables.moderationHolds)
  await rsql(
    `INSERT INTO moderation_holds (id, target_type, target_id, author_key, reason, detail, status,
       created_at, resolved_at, resolved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [h.id, h.targetType, h.targetId, noteRef(h.author), h.reason, h.detail, h.status,
     ms(h.createdAt), ms(h.resolvedAt), h.resolvedBy ? noteRef(h.resolvedBy) : null],
  );
for (const l of tables.linkChecks)
  await rsql("INSERT INTO link_checks (url, status, checked_by, checked_at) VALUES (?, ?, ?, ?)",
    [l.url, l.status, noteRef(l.checkedBy), ms(l.checkedAt)]);
const restoredCounts = {};
for (const [table, sqlName] of Object.entries(sqlTables)) {
  const rows = await rsql(`SELECT COUNT(*) AS n FROM ${sqlName}`);
  restoredCounts[table] = Number(rows[0].n);
}
check("restore rehearsal rebuilds every exported table row for row",
  Object.entries(totals).every(([table, n]) => restoredCounts[table] === n),
  Object.entries(totals).map(([t, n]) => `${t}:${restoredCounts[t]}/${n}`).join(" "));
const orphanChecks = [
  ["proposals", "SELECT COUNT(*) AS n FROM proposals p LEFT JOIN needs n ON n.id = p.need_id WHERE n.id IS NULL"],
  ["feedback", "SELECT COUNT(*) AS n FROM feedback f LEFT JOIN testing_requests t ON t.id = f.testing_request_id WHERE t.id IS NULL"],
  ["timeline", "SELECT COUNT(*) AS n FROM timeline_events e LEFT JOIN needs n ON n.id = e.need_id WHERE n.id IS NULL"],
  ["supports", "SELECT COUNT(*) AS n FROM supports s LEFT JOIN needs n ON n.id = s.need_id WHERE n.id IS NULL"],
];
for (const [label, query] of orphanChecks) {
  const rows = await rsql(query);
  check(`restored ${label} references all resolve`, Number(rows[0].n) === 0);
}
const restoredAnon = ctxFor(restored.db, undefined);
const restoredHome = await call(restoredAnon, "getHome");
check("restored database serves the home counts from the backup alone",
  restoredHome.counts.totalNeeds === tables.needs.filter((n) => !n.hidden && !n.withdrawnAt).length,
  JSON.stringify(restoredHome.counts));
const restoredDetail = await call(restoredAnon, "getNeed", { id: mainNeed.id });
check("restored need detail carries supporters, proposals and history",
  restoredDetail.need.supporterCount === tables.supports.filter((s) => s.needId === mainNeed.id).length &&
  restoredDetail.timelineTotal === tables.timelineEvents.filter((e) => e.needId === mainNeed.id).length);
check("restore gap: notifications counted in the backup, zero rows restored",
  merged.payload.notificationsExcludedCount > 0 &&
  Number((await rsql("SELECT COUNT(*) AS n FROM notifications"))[0].n) === 0);
check("restore gap: screenshot flag restored, image bytes and key cannot be",
  tables.needs.some((n) => n.hasScreenshot) &&
  Number((await rsql("SELECT COUNT(*) AS n FROM needs WHERE screenshot_blob_key IS NOT NULL"))[0].n) === 0);
check("restore gap: account identity linkage cannot come back, placeholders only",
  Number((await rsql("SELECT COUNT(*) AS n FROM profiles WHERE identity_key LIKE 'peer:%' OR identity_key LIKE 'local:%'"))[0].n) === 0 &&
  ambiguousRefs > 0,
  `ambiguousRefs=${ambiguousRefs}`);
check("restore gap named in the file itself",
  /no automatic restore/i.test(merged.payload.restoreNote) &&
  merged.payload.excluded.length >= 5);

console.log(`Step 41 export backup checks: ${checks - failures.length}/${checks} passed, ${actionCalls} action calls.`);
if (failures.length) {
  console.log(`Failures (${failures.length}):`);
  for (const failure of failures) console.log(`- ${failure}`);
  process.exit(1);
}
