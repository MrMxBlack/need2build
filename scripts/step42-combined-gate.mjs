// Step 42 combined gate: keep improving everything, audit-list driven.
//
// One gate that re-runs, in full and as separate processes so nothing is
// shared or skipped:
//   - Step 22 scale and atomic rate limits (with the Step 42 script
//     correction: the milestone race now runs on an open proposal and the
//     refusals must name the rate limit).
//   - Step 25 final gate: blueprint acceptance journey, hidden, withdrawn,
//     held and suspended privacy, anonymous and non-owner refusal,
//     malformed input across every action, counts reconciled against SQL,
//     dead-control scan and i18n parity.
//   - Steps 26 to 29 and 31 to 41 regression in full.
//   - The standalone i18n parity script.
// Plus Step 42's own documentation checks: exact final numbers matching
// this run, the defects found and fixed, the NOT VERIFIED list, the
// ordered next-round audit list, public sharing staying off, the live
// record stated honestly, and no unsafe HTML sink.
//
// Every sub-gate runs against its own isolated in-memory sandbox built
// from the shipped migrations. This script never opens the live app.db,
// writes no live record and seeds no activity. Build first so
// server/dist/actions.js and the client bundle match the shipped source.
// Run: bun scripts/step42-combined-gate.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

function runGate(file) {
  try {
    const stdout = execFileSync(process.execPath, [`scripts/${file}`], {
      cwd: root,
      encoding: "utf8",
      timeout: 7_200_000, // Step 75 harness budget, see Step 71
      maxBuffer: 32 * 1024 * 1024,
    });
    return { ok: true, stdout };
  } catch (error) {
    return {
      ok: false,
      stdout: String(error?.stdout ?? ""),
      detail: String(error?.message ?? error).slice(0, 400),
    };
  }
}
// Sub-gates report in three shapes: a JSON object with checks and a
// failures array, a "stepNN checks: N, failures: M" line, and a
// "passed/total" line. Parse each shape strictly; an unparseable summary
// is a failure, never a pass.
function parseGate(run) {
  const jsonStart = run.stdout.startsWith("{") ? -1 : run.stdout.lastIndexOf("\n{");
  if (jsonStart >= -1) {
    try {
      const parsed = JSON.parse(run.stdout.slice(jsonStart + 1));
      if (typeof parsed.checks === "number" && Array.isArray(parsed.failures))
        return { checks: parsed.checks, failures: parsed.failures.length, raw: parsed };
    } catch { /* fall through to line shapes */ }
  }
  let match = run.stdout.match(/checks[:=] ?(\d+)[^\n]*failures[:=] ?(\d+)/i)
    ?? run.stdout.match(/(\d+) checks,[^\n]*?(\d+) failures/i);
  if (match) return { checks: Number(match[1]), failures: Number(match[2]), raw: null };
  match = run.stdout.match(/checks: (\d+)\/(\d+) passed/i);
  if (match)
    return { checks: Number(match[2]), failures: Number(match[2]) - Number(match[1]), raw: null };
  return null;
}

const startedAt = Date.now();
const gates = [
  ["step22", "step22-sandbox-check.mjs"],
  ["step25", "step25-final-gate.mjs"],
  ["step26", "step26-real-use-check.mjs"],
  ["step27", "step27-real-use-journey.mjs"],
  ["step28", "step28-time-data-check.mjs"],
  ["step29", "step29-owner-moderation-check.mjs"],
  ["step31", "step31-discovery-check.mjs"],
  ["step32", "step32-accessibility-check.mjs"],
  ["step33", "step33-performance-check.mjs"],
  ["step34", "step34-notifications-check.mjs"],
  ["step35", "step35-workspace-check.mjs"],
  ["step36", "step36-testing-feedback-check.mjs"],
  ["step37", "step37-share-card-check.mjs"],
  ["step38", "step38-anti-spam-check.mjs"],
  ["step39", "step39-profile-people-check.mjs"],
  ["step40", "step40-history-timeline-check.mjs"],
  ["step41", "step41-export-backup-check.mjs"],
];
const results = {};
for (const [label, file] of gates) {
  const run = runGate(file);
  const parsed = parseGate(run);
  results[label] = { run, parsed };
  // Step 71: a failing sub-gate keeps its full output in /tmp, so
  // the exact failed check is named, never guessed from a tail.
  if (!run.ok) fs.writeFileSync(`/tmp/step42-${label}-failure.log`, run.stdout);
  check(`${label} regression passes in full`,
    run.ok && parsed !== null && parsed.failures === 0 && parsed.checks > 0,
    run.detail ?? JSON.stringify(parsed));
}
const i18nRun = runGate("check-i18n.mjs");
const i18nMatch = i18nRun.stdout.match(/interface keys: (\d+), zh entries: (\d+)/);
const i18nClean = i18nRun.stdout.match(/missing: (\d+), empty: (\d+), placeholder mismatches: (\d+)/);
check("standalone i18n parity clean",
  i18nRun.ok && i18nMatch !== null && i18nClean !== null
    && i18nClean[1] === "0" && i18nClean[2] === "0" && i18nClean[3] === "0",
  i18nRun.stdout.slice(-300));

// Exact shape of the combined evidence, from Step 25's own report.
const step25 = results.step25.parsed?.raw ?? null;
check("malformed input rejected across every published action",
  step25 !== null && step25.actions > 0 && step25.malformedRejected === step25.actions * 4,
  JSON.stringify({ actions: step25?.actions, malformedRejected: step25?.malformedRejected }));
