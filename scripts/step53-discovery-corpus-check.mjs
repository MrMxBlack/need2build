// Step 53 discovery quality at larger scale: labelled sandbox corpus.
//
// Seeds 84 labelled needs (confusable clusters in English, Simplified
// Chinese and mixed text) into an isolated in-memory database from the
// shipped migrations, then measures search precision at 5, recall and
// top-1 accuracy against human relevance labels across English, Chinese,
// mixed, typo and natural-question queries, plus duplicate detection
// false positives and false negatives. It never opens the live app.db
// and seeds no live activity. Build first so server/dist/actions.js
// matches the source.
// Run: bun scripts/step53-discovery-corpus-check.mjs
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

// Labelled corpus: id is the insertion order. Clusters share head words
// but solve different problems, so a search that only matches the head
// word ranks the wrong sibling first.
const corpus = [
  // Wallet and account, 1 to 8.
  ["Wallet recovery guide for new users", "New members lose their seed phrase backup and cannot restore account access after changing phones.", "User Experience"],
  ["Wallet balance display in header", "Members cannot see their token balance amount without opening another page.", "User Experience"],
  ["钱包恢复教程", "新用户丢失助记词备份后无法恢复账户，需要中文恢复指南。", "Education"],
  ["Login code email arrives late", "The email verification code for sign in is delayed, so members cannot log in to their account.", "Security and Reliability"],
  ["Password reset link expires too fast", "The reset link stops working before members open their email, so a forgotten password stays locked.", "Security and Reliability"],
  ["Two factor authentication for owner account", "The owner account needs a second verification step beyond the login code.", "Security and Reliability"],
  ["Wallet address copy button", "Copying a long wallet address by hand causes mistakes; one tap copy would prevent wrong transfers.", "User Experience"],
  ["Session expires while writing proposal", "A signed in session timeout logs members out and loses long proposal text.", "Security and Reliability"],
  // Notifications, 9 to 16.
  ["Push notifications for proposal updates", "Builders and authors miss replies because no alert arrives when a proposal changes status.", "User Experience"],
  ["Notification settings with quiet hours", "Alerts arrive at night because members cannot mute notifications or set quiet hours.", "User Experience"],
  ["通知设置与免打扰", "夜间提醒打扰休息，用户需要免打扰时间和通知开关。", "User Experience"],
  ["Email digest of weekly activity", "Members want one weekly email summary instead of many separate alerts.", "Community"],
  ["Deadline reminders for testing requests", "Testers miss closing testing requests because no reminder arrives before the deadline.", "Community"],
  ["Mention alerts in comments", "When someone mentions a member in discussion, that member never hears about it.", "Community"],
  ["Notification badge count is wrong", "The unread badge still shows a number after every alert has been read.", "User Experience"],
  ["截止日期提醒", "测试请求快截止时没有提醒，测试者错过提交反馈的时间。", "Community"],
  // Circuits, 17 to 24.
  ["Circuit search with Chinese keywords", "Chinese speaking members cannot find circuits because search only understands English words. 中文搜索电路关键词应该可用。", "Circuit Ecosystem"],
  ["Circuit diagram viewer zoom", "Inspecting gates and wires is hard because the diagram viewer cannot zoom.", "Circuit Ecosystem"],
  ["电路图放大查看", "电路图太小，门和连线看不清，需要放大和拖动查看。", "Circuit Ecosystem"],
  ["Circuit simulator step by step", "Beginners cannot watch a signal move through gates one step at a time in the simulator.", "Education"],
  ["NAND gate tutorial for beginners", "New builders do not understand how the NAND gate truth table works without worked examples.", "Education"],
  ["Circuit share link preview", "Sharing a circuit link shows a blank preview with no title or diagram image.", "Circuit Ecosystem"],
  ["Large circuit loading performance", "Circuits with thousands of gates load slowly and freeze the browser tab.", "Security and Reliability"],
  ["Circuit version history and rollback", "Editing a circuit overwrites the earlier working version with no way to restore the previous design.", "Developer Tools"],
  // Search and discovery, 25 to 32.
  ["Search filters by category and status", "Exploring the board is slow because results cannot be refined by category or status.", "Developer Tools"],
  ["Duplicate need detection warning", "Members submit the same problem twice because nothing warns about similar existing needs.", "Developer Tools"],
  ["Trending needs fairness and decay", "One burst of activity keeps a need on top forever while older activity never decays.", "Data and Analytics"],
  ["Search results highlight matched words", "Members cannot see why a result matched the words they searched for.", "User Experience"],
  ["搜索结果排序不相关", "搜索时不相关的需求排在前面，真正想要的结果很难找到。", "Developer Tools"],
  ["Related needs on detail page", "After reading one need, members cannot discover similar problems worth supporting.", "Community"],
  ["Tag suggestions while writing a need", "Authors pick inconsistent tags because no suggestions appear while typing.", "Community"],
  ["Saved searches with new result alerts", "Members repeat the same search every day to check for new matching needs.", "User Experience"],
  // Testing and feedback, 33 to 40.
  ["Tester feedback summary dashboard", "Builders cannot see rating averages or device breakdowns across tester feedback.", "Data and Analytics"],
  ["Guided testing steps for beginners", "Testers open a demo and do not know what to try first or in what order.", "Education"],
  ["测试反馈汇总", "构建者看不到测试者的评分和设备分布，反馈分散在很多地方。", "Data and Analytics"],
  ["Bug report template for testers", "Bug reports arrive without the device, steps to reproduce or the expected result.", "Developer Tools"],
  ["Testing request tester target progress", "Builders cannot tell how many tester responses are still needed to reach the target.", "Community"],
  ["Feedback rating scale explanation", "Testers guess what each star rating means, so ratings cannot be compared.", "Education"],
  ["Demo link broken warning", "Testing requests keep sending testers to dead demo links that no longer open.", "Security and Reliability"],
  ["Screenshot evidence for completed solutions", "Builders attach proof images but completed solutions show no screenshot evidence.", "Developer Tools"],
  // Proposals and building, 41 to 48.
  ["Proposal milestone progress tracking", "Authors cannot follow builder progress because milestones have no timeline updates.", "Developer Tools"],
  ["Proposal comparison side by side", "Authors open each proposal separately and cannot compare timeline and limitations together.", "User Experience"],
  ["Builder workspace task checklist", "Builders lose track of the next task across milestones, progress and testing sections.", "Developer Tools"],
  ["Proposal draft autosave", "A long proposal form is lost when the browser tab closes accidentally.", "Security and Reliability"],
  ["Milestone deadline calendar", "Builders miss milestone dates because there is no calendar view of what is due.", "Community"],
  ["Proposal template examples", "First time builders stare at blank proposal fields without examples of strong proposals.", "Education"],
  ["构建方案对比", "作者需要并排比较多个构建方案的时间和限制。", "User Experience"],
  ["Completed solution showcase page", "Finished solutions stay buried and the community cannot browse verified completed work.", "Community"],
  // Profiles and people, 49 to 56.
  ["Profile skill directory for builders", "Authors cannot find builders by skill such as typescript or react for a proposal.", "Community"],
  ["Open to test availability badge", "Testers willing to help stay invisible unless their profile shows availability.", "Community"],
  ["寻找中文测试者", "作者找不到会中文的测试者来测试中文界面。", "Community"],
  ["Public profile activity history", "A member profile shows a name only, with no needs, proposals or feedback history.", "Community"],
  ["Avatar image upload cropping", "Profile pictures stretch because the upload has no crop or resize step.", "User Experience"],
  ["Member reputation without ranking", "The community wants trust signals from completed work without a competitive leaderboard ranking.", "Community"],
  ["Follow a builder for updates", "Members want to follow a builder and see their new proposals in one place.", "Community"],
  ["Directory category filter for people", "The people directory lists everyone and cannot filter builders by category interest.", "Community"],
  // Moderation and safety, 57 to 64.
  ["Comment moderation queue for spam", "Spam comments and harassment reports wait with no queue for the owner to review.", "Community"],
  ["Report malicious links", "Fake demo links trick members, who need a fast way to report dangerous links.", "Security and Reliability"],
  ["垃圾评论处理", "垃圾评论和骚扰内容没有处理队列，管理员看不到举报。", "Community"],
  ["Suspension reason visible to member", "Suspended members do not know why the account was suspended or for how long.", "Community"],
  ["Anti spam rate limits for new accounts", "New accounts flood the board with repeated posts within minutes.", "Security and Reliability"],
  ["Hidden content appeal process", "Authors whose need was hidden cannot ask the owner to review the decision.", "Community"],
  ["Duplicate marking by owner", "The owner cannot mark a duplicate need and point readers to the original.", "Developer Tools"],
  ["Featured need selection transparency", "Members do not know why some needs are featured on the home page.", "Community"],
  // Data, export and analytics, 65 to 72.
  ["Export backup download for owner", "The owner cannot download csv or json records for a safe backup copy.", "Developer Tools"],
  ["Analytics dashboard category trends", "The owner cannot see which categories are growing or going stale over time.", "Data and Analytics"],
  ["数据导出备份", "管理员需要导出全部记录做备份，防止数据丢失。", "Developer Tools"],
  ["Need counts by status chart", "The community cannot see how many needs are open, building, testing or solved at a glance.", "Data and Analytics"],
  ["Stale needs report", "Needs with no proposal for weeks get forgotten; the owner needs a stale list.", "Data and Analytics"],
  ["Conversion funnel from need to solved", "Nobody knows where needs drop off between submission, proposal, testing and completion.", "Data and Analytics"],
  ["CSV import for existing needs", "A community migrating a list of problems from a spreadsheet cannot import the rows.", "Developer Tools"],
  ["Public statistics page", "Visitors cannot see honest platform totals before deciding to join.", "Data and Analytics"],
  // Mobile, accessibility and language, 73 to 84.
  ["Mobile screenshot upload compression", "Phone screenshots are huge and uploads fail on slow connections before the form saves.", "User Experience"],
  ["Offline draft saving on slow networks", "A dropped connection erases a long form because drafts only live in page memory.", "Security and Reliability"],
  ["Accessibility large text support", "Members with low vision need larger text, stronger contrast and screen reader labels.", "User Experience"],
  ["Night reading theme", "Documentation pages are bright white at night and strain the eyes; a dark colour scheme would help.", "User Experience"],
  ["Language translation for need titles", "English titles stay unreadable for Chinese members and Chinese titles stay unreadable for English members.", "Education"],
  ["中文界面翻译不完整", "部分按钮和提示还是英文，中文用户看不懂。", "Education"],
  ["Beginner onboarding guide first need", "New members do not know how to write their first need or where to start.", "Education"],
  ["新手入门指南", "新成员不知道如何写第一个需求，也不知道从哪里开始。", "Education"],
  ["Slow connection loading skeleton", "Pages stay blank for seconds on a slow mobile network with no loading placeholder.", "User Experience"],
  ["Keyboard navigation shortcuts", "Power users cannot move through board search results with the keyboard only.", "User Experience"],
  ["手机端底部导航遮挡按钮", "手机上底部导航挡住提交按钮，用户点不到。", "User Experience"],
  ["Image alt text for screenshots", "Screenshot images have no text description for screen reader users.", "User Experience"],
];
check("corpus holds at least 80 sandbox needs", corpus.length >= 80, `${corpus.length}`);
for (let i = 0; i < corpus.length; i++) {
  const [title, description, category] = corpus[i];
  await client.execute({
    sql: `INSERT INTO needs (title, description, why_it_matters, who_experiences, success_definition, category, author_key, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 'corpus-author', 'open', ?, ?)`,
    args: [title, description, "This matters for members trying to finish real work.", "Community members", "The problem is solved when members can finish without help.", category, now - (corpus.length - i) * DAY, now - (corpus.length - i) * DAY],
  });
}

