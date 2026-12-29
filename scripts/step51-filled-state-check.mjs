// Step 51 filled-state design proof, sandbox only.
//
// The live platform honestly holds one need and zero proposals, testing,
// feedback and directory listings, so the filled surfaces have never been
// screenshot-read with realistic long records. This script seeds an
// isolated in-memory database through the real handlers (long English and
// Chinese titles, bios, skills, proposals, milestones, progress, testing
// instructions and feedback), serves the shipped client bundle against
// those handlers, and drives headless Chrome at phone width (390x844) in
// English and Simplified Chinese across Testing, Solutions, People,
// Alerts, Builds, the builder workspace and proposal comparison.
//
// Counts only: per surface and language it measures horizontal overflow,
// elements wider than the viewport (outside intentional swipe regions),
// truncated or line-clamped text, touch targets under 44px in main, the
// first action and first primary action position, page height and console
// errors, and saves a screenshot per surface for eye reading. Sandbox
// records never ship: it never opens the live app.db and seeds no live
// activity. Build first so client/dist and server/dist match source.
// Run: bun scripts/step51-filled-state-check.mjs
// Screenshots: $STEP51_OUT or /tmp/step51-filled
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { Actions } from "../server/dist/actions.js";
import { loadZh } from "./zh-dict.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.env.STEP51_OUT || "/tmp/step51-filled";
fs.mkdirSync(outDir, { recursive: true });
let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}

// ---- Sandbox database from shipped migrations -----------------------------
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
const peer = (id, name) => ({ source: "peer", authenticated: true, spaceSlug: "need2build", museId: id, name, role: "use", isOwner: false });
const PEOPLE = {
  author: peer("s51-author", "Maya Rahman Chowdhury"),
  builderA: peer("s51-builder-a", "Arif Hossain Talukder"),
  builderB: peer("s51-builder-b", "李伟强 Weiqiang Li"),
  tester1: peer("s51-tester-1", "Sadia Islam Nabila"),
  tester2: peer("s51-tester-2", "Tanvir Ahmed Rifat"),
  priya: peer("s51-priya", "Priya Das Gupta"),
  xiaoming: peer("s51-xiaoming", "王小明 Xiaoming Wang"),
  farhana: peer("s51-farhana", "Farhana Akter Mim"),
};
function ctx(viewer) {
  return {
    slug: "need2build", invocationId: crypto.randomUUID(), spaceDir: "/sandbox",
    db: () => db, viewer, blobs: blobClient,
    invalidateQueries() {}, emit() {}, executePrivileged: async () => { throw new Error("not used"); },
  };
}
const as = Object.fromEntries(Object.entries(PEOPLE).map(([k, v]) => [k, ctx(v)]));
async function call(c, name, args = {}) {
  const action = Actions[name];
  if (!action) throw new Error(`action ${name} does not exist`);
  try {
    return action.response.parse(await action.handler(c, action.request.parse(args)));
  } catch (error) {
    error.message = `${name}: ${error.message}`;
    throw error;
  }
}
const DAY = 24 * 60 * 60 * 1000;

// ---- Seed realistic long records through the real handlers ----------------
const bios = {
  author: "Community researcher documenting where new TapeOut members get stuck in their first week, from wallet setup to publishing a first circuit and finding someone to test it.",
  builderA: "Phone-first web builder. I ship small tools for circuit creators, keep every record public, and write honest limitations before anyone has to ask for them.",
  builderB: "构建者，专注于移动端工具和中文社区支持。喜欢把复杂流程拆成一步一步可以验证的小任务，并公开每一次进度和失败记录。",
  tester1: "Tester on a mid-range Android phone with a slow connection. I report exactly what I tapped, what I expected, and what actually happened, in that order.",
  tester2: "Student tester interested in onboarding and education tools. Available most evenings, happy to retest fixes and compare before and after on the same device.",
  priya: "Designer and tester who cares about readable type at small widths, honest empty states, and buttons a thumb can reach without stretching across the screen.",
  xiaoming: "测试者，使用中文界面和普通安卓手机。关注长标题、长说明在小屏幕上是否挤压、截断或者把主要操作推到屏幕下方。",
  farhana: "Builder of community directories and checklists. I prefer append-only history, exact counts, and saying NOT VERIFIED when a check has not really been done.",
};
for (const [key, bio] of Object.entries(bios)) {
  await call(as[key], "updateProfile", { displayName: PEOPLE[key].name, bio });
}
await client.execute({ sql: "UPDATE profiles SET created_at = ?", args: [Date.now() - 40 * DAY] });

