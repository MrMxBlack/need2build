// Step 26 real-use hardening checks.
//
// Pure device-state unit checks plus source wiring checks for the defects
// found by eye-checking phone surfaces and tracing async completions:
// damaged device storage, double submit, late results overwriting newer
// writing, navigation double-tap, clipboard/download completion after
// leaving a view, stale language notices, sticky progress under the
// masthead, blocked pinch zoom and crowded phone controls.
//
// It never opens the live app.db and writes no records anywhere.
// Run: bun scripts/step26-real-use-check.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createLatestGuard,
  parseStoredGuideDismissed,
  parseStoredLanguage,
  parseStoredNeedDraft,
} from "../client/src/device-state.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const app = read("client/src/App.tsx");
const share = read("client/src/share-card.tsx");
const theme = read("client/src/theme.css");
const indexHtml = read("client/index.html");
const i18n = read("client/src/i18n.tsx");

let checks = 0;
const failures = [];
function check(name, condition, detail = "") {
  checks++;
  if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
}
const has = (name, source, needle) => check(name, source.includes(needle), `missing ${needle.slice(0, 90)}`);
const lacks = (name, source, needle) => check(name, !source.includes(needle), `still has ${needle.slice(0, 90)}`);

// ---- Damaged device-stored state --------------------------------------
check("language null is clean English", parseStoredLanguage(null).lang === "en" && !parseStoredLanguage(null).damaged);
check("language zh is kept", parseStoredLanguage("zh").lang === "zh" && !parseStoredLanguage("zh").damaged);
check("language junk is damaged English", parseStoredLanguage("zh ").lang === "en" && parseStoredLanguage("zh ").damaged);
check("language script payload is damaged", parseStoredLanguage("<script>").damaged);
check("guide null is clean shown", !parseStoredGuideDismissed(null).dismissed && !parseStoredGuideDismissed(null).damaged);
check("guide 1 is clean dismissed", parseStoredGuideDismissed("1").dismissed && !parseStoredGuideDismissed("1").damaged);
check("guide 0 is clean shown", !parseStoredGuideDismissed("0").dismissed && !parseStoredGuideDismissed("0").damaged);
check("guide junk is damaged shown", !parseStoredGuideDismissed("yes").dismissed && parseStoredGuideDismissed("yes").damaged);

const categories = ["Developer Tools", "Other"];
const goodDraft = {
  values: {
    title: "A real phone problem",
    description: "What happens today, step by step, with enough detail.",
    why: "It costs time every day.",
    who: "New mobile creators",
    success: "One tap shows the result.",
    category: "Developer Tools",
    referenceUrl: "",
  },
  savedAt: "2026-12-25T00:00:00.000Z",
};
const now = Date.parse("2026-12-25T01:00:00.000Z");
const parsedGood = parseStoredNeedDraft(JSON.stringify(goodDraft), categories, now);
check("good draft survives", parsedGood.draft?.values.title === goodDraft.values.title && !parsedGood.damaged);
check("draft null is clean", parseStoredNeedDraft(null, categories, now).draft === null && !parseStoredNeedDraft(null, categories, now).damaged);
check("draft invalid JSON is damaged", parseStoredNeedDraft("{no", categories, now).damaged);
check("draft array is damaged", parseStoredNeedDraft("[]", categories, now).damaged);
check(
  "draft wrong field type is damaged",
  parseStoredNeedDraft(JSON.stringify({ ...goodDraft, values: { ...goodDraft.values, title: 7 } }), categories, now).damaged,
);
check(
  "draft unknown category is damaged",
  parseStoredNeedDraft(JSON.stringify({ ...goodDraft, values: { ...goodDraft.values, category: "Nope" } }), categories, now).damaged,
);
check(
  "draft overlong title is damaged, not truncated",
  parseStoredNeedDraft(
    JSON.stringify({ ...goodDraft, values: { ...goodDraft.values, title: "x".repeat(101) } }),
    categories,
    now,
  ).draft === null,
);
check(
  "draft invalid date is damaged",
  parseStoredNeedDraft(JSON.stringify({ ...goodDraft, savedAt: "not a date" }), categories, now).damaged,
);
check(
  "draft future date is damaged",
  parseStoredNeedDraft(JSON.stringify({ ...goodDraft, savedAt: "2027-01-01T00:00:00.000Z" }), categories, now).damaged,
);
check("draft huge raw value is damaged", parseStoredNeedDraft("x".repeat(40_000), categories, now).damaged);
const extra = parseStoredNeedDraft(
  JSON.stringify({ ...goodDraft, injected: "<script>", values: { ...goodDraft.values, extra: "x" } }),
  categories,
  now,
);
check("draft extra keys are stripped with damage flag", extra.damaged && extra.draft !== null && !("injected" in extra.draft));
const controls = parseStoredNeedDraft(
  JSON.stringify({ ...goodDraft, values: { ...goodDraft.values, title: "A\u0000real problem" } }),
  categories,
  now,
);
check("draft control characters are stripped", controls.damaged && controls.draft?.values.title === "Areal problem");