const search = (q, extra = {}) =>
  call(anon, "listNeeds", { search: q, filter: "latest", category: "All", page: 1, pageSize: 50, cursor: "", ...extra });

// Labelled queries: relevant ids are human judgement on the corpus above.
// top is the one need that must rank first, or null when either sibling
// is an honest first result.
const queries = [
  // English keywords.
  { kind: "english", q: "wallet recovery", relevant: [1, 3], top: 1 },
  { kind: "english", q: "circuit diagram zoom", relevant: [18, 19], top: 18 },
  { kind: "english", q: "duplicate detection warning", relevant: [26], top: 26 },
  { kind: "english", q: "tester feedback rating device", relevant: [33, 35], top: 33 },
  { kind: "english", q: "export backup csv", relevant: [65, 67], top: 65 },
  { kind: "english", q: "spam moderation queue", relevant: [57, 59], top: 57 },
  { kind: "english", q: "milestone progress tracking", relevant: [41, 43], top: 41 },
  { kind: "english", q: "large text screen reader", relevant: [75, 84], top: 75 },
  { kind: "english", q: "quiet hours mute notifications", relevant: [10, 11], top: 10 },
  { kind: "english", q: "proposal comparison timeline limitations", relevant: [42, 47], top: 42 },
  { kind: "english", q: "stale needs no proposal", relevant: [69], top: 69 },
  { kind: "english", q: "screenshot upload compression phone", relevant: [73], top: 73 },
  { kind: "english", q: "sign in verification code", relevant: [4, 6], top: 4 },
  { kind: "english", q: "dark mode", relevant: [76], top: 76 },
  { kind: "english", q: "spreadsheet import rows", relevant: [71], top: 71 },
  // Chinese keywords.
  { kind: "chinese", q: "钱包恢复", relevant: [3, 1], top: 3 },
  { kind: "chinese", q: "通知免打扰", relevant: [11, 10], top: 11 },
  { kind: "chinese", q: "电路图放大", relevant: [19, 18], top: 19 },
  { kind: "chinese", q: "测试反馈评分", relevant: [35, 33], top: 35 },
  { kind: "chinese", q: "数据导出备份", relevant: [67, 65], top: 67 },
  { kind: "chinese", q: "垃圾评论举报", relevant: [59, 57], top: 59 },
  { kind: "chinese", q: "新手入门第一个需求", relevant: [80, 79], top: 80 },
  { kind: "chinese", q: "中文翻译按钮", relevant: [78, 77], top: 78 },
  { kind: "chinese", q: "手机底部导航按钮", relevant: [83], top: 83 },
  { kind: "chinese", q: "寻找中文测试者", relevant: [51], top: 51 },
  { kind: "chinese", q: "构建方案对比", relevant: [47, 42], top: 47 },
  { kind: "chinese", q: "截止日期提醒", relevant: [16, 13], top: 16 },
  // Mixed English and Chinese.
  { kind: "mixed", q: "wallet 钱包恢复", relevant: [1, 3], top: null },
  { kind: "mixed", q: "circuit 电路图 zoom", relevant: [18, 19], top: null },
  { kind: "mixed", q: "notification 免打扰", relevant: [10, 11], top: null },
  { kind: "mixed", q: "feedback 测试评分", relevant: [33, 35], top: null },
  { kind: "mixed", q: "export 数据备份", relevant: [65, 67], top: null },
  { kind: "mixed", q: "spam 垃圾评论", relevant: [57, 59], top: null },
  { kind: "mixed", q: "builder 技能 directory", relevant: [49], top: 49 },
  { kind: "mixed", q: "mobile 手机 screenshot", relevant: [73, 83], top: 73 },
  // Typos, including swapped letters and a typo as the only keyword.
  { kind: "typo", q: "walet recovrey", relevant: [1], top: 1 },
  { kind: "typo", q: "notificaton quiet huors", relevant: [10], top: 10 },
  { kind: "typo", q: "serach filters category", relevant: [25], top: 25 },
  { kind: "typo", q: "phnoe screenshot upload", relevant: [73], top: 73 },
  { kind: "typo", q: "circut diagram zom", relevant: [18, 19], top: 18 },
  { kind: "typo", q: "feedbak rating dashboard", relevant: [33, 35], top: 33 },
  { kind: "typo", q: "moderaton spam queue", relevant: [57, 59], top: 57 },
  { kind: "typo", q: "translaton titles chinese", relevant: [77], top: 77 },
  { kind: "typo", q: "notificaton", relevant: [9, 10, 15], top: null },
  { kind: "typo", q: "serach", relevant: [17, 25, 28, 32], top: null },
  { kind: "typo", q: "walet", relevant: [1, 2, 7], top: null },
  { kind: "typo", q: "phnoe", relevant: [73], top: null },
  // Natural questions, English.
  { kind: "natural", q: "how do i recover my wallet after changing phones", relevant: [1, 3], top: 1 },
  { kind: "natural", q: "why do alerts wake me at night and how can i mute them", relevant: [10, 11], top: 10 },
  { kind: "natural", q: "i changed my phone and lost my seed phrase what should i do", relevant: [1, 3], top: 1 },
  { kind: "natural", q: "where can i find a builder who knows typescript and react", relevant: [49], top: 49 },
  { kind: "natural", q: "my screenshot is too big to upload on a slow connection", relevant: [73], top: 73 },
  { kind: "natural", q: "how can testers tell builders what device they used", relevant: [33, 36], top: null },
  { kind: "natural", q: "the demo link is broken and testers cannot open it", relevant: [39], top: 39 },
  { kind: "natural", q: "i keep repeating the same search every day for new needs", relevant: [32], top: 32 },
  // Natural questions, Chinese.
  { kind: "natural", q: "我忘记了助记词怎么办", relevant: [3, 1], top: 3 },
  { kind: "natural", q: "夜间通知太吵了怎么设置免打扰", relevant: [11, 10], top: 11 },
  { kind: "natural", q: "手机底部按钮被挡住了点不到", relevant: [83], top: 83 },
  { kind: "natural", q: "新手怎么写第一个需求", relevant: [80, 79], top: 80 },
  { kind: "natural", q: "测试者评分和设备分布在哪里看", relevant: [35, 33], top: 35 },
  { kind: "natural", q: "垃圾评论太多管理员怎么处理", relevant: [59, 57], top: 59 },
];
check("labelled queries number at least 40", queries.length >= 40, `${queries.length}`);
for (const kind of ["english", "chinese", "mixed", "typo", "natural"])
  check(`queries cover ${kind}`, queries.filter((x) => x.kind === kind).length >= 5,
    `${queries.filter((x) => x.kind === kind).length}`);

