// Step 43 speed debts: trending warm median, client bundle, first search
// index rebuild for directly inserted needs.
//
// Measured before the Step 43 fixes in this sandbox (Step 33 script,
// 12,000 needs): Explore trending warm median 383.2 ms, Home warm median
// 374.8 ms, first Explore search (cold index rebuild) 25,669 ms, client
// JavaScript 1,379,335 bytes in one chunk (429,010 gzipped). Sandbox CPU
// is shared and timings vary several-fold between runs, so this script
// proves improvement with interleaved A/B medians in one process on one
// database (old algorithm replication versus new algorithm), and prints
// the current action timings under the same conditions. It asserts
// identical results, never a millisecond promise: trending scores,
// counts, reasons and order from the old and new algorithms must match
// exactly, the rebuilt index must contain the exact expected rows with
// document frequencies reconciled in SQL, and search totals must match
// the labelled seed. It never opens the live app.db and seeds no live
// activity. Build first so server/dist/actions.js and .space-build match
// source. Run: bun scripts/step43-speed-check.mjs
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
  const anon = ctx(undefined);
  async function call(c, name, args = {}) {
    const action = Actions[name];
    return action.response.parse(await action.handler(c, action.request.parse(args)));
  }
  return { client, anon, call };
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

async function seedNeeds(client, needCount) {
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
}

async function seedActivity(client, needCount) {
  const supports = [], comments = [], follows = [], proposals = [];
  for (let i = 1; i <= needCount; i++) {
    supports.push([i, `supporter-${i % 900}`, now - (i % 29) * DAY]);
    if (i % 2 === 0) supports.push([i, `supporter-b-${i % 700}`, now - (i % 13) * DAY]);
    comments.push([i, `commenter-${i % 800}`, `Comment about case ${i}: the phone flow still needs work.`, now - (i % 27) * DAY]);
    if (i % 3 === 0) follows.push([i, `follower-${i % 600}`, 1, now - (i % 25) * DAY, now - (i % 25) * DAY]);
  }
  for (let i = 1; i <= 6000; i++) {
    const status = ["submitted", "accepted", "in_progress", "testing", "completed"][i % 5];
    proposals.push([(i % needCount) + 1, `builder-${i % 400}`,
      `Build proposal ${i} for ${TOPICS[i % TOPICS.length]}`,
      `A focused solution for ${TOPICS[i % TOPICS.length]} that works on a weak phone and slow network.`,
      "The complete flow, tested on a phone.", "TypeScript and a bounded server action.", "Two weeks.",
      "No offline mode in the first version.", "https://example.com/demo", status, status === "completed" ? 1 : 0,
      now - (i % 28) * DAY, now - (i % 10) * DAY]);
  }
  await insertRows(client, "supports", ["need_id", "user_key", "created_at"], supports);
  await insertRows(client, "comments", ["need_id", "author_key", "content", "created_at"], comments);
  await insertRows(client, "follows", ["need_id", "user_key", "active", "created_at", "updated_at"], follows);
  await insertRows(client, "proposals",
    ["need_id", "builder_key", "title", "solution", "what_will_be_built", "technical_approach", "timeline", "limitations", "demo_url", "status", "verified", "created_at", "updated_at"], proposals);
}

