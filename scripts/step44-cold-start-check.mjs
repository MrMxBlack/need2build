// Step 44 cold start: first phone screen carries trust facts, three role
// first actions and the latest real record line. Static invariants plus
// i18n parity; visual before/after proof is the audit probe captures.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadZh } from "./zh-dict.mjs";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
let checks = 0; const failures = [];
const check = (name, cond) => { checks++; if (!cond) failures.push(name); };
const app = read("client/src/App.tsx"), zh = read("client/src/zh.ts"), css = read("client/src/theme.css");
const hero = app.slice(app.indexOf("function HomeView"), app.indexOf("function HomeView") + 6000);
for (const s of ["Independent, not official TapeOut", "No wallet, ever", "Browsing needs no account",
  "Choose your first action", "I have a problem", "I can build", "I can test",
  "Open the latest record {a}: {b}", "firstRecent"])
  check(`hero carries ${s}`, hero.includes(s));
check("role actions one tap each", hero.includes('go("submit")') && hero.includes('go("explore")') && hero.includes('goBuilds("testing")'));
check("record line only from real recent need", hero.includes("const firstRecent = d?.recent[0];") && hero.includes("{firstRecent ? ("));
check("trust before counts", hero.indexOf("No wallet, ever") >= 0 && hero.indexOf("No wallet, ever") < hero.indexOf("heroLedgerCls"));
check("phone hero smaller", css.includes("clamp(2rem, 9vw, 4.15rem)"));
check("documentation step 44", app.includes("Step 44 first visitor cold start"));
// Step 62: shipped zh.ts joins values with phrase tokens (Step 61), so
// translation presence is proven by exact decoded key lookup, stronger
// than the old raw substring scan.
const zhMap = loadZh(root).map;
check("documentation step 44 translated", zhMap.get("Step 44 first visitor cold start and premium design proof") === "第 44 步：新访客冷启动与高级设计验证");
for (const [en, s] of [["Independent, not official TapeOut", "独立项目，非 TapeOut 官方"], ["No wallet, ever", "永不需要钱包"], ["Browsing needs no account", "浏览无需账号"], ["Choose your first action", "选择你的第一步"]])
  check(`zh has ${s}`, zhMap.get(en) === s);
console.log(`step44 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
if (failures.length) process.exit(1);