const availability = {
  builderA: [true, true, ["Developer Tools", "User Experience", "Circuit Ecosystem"], "Phone-first React, honest status pages, public progress records, small tools shipped in weekly slices", "Open to one build at a time; replies within a day, testing help on weekends"],
  builderB: [true, true, ["Circuit Ecosystem", "Community", "Education"], "移动端界面、中文文档、社区目录和一步一步的验证流程，愿意公开进度", "每周可投入三个晚上，优先中文社区相关的问题"],
  tester1: [false, true, ["User Experience", "Education", "Community"], "Android phone testing, slow-connection checks, first-week onboarding walkthroughs with exact tap records", "Can test most evenings; needs clear instructions and a working demo link"],
  tester2: [false, true, ["Education", "Developer Tools"], "Retesting fixes, comparing before and after, checking long text on small screens", "Student schedule: evenings and weekends, one request at a time"],
  priya: [true, true, ["User Experience", "Community"], "Readable small-screen design, empty states, thumb-reach actions, Chinese and English layout checks", "Design review and testing; not taking long builds this month"],
  xiaoming: [false, true, ["User Experience", "Circuit Ecosystem"], "中文界面测试、长标题和长说明的小屏幕排版检查、普通安卓手机实测", "工作日晚间可以测试，希望说明写清步骤和预期结果"],
  farhana: [true, false, ["Community", "Data and Analytics"], "Community directories, exact counts, append-only history, backup and export checks", "Open to directory and records work; honest limits stated up front"],
};
for (const [key, [openToBuild, openToTest, categories, skillsText, availabilityNote]] of Object.entries(availability)) {
  await call(as[key], "updateAvailability", { openToBuild, openToTest, categories, skillsText, availabilityNote });
}

const need1 = await call(as.author, "submitNeed", {
  title: "New members cannot tell which ecosystem projects are active, maintained and safe to try this week",
  description: "A first-week member opens the community spaces and finds dozens of project names with no reliable signal about which ones are active today, who maintains them, when they last shipped, or whether a beginner can try them without a wallet. Useful work stays hidden, the same questions repeat every day, and people give up before their first circuit.",
  whyItMatters: "Discovery is the front door of the ecosystem. If a newcomer cannot find one active, maintained project to try in the first session, every later feature, contest and tool is invisible to them, and builders lose the testers they keep asking for.",
  whoExperiences: "First-week members, returning members after a break, builders looking for testers, and testers looking for something real to try on a phone",
  successDefinition: "A signed-out visitor on a phone can open one record, see who maintains it, when it last changed, what state it is in, and reach the maintainer profile and a testing request within one minute, without an account or a wallet.",
  category: "Circuit Ecosystem",
  referenceUrl: "",
});
const need2 = await call(as.tester1, "submitNeed", {
  title: "中文新成员找不到活跃项目，也分不清哪些工具还在维护、哪些已经停止更新",
  description: "刚加入社区的中文成员打开页面时，只看到很多项目名称，却不知道哪些项目本周还在更新、维护者是谁、是否适合新手在手机上直接尝试。相同的问题每天重复出现，有用的工作被埋没，新成员在完成第一个电路之前就放弃了。",
  whyItMatters: "发现入口决定了新成员能否留下来。如果第一周找不到一个活跃且有人维护的项目，后面的工具、活动和测试机会对他们来说都不存在，构建者也找不到愿意帮忙的测试者。",
  whoExperiences: "中文新成员、间隔一段时间后回来的成员、寻找测试者的构建者，以及想在手机上尝试真实工具的测试者",
  successDefinition: "未登录访客在手机上打开一条记录，就能看到维护者、最近更新时间、当前状态，并在一分钟内到达维护者主页和测试请求，不需要账号，也不需要钱包。",
  category: "Community",
  referenceUrl: "",
});
const need3 = await call(as.builderB, "submitNeed", {
  title: "Beginners need a guided first-circuit path that checks each step before moving on",
  description: "Tutorials show the finished circuit but never check whether the learner actually understood each step, so small mistakes compound silently until the final result fails and the learner cannot tell which step went wrong or how to recover without starting again from zero.",
  whyItMatters: "A checked path turns a frustrating first hour into a finished first circuit, and finished first circuits are what turn visitors into community members who build, test and help the next beginner.",
  whoExperiences: "Absolute beginners, students on phones, and mentors who answer the same first-step questions every week",
  successDefinition: "A beginner on a phone completes a first working circuit in one sitting, each step is checked before the next opens, and every mistake names the exact step to revisit.",
  category: "Education",
  referenceUrl: "",
});

