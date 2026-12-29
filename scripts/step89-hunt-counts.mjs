// Step 89 hunt, script first, counts only. No fixes in this file.
// Steps 81 to 88 closed counters, minimums, Enter submission,
// required markers, autofill rules and single-choice radios.
// This hunt prices what remains across every area: scroll and
// back behaviour, inline panel toggles and Escape, field wiring
// for non-direct controls, member prose paragraph breaks, count
// and date rendering, radio Home and End, drafts, query errors,
// touch targets, truncation, file inputs and server bounds.
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const app = read("client/src/App.tsx");
const share = read("client/src/share-card.tsx");
const device = read("client/src/device-state.ts");
const actions = read("server/src/actions.ts");
const theme = read("client/src/theme.css");
const count = (re, s = app) => (s.match(re) ?? []).length;
const tags = (name, s = app) => s.match(new RegExp(`<${name}\\b[\\s\\S]*?>`, "g")) ?? [];

const assets = fs.readdirSync(path.join(root, "client/dist/assets"));
const jsFile = assets.find((f) => f.endsWith(".js")) ?? "";
const jsGzip = gzipSync(fs.readFileSync(path.join(root, "client/dist/assets", jsFile))).length;

const inputs = tags("input");
const buttons = tags("button");
const buttonBlocks = app.match(/<button\b[\s\S]*?<\/button>/g) ?? [];

