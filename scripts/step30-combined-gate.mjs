// Step 30 combined gate and honest remaining list.
//
// One gate that re-runs, in full and as separate processes so nothing is
// shared or skipped:
//   - Step 25 final gate: blueprint acceptance journey, hidden, withdrawn,
//     held and suspended privacy, anonymous and non-owner refusal,
//     malformed input across all 43 actions, counts reconciled against
//     SQL, dead-control scan and i18n parity.
//   - Step 26 real-use hardening checks.
//   - Step 27 deep real-use journey (all 43 actions exercised).
//   - Step 28 time, data and damaged stored-state checks.
//   - Step 29 owner operation and moderation checks.
// Plus Step 30's own documentation checks: the exercised list, the
// untested NOT VERIFIED list, the ordered remaining list, exact final
// numbers matching this run, launch invite placeholders, public sharing
// staying off, and no unsafe HTML sink.
//
// Every sub-gate runs against its own isolated in-memory sandbox built
// from the shipped migrations. This script never opens the live app.db,
// writes no live record and seeds no activity. Build first so
// server/dist/actions.js matches the shipped source.
// Run: bun scripts/step30-combined-gate.mjs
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
function parseJsonGate(run) {
  try {
    return JSON.parse(run.stdout);
  } catch {
    return null;
  }
}
function parseLineGate(run, label) {
  const match = run.stdout.match(
    new RegExp(`${label} checks: (\\d+), failures: (\\d+)(?:, action calls: (\\d+))?`),
  );
  if (!match) return null;
  return {
    checks: Number(match[1]),
    failures: Number(match[2]),
    actionCalls: match[3] ? Number(match[3]) : null,
  };
}

const startedAt = Date.now();
const step25Run = runGate("step25-final-gate.mjs");
const step26Run = runGate("step26-real-use-check.mjs");
const step27Run = runGate("step27-real-use-journey.mjs");
const step28Run = runGate("step28-time-data-check.mjs");
const step29Run = runGate("step29-owner-moderation-check.mjs");

const step25 = parseJsonGate(step25Run);
const step26 = parseLineGate(step26Run, "step26");
const step27 = parseJsonGate(step27Run);
const step28 = parseLineGate(step28Run, "step28");
const step29 = parseLineGate(step29Run, "step29");

// 1 to 5: every sub-gate ran in full and passed with zero failures.
check("step25 blueprint privacy refusal malformed counts dead-control gate passes",
  step25Run.ok && step25 !== null && step25.failures.length === 0 && step25.checks > 0,
  step25Run.detail ?? JSON.stringify(step25?.failures ?? null));
check("step26 regression passes in full",
  step26Run.ok && step26 !== null && step26.failures === 0 && step26.checks > 0,
  step26Run.detail ?? step26Run.stdout.slice(-300));
check("step27 regression passes in full",
  step27Run.ok && step27 !== null && step27.failures.length === 0 && step27.checks > 0,
  step27Run.detail ?? JSON.stringify(step27?.failures ?? null));
check("step28 regression passes in full",
  step28Run.ok && step28 !== null && step28.failures === 0 && step28.checks > 0,
  step28Run.detail ?? step28Run.stdout.slice(-300));
check("step29 regression passes in full",
  step29Run.ok && step29 !== null && step29.failures === 0 && step29.checks > 0,
  step29Run.detail ?? step29Run.stdout.slice(-300));

// 6 to 10: exact shape of the combined evidence.
check("malformed input rejected across all 43 actions",
  step25?.actions === 43 && step25?.malformedRejected === 172,
  JSON.stringify({ actions: step25?.actions, malformedRejected: step25?.malformedRejected }));
check("step27 exercised every published action",
  step27?.exercisedCount === 43 && step27?.allActions === 43 &&
    Array.isArray(step27?.missingActions) && step27.missingActions.length === 0,
  JSON.stringify({ exercised: step27?.exercisedCount, missing: step27?.missingActions }));
check("step29 moderation drive action calls exact",
  step29?.actionCalls === 214, String(step29?.actionCalls));
check("dead-control scan exact shape with no dead control",
  step25?.controls?.buttons === 232 && step25?.controls?.links === 18 &&
    step25?.controls?.forms === 12 && step25?.controls?.fields === 70,
  JSON.stringify(step25?.controls ?? null));
check("i18n parity clean in combined gate",
  step25?.i18n?.keys > 2022 && step25?.i18n?.missing === 0 &&
    step25?.i18n?.empty === 0 && step25?.i18n?.placeholders === 0,
  JSON.stringify(step25?.i18n ?? null));

