// Step 82 hunt, script first, counts only. No fixes in this file.
// Counts candidate inside defects across every area so the worst is
// chosen by measurement, not by habit.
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

const assets = fs.readdirSync(path.join(root, "client/dist/assets"));
const jsFile = assets.find((f) => f.endsWith(".js")) ?? "";
const jsGzip = gzipSync(fs.readFileSync(path.join(root, "client/dist/assets", jsFile))).length;

// Multi-line aware tag scan: JSX tags span lines, so match to the
// closing bracket of the opening tag.
const tags = (name, s = app) => s.match(new RegExp(`<${name}\\b[\\s\\S]*?>`, "g")) ?? [];
const inputs = tags("input");
const textareas = tags("textarea");
const selects = tags("select");
const buttons = tags("button");
const fieldTags = [...inputs, ...textareas, ...selects];

const hunt = {
  bundleGzip: jsGzip,
  bundleHeadroom: 392_537 - jsGzip,
  // Silent length caps on single-line inputs (textareas fixed Step 81).
  inputs: inputs.length,
  inputsWithMaxLength: inputs.filter((t) => t.includes("maxLength")).length,
  inputMaxLengths: inputs
    .map((t) => t.match(/maxLength=\{?(\d+)\}?/)?.[1])
    .filter(Boolean),
  textareas: textareas.length,
  charCounters: count(/<CharCount/g),
  // Error association: fields that can show an error vs fields that
  // announce invalid state or point at their error text.
  fieldTags: fieldTags.length,
  fieldsWithAriaInvalid: fieldTags.filter((t) => t.includes("aria-invalid")).length,
  fieldsWithDescribedBy: fieldTags.filter((t) => t.includes("aria-describedby")).length,
  fieldErrorRenders: count(/<FieldError/g),
  roleAlert: count(/role="alert"/g),
  // Phone keyboard hints.
  enterKeyHints: count(/enterKeyHint/g),
  inputModes: count(/inputMode=/g),
  autoCompletes: count(/autoComplete=/g),
  autoCapitalize: count(/autoCapitalize/g),
  spellCheck: count(/spellCheck/g),
  searchInputs: inputs.filter((t) => t.includes('type="search"')).length,
  urlInputs: inputs.filter((t) => t.includes('inputMode="url"')).length,
  numberInputs: inputs.filter((t) => /type="number"|inputMode="numeric"|inputMode="decimal"/.test(t)).length,
  // Required marking.
  requiredAttrs: fieldTags.filter((t) => /\brequired\b/.test(t)).length,
  ariaRequired: count(/aria-required/g),
  // Draft coverage remaining.
  draftHookUses: count(/useDeviceDraft\(/g),
  forms: tags("form").length,
  // Controls.
  buttons: buttons.length,
  buttonsDisabledAttr: buttons.filter((t) => /\bdisabled=/.test(t)).length,
  ariaDisabled: count(/aria-disabled/g),
  selects: selects.length,
  selectsWithLabel: selects.filter((t) => t.includes("aria-label")).length,
  // Media layout shift.
  images: tags("img").length,
  imagesAlt: tags("img").filter((t) => t.includes("alt=")).length,
  imagesDimensions: tags("img").filter((t) => t.includes("width=")).length,
  imagesAspectClass: tags("img").filter((t) => /aspect-/.test(t)).length,
  lazyImages: count(/loading="lazy"/g),
  // Queries and polling.
  queries: count(/useQuery\(/g),
  refetchIntervals: count(/refetchInterval/g),
  mutations: count(/useMutation\(/g),
  mutationOnError: count(/onError/g),
  // Server shape.
  actions: count(/defineAction\(/g, actions),
  zodMax: count(/\.max\(/g, actions),
  zodMin: count(/\.min\(/g, actions),
  // Accessibility structure.
  h1: count(/<h1\b/g),
  h2: count(/<h2\b/g),
  ariaLabels: count(/aria-label=/g),
  ariaPressed: count(/aria-pressed/g),
  ariaExpanded: count(/aria-expanded/g),
  ariaControls: count(/aria-controls/g),
  detailsElements: count(/<details\b/g),
  summaryElements: count(/<summary\b/g),
  // Theme motion and contrast tokens.
  animations: count(/animation:/g, theme),
  reducedMotionBlocks: count(/prefers-reduced-motion/g, theme),
  forcedColorsBlocks: count(/forced-colors/g, theme),
  // Clipboard / download.
  createObjectUrls: count(/createObjectURL/g) + count(/createObjectURL/g, share),
  revokeObjectUrls: count(/revokeObjectURL/g) + count(/revokeObjectURL/g, share),
  localStorageUses: count(/localStorage/g),
  deviceKeyPatterns: count(/need2build:/g, device),
};
// Silent single-line caps: FIELDS spreads set maxLength from the
// server schema, so typing or pasting stops at the cap. A field is
// covered only when a counter or guidance hint names count and max.
// URL fields are the sharp edge: a pasted long link is truncated
// silently and can still validate as a different, broken address.
const silentCapFields = [
  ["proposal-title", 120], ["proposal-timeline", 300],
  ["proposal-demoUrl", 500], ["proposal-repoUrl", 500],
  ["testing-productName", 120], ["testing-whoCanTest", 300],
  ["testing-demoUrl", 500], ["profile-display-name", 60],
  ["submit-referenceUrl", 500], ["edit-referenceUrl", 500],
  ["workspace-evidenceUrl", 500], ["workspace-progress-url", 500],
  ["docs-launch-link", 500],
];
hunt.fieldsSpreads = count(/\{\.\.\.FIELDS\./g);
hunt.guidanceHints = count(/charGuidance\(/g) - 1;
const covered = (id) =>
  app.includes(`"${id}-count"`) || app.includes(`id="${id}-count"`)
  // Testing fields share one template counter: testing-${key}-count.
  || (id.startsWith("testing-") && app.includes("testing-${key}-count"));
hunt.silentCapFields = silentCapFields.filter(([id]) => !covered(id)).length;
hunt.silentCapUrlFields = silentCapFields.filter(
  ([id]) => /Url|url|link/.test(id) && !covered(id),
).length;
hunt.suspensionReasonTemplates = count(/FIELDS\.adminAction\.reason/g);
hunt.suspensionReasonCounters = count(/suspension-reason-count/g);
console.log(JSON.stringify(hunt, null, 2));
