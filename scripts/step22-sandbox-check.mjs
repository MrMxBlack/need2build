// Step 22 sandbox verification only. Isolated in-memory database from the
// shipped migrations, built server actions, test identities. It never opens
// the live app.db and its rows never ship. Build first.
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
const tester = ctx(peer("tester", "Tester"));

let checks = 0;
const failures = [];
const timings = {};
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}
async function call(c, name, args = {}) {
  const action = Actions[name];
  try {
    const parsed = action.request.parse(args);
    const result = await action.handler(c, parsed);
    return action.response.parse(result);
  } catch (error) {
    console.error(`call failed: ${name} ${JSON.stringify(args).slice(0, 300)}`);
    throw error;
  }
}
async function timed(label, promise) {
  const start = performance.now();
  const value = await promise;
  timings[label] = Math.round(performance.now() - start);
  return value;
}
async function sqlOne(sql, args = []) {
  const result = await client.execute({ sql, args });
  return result.rows[0] ?? {};
}
async function sqlCount(sql, args = []) {
  return Number((await sqlOne(sql, args)).n ?? 0);
}
const overlap = (a, b) => a.some((id) => b.includes(id));
const needArgs = (overrides = {}) => ({
  title: "Zirconium lantern repair directory for circuit workshops",
  description: "Workshop members cannot find who repairs zirconium lanterns for circuit benches, so broken lamps stay unused and repair knowledge stays hidden.",
  whyItMatters: "A trusted repair directory keeps workshop equipment working and helps specialists find real requests.",
  whoExperiences: "Circuit workshop members and repair specialists 电路生态成员",
  successDefinition: "A member can find a zirconium lantern repair specialist and current availability within one minute.",
  category: "Circuit Ecosystem",
  referenceUrl: "",
  ...overrides,
});

// Old unique need first, then 12,000 newer sandbox needs.
await call(author, "updateProfile", { displayName: "Author", bio: "Sandbox author." });
const oldNeed = await call(author, "submitNeed", needArgs());
check("old need submitted", oldNeed.id === 1 && oldNeed.held === false);
const authorPublicId = (await sqlOne("SELECT public_id FROM profiles WHERE identity_key='peer:author'")).public_id;
const now = Date.now();
const categories = ["Developer Tools", "User Experience", "Circuit Ecosystem", "Data and Analytics", "Community", "Security and Reliability", "Education", "Other"];
const statuses = ["open", "building", "testing", "solved"];
const volume = 12000;
const insertStart = performance.now();
await client.execute("BEGIN");
try {
  for (let i = 0; i < volume; i++) {
    await client.execute({
      sql: `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, created_at, updated_at)
            VALUES (?, ?, 'Why this scale record matters for exact counts.', 'Sandbox members 电路生态成员', 'Lists stay correct and bounded at scale.', ?, ?, ?, 0, ?, ?, ?)`,
      args: [
        `scaleprobe circuit directory record ${i}`,
        `scaleprobe description ${i} for a TapeOut ecosystem directory with searchable public evidence and status.`,
        categories[i % categories.length],
        i < 40 ? "peer:author" : `peer:volume-${i % 500}`,
        statuses[i % statuses.length],
        i % 997 === 0 ? 1 : 0,
        now - i * 1000,
        now - i * 1000,
      ],
    });
  }
  // Hidden and withdrawn records must never enter search or similar results.
  await client.execute({
    sql: `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, created_at, updated_at)
          VALUES ('hiddenprobe zirconium lantern secret', 'hiddenprobe zirconium lantern repair directory secret record.', 'Hidden reason', 'Nobody', 'Never shown', 'Other', 'peer:hidden', 'open', 1, 0, ?, ?)`,
    args: [now + 1000, now + 1000],
  });
  await client.execute({
    sql: `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, withdrawn_at, created_at, updated_at)
          VALUES ('withdrawnprobe zirconium lantern secret', 'withdrawnprobe zirconium lantern repair directory secret record.', 'Withdrawn reason', 'Nobody', 'Never shown', 'Other', 'peer:withdrawn', 'open', 0, 0, ?, ?, ?)`,
    args: [now + 2000, now + 2000, now + 2000],
  });
  await client.execute("COMMIT");
} catch (error) { await client.execute("ROLLBACK"); throw error; }
timings.volumeInsertMs = Math.round(performance.now() - insertStart);

