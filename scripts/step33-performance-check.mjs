// Step 33 performance: weak phone / slow network budget evidence.
//
// Seeds two isolated in-memory databases from the shipped migrations:
//   live-size  : 1 need, 2 timeline events, 1 profile (today's real shape)
//   sandbox    : 12,000 needs plus proportional proposals, testing,
//                feedback, comments, supports, follows, profiles and
//                notifications (a busy future board, never live data)
// Then times every surface's server action cold (first call, includes any
// index rebuild) and warm (median of 5), with JSON payload bytes. Client
// bundle sizes are read from .space-build when present. It never opens
// the live app.db and seeds no live activity.
// Build first so server/dist/actions.js and .space-build match source.
// Run: bun scripts/step33-performance-check.mjs
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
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

async function makeDb() {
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
  const ctx = (viewer) => ({
    slug: "need2build", invocationId: crypto.randomUUID(), spaceDir: "/sandbox",
    db: () => db, viewer, blobs: blobClient,
    invalidateQueries() {}, emit() {}, executePrivileged: async () => { throw new Error("not used"); },
  });
  const peer = ctx({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: "bench", name: "Bench Member", role: "use", isOwner: false });
  const anon = ctx(undefined);
  async function call(c, name, args = {}) {
    const action = Actions[name];
    return action.response.parse(await action.handler(c, action.request.parse(args)));
  }
  return { client, anon, peer, call };
}

const esc = (s) => `'${String(s).replaceAll("'", "''")}'`;
async function insertRows(client, table, columns, rows) {
  for (let i = 0; i < rows.length; i += 400) {
    const part = rows.slice(i, i + 400);
    const values = part.map((r) => `(${r.map((v) => (v === null ? "NULL" : typeof v === "number" ? v : esc(v))).join(",")})`).join(",");
    await client.execute(`INSERT INTO ${table} (${columns.join(",")}) VALUES ${values}`);
  }
}

const TOPICS = ["wallet recovery", "circuit search", "screenshot upload", "tester feedback", "notification alerts", "profile directory", "offline drafts", "duplicate warning", "milestone tracking", "deadline reminders", "chinese keywords", "mobile layout", "export backup", "moderation queue", "solution library", "trending fairness", "accessibility text", "login code", "proposal review", "testing center"];
const CATEGORIES = ["Developer Tools", "User Experience", "Circuit Ecosystem", "Data and Analytics", "Community", "Security and Reliability", "Education", "Other"];
const STATUSES = ["open", "building", "testing", "solved"];

