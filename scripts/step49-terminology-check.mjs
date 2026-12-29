// Step 49: Chinese terminology consistency scan for NEED2BUILD.
//
// Script-first and counts-only: parses the ZH dictionary, and for each
// core term reports how many Chinese variants its translations use, with
// at most three examples per variant. It never dumps the dictionary.
// Also counts English leftover words inside Chinese values (brand and
// format tokens such as NEED2BUILD, TapeOut, CSV, JSON, URL are allowed;
// placeholders and NEED codes are stripped first).
//
// After the Step 49 fixes this script is the gate: it exits non-zero if
// a banned variant or an unallowed English leftover reappears.
// Run: bun scripts/step49-terminology-check.mjs
import ts from "../node_modules/typescript/lib/typescript.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadZh } from "./zh-dict.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// Step 57: decode the shipped hash-table dictionary and verify it
// against i18n/zh-source.json; terminology scans the same entries.
const zhLoaded = loadZh(root);
const zh = zhLoaded.map;
if (zhLoaded.mismatches) { console.log(`zh shipped mismatches: ${zhLoaded.mismatches}`); process.exit(1); }

// Canonical term -> variants to count. `banned` variants are defects:
// mixed terminology for the same concept. Legitimate distinct concepts
// (problem vs need, review vs moderation) are counted but not banned
// unless listed.
const TERMS = [
  { en: /\bneeds?\b/i, label: "need", variants: ["需求", "需要", "诉求", "难题"], banned: ["诉求"] },
  { en: /\bproposals?\b/i, label: "proposal", variants: ["提案", "方案", "提议", "建议书"], banned: [] },
  { en: /\bbuilders?\b/i, label: "builder", variants: ["构建者", "开发者", "建设者", "搭建者", "建造者"], banned: ["建设者", "搭建者", "建造者"] },
  { en: /\btesters?\b/i, label: "tester", variants: ["测试者", "测试人员", "测试员", "体验者"], banned: ["测试员", "体验者"] },
  { en: /\bsupport(s|ed|ing|ers?)?\b/i, label: "support", variants: ["支持", "声援", "点赞", "顶"], banned: ["声援", "点赞"] },
  { en: /\bfollow(s|ed|ing|ers?)?\b/i, label: "follow", variants: ["关注", "跟随", "订阅", "追踪"], banned: ["跟随", "追踪"] },
  { en: /\bhistory\b/i, label: "history", variants: ["历史", "记录", "时间线", "历程"], banned: ["历程"] },
  { en: /\bmoderation\b/i, label: "moderation", variants: ["审核", "内容管理", "版主", "管理"], banned: ["版主"] },
  { en: /\bholds?\b/i, label: "hold", variants: ["暂缓", "拦截", "待审", "扣留", "暂扣", "保留"], banned: ["扣留", "暂扣"] },
  { en: /\bworkspace\b/i, label: "workspace", variants: ["工作区", "工作台", "工作空间"], banned: ["工作空间"] },
  { en: /\bsolutions?\b/i, label: "solution", variants: ["解决方案", "方案", "解法", "解决办法"], banned: ["解法", "解决办法"] },
  { en: /\bevidence\b/i, label: "evidence", variants: ["证据", "证明", "凭证", "佐证"], banned: ["凭证", "佐证"] },
];

let defects = 0;
console.log(`zh entries scanned: ${zh.size}`);
for (const term of TERMS) {
  const matching = [...zh.entries()].filter(([en]) => term.en.test(en));
  const parts = [];
  for (const variant of term.variants) {
    const hits = matching.filter(([, value]) => value.includes(variant));
    if (!hits.length) continue;
    const isBanned = term.banned.includes(variant);
    if (isBanned) defects += hits.length;
    parts.push(`${variant}=${hits.length}${isBanned ? " BANNED" : ""}`);
    if (isBanned)
      for (const [en, value] of hits.slice(0, 3)) console.log(`  defect[${term.label}/${variant}] ${JSON.stringify(en.slice(0,110))} => ${JSON.stringify(value.slice(0,110))}`);
  }
  // Translations of this term using none of the known variants: sample
  // a few so a new variant cannot hide.
  const none = matching.filter(([, value]) => !term.variants.some((v) => value.includes(v)));
  console.log(`${term.label}: keys=${matching.length} ${parts.join(" ")} none-of-variants=${none.length}`);
  for (const [en, value] of none.slice(0, 3)) console.log(`  sample[${term.label}/none] ${JSON.stringify(en.slice(0,110))} => ${JSON.stringify(value.slice(0,110))}`);
}

