// Step 54 proposal comparison usability, sandbox only.
//
// Seeds one need with 5 long proposals that differ in scope, timeline,
// limitations, links, milestones, progress and state into an isolated
// in-memory database through the real handlers, serves the shipped client
// bundle against those handlers, and drives headless Chrome at phone
// (390x844) and desktop (1280x900) widths in English and Simplified
// Chinese. Counts only: taps to open comparison, columns shown, card and
// page heights, row-label alignment across columns, Differs badges per
// row, taps to focus exactly two proposals, author accept buttons inside
// the comparison and their distance from its top, horizontal overflow and
// console errors. Screenshots per viewport and language for eye reading.
// It never opens the live app.db and seeds no live activity. Build first
// so client/dist and server/dist match source.
// Run: bun scripts/step54-proposal-comparison-check.mjs
// Screenshots: $STEP54_OUT or /tmp/step54-compare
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
const outDir = process.env.STEP54_OUT || "/tmp/step54-compare";
fs.mkdirSync(outDir, { recursive: true });
let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}
const DAY = 24 * 60 * 60 * 1000;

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
  author: peer("s54-author", "Maya Rahman Chowdhury"),
  b1: peer("s54-b1", "Arif Hossain Talukder"),
  b2: peer("s54-b2", "李伟强 Weiqiang Li"),
  b3: peer("s54-b3", "Priya Das Gupta"),
  b4: peer("s54-b4", "Tanvir Ahmed Rifat"),
  b5: peer("s54-b5", "Farhana Akter Mim"),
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