// Supporting volume for builds, testing, people, notifications and queues.
await client.execute("BEGIN");
try {
  for (let i = 0; i < 320; i++) {
    await client.execute({
      sql: `INSERT INTO proposals (need_id, builder_key, title, solution, what_will_be_built, technical_approach, timeline, limitations, demo_url, status, hidden, verified, created_at, updated_at)
            VALUES (?, ?, ?, 'A scale solution with public evidence and a clear build plan for community checking.', 'Scale scope', 'Scale approach', 'One week', 'Sandbox only', 'https://example.com/scale', ?, 0, 0, ?, ?)`,
      args: [2 + (i % 1000), i < 30 ? "peer:builder" : `peer:builder-${i}`, `scaleproposal build ${i}`, i % 4 === 0 ? "completed" : i % 4 === 1 ? "testing" : i % 4 === 2 ? "in_progress" : "submitted", now - i * 1000, now - i * 1000],
    });
  }
  for (let i = 0; i < 180; i++) {
    const deadline = now + (i % 30 + 1) * 86400000;
    await client.execute({
      sql: `INSERT INTO testing_requests (proposal_id, product_name, what_to_test, who_can_test, instructions, limitations, demo_url, deadline, deadline_at, tester_target, status, created_at)
            VALUES (?, ?, 'Test the scale build on a phone.', 'Sandbox testers', 'Open the demo and report clearly.', 'Sandbox only', 'https://example.com/scale', ?, ?, ?, 'open', ?)`,
      args: [1 + (i % 320), `scaleproduct ${i}`, new Date(deadline).toISOString(), deadline, 5, now - i * 1000],
    });
  }
  for (let i = 0; i < 300; i++) {
    await client.execute({
      sql: `INSERT INTO profiles (identity_key, public_id, display_name, bio, open_to_build, open_to_test, directory_categories, skills_text, availability_note, created_at, updated_at)
            VALUES (?, ?, ?, '', ?, ?, '["Circuit Ecosystem"]', 'scale skill 电路测试', 'Available', ?, ?)`,
      args: [`peer:person-${i}`, `person${String(i).padStart(4, "0")}`, `Scale Person ${String(i).padStart(4, "0")}`, i % 2, (i + 1) % 2, now - i * 1000, now - i * 1000],
    });
  }
  for (let i = 0; i < 160; i++) {
    await client.execute({
      sql: `INSERT INTO notifications (recipient_key, actor_key, need_id, type, body, created_at) VALUES ('peer:tester', 'peer:author', 1, 'need_edited', ?, ?)`,
      args: [`Scale notification ${i}`, now - i * 1000],
    });
  }
  for (let i = 0; i < 140; i++) {
    await client.execute({
      sql: `INSERT INTO reports (target_type, target_id, reporter_key, reason, details, status, created_at) VALUES ('need', 1, ?, 'other', 'Scale report', 'open', ?)`,
      args: [`peer:reporter-${i}`, now - (140 - i) * 1000],
    });
    await client.execute({
      sql: `INSERT INTO moderation_holds (target_type, target_id, author_key, reason, detail, status, created_at) VALUES ('account', NULL, ?, 'support_burst', 'Scale flag', 'pending', ?)`,
      args: [`peer:flagged-${i}`, now - (140 - i) * 1000],
    });
  }
  for (let i = 0; i < 120; i++) {
    await client.execute({
      sql: `INSERT INTO suspensions (identity_key, reason, suspended_by, created_at) VALUES (?, 'Scale suspension', 'owner', ?)`,
      args: [`peer:suspended-${i}`, now - (120 - i) * 1000],
    });
    await client.execute({
      sql: `INSERT INTO moderation_log (action, target_type, target_id, details, actor_key, created_at) VALUES ('hide_need', 'need', ?, 'Scale log', 'owner', ?)`,
      args: [String(i + 1), now - i * 1000],
    });
  }
  // Activity for supported / discussed / trending ordering.
  for (let i = 0; i < 300; i++) {
    await client.execute({
      sql: `INSERT INTO supports (need_id, user_key, created_at) VALUES (?, ?, ?)`,
      args: [2 + (i % 60), `peer:supporter-${i}`, now - i * 1000],
    });
    await client.execute({
      sql: `INSERT INTO comments (need_id, author_key, content, hidden, created_at) VALUES (?, ?, ?, 0, ?)`,
      args: [2 + (i % 60), `peer:commenter-${i}`, `Scale comment ${i} with useful detail.`, now - i * 1000],
    });
    await client.execute({
      sql: `INSERT INTO follows (need_id, user_key, active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)`,
      args: [2 + (i % 60), `peer:follower-${i}`, now - i * 1000, now - i * 1000],
    });
  }
  await client.execute("COMMIT");
} catch (error) { await client.execute("ROLLBACK"); throw error; }

