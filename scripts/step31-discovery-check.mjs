// Step 31 discovery quality: labelled sandbox corpus.
//
// Seeds 24 labelled needs (confusable pairs included), opt-in People
// profiles and trending activity into an isolated in-memory database from
// the shipped migrations, then measures search precision at 5, recall and
// top-1 accuracy against human relevance labels, duplicate detection
// false positives and false negatives, trending fairness and decay, and
// People skill search. It never opens the live app.db and seeds no live
// activity. Build first so server/dist/actions.js matches the source.
// Run: bun scripts/step31-discovery-check.mjs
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
const anon = ctx(undefined);
let actionCalls = 0;
async function call(c, name, args = {}) {
  actionCalls++;
  const action = Actions[name];
  return action.response.parse(await action.handler(c, action.request.parse(args)));
}
async function sql(sqlText, args = []) {
  return (await client.execute({ sql: sqlText, args })).rows;
}

// Labelled corpus: id is the insertion order. Confusable pairs share a
// head word but solve different problems (1/15 wallet, 2/16 notifications,
// 3/17 circuit, 4/18 screenshot).
const corpus = [
  ["Wallet recovery guide for new users", "New members lose their seed phrase backup and cannot restore account access after changing phones.", "User Experience"],
  ["Push notifications for proposal updates", "Builders and authors miss replies because no alert arrives when a proposal changes status.", "User Experience"],
  ["Circuit search with Chinese keywords", "Chinese speaking members cannot find circuits because search only understands English words. 中文搜索电路关键词应该可用。", "Circuit Ecosystem"],
  ["Mobile screenshot upload compression", "Phone screenshots are huge and uploads fail on slow connections before the form saves.", "User Experience"],
  ["Duplicate need detection warning", "Members submit the same problem twice because nothing warns about similar existing needs.", "Developer Tools"],
  ["Tester feedback summary dashboard", "Builders cannot see rating averages or device breakdowns across tester feedback.", "Data and Analytics"],
  ["钱包恢复教程", "新用户丢失助记词备份后无法恢复账户，需要中文恢复指南。", "Education"],
  ["Language translation for need titles", "English titles stay unreadable for Chinese members and Chinese titles stay unreadable for English members.", "Education"],
  ["Offline draft saving on slow networks", "A dropped connection erases a long form because drafts only live in page memory.", "Security and Reliability"],
  ["Profile skill directory for builders", "Authors cannot find builders by skill such as typescript or react for a proposal.", "Community"],
  ["Trending needs fairness and decay", "One burst of activity keeps a need on top forever while older activity never decays.", "Data and Analytics"],
  ["Comment moderation queue for spam", "Spam comments and harassment reports wait with no queue for the owner to review.", "Community"],
  ["Export backup download for owner", "The owner cannot download csv or json records for a safe backup copy.", "Developer Tools"],
  ["Deadline reminders for testing requests", "Testers miss closing testing requests because no reminder arrives before the deadline.", "Community"],
  ["Wallet balance display in header", "Members cannot see their token balance amount without opening another page.", "User Experience"],
  ["Notification settings with quiet hours", "Alerts arrive at night because members cannot mute notifications or set quiet hours.", "User Experience"],
  ["Circuit diagram viewer zoom", "Inspecting gates and wires is hard because the diagram viewer cannot zoom.", "Circuit Ecosystem"],
  ["Screenshot evidence for completed solutions", "Builders attach proof images but completed solutions show no screenshot evidence.", "Developer Tools"],
  ["Search filters by category and status", "Exploring the board is slow because results cannot be refined by category or status.", "Developer Tools"],
  ["Account login with email code", "Members cannot sign in because the email verification code arrives late or never.", "Security and Reliability"],
  ["通知设置与免打扰", "夜间提醒打扰休息，用户需要免打扰时间和通知开关。", "User Experience"],
  ["Beginner onboarding guide first need", "New members do not know how to write their first need or where to start.", "Education"],
  ["Proposal milestone progress tracking", "Authors cannot follow builder progress because milestones have no timeline updates.", "Developer Tools"],
  ["Accessibility large text support", "Members with low vision need larger text, stronger contrast and screen reader labels.", "User Experience"],
];
for (let i = 0; i < corpus.length; i++) {
  const [title, description, category] = corpus[i];
  await client.execute({
    sql: `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 'corpus-author', 'open', ?, ?)`,
    args: [title, description, "This matters for members trying to finish real work.", "Community members", "The problem is solved when members can finish without help.", category, now - (corpus.length - i) * DAY, now - (corpus.length - i) * DAY],
  });
}