// ---- Latest-operation guard -------------------------------------------
const guard = createLatestGuard();
const first = guard.begin();
const second = guard.begin();
check("older operation is stale", !guard.isCurrent(first) && guard.isCurrent(second));
guard.invalidate();
check("invalidated operation is stale", !guard.isCurrent(second));

// ---- Async and double-tap wiring --------------------------------------
has("synchronous submit lock exists", app, "function useSubmitLock()");
has("notice keys render in current language", app, "function renderNotice(");
has("submit publish uses snapshot", app, "snapshot: { values: NeedFormValues; screenshotFile: File | null }");
has("submit clears only matching draft", app, "draft.clearSavedIfMatches(snapshot.values, valuesRef.current)");
has("newer submit edits are kept", app, "newerDraftKept");
has("proposal save uses snapshot", app, "mutationFn: async (snapshot: ProposalFormValues)");
has("proposal server change warning", app, "This proposal changed on the server while you were editing.");
has("need edit server change warning", app, "This need changed on the server while you were editing.");
has("comment server change warning", app, "This comment changed on the server while you were editing.");
has("comment add clears only submitted snapshot", app, "const newerDraft = commentRef.current !== snapshot;");
has("report uses snapshot", app, "mutationFn: (snapshot: { reason: typeof reason; details: string })");
has("workspace evidence marks touched", app, "setEvidenceUrl(e.target.value); setStatusTouched(true);");
has("workspace note marks touched", app, "setCompletionNote(e.target.value); setStatusTouched(true);");
has("milestone pending set exists", app, "pendingMilestones");
has("milestone checkbox disabled while pending", app, "disabled={pendingMilestones.has(m.id)}");
has("progress clear is snapshot based", app, "if (current.update === snapshot.update) setUpdate(\"\");");
has("testing create keeps newer form", app, "the newer form words below were not sent");
has("feedback keeps newer answers", app, "the newer answers below were not sent");
has("availability server change warning", app, "Your availability changed on the server while you were editing.");
has("profile server change warning", app, "Your profile changed on the server while you were editing.");
has("notification opening guard", app, "openingGuardRef");
has("notification buttons disabled while opening", app, "aria-disabled={openingId !== null || undefined}"); // Step 74: aria-disabled since Step 73, click guard unchanged
has("admin confirmation clears on language change", app, "setPendingAction(null);\n  }, [lang]);");
has("admin category draft keeps base", app, "categoryDrafts[n.id]?.base !== n.category");
has("screenshot remove invalidates pick", app, "screenshotPickRef.current += 1;\n    setErrors((prev) => ({ ...prev, screenshot: undefined }));");
has("navigation double tap guard", app, "performance.now() - viewChangedAtRef.current > 350");
has("open need scrolls top", app, "pushHash(`#need/NEED-${String(id).padStart(4, \"0\")}`);\n    if (!anchor) window.scrollTo({ top: 0 });");
has("open proposal scrolls top", app, "setProposalId(id);\n    pushHash(`#proposal/${id}`);");
has("open proposal scrolls top without anchor", app, "if (!anchor) window.scrollTo({ top: 0 });\n  };\n  const back = (fallback: Tab) => {");
has("damaged language notice", app, "A damaged language setting saved on this device was removed");
has("damaged guide notice", app, "A damaged device setting for this guide was removed");
has("damaged draft notice", app, "A damaged draft saved on this device was removed");
has("language sanitizer wired", i18n, "parseStoredLanguage(window.localStorage.getItem(STORAGE_KEY))");