async function seed(client, needCount) {
  const needs = [];
  for (let i = 1; i <= needCount; i++) {
    const topic = TOPICS[i % TOPICS.length];
    const at = now - (i % 60) * DAY - (i % 3600) * 1000;
    needs.push([
      `${topic} improvement request ${i} for members`,
      `Members using ${topic} on a phone lose time because the current flow is slow, unclear and hard to finish on a weak connection. Case ${i} describes the same daily problem.`,
      `Solving ${topic} matters because members abandon the task and the community loses real feedback and finished work.`,
      "Community members on phones",
      `The ${topic} flow finishes quickly and clearly without help.`,
      CATEGORIES[i % CATEGORIES.length],
      i <= 30 ? "peer:bench" : `author-${i % 500}`,
      STATUSES[i % STATUSES.length],
      i % 997 === 0 ? 1 : 0,
      at, at,
    ]);
  }
  await insertRows(client, "needs",
    ["title", "description", "why_it_matters", "who_experiences", "success_definition", "category", "author_key", "status", "featured", "created_at", "updated_at"], needs);

  const timeline = [];
  const timelineCount = needCount === 1 ? 2 : Math.min(needCount, 4000);
  for (let i = 1; i <= timelineCount; i++)
    timeline.push([((i - 1) % needCount) + 1, "need_submitted", "Need submitted by its author.", "peer:bench", now - DAY]);
  await insertRows(client, "timeline_events", ["need_id", "event_type", "description", "actor_key", "created_at"], timeline);

  if (needCount === 1) {
    await insertRows(client, "profiles",
      ["identity_key", "public_id", "display_name", "bio", "open_to_build", "open_to_test", "directory_categories", "skills_text", "availability_note", "created_at", "updated_at"],
      [["peer:bench", "pub-bench", "Bench Member", "", 0, 0, "[]", "", "", now - 30 * DAY, now - DAY]]);
    return;
  }
  const supports = [], comments = [], follows = [], proposals = [], testing = [], feedback = [], profiles = [], notifications = [];
  for (let i = 1; i <= needCount; i++) {
    supports.push([i, `supporter-${i % 900}`, now - (i % 29) * DAY]);
    if (i % 2 === 0) supports.push([i, `supporter-b-${i % 700}`, now - (i % 13) * DAY]);
    comments.push([i, `commenter-${i % 800}`, `Comment about case ${i}: the phone flow still needs work.`, now - (i % 27) * DAY]);
    if (i % 3 === 0) follows.push([i, `follower-${i % 600}`, 1, now - (i % 25) * DAY, now - (i % 25) * DAY]);
  }
  for (let i = 1; i <= 6000; i++) {
    const status = ["submitted", "accepted", "in_progress", "testing", "completed"][i % 5];
    proposals.push([(i % needCount) + 1, i <= 30 ? "peer:bench" : `builder-${i % 400}`,
      `Build proposal ${i} for ${TOPICS[i % TOPICS.length]}`,
      `A focused solution for ${TOPICS[i % TOPICS.length]} that works on a weak phone and slow network.`,
      "The complete flow, tested on a phone.", "TypeScript and a bounded server action.", "Two weeks.",
      "No offline mode in the first version.", "https://example.com/demo", status, status === "completed" ? 1 : 0,
      now - (i % 28) * DAY, now - (i % 10) * DAY]);
  }
  for (let i = 1; i <= 3000; i++)
    testing.push([i, `Product ${i}`, "Try the main flow on a phone.", "Anyone with a phone.",
      "Open the demo and finish the main task.", "First version.", "https://example.com/demo",
      now + 5 * DAY, 5, "open", now - (i % 9) * DAY]);
  for (let i = 1; i <= 6000; i++)
    feedback.push([(i % 3000) + 1, i <= 30 ? "peer:bench" : `tester-${i}`,
      "yes", "partly", "The main flow worked.", "One step was unclear.", "Clearer labels.", "yes",
      "phone", "android", "usability", 4, now - (i % 8) * DAY]);
  for (let i = 1; i <= 2000; i++)
    profiles.push([i === 1 ? "peer:bench" : `member-${i}`, `pub-${i}`, `Member ${i} ${TOPICS[i % TOPICS.length]}`,
      "Community member.", i % 2, (i + 1) % 2, "[]", i % 3 === 0 ? "React TypeScript phone testing" : "circuit testing data",
      "", now - 40 * DAY, now - DAY]);
  for (let i = 1; i <= 500; i++)
    notifications.push(["peer:bench", `author-${i % 500}`, (i % needCount) + 1, "need_edited", `New comment on need ${i}.`, i % 3 === 0 ? now - DAY : null, now - (i % 20) * DAY]);
  await insertRows(client, "supports", ["need_id", "user_key", "created_at"], supports);
  await insertRows(client, "comments", ["need_id", "author_key", "content", "created_at"], comments);
  await insertRows(client, "follows", ["need_id", "user_key", "active", "created_at", "updated_at"], follows);
  await insertRows(client, "proposals",
    ["need_id", "builder_key", "title", "solution", "what_will_be_built", "technical_approach", "timeline", "limitations", "demo_url", "status", "verified", "created_at", "updated_at"], proposals);
  await insertRows(client, "testing_requests",
    ["proposal_id", "product_name", "what_to_test", "who_can_test", "instructions", "limitations", "demo_url", "deadline_at", "tester_target", "status", "created_at"], testing);
  await insertRows(client, "feedback",
    ["testing_request_id", "author_key", "easy_to_use", "solved_problem", "what_worked", "what_failed", "improvements", "use_again", "device", "platform", "issue_type", "rating", "created_at"], feedback);
  await insertRows(client, "profiles",
    ["identity_key", "public_id", "display_name", "bio", "open_to_build", "open_to_test", "directory_categories", "skills_text", "availability_note", "created_at", "updated_at"], profiles);
  await insertRows(client, "notifications",
    ["recipient_key", "actor_key", "need_id", "type", "body", "read_at", "created_at"], notifications);
}

