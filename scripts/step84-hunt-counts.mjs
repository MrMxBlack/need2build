// Step 84 hunt, script first, counts only. No fixes in this file.
// Counts candidate inside defects across every area so the worst is
// chosen by measurement, not by habit. Counters and minimums
// (Steps 81 to 83) are closed; this hunt prices what remains:
// Enter-key implicit submission in multi-field forms, required
// marking, error association, draft gaps, keyboard hints,
// double-submit guards, destructive confirms, loading and empty
// states, media, links, server bounds.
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
  // Keyboard behaviour.
  enterKeyHints: count(/enterKeyHint/g),
  enterKeyHintSearch: count(/enterKeyHint="search"/g),
  enterKeyHintNext: count(/enterKeyHint="next"/g),
  enterKeyHintDone: count(/enterKeyHint="done"/g),
  enterKeyHintSend: count(/enterKeyHint="send"/g),
  onKeyDownHandlers: count(/onKeyDown/g),
  enterKeyGuards: count(/e\.key !== "Enter"|e\.key === "Enter"/g),
  imeCompositionGuards: count(/isComposing/g),
  inputModes: count(/inputMode=/g),
  autoCompletes: count(/autoComplete=/g),
  autoCapitalize: count(/autoCapitalize/g),
  // Required marking and error association.
  requiredAttrs: fieldTags.filter((t) => /\brequired\b/.test(t)).length,
  ariaRequired: count(/aria-required/g),
  optionalWording: count(/\(optional\)/g),
  fieldWrappers: tags("Field").length,
  fieldWrappersWithError: tags("Field").filter((t) => t.includes("error=")).length,
  fieldAriaInvalidLogic: count(/"aria-invalid": error/g),
  noticeLines: count(/<NoticeLine/g),
  roleAlert: count(/role="alert"/g),
  roleStatus: count(/role="status"/g),
  // Draft coverage remaining.
  draftKinds: [...new Set(app.match(/need2build:[a-z-]+-draft/g) ?? [])].length,
  draftBanners: count(/<DraftBanner/g),
  suspensionReasonTemplates: count(/FIELDS\.adminAction\.reason/g),
  launchLinkDraft: app.includes("need2build:launch") ? 1 : 0,
  // Controls and double-submit.
  buttons: buttons.length,
  buttonsDisabledAttr: buttons.filter((t) => /\bdisabled=/.test(t)).length,
  ariaDisabled: count(/aria-disabled/g),
  mutations: count(/useMutation\(/g),
  isPendingUses: count(/isPending/g),
  // Media, links, queries.
  images: tags("img").length + tags("img", share).length,
  imagesAlt: tags("img").filter((t) => t.includes("alt=")).length,
  links: tags("a").length + tags("a", share).length,
  queries: count(/useQuery\(/g),
  skeletonUses: count(/skeleton/gi),
  emptyStateUses: count(/empty-state|EmptyState/g),
  // Server shape.
  actions: count(/defineAction\(/g, actions),
  // Accessibility structure.
  ariaLabels: count(/aria-label=/g),
  ariaPressed: count(/aria-pressed/g),
  ariaExpanded: count(/aria-expanded/g),
  animations: count(/animation:/g, theme),
  reducedMotionBlocks: count(/prefers-reduced-motion/g, theme),
  deviceKeyPatterns: count(/need2build:/g, device),
};
// Enter-key implicit submission, priced form by form. A single-line
// input inside a multi-field form submits the whole form on Enter
// (the phone keyboard return key) unless guarded: half-filled, it
// jumps focus to the first error; complete, it publishes or saves
// before the member chose the submit button. Textarea Enter is a
// newline and select Enter is native, so only single-line inputs
// count. The testing template renders 3 input kinds from 1 tag.
// Milestone and launch-link are single-field forms where Enter
// submitting is the intent; search is not in a form.
const prematureSubmitForms = [
  ["submit need", ["submit-title", "submit-who", "submit-referenceUrl"]],
  ["proposal", ["proposal-title", "proposal-timeline", "proposal-demoUrl", "proposal-repoUrl"]],
  ["edit need", ["edit-title", "edit-who", "edit-referenceUrl"]],
  ["progress", ["workspace-progress-url"]],
  ["testing", ["testing-productName", "testing-whoCanTest", "testing-demoUrl", "testing-deadline", "testing-testerTarget"]],
  ["availability", ["availability-skills-count"]],
  ["profile", ["profile-display-name"]],
];
hunt.prematureSubmitForms = prematureSubmitForms.length;
hunt.prematureSubmitFields = prematureSubmitForms.reduce((sum, [, ids]) => sum + ids.length, 0);
hunt.prematureSubmitIdsPresent = prematureSubmitForms
  .flatMap(([, ids]) => ids)
  .filter((id) => app.includes(`id="${id}"`) || app.includes(`id={\`testing-\${key}\`}`)).length;
hunt.singleFieldSubmitForms = ["workspace-milestone", "docs-launch-link"]
  .filter((id) => app.includes(`id="${id}"`)).length;
console.log(JSON.stringify(hunt, null, 2));