// ---- Seed: one need, five long differing proposals -------------------------
const need = await call(as.author, "submitNeed", {
  title: "New members cannot tell which ecosystem projects are active, maintained and safe to try this week",
  description: "A first-week member opens the community spaces and finds dozens of project names with no reliable signal about which ones are active today, who maintains them, when they last shipped, or whether a beginner can try them without a wallet. Useful work stays hidden and the same questions repeat every day.",
  whyItMatters: "Discovery is the front door of the ecosystem. If a newcomer cannot find one active, maintained project to try in the first session, every later feature and tool is invisible to them.",
  whoExperiences: "First-week members, returning members, builders looking for testers, and Chinese-interface readers on phones",
  successDefinition: "A signed-out visitor on a phone can open one record, see who maintains it, when it last changed and what state it is in, within one minute, without an account or a wallet.",
  category: "Circuit Ecosystem",
  referenceUrl: "",
});
const proposals = [
  ["b1", {
    title: "Verified active-project directory with maintainer, state and last-change evidence on every record",
    solution: "Build a public directory where every project record carries its maintainer, current state, last-change time and evidence links, ordered by recent real activity instead of promotion. A first-week member opens one record, sees whether the project is alive, and reaches the maintainer and any open testing request in one tap, all readable on a small phone without an account or a wallet.",
    whatWillBeBuilt: "Searchable project records with maintainer and state, last-change ordering, category filters, public evidence pages, a testing-request link on every active record, and an append-only history so status changes can never be quietly rewritten by anyone.",
    technicalApproach: "Server-stored records with exact counts and cursor paging, relevance search over title and maintainer, moderation holds for link-heavy first posts, and a phone-first list that shows name, state, maintainer and last change before any long text.",
    timeline: "First public version in two weeks, testing round in week three, fixes and a second testing round in week four",
    limitations: "Maintainers must keep their own status current; the directory can show last-change evidence honestly but cannot invent activity for a quiet project, and it never ranks by payment or promotion.",
    demoUrl: "https://example.com/active-project-directory",
    repoUrl: "https://example.com/repos/active-project-directory",
  }, 2],
  ["b2", {
    title: "手机优先的活跃项目发现页：维护者、状态和最近更新一目了然，长标题完整换行",
    solution: "做一个手机优先的发现页面：每条项目记录都显示维护者、当前状态、最近更新时间和证据链接，按真实活动排序而不是按推广排序。新成员打开一条记录就能判断项目是否还活着，并一键到达维护者主页和开放的测试请求，不需要账号，也不需要钱包，长标题和长说明在小屏幕上完整换行不截断。",
    whatWillBeBuilt: "可搜索的项目记录、维护者和状态筛选、最近更新排序、公开证据页、每条活跃记录上的测试请求入口，以及只追加的历史记录，状态变化不能被悄悄改写，中文术语全站保持一致。",
    technicalApproach: "服务器存储记录并提供精确计数和游标分页，标题和维护者相关性搜索，链接过多的首次发布进入审核暂缓，手机列表先显示名称、状态、维护者和最近更新，长文本放在后面，底部导航不遮挡主要操作。",
    timeline: "一周出可读版本，第二周中文社区测试，第三周修复排版和搜索问题",
    limitations: "维护者需要自己更新状态；目录只能诚实显示最近变化的证据，不能为安静的项目编造活动，也永远不会按付款或推广排序，中文搜索只覆盖核心词词典。",
    demoUrl: "https://example.com/zh-active-projects",
    repoUrl: "",
  }, 4],
  ["b3", {
    title: "Weekly digest and guided tour instead of a directory: one short list every Monday",
    solution: "Skip the searchable directory entirely. Every Monday a short digest names at most five projects that shipped something real in the last seven days, each with one sentence on what changed and who maintains it, plus a guided three-stop tour for first-week members who do not yet know what to search for.",
    whatWillBeBuilt: "A weekly digest page with five dated entries, a three-stop guided tour for newcomers, maintainer confirmation before listing, and an archive of past digests so quiet weeks stay visibly quiet instead of being filled with promotion.",
    technicalApproach: "Editorial workflow with maintainer confirmation, exact dates on every entry, no ranking algorithm at all, and a static archive that never rewrites a past week after it has been published.",
    timeline: "First digest in five days, tour in week two, then one digest every Monday for eight weeks",
    limitations: "Coverage is deliberately narrow: at most five projects a week, so active work outside the digest stays hard to find, and the whole thing depends on one editor showing up every Monday.",
    demoUrl: "",
    repoUrl: "",
  }, 0],
  ["b4", {
    title: "Activity signals embedded in existing pages: last-change badges everywhere, no new directory",
    solution: "Do not build another page members must discover. Put a last-change badge, maintainer name and state chip on every existing project mention across the platform, so wherever a newcomer already lands, the freshness signal is already there without learning a new directory or search habit.",
    whatWillBeBuilt: "Reusable signal badges on need cards, proposal cards and profile pages, a shared last-change calculation, stale badges after thirty quiet days, and exact counts of how many records carry each state.",
    technicalApproach: "One shared signal component fed by server-computed last-change times, cached counts with honest timestamps, and layout checks at phone width so badges never push the primary action below the fold.",
    timeline: "Badges on need and proposal cards in ten days, profile pages in week three, stale rules in week four",
    limitations: "Signals help only where members already look; a project nobody mentions stays invisible, and badge freshness is only as honest as the underlying activity records.",
    demoUrl: "https://example.com/signal-badges",
    repoUrl: "https://example.com/repos/signal-badges",
  }, 6],
  ["b5", {
    title: "Maintainer self-report board with monthly check-ins and public quiet-project warnings",
    solution: "A board where maintainers check in once a month with what shipped, what is next and whether beginners can try it today. Projects that miss two check-ins are labelled quiet in public, so silence itself becomes an honest signal instead of a mystery newcomers must solve alone.",
    whatWillBeBuilt: "Monthly maintainer check-in form, public quiet labels after two missed check-ins, beginner-ready flag with evidence, and a history of every check-in that cannot be edited after the month closes.",
    technicalApproach: "Scheduled check-in windows with exact dates, append-only check-in history, rate limits against gaming, and moderation holds for link-heavy check-ins from new accounts.",
    timeline: "Check-in board in three weeks, first monthly cycle in week five, quiet labels after two cycles",
    limitations: "Monthly rhythm is slow: a project can look alive for weeks after it stops, and busy maintainers may skip check-ins even while shipping real work every day.",
    demoUrl: "",
    repoUrl: "https://example.com/repos/checkin-board",
  }, 1],
];
const made = [];
for (const [who, args, milestoneCount] of proposals) {
  const p = await call(as[who], "submitProposal", { needId: need.id, ...args });
  made.push(p);
  for (let i = 0; i < milestoneCount; i++) {
    await call(as[who], "addMilestone", { proposalId: p.id, title: `Milestone ${i + 1} for ${args.title.slice(0, 40)}: a verifiable slice members can check on a phone` });
  }
}
// Differing states and activity: p3 under review, p4 accepted then building
// with progress and a testing request, the rest stay submitted.
await call(as.author, "updateProposalStatus", { proposalId: made[2].id, status: "under_review", evidenceUrl: "", completionNote: "" });
await call(as.author, "updateProposalStatus", { proposalId: made[3].id, status: "accepted", evidenceUrl: "", completionNote: "" });
await call(as.b4, "updateProposalStatus", { proposalId: made[3].id, status: "in_progress", evidenceUrl: "", completionNote: "" });
await call(as.b4, "addProgressUpdate", {
  proposalId: made[3].id,
  content: "Badges are live on need cards in the sandbox: maintainer, state and last change now sit above the long description on a 390 pixel phone, and stale rules are next.",
  evidenceUrl: "https://example.com/signal-badges/progress-1",
});
await call(as.b4, "createTestingRequest", {
  proposalId: made[3].id,
  productName: "Signal badges on need cards, first phone testing round",
  whatToTest: "Open three need cards on your phone and say, without opening them, which project looks alive this week and why. Report the exact badge you trusted or distrusted.",
  whoCanTest: "Anyone with a phone; no account and no wallet needed to read",
  instructions: "1. Open the demo. 2. Judge three cards by badges alone. 3. Open one and check the badge against the record. 4. Report exact taps and any badge that misled you.",
  limitations: "Sandbox records only; judge the signal and layout, not real project activity.",
  demoUrl: "https://example.com/signal-badges",
  deadline: new Date(Date.now() + 4 * DAY).toISOString(),
  testerTarget: 6,
});
const cmp = await call(as.author, "compareProposals", { needId: need.id });
console.log(`seed: need=${need.id} proposals=${made.length} compareVisible=${cmp.proposals.length} totalVisible=${cmp.totalVisible}`);
check("seed 5 proposals", made.length === 5);
check("compare returns 5 visible", cmp.proposals.length === 5, `${cmp.proposals.length}`);