// English leftovers inside Chinese values.
const ALLOWED = new Set([
  // Brand, format and platform proper nouns, plus the deliberate
  // NOT VERIFIED stamp Rohan keeps in English in both languages.
  "NEED2BUILD", "TapeOut", "NEED", "CSV", "JSON", "URL", "ID", "EN",
  "X", "OK", "API", "UTC", "ISO", "PDF", "PNG", "JPG", "JPEG", "WebP",
  "GIF", "SVG", "HTML", "Markdown", "GitHub", "Telegram", "Discord",
  "Space", "Android", "iOS", "Windows", "macOS", "Linux", "README",
  "Rohan", "NAND", "English", "NOT", "VERIFIED",
  "javascript", "data", "ftp", "IPv6", "http", "https", // Step 62: scheme names in the Step 59 link warnings
]);
const leftoverWords = new Map();
for (const [en, value] of zh) {
  if (en.length > 200) continue; // long Documentation prose: technical proper terms are legitimate there
  const cleaned = value
    .replace(/\{\w+\}/g, " ")
    .replace(/NEED-\d+/g, " ")
    .replace(/https?:\/\/(\S*)/g, " ") // scheme tokens, with or without a host
    .replace(/tapeout\.net/g, " ") // Step 62: the literal real domain named in the Step 59 warning
    .replace(/#[a-z]+\//g, " "); // link shapes such as #need/ and #proposal/
  for (const m of cleaned.matchAll(/[A-Za-z][A-Za-z0-9]{2,}/g)) {
    const word = m[0];
    if (ALLOWED.has(word)) continue;
    if (!leftoverWords.has(word)) leftoverWords.set(word, []);
    leftoverWords.get(word).push([en, value]);
  }
}
const leftoverTotal = [...leftoverWords.values()].reduce((n, hits) => n + hits.length, 0);
console.log(`english leftover occurrences: ${leftoverTotal} across ${leftoverWords.size} distinct words`);
for (const [word, hits] of [...leftoverWords.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`  leftover ${word}=${hits.length}`);
  for (const [en, value] of hits.slice(0, 2)) console.log(`    ${JSON.stringify(en.slice(0,110))} => ${JSON.stringify(value.slice(0,110))}`);
}

// Global bans: these variants must not appear in any Chinese value,
// whatever the English key says. (扣留 stays allowed only as the verb
// "withhold a notification"; the hold-term rule above bans it there.)
for (const banned of ["建设者", "暂扣"]) {
  const hits = [...zh.values()].filter((v) => v.includes(banned)).length;
  console.log(`global banned ${banned}: ${hits} entries`);
  defects += hits;
}
// Proposal must read 提案, never bare 方案 (that is the short form of
// solution, 解决方案): a proposal key whose value carries standalone
// 方案, no 提案 and no solution word in the key is a conflation defect.
const conflated = [...zh.entries()].filter(
  ([en, value]) =>
    /\bproposals?\b/i.test(en) &&
    !/\bsolutions?\b/i.test(en) &&
    /(?<!解决)方案/.test(value) &&
    !value.includes("提案"),
);
console.log(`proposal-as-方案 conflations: ${conflated.length}`);
for (const [en, value] of conflated.slice(0, 3))
  console.log(`  defect[proposal/方案] ${JSON.stringify(en.slice(0, 110))} => ${JSON.stringify(value.slice(0, 110))}`);
defects += conflated.length;
defects += leftoverTotal;
console.log(`banned-variant defects: ${defects}`);
if (defects > 0) process.exit(1);
console.log("terminology gate OK: no banned variants");
