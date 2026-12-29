// Step 90 hunt, script first, counts only. No fixes in this file.
// Steps 81 to 89 closed counters, minimums, Enter submission,
// required markers, autofill rules, single-choice radios and
// scroll restoration. This hunt prices what remains across every
// area: member prose paragraph breaks on full-record renders,
// inline panel disclosure, radio Home and End, count grouping
// and plurals, dates without a time element, field wiring,
// keyboard hints, drafts, query errors, touch targets,
// truncation, file inputs and server bounds.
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
const buttonBlocks = app.match(/<button\b[\s\S]*?<\/button>/g) ?? [];

// Full-record member prose: the writer typed paragraphs or a
// numbered list into a textarea, and this render is the record
// itself, not a clamped card preview. A site wraps when its own
// element carries whitespace-pre-wrap (the class inherits, so
// the comparison dd covers its rows and is not listed here).
const proseSites = [
  ["feedback whatWorked", /\{f\.whatWorked\}/, "ledger-row scroll-mt-28 whitespace-pre-wrap"],
  ["feedback whatFailed", /\{f\.whatFailed\}/, "ledger-row scroll-mt-28 whitespace-pre-wrap"],
  ["feedback improvements", /\{f\.improvements\}/, "ledger-row scroll-mt-28 whitespace-pre-wrap"],
  ["feedback bugReport", /\{f\.bugReport\}/, "ledger-row scroll-mt-28 whitespace-pre-wrap"],
  ["profile feedback whatWorked", /\{item\.whatWorked\}/, "ledger-row whitespace-pre-wrap p-4"],
  ["testing whatToTest", /\{request\.whatToTest\}/, "lab-card scroll-mt-28 whitespace-pre-wrap"],
  ["testing whoCanTest", /\{request\.whoCanTest\}/, "lab-card scroll-mt-28 whitespace-pre-wrap"],
  ["testing instructions", /\{request\.instructions\}/, "lab-card scroll-mt-28 whitespace-pre-wrap"],
  ["testing limitations", /\{request\.limitations\}/, "lab-card scroll-mt-28 whitespace-pre-wrap"],
  ["report details", /\{r\.details\}/, "ledger-row whitespace-pre-wrap p-4"],
  ["hidden comment content", /break-words leading-relaxed">\{comment\.content\}/, "lab-panel whitespace-pre-wrap p-4"],
];
const prose = proseSites.map(([name, re, ancestor]) => {
  const m = app.match(re);
  const at = m ? app.indexOf(m[0]) : -1;
  const before = at >= 0 ? app.slice(Math.max(0, at - 110), at) : "";
  return { name, found: at >= 0, wraps: before.includes("whitespace-pre-wrap") || Boolean(ancestor && app.includes(ancestor)) };
});

const hunt = {
  bundleGzip: jsGzip,
  bundleHeadroom: 392_537 - jsGzip,
  bundleGuard: 6000,
  buttons: tags("button").length,
  forms: tags("form").length,
  // Member prose paragraph breaks.
  preWrapTemplates: count(/whitespace-pre-wrap/g),
  proseFullRecordSites: prose.length,
  proseWrapping: prose.filter((p) => p.wraps).map((p) => p.name),
  proseCollapsed: prose.filter((p) => p.found && !p.wraps).map((p) => p.name),
  proseMissing: prose.filter((p) => !p.found).map((p) => p.name),
  cardClampProse: count(/clampDimCls|line-clamp-2/g),
  // Inline panel disclosure and Escape.
  ariaExpanded: count(/aria-expanded=/g),
  ariaControls: count(/aria-controls=/g),
  escapeHandlers: count(/key === "Escape"/g) + count(/key === "Escape"/g, share),
  openPanelButtons: buttonBlocks.filter((b) =>
    /set(?:Show\w+|Open|Editing|Confirm\w+)\(true\)/.test(b)).length,
  openPanelNoExpanded: buttonBlocks.filter((b) =>
    /set(?:Show\w+|Open|Editing|Confirm\w+)\(true\)/.test(b) && !b.includes("aria-expanded")).length,
  togglePanelNoExpanded: buttonBlocks.filter((b) =>
    /set(?:Show\w+|Open)\(!/.test(b) && !b.includes("aria-expanded")).length,
  cancelButtons: buttonBlocks.filter((b) => b.includes('tr("Cancel")')).length,
  autoFocus: count(/autoFocus/g),
  // Radio keyboard completeness.
  radiogroups: count(/role="radiogroup"/g),
  arrowHandlers: count(/ArrowRight|ArrowLeft|ArrowUp|ArrowDown|startsWith\("Arrow"\)/g),
  homeEndKeys: count(/"Home"|"End"/g),
  // Count grouping, plurals and dates.
  formatCountUses: count(/formatCount\(lang/g),
  rawCountRenders: count(/\{[a-zA-Z.]*(?:Count|count|Total)\}/g),
  pluralTernary: count(/=== 1 \? tr\(/g),
  alwaysPluralSupporters: count(/\{tr\("supporters"\)\}/g),
  timeTextUses: count(/<TimeText/g),
  fmtDateDirect: count(/fmtDate\(|fmtDateTime\(|fmtDeadline\(/g),
  // Field wiring and keyboard hints.
  fieldUses: count(/<Field\b/g),
  fieldErrorProps: count(/<Field[^>]*\berror=/g),
  ariaInvalid: count(/aria-invalid/g),
  describedby: count(/aria-describedby/g),
  autoComplete: count(/autoComplete=/g),
  autoCapitalize: count(/autoCapitalize/g),
  spellCheck: count(/spellCheck/g),
  autoCorrect: count(/autoCorrect/g),
  inputMode: count(/inputMode/g),
  enterKeyHint: count(/enterKeyHint=/g),
  charCounters: count(/<CharCount[\s>]/g),
  requiredMarkers: count(/mark=/g),
  // Drafts, queries and mutations.
  draftKinds: [...new Set(app.match(/need2build:[a-z-]+-draft/g) ?? [])].length,
  queries: count(/useQuery\(/g),
  errorStates: count(/<ErrorState/g),
  refetchUses: count(/refetch\(\)/g),
  mutations: count(/useMutation\(/g),
  // Touch, truncation, files.
  h8h9h10: count(/\bh-(8|9|10)\b/g),
  textXs: count(/\btext-xs\b/g),
  truncateUses: count(/\btruncate\b/g),
  fileInputs: inputs.filter((t) => t.includes('type="file"')).length,
  fileAccept: inputs.filter((t) => t.includes('type="file"') && t.includes("accept=")).length,
  // Scroll restoration from Step 89, kept.
  scrollRestoration: count(/scrollRestoration/g),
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
console.log(JSON.stringify(hunt, null, 2));