let precisionSum = 0, recallSum = 0, topHits = 0, topTotal = 0, rrSum = 0;
const byKind = {};
const queryReport = [];
for (const { kind, q, relevant, top } of queries) {
  const result = await search(q);
  const ids = result.needs.map((n) => n.id);
  const rel = new Set(relevant);
  const p5 = ids.slice(0, 5).filter((id) => rel.has(id)).length / Math.max(1, Math.min(5, ids.length));
  const recall = ids.filter((id) => rel.has(id)).length / relevant.length;
  const firstRel = ids.findIndex((id) => rel.has(id));
  precisionSum += p5; recallSum += recall;
  rrSum += firstRel === -1 ? 0 : 1 / (firstRel + 1);
  byKind[kind] ??= { n: 0, p5: 0, recall: 0, topHits: 0, topTotal: 0 };
  byKind[kind].n++; byKind[kind].p5 += p5; byKind[kind].recall += recall;
  if (top !== null) {
    topTotal++; byKind[kind].topTotal++;
    if (ids[0] === top) { topHits++; byKind[kind].topHits++; }
  }
  queryReport.push({ kind, q, ids: ids.slice(0, 5), total: result.total, relevant, top, p5: Math.round(p5 * 100) / 100, recall });
  check(`query "${q}" finds a relevant need in top 5`, ids.slice(0, 5).some((id) => rel.has(id)), `got ${ids.slice(0, 5)} total ${result.total}`);
  if (top !== null) check(`query "${q}" top result is NEED-${top}`, ids[0] === top, `got ${ids.slice(0, 5)}`);
}
const metrics = {
  needs: corpus.length,
  queries: queries.length,
  precisionAt5: Math.round((precisionSum / queries.length) * 1000) / 1000,
  recall: Math.round((recallSum / queries.length) * 1000) / 1000,
  mrr: Math.round((rrSum / queries.length) * 1000) / 1000,
  top1: `${topHits}/${topTotal}`,
  byKind: Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, {
    n: v.n,
    precisionAt5: Math.round((v.p5 / v.n) * 1000) / 1000,
    recall: Math.round((v.recall / v.n) * 1000) / 1000,
    top1: `${v.topHits}/${v.topTotal}`,
  }])),
};