// Opt-in People profiles for skill search.
const people = [
  ["p-react", "pub-react", "Rina React", "React, TypeScript, circuit testing", 1, 0],
  ["p-python", "pub-python", "Paul Python", "Python data analysis and charts", 1, 1],
  ["p-jose", "pub-jose", "José Alvarez", "Mobile testing on Android phones", 0, 1],
  ["p-zh", "pub-zh", "小明", "数据分析与中文测试", 0, 1],
  ["p-hidden", "pub-hidden", "Hidden Hannah", "React secret skill", 0, 0],
];
for (const [key, pub, name, skills, build, test] of people) {
  await client.execute({
    sql: `INSERT INTO profiles (identity_key, public_id, display_name, bio, open_to_build, open_to_test, directory_categories, skills_text, availability_note, created_at, updated_at)
          VALUES (?, ?, ?, '', ?, ?, '[]', ?, '', ?, ?)`,
    args: [key, pub, name, build, test, skills, now - 30 * DAY, now - 30 * DAY],
  });
}

// Trending activity: need 11 gets 30 comments from ONE user today (burst),
// need 19 gets 5 supports from 5 users today, need 5 got 20 supports 29
// days ago (old burst), need 22 got 3 supports today, need 24 got 10
// supports 31 days ago (outside window).
for (let i = 0; i < 30; i++)
  await client.execute({ sql: `INSERT INTO comments (need_id, author_key, content, created_at) VALUES (11, 'burst-user', ?, ?)`, args: [`burst comment ${i}`, now - 60_000] });
for (let i = 0; i < 5; i++)
  await client.execute({ sql: `INSERT INTO supports (need_id, user_key, created_at) VALUES (19, ?, ?)`, args: [`supporter-${i}`, now - 60_000] });
for (let i = 0; i < 20; i++)
  await client.execute({ sql: `INSERT INTO supports (need_id, user_key, created_at) VALUES (5, ?, ?)`, args: [`old-supporter-${i}`, now - 29 * DAY] });
for (let i = 0; i < 3; i++)
  await client.execute({ sql: `INSERT INTO supports (need_id, user_key, created_at) VALUES (22, ?, ?)`, args: [`fresh-supporter-${i}`, now - 60_000] });
for (let i = 0; i < 10; i++)
  await client.execute({ sql: `INSERT INTO supports (need_id, user_key, created_at) VALUES (24, ?, ?)`, args: [`expired-supporter-${i}`, now - 31 * DAY] });
// Follow toggle refresh: one user follows need 13 long ago, toggles today.
await client.execute({
  sql: `INSERT INTO follows (need_id, user_key, active, created_at, updated_at) VALUES (13, 'toggle-user', 1, ?, ?)`,
  args: [now - 60 * DAY, now],
});

const search = (q, extra = {}) =>
  call(anon, "listNeeds", { search: q, filter: "latest", category: "All", page: 1, pageSize: 20, cursor: "", ...extra });

// Labelled queries: relevant ids are human judgement on the corpus above.
const queries = [
  { q: "wallet recovery", relevant: [1], top: 1 },
  { q: "how do i recover my wallet", relevant: [1], top: 1 },
  { q: "walet recovrey", relevant: [1], top: 1 },
  { q: "钱包恢复", relevant: [7], top: 7 },
  { q: "wallet 钱包", relevant: [1, 7, 15], top: null },
  { q: "notifications", relevant: [2, 16], top: null },
  { q: "push alerts proposal", relevant: [2], top: 2 },
  { q: "中文搜索", relevant: [3], top: 3 },
  { q: "screenshot upload", relevant: [4], top: 4 },
  { q: "circuit", relevant: [3, 17], top: null },
  { q: "login code", relevant: [20], top: 20 },
  { q: "sign in", relevant: [20], top: 20 },
  { q: "offline draft", relevant: [9], top: 9 },
  { q: "large text accessibility", relevant: [24], top: 24 },
  { q: "wallet%%recovery", relevant: [1], top: 1 },
  { q: "通知设置", relevant: [21], top: 21 },
  { q: "duplicate detection", relevant: [5], top: 5 },
  { q: "export backup csv", relevant: [13], top: 13 },
];
let precisionSum = 0, recallSum = 0, topHits = 0, topTotal = 0;
const queryReport = [];
for (const { q, relevant, top } of queries) {
  const result = await search(q);
  const ids = result.needs.map((n) => n.id);
  const rel = new Set(relevant);
  const p5 = ids.slice(0, 5).filter((id) => rel.has(id)).length / Math.max(1, Math.min(5, ids.length));
  const recall = ids.filter((id) => rel.has(id)).length / relevant.length;
  precisionSum += p5; recallSum += recall;
  if (top !== null) { topTotal++; if (ids[0] === top) topHits++; }
  queryReport.push({ q, ids: ids.slice(0, 5), relevant, p5: Math.round(p5 * 100) / 100, recall });
  check(`query "${q}" finds a relevant need in top 5`, ids.slice(0, 5).some((id) => rel.has(id)), `got ${ids.slice(0, 5)}`);
  if (top !== null) check(`query "${q}" top result is NEED-${top}`, ids[0] === top, `got ${ids.slice(0, 5)}`);
  check(`query "${q}" recall complete`, recall === 1, `got ${ids}`);
}
const metrics = {
  queries: queries.length,
  precisionAt5: Math.round((precisionSum / queries.length) * 1000) / 1000,
  recall: Math.round((recallSum / queries.length) * 1000) / 1000,
  top1: `${topHits}/${topTotal}`,
};