// ---- Share card completion wiring -------------------------------------
has("share query refreshes while open", share, "refetchInterval: open ? 60_000 : false");
has("share operation guard", share, "operationGuardRef");
has("share preview clears before render", share, "setNotice(null);\n    setPreviewUrl(\"\");\n    setOpen(!open);");
has("share download busy state", share, "busy === \"download\"");
has("share copy uses honest clipboard helper", share, "copyTextToClipboard(makeText(fresh))");
has("share notice is a key", share, "{notice.server ? trServer(notice.text) : tr(notice.text)}");
has("clipboard fallback checks result", read("client/src/device-state.ts"), "return document.execCommand(\"copy\");");

// ---- Phone design and accessibility wiring ----------------------------
lacks("pinch zoom is not blocked", indexHtml, "user-scalable=no");
has("dark colour scheme matches theme", indexHtml, 'content="dark"');
has("sticky progress below masthead", app, "top-safe-offset-16");
lacks("sticky progress no longer top-2", app, "sticky top-2 z-10");
has("docs phone jump select", app, 'id="docs-jump"');
has("docs chips desktop only", app, "hidden flex-wrap gap-2 md:flex");
has("builds phone two column nav", app, "grid grid-cols-2 gap-1.5 sm:flex");
has("testing category full row", app, "col-span-2 grid grid-cols-[auto_minmax(0,1fr)]");
has("public profile fifth stat spans", app, "min-[360px]:col-span-2 sm:col-span-2 lg:col-span-1");
has("signed out profile fieldset disabled", app, "<fieldset disabled={!d.signedIn || d.suspended}");
has("signed out availability fieldset disabled", app, "<fieldset disabled={!signedIn || suspended}");
has("start guide stacks on phone", app, "flex flex-col gap-4 sm:flex-row");
has("Chinese hero measure", theme, 'html[lang="zh-CN"] .hero-title');
has("landscape compact shell", theme, "@media (orientation: landscape) and (max-height: 500px)");
has("focused field scroll margin", theme, "scroll-margin-bottom: 6rem");
has("reduced motion kept", theme, "@media (prefers-reduced-motion: reduce)");
has("loading third skeleton hidden on phone", app, 'i === 2 ? "hidden sm:block" : ""');

// ---- Documentation and i18n -------------------------------------------
has("step 26 documentation section", app, "stepSection(26,");
check("step 26 not verified list", app.includes("nvLabel(26)") && app.includes("Step {a} remaining NOT VERIFIED list"));
const i18nOut = execFileSync("node", ["scripts/check-i18n.mjs"], { cwd: root, encoding: "utf8" });
const i18nLine = i18nOut.split("\n").find((line) => line.startsWith("interface keys:")) ?? "";
const missingLine = i18nOut.split("\n").find((line) => line.startsWith("missing:")) ?? "";
check("i18n parity clean", missingLine.startsWith("missing: 0,"), missingLine);
console.log(i18nLine);
console.log(missingLine);

console.log(`step26 checks: ${checks}, failures: ${failures.length}`);
for (const failure of failures) console.log("FAIL", failure);
if (failures.length) process.exit(1);
console.log("step26 real-use checks OK");