// Duplicate detection: reworded duplicates must surface, genuinely
// different needs sharing generic words must not be flagged.
const dupCases = [
  { name: "reworded wallet recovery duplicate", draft: { title: "Help users restore wallet access", description: "Members who changed phones lost their seed phrase and cannot recover the account.", category: "User Experience" }, expect: 1 },
  { name: "reworded login duplicate", draft: { title: "Email sign in verification arrives late", description: "The login code email is delayed so members cannot sign in to their account.", category: "Security and Reliability" }, expect: 4 },
  { name: "chinese wallet duplicate", draft: { title: "新用户钱包恢复帮助", description: "助记词丢失后无法恢复账户，需要恢复教程。", category: "Education" }, expect: 3 },
  { name: "chinese quiet hours duplicate", draft: { title: "夜间免打扰通知设置", description: "通知在夜间打扰休息，希望设置免打扰时间。", category: "User Experience" }, expect: 11 },
  { name: "reworded circuit zoom duplicate", draft: { title: "Zoom into circuit diagrams", description: "Gates and wires are too small to inspect; the viewer needs magnification and pan.", category: "Circuit Ecosystem" }, expect: 18 },
  { name: "reworded screenshot compression duplicate", draft: { title: "Compress phone screenshots before upload", description: "Large mobile images fail on a slow network before the form can save.", category: "User Experience" }, expect: 73 },
  { name: "reworded feedback summary duplicate", draft: { title: "See tester ratings and devices together", description: "Builders need the average score and device breakdown from feedback responses.", category: "Data and Analytics" }, expect: 33 },
  { name: "reworded offline draft duplicate", draft: { title: "Save form drafts without connection", description: "When the network drops, long writing disappears because nothing is stored locally.", category: "Security and Reliability" }, expect: 74 },
  { name: "different wallet problem is not recovery", draft: { title: "Wallet balance chart history graph", description: "Show token balance history as a chart with daily amounts and price movement.", category: "Data and Analytics" }, forbid: [1, 3] },
  { name: "different mobile circuit game is not flagged", draft: { title: "Mobile circuit game for beginners", description: "A playful phone game where beginners connect gates and wires to light a lamp.", category: "Education" }, forbid: [17, 18, 19] },
  { name: "different notification problem is not quiet hours", draft: { title: "Notification sound choices for alerts", description: "Members want to pick a custom sound tone for each alert type.", category: "User Experience" }, forbid: [10, 11] },
  { name: "circuit video lessons are not the zoom viewer", draft: { title: "Video lessons for circuit beginners", description: "Short recorded lessons walk new builders through their first gates.", category: "Education" }, forbid: [18, 19] },
  { name: "member photo gallery is not the skill directory", draft: { title: "Member photo gallery page", description: "Show community pictures from meetups in a simple gallery.", category: "Community" }, forbid: [49] },
  { name: "chart image download is not record export", draft: { title: "Download analytics chart as image", description: "Save a category chart picture to share in a presentation.", category: "Data and Analytics" }, forbid: [65, 67] },
  { name: "demo video walkthrough is not feedback summary", draft: { title: "Watch a demo video walkthrough", description: "A recorded tour shows testers around the product before they try it.", category: "Education" }, forbid: [33, 35] },
  { name: "keyboard shortcuts for moderation are not the spam queue", draft: { title: "Keyboard shortcuts for moderation", description: "Owner wants hotkeys to approve or hide items without the mouse.", category: "Developer Tools" }, forbid: [57, 59] },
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
    dupFp += ids.filter((id) => c.forbid.includes(id)).length;
    check(`duplicate: ${c.name} flags none of ${c.forbid}`, !ids.some((id) => c.forbid.includes(id)), `got ${ids}`);
  }
}

// Documentation carries this step with measured numbers (filled after fix).
const appSource = read("client/src/App.tsx");
check("documentation has Step 53 section", appSource.includes("Step 53 larger discovery corpus"));
check("no unsafe HTML sink", !/dangerouslySetInnerHTML/.test(appSource));

console.log(JSON.stringify({
  step: 53, checks, failures: failures.length, actionCalls, metrics,
  duplicates: { cases: dupCases.length, truePositives: dupTp, falseNegatives: dupFn, falsePositives: dupFp },
  dupReport, queryReport,
}, null, 2));
if (failures.length > 0) {
  console.error(`FAILURES (${failures.length}):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log(`step53 checks: ${checks}, failures: 0, action calls: ${actionCalls}`);
