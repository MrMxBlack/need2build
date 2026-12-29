// Step 87 hunt, script first, counts only. No fixes in this file.
// Counts candidate inside defects across every area so the worst is
// chosen by measurement, not by habit. Counters, minimums,
// Enter-key submission and required/optional markers (Steps 81 to
// 85) are closed; this hunt prices what remains: implicit-submit
// buttons inside forms, clipboard fallbacks, dialogs and focus,
// live regions for search and notices, destructive confirms,
// double-submit guards, query error retry, autocomplete, group
// labelling, media, links and server bounds.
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
const indexHtml = read("client/index.html");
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

// Buttons inside a form without an explicit type submit the form.
// Scan each form block (forms do not nest here) for button tags.
const formBlocks = app.match(/<form\b[\s\S]*?<\/form>/g) ?? [];
const formButtons = formBlocks.flatMap((block) => tags("button", block));
const formButtonsNoType = formButtons.filter((t) => !/type=/.test(t));

const hunt = {
  bundleGzip: jsGzip,
  bundleHeadroom: 392_537 - jsGzip,
  bundleGuard: 6000,
  inputs: inputs.length,
  textareas: textareas.length,
  selects: selects.length,
  fieldTags: fieldTags.length,
  forms: tags("form").length,
  formBlocks: formBlocks.length,
  buttons: buttons.length,
  buttonsNoType: buttons.filter((t) => !/type=/.test(t)).length,
  formButtons: formButtons.length,
  formButtonsNoType: formButtonsNoType.length,
  formButtonsSubmit: formButtons.filter((t) => t.includes('type="submit"')).length,
  formButtonsButton: formButtons.filter((t) => t.includes('type="button"')).length,
  submitButtons: buttons.filter((t) => t.includes('type="submit"')).length,
  // Clipboard and copy feedback.
  clipboardWrites: count(/navigator\.clipboard/g) + count(/navigator\.clipboard/g, share),
  clipboardCatches: count(/clipboard[\s\S]{0,200}catch/g),
  execCommandFallbacks: count(/execCommand/g) + count(/execCommand/g, share),
  copyWording: count(/tr\("Copy/g),
  copiedWording: count(/Copied/g),
  // Dialogs, overlays, focus.
  roleDialog: count(/role="dialog"/g),
  ariaModal: count(/aria-modal/g),
  dialogTags: tags("dialog").length,
  escapeHandlers: count(/Escape/g),
  focusCalls: count(/\.focus\(\)/g),
  focusFirstErrorCalls: count(/focusFirstError/g),
  autoFocus: count(/autoFocus/g),
  tabIndexPositive: count(/tabIndex=\{[1-9]/g),
  skipLink: count(/skip/gi),
  mainLandmarks: tags("main").length,
  h1Tags: tags("h1").length,
  fieldsets: tags("fieldset").length,
  legends: tags("legend").length,
  checkboxInputs: inputs.filter((t) => t.includes('type="checkbox"')).length,
  radioInputs: inputs.filter((t) => t.includes('type="radio"')).length,
  // Live regions and notices.
  roleAlert: count(/role="alert"/g),
  roleStatus: count(/role="status"/g),
  ariaLive: count(/aria-live/g),
  noticeLines: count(/<NoticeLine/g),
  ariaBusy: count(/aria-busy/g),
  // Destructive actions and confirms.
  confirmWording: count(/confirm/gi),
  withdrawUses: count(/withdraw/gi),
  deleteUses: count(/delete/gi),
  suspendUses: count(/suspend/gi),
  hideUses: count(/hide/gi),
  // Double-submit and pending state.
  mutations: count(/useMutation\(/g),
  isPendingUses: count(/isPending/g),
  buttonsDisabledAttr: buttons.filter((t) => /\bdisabled=/.test(t)).length,
  ariaDisabled: count(/aria-disabled/g),
  // Queries, loading, error retry.
  queries: count(/useQuery\(/g),
  isLoadingUses: count(/isLoading/g),
  isErrorUses: count(/isError/g),
  refetchUses: count(/refetch/g),
  retryWording: count(/tr\("Retry/g) + count(/tr\("Try again/g),
  skeletonUses: count(/skeleton/gi),
  emptyStateUses: count(/empty-state|EmptyState/g),
  // Draft coverage remaining.
  draftKinds: [...new Set(app.match(/need2build:[a-z-]+-draft/g) ?? [])].length,
  draftBanners: count(/<DraftBanner/g),
  // Input behaviour remaining.
  autoCompletes: count(/autoComplete=/g),
  inputsNoAutoComplete: inputs.filter((t) => !t.includes("autoComplete")).length,
  textInputsNoAutoComplete: inputs.filter(
    (t) => !/type="(checkbox|radio|file|hidden|search)"/.test(t) && !t.includes("autoComplete"),
  ).length,
  autoCapitalize: count(/autoCapitalize/g),
  spellCheck: count(/spellCheck/g),
  inputModes: count(/inputMode=/g),
  placeholders: count(/placeholder=/g),
  enterKeyHints: count(/enterKeyHint/g),
  // Media and links.
  images: tags("img").length + tags("img", share).length,
  imagesAlt: tags("img").filter((t) => t.includes("alt=")).length,
  links: tags("a").length + tags("a", share).length,
  linksBlank: count(/target="_blank"/g),
  linksBlankRel: count(/target="_blank"[^>]*rel=/g),
  // Structure and shell.
  ariaLabels: count(/aria-label=/g),
  ariaPressed: count(/aria-pressed/g),
  ariaExpanded: count(/aria-expanded/g),
  ariaInvalid: count(/aria-invalid/g),
  ariaDescribedby: count(/aria-describedby/g),
  lineClamps: count(/line-clamp/g),
  titleAttrs: count(/\stitle=/g),
  viewportMeta: (indexHtml.match(/<meta name="viewport"[^>]*>/) ?? [""])[0],
  animations: count(/animation:/g, theme),
  reducedMotionBlocks: count(/prefers-reduced-motion/g, theme),
  // Server shape.
  actions: count(/defineAction\(/g, actions),
  deviceKeyPatterns: count(/need2build:/g, device),
};
// Second pass: choice groups, truncation, timers, routing, labels.
hunt.detailsTags = tags("details").length;
hunt.summaryTags = tags("summary").length;
hunt.truncateUses = count(/\btruncate\b/g);
hunt.breakAllUses = count(/break-all/g);
hunt.preWrapUses = count(/whitespace-pre-wrap/g);
hunt.setIntervals = count(/setInterval/g);
hunt.setTimeouts = count(/setTimeout/g);
hunt.historyPush = count(/history\.pushState/g);
hunt.historyReplace = count(/history\.replaceState/g);
hunt.hashAssignments = count(/location\.hash\s*=/g);
hunt.inputsNoAriaLabel = inputs.filter((t) => !t.includes("aria-label")).length;
hunt.textareasNoAriaLabel = textareas.filter((t) => !t.includes("aria-label")).length;
hunt.selectsNoAriaLabel = selects.filter((t) => !t.includes("aria-label")).length;
hunt.buttonsNoAriaLabel = buttons.filter((t) => !t.includes("aria-label")).length;
hunt.ariaCurrent = count(/aria-current/g);
hunt.roleGroup = count(/role="group"/g);
hunt.roleRadiogroup = count(/role="radiogroup"/g);
hunt.roleRadio = count(/role="radio"/g);
hunt.ariaChecked = count(/aria-checked/g);
hunt.choiceButtons = count(/aria-pressed=\{/g);
hunt.optionTags = tags("option").length;
hunt.onChangeHandlers = count(/onChange=/g);
hunt.onBlurHandlers = count(/onBlur=/g);
hunt.onPasteHandlers = count(/onPaste/g);
hunt.onDropHandlers = count(/onDrop/g);
hunt.fileInputs = inputs.filter((t) => t.includes('type="file"')).length;
hunt.fileInputsAccept = inputs.filter((t) => t.includes('type="file"') && t.includes("accept=")).length;
hunt.numberInputs = inputs.filter((t) => t.includes('type="number"')).length;
hunt.datetimeInputs = inputs.filter((t) => t.includes('type="datetime-local"')).length;
hunt.searchInputs = inputs.filter((t) => t.includes('type="search"')).length;
hunt.noValidateForms = count(/noValidate/g);
hunt.preventDefaults = count(/preventDefault\(\)/g);
hunt.textInputsDetail = inputs
  .filter((t) => !/type="(checkbox|radio|file|hidden)"/.test(t))
  .map((t) => {
    const id = (t.match(/id=(?:\{`([^`]+)`|"([^"]+)")/) ?? []).slice(1).filter(Boolean)[0] ?? "?";
    const type = (t.match(/type="([^"]+)"/) ?? [])[1] ?? "text";
    return `${id}:${type}:${t.includes("autoComplete") ? "ac" : "NOAC"}:${t.includes("autoCapitalize") ? "cap" : "nocap"}`;
  });
console.log(JSON.stringify(hunt, null, 2));
