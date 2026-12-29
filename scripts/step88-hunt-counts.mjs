// Step 88 hunt, script first, counts only. No fixes in this file.
// Steps 81 to 87 closed counters, minimums, Enter submission,
// required markers and autofill rules. This hunt prices what
// remains across every area: invalid-state wiring, choice-group
// semantics, relative-time freshness, back-button routing,
// icon-only controls, truncation without expansion, date and
// number localisation, file inputs, small touch targets, error
// retry surfaces, offline handling and server bounds.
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
const textareas = tags("textarea");
const selects = tags("select");
const buttons = tags("button");
const fieldTags = [...inputs, ...textareas, ...selects];

// Field component: how error / hint / counter ids are wired.
const fieldBlock = app.slice(app.indexOf("function Field"), app.indexOf("function Field") + 4000);

const hunt = {
  bundleGzip: jsGzip,
  bundleHeadroom: 392_537 - jsGzip,
  bundleGuard: 6000,
  inputs: inputs.length,
  textareas: textareas.length,
  selects: selects.length,
  fieldTags: fieldTags.length,
  forms: tags("form").length,
  buttons: buttons.length,
  // Invalid state: error props passed vs aria-invalid set.
  fieldErrorProps: count(/<Field[^>]*\berror=/g),
  ariaInvalid: count(/aria-invalid/g),
  ariaInvalidTrue: count(/aria-invalid=\{true\}|aria-invalid="true"/g),
  fieldSetsAriaInvalid: /aria-invalid/.test(fieldBlock),
  fieldErrorId: count(/errorId|field-error/g),
  describedby: count(/aria-describedby/g),
  roleAlert: count(/role="alert"/g),
  // Choice groups.
  ariaPressedTemplates: count(/aria-pressed=\{/g),
  roleGroup: count(/role="group"/g),
  roleRadiogroup: count(/role="radiogroup"/g),
  checkboxInputs: inputs.filter((t) => t.includes('type="checkbox"')).length,
  fieldsets: tags("fieldset").length,
  legends: tags("legend").length,
  // Relative time freshness.
  relativeTimeUses: count(/relativeTime|timeAgo|fromNow|ago\(/g),
  setIntervals: count(/setInterval/g),
  visibilityChange: count(/visibilitychange/g),
  timeElements: tags("time").length,
  dateTimeAttrs: count(/dateTime=/g),
  titleDateAttrs: count(/title=\{[^}]*[Dd]ate/g),
  // Routing / back button.
  hashChange: count(/hashchange/g),
  popState: count(/popstate/g),
  historyPush: count(/history\.pushState/g),
  historyReplace: count(/history\.replaceState/g),
  hashAssignments: count(/location\.hash\s*=/g),
  scrollTo: count(/scrollTo/g),
  scrollRestoration: count(/scrollRestoration/g),
  beforeUnload: count(/beforeunload/g),
  // Offline / online.
  onlineHandlers: count(/addEventListener\("online"|"offline"|navigator\.onLine/g),
  // Icon-only buttons: button blocks whose children hold no tr( text.
  buttonBlocks: (app.match(/<button\b[\s\S]*?<\/button>/g) ?? []).length,
  // Truncation.
  truncateUses: count(/\btruncate\b/g),
  lineClamps: count(/line-clamp/g),
  breakAllUses: count(/break-all/g),
  // Localisation of dates and numbers.
  toLocaleDate: count(/toLocaleDateString|toLocaleString|toLocaleTimeString/g),
  intlNumber: count(/Intl\.NumberFormat/g),
  intlDate: count(/Intl\.DateTimeFormat/g),
  toFixed: count(/toFixed\(/g),
  // File inputs.
  fileInputs: inputs.filter((t) => t.includes('type="file"')).length,
  fileAccept: inputs.filter((t) => t.includes('type="file"') && t.includes("accept=")).length,
  fileCapture: inputs.filter((t) => t.includes("capture")).length,
  fileMultiple: inputs.filter((t) => t.includes("multiple")).length,
  // Small targets / text.
  h8h9h10: count(/\bh-(8|9|10)\b/g),
  textXs: count(/\btext-xs\b/g),
  minH44: count(/min-h-11|min-h-\[44px\]|min-height: 2\.75rem/g) + count(/min-height: 2\.75rem/g, theme),
  // Query error surfaces.
  queries: count(/useQuery\(/g),
  isErrorUses: count(/isError/g),
  errorRetryButtons: count(/refetch\(\)/g),
  // Search behaviour.
  searchInputs: inputs.filter((t) => t.includes('type="search"')).length,
  debounce: count(/debounce/gi),
  // Selects: placeholder option disabled?
  optionTags: tags("option").length,
  disabledOptions: tags("option").filter((t) => t.includes("disabled")).length,
  // Number / datetime bounds.
  numberInputs: inputs.filter((t) => t.includes('type="number"')).length,
  numberMinMax: inputs.filter((t) => t.includes('type="number"') && /min=|max=/.test(t)).length,
  datetimeInputs: inputs.filter((t) => t.includes('type="datetime-local"')).length,
  datetimeMin: inputs.filter((t) => t.includes('type="datetime-local"') && t.includes("min=")).length,
  // Labels.
  htmlFor: count(/htmlFor=/g),
  fieldUses: count(/<Field\b/g),
  ariaLabels: count(/aria-label=/g),
  // Server bounds.
  actions: count(/defineAction\(/g, actions),
  zodMax: count(/\.max\(/g, actions),
  zodMin: count(/\.min\(/g, actions),
  deviceKeys: count(/need2build:/g, device),
  shareClipboard: count(/clipboard/g, share),
  copyUses: count(/copyText|writeText|execCommand/g),
};
// Icon-only button blocks without aria-label.
const buttonBlocks = app.match(/<button\b[\s\S]*?<\/button>/g) ?? [];
hunt.iconOnlyNoLabel = buttonBlocks.filter(
  (b) => !/tr\(|aria-label/.test(b) && /<svg|Icon|icon/.test(b),
).length;
hunt.buttonsNoTextNoLabel = buttonBlocks.filter((b) => !/tr\(|aria-label|\{[^}]*\}/.test(b)).length;
// Relative time call sites detail.
hunt.relativeDetail = [...app.matchAll(/.{0,40}(relativeTime|timeAgo|formatAgo).{0,40}/g)]
  .slice(0, 8).map((m) => m[0].trim());
// Error prop field labels.
hunt.fieldErrorLabels = [...app.matchAll(/<Field label=\{tr\("([^"]+)"\)\}[^>]*\berror=/g)].map((m) => m[1]);
// Second pass: single-choice groups wearing toggle semantics.
// aria-pressed is a toggle: a screen reader offers press/unpress,
// but these groups allow exactly one value and clicking the chosen
// option never unchooses it. Count templates and rendered groups.
hunt.arrowKeyHandlers = count(/ArrowRight|ArrowLeft|ArrowUp|ArrowDown/g);
hunt.roleTab = count(/role="tab"/g);
hunt.roleTablist = count(/role="tablist"/g);
hunt.ariaSelected = count(/aria-selected/g);
hunt.rovingTabIndex = count(/tabIndex=\{[^}]*\? 0 : -1\}/g);
hunt.pressedSites = [...app.matchAll(/aria-pressed=\{([^}]+)\}/g)].map((m) => m[1]);
// Field uses whose first element child is not a direct control:
// label association, aria-invalid, aria-required and describedby
// wiring in Field only reach a direct input/select/textarea child.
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
