// Step 85 hunt, script first, counts only. No fixes in this file.
// Counts candidate inside defects across every area so the worst is
// chosen by measurement, not by habit. Counters, minimums and
// Enter-key submission (Steps 81 to 84) are closed; this hunt
// prices what remains: required and optional marking, error
// association, draft gaps, double-submit guards, destructive
// confirms, loading and empty states, media, links, keyboard
// hints, autocomplete, server bounds.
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
const fieldWrappers = tags("Field");

const hunt = {
  bundleGzip: jsGzip,
  bundleHeadroom: 392_537 - jsGzip,
  bundleGuard: 6000,
  inputs: inputs.length,
  textareas: textareas.length,
  selects: selects.length,
  fieldTags: fieldTags.length,
  forms: tags("form").length,
  submitButtons: buttons.filter((t) => t.includes('type="submit"')).length,
  buttonsNoType: buttons.filter((t) => !/type=/.test(t)).length,
  // Required and optional marking.
  requiredAttrs: fieldTags.filter((t) => /\brequired\b/.test(t)).length,
  ariaRequired: count(/aria-required/g),
  optionalWording: count(/\(optional\)/g),
  requiredWording: count(/\(required\)/g),
  fieldWrappers: fieldWrappers.length,
  fieldWrappersWithError: fieldWrappers.filter((t) => t.includes("error=")).length,
  fieldWrappersWithHint: fieldWrappers.filter((t) => t.includes("hint=")).length,
  fieldRequiredProp: count(/required\??:/g),
  labels: tags("label").length,
  // Error association and live regions.
  ariaInvalid: count(/aria-invalid/g),
  ariaDescribedby: count(/aria-describedby/g),
  noticeLines: count(/<NoticeLine/g),
  roleAlert: count(/role="alert"/g),
  roleStatus: count(/role="status"/g),
  ariaLive: count(/aria-live/g),
  // Draft coverage remaining.
  draftKinds: [...new Set(app.match(/need2build:[a-z-]+-draft/g) ?? [])].length,
  draftKindNames: [...new Set(app.match(/need2build:[a-z-]+-draft/g) ?? [])],
  draftBanners: count(/<DraftBanner/g),
  // Controls and double-submit.
  buttons: buttons.length,
  buttonsDisabledAttr: buttons.filter((t) => /\bdisabled=/.test(t)).length,
  ariaDisabled: count(/aria-disabled/g),
  mutations: count(/useMutation\(/g),
  isPendingUses: count(/isPending/g),
  // Destructive actions and confirms.
  confirmWording: count(/confirm/gi),
  withdrawUses: count(/withdraw/gi),
  deleteUses: count(/delete/gi),
  // Media, links, queries.
  images: tags("img").length + tags("img", share).length,
  imagesAlt: tags("img").filter((t) => t.includes("alt=")).length,
  imagesLoading: tags("img").filter((t) => t.includes("loading=")).length,
  links: tags("a").length + tags("a", share).length,
  linksBlank: count(/target="_blank"/g),
  linksBlankRel: count(/target="_blank"[^>]*rel=/g),
  queries: count(/useQuery\(/g),
  isLoadingUses: count(/isLoading/g),
  isErrorUses: count(/isError/g),
  refetchUses: count(/refetch/g),
  skeletonUses: count(/skeleton/gi),
  emptyStateUses: count(/empty-state|EmptyState/g),
  // Keyboard and input behaviour.
  enterKeyHints: count(/enterKeyHint/g),
  inputModes: count(/inputMode=/g),
  autoCompletes: count(/autoComplete=/g),
  autoCapitalize: count(/autoCapitalize/g),
  spellCheck: count(/spellCheck/g),
  placeholders: count(/placeholder=/g),
  // Server shape.
  actions: count(/defineAction\(/g, actions),
  serverRequiredStrings: count(/\.trim\(\)\.min\(/g, actions),
  serverOptionalFields: count(/\.optional\(\)/g, actions),
  // Accessibility structure.
  ariaLabels: count(/aria-label=/g),
  ariaPressed: count(/aria-pressed/g),
  ariaExpanded: count(/aria-expanded/g),
  animations: count(/animation:/g, theme),
  reducedMotionBlocks: count(/prefers-reduced-motion/g, theme),
  deviceKeyPatterns: count(/need2build:/g, device),
};
// Which rendered fields does the server require, and is that
// visible before submit? Price the label text itself: count Field
// labels carrying an optional marker in the label string, and
// FIELDS spreads (server-bounded inputs) with no required marker.
hunt.fieldLabelsOptional = (app.match(/label=\{tr\("[^"]*\(optional\)[^"]*"\)\}/g) ?? []).length;
hunt.fieldLabelsTotal = (app.match(/<Field\s[^>]*label=/g) ?? []).length;
hunt.fieldsSpreads = count(/\{\.\.\.FIELDS\./g);
console.log(JSON.stringify(hunt, null, 2));