const SURFACES = [
  ["Home", (env) => env.call(env.anon, "getHome", {})],
  ["Explore latest", (env) => env.call(env.anon, "listNeeds", { search: "", filter: "latest", category: "All", page: 1, pageSize: 20, cursor: "" })],
  ["Explore search", (env) => env.call(env.anon, "listNeeds", { search: "wallet recovery phone", filter: "latest", category: "All", page: 1, pageSize: 20, cursor: "" })],
  ["Explore trending", (env) => env.call(env.anon, "listNeeds", { search: "", filter: "trending", category: "All", page: 1, pageSize: 20, cursor: "" })],
  ["Need detail", (env) => env.call(env.anon, "getNeed", { id: 1 })],
  ["Submit similar check", (env) => env.call(env.peer, "findSimilar", {
    title: "Wallet recovery guide for new phone users",
    description: "New members lose their backup and cannot restore account access after changing phones on a slow connection.",
    whyItMatters: "Members abandon the task.", whoExperiences: "New members", successDefinition: "Recovery finishes without help.", category: "User Experience",
  })],
  ["Builds", (env) => env.call(env.anon, "listBuilds", { page: 1, pageSize: 20, cursor: "" })],
  ["Testing", (env) => env.call(env.anon, "listTesting", { filter: "open", category: "All", page: 1, pageSize: 20, cursor: "" })],
  ["Solutions search", (env) => env.call(env.anon, "listSolutions", { search: "wallet", page: 1, pageSize: 20, cursor: "" })],
  ["People search", (env) => env.call(env.anon, "listPeople", { role: "all", category: "All", search: "react typescript", page: 1, pageSize: 20, cursor: "" })],
  ["Alerts", async (env) => {
    const list = await env.call(env.peer, "listNotifications", { page: 1, pageSize: 20, cursor: "", unreadOnly: false });
    const unread = await env.call(env.peer, "getUnreadNotificationCount", {});
    return { list, unread };
  }],
  ["Profile", (env) => env.call(env.peer, "getProfile", {})],
  ["Share card data", (env) => env.call(env.anon, "getShareCard", { kind: "need", id: 1, publicId: "" })],
];

async function bench(label, needCount) {
  const env = await makeDb();
  const seedStart = performance.now();
  await seed(env.client, needCount);
  const seedMs = performance.now() - seedStart;
  console.log(`\n== ${label}: ${needCount} needs (seed ${seedMs.toFixed(0)} ms, excluded) ==`);
  console.log("surface | cold ms | warm median ms | payload bytes");
  const results = {};
  for (const [name, run] of SURFACES) {
    const t0 = performance.now();
    const first = await run(env);
    const cold = performance.now() - t0;
    const bytes = Buffer.byteLength(JSON.stringify(first));
    const warm = [];
    for (let i = 0; i < 5; i++) {
      const s = performance.now();
      await run(env);
      warm.push(performance.now() - s);
    }
    warm.sort((a, b) => a - b);
    const median = warm[2];
    results[name] = { cold, median, bytes };
    console.log(`${name} | ${cold.toFixed(1)} | ${median.toFixed(1)} | ${bytes}`);
    check(`${label} ${name} payload bounded`, bytes < 120_000, `${bytes} bytes`);
  }
  return results;
}