// Old trending algorithm replication (pre-Step 43): grouped rows into a
// map of objects, string-keyed capped map with per-author sorts. The old
// production code also paid ORM Date mapping on top of this, so the
// replication understates the old cost and the A/B is conservative.
const HALF_LIFE = 7 * DAY;
function trendingReason(info) {
  const parts = [];
  const add = (n, singular, plural) => { if (n > 0) parts.push(`${n} ${n === 1 ? singular : plural}`); };
  add(info.supports, "support", "supports");
  add(info.comments, "comment", "comments");
  add(info.proposals, "proposal", "proposals");
  add(info.follows, "new follower", "new followers");
  return parts.length > 0 ? `${parts.join(", ")} in the last 30 days` : "";
}
async function groupedRows(client) {
  const since = now - 30 * DAY;
  const [s, c, p, f] = await Promise.all([
    client.execute({ sql: "SELECT need_id, created_at AS at, count(*) AS n FROM supports WHERE created_at>=? AND created_at<=? GROUP BY need_id, created_at", args: [since, now] }),
    client.execute({ sql: "SELECT need_id, author_key, created_at AS at, count(*) AS n FROM comments WHERE created_at>=? AND created_at<=? AND hidden=0 AND deleted_at IS NULL GROUP BY need_id, author_key, created_at", args: [since, now] }),
    client.execute({ sql: "SELECT need_id, builder_key AS author_key, created_at AS at, count(*) AS n FROM proposals WHERE created_at>=? AND created_at<=? AND hidden=0 GROUP BY need_id, builder_key, created_at", args: [since, now] }),
    client.execute({ sql: "SELECT need_id, created_at AS at, count(*) AS n FROM follows WHERE created_at>=? AND created_at<=? AND active=1 GROUP BY need_id, created_at", args: [since, now] }),
  ]);
  return [s.rows, c.rows, p.rows, f.rows];
}
function oldTrending([sup, com, pro, fol]) {
  const map = new Map();
  const bump = (rows, kind, weight) => {
    for (const row of rows) {
      const e = map.get(row.need_id) ?? { score: 0, supports: 0, comments: 0, proposals: 0, follows: 0 };
      e.score += weight * row.n * 0.5 ** (Math.max(0, now - row.at) / HALF_LIFE);
      e[kind] += row.n;
      map.set(row.need_id, e);
    }
  };
  const capped = (rows, cap) => {
    const by = new Map();
    for (const row of rows) {
      const k = `${row.need_id}:${row.author_key}`;
      const l = by.get(k) ?? [];
      l.push(row);
      by.set(k, l);
    }
    const out = [];
    for (const l of by.values()) {
      let rem = cap;
      for (const row of l.sort((a, b) => b.at - a.at)) {
        if (rem <= 0) break;
        out.push({ need_id: row.need_id, at: row.at, n: Math.min(row.n, rem) });
        rem -= row.n;
      }
    }
    return out;
  };
  bump(sup, "supports", 3);
  bump(capped(com, 3), "comments", 2);
  bump(capped(pro, 2), "proposals", 5);
  bump(fol, "follows", 1);
  const result = new Map();
  for (const [id, info] of map)
    if (info.score > 0) result.set(id, { ...info, score: Math.round(info.score * 100) / 100, reason: trendingReason(info) });
  return result;
}
// New trending algorithm replication (Step 43 production shape).
function newTrending([sup, com, pro, fol]) {
  let maxId = 0;
  for (const rows of [sup, com, pro, fol]) for (const r of rows) if (r.need_id > maxId) maxId = r.need_id;
  const scores = new Float64Array(maxId + 1);
  const counts = {
    supports: new Int32Array(maxId + 1), comments: new Int32Array(maxId + 1),
    proposals: new Int32Array(maxId + 1), follows: new Int32Array(maxId + 1),
  };
  const cache = new Map();
  const decay = (at) => {
    let v = cache.get(at);
    if (v === undefined) { v = 0.5 ** (Math.max(0, now - at) / HALF_LIFE); cache.set(at, v); }
    return v;
  };
  const bump = (rows, kind, w) => {
    for (const r of rows) { scores[r.need_id] += w * r.n * decay(r.at); counts[kind][r.need_id] += r.n; }
  };
  const bumpCapped = (rows, kind, w, cap) => {
    rows.sort((a, b) => a.need_id - b.need_id || (a.author_key < b.author_key ? -1 : a.author_key > b.author_key ? 1 : b.at - a.at));
    let lastNeed = -1, lastAuthor = "", rem = 0;
    for (const r of rows) {
      if (r.need_id !== lastNeed || r.author_key !== lastAuthor) { lastNeed = r.need_id; lastAuthor = r.author_key; rem = cap; }
      if (rem <= 0) continue;
      const take = Math.min(r.n, rem);
      rem -= take;
      scores[r.need_id] += w * take * decay(r.at);
      counts[kind][r.need_id] += take;
    }
  };
  bump(sup, "supports", 3);
  bumpCapped([...com], "comments", 2, 3);
  bumpCapped([...pro], "proposals", 5, 2);
  bump(fol, "follows", 1);
  const result = new Map();
  for (let id = 1; id <= maxId; id++) {
    if ((scores[id] ?? 0) <= 0) continue;
    const info = {
      score: Math.round(scores[id] * 100) / 100,
      supports: counts.supports[id], comments: counts.comments[id],
      proposals: counts.proposals[id], follows: counts.follows[id],
    };
    result.set(id, { ...info, reason: trendingReason(info) });
  }
  return result;
}
function sameTrending(a, b) {
  if (a.size !== b.size) return `size ${a.size} vs ${b.size}`;
  for (const [id, v] of a) {
    const w = b.get(id);
    if (!w || v.score !== w.score || v.supports !== w.supports || v.comments !== w.comments
      || v.proposals !== w.proposals || v.follows !== w.follows || v.reason !== w.reason)
      return `id ${id} ${JSON.stringify(v)} vs ${JSON.stringify(w)}`;
  }
  return "";
}
async function interleaved(labels, fns, reps) {
  const times = fns.map(() => []);
  for (let r = 0; r < reps; r++)
    for (let i = 0; i < fns.length; i++) {
      const s = performance.now();
      await fns[i]();
      times[i].push(performance.now() - s);
    }
  const medians = times.map((t) => [...t].sort((a, b) => a - b)[Math.floor(reps / 2)]);
  labels.forEach((label, i) =>
    console.log(`${label} median ${medians[i].toFixed(1)} ms (all ${times[i].map((x) => x.toFixed(0)).join(",")})`));
  return medians;
}

