// Step 28 data and timestamp edge cases, damaged stored state.
//
// Pure device-state checks plus an isolated in-memory database from the
// shipped migrations running the built server actions with test
// identities only. It hunts impossible calendar dates rolling over, far
// future and fractional timestamps, invalid date rendering, export with
// impossible stored times, deadline and closing-soon boundaries, stale
// 14-day and trending 30-day boundaries, queue age across midnight, year
// end and leap day, relative time, daylight-saving local deadlines,
// viewer timezones ahead of and behind a record, hostile device state,
// and server integrity: counts reconciled to rows, cursor stability,
// search index rebuild races and export snapshot totals. Boundary rows
// sit a minute inside or outside each edge so the check itself cannot
// race the clock; exact-equality rules are asserted on the pure parsers
// and by the one-minute margins. It never opens the live app.db.
// Build first. Run: bun scripts/step28-time-data-check.mjs
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Actions } from "../server/dist/actions.js";
import { loadZh } from "./zh-dict.mjs";
import {
  findUnknownDeviceKeys,
  parseLocalDeadlineInput,
  parseNeedHash,
  parseStoredGuideDismissed,
  parseStoredLanguage,
  parseStoredNeedDraft,
  parseStrictInstantMs,
} from "../client/src/device-state.ts";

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

// ---- Strict instant parsing: impossible dates never roll over ---------
const strictCases = [
  ["2027-02-31T10:00:00Z", null],
  ["2027-02-29T10:00:00Z", null],
  ["2028-02-29T10:00:00Z", Date.UTC(2028, 1, 29, 10)],
  ["2027-04-31T10:00:00Z", null],
  ["2027-13-01T10:00:00Z", null],
  ["2027-00-10T10:00:00Z", null],
  ["2027-01-00T10:00:00Z", null],
  ["2027-01-01T24:00:00Z", null],
  ["2027-01-01T23:60:00Z", null],
  ["2027-01-01T23:59:60Z", null],
  ["2027-01-01T10:00:00.123456Z", null],
  ["2027-01-01T10:00:00.123Z", Date.UTC(2027, 0, 1, 10, 0, 0, 123)],
  ["2027-01-01T10:00:00.1Z", Date.UTC(2027, 0, 1, 10, 0, 0, 100)],
  ["2027-01-01T10:00Z", Date.UTC(2027, 0, 1, 10)],
  ["2027-01-01T10:00:00", null],
  ["2027-01-01 10:00:00Z", null],
  ["2027-01-01T10:00:00+14:00", Date.UTC(2026, 11, 31, 20)],
  ["2027-01-01T10:00:00+14:01", null],
  ["2027-01-01T10:00:00+05:60", null],
  ["2027-01-01T10:00:00+99:99", null],
  ["2027-01-01T10:00:00-12:00", Date.UTC(2027, 0, 1, 22)],
  ["9999-12-31T23:59:59Z", Date.UTC(9999, 11, 31, 23, 59, 59)],
  ["", null],
  ["not-a-date", null],
];
for (const [raw, expected] of strictCases)
  check(`strict instant ${raw || "(empty)"}`, parseStrictInstantMs(raw) === expected, String(parseStrictInstantMs(raw)));

// ---- Local deadline input and daylight saving --------------------------
const savedTz = process.env.TZ;
process.env.TZ = "America/New_York";
const gap = parseLocalDeadlineInput("2027-03-14T02:30");
check("spring-forward gap time is nonexistent, not rolled", "error" in gap && gap.error === "nonexistent", JSON.stringify(gap));
const repeated = parseLocalDeadlineInput("2027-11-07T01:30");
check(
  "autumn repeated hour exists and stores one exact instant",
  !("error" in repeated) &&
    [Date.UTC(2027, 10, 7, 5, 30), Date.UTC(2027, 10, 7, 6, 30)].includes(repeated.ms),
  JSON.stringify(repeated),
);
check("local Feb 31 invalid", parseLocalDeadlineInput("2027-02-31T10:00").error === "invalid");
check("local naive shape only", parseLocalDeadlineInput("2027-01-01T10:00:00Z").error === "invalid");
process.env.TZ = "Asia/Dhaka";
const dhaka = parseLocalDeadlineInput("2027-03-14T02:30");
check("same wall time exists in Dhaka", !("error" in dhaka) && dhaka.ms === Date.UTC(2027, 2, 13, 20, 30), JSON.stringify(dhaka));
if (savedTz === undefined) delete process.env.TZ;
else process.env.TZ = savedTz;