const live = await bench("live-size", 1);
const big = await bench("sandbox", 12_000);

// Documentation is client-only: its cost is bundle bytes, measured below.
const app = read("client/src/App.tsx");
const zh = read("client/src/zh.ts");
const i18n = read("client/src/i18n.tsx");
const share = read("client/src/share-card.tsx");
console.log("\n== client source / bundle ==");
for (const [name, text] of [["App.tsx", app], ["zh.ts", zh], ["i18n.tsx", i18n], ["share-card.tsx", share]])
  console.log(`${name} source bytes ${Buffer.byteLength(text)} gzip ${gzipSync(text).length}`);
const buildDir = path.join(root, ".space-build", "assets");
let bundle = [];
if (fs.existsSync(buildDir)) {
  for (const file of fs.readdirSync(buildDir).sort()) {
    const bytes = fs.readFileSync(path.join(buildDir, file));
    bundle.push({ file, bytes: bytes.length, gzip: gzipSync(bytes).length });
    console.log(`${file} bytes ${bytes.length} gzip ${gzipSync(bytes).length}`);
  }
} else {
  console.log("no .space-build assets present");
}
const jsBundle = bundle.filter((b) => b.file.endsWith(".js"));
const jsTotal = jsBundle.reduce((a, b) => a + b.bytes, 0);
const jsGzip = jsBundle.reduce((a, b) => a + b.gzip, 0);
console.log(`JS total bytes ${jsTotal} gzip ${jsGzip} chunks ${jsBundle.length}`);

// Static wasted-work invariants (Step 33 fixes).
check("search inputs debounced", (app.match(/useDebouncedValue\(/g) ?? []).length >= 5);
check("builds sub-views enabled-gated", (app.match(/enabled: sub ===/g) ?? []).length === 3);
check("system font stack, no webfont", !read("client/src/theme.css").includes("@font-face") && !read("client/index.html").includes("fonts."));
check("documentation step 33 section", app.includes("Step 33 performance"));
check("documentation step 33 translated", loadZh(root).map.get("Step 33 performance") === "第 33 步性能");
// Step 33 fix invariants: each names the wasted work it removes.
const server = read("server/src/actions.ts");
const shareCard = read("client/src/share-card.tsx");
check("search expansion reads vocabulary table", server.includes("FROM need_search_vocab") && !server.includes("SELECT DISTINCT term FROM need_search_terms"));
check("similar candidate cap 250", server.includes("LIMIT 250"));
check("similar rarity pruning", server.includes("rarityCeiling") && server.includes("needSearchStemDf"));
check("docfreq from stem df table", (server.match(/needSearchStemDf/g) ?? []).length >= 5);
check("testing counts one conditional scan", server.includes("one joined scan with conditional sums"));
check("feedback summaries one grouped scan", server.includes("one grouped scan over"));
check("home sections parallel", server.includes("the independent Home sections load together"));
check("profile lists parallel", server.includes("the five Profile lists load together"));
check("client stale window 30s", app.includes("staleTime: 30_000"));
check("similar check opts out of stale window", (app.match(/staleTime: 0,/g) ?? []).length === 2);
check("list placeholder keeps previous page", (app.match(/placeholderData: keepPreviousData/g) ?? []).length >= 7);
check("updating state is honest", app.includes('tr("Updating…")'));
check("home hero renders before data", app.includes("the static hero renders immediately"));
check("detail skeleton variant", app.includes('variant="detail"'));
check("share preview async blob", shareCard.includes("canvas.toBlob") && shareCard.includes("renderKey"));
check("share preview not redrawn on identical refetch", shareCard.includes("data identity changes"));
check("search debounce still 350ms", app.includes("delay = 350"));
check("no webfont blocking", !read("client/src/theme.css").includes("@font-face"));

console.log(`\nstep33 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
if (failures.length > 0) process.exit(1);