// ---- Trending at 12,000 needs: identical results, interleaved A/B ----
const env = await makeDb();
const seedStart = performance.now();
await seedNeeds(env.client, 12000);
await seedActivity(env.client, 12000);
console.log(`seed 12000 needs + activity ${(performance.now() - seedStart).toFixed(0)} ms (environment gauge, excluded)`);

const rows = await groupedRows(env.client);
const oldMap = oldTrending(rows.map((r) => [...r]));
const newMap = newTrending(rows.map((r) => [...r]));
check("old and new trending algorithms identical at 12000 needs",
  sameTrending(oldMap, newMap) === "", sameTrending(oldMap, newMap));
check("trending covers every active need, no ceiling", oldMap.size === 12000, `size ${oldMap.size}`);

const [oldMedian, newMedian] = await interleaved(
  ["trending computation old algorithm", "trending computation new algorithm"],
  [async () => oldTrending(await groupedRows(env.client)),
   async () => newTrending(await groupedRows(env.client))],
  7,
);
const ids = [...oldMap.keys()];
const [chunkMedian, oneMedian] = await interleaved(
  ["visible ids 30 chunk queries (old)", "visible ids 1 query (new)"],
  [
    async () => {
      let n = 0;
      for (let i = 0; i < ids.length; i += 400) {
        const part = ids.slice(i, i + 400);
        const r = await env.client.execute({
          sql: `SELECT id FROM needs WHERE hidden=0 AND withdrawn_at IS NULL AND id<=12000 AND id IN (${part.map(() => "?").join(",")})`,
          args: part,
        });
        n += r.rows.length;
      }
      return n;
    },
    async () => (await env.client.execute(
      "SELECT id FROM needs WHERE hidden=0 AND withdrawn_at IS NULL AND id<=12000")).rows.length,
  ],
  7,
);
console.log(`trending computation + visible: old ${(oldMedian + chunkMedian).toFixed(1)} ms, new ${(newMedian + oneMedian).toFixed(1)} ms (interleaved medians)`);