// Inline panels: triggers that open a form or confirm panel.
const panelTriggers = [
  "report-trigger", "comment-delete", "withdraw-trigger",
  "feedback-trigger", "testing-close",
];
const hunt = {
  bundleGzip: jsGzip,
  bundleHeadroom: 392_537 - jsGzip,
  bundleGuard: 6000,
  buttons: buttons.length,
  forms: tags("form").length,
  // Scroll and back behaviour.
  scrollToTop: count(/window\.scrollTo\(\{ top: 0 \}\)/g),
  scrollToAll: count(/scrollTo/g),
  scrollRestoration: count(/scrollRestoration/g),
  historyPush: count(/history\.pushState/g),
  historyStateSaved: count(/pushState\(\{/g),
  popState: count(/popstate/g),
  hashChange: count(/hashchange/g),
  scrollYReads: count(/scrollY|pageYOffset/g),
  // Inline panel toggles and Escape.
  ariaExpanded: count(/aria-expanded=/g),
  ariaControls: count(/aria-controls=/g),
  escapeHandlers: count(/key === "Escape"/g) + count(/key === "Escape"/g, share),
  setShowTrue: count(/setShow\w+\(true\)/g),
  setOpenTrue: count(/setOpen\(true\)/g),
  setEditingTrue: count(/setEditing\(true\)/g),
  setConfirmTrue: count(/setConfirm\w+\(true\)/g),
  panelTriggerIds: panelTriggers.filter((id) => app.includes(id)).length,
  autoFocus: count(/autoFocus/g),
  // Field wiring for non-direct controls.
  fieldUses: count(/<Field\b/g),
  fieldErrorProps: count(/<Field[^>]*\berror=/g),
  ariaInvalid: count(/aria-invalid/g),
  describedby: count(/aria-describedby/g),
  // Member prose paragraph breaks.
  preWrap: count(/whitespace-pre-wrap/g),
  feedbackProseNoWrap: ["f.whatWorked", "f.whatFailed", "f.improvements", "f.bugReport"]
    .filter((f) => new RegExp(`\\{${f.replace(".", "\\.")}\\}`).test(app)).length,
  testingProse: count(/request\.(whatToTest|whoCanTest|instructions|limitations)/g),
  // Count and date rendering.
  formatCountUses: count(/formatCount\(lang/g),
  rawCountRenders: count(/\{[a-zA-Z.]*(?:Count|count|Total)\}/g),
  timeElements: tags("time").length,
  fmtDateUses: count(/fmtDate\(|fmtDateTime\(|fmtDeadline\(/g),
  toLocale: count(/toLocale/g),
  pluralTernary: count(/=== 1 \? tr\(/g),
  alwaysPluralSupporters: count(/\{tr\("supporters"\)\}/g),
  // Radio keyboard completeness.
  radiogroups: count(/role="radiogroup"/g),
  arrowHandlers: count(/ArrowRight|ArrowLeft|ArrowUp|ArrowDown|startsWith\("Arrow"\)/g),
  homeEndKeys: count(/"Home"|"End"/g),
  // Drafts.
  draftKinds: [...new Set(app.match(/need2build:[a-z-]+-draft/g) ?? [])].length,
  deviceDraftUses: count(/useDeviceDraft\(/g),
  // Query and mutation surfaces.
  queries: count(/useQuery\(/g),
  isErrorUses: count(/isError/g),
  errorStates: count(/<ErrorState/g),
  refetchUses: count(/refetch\(\)/g),
  mutations: count(/useMutation\(/g),
  // Touch, truncation, files.
  h8h9h10: count(/\bh-(8|9|10)\b/g),
  textXs: count(/\btext-xs\b/g),
  truncateUses: count(/\btruncate\b/g),
  lineClamps: count(/line-clamp/g),
  fileInputs: inputs.filter((t) => t.includes('type="file"')).length,
  fileAccept: inputs.filter((t) => t.includes('type="file"') && t.includes("accept=")).length,
  // Server bounds.
  actions: count(/defineAction\(/g, actions),
  zodMax: count(/\.max\(/g, actions),
  zodMin: count(/\.min\(/g, actions),
  deviceKeys: count(/need2build:/g, device),
  themeMinH: count(/min-height: 2\.75rem/g, theme),
};
// Field first-child shapes: direct control vs nested panel.
const fieldStarts = [...app.matchAll(/<Field\b/g)].map((m) => m.index);
hunt.fieldFirstChild = fieldStarts.map((start) => {
  const seg = app.slice(start, start + 1600);
  const close = seg.indexOf(">\n");
  const rest = close >= 0 ? seg.slice(close + 2) : seg;
  const first = rest.match(/<([A-Za-z][\w.]*)/);
  return first ? first[1] : "?";
});
hunt.fieldDirectControl = hunt.fieldFirstChild.filter((t) =>
  ["input", "select", "textarea"].includes(t)).length;
hunt.fieldNonDirect = hunt.fieldFirstChild.length - hunt.fieldDirectControl;
// Buttons that open a panel by setting state true, with and
// without aria-expanded on the same button tag.
hunt.openPanelButtons = buttonBlocks.filter((b) =>
  /set(?:Show\w+|Open|Editing|Confirm\w+)\(true\)/.test(b)).length;
hunt.openPanelNoExpanded = buttonBlocks.filter((b) =>
  /set(?:Show\w+|Open|Editing|Confirm\w+)\(true\)/.test(b) && !b.includes("aria-expanded")).length;
hunt.togglePanelButtons = buttonBlocks.filter((b) =>
  /set(?:Show\w+|Open)\(!/.test(b)).length;
hunt.togglePanelNoExpanded = buttonBlocks.filter((b) =>
  /set(?:Show\w+|Open)\(!/.test(b) && !b.includes("aria-expanded")).length;
// Cancel buttons inside inline forms: Escape coverage beside them.
hunt.cancelButtons = buttonBlocks.filter((b) => b.includes('tr("Cancel")')).length;
// Member prose sites rendered without pre-wrap nearby.
const proseSites = [
  "f.whatWorked", "f.whatFailed", "f.improvements", "f.bugReport",
  "request.whatToTest", "request.whoCanTest", "request.limitations",
];
hunt.proseNoWrapSites = proseSites.filter((site) => {
  const at = app.indexOf(`{${site}}`);
  return at >= 0 && !app.slice(Math.max(0, at - 160), at).includes("whitespace-pre-wrap");
});
console.log(JSON.stringify(hunt, null, 2));