for (const key of ["builderA", "builderB", "tester1", "tester2", "priya", "xiaoming", "farhana"]) {
  await call(as[key], "toggleSupport", { needId: need1.id, supported: true });
  await call(as[key], "setFollow", { needId: need1.id, following: true });
}
await call(as.author, "setFollow", { needId: need2.id, following: true });
await call(as.author, "toggleSupport", { needId: need2.id, supported: true });

const longComment = (who, text) => call(as[who], "addComment", { needId: need1.id, content: text });
await longComment("builderA", "I hit exactly this in my first week: three project names, no dates, no maintainer, and I could not tell whether trying them would waste an evening. A record with last-change time and a named maintainer would have kept me here. Happy to build the first version if the scope stays phone-first and public.");
await longComment("tester1", "Testing note from a slow connection: whatever we build must show the useful signal before any heavy page loads. Name, state, maintainer and last update first; screenshots and long descriptions after. I can test every version on a mid-range Android phone and report exact taps.");
await longComment("xiaoming", "中文成员也有同样的问题：项目名称很多，但不知道哪个还在维护。希望记录里有维护者、最近更新时间和当前状态，长标题在手机上不要把按钮挤到屏幕下面。我可以负责中文界面的实测。");

const proposal1 = await call(as.builderA, "submitProposal", {
  needId: need1.id,
  title: "Verified active-project directory with maintainer, state and last-change evidence on every record",
  solution: "Build a public directory where every project record carries its maintainer, current state, last-change time and evidence links, ordered by recent real activity instead of promotion. A first-week member opens one record, sees whether the project is alive, and reaches the maintainer and any open testing request in one tap, all readable on a small phone without an account.",
  whatWillBeBuilt: "Searchable project records with maintainer and state, last-change ordering, category filters, public evidence pages, a testing-request link on every active record, and an append-only history so status changes can never be quietly rewritten.",
  technicalApproach: "Server-stored records with exact counts and cursor paging, relevance search over title and maintainer, moderation holds for link-heavy first posts, and a phone-first list that shows name, state, maintainer and last change before any long text.",
  timeline: "First public version in two weeks, testing round in week three, fixes and a second testing round in week four",
  limitations: "Maintainers must keep their own status current; the directory can show last-change evidence honestly but cannot invent activity for a quiet project, and it never ranks by payment or promotion.",
  demoUrl: "https://example.com/active-project-directory",
  repoUrl: "https://example.com/repos/active-project-directory",
});
const proposal2 = await call(as.builderB, "submitProposal", {
  needId: need1.id,
  title: "手机优先的活跃项目发现页：维护者、状态和最近更新一目了然",
  solution: "做一个手机优先的发现页面：每条项目记录都显示维护者、当前状态、最近更新时间和证据链接，按真实活动排序而不是按推广排序。新成员打开一条记录就能判断项目是否还活着，并一键到达维护者主页和开放的测试请求，不需要账号，也不需要钱包。",
  whatWillBeBuilt: "可搜索的项目记录、维护者和状态筛选、最近更新排序、公开证据页、每条活跃记录上的测试请求入口，以及只追加的历史记录，状态变化不能被悄悄改写。",
  technicalApproach: "服务器存储记录并提供精确计数和游标分页，标题和维护者相关性搜索，链接过多的首次发布进入审核暂缓，手机列表先显示名称、状态、维护者和最近更新，长文本放在后面。",
  timeline: "两周发布第一版，第三周社区测试，第四周修复并进行第二轮测试",
  limitations: "维护者需要自己更新状态；目录只能诚实显示最近变化的证据，不能为安静的项目编造活动，也永远不会按付款或推广排序。",
  demoUrl: "https://example.com/zh-active-projects",
  repoUrl: "",
});