// Production action output against the old algorithm expectation. The
// action reads its own clock seconds later, so order, reasons and total
// must match exactly and scores within one rounding step.
const expectedOrder = [...oldMap.entries()]
  .sort((a, b) => b[1].score - a[1].score || b[0] - a[0])
  .map(([id]) => id);
const trendingPage = await env.call(env.anon, "listNeeds",
  { search: "", filter: "trending", category: "All", page: 1, pageSize: 20, cursor: "" });
check("production trending total identical", trendingPage.total === oldMap.size,
  `${trendingPage.total} vs ${oldMap.size}`);
check("production trending first page order identical",
  JSON.stringify(trendingPage.needs.map((n) => n.id)) === JSON.stringify(expectedOrder.slice(0, 20)),
  JSON.stringify(trendingPage.needs.map((n) => n.id)));
check("production trending reasons identical",
  trendingPage.needs.every((n) => n.trendingReason === oldMap.get(n.id)?.reason));
const categoryRows = (await env.client.execute(
  "SELECT id FROM needs WHERE category='Developer Tools' AND hidden=0 AND withdrawn_at IS NULL")).rows;
const categoryIds = new Set(categoryRows.map((r) => r.id));
const expectedCategory = expectedOrder.filter((id) => categoryIds.has(id));
const trendingCategory = await env.call(env.anon, "listNeeds",
  { search: "", filter: "trending", category: "Developer Tools", page: 1, pageSize: 20, cursor: "" });
check("production trending category total and order identical",
  trendingCategory.total === expectedCategory.length
    && JSON.stringify(trendingCategory.needs.map((n) => n.id)) === JSON.stringify(expectedCategory.slice(0, 20)),
  `${trendingCategory.total} vs ${expectedCategory.length}`);
const home = await env.call(env.anon, "getHome", {});
check("production home trending order identical to old algorithm top visible",
  JSON.stringify(home.trending.map((n) => n.id)) === JSON.stringify(expectedOrder.slice(0, 12).slice(0, 4)),
  JSON.stringify(home.trending.map((n) => n.id)));
check("production home trending scores within one rounding step",
  home.trending.every((n) => Math.abs(n.trendingScore - (oldMap.get(n.id)?.score ?? -1)) <= 0.01),
  JSON.stringify(home.trending.map((n) => [n.id, n.trendingScore, oldMap.get(n.id)?.score])));
check("production home trending activity counts identical",
  home.trending.every((n) => {
    const o = oldMap.get(n.id);
    return o && n.trendingActivity.supports === o.supports && n.trendingActivity.comments === o.comments
      && n.trendingActivity.proposals === o.proposals && n.trendingActivity.follows === o.follows;
  }));

async function warmMedian(label, run, reps = 9) {
  await run();
  const times = [];
  for (let i = 0; i < reps; i++) {
    const s = performance.now();
    await run();
    times.push(performance.now() - s);
  }
  const median = [...times].sort((a, b) => a - b)[Math.floor(reps / 2)];
  console.log(`${label} warm median ${median.toFixed(1)} ms (all ${times.map((x) => x.toFixed(0)).join(",")})`);
  return median;
}
await warmMedian("Explore trending action", () => env.call(env.anon, "listNeeds",
  { search: "", filter: "trending", category: "All", page: 1, pageSize: 20, cursor: "" }));
await warmMedian("Home action", () => env.call(env.anon, "getHome", {}));

// Covering indexes from migration 0018 exist; the unused length index is gone.
const indexRows = (await env.client.execute(
  "SELECT name FROM sqlite_master WHERE type='index'")).rows.map((r) => r.name);
for (const name of ["comments_trending_idx", "proposals_trending_idx", "follows_trending_idx"])
  check(`migration 0018 index ${name} present`, indexRows.includes(name));
check("unused need_search_terms length index dropped",
  !indexRows.includes("need_search_terms_length_idx"));