// 11 to 20: Step 30 documentation tells the truth about this run.
const app = read("client/src/App.tsx");
const share = read("client/src/share-card.tsx");
const zhMap = loadZh(root).map; // Step 64: decoded lookup, not raw scan
const step30Start = app.indexOf("stepSection(30,");
const deploymentStart = app.indexOf('id: "deployment"', step30Start);
const step30 = step30Start >= 0 && deploymentStart > step30Start
  ? app.slice(step30Start, deploymentStart)
  : "";

check("step 30 documentation section present", step30.length > 0);
check("step 30 exercised list present", step30.includes("Step 30 exercised list"));
check("step 30 untested NOT VERIFIED list present",
  step30.includes("Step 30 untested NOT VERIFIED list") && step30.includes("NOT VERIFIED"));
const remainingLabels = [
  "Remaining 1: owner enables public sharing only when he decides",
  "Remaining 2: visitor retest after sharing is enabled",
  "Remaining 3: real community activity verification as it arrives",
  "Remaining 4: signed-in owner visual check",
  "Remaining 5: external link liveness",
  "Remaining 6: real-phone screenshot publishing",
  "Remaining 7: real-phone keyboard behaviour",
  "Remaining 8: landscape behaviour",
  "Remaining 9: enlarged text behaviour",
  "Remaining 10: live load",
];
const remainingPositions = remainingLabels.map((label) => step30.indexOf(label));
check("ordered remaining list present in exact order",
  remainingPositions.every((pos) => pos >= 0) &&
    remainingPositions.every((pos, i) => i === 0 || pos > remainingPositions[i - 1]),
  remainingPositions.join(","));
check("public sharing stays off stated in step 30",
  step30.includes("public sharing stays off"));
check("live record and honest counts stated in step 30",
  step30.includes("NEED-0001") && step30.includes("1, 0, 0, 0") &&
    step30.includes("two timeline events") && step30.includes("no seeded activity"));
check("launch invite placeholders still marked in both languages",
  app.includes("[PASTE THE REAL PUBLIC LINK HERE]") &&
    app.includes("[在此粘贴真实公开链接]"));
check("no unsafe HTML sink in client",
  !app.includes("dangerouslySetInnerHTML") && !share.includes("dangerouslySetInnerHTML") &&
    !app.includes(".innerHTML") && !share.includes(".innerHTML"));

const subTotal =
  (step25?.checks ?? 0) + (step26?.checks ?? 0) + (step27?.checks ?? 0) +
  (step28?.checks ?? 0) + (step29?.checks ?? 0);
// This gate's own checks are exactly the 20 check() calls above and below:
// the measured-evidence sentence in Documentation must carry the total
// this run actually produced, so a stale number fails the gate.
const ownChecks = 20;
const combinedTotal = subTotal + ownChecks;
const i18nKeysFormatted = (step25?.i18n?.keys ?? 0).toLocaleString("en-US");
check("documentation exact final numbers match this run",
  step30.includes(`${combinedTotal} combined checks`) &&
    step30.includes(`${step25?.checks} Step 25`) &&
    step30.includes(`${step26?.checks} Step 26`) &&
    step30.includes(`${step27?.checks} Step 27`) &&
    step30.includes(`${step28?.checks} Step 28`) &&
    step30.includes(`${step29?.checks} Step 29`) &&
    step30.includes(`${ownChecks} Step 30`) &&
    step30.includes(`${i18nKeysFormatted} interface keys`),
  JSON.stringify({ combinedTotal, subTotal, i18nKeysFormatted }));
check("step 30 title translated in Simplified Chinese dictionary",
  zhMap.get("Step 30 combined gate and honest remaining list") === "第 30 步：组合门槛与诚实剩余清单");

console.log(JSON.stringify({
  checks,
  failures,
  subGates: {
    step25: step25?.checks ?? null,
    step26: step26?.checks ?? null,
    step27: step27?.checks ?? null,
    step28: step28?.checks ?? null,
    step29: step29?.checks ?? null,
  },
  subTotal,
  ownChecks,
  combinedTotal,
  actions: step25?.actions ?? null,
  malformedRejected: step25?.malformedRejected ?? null,
  step27ActionCalls: step27?.actionCalls ?? null,
  step29ActionCalls: step29?.actionCalls ?? null,
  controls: step25?.controls ?? null,
  i18n: step25?.i18n ?? null,
  reconciled: step25?.reconciled ?? null,
  durationMs: Date.now() - startedAt,
}, null, 2));
if (checks !== ownChecks) {
  console.log(`FAIL own check count drifted: counted ${checks}, documented ${ownChecks}`);
  process.exitCode = 1;
}
if (failures.length) process.exitCode = 1;