// Search correctness and timing. First search also builds the index for the
// direct-inserted volume, which is the migration path for pre-index rows.
const firstSearch = await timed("searchIndexBuildAndCommonMs", call(anon, "listNeeds", { search: "scaleprobe", filter: "latest", category: "All", page: 1, pageSize: 20 }));
check("common search exact total beyond 5100", firstSearch.total === volume && firstSearch.searchTruncated === false, JSON.stringify({ total: firstSearch.total, truncated: firstSearch.searchTruncated }));
check("common search first page bounded", firstSearch.needs.length === 20 && firstSearch.hasMore && Boolean(firstSearch.nextCursor));
const warmSearch = await timed("searchWarmCommonMs", call(anon, "listNeeds", { search: "scaleprobe circuit directory", filter: "latest", category: "All", page: 1, pageSize: 20 }));
check("warm multi-token search exact", warmSearch.total === volume + 1 && warmSearch.needs.length === 20, JSON.stringify({ total: warmSearch.total }));
for (const [label, search, expectedId] of [
  ["old unique beyond volume", "zirconium lantern", oldNeed.id],
  ["typo", "zirconiu lantern", oldNeed.id],
  ["Chinese", "电路生态", null],
  ["mixed", "电路 scaleprobe", null],
  ["code", "NEED-0001", oldNeed.id],
]) {
  const found = await call(anon, "listNeeds", { search, filter: "latest", category: "All", page: 1, pageSize: 20 });
  check(`search ${label}`, found.total >= 1 && (expectedId === null || found.needs.some((n) => n.id === expectedId)), JSON.stringify({ total: found.total, ids: found.needs.map((n) => n.id) }));
}
for (const [label, search] of [["wildcard", "%_%"], ["hidden token", "hiddenprobe"], ["withdrawn token", "withdrawnprobe"]]) {
  const found = await call(anon, "listNeeds", { search, filter: "latest", category: "All", page: 1, pageSize: 20 });
  check(`search ${label} inert or excluded`, found.total === 0, JSON.stringify({ total: found.total }));
}
const injection = await call(anon, "listNeeds", { search: "' OR 1=1 --", filter: "latest", category: "All", page: 1, pageSize: 20 });
check("search injection does not dump board", injection.total < 10, JSON.stringify({ total: injection.total }));

// Cursor stability: inserts between pages must not repeat or shift rows.
async function insertNeedDirect(title, authorKey = "peer:late") {
  const row = await sqlOne(
    `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, hidden, featured, created_at, updated_at)
     VALUES (?, 'Late inserted sandbox need with enough description text.', 'Late reason', 'Sandbox members', 'Cursor pages stay stable.', 'Other', ?, 'open', 0, 0, ?, ?) RETURNING id`,
    [title, authorKey, Date.now(), Date.now()],
  );
  return Number(row.id);
}
const latest1 = await timed("latestMs", call(anon, "listNeeds", { search: "", filter: "latest", category: "All", page: 1, pageSize: 20 }));
const lateIds = [];
for (let i = 0; i < 5; i++) lateIds.push(await insertNeedDirect(`late arrival need ${i}`));
const latest2 = await call(anon, "listNeeds", { search: "", filter: "latest", category: "All", page: 2, pageSize: 20, cursor: latest1.nextCursor });
check("latest cursor no repeats under inserts", !overlap(latest1.needs.map((n) => n.id), latest2.needs.map((n) => n.id)));
check("latest cursor excludes late inserts", !latest2.needs.some((n) => lateIds.includes(n.id)));
check("latest cursor total snapshot", latest2.total === latest1.total, JSON.stringify({ a: latest1.total, b: latest2.total }));
check("latest cursor page number", latest2.page === 2);

