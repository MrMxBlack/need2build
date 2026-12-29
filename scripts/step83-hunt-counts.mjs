// Step 83 hunt, script first, counts only. No fixes in this file.
// Counts candidate inside defects across every area so the worst is
// chosen by measurement, not by habit. Counters (Steps 81 and 82)
// closed silent maximum caps; this hunt prices what remains:
// silent minimums, error association, required marking, keyboard
// hints, draft gaps, double-submit guards, destructive confirms,
// loading and empty states, media, links, server bounds.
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

const tags = (name, s = app) => s.match(new RegExp(`<${name}\\b[\\s\\S]*?>`, "g")) ?? [];
const inputs = tags("input");
const textareas = tags("textarea");
const selects = tags("select");
const buttons = tags("button");
const fieldTags = [...inputs, ...textareas, ...selects];

// Server string minimums above 1: a field the member must fill to a
// length the interface may never state before submit.
const serverMins = [...actions.matchAll(/(\w+): z\.string\(\)(?:\.trim\(\))?\.min\((\d+)(?:, "([^"]*)")?\)/g)]
  .map((m) => ({ field: m[1], min: Number(m[2]), message: m[3] ?? "" }))
  .filter((x) => x.min > 1);
const serverMinFields = [...new Set(serverMins.map((x) => x.field))];
// Client guidance that names a minimum: charGuidance templates and
// any literal "minimum" wording near a counter.
const guidanceUses = count(/charGuidance\(/g) - 1;
const minimumWording = count(/minimum \{c\}/g);

const hunt = {
  bundleGzip: jsGzip,
  bundleHeadroom: 392_537 - jsGzip,
  bundleGuard: 6000,
  // Fields and counters after Steps 81 and 82.
  inputs: inputs.length,
  textareas: textareas.length,
  selects: selects.length,
  fieldTags: fieldTags.length,
  fieldsSpreads: count(/\{\.\.\.FIELDS\./g),
  charCounters: count(/<CharCount/g),
  guidanceHints: guidanceUses,
  minimumWordingTemplates: minimumWording,
  // Silent minimums.
  serverMinAbove1: serverMins.length,
  serverMinFields: serverMinFields.length,
  serverMinDetail: serverMins,
  // Error association.
  fieldsWithAriaInvalid: fieldTags.filter((t) => t.includes("aria-invalid")).length,
  fieldsWithDescribedBy: fieldTags.filter((t) => t.includes("aria-describedby")).length,
  fieldErrorRenders: count(/<FieldError/g),
  roleAlert: count(/role="alert"/g),
  roleStatus: count(/role="status"/g),
  ariaLive: count(/aria-live/g),
  // Required marking.
  requiredAttrs: fieldTags.filter((t) => /\brequired\b/.test(t)).length,
  ariaRequired: count(/aria-required/g),
  optionalWording: count(/\(optional\)|Optional/g),
  requiredWording: count(/required/gi),
  // Phone keyboard hints.
  enterKeyHints: count(/enterKeyHint/g),
  inputModes: count(/inputMode=/g),
  autoCompletes: count(/autoComplete=/g),
  autoCapitalize: count(/autoCapitalize/g),
  autoCorrect: count(/autoCorrect/g),
  spellCheck: count(/spellCheck/g),
  searchInputs: inputs.filter((t) => t.includes('type="search"')).length,
  urlInputs: inputs.filter((t) => t.includes('inputMode="url"')).length,
  dateInputs: inputs.filter((t) => t.includes('type="date"')).length,
  numberInputs: inputs.filter((t) => /type="number"|inputMode="numeric"|inputMode="decimal"/.test(t)).length,
  fileInputs: inputs.filter((t) => t.includes('type="file"')).length,
  checkboxInputs: inputs.filter((t) => t.includes('type="checkbox"')).length,
  radioInputs: inputs.filter((t) => t.includes('type="radio"')).length,
  // Labels.
  labels: tags("label").length,
  labelsWithHtmlFor: tags("label").filter((t) => t.includes("htmlFor")).length,
  fieldsWithId: fieldTags.filter((t) => /\bid=/.test(t)).length,
  fieldsWithAriaLabel: fieldTags.filter((t) => t.includes("aria-label")).length,
  placeholders: fieldTags.filter((t) => t.includes("placeholder")).length,
  // Draft coverage remaining.
  draftHookUses: count(/useDeviceDraft\(/g),
  draftKinds: [...new Set(app.match(/need2build:[a-z-]+-draft/g) ?? [])].length,
  draftBanners: count(/<DraftBanner/g),
  forms: tags("form").length,
  // Controls and double-submit.
  buttons: buttons.length,
  buttonsWithType: buttons.filter((t) => /\btype=/.test(t)).length,
  buttonsSubmitType: buttons.filter((t) => t.includes('type="submit"')).length,
  buttonsDisabledAttr: buttons.filter((t) => /\bdisabled=/.test(t)).length,
  ariaDisabled: count(/aria-disabled/g),
  mutations: count(/useMutation\(/g),
  mutationOnError: count(/onError/g),
  isPendingUses: count(/isPending/g),
  // Destructive confirms.
  confirmWording: count(/confirm/gi),
  // Media layout shift.
  images: tags("img").length,
  imagesAlt: tags("img").filter((t) => t.includes("alt=")).length,
  imagesDimensions: tags("img").filter((t) => t.includes("width=")).length,
  imagesAspectClass: tags("img").filter((t) => /aspect-/.test(t)).length,
  lazyImages: count(/loading="lazy"/g),
  // Links.
  links: tags("a").length + tags("a", share).length,
  linksBlank: count(/target="_blank"/g) + count(/target="_blank"/g, share),
  linksRelNoopener: count(/rel="noopener noreferrer"/g) + count(/rel="noopener noreferrer"/g, share),
  linksReferrerPolicy: count(/referrerPolicy="no-referrer"/g),
  // Queries, loading, empty.
  queries: count(/useQuery\(/g),
  refetchIntervals: count(/refetchInterval/g),
  isLoadingUses: count(/isLoading/g),
  isFetchingUses: count(/isFetching/g),
  skeletonUses: count(/skeleton/gi),
  emptyStateUses: count(/empty-state|EmptyState/g),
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
  // Theme.
  animations: count(/animation:/g, theme),
  reducedMotionBlocks: count(/prefers-reduced-motion/g, theme),
  forcedColorsBlocks: count(/forced-colors/g, theme),
  // Clipboard / download.
  createObjectUrls: count(/createObjectURL/g) + count(/createObjectURL/g, share),
  revokeObjectUrls: count(/revokeObjectURL/g) + count(/revokeObjectURL/g, share),
  localStorageUses: count(/localStorage/g),
  deviceKeyPatterns: count(/need2build:/g, device),
};
// Silent minimums, priced field by field. Need submit and edit
// already state the minimum in guidance (10 hints, trimmed count).
// Every field below carries a counter that names only the maximum,
// so a short entry looks valid until submit refuses it and jumps
// focus; the counter also counts raw length while the server trims
// first, so padded spaces inflate the shown count past the minimum
// the server actually measures.
const silentMinFields = [
  ["proposal-title", 8], ["proposal-solution", 30],
  ["proposal-whatWillBeBuilt", 10], ["proposal-technicalApproach", 10],
  ["proposal-timeline", 3], ["proposal-limitations", 3],
  ["testing-productName", 2], ["testing-whatToTest", 10],
  ["testing-whoCanTest", 3], ["testing-instructions", 10],
  ["testing-limitations", 3],
  ["feedback-whatWorked", 3], ["feedback-whatFailed", 3],
  ["feedback-improvements", 3],
  ["workspace-milestone", 3], ["workspace-progress", 3],
  ["workspace-completionNote", 10],
];
hunt.silentMinFields = silentMinFields.length;
hunt.silentMinTotal = silentMinFields.reduce((sum, [, min]) => sum + min, 0);
hunt.counterTemplatesWithMin = count(/<CharCount[^>]*\bmin=/g);
hunt.counterCountsRawLength = app.includes("a: value.length");
hunt.guidanceCountsTrimmed = count(/charGuidance\(tr, \w+\.trim\(\)\.length/g);
// Field wrapper error association coverage.
const fieldWrappers = tags("Field");
hunt.fieldWrappers = fieldWrappers.length;
hunt.fieldWrappersWithError = fieldWrappers.filter((t) => t.includes("error=")).length;
hunt.fieldWrappersWithHint = fieldWrappers.filter((t) => t.includes("hint=")).length;
// Remaining draft gaps by character size.
hunt.suspensionReasonTemplates = count(/FIELDS\.adminAction\.reason/g);
hunt.launchLinkDraft = app.includes("need2build:launch") ? 1 : 0;
console.log(JSON.stringify(hunt, null, 2));
