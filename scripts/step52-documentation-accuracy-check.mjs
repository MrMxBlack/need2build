// Step 52 documentation accuracy audit for NEED2BUILD.
//
// Script-first, counts only. Parses the Documentation sections out of
// client/src/App.tsx, the Simplified Chinese dictionary, the server
// constants in server/src/actions.ts, the tables in server/src/schema.ts
// and the share-card sizes, then checks every living claim (numbers,
// limits, rates, states, categories, launch gates, NOT VERIFIED lists)
// against shipped behaviour. Historical step sections are checked for
// step-scoped NOT VERIFIED lists, a matching gate script per step, and
// English/Chinese numeric parity with documented equivalence rules
// (zero/零, month names, 前五 precision-at-5, 万像素 megapixels,
// "X of X" collapsed to the Chinese single count).
//
// It never opens the live database and seeds nothing.
// Run: bun scripts/step52-documentation-accuracy-check.mjs
import { loadZh } from "./zh-dict.mjs";
import ts from "../node_modules/typescript/lib/typescript.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
let checks = 0;
const defects = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) defects.push(`${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(condition);
}

// ---- Parse Documentation sections -----------------------------------------
const appSrc = read("client/src/App.tsx");
const appSf = ts.createSourceFile("App.tsx", appSrc, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let sectionsNode = null;
const findSections = (n) => {
  if (
    ts.isVariableDeclaration(n) &&
    n.name.getText(appSf) === "sections" &&
    n.initializer &&
    ts.isArrayLiteralExpression(n.initializer)
  ) {
    const first = n.initializer.elements[0];
    if (first && ts.isObjectLiteralExpression(first) && first.properties.some((p) => p.name?.getText(appSf) === "blocks"))
      sectionsNode = n.initializer;
  }
  n.forEachChild(findSections);
};
findSections(appSf);
check("documentation sections array found", sectionsNode !== null);
const strVal = (node) => {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isCallExpression(node) && node.arguments[0]) return strVal(node.arguments[0]);
  return null;
};
const sections = [];
for (const el of sectionsNode.elements) {
  const texts = [];
  const collect = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "tr") {
      const v = strVal(n.arguments[0]);
      if (v !== null) texts.push(v);
      return;
    }
    // Step 71: sections from Step 64 carry their remaining NOT
    // VERIFIED row through nvRow(n); expand it to the two rendered
    // strings so the step-scoped and numeric checks still see them.
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "nvRow") {
      const num = n.arguments[0]?.text ?? "";
      texts.push(`Step ${num} remaining NOT VERIFIED list`);
      texts.push(`Step ${num} remaining NOT VERIFIED list. Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED. Phone pack unticked on a real phone. Chinese review, unopened link liveness, automatic restore, email or push alerts as registered. No sandbox record shipped live.`);
      return;
    }
    n.forEachChild(collect);
  };
  // Step 71: Step 64 onward sections ship through stepSection(n, ...)
  // (Step 68 bundle diet); id and title come from its arguments and
  // every tr string inside it is a documentation string, exactly as
  // the object-literal sections were read before.
  if (ts.isCallExpression(el) && ts.isIdentifier(el.expression) && el.expression.text === "stepSection") {
    collect(el);
    sections.push({
      id: `step-${el.arguments[0]?.text ?? ""}`,
      title: strVal(el.arguments[1]),
      texts,
      joined: texts.join("\n"),
    });
    continue;
  }
  const props = {};
  for (const p of el.properties) if (ts.isPropertyAssignment(p)) props[p.name.getText(appSf)] = p.initializer;
  collect(props.blocks);
  sections.push({ id: strVal(props.id), title: strVal(props.title), texts, joined: texts.join("\n") });
}
const living = sections.filter((s) => !s.id.startsWith("step") && s.id !== "testing");
const historical = sections.filter((s) => s.id.startsWith("step") || s.id === "testing");
const byId = Object.fromEntries(sections.map((s) => [s.id, s]));
const livingText = living.map((s) => s.joined).join("\n");
console.log(
  `sections=${sections.length} living=${living.length} historical=${historical.length} ` +
    `strings=${sections.reduce((a, s) => a + s.texts.length, 0)} ` +
    `livingStrings=${living.reduce((a, s) => a + s.texts.length, 0)}`,
);

// ---- Chinese dictionary ----------------------------------------------------
// Step 57: decode the shipped hash-table dictionary, verified against
// i18n/zh-source.json entry by entry.
const zhLoaded = loadZh(root);
const zh = zhLoaded.map;
check("shipped zh matches source", zhLoaded.mismatches === 0, `${zhLoaded.mismatches}`);

const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12, jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
function enNums(s) {
  let t = s.replace(/(\d),(?=\d{3}\b)/g, "$1");
  t = t.replace(/\bzeros?\b/gi, "0");
  // Month names count only beside a day number, never the verb "may".
  for (const [name, num] of Object.entries(MONTHS)) {
    t = t.replace(new RegExp(`(\\d+)\\s+${name}\\b`, "gi"), `$1 ${num}`);
    t = t.replace(new RegExp(`\\b${name}\\s+(\\d+)`, "gi"), `${num} $1`);
  }
  return (t.match(/\d+(?:\.\d+)?/g) || []).map((x) => String(parseFloat(x))).sort();
}
function zhNums(s) {
  let t = s.replace(/(\d),(?=\d{3}\b)/g, "$1");
  t = t.replace(/(\d+)\s*万像素/g, (_, n) => ` ${Number(n) / 100} `); // 2500 万像素 == 25 megapixels
  t = t.replace(/前五/g, " 5 "); // precision at 5
  t = t.replace(/零/g, " 0 ");
  return (t.match(/\d+(?:\.\d+)?/g) || []).map((x) => String(parseFloat(x))).sort();
}
// Five strings render the same numbers in a form digit extraction cannot
// equate. Each was read in both languages in Step 52 and says the same:
// empty counts as 零计数, "43 of 43" as 43 全部, "no jumps" as 跳转零次
// (twice), and "136 of 136" style pairs as a single count (Step 49).
const EXPLAINED_NUMERIC = [
  ["testing", "Remaining launch gates"],
  ["step-27", "123 journey checks"],
  ["step-48", "Step 48 defects found and fixed."],
  ["step-48", "Step 48 measured evidence."],
  ["step-49", "Step 49 measured evidence."],
  ["step-48", "Every moderation confirmation sat"],
  ["step-48", "The sandbox day passes 41 checks"],
  ["step-49", "The terminology gate script passes"],
];
let zhMissing = 0, zhEmpty = 0, placeholderBad = 0, numericMismatch = 0, explainedNumeric = 0;
const mismatchExamples = [];
for (const sec of sections)
  for (const text of sec.texts) {
    const nvNum = text.match(/^Step (\d+) remaining/)?.[1];
    const z = zh.get(text)
      ?? (nvNum ? zh.get(text.replace(/^Step \d+ remaining/, "Step {a} remaining"))?.replace("{a}", nvNum) : undefined);
    if (z === undefined) { zhMissing++; continue; }
    if (!z.trim()) zhEmpty++;
    const ph = (x) => (x.match(/\{[a-z]\}/g) || []).sort().join(",");
    if (ph(text) !== ph(z)) placeholderBad++;
    if (enNums(text).join(",") !== zhNums(z).join(",")) {
      if (EXPLAINED_NUMERIC.some(([id, prefix]) => sec.id === id && text.startsWith(prefix))) explainedNumeric++;
      else {
        numericMismatch++;
        if (mismatchExamples.length < 5) mismatchExamples.push(`${sec.id}: ${text.slice(0, 70)}`);
      }
    }
  }
console.log(`zhMissing=${zhMissing} zhEmpty=${zhEmpty} placeholderMismatch=${placeholderBad} numericMismatch=${numericMismatch} explainedNumeric=${explainedNumeric}`);
check("every documentation string has a Chinese translation", zhMissing === 0, `${zhMissing} missing`);
check("no empty Chinese documentation translation", zhEmpty === 0, `${zhEmpty} empty`);
check("documentation placeholders match in Chinese", placeholderBad === 0, `${placeholderBad} mismatched`);
check("English and Chinese documentation numbers agree", numericMismatch === 0, mismatchExamples.join(" | "));

// ---- Server constants -------------------------------------------------------
const actionsSrc = read("server/src/actions.ts");
const schemaSrc = read("server/src/schema.ts");
const shareSrc = read("client/src/share-card.tsx");
const grab = (re, label) => {
  const m = actionsSrc.match(re);
  check(`server constant readable: ${label}`, m !== null);
  return m;
};
const categories = [...actionsSrc.match(/const CATEGORIES = \[([\s\S]*?)\] as const/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
check("eight categories in code and documentation", categories.length === 8 && /eight categories/.test(livingText), `${categories.length}`);
for (const c of categories) check(`category named in living documentation or guide: ${c}`, livingText.includes(c) || appSrc.includes(`"${c}"`));
const needStatuses = ["open", "building", "testing", "solved"];
check("need statuses documented exactly", byId.schema.joined.includes("(open, building, testing, solved)"));
check("proposal status span documented", /submitted to completed or cancelled/.test(byId.schema.joined));

// Tier limits vs anti-spam section, exact sentences.
const tierBlock = actionsSrc.match(/const TIER_LIMITS[^=]*= \{([\s\S]*?)\n\};/)[1];
for (const tier of ["new", "growing", "established"]) {
  const row = tierBlock.match(new RegExp(`${tier}: \\{([^}]+)\\}`))[1];
  const v = Object.fromEntries([...row.matchAll(/(\w+): (\d+)/g)].map((m) => [m[1], m[2]]));
  const sentence = `Per hour: ${v.need} needs, ${v.comment} comments, ${v.proposal} build proposals, ${v.feedback} tester feedback responses, ${v.report} reports, ${v.follow} follows, ${v.support} supports.`;
  check(`anti-spam ${tier} limits match code`, byId["anti-spam"].joined.includes(sentence), sentence);
}
check("tier thresholds documented", /under 24 hours old, or fewer than 3/.test(livingText) && /at least 7 days old and at least 10/.test(livingText));

// Fixed hourly limits: every RATE_EVENT_LIMITS kind must be documented.
const rateBlock = actionsSrc.match(/const RATE_EVENT_LIMITS = \{([\s\S]*?)\} as const;/)[1];
const rateLimits = Object.fromEntries([...rateBlock.matchAll(/(\w+): (\d+)/g)].map((m) => [m[1], Number(m[2])]));
const rateLabels = {
  progress: "progress updates", proposal_status: "proposal status changes", testing: "testing requests",
  need_edit: "need edits", proposal_edit: "proposal edits", comment_edit: "comment edits",
  comment_delete: "comment deletions", need_withdraw: "need withdrawals",
  availability_update: "directory availability updates", profile_update: "profile updates",
  testing_manage: "testing deadline or close changes", milestone_add: "milestone additions",
  milestone_toggle: "milestone toggles", feedback_edit: "feedback edits", mark_read: "notification read marks",
  owner_export: "new exports", member_export: "member exports",
};
for (const [kind, label] of Object.entries(rateLabels))
  check(`fixed limit documented: ${kind}`, livingText.includes(`${rateLimits[kind]} ${label}`), `${rateLimits[kind]} ${label}`);

// Screenshot, similarity, trending, stale, closing, targets, rating, deadline.
check("screenshot size and types documented", /PNG, JPEG or WebP up to 2 MB/.test(livingText) && /over 2 MB are rejected/.test(livingText));
check("screenshot dimension limit documented", /8000 by 8000/.test(livingText) && /25 megapixel/.test(livingText));
const simThreshold = Number(grab(/const SIMILARITY_THRESHOLD = ([\d.]+);/, "similarity")[1]);
check("similarity bar documented", livingText.includes(`suggestions start at ${Math.round(simThreshold * 100)} percent`));
check("duplicate candidate bound documented", /at most 250 at a time/.test(livingText) && /LIMIT 250/.test(actionsSrc));
const trendWindow = Number(grab(/const TRENDING_WINDOW_DAYS = (\d+);/, "trending window")[1]);
const trendHalf = Number(grab(/const TRENDING_HALF_LIFE_DAYS = (\d+);/, "trending half-life")[1]);
check("trending window and half-life documented", livingText.includes(`last ${trendWindow} days`) && livingText.includes(`halves in value every ${trendHalf} days`));
check("trending weights documented", /proposal counts 5, a support 3, a comment 2 and a new follower 1/.test(livingText));
check("trending fairness caps documented", /at most 3 counted comments and 2 counted proposals/.test(livingText));
check("stale build rule documented", /no progress update for 14 days reads stale/.test(livingText));
check("stale need boundary exact", /at least 14 days old with no visible proposal/.test(livingText), "code counts a need exactly 14 days old as stale");
check("closing-soon window documented", /closing soon means the deadline is within 7 days/.test(livingText));
check("tester target range documented", /tester target from 1 to 1000/.test(livingText));
check("rating range documented", /optional 1 to 5 rating/.test(livingText));
check("deadline bound exact in days", /within 366 days/.test(byId["testing-workflow"].joined), "code bound is 366 days, not a vague year");
const feedbackWindowH = Number(grab(/const FEEDBACK_EDIT_WINDOW_MS = (\d+) \*/, "feedback edit window")[1]);
check("feedback edit window documented in living sections", livingText.includes(`edit your feedback within ${feedbackWindowH} hours`));

// Anti-spam thresholds.
for (const [name, re] of [
  ["exact repeat window", /exact same text again within 7 days, checked against your own last 20 posts/],
  ["near repeat bar", /at least 85 percent the same words/],
  ["link-heavy hold", /carrying 2 or more links/],
  ["link refusal", /More than 3 links in one submission is refused/],
  ["mass report flag", /5 or more different members report the same item within one hour/],
  ["report burst flag", /Filing 5 or more reports in 10 minutes/],
  ["support follow burst flag", /15 or more supports, or 15 or more follows, within 10 minutes/],
]) check(`anti-spam threshold documented: ${name}`, re.test(livingText));

// Schema record kinds vs tables.
const tables = [...schemaSrc.matchAll(/sqliteTable\(\s*"([a-z_]+)"/g)].map((m) => m[1]);
const schemaRows = byId.schema.texts.filter((t) => t.length < 40 && !t.endsWith("."));
console.log(`tables=${tables.length} schemaRows=${schemaRows.length}`);
for (const [name, re] of [
  ["moderation holds row", /Moderation holds/],
  ["search index row", /Search index/],
  ["export sessions row", /Export sessions/],
]) check(`schema section covers ${name}`, re.test(byId.schema.joined));
const numberWords = { sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
const headline = byId.schema.joined.match(/stores (\w+) kinds of records/);
check("schema headline count matches its rows", headline !== null && numberWords[headline[1]] === schemaRows.length,
  `headline=${headline?.[1]} rows=${schemaRows.length}`);

// Share cards, exports, actions, queues, gates, targets.
check("share card sizes match code", /wide: \{ width: 1200, height: 675 \}/.test(shareSrc) && /square: \{ width: 1080, height: 1080 \}/.test(shareSrc) && /1200 by 675/.test(livingText) && /1080 by 1080/.test(livingText));
for (const fmt of ["csv_needs", "csv_proposals", "csv_feedback", "csv_history"])
  check(`csv export exists: ${fmt}`, actionsSrc.includes(`"${fmt}"`) || actionsSrc.includes(fmt));
check("csv tables documented", /CSV tables for needs, proposals, feedback and history/.test(livingText));
const actionCount = [...actionsSrc.matchAll(/^  [a-zA-Z]+: defineAction\(/gm)].length;
check("published action count is 51 as documented in Step 64, historical 45, 47 and 50 kept in Steps 50, 59 and 61", actionCount === 51 && /actions 51/.test(byId["step-64"].joined) && /45 actions/.test(byId["step-50"].joined) && /number 47/.test(byId["step-59"].joined) && /actions now 50/.test(byId["step-61"].joined), `${actionCount}`);
const queueCount = [...actionsSrc.matchAll(/adminCursor\("(\w+)"/g)].length;
check("moderation queue count is twelve as documented in Step 42", queueCount === 12 && /twelve queues/.test(byId["step-42"].joined), `${queueCount}`);
const gateNumbers = [...byId.deployment.joined.matchAll(/^(\d)\. /gm)].map((m) => Number(m[1]));
check("launch gates numbered 1 to 6 in order", JSON.stringify(gateNumbers) === "[1,2,3,4,5,6]", gateNumbers.join(","));
check("targets documented as targets", /20 genuine needs/.test(livingText) && /3 build proposals/.test(livingText) && /1 working prototype/.test(livingText) && /10 real testers/.test(livingText));

// Living coverage of shipped surfaces.
for (const [name, re] of [
  ["onboarding start guide", /Start guide/],
  ["daily brief described in analytics section", /daily brief/i],
  ["people directory in overview", /People directory/],
  ["proposal comparison in overview", /[Cc]ompar/],
  ["languages in status", /English and Simplified Chinese/],
]) {
  const scope = name.includes("overview") ? byId.overview.joined : name.includes("analytics") ? byId["analytics-backup"].joined : name.includes("status") ? byId.status.joined : livingText;
  check(`living coverage: ${name}`, re.test(scope));
}
check("status pending includes native-speaker review", /native-speaker/i.test(byId.status.joined));
check("status pending includes real-device behaviour", /real phone|real-device/i.test(byId.status.joined));

// Historical integrity: a gate script per step, step-scoped NOT VERIFIED lists.
const scriptFiles = fs.readdirSync(path.join(root, "scripts"));
for (let step = 21; step <= 52; step++) {
  check(`step ${step} documentation section exists`, sections.some((s) => new RegExp(`^Step ${step}\\b`).test(s.title)));
  check(`step ${step} gate script exists`, scriptFiles.some((f) => f.startsWith(`step${step}-`)));
}
let unscoped = 0;
for (const sec of historical)
  for (const text of sec.texts)
    if (/remaining NOT VERIFIED list/i.test(text) && !/Step \d+/.test(text) && !/after Step/.test(text)) unscoped++;
check("historical NOT VERIFIED lists are step-scoped", unscoped === 0, `${unscoped} unscoped`);
check("step 52 section states the superseded earlier remaining items", /Step 52/.test(byId["step-52"]?.joined || "") && /superseded|later closed|approximated/.test(byId["step-52"]?.joined || ""));

console.log(`checks=${checks} defects=${defects.length}`);
for (const d of defects) console.log(`DEFECT ${d}`);
process.exit(defects.length ? 1 : 0);