const search1 = await call(anon, "listNeeds", { search: "scaleprobe", filter: "latest", category: "All", page: 1, pageSize: 20 });
await insertNeedDirect("scaleprobe late matching need");
const search2 = await call(anon, "listNeeds", { search: "scaleprobe", filter: "latest", category: "All", page: 2, pageSize: 20, cursor: search1.nextCursor });
check("search cursor no repeats under inserts", !overlap(search1.needs.map((n) => n.id), search2.needs.map((n) => n.id)));
check("search cursor total snapshot", search2.total === volume, JSON.stringify({ total: search2.total }));

for (const filter of ["supported", "discussed", "trending", "open"]) {
  const page1 = await timed(`list_${filter}Ms`, call(anon, "listNeeds", { search: "", filter, category: "All", page: 1, pageSize: 20 }));
  await insertNeedDirect(`late ${filter} arrival`);
  const page2 = page1.nextCursor
    ? await call(anon, "listNeeds", { search: "", filter, category: "All", page: 2, pageSize: 20, cursor: page1.nextCursor })
    : { needs: [], total: page1.total };
  check(`${filter} cursor stable`, !overlap(page1.needs.map((n) => n.id), page2.needs.map((n) => n.id)) && page2.total === page1.total, JSON.stringify({ a: page1.total, b: page2.total }));
}

// Similar detection finds the old duplicate beyond the volume.
const similar = await timed("similarMs", call(author, "findSimilar", {
  title: "Zirconium lantern repair directory for circuit workshops",
  description: needArgs().description,
  whyItMatters: needArgs().whyItMatters,
  whoExperiences: needArgs().whoExperiences,
  successDefinition: needArgs().successDefinition,
  category: "Circuit Ecosystem",
}));
check("similar finds old duplicate at scale", similar.similar.some((n) => n.id === oldNeed.id), JSON.stringify(similar.similar.map((n) => n.id)));
check("similar excludes hidden and withdrawn", !similar.similar.some((n) => n.title.includes("secret")));

// Builds, solutions, testing, people, notifications cursor stability.
const builds1 = await timed("buildsMs", call(anon, "listBuilds", { page: 1, pageSize: 20 }));
await client.execute({ sql: `INSERT INTO proposals (need_id, builder_key, title, solution, what_will_be_built, technical_approach, timeline, limitations, status, hidden, verified, created_at, updated_at) VALUES (1, 'peer:late-builder', 'late proposal', 'Late solution text with enough detail for the record.', 'Scope', 'Approach', 'One week', 'Sandbox', 'submitted', 0, 0, ?, ?)`, args: [Date.now(), Date.now()] });
const builds2 = await call(anon, "listBuilds", { page: 2, pageSize: 20, cursor: builds1.nextCursor });
check("builds cursor stable", !overlap(builds1.proposals.map((p) => p.id), builds2.proposals.map((p) => p.id)) && builds2.total === builds1.total);

const solutions1 = await timed("solutionsMs", call(anon, "listSolutions", { search: "scaleproposal", page: 1, pageSize: 20 }));
const solutions2 = await call(anon, "listSolutions", { search: "scaleproposal", page: 2, pageSize: 20, cursor: solutions1.nextCursor });
check("solutions cursor stable", solutions1.total > 20 && !overlap(solutions1.solutions.map((p) => p.id), solutions2.solutions.map((p) => p.id)) && solutions2.total === solutions1.total, JSON.stringify({ total: solutions1.total }));

for (const filter of ["open", "closing_soon", "needs_more", "all"]) {
  const page1 = await timed(`testing_${filter}Ms`, call(anon, "listTesting", { filter, category: "All", page: 1, pageSize: 20 }));
  const page2 = page1.nextCursor ? await call(anon, "listTesting", { filter, category: "All", page: 2, pageSize: 20, cursor: page1.nextCursor }) : { requests: [], total: page1.total };
  check(`testing ${filter} cursor stable`, !overlap(page1.requests.map((r) => r.id), page2.requests.map((r) => r.id)) && page2.total === page1.total, JSON.stringify({ total: page1.total }));
}