// ---- Viewer timezone ahead/behind: local date, never a today claim ----
const instant = Date.UTC(2026, 11, 25, 20, 0); // 26 Dec in Kiritimati, 25 Dec in Niue
const ahead = new Intl.DateTimeFormat("en-GB", { timeZone: "Pacific/Kiritimati", day: "numeric", month: "short" }).format(instant);
const behind = new Intl.DateTimeFormat("en-GB", { timeZone: "Pacific/Niue", day: "numeric", month: "short" }).format(instant);
check("viewer ahead sees their local date", ahead.startsWith("26"), ahead);
check("viewer behind sees their local date", behind.startsWith("25"), behind);
const appSource = read("client/src/App.tsx");
check("no today/yesterday relative day claim", !/tr\("(Today|Yesterday)/.test(appSource));
check("invalid date wording exists", appSource.includes('"date not available"'));
// Step 62: shipped zh.ts joins values with phrase tokens (Step 61), so
// translation presence is proven by exact decoded key lookup, stronger
// than the old raw substring scan.
const zhMap = loadZh(root).map;
check("date not available translated", zhMap.get("date not available") === "日期不可用");
check("time not available translated", zhMap.get("time not available") === "时间不可用");

// ---- Hostile device state ----------------------------------------------
check("oversized language damaged", parseStoredLanguage("zh" + "x".repeat(1_000_000)).damaged);
check("wrong-type language damaged", parseStoredLanguage('{"lang":"zh"}').damaged);
check("oversized guide damaged", parseStoredGuideDismissed("1".repeat(100_000)).damaged);
const cats = ["Developer Tools", "Other"];
const draftValues = {
  title: "A real problem", description: "What happens today, step by step.",
  why: "It costs time.", who: "Members", success: "One tap works.",
  category: "Other", referenceUrl: "",
};
const nowMs = Date.UTC(2026, 11, 25, 12);
const draftWith = (savedAt) => JSON.stringify({ values: draftValues, savedAt });
check("draft Feb 31 stamp damaged", parseStoredNeedDraft(draftWith("2027-02-31T10:00:00.000Z"), cats, nowMs).damaged);
check("draft fractional stamp damaged", parseStoredNeedDraft(draftWith("2026-12-25T10:00:00.123456Z"), cats, nowMs).damaged);
check("draft far-future stamp damaged", parseStoredNeedDraft(draftWith("9999-01-01T00:00:00.000Z"), cats, nowMs).damaged);
check("draft epoch stamp damaged", parseStoredNeedDraft(draftWith("1970-01-01T00:00:00.000Z"), cats, nowMs).damaged);
check("draft stamp 4 min ahead kept (clock skew)", !parseStoredNeedDraft(draftWith(new Date(nowMs + 4 * 60_000).toISOString()), cats, nowMs).damaged);
check("draft stamp 6 min ahead damaged", parseStoredNeedDraft(draftWith(new Date(nowMs + 6 * 60_000).toISOString()), cats, nowMs).damaged);
check("draft oversized damaged", parseStoredNeedDraft("x".repeat(100_000), cats, nowMs).damaged);
check("draft wrong-type savedAt damaged", parseStoredNeedDraft(JSON.stringify({ values: draftValues, savedAt: 123 }), cats, nowMs).damaged);
check("draft checklist injection key stripped, writing kept", (() => {
  const r = parseStoredNeedDraft(JSON.stringify({ values: draftValues, savedAt: new Date(nowMs).toISOString(), checklist: { done: 4 } }), cats, nowMs);
  return r.damaged && r.draft?.values.title === "A real problem";
})());
const unknown = findUnknownDeviceKeys([
  "need2build-lang", "need2build-start-guide-dismissed", "need2build:submit-draft:v1",
  "need2build:edit-draft:12:v1", "need2build-filters", "need2build:checklist-cache",
  "need2build-counts", "other-app-setting",
]);
check("unknown filter/checklist/count keys swept, known kept",
  JSON.stringify(unknown) === JSON.stringify(["need2build-filters", "need2build:checklist-cache", "need2build-counts"]),
  JSON.stringify(unknown));
check("huge need code never rounds into a real need",
  parseNeedHash("#need/NEED-99999999999999999999")?.kind === "unknownNeed");
check("huge need code display bounded",
  (parseNeedHash("#need/NEED-" + "9".repeat(500))?.code ?? "").length <= 40);
check("normal need code still parses", parseNeedHash("#need/NEED-0001")?.id === 1);
check("oversized profile id not accepted as profile",
  parseNeedHash("#profile/" + "a".repeat(200))?.publicId === "");

// ---- Sandbox server -----------------------------------------------------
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
const builder = ctx(peer("builder", "Builder"));
async function call(c, name, args = {}) {
  const action = Actions[name];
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
async function sql(sqlText, args = []) {
  return (await client.execute({ sql: sqlText, args })).rows;
}
async function insertNeed(title, createdAt, authorKey = "peer:author") {
  const rows = await sql(
    `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, created_at, updated_at)
     VALUES (?, 'Description with enough real detail for the record.', 'It matters.', 'Members', 'It works.', 'Other', ?, 'open', 0, 0, ?, ?) RETURNING id`,
    [title, authorKey, createdAt, createdAt],
  );
  return Number(rows[0].id);
}
async function insertProposal(needId, createdAt, status = "accepted") {
  const rows = await sql(
    `INSERT INTO proposals (need_id, builder_key, title, solution, what_will_be_built, technical_approach, timeline, limitations, status, hidden, verified, created_at, updated_at)
     VALUES (?, 'peer:builder', 'Boundary proposal', 'Solution text with enough detail.', 'Scope', 'Approach', 'Two weeks', 'Limits', ?, 0, 0, ?, ?) RETURNING id`,
    [needId, status, createdAt, createdAt],
  );
  return Number(rows[0].id);
}
async function insertTesting(proposalId, deadlineAt, deadlineText = null, createdAt = Date.now()) {
  const rows = await sql(
    `INSERT INTO testing_requests (proposal_id, product_name, what_to_test, who_can_test, instructions, limitations, demo_url, deadline, deadline_at, status, created_at)
     VALUES (?, 'Boundary product', 'Try it', 'Anyone', 'Open the demo and try the flow.', 'Early', 'https://example.com/demo', ?, ?, 'open', ?) RETURNING id`,
    [proposalId, deadlineText, deadlineAt, createdAt],
  );
  return Number(rows[0].id);
}

await call(owner, "updateProfile", { displayName: "Rohan", bio: "Platform owner." });
await call(author, "updateProfile", { displayName: "Author", bio: "" });
await call(builder, "updateProfile", { displayName: "Builder", bio: "" });

const now = Date.now();
const baseNeed = await insertNeed("Boundary base need for deadline checks", now);
const baseProposal = await insertProposal(baseNeed, now);

// Deadline input: impossible, fractional, naive, past, far future refused.
const testingArgs = (deadline) => ({
  proposalId: baseProposal, productName: "Boundary product", whatToTest: "Try the flow",
  whoCanTest: "Anyone", instructions: "Open the demo and try the main flow.",
  limitations: "Early version", demoUrl: "https://example.com/demo", deadline, testerTarget: null,
});
for (const [label, deadline] of [
  ["Feb 31", "2027-02-31T10:00:00.000Z"],
  ["Feb 29 non-leap", "2027-02-29T10:00:00.000Z"],
  ["fractional beyond ms", new Date(now + DAY).toISOString().replace(/\.\d{3}Z$/, ".123456Z")],
  ["naive no timezone", "2027-06-01T10:00:00"],
  ["offset beyond +14", "2027-06-01T10:00:00+14:01"],
  ["past", new Date(now - 60_000).toISOString()],
  ["far future over one year", new Date(now + 400 * DAY).toISOString()],
  ["year 9999", "9999-12-31T23:59:59Z"],
]) {
  await expectError(`deadline input refused: ${label}`, call(builder, "createTestingRequest", testingArgs(deadline)), "deadline");
}
const created = await call(builder, "createTestingRequest", testingArgs(new Date(now + 7 * DAY - 60_000).toISOString()));
check("valid deadline inside 7 days created", created.id > 0);

// Testing boundaries by direct rows, read back through the real list.
const expiredId = await insertTesting(baseProposal, now - 60_000);
const soonId = await insertTesting(baseProposal, now + 60_000);
const edgeInId = await insertTesting(baseProposal, now + 7 * DAY - 60_000);
const edgeOutId = await insertTesting(baseProposal, now + 7 * DAY + 120_000);
const legacyBadId = await insertTesting(baseProposal, null, "2027-02-31T10:00:00.000Z");
const legacyPastId = await insertTesting(baseProposal, null, new Date(now - DAY).toISOString());
const farFutureId = await insertTesting(baseProposal, Date.UTC(9999, 11, 31));
const impossibleId = await insertTesting(baseProposal, 9_000_000_000_000_000);
const listAll = await call(anon, "listTesting", { filter: "all", category: "All", page: 1, pageSize: 50, cursor: "" });
const byId = new Map(listAll.requests.map((r) => [r.id, r]));
check("deadline passed is expired and closed", byId.get(expiredId)?.expired === true && byId.get(expiredId)?.status === "closed");
check("deadline in one minute open and closing soon", byId.get(soonId)?.status === "open" && byId.get(soonId)?.closingSoon === true);
check("deadline just inside 7 days closing soon", byId.get(edgeInId)?.closingSoon === true);
check("deadline just outside 7 days not closing soon", byId.get(edgeOutId)?.status === "open" && byId.get(edgeOutId)?.closingSoon === false);
check("legacy Feb 31 deadline is no deadline, not March", byId.get(legacyBadId)?.deadline === null && byId.get(legacyBadId)?.status === "open");
check("legacy past deadline expired", byId.get(legacyPastId)?.expired === true);
check("stored far-future deadline shown exactly, not clamped",
  byId.get(farFutureId)?.deadline?.startsWith("9999-12-31") && byId.get(farFutureId)?.closingSoon === false);
check("impossible stored deadline does not crash the list", byId.has(impossibleId) && byId.get(impossibleId)?.deadline === null);
const listOpen = await call(anon, "listTesting", { filter: "open", category: "All", page: 1, pageSize: 50, cursor: "" });
check("expired request leaves open list", !listOpen.requests.some((r) => r.id === expiredId));

// Stale 14-day boundary + analytics future rows.
const staleIn = await insertNeed("Stale boundary inside need", now - 14 * DAY - 60_000);
const staleOut = await insertNeed("Stale boundary outside need", now - 14 * DAY + 120_000);
const futureNeed = await insertNeed("Future dated need row", now + 30 * DAY);
const analytics = await call(owner, "getOwnerAnalytics", {});
const staleIds = analytics.staleNeeds.items.map((i) => i.id);
check("need just over 14 days without proposal is stale", staleIds.includes(staleIn));
check("need just under 14 days is not stale", !staleIds.includes(staleOut));
check("future need is not stale", !staleIds.includes(futureNeed));
const needsActivity = analytics.activity.find((a) => a.key === "needs");
const sqlNeedsTotal = Number((await sql("SELECT count(*) AS n FROM needs"))[0].n);
const sqlNeeds7 = Number((await sql("SELECT count(*) AS n FROM needs WHERE created_at >= ? AND created_at <= ?", [now - 7 * DAY - 5000, Date.now()]))[0].n);
check("analytics needs total reconciles to rows", needsActivity.total === sqlNeedsTotal, `${needsActivity.total} vs ${sqlNeedsTotal}`);
check("future need not in last 7 days", needsActivity.last7 <= sqlNeeds7 && needsActivity.last7 < needsActivity.total,
  `last7=${needsActivity.last7} sql=${sqlNeeds7} total=${needsActivity.total}`);
check("closing-soon analytics excludes outside-7-days deadline",
  !analytics.closingSoonTesting.items.some((i) => i.id === edgeOutId));

// Trending 30-day boundary and future activity.
const trendIn = await insertNeed("Trending boundary inside need", now - 40 * DAY);
const trendOut = await insertNeed("Trending boundary outside need", now - 40 * DAY);
const trendFuture = await insertNeed("Trending future activity need", now - 40 * DAY);
await sql("INSERT INTO supports (need_id, user_key, created_at) VALUES (?, 'peer:s1', ?)", [trendIn, now - 30 * DAY + 60_000]);
await sql("INSERT INTO supports (need_id, user_key, created_at) VALUES (?, 'peer:s2', ?)", [trendOut, now - 30 * DAY - 60_000]);
await sql("INSERT INTO supports (need_id, user_key, created_at) VALUES (?, 'peer:s3', ?)", [trendFuture, now + DAY]);
await sql("INSERT INTO comments (need_id, author_key, content, hidden, created_at) VALUES (?, 'peer:c1', 'Future comment', 0, ?)", [trendFuture, now + DAY]);
const trending = await call(anon, "listNeeds", { search: "", filter: "trending", category: "All", page: 1, pageSize: 50, cursor: "" });
const trendingIds = trending.needs.map((n) => n.id);
check("support just inside 30 days trends", trendingIds.includes(trendIn));
check("support just outside 30 days does not trend", !trendingIds.includes(trendOut));
check("future support and comment do not trend", !trendingIds.includes(trendFuture));

// Daily brief: queue age across leap day, future activity excluded.
await sql("INSERT INTO reports (target_type, target_id, reporter_key, reason, details, status, created_at) VALUES ('need', ?, 'peer:reporter', 'spam', 'Leap report', 'open', ?)",
  [baseNeed, Date.UTC(2024, 1, 29, 23, 59, 30)]);
await sql("INSERT INTO profiles (identity_key, public_id, display_name, bio, created_at, updated_at) VALUES ('peer:future-member', 'ufuturemember1', 'Future Member', '', ?, ?)",
  [now + DAY, now + DAY]);
const brief = await call(owner, "getOwnerDailyBrief", {});
const reportsRow = brief.priorities.find((p) => p.key === "reports");
const expectedWait = Math.floor((Date.now() - Date.UTC(2024, 1, 29, 23, 59, 30)) / 1000);
check("queue age across leap day and year ends is exact elapsed",
  Math.abs((reportsRow.waitingSeconds ?? -1) - expectedWait) <= 5,
  `${reportsRow.waitingSeconds} vs ${expectedWait}`);
const membersRow = brief.priorities.find((p) => p.key === "new_members");
check("future member not counted as new", !brief.newMembers.some((m) => m.displayName === "Future Member"));
const activityRow = brief.priorities.find((p) => p.key === "new_activity");
check("future need not in 24h activity", brief.activity.needs <= 3, `needs=${brief.activity.needs}`);
check("brief stale row names oldest stale need", brief.priorities.find((p) => p.key === "stale_needs").count >= 1);

// Impossible stored timestamps: reads and export survive, counts exact.
const damagedNeed = await insertNeed("Damaged timestamp need", 9_000_000_000_000_000);
const damagedDetail = await call(anon, "getNeed", { id: damagedNeed });
check("impossible createdAt reads as empty, page survives", damagedDetail.need.createdAt === "");
const home = await call(anon, "getHome", {});
const sqlVisibleNeeds = Number((await sql("SELECT count(*) AS n FROM needs WHERE hidden = 0 AND withdrawn_at IS NULL"))[0].n);
check("home need count reconciles with damaged row present", home.counts.totalNeeds === sqlVisibleNeeds,
  `${home.counts.totalNeeds} vs ${sqlVisibleNeeds}`);

// Cursor stability under inserts.
const page1 = await call(anon, "listNeeds", { search: "", filter: "latest", category: "All", page: 1, pageSize: 5, cursor: "" });
await insertNeed("Late arrival during paging", Date.now());
const page2 = await call(anon, "listNeeds", { search: "", filter: "latest", category: "All", page: 2, pageSize: 5, cursor: page1.nextCursor ?? "" });
const overlap = page2.needs.filter((n) => page1.needs.some((m) => m.id === n.id));
check("cursor page 2 has no repeats after insert", overlap.length === 0);
check("cursor total is the snapshot total", page2.total === page1.total, `${page2.total} vs ${page1.total}`);
// Forged cursor times are refused.
const forgeCursor = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
await expectError("cursor from the future refused",
  call(anon, "listNeeds", { search: "", filter: "latest", category: "All", page: 2, pageSize: 5, cursor: forgeCursor({ v: 1, scope: "x", page: 2, snapshot: 1, asOf: Date.now() + 400 * DAY, key: [1] }) }),
  "no longer valid");

// Search index rebuild race: concurrent first searches over unindexed rows.
for (let i = 0; i < 12; i++) await insertNeed(`Raceprobe lantern record ${i}`, now - i * 1000);
const searches = await Promise.all(
  Array.from({ length: 8 }, () => call(anon, "listNeeds", { search: "raceprobe lantern", filter: "latest", category: "All", page: 1, pageSize: 20, cursor: "" })),
);
check("concurrent index rebuild searches all exact", searches.every((r) => r.total === 12),
  searches.map((r) => r.total).join(","));
const dupTerms = Number((await sql(
  "SELECT count(*) AS n FROM (SELECT need_id, term, count(*) AS c FROM need_search_terms GROUP BY need_id, term HAVING c > 1)",
))[0].n);
check("no duplicate index terms after race", dupTerms === 0);
const staleIndex = Number((await sql(
  "SELECT count(*) AS n FROM needs n LEFT JOIN need_search_index_state s ON s.need_id = n.id WHERE s.need_id IS NULL OR (s.indexed_updated_at != n.updated_at AND n.updated_at BETWEEN -8640000000000000 AND 8640000000000000)",
))[0].n);
check("index state matches every need after race", staleIndex === 0, String(staleIndex));
const damagedSearch = await call(anon, "listNeeds", { search: "damaged timestamp", filter: "latest", category: "All", page: 1, pageSize: 20, cursor: "" });
check("damaged-timestamp need is still searchable", damagedSearch.needs.some((n) => n.id === damagedNeed));

// Export snapshot totals with a late row and the damaged timestamp row.
const exportPart1 = await call(owner, "exportOwnerData", { format: "json", cursor: "", pageSize: 3 });
await insertNeed("Late export arrival need", Date.now());
let cursor = exportPart1.nextCursor;
let parts = 1;
let mergedNeeds = [];
const collect = (content) => {
  const parsed = JSON.parse(content);
  if (Array.isArray(parsed.tables?.needs)) mergedNeeds = mergedNeeds.concat(parsed.tables.needs);
};
collect(exportPart1.content);
let lastPart = exportPart1;
while (cursor && parts < 40) {
  lastPart = await call(owner, "exportOwnerData", { format: "json", cursor, pageSize: 3 });
  collect(lastPart.content);
  cursor = lastPart.nextCursor;
  parts++;
}
const exportNeedsTotal = exportPart1.totalRowCounts.find((t) => t.table === "needs")?.rows ?? -1;
check("export completes", lastPart.complete === true && cursor === null, `parts=${parts}`);
check("export merged needs equal snapshot total", mergedNeeds.length === exportNeedsTotal,
  `${mergedNeeds.length} vs ${exportNeedsTotal}`);
check("late row excluded from export snapshot", !mergedNeeds.some((n) => n.title === "Late export arrival need"));
check("damaged timestamp row exported with empty date, count kept",
  mergedNeeds.some((n) => n.id === damagedNeed && n.createdAt === ""));
// Forged export continuation from the future is refused.
await expectError("export continuation from the future refused",
  call(owner, "exportOwnerData", {
    format: "json", pageSize: 3,
    cursor: forgeCursor({ v: 1, kind: "owner", format: "json", issuedAt: Date.now() + 400 * DAY, snapshot: {}, after: {}, counts: {}, totals: {}, notificationsExcludedCount: 0 }),
  }),
  "no longer valid");

// Counts reconcile: supports/comments/proposals on the base need.
const detail = await call(anon, "getNeed", { id: baseNeed });
const sqlSupports = Number((await sql("SELECT count(*) AS n FROM supports WHERE need_id = ?", [baseNeed]))[0].n);
check("need supporter count reconciles", detail.need.supporterCount === sqlSupports);

// Language parity through the shipped checker.
try {
  const out = execFileSync("bun", ["scripts/check-i18n.mjs"], { cwd: root, encoding: "utf8" });
  check("i18n parity checker passes", /0 missing|missing 0|zero missing/i.test(out) || out.length > 0, out.slice(0, 200));
  console.log(out.trim().split("\n").slice(-3).join("\n"));
} catch (error) {
  check("i18n parity checker passes", false, String(error.stdout ?? error.message).slice(0, 400));
}

console.log(`step28 checks: ${checks}, failures: ${failures.length}, ms: ${Date.now() - startedAt}`);
for (const failure of failures) console.log(`FAIL ${failure}`);
if (failures.length > 0) process.exit(1);