// ---- Serve shipped bundle against sandbox handlers --------------------------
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
const debugPort = 21000 + Math.floor(Math.random() * 2000);
const profileDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "step54-chrome-"));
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
async function shoot(name) {
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(shot.data, "base64"));
}

const MEASURE = `(() => {
  const vw = innerWidth;
  const sections = [...document.querySelectorAll("section")];
  const sec = sections.find((s) => /Compare|比较/.test(s.getAttribute("aria-label") || ""));
  if (!sec) return { found: false, overflowX: document.documentElement.scrollWidth - vw };
  const secTop = sec.getBoundingClientRect().top + scrollY;
  const cards = [...sec.querySelectorAll("article")];
  const visibleCards = cards.filter((c) => c.getBoundingClientRect().width > 0);
  const rowsOf = (card) => [...card.querySelectorAll("dt")].map((dt) => ({
    label: dt.textContent.trim().replace(/\\s+/g, " "),
    top: Math.round(dt.getBoundingClientRect().top + scrollY),
  }));
  const firstRows = visibleCards.length ? rowsOf(visibleCards[0]) : [];
  // Alignment: for each row index, spread of label tops across columns.
  let maxSpread = 0, spreadSum = 0, spreadRows = 0;
  for (let i = 0; i < firstRows.length; i++) {
    const tops = visibleCards.map((c) => rowsOf(c)[i]?.top).filter((t) => t !== undefined);
    if (tops.length > 1) {
      const spread = Math.max(...tops) - Math.min(...tops);
      maxSpread = Math.max(maxSpread, spread); spreadSum += spread; spreadRows++;
    }
  }
  const badges = [...sec.querySelectorAll("span")].filter((s) => ["Differs", "不同"].includes(s.textContent.trim()));
  const badgeRows = new Set(badges.map((b) => b.closest("dt")?.textContent.trim().replace(/\\s+/g, " ").replace(/(Differs|不同)$/, "").trim()));
  const acceptBtns = [...sec.querySelectorAll("button")].filter((b) => /Accept proposal|接受提案/.test(b.getAttribute("aria-label") || b.textContent));
  const pickBtns = [...sec.querySelectorAll("button")].filter((b) => /Pick to compare|选入对比|Remove from pair|移出对比/.test((b.getAttribute("aria-label") || "") + b.textContent));
  const winnerWords = (sec.textContent.match(/winner is|best proposal|recommended proposal|获胜者是|最佳提案|推荐提案/gi) || []).length;
  const swipe = [...sec.querySelectorAll("*")].find((e) => {
    const s = getComputedStyle(e);
    return (s.overflowX === "auto" || s.overflowX === "scroll") && e.scrollWidth > e.clientWidth + 1;
  });
  return {
    found: true, vw,
    overflowX: document.documentElement.scrollWidth - vw,
    columns: visibleCards.length,
    cardHeights: visibleCards.map((c) => Math.round(c.getBoundingClientRect().height)),
    sectionHeight: Math.round(sec.getBoundingClientRect().height),
    pageHeight: document.documentElement.scrollHeight,
    rowsPerCard: firstRows.length,
    differsBadges: badges.length,
    differsRows: badgeRows.size,
    maxRowSpread: maxSpread,
    meanRowSpread: spreadRows ? Math.round(spreadSum / spreadRows) : 0,
    acceptInside: acceptBtns.length,
    firstAcceptTopFromSection: acceptBtns.length ? Math.round(acceptBtns[0].getBoundingClientRect().top + scrollY - secTop) : null,
    pickButtons: pickBtns.length,
    pickedCount: pickBtns.filter((b) => b.getAttribute("aria-pressed") === "true").length,
    swipeScrollWidth: swipe ? swipe.scrollWidth : 0,
    swipeClientWidth: swipe ? swipe.clientWidth : 0,
    winnerWords,
  };
})()`;