// Exact NEED code forms.
for (const q of ["NEED-0007", "need 7", "#7", "7", "NEED0007"]) {
  const result = await search(q);
  check(`code search "${q}" returns exactly NEED-0007 first`, result.needs[0]?.id === 7, `got ${result.needs.map((n) => n.id)}`);
}
// Wildcard and punctuation abuse matches nobody, never everybody.
for (const q of ["%", "_", "%_%", "the"]) {
  const result = await search(q);
  check(`abuse query "${q}" returns no needs`, result.total === 0, `total ${result.total}`);
  check(`abuse query "${q}" suggestions are real records only`,
    result.suggestions.categories.every((c) => c.count > 0) &&
    result.suggestions.needs.every((n) => n.id >= 1 && n.id <= corpus.length));
}
// Injection text is plain words: "drop" may match the word dropped, but
// the board is never dumped or damaged and search keeps working after.
const injection = await search("'; DROP TABLE needs; --");
check("injection query never dumps the board", injection.total < corpus.length, `total ${injection.total}`);
check("board intact after injection query", (await search("wallet recovery")).needs[0]?.id === 1);

// Category filter with search, and no-result recovery across a wrong category.
const inCategory = await search("wallet recovery", { category: "User Experience" });
check("search inside correct category finds NEED-0001", inCategory.needs[0]?.id === 1);
// Step 53 core-term expansion: Education honestly holds the Chinese
// wallet recovery tutorial, so an English search inside Education now
// finds that real sibling instead of reporting no result. It must
// still never invent NEED-0001 inside a category it is not in.
const siblingCategory = await search("wallet recovery", { category: "Education" });
check("search inside sibling category finds the real Chinese tutorial, not NEED-0001",
  siblingCategory.needs[0]?.id === 7 && !siblingCategory.needs.some((n) => n.id === 1),
  `got ${siblingCategory.needs.map((n) => n.id)}`);
const wrongCategory = await search("wallet recovery", { category: "Community" });
check("search inside wrong category does not invent NEED-0001 as a result",
  wrongCategory.total === 0 && !wrongCategory.needs.some((n) => n.id === 1));
check("wrong-category no-result recovery suggests the real NEED-0001 or its real category",
  wrongCategory.suggestions.needs.some((n) => n.id === 1) ||
  wrongCategory.suggestions.categories.some((c) => c.category === "User Experience" && c.count > 0),
  JSON.stringify(wrongCategory.suggestions));
// No-result recovery only from real records.
const noResult = await search("zzzzqqqq nonexistent");
check("no-result search returns zero", noResult.total === 0);
check("no-result suggestions only real categories and needs",
  noResult.suggestions.categories.length > 0 &&
  noResult.suggestions.categories.every((c) => c.count > 0) &&
  noResult.suggestions.needs.every((n) => n.id >= 1 && n.id <= corpus.length));

// Duplicate detection: reworded duplicates must surface, genuinely
// different needs sharing generic words must not be flagged.
const dupCases = [
  { name: "reworded wallet recovery duplicate", draft: { title: "Help users restore wallet access", description: "Members who changed phones lost their seed phrase and cannot recover the account.", category: "User Experience" }, expect: 1 },
  { name: "reworded login duplicate", draft: { title: "Email sign in verification arrives late", description: "The login code email is delayed so members cannot sign in to their account.", category: "Security and Reliability" }, expect: 20 },
  { name: "chinese wallet duplicate", draft: { title: "新用户钱包恢复帮助", description: "助记词丢失后无法恢复账户，需要恢复教程。", category: "Education" }, expect: 7 },
  { name: "different wallet problem is not NEED-0001", draft: { title: "Wallet balance chart history graph", description: "Show token balance history as a chart with daily amounts and price movement.", category: "Data and Analytics" }, forbid: 1 },
  { name: "different mobile circuit game is not flagged", draft: { title: "Mobile circuit game for beginners", description: "A playful phone game where beginners connect gates and wires to light a lamp.", category: "Education" }, forbidAll: [3, 4, 17] },
  { name: "different notification problem is not quiet hours", draft: { title: "Notification sound choices for alerts", description: "Members want to pick a custom sound tone for each alert type.", category: "User Experience" }, forbid: 16 },
];
let dupTp = 0, dupFn = 0, dupFp = 0;
const dupReport = [];
for (const c of dupCases) {
  const result = await call(anon, "findSimilar", {
    title: c.draft.title, description: c.draft.description,
    whyItMatters: "", whoExperiences: "", successDefinition: "",
    category: c.draft.category,
  });
  const ids = result.similar.map((n) => n.id);
  dupReport.push({ name: c.name, similar: result.similar.map((n) => ({ id: n.id, similarity: n.similarity })) });
  if (c.expect) {
    if (ids.includes(c.expect)) dupTp++; else dupFn++;
    check(`duplicate: ${c.name} surfaces NEED-${c.expect}`, ids.includes(c.expect), `got ${ids}`);
  }
  if (c.forbid) {
    if (ids.includes(c.forbid)) dupFp++;
    check(`duplicate: ${c.name} does not flag NEED-${c.forbid}`, !ids.includes(c.forbid), `got ${ids}`);
  }
  if (c.forbidAll) {
    dupFp += ids.filter((id) => c.forbidAll.includes(id)).length;
    check(`duplicate: ${c.name} flags none of ${c.forbidAll}`, !ids.some((id) => c.forbidAll.includes(id)), `got ${ids}`);
  }
}