const people1 = await timed("peopleMs", call(anon, "listPeople", { role: "all", category: "All", search: "Scale Person", page: 1, pageSize: 20 }));
await client.execute({ sql: `INSERT INTO profiles (identity_key, public_id, display_name, bio, open_to_build, open_to_test, directory_categories, skills_text, availability_note, created_at, updated_at) VALUES ('peer:person-late', 'personlate', 'Scale Person 0000 Late', '', 1, 0, '[]', 'late', '', ?, ?)`, args: [Date.now(), Date.now()] });
const people2 = await call(anon, "listPeople", { role: "all", category: "All", search: "Scale Person", page: 2, pageSize: 20, cursor: people1.nextCursor });
check("people cursor stable", !overlap(people1.people.map((p) => p.publicId), people2.people.map((p) => p.publicId)) && people2.total === people1.total, JSON.stringify({ a: people1.total, b: people2.total }));

const notices1 = await timed("notificationsMs", call(tester, "listNotifications", { page: 1, pageSize: 20, unreadOnly: false }));
await client.execute({ sql: `INSERT INTO notifications (recipient_key, actor_key, need_id, type, body, created_at) VALUES ('peer:tester', 'peer:author', 1, 'need_edited', 'Late notification', ?)`, args: [Date.now()] });
const notices2 = await call(tester, "listNotifications", { page: 2, pageSize: 20, unreadOnly: false, cursor: notices1.nextCursor });
check("notifications cursor stable", !overlap(notices1.notifications.map((n) => n.id), notices2.notifications.map((n) => n.id)) && notices2.total === notices1.total && notices2.unreadCount === notices1.unreadCount);

// Public profile sublist cursor.
const profile1 = await call(anon, "getPublicProfile", { publicId: authorPublicId });
check("profile needs first page", profile1.needs.length === 10 && profile1.needsHasMore && Boolean(profile1.needsNextCursor), JSON.stringify({ shown: profile1.needs.length, total: profile1.needsTotal }));
await insertNeedDirect("late author profile need", "peer:author");
const profile2 = await call(anon, "getPublicProfile", { publicId: authorPublicId, needsCursor: profile1.needsNextCursor });
check("profile needs cursor stable", !overlap(profile1.needs.map((n) => n.id), profile2.needs.map((n) => n.id)) && profile2.needsTotal === profile1.needsTotal);

// Admin queue continuation and duplicate grouping beyond newest 100.
const recentDuplicateId = await insertNeedDirect("Zirconium lantern repair directory for circuit workshops duplicate");
await client.execute({ sql: "UPDATE needs SET description=?, why_it_matters=?, who_experiences=?, success_definition=?, category='Circuit Ecosystem' WHERE id=?", args: [needArgs().description, needArgs().whyItMatters, needArgs().whoExperiences, needArgs().successDefinition, recentDuplicateId] });
const admin1 = await timed("adminMs", call(owner, "getAdmin", {}));
check("admin reports first page bounded", admin1.reports.length === 50 && admin1.queueHasMore.reports && Boolean(admin1.queueCursors.reports));
check("admin risk first page bounded", admin1.riskQueue.length === 50 && admin1.queueHasMore.riskQueue);
check("admin duplicate finds old original", admin1.duplicateGroups.some((g) => [g.need.id, ...g.similar.map((s) => s.id)].includes(oldNeed.id) && [g.need.id, ...g.similar.map((s) => s.id)].includes(recentDuplicateId)), JSON.stringify(admin1.duplicateGroups.map((g) => [g.need.id, g.similar.map((s) => s.id)])));
await client.execute({ sql: `INSERT INTO reports (target_type, target_id, reporter_key, reason, details, status, created_at) VALUES ('need', 1, 'peer:reporter-late', 'other', 'Late report', 'open', ?)`, args: [Date.now()] });
const admin2 = await call(owner, "getAdmin", { cursors: { reports: admin1.queueCursors.reports, riskQueue: admin1.queueCursors.riskQueue } });
check("admin reports cursor stable", !overlap(admin1.reports.map((r) => r.id), admin2.reports.map((r) => r.id)) && admin2.queueCounts.reports === admin1.queueCounts.reports, JSON.stringify({ a: admin1.queueCounts.reports, b: admin2.queueCounts.reports }));
check("admin risk cursor stable", !overlap(admin1.riskQueue.map((r) => r.id), admin2.riskQueue.map((r) => r.id)) && admin2.queueCounts.riskQueue === admin1.queueCounts.riskQueue);
const admin3 = await call(owner, "getAdmin", { cursors: { reports: admin2.queueCursors.reports } });
check("admin reports third page reaches remainder", admin3.reports.length === 40 && admin3.queueHasMore.reports === false, JSON.stringify({ shown: admin3.reports.length, hasMore: admin3.queueHasMore.reports }));