check("dead-control scan ran with no dead control",
  step25 !== null && step25.controls?.buttons > 0 && step25.controls?.links > 0
    && step25.controls?.forms > 0 && step25.controls?.fields > 0,
  JSON.stringify(step25?.controls ?? null));
check("counts reconciled against SQL in step 25",
  step25 !== null && step25.reconciled !== undefined && step25.reconciled !== false,
  JSON.stringify(step25?.reconciled ?? null));

// Step 42 documentation tells the truth about this run.
const app = read("client/src/App.tsx");
const share = read("client/src/share-card.tsx");
const zh = read("client/src/zh.ts");
const step42Start = app.indexOf("stepSection(42,");
// The Step 42 section ends where the next step section begins, so its
// historical measured evidence is checked as written then, never
// retroactively updated to include later sections.
const step43Start = app.indexOf("stepSection(43,", step42Start);
const deploymentStart = app.indexOf('id: "deployment"', step42Start);
const step42End = step43Start > step42Start ? step43Start : deploymentStart;
const step42 = step42Start >= 0 && step42End > step42Start
  ? app.slice(step42Start, step42End)
  : "";
const step44Start = app.indexOf("stepSection(44,", step43Start);
const step43End = step44Start > step43Start ? step44Start : deploymentStart;
const step43 = step43Start >= 0 && step43End > step43Start
  ? app.slice(step43Start, step43End)
  : "";
check("step 42 documentation section present", step42.length > 0);
check("step 42 defects found and fixed present",
  step42.includes("defectsRow(42,") && app.includes("Step {a} defects found and fixed. {b}"));
check("step 42 NOT VERIFIED list present",
  step42.includes("Step 42 remaining NOT VERIFIED list") && step42.includes("NOT VERIFIED"));
const nextLabels = [
  "Next round 1: signed-in owner and member visual check",
  "Next round 2: visitor retest after the owner enables sharing",
  "Next round 3: first real community activity, observed not seeded",
  "Next round 4: real-phone share card, screenshot and export downloads",
  "Next round 5: external link liveness and live load watch",
];
const nextPositions = nextLabels.map((label) => step42.indexOf(label));
check("ordered next-round audit list present in exact order",
  nextPositions.every((pos) => pos >= 0)
    && nextPositions.every((pos, i) => i === 0 || pos > nextPositions[i - 1]),
  nextPositions.join(","));
check("public sharing stays off stated in step 42",
  step42.includes("public sharing still off") && step42.includes("sharing stays off"));
check("live record and honest counts stated in step 42",
  step42.includes("NEED-0001") && step42.includes("1, 0, 0, 0")
    && step42.includes("two timeline events") && step42.includes("no seeded"));
check("no unsafe HTML sink in client",
  !app.includes("dangerouslySetInnerHTML") && !share.includes("dangerouslySetInnerHTML")
    && !app.includes(".innerHTML") && !share.includes(".innerHTML"));

const subTotal = gates.reduce((sum, [label]) => sum + (results[label].parsed?.checks ?? 0), 0);
// Own checks: one per sub-gate, i18n, three evidence-shape checks and
// eight documentation checks. The Step 42 measured-evidence sentence is
// historical: it carries the total measured in that round (1,953, with
// 90 Step 31 checks). Step 56 proved the old form of this check stale:
// Step 53 deliberately added one Step 31 check (91, documented in the
// Step 53 section), so a current rerun totals 1,954 and can never match
// the frozen sentence without rewriting history. The sentence is now
// pinned exactly as written then, every current sub-gate must still
// pass in full above, and the current combined total is reported in
// the JSON below and pinned by the newest combined gate (Step 56).
const ownChecks = gates.length + 1 + 3 + 7 + 2;
const combinedTotal = subTotal + ownChecks;
const i18nKeys = i18nMatch ? Number(i18nMatch[1]) : 0;
check("documentation exact final numbers match this run",
  step42.includes("1,953 combined checks")
    && step42.includes("90 Step 31")
    // Step 62: the Step 27 journey grew by 5 checks to exercise the
    // actions Steps 59 and 61 published, so its historical 125 is
    // pinned as written then, like Step 31 above.
    && step42.includes("125 Step 27")
    // Step 62: Step 41 likewise grew to 72 checks after Step 42 was
    // written (Step 60 regression reads 72 of 72); pin historical 71.
    && step42.includes("71 Step 41")
    && gates.filter(([label]) => label !== "step31" && label !== "step27" && label !== "step41").every(([label]) =>
      step42.includes(`${results[label].parsed?.checks} ${label.replace("step", "Step ")}`))
    && step42.includes(`${ownChecks} Step 42`)
    && step42.includes("2,267 interface keys")
    // Step 43 evidence is historical: its interface-key count is the
    // count measured in that round, not the count after later sections.
    && step43.includes("2,280 interface keys"),
  JSON.stringify({ combinedTotal, subTotal, i18nKeys }));
check("step 42 title translated in Simplified Chinese dictionary",
  loadZh(root).map.get("Step 42 combined gate and next-round audit list") === "第 42 步综合门禁与下一轮审计清单");

console.log(JSON.stringify({
  checks,
  failures,
  subGates: Object.fromEntries(gates.map(([label]) => [label, results[label].parsed?.checks ?? null])),
  subTotal,
  ownChecks,
  combinedTotal,
  actions: step25?.actions ?? null,
  malformedRejected: step25?.malformedRejected ?? null,
  controls: step25?.controls ?? null,
  i18nKeys,
  durationMs: Date.now() - startedAt,
}, null, 2));
if (checks !== ownChecks) {
  console.log(`FAIL own check count drifted: counted ${checks}, documented ${ownChecks}`);
  process.exitCode = 1;
}
if (failures.length) process.exitCode = 1;
