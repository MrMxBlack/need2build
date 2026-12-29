// Step 45 phone crowding and empty-state dead space: static invariants.
// Visual before/after proof is the audit probe captures in EN and ZH.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadZh } from "./zh-dict.mjs";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
let checks = 0; const failures = [];
const check = (name, cond) => { checks++; if (!cond) failures.push(name); };
const app = read("client/src/App.tsx"), zh = read("client/src/zh.ts");
check("explore phone selects", app.includes('id="filter-needs-mobile"') && app.includes('id="category-filter-mobile"'));
check("explore chips desktop only", app.includes('hidden flex-wrap gap-1.5 md:mt-4 md:flex'));
check("testing phone selects", app.includes('id="testing-filter-mobile"') && app.includes('id="testing-category-mobile"'));
// Step 56: expectation updated after proof. Step 51 widened the first
// People filter column (grid-cols-[1.25fr_1fr_1fr]) so its label holds
// one line; the row is still one 3-column row on phone. The old exact
// class string was stale, the layout invariant was not.
check("people one row phone", app.includes('grid grid-cols-[1.25fr_1fr_1fr] gap-1.5 md:mt-5 md:flex'));
check("guide component", app.includes("function NextActionGuide"));
// Step 62: shipped zh.ts joins values with phrase tokens (Step 61), so
// translation presence is proven by exact decoded key lookup, stronger
// than the old raw substring scan.
const zhMap = loadZh(root).map;
for (const [t, z] of [["How the first proposal happens", "第一个提案如何诞生"], ["How the first solution gets here", "第一个解决方案如何进入这里"], ["How alerts start", "提醒如何开始"]])
  check(`guide ${t}`, app.includes(`title={tr("${t}")}`) && zhMap.get(t) === z);
check("documentation step 45", app.includes("Step 45 phone crowding"));
check("documentation step 45 translated", zhMap.get("Step 45 phone crowding and empty-state dead space") === "第 45 步：手机拥挤与空状态空白");
check("no seeded activity claim", app.includes("no seeded live activity exists, and public sharing stays off"));
console.log(`step45 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
if (failures.length) process.exit(1);