// Atomic graduated rate limit: new account need limit is 2 per hour.
const racer = ctx(peer("rate-racer", "Rate Racer"));
const raceResults = await Promise.allSettled(Array.from({ length: 8 }, (_, i) =>
  call(racer, "submitNeed", needArgs({
    title: `Concurrent rate limit need number ${i} with unique wording`,
    description: `Concurrent submission ${i} describes a distinct sandbox problem with enough detail to pass validation and test atomic counting.`,
    category: "Other",
  })),
));
check("concurrent graduated limit exact", raceResults.filter((r) => r.status === "fulfilled").length === 2 && raceResults.filter((r) => r.status === "rejected").length === 6, JSON.stringify(raceResults.map((r) => r.status)));
check("concurrent reservations exact", await sqlCount("SELECT COUNT(*) n FROM rate_events WHERE user_key='peer:rate-racer' AND kind='need'") === 2);

// Failed validation does not consume allowance.
const careful = ctx(peer("rate-careful", "Rate Careful"));
await call(careful, "submitNeed", needArgs({ title: "Careful first valid need for allowance check", category: "Other" }));
await Promise.allSettled([call(careful, "submitNeed", needArgs({ title: "Careful first valid need for allowance check", category: "Other" }))]);
const carefulSecond = await Promise.allSettled([call(careful, "submitNeed", needArgs({
  title: "Careful second distinct need after a failed repeat",
  description: "A distinct second problem proves the failed exact repeat did not consume the second hourly allowance slot.",
  category: "Other",
}))]);
check("failed validation releases allowance", carefulSecond[0].status === "fulfilled", JSON.stringify(carefulSecond.map((r) => r.status === "rejected" ? String(r.reason?.message ?? r.reason) : r.status)));

// Atomic general rate limit: seed 29 of 30 milestone_add, race five adds.
await call(builder, "updateProfile", { displayName: "Builder", bio: "" });
// Step 42 correction, proven not assumed: the first seeded builder
// proposal (i = 0) is completed, and since Step 35 a completed proposal
// is a closed record whose milestones refuse for that reason, so racing
// milestones on it measured the closed-record rule, not the rate limit.
// Race on the first open proposal instead, and assert the four refusals
// name the rate limit, so this check can never pass for the wrong reason.
const builderProposalId = Number((await sqlOne("SELECT id FROM proposals WHERE builder_key='peer:builder' AND status NOT IN ('completed','cancelled') ORDER BY id LIMIT 1")).id);
await client.execute("BEGIN");
try {
  for (let i = 0; i < 29; i++)
    await client.execute({ sql: "INSERT INTO rate_events (user_key, kind, created_at) VALUES ('peer:builder', 'milestone_add', ?)", args: [Date.now()] });
  await client.execute("COMMIT");
} catch (error) { await client.execute("ROLLBACK"); throw error; }
const milestoneRace = await Promise.allSettled(Array.from({ length: 5 }, (_, i) =>
  call(builder, "addMilestone", { proposalId: builderProposalId, title: `Concurrent milestone ${i}` }),
));
check("concurrent general limit exact", milestoneRace.filter((r) => r.status === "fulfilled").length === 1 && milestoneRace.filter((r) => r.status === "rejected").length === 4, JSON.stringify(milestoneRace.map((r) => r.status)));
check("concurrent general refusals name the rate limit", milestoneRace.filter((r) => r.status === "rejected").every((r) => String(r.reason?.message ?? r.reason).includes("Rate limit reached")), JSON.stringify(milestoneRace.map((r) => r.status === "rejected" ? String(r.reason?.message ?? r.reason) : r.status)));

// Owner exemption preserved.
const ownerResults = await Promise.allSettled(Array.from({ length: 3 }, (_, i) =>
  call(owner, "submitNeed", needArgs({
    title: `Owner exempt sandbox need ${i} with clear wording`,
    description: `Owner submission ${i} is a distinct sandbox problem used only to verify the owner rate exemption remains intact.`,
    category: "Other",
  })),
));
check("owner rate exemption", ownerResults.every((r) => r.status === "fulfilled"), JSON.stringify(ownerResults.map((r) => r.status)));