await call(as.author, "updateProposalStatus", { proposalId: proposal1.id, status: "accepted", evidenceUrl: "", completionNote: "" });
await call(as.builderA, "updateProposalStatus", { proposalId: proposal1.id, status: "in_progress", evidenceUrl: "", completionNote: "" });
const milestones = [
  "Record shape agreed: maintainer, state, last change and evidence on every project",
  "Phone list showing name, state, maintainer and last change before long text",
  "Search and category filters with exact counts at phone width",
  "Public evidence pages and append-only status history",
  "Testing round with first-week members on real phones, then fixes",
];
for (const title of milestones) await call(as.builderA, "addMilestone", { proposalId: proposal1.id, title });
const ws1 = await call(as.builderA, "getProposal", { id: proposal1.id });
const milestoneIds = (ws1.milestones ?? []).map((m) => m.id);
for (const id of milestoneIds.slice(0, 2)) {
  await call(as.builderA, "toggleMilestone", { milestoneId: id, done: true });
}
await call(as.builderA, "addProgressUpdate", {
  proposalId: proposal1.id,
  content: "Record shape is live in the sandbox: every project now carries maintainer, state, last-change time and evidence links, and the phone list shows those four signals before any description. Next is search with exact counts, then the evidence pages.",
  evidenceUrl: "https://example.com/active-project-directory/progress-1",
});
await call(as.builderA, "addProgressUpdate", {
  proposalId: proposal1.id,
  content: "Search and filters are in. On a 390 pixel phone the first record and its maintainer link are visible without scrolling, and long Chinese titles wrap instead of pushing actions off the screen. Opening testing now so first-week members can judge it on real phones.",
  evidenceUrl: "https://example.com/active-project-directory/progress-2",
});
const testing1 = await call(as.builderA, "createTestingRequest", {
  proposalId: proposal1.id,
  productName: "Active Project Directory, first public version for phone testing",
  whatToTest: "Open the directory on your phone, find one project that is active this week, check who maintains it and when it last changed, then reach the maintainer profile. Tell us the exact moment you felt sure or unsure that the project is alive.",
  whoCanTest: "Anyone with a phone, especially first-week members and Chinese-interface readers; no account and no wallet needed to read",
  instructions: "1. Open the demo link on your phone. 2. Without searching, name the first project you believe is active and say why. 3. Open its record and find the maintainer and last-change time. 4. Use one category filter and one search. 5. Report exact taps, anything truncated or crowded, and whether the first useful action was reachable without scrolling.",
  limitations: "Sandbox records only in this round; maintainer status is self-reported, so judge the signals and layout, not whether a listed project is truly active in the live community.",
  demoUrl: "https://example.com/active-project-directory",
  deadline: new Date(Date.now() + 3 * DAY).toISOString(),
  testerTarget: 8,
});
const feedbackArgs = (over) => ({
  testingRequestId: testing1.id, easyToUse: "partly", solvedProblem: "yes",
  whatWorked: "The first record showed maintainer, state and last change before any long text, so I could judge it was alive within seconds on a slow connection.",
  whatFailed: "The category filter row and the search box together pushed the first record down; with a long Chinese title the maintainer link was close to the bottom navigation.",
  improvements: "Keep the four signals together on every card, shorten the filter area on phones, and make sure long titles never push the maintainer action below the fold.",
  useAgain: "yes", bugReport: "", device: "phone", platform: "android", issueType: "usability", rating: 4, ...over,
});
await call(as.tester1, "submitFeedback", feedbackArgs({}));
await call(as.tester2, "submitFeedback", feedbackArgs({
  easyToUse: "yes", rating: 5, issueType: "none",
  whatWorked: "I found an active project, its maintainer and the testing link in under a minute, exactly the success definition on the need.",
  whatFailed: "Nothing blocked me; the evidence link label wraps to two lines on my phone but stays readable and tappable.",
  improvements: "Add the same last-change signal to search results so I do not have to open every record to compare freshness.",
}));
await call(as.xiaoming, "submitFeedback", feedbackArgs({
  rating: 4, platform: "android",
  whatWorked: "中文长标题能正常换行，维护者和最近更新时间在第一屏就能看到，不需要账号也能读完一条记录。",
  whatFailed: "筛选区加上搜索框之后，第一条记录被推得比较靠下；标题很长时，维护者入口接近底部导航，拇指容易误触。",
  improvements: "手机上缩短筛选区高度，让四项关键信号始终在一起，长标题不要把主要操作推到屏幕下方。",
}));