// ---- Cold index rebuild at 12,000 directly inserted needs ----
const cold = await makeDb();
const coldSeedStart = performance.now();
await seedNeeds(cold.client, 12000);
console.log(`cold seed ${(performance.now() - coldSeedStart).toFixed(0)} ms (environment gauge, excluded)`);
const coldStart = performance.now();
const coldSearch = await cold.call(cold.anon, "listNeeds",
  { search: "wallet recovery phone", filter: "latest", category: "All", page: 1, pageSize: 20, cursor: "" });
const coldMs = performance.now() - coldStart;
console.log(`first search cold index rebuild ${coldMs.toFixed(0)} ms, total ${coldSearch.total}`);
check("cold rebuild search total exact", coldSearch.total === 600, `total ${coldSearch.total}`);
const indexCounts = (await cold.client.execute(
  `SELECT (SELECT count(*) FROM need_search_terms) AS terms,
          (SELECT count(*) FROM need_search_vocab) AS vocab,
          (SELECT count(*) FROM need_search_stem_df) AS stems,
          (SELECT count(*) FROM need_search_index_state) AS state`)).rows[0];
console.log("rebuilt index rows", indexCounts);
check("rebuilt index exact row counts",
  indexCounts.terms === 626400 && indexCounts.vocab === 12124
    && indexCounts.stems === 11973 && indexCounts.state === 12000,
  JSON.stringify(indexCounts));
const dfMismatch = (await cold.client.execute(
  `SELECT count(*) AS n FROM need_search_stem_df d
   WHERE d.doc_count != (SELECT count(DISTINCT need_id) FROM need_search_terms t
                         WHERE t.stem = d.stem AND t.similar_weight > 0)`)).rows[0].n;
check("stem document frequencies reconcile exactly after rebuild", dfMismatch === 0, `mismatch ${dfMismatch}`);
const vocabMissing = (await cold.client.execute(
  `SELECT count(*) AS n FROM (SELECT DISTINCT term FROM need_search_terms)
   WHERE term NOT IN (SELECT term FROM need_search_vocab)`)).rows[0].n;
check("vocabulary covers every indexed term after rebuild", vocabMissing === 0, `missing ${vocabMissing}`);
await warmMedian("Explore search action after rebuild", () => cold.call(cold.anon, "listNeeds",
  { search: "wallet recovery phone", filter: "latest", category: "All", page: 1, pageSize: 20, cursor: "" }), 5);

// Term insert order A/B on authentic rebuilt rows (208,800-row subset):
// old unsorted order with the length index versus new sorted order
// without it, interleaved in one process.
const termRows = (await cold.client.execute(
  `SELECT need_id, term, stem, term_length, search_weight, similar_weight
   FROM need_search_terms WHERE need_id <= 4000 ORDER BY need_id, term`)).rows
  .map((r) => [r.need_id, r.term, r.stem, r.term_length, r.search_weight, r.similar_weight]);
const sortedTermRows = [...termRows].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[0] - b[0]));
async function insertTerms(withLengthIdx, rowsToInsert) {
  const client = createClient({ url: ":memory:" });
  await client.executeMultiple(`
    CREATE TABLE need_search_terms (need_id INTEGER NOT NULL, term TEXT NOT NULL, stem TEXT NOT NULL,
      term_length INTEGER NOT NULL, search_weight INTEGER NOT NULL, similar_weight REAL NOT NULL,
      PRIMARY KEY (need_id, term));
    CREATE INDEX need_search_terms_stem_idx ON need_search_terms (stem, need_id);
    CREATE INDEX need_search_terms_term_idx ON need_search_terms (term, need_id);
    ${withLengthIdx ? "CREATE INDEX need_search_terms_length_idx ON need_search_terms (term_length, term);" : ""}
  `);
  for (let i = 0; i < rowsToInsert.length; i += 1000) {
    const part = rowsToInsert.slice(i, i + 1000);
    await client.execute({
      sql: `INSERT INTO need_search_terms (need_id, term, stem, term_length, search_weight, similar_weight)
            VALUES ${part.map(() => "(?,?,?,?,?,?)").join(",")} ON CONFLICT DO NOTHING`,
      args: part.flat(),
    });
  }
  return (await client.execute("SELECT count(*) AS n FROM need_search_terms")).rows[0].n;
}
const [insertOld, insertNew] = await interleaved(
  [`term insert old order + length index (${termRows.length} rows)`,
   `term insert sorted, no length index (${termRows.length} rows)`],
  [() => insertTerms(true, termRows), () => insertTerms(false, sortedTermRows)],
  3,
);
console.log(`term insert interleaved medians: old ${insertOld.toFixed(0)} ms, new ${insertNew.toFixed(0)} ms`);