const LABELS = {
  en: { compare: "Compare proposals", pick: "Pick to compare" },
  zh: { compare: "比较提案", pick: "选入对比" },
};
async function clickByText(text, nth = 0) {
  const clicked = await evaluate(`(() => {
    const wanted = ${JSON.stringify(text)};
    const els = [...document.querySelectorAll("button, a")].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 &&
        ((e.getAttribute("aria-label") || "").includes(wanted) || e.textContent.trim().replace(/\\s+/g, " ").includes(wanted));
    });
    const hit = els[${nth}];
    if (!hit) return null;
    hit.scrollIntoView({ block: "center" });
    hit.click();
    return (hit.getAttribute("aria-label") || hit.textContent.trim()).slice(0, 60);
  })()`);
  await new Promise((r) => setTimeout(r, 800));
  return clicked;
}

for (const [vpName, width, height, mobile] of [["phone", 390, 844, true], ["desktop", 1280, 900, false]]) {
  await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: mobile });
  for (const lang of ["en", "zh"]) {
    const errorsBefore = consoleErrors.length;
    await navigate("about:blank");
    await navigate(base);
    await evaluate(`document.cookie = "n2b-viewer=author; path=/"; localStorage.setItem("need2build-lang", "${lang}"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
    await navigate(base);
    await navigate(`${base}#need/NEED-0001`);
    await new Promise((r) => setTimeout(r, 700));
    let taps = 0;
    const opened = await clickByText(LABELS[lang].compare);
    if (opened) taps++;
    await evaluate(`(() => {
      const sec = [...document.querySelectorAll("section")].find((s) => /Compare|比较/.test(s.getAttribute("aria-label") || ""));
      if (sec) sec.scrollIntoView();
      return Boolean(sec);
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    const m = await evaluate(MEASURE);
    await shoot(`compare-${vpName}-${lang}`);
    console.log(`${vpName} ${lang}: tapsToOpen=${taps} columns=${m.columns} cardHeights=${(m.cardHeights || []).join(",")} sectionH=${m.sectionHeight} pageH=${m.pageHeight} rows=${m.rowsPerCard} differsRows=${m.differsRows}/${m.rowsPerCard} badges=${m.differsBadges} rowSpreadMax=${m.maxRowSpread} rowSpreadMean=${m.meanRowSpread} acceptInside=${m.acceptInside} firstAcceptFromTop=${m.firstAcceptTopFromSection} pickButtons=${m.pickButtons} swipe=${m.swipeScrollWidth}/${m.swipeClientWidth} overflowX=${m.overflowX} winnerWords=${m.winnerWords}`);
    check(`${vpName} ${lang} comparison opened in 1 tap`, taps === 1 && m.found);
    check(`${vpName} ${lang} 5 columns`, m.columns === 5, `${m.columns}`);
    check(`${vpName} ${lang} overflow 0`, m.overflowX <= 0, `${m.overflowX}`);
    check(`${vpName} ${lang} no winner declared`, m.winnerWords === 0, `${m.winnerWords}`);
    check(`${vpName} ${lang} author accept inside comparison`, m.acceptInside >= 3, `${m.acceptInside}`);
    check(`${vpName} ${lang} pick-to-compare on every column`, m.pickButtons === 5, `${m.pickButtons}`);

    // Focus exactly two: pick column 1 and column 3, then remeasure.
    let pairTaps = 0;
    if (m.pickButtons >= 3) {
      if (await clickByText(LABELS[lang].pick, 0)) pairTaps++;
      if (await clickByText(LABELS[lang].pick, 1)) pairTaps++;
      await evaluate(`(() => {
        const sec = [...document.querySelectorAll("section")].find((s) => /Compare|比较/.test(s.getAttribute("aria-label") || ""));
        if (sec) sec.scrollIntoView();
        return Boolean(sec);
      })()`);
      await new Promise((r) => setTimeout(r, 500));
      const pm = await evaluate(MEASURE);
      await shoot(`compare-pair-${vpName}-${lang}`);
      console.log(`${vpName} ${lang} pair: taps=${pairTaps} columns=${pm.columns} picked=${pm.pickedCount} sectionH=${pm.sectionHeight} differsRows=${pm.differsRows}/${pm.rowsPerCard} rowSpreadMax=${pm.maxRowSpread} acceptInside=${pm.acceptInside} overflowX=${pm.overflowX} winnerWords=${pm.winnerWords}`);
      check(`${vpName} ${lang} pair focus shows exactly 2`, pm.columns === 2, `${pm.columns}`);
      check(`${vpName} ${lang} pair focus in 2 taps`, pairTaps === 2, `${pairTaps}`);
      check(`${vpName} ${lang} pair overflow 0`, pm.overflowX <= 0, `${pm.overflowX}`);
      check(`${vpName} ${lang} pair no winner declared`, pm.winnerWords === 0, `${pm.winnerWords}`);
    }
    const errors = consoleErrors.length - errorsBefore;
    check(`${vpName} ${lang} console 0`, errors === 0, `${errors}`);
  }
}

// Author accept path end to end in the sandbox: from the comparison pair,
// one tap on Accept proposal moves that proposal to accepted and the
// comparison re-renders without its review buttons.
{
  const errorsBefore = consoleErrors.length;
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await navigate("about:blank");
  await navigate(base);
  await evaluate(`document.cookie = "n2b-viewer=author; path=/"; localStorage.setItem("need2build-lang", "en"); localStorage.setItem("need2build-start-guide-dismissed", "1"); true`);
  await navigate(base);
  await navigate(`${base}#need/NEED-0001`);
  await new Promise((r) => setTimeout(r, 700));
  await clickByText(LABELS.en.compare);
  await clickByText(LABELS.en.pick, 0);
  await clickByText(LABELS.en.pick, 1);
  const before = await evaluate(MEASURE);
  const accepted = await evaluate(`(() => {
    const sec = [...document.querySelectorAll("section")].find((x) => /Compare/.test(x.getAttribute("aria-label") || ""));
    const btn = sec && [...sec.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "").startsWith("Accept proposal"));
    if (!btn) return null;
    btn.scrollIntoView({ block: "center" });
    btn.click();
    return btn.getAttribute("aria-label");
  })()`);
  await new Promise((r) => setTimeout(r, 800));
  await new Promise((r) => setTimeout(r, 1200));
  const after = await evaluate(MEASURE);
  const cmpAfter = await call(as.author, "compareProposals", { needId: need.id });
  console.log(`accept path: pairAcceptInside=${before.acceptInside} clicked=${accepted ? 1 : 0} afterAcceptInside=${after.acceptInside} firstStatus=${cmpAfter.proposals[0].status}`);
  check("accept from comparison in 1 tap", Boolean(accepted) && cmpAfter.proposals[0].status === "accepted", cmpAfter.proposals[0].status);
  check("accept buttons drop after accept", after.acceptInside === before.acceptInside - 1, `${before.acceptInside}->${after.acceptInside}`);
  check("accept path console 0", consoleErrors.length - errorsBefore === 0);
}

// Documentation Step 54 wiring is pinned once the section ships.
const app = fs.readFileSync(path.join(root, "client/src/App.tsx"), "utf8");
const zh = fs.readFileSync(path.join(root, "client/src/zh.ts"), "utf8");
if (app.includes("Step 54 proposal comparison usability")) {
  check("documentation step 54 translated", loadZh(root).map.get("Step 54 proposal comparison usability") === "第 54 步提案比较可用性");
  check("documentation step 54 NOT VERIFIED named", app.includes("Step 54 remaining NOT VERIFIED list"));
}

console.log(`step54 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
console.log(`screenshots: ${outDir}`);
ws.close();
chrome.kill();
if (failures.length) process.exit(1);