const proposal3 = await call(as.builderB, "submitProposal", {
  needId: need2.id,
  title: "中文活跃项目记录页：维护者、状态、最近更新和测试入口放在同一屏",
  solution: "为中文新成员做一个记录页：维护者、当前状态、最近更新时间和测试入口放在同一屏，长标题和长说明完整换行不截断，底部导航不遮挡主要操作，未登录也能读完并到达维护者主页。",
  whatWillBeBuilt: "中文记录页、维护者入口、状态和最近更新信号、测试请求入口、只追加历史，以及长文本在小屏幕上的排版检查。",
  technicalApproach: "服务器记录和精确计数，手机优先布局，关键信号先于长文本，中文术语全站一致，任何截断都明确标注而不是悄悄隐藏。",
  timeline: "一周出记录页，第二周中文社区测试并修复排版问题",
  limitations: "维护者需要自己更新状态；页面只能诚实显示证据，不能编造活动，也不能保证每个项目都适合新手。",
  demoUrl: "https://example.com/zh-project-record",
  repoUrl: "",
});
await call(as.tester1, "updateProposalStatus", { proposalId: proposal3.id, status: "accepted", evidenceUrl: "", completionNote: "" });
await call(as.builderB, "updateProposalStatus", { proposalId: proposal3.id, status: "in_progress", evidenceUrl: "", completionNote: "" });
const testing2 = await call(as.builderB, "createTestingRequest", {
  proposalId: proposal3.id,
  productName: "中文活跃项目记录页，第一版手机测试",
  whatToTest: "在手机上打开记录页，找到维护者、当前状态和最近更新时间，再进入维护者主页。告诉我们长标题和长说明有没有挤压、截断，或者把主要操作推到屏幕下方。",
  whoCanTest: "使用中文界面的成员，尤其是普通安卓手机用户；不需要账号，不需要钱包",
  instructions: "1. 在手机上打开演示链接。2. 不滚动先说出你看到的四项关键信号。3. 打开维护者主页再返回。4. 报告任何截断、拥挤、误触或底部导航遮挡，并写明你的手机宽度。",
  limitations: "本轮只有沙盒记录；请判断信号和排版，不要把沙盒项目当作真实社区活动。",
  demoUrl: "https://example.com/zh-project-record",
  deadline: new Date(Date.now() + 5 * DAY).toISOString(),
  testerTarget: 6,
});
await call(as.xiaoming, "submitFeedback", {
  testingRequestId: testing2.id, easyToUse: "yes", solvedProblem: "partly",
  whatWorked: "维护者、状态和最近更新在同一屏，长标题完整换行，没有截断，底部导航没有遮挡主要操作。",
  whatFailed: "说明文字较长时需要滚动两次才能看到测试入口，希望入口在记录页上方也出现一次。",
  improvements: "在长说明之前放一个测试入口，关键信号保持在一起，术语继续全站一致。",
  useAgain: "yes", bugReport: "", device: "phone", platform: "android", issueType: "usability", rating: 4,
});