// Export continuation: owner JSON snapshot, merged exactly, late row excluded.
async function collectJsonExport(fetchPart, afterFirst) {
  let cursor = "";
  let merged = null;
  let parts = 0;
  let first = null;
  for (;;) {
    const part = await fetchPart(cursor);
    parts++;
    if (!first) { first = part; if (afterFirst) await afterFirst(); }
    const payload = JSON.parse(part.content);
    if (!merged) merged = payload;
    else {
      for (const [table, rows] of Object.entries(payload.tables ?? {})) {
        if (Array.isArray(rows)) merged.tables[table] = [...(merged.tables[table] ?? []), ...rows];
        else if (merged.tables[table] == null && rows != null) merged.tables[table] = rows;
      }
    }
    if (part.complete || !part.nextCursor) return { first, last: part, merged, parts };
    cursor = part.nextCursor;
    if (parts > 1000) throw new Error("export did not finish");
  }
}
let lateExportNeedId = null;
const ownerExport = await timed("ownerExportCollectMs", collectJsonExport(
  (cursor) => call(owner, "exportOwnerData", { format: "json", cursor, pageSize: 1000 }),
  async () => { lateExportNeedId = await insertNeedDirect("late export snapshot excluded need"); },
));
const ownerNeedsTotal = ownerExport.last.totalRowCounts.find((r) => r.table === "needs")?.rows ?? 0;
check("owner export continuation complete", ownerExport.last.complete === true && ownerExport.last.nextCursor === null && ownerExport.parts > 1, JSON.stringify({ parts: ownerExport.parts }));
check("owner export merged rows exact", ownerExport.merged.tables.needs.length === ownerNeedsTotal, JSON.stringify({ merged: ownerExport.merged.tables.needs.length, total: ownerNeedsTotal }));
check("owner export snapshot excludes late row", !ownerExport.merged.tables.needs.some((n) => n.id === lateExportNeedId));
check("owner export no identity keys", !JSON.stringify(ownerExport.merged).includes("peer:") && !JSON.stringify(ownerExport.merged).includes("identityKey"));

// CSV continuation merges with one header.
let csvCursor = "";
let csvMerged = "";
let csvParts = 0;
let csvLast = null;
for (;;) {
  const part = await call(owner, "exportOwnerData", { format: "csv_needs", cursor: csvCursor, pageSize: 2000 });
  csvParts++;
  csvLast = part;
  if (csvParts === 1) csvMerged = part.content;
  else {
    const nl = part.content.indexOf("\n");
    const body = nl >= 0 ? part.content.slice(nl + 1) : "";
    if (body) csvMerged += (csvMerged.endsWith("\n") ? "" : "\n") + body;
  }
  if (part.complete || !part.nextCursor) break;
  csvCursor = part.nextCursor;
}
const csvLines = csvMerged.trimEnd().split("\n");
const csvTotal = csvLast.totalRowCounts.find((r) => r.table === "needs")?.rows ?? 0;
check("csv export continuation complete", csvLast.complete === true && csvParts > 1, JSON.stringify({ parts: csvParts }));
check("csv merged rows exact", csvLines.length - 1 === csvTotal, JSON.stringify({ lines: csvLines.length - 1, total: csvTotal }));
check("csv header once", csvLines.filter((line) => line.replace(/^\uFEFF/, "").startsWith("id,code,title")).length === 1);

// Member export continuation contains only own records.
const memberExport = await collectJsonExport((cursor) => call(author, "exportMyData", { cursor, pageSize: 2 }));
const ownNeedIds = new Set((await client.execute("SELECT id FROM needs WHERE author_key='peer:author'")).rows.map((r) => Number(r.id)));
check("member export continuation complete", memberExport.last.complete === true && memberExport.parts > 1, JSON.stringify({ parts: memberExport.parts }));
check("member export only own needs", memberExport.merged.tables.myNeeds.every((n) => ownNeedIds.has(n.id)));
check("member export merged exact", memberExport.merged.tables.myNeeds.length === (memberExport.last.totalRowCounts.find((r) => r.table === "myNeeds")?.rows ?? -1));

const home = await timed("homeMs", call(anon, "getHome"));
check("home counts at scale", home.counts.totalNeeds >= volume, JSON.stringify(home.counts));

console.log(JSON.stringify({ checks, failures, volume, timingsMs: timings }, null, 2));
if (failures.length) process.exitCode = 1;
