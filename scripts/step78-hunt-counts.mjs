// Step 78 hunt, script first, counts only. No fixes in this file.
// Counts the next worst inside defects across product depth, discovery,
// forms, workspace, testing, owner, speed, security, data,
// accessibility and design before anything is implemented.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const app = read("client/src/App.tsx");
const device = read("client/src/device-state.ts");
const server = read("server/src/actions.ts");
const theme = read("client/src/theme.css");
const count = (re, s = app) => (s.match(re) ?? []).length;

const hunt = {
  // Product depth / workspace / forms: writing surfaces and their drafts.
  draftKeyKinds: [...new Set(app.match(/need2build:[a-z-]+-draft/g) ?? [])].length,
  draftHookUses: count(/useDeviceDraft\(/g),
  textareas: count(/<textarea\b/g),
  fieldsTotal: count(/<(?:input|textarea|select)\b/g),
  progressDraft: count(/progress-draft/g),
  statusDraft: count(/status-draft/g),
  reportDraft: count(/report-draft/g),
  commentEditDraft: count(/comment-edit-draft/g),
  profileDraft: count(/profile-draft/g),
  milestoneDraft: count(/milestone-draft/g),
  // Server maxima for the writing surfaces above (characters at risk).
  progressMax: 1500 + 500,
  statusMax: 1500 + 500,
  reportMax: 1000,
  commentEditMax: 1000,
  profileMax: 60 + 300,
  availabilityMax: 160 + 200,
  milestoneMax: 160,
  // Discovery: search/filter state that survives leaving the screen.
  exploreStateLifted: count(/exploreState/g),
  peopleLocalState: count(/const \[(?:role|category|search), set/g),
  buildsLocalState: count(/const \[(?:sub|solutionSearch|testingFilter|testingCategory), set/g),
  searchFields: count(/<SearchField/g),
  // Forms: silent length caps with no visible counter.
  fieldsSpreads: count(/\{\.\.\.FIELDS\./g),
  charCounters: count(/CharCount|characters left|characters used/g),
  enterKeyHints: count(/enterKeyHint/g),
  // Testing / owner surfaces.
  extendDeadlineInputs: count(/extendDeadline/g),
  ownerReasonInputs: count(/suspendReason|hideReason|moderationReason/g),
  // Speed: polling queries and image layout stability.
  refetchIntervals: count(/refetchInterval/g),
  images: count(/<img\b/g),
  imagesWithDimensions: count(/<img[^>]*\bwidth=/g),
  lazyImages: count(/loading="lazy"/g),
  // Security: external link hardening already shipped.
  noopenerLinks: count(/rel="noopener noreferrer"/g),
  noReferrerLinks: count(/referrerPolicy="no-referrer"/g),
  unsafeHtmlSinks: count(/dangerouslySetInnerHTML|\.innerHTML/g),
  // Data: device storage kinds known to the sanitizer.
  knownDeviceKeyPatterns: count(/need2build:/g, device),
  unknownKeyGuard: count(/findUnknownDeviceKeys/g, device),
  // Accessibility: field error association and live regions.
  fieldComponentUses: count(/<Field\b/g),
  ariaInvalidInSource: count(/aria-invalid/g),
  ariaDescribedByInSource: count(/aria-describedby/g),
  roleAlert: count(/role="alert"/g),
  roleStatus: count(/role="status"/g),
  // Design: small type and touch targets.
  textXs: count(/text-xs/g),
  below12pxText: count(/text-\[(?:0\.6|0\.65|0\.6875)/g),
  minH11: count(/min-h-11/g),
  reducedMotion: count(/prefers-reduced-motion/g, theme),
  forcedColors: count(/forced-colors/g, theme),
  serverActions: count(/defineAction\(\{/g, server),
};
console.log(JSON.stringify(hunt, null, 2));