const proposal4 = await call(as.builderA, "submitProposal", {
  needId: need3.id,
  title: "Guided first-circuit path with a check after every step and exact recovery guidance",
  solution: "A phone-first guided path where each step is checked before the next opens, every mistake names the exact step to revisit, and progress survives closing the page, so a beginner finishes a first working circuit in one sitting instead of restarting from zero.",
  whatWillBeBuilt: "Step checks with plain-language recovery, saved progress on the device, a finished-circuit record the learner can share, and mentor notes beside the steps beginners fail most.",
  technicalApproach: "Deterministic step checks on the server, append-only attempt history, and a layout that keeps the current step, its check and the next action on one phone screen.",
  timeline: "Delivered in three weeks with two beginner testing rounds",
  limitations: "Covers the first circuit only; later topics still need their own paths, and checks cannot judge creative variations beyond the taught steps.",
  demoUrl: "https://example.com/first-circuit-path",
  repoUrl: "https://example.com/repos/first-circuit-path",
});
await call(as.builderB, "updateProposalStatus", { proposalId: proposal4.id, status: "accepted", evidenceUrl: "", completionNote: "" });
await call(as.builderA, "updateProposalStatus", { proposalId: proposal4.id, status: "in_progress", evidenceUrl: "", completionNote: "" });
await call(as.builderA, "updateProposalStatus", {
  proposalId: proposal4.id, status: "completed",
  evidenceUrl: "https://example.com/first-circuit-path/evidence",
  completionNote: "First-circuit path delivered: every step checked before the next opens, mistakes name the exact step to revisit, and two beginner testing rounds on phones passed without a restart from zero.",
});
const proposal5 = await call(as.farhana, "submitProposal", {
  needId: need3.id,
  title: "Mentor checklist companion that shows exactly where each beginner is stuck",
  solution: "A companion checklist for mentors that mirrors the learner path step by step, shows the exact step where each beginner is stuck and what they already tried, and keeps an append-only record so help never repeats the same questions.",
  whatWillBeBuilt: "Mentor checklist synced to learner steps, stuck-step summary with attempt history, and a weekly digest of the steps beginners fail most.",
  technicalApproach: "Shared step model with the learner path, exact counts per step, and privacy by default: mentors see only learners who chose to share progress.",
  timeline: "Two weeks after the learner path stabilises",
  limitations: "Needs learner consent for every shared record; without sharing, mentors see aggregate step counts only.",
  demoUrl: "",
  repoUrl: "",
});

// ---- Seed counts ------------------------------------------------------------
const counts = {};
for (const table of ["needs", "proposals", "testing_requests", "feedback", "comments", "supports", "follows", "notifications", "milestones", "progress_updates"]) {
  const rows = (await client.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows;
  counts[table] = Number(rows[0].n);
}
const people = await call(as.author, "listPeople", {});
const authorAlerts = await call(as.author, "getUnreadNotificationCount", {});
console.log(`seed counts: ${JSON.stringify(counts)} people=${people.total ?? people.people?.length} authorUnread=${authorAlerts.unreadCount}`);
check("seed needs", counts.needs === 3, `${counts.needs}`);
check("seed proposals", counts.proposals === 5, `${counts.proposals}`);
check("seed testing requests", counts.testing_requests === 2, `${counts.testing_requests}`);
check("seed feedback", counts.feedback === 4, `${counts.feedback}`);
check("seed people listed", (people.total ?? 0) >= 7, `${people.total}`);
check("seed author alerts filled", authorAlerts.unreadCount >= 5, `${authorAlerts.unreadCount}`);

// ---- Serve shipped bundle against sandbox handlers --------------------------
// This Chrome build blocks local-network navigation, so nothing is served
// over a socket: CDP Fetch interception fulfils every request for the fake
// origin below from the shipped bundle and the sandbox handlers directly.
const distDir = path.join(root, "client/dist");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };
const base = "http://need2build.sandbox/";
async function fulfil(request) {
  const url = new URL(request.url);
  if (url.pathname === "/actions" && request.method === "POST") {
    const body = JSON.parse(request.postData || "{}");
    const cookie = request.headers?.cookie || request.headers?.Cookie || "";
    const viewerKey = /(?:^|;\s*)n2b-viewer=([a-zA-Z0-9]+)/.exec(cookie)?.[1] || "author";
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
  if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    return { status: 404, contentType: "text/plain", body: "not found" };
  }
  return { status: 200, contentType: mime[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) };
}

