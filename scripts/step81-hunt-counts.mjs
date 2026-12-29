// Step 81 hunt, script first, counts only. No fixes in this file.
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
const count = (re, s = app) => (s.match(re) ?? []).length;

const assets = fs.readdirSync(path.join(root, "client/dist/assets"));
const jsFile = assets.find((f) => f.endsWith(".js")) ?? "";
const jsGzip = gzipSync(fs.readFileSync(path.join(root, "client/dist/assets", jsFile))).length;

// Textareas and their counters, by literal tag scan.
const textareas = app.match(/<textarea\b[^>]*>/g) ?? [];
const inputs = app.match(/<input\b[^>]*>/g) ?? [];
const selects = app.match(/<select\b[^>]*>/g) ?? [];
const buttons = app.match(/<button\b[^>]*>/g) ?? [];
const links = app.match(/<a\b[^>]*>/g) ?? [];
const forms = app.match(/<form\b[^>]*>/g) ?? [];

const hunt = {
  bundleGzip: jsGzip,
  bundleHeadroom: 392_537 - jsGzip,
  // Writing surfaces still without a device draft.
  draftHookUses: count(/useDeviceDraft\(/g),
  ownerReasonDraft: count(/reason-draft|suspend.*draft/gi),
  launchLinkDraft: count(/launch-draft/g),
  searchDraft: count(/search-draft/g),
  // Silent length caps: fields with a server maximum but no counter.
  textareas: textareas.length,
  charCounters: count(/<CharCount/g),
  textareasWithDescribedBy: textareas.filter((t) => t.includes("aria-describedby")).length,
  inputs: inputs.length,
  inputsWithDescribedBy: inputs.filter((t) => t.includes("aria-describedby")).length,
  // Keyboard and autofill hints.
  enterKeyHints: count(/enterKeyHint/g),
  inputModes: count(/inputMode=/g),
  autoCompletes: count(/autoComplete=/g),
  urlInputs: inputs.filter((t) => t.includes('inputMode="url"')).length,
  // Error announcement shape.
  ariaInvalid: count(/aria-invalid/g),
  roleAlert: count(/role="alert"/g),
  roleStatus: count(/role="status"/g),
  fieldErrors: count(/FieldError|fieldError/g),
  // Controls shape.
  buttons: buttons.length,
  buttonsWithoutType: buttons.filter((b) => !/\btype=/.test(b)).length,
  links: links.length,
  externalLinks: links.filter((l) => l.includes('target="_blank"')).length,
  externalWithoutRel: links.filter(
    (l) => l.includes('target="_blank"') && !l.includes("rel="),
  ).length,
  forms: forms.length,
  formsNoValidate: forms.filter((f) => f.includes("noValidate")).length,
  selects: selects.length,
  // Media.
  images: count(/<img\b/g),
  imagesAlt: count(/<img[^>]*\balt=/g),
  imagesDimensions: count(/<img[^>]*\bwidth=/g),
  lazyImages: count(/loading="lazy"/g),
  // Time and dates.
  timeElements: count(/<time\b/g),
  dateFormatters: count(/fmtDate|fmtDateTime|relativeTime/g),
  // Clipboard and download fallbacks.
  clipboardWrites: count(/clipboard\.writeText|writeText\(/g) + count(/writeText\(/g, share),
  execCommandFallbacks: count(/execCommand/g) + count(/execCommand/g, share),
  createObjectUrls: count(/createObjectURL/g) + count(/createObjectURL/g, share),
  revokeObjectUrls: count(/revokeObjectURL/g) + count(/revokeObjectURL/g, share),
  // Mutation and query behaviour.
  mutations: count(/useMutation\(/g),
  mutationOnError: count(/onError/g),
  queries: count(/useQuery\(/g),
  refetchIntervals: count(/refetchInterval/g),
  staleTimes: count(/staleTime/g),
  // Server shape.
  actions: count(/defineAction\(/g, actions),
  rateLimits: count(/rateLimit|RATE_/g, actions),
  // Device storage.
  localStorageUses: count(/localStorage/g),
  deviceKeyPatterns: count(/need2build:/g, device),
  // Accessibility landmarks and headings.
  mainLandmarks: count(/<main\b/g),
  navLandmarks: count(/<nav\b/g),
  h1: count(/<h1\b/g),
  h2: count(/<h2\b/g),
  ariaLabels: count(/aria-label=/g),
  ariaPressed: count(/aria-pressed/g),
  ariaCurrent: count(/aria-current/g),
  // File upload.
  fileInputs: inputs.filter((t) => t.includes('type="file"')).length,
  fileAccept: inputs.filter((t) => t.includes("accept=")).length,
};
console.log(JSON.stringify(hunt, null, 2));