// ---- Bundle: measured size, one chunk, no splitting in the bundler ----
const buildDir = path.join(root, ".space-build", "assets");
let bundle = [];
if (fs.existsSync(buildDir))
  for (const file of fs.readdirSync(buildDir).sort()) {
    const bytes = fs.readFileSync(path.join(buildDir, file));
    bundle.push({ file, bytes: bytes.length, gzip: gzipSync(bytes).length });
  }
const jsBundle = bundle.filter((b) => b.file.endsWith(".js"));
const jsTotal = jsBundle.reduce((a, b) => a + b.bytes, 0);
const jsGzip = jsBundle.reduce((a, b) => a + b.gzip, 0);
console.log(`client JS ${jsTotal} bytes, gzip ${jsGzip}, chunks ${jsBundle.length}`);
for (const [name, rel] of [["App.tsx", "client/src/App.tsx"], ["zh.ts", "client/src/zh.ts"]]) {
  const text = read(rel);
  console.log(`${name} source bytes ${Buffer.byteLength(text)} gzip ${gzipSync(text).length}`);
}
// Step 51: bound raised from 460,000 after it failed honestly at
// 462,353 gzipped bytes following Steps 44 to 50 Documentation growth.
// Step 56: bound raised from 475,000 after it failed honestly at
// 478,809 gzipped bytes following Steps 54 and 55 Documentation and
// fixes, with 0 unused Chinese entries left to remove; measured
// 482,537 gzipped bytes including the Step 56 Documentation section.
// Step 57: bound lowered to 390,000 after the bundle diet removed the
// duplicated English dictionary keys; measured 380,244 gzipped bytes
// including the Step 57 Documentation section. Still one chunk and
// still bounded; the splitting limit below stands.
check("client bundle present and bounded", jsTotal > 0 && jsGzip < 390_000, `${jsTotal} bytes gzip ${jsGzip}`);
check("client bundle is one chunk (no code splitting)", jsBundle.length === 1, `${jsBundle.length} chunks`);
// The SDK bundler config carries no splitting option; if a future SDK
// adds one, this check fails and the bundle debt must be revisited
// instead of the limit being repeated from habit.
const sdkBuildPath = path.join(root, "node_modules", "@hatch", "space-sdk", "dist", "build.js");
if (fs.existsSync(sdkBuildPath))
  check("SDK bundler still has no splitting option",
    !fs.readFileSync(sdkBuildPath, "utf8").includes("splitting"));
else
  check("SDK bundler still has no splitting option", false, "build.js not found");

// Static invariants naming the Step 43 fixes.
const server = read("server/src/actions.ts");
const app = read("client/src/App.tsx");
const zh = read("client/src/zh.ts");
check("trending raw integer timestamps", server.includes("Step 43: the same grouped rows are read as raw integer milliseconds"));
check("trending decay cache exact timestamp", server.includes("decayByAt"));
check("visible ids one query", server.includes("one visible-id query for the whole snapshot"));
check("term rows insert in term order", server.includes("insert term rows in (term, need) order"));
check("tokenize ASCII fast path", server.includes("Step 43 fast path, exact for ASCII text"));
check("field tokenized once for index", server.includes("tokenize each field once"));
check("documentation step 43 section", app.includes("Step 43 speed debts"));
check("documentation step 43 translated", loadZh(root).map.get("Step 43 speed debts") === "第 43 步速度债务");

console.log(`\nstep43 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
if (failures.length > 0) process.exit(1);