// ---- Headless Chrome over CDP ----------------------------------------------
const chromeBin = process.env.CHROME_BIN || "/opt/meta-chromium/chrome";
const debugPort = 19000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step51-chrome-"));
const policyPath = "/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt";
const policyArgs = [];
if (fs.existsSync(policyPath)) {
  const { createHash } = await import("node:crypto");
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
async function setViewerLang(viewer, lang) {
  await navigate(base);
  await evaluate(`document.cookie = "n2b-viewer=${viewer}; path=/"; localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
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
  const vw = innerWidth, vh = innerHeight;
  const main = document.querySelector("#main-content") || document.body;
  const inSwipe = (e) => {
    let node = e.parentElement;
    while (node && node !== main) {
      const s = getComputedStyle(node);
      if ((s.overflowX === "auto" || s.overflowX === "scroll") && node.scrollWidth > node.clientWidth + 1) return true;
      node = node.parentElement;
    }
    return false;
  };
  const els = [...main.querySelectorAll("*")];
  const wide = els.filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && (r.right > vw + 1 || r.left < -1) && !inSwipe(e);
  });
  const truncated = els.filter((e) => {
    if (e.children.length > 0 || !e.textContent.trim()) return false;
    if (e.classList.contains("sr-only")) return false;
    const s = getComputedStyle(e);
    const clamp = s.webkitLineClamp && s.webkitLineClamp !== "none";
    return (e.scrollWidth > e.clientWidth + 1 && s.overflowX !== "visible")
      || (clamp && e.scrollHeight > e.clientHeight + 1);
  });
  const interactives = [...main.querySelectorAll("button, a, select, input, textarea, summary")]
    .map((e) => ({ e, r: e.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.height > 0);
  const smallTargets = interactives.filter(({ e, r }) => {
    if (r.height >= 43.5) return false;
    // A checkbox inside a 44px label has a 44px tap target.
    const label = e.closest("label");
    return !(label && label.getBoundingClientRect().height >= 43.5);
  });
  const firstAction = interactives
    .map(({ e, r }) => ({ text: (e.getAttribute("aria-label") || e.textContent).trim().replace(/\\s+/g, " ").slice(0, 40), top: Math.round(r.top + scrollY) }))
    .sort((a, b) => a.top - b.top)[0] || null;
  const primary = interactives
    .filter(({ e }) => String(e.className).includes("bg-[var(--accent)]"))
    .map(({ e, r }) => ({ text: (e.getAttribute("aria-label") || e.textContent).trim().replace(/\\s+/g, " ").slice(0, 40), top: Math.round(r.top + scrollY) }))
    .sort((a, b) => a.top - b.top)[0] || null;
  const heading = main.querySelector("h1");
  const cards = main.querySelectorAll(".lab-card").length;
  return {
    vw, vh,
    overflowX: document.documentElement.scrollWidth - vw,
    wide: wide.length,
    wideSample: wide.slice(0, 3).map((e) => e.tagName + "." + String(e.className).slice(0, 40)),
    truncated: truncated.length,
    truncatedSample: truncated.slice(0, 3).map((e) => e.textContent.trim().slice(0, 40)),
    smallTargets: smallTargets.length,
    smallSample: smallTargets.slice(0, 3).map(({ e, r }) => (e.textContent.trim().slice(0, 24) || e.tagName) + "@" + Math.round(r.height)),
    firstAction, primary,
    headingTop: heading ? Math.round(heading.getBoundingClientRect().top + scrollY) : null,
    cards,
    rawIso: (main.textContent.match(/\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}/g) || []).length,
    firstCardTop: (() => {
      const card = main.querySelector(".lab-card");
      return card ? Math.round(card.getBoundingClientRect().top + scrollY) : null;
    })(),
    pageHeight: Math.max(document.documentElement.scrollHeight, main.scrollHeight),
    textChars: main.textContent.trim().length,
  };
})()`;
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(shot.data, "base64"));
}

const LABELS = {
  en: { builds: ["Builds"], testing: ["Testing Center"], solutions: ["Solution Library"], people: ["People"], alerts: ["Notifications", "Alerts"], compare: ["Compare proposals"] },
  zh: { builds: ["构建"], testing: ["测试中心"], solutions: ["方案库"], people: ["成员"], alerts: ["通知", "提醒"], compare: ["比较提案"] },
};
const results = [];
async function surface(lang, name, viewer, drive, keepScroll = false) {
  const errorsBefore = consoleErrors.length;
  await setViewerLang(viewer, lang);
  await drive(LABELS[lang]);
  if (!keepScroll) await evaluate("scrollTo(0, 0); true");
  await new Promise((r) => setTimeout(r, 400));
  const m = await evaluate(MEASURE);
  await shoot(`${name}-${lang}`);
  const errors = consoleErrors.length - errorsBefore;
  results.push({ lang, name, ...m, consoleErrors: errors });
  console.log(`${name} ${lang}: overflowX=${m.overflowX} wide=${m.wide} truncated=${m.truncated} smallTargets=${m.smallTargets} firstActionTop=${m.firstAction?.top} primaryTop=${m.primary?.top ?? "none"} firstCardTop=${m.firstCardTop} rawIso=${m.rawIso} cards=${m.cards} pageHeight=${m.pageHeight} console=${errors}`);
  if (m.wideSample.length) console.log(`  wide sample: ${m.wideSample.join(" | ")}`);
  if (m.truncatedSample.length) console.log(`  truncated sample: ${m.truncatedSample.join(" | ")}`);
  if (m.smallSample.length) console.log(`  small sample: ${m.smallSample.join(" | ")}`);
  check(`${name} ${lang} overflow 0`, m.overflowX <= 0 && m.wide === 0, `overflowX=${m.overflowX} wide=${m.wide}`);
  check(`${name} ${lang} console 0`, errors === 0, `${errors}`);
  check(`${name} ${lang} no raw ISO instant`, m.rawIso === 0, `${m.rawIso}`);
  check(`${name} ${lang} small targets 0`, m.smallTargets === 0, `${m.smallTargets}`);
  check(`${name} ${lang} filled`, m.textChars > 600, `chars=${m.textChars}`);
}

for (const lang of ["en", "zh"]) {
  await surface(lang, "builds", "author", async (L) => { await clickText(L.builds); });
  await surface(lang, "testing", "author", async (L) => { await clickText(L.builds); await clickText(L.testing); });
  await surface(lang, "solutions", "author", async (L) => { await clickText(L.builds); await clickText(L.solutions); });
  await surface(lang, "people", "author", async (L) => { await clickText(L.builds); await clickText(L.people); });
  await surface(lang, "alerts", "author", async (L) => { await clickText(L.alerts); });
  await surface(lang, "workspace", "builderA", async () => {
    await navigate(`${base}#proposal/${proposal1.id}`);
    await new Promise((r) => setTimeout(r, 700));
  });
  await surface(lang, "workspace-milestones", "builderA", async () => {
    await navigate(`${base}#proposal/${proposal1.id}/milestones`);
    await new Promise((r) => setTimeout(r, 900));
  }, true);
  await surface(lang, "comparison", "author", async (L) => {
    await navigate(`${base}#need/NEED-0001`);
    await new Promise((r) => setTimeout(r, 700));
    await clickText(L.compare);
    await evaluate(`(() => {
      const el = [...document.querySelectorAll("section")].find((s) => (s.getAttribute("aria-label") || "").includes(${JSON.stringify(lang === "zh" ? "比较" : "Compare")}));
      if (el) el.scrollIntoView();
      return Boolean(el);
    })()`);
    await new Promise((r) => setTimeout(r, 500));
  }, true);
}

// Documentation Step 51 wiring is pinned once the section ships.
const app = fs.readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
const zh = fs.readFileSync(path.join(root, "client/src/zh.ts"), "utf8");
if (app.includes("Step 51 filled-state design proof")) {
  check("documentation step 51 translated", loadZh(root).map.get("Step 51 filled-state design proof") === "第 51 步填充状态设计验证");
  check("documentation step 51 NOT VERIFIED named", app.includes("Step 51 remaining NOT VERIFIED list"));
}

console.log(`step51 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`screenshots: ${outDir}`);
ws.close();
chrome.kill();
if (failures.length) process.exit(1);