// Related needs on a detail page: NEED-0001 related must not be junk.
const detail = await call(anon, "getNeed", { id: 1 });
check("related needs for NEED-0001 are real and exclude itself",
  detail.related.every((n) => n.id !== 1 && n.id >= 1 && n.id <= corpus.length),
  JSON.stringify(detail.related.map((n) => n.id)));

// Trending fairness and decay.
const home = await call(anon, "getHome");
const trendingList = await call(anon, "listNeeds", { search: "", filter: "trending", category: "All", page: 1, pageSize: 50, cursor: "" });
const trendingIds = trendingList.needs.map((n) => n.id);
const scoreOf = (id) => home.trending.find((n) => n.id === id)?.trendingScore ?? 0;
check("trending: 5 distinct supporters outrank one user's 30-comment burst",
  trendingIds.indexOf(19) !== -1 && trendingIds.indexOf(19) < trendingIds.indexOf(11),
  `order ${trendingIds} scores 19=${scoreOf(19)} 11=${scoreOf(11)}`);
check("trending: fresh 3 supports outrank 29-day-old burst of 20 (decay)",
  trendingIds.indexOf(22) !== -1 && trendingIds.indexOf(22) < trendingIds.indexOf(5), `order ${trendingIds}`);
check("trending: activity older than the window is absent", !trendingIds.includes(24));
check("trending: follow toggle refresh does not manufacture trending",
  !trendingIds.includes(13), `order ${trendingIds}`);

// People search by skill.
const peopleSearch = (q) => call(anon, "listPeople", { role: "all", category: "All", search: q, page: 1, pageSize: 20, cursor: "" });
const bySkill = await peopleSearch("typescript react");
check("people: multi-word skill search in any order finds Rina",
  bySkill.people.some((p) => p.publicId === "pub-react"), JSON.stringify(bySkill.people.map((p) => p.publicId)));
const bySkill2 = await peopleSearch("react testing");
check("people: skill words across the skills text find Rina",
  bySkill2.people.some((p) => p.publicId === "pub-react"));
const byAccent = await peopleSearch("jose");
check("people: accent-free name search finds José",
  byAccent.people.some((p) => p.publicId === "pub-jose"), JSON.stringify(byAccent.people.map((p) => p.publicId)));
const byChinese = await peopleSearch("数据分析");
check("people: Chinese skill search finds 小明",
  byChinese.people.some((p) => p.publicId === "pub-zh"));
const peopleWildcard = await peopleSearch("%");
check("people: wildcard search matches nobody", peopleWildcard.total === 0);
const peopleHidden = await peopleSearch("react");
check("people: opted-out member never appears in skill search",
  !peopleHidden.people.some((p) => p.publicId === "pub-hidden"));

// Documentation carries this step with measured numbers (filled after fix).
const appSource = read("client/src/App.tsx");
check("documentation has Step 31 section", appSource.includes("Step 31 discovery quality"));
check("no unsafe HTML sink", !/dangerouslySetInnerHTML/.test(appSource));

console.log(JSON.stringify({
  step: 31, checks, failures: failures.length, actionCalls, metrics,
  duplicates: { truePositives: dupTp, falseNegatives: dupFn, falsePositives: dupFp }, dupReport,
  trendingOrder: trendingIds, queryReport,
}, null, 2));
if (failures.length > 0) {
  console.error(`FAILURES (${failures.length}):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log(`step31 checks: ${checks}, failures: 0, action calls: ${actionCalls}`);
