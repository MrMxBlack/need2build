// Step 32 accessibility depth: static control inventory, contrast
// recomputation for every text/badge pairing, and source invariants for
// landmarks, headings, live regions, focus return, touch targets,
// reduced motion and text zoom. Live keyboard/probe evidence is gathered
// separately in the audit browser; this script never touches live data.
// Run: bun scripts/step32-accessibility-check.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadZh } from "./zh-dict.mjs";

const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const share = readFileSync(new URL("../client/src/share-card.tsx", import.meta.url), "utf8");
const theme = readFileSync(new URL("../client/src/theme.css", import.meta.url), "utf8");
// Step 62: shipped zh.ts joins values with phrase tokens (Step 61), so
// translation presence is proven by exact decoded key lookup, stronger
// than the old raw substring scan.
const zhMap = loadZh(path.join(path.dirname(fileURLToPath(import.meta.url)), "..")).map;

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (!ok) {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` ${detail}` : ""}`);
  }
}
const count = (text, re) => (text.match(re) ?? []).length;

// Control inventory: every interactive element kind in source. Shared
// shapes count per use: GoButton one button, SearchField one input and
// clear button, FeedbackFields 3 selects and 4 textareas per use.
const inventory = {
  buttons: count(app + share, /<button\b/g) + count(app, /<GoButton/g)
    + Math.max(0, count(app, /<SearchField/g) - 1),
  links: count(app + share, /<a\s/g),
  inputs: count(app + share, /<input\b/g)
    + Math.max(0, count(app, /<SearchField/g) - 1),
  selects: count(app + share, /<select\b/g)
    + Math.max(0, count(app, /<FeedbackFields/g) - 1) * 3,
  textareas: count(app + share, /<textarea\b/g)
    + Math.max(0, count(app, /<FeedbackFields/g) - 1) * 4,
  summaries: count(app, /<summary\b/g),
};
const totalControls = Object.values(inventory).reduce((a, b) => a + b, 0);
check("control inventory is substantial", totalControls > 250, JSON.stringify(inventory));
// No click handlers on non-interactive elements.
check("no div/span/li/article onClick", !/<(div|span|li|article|p)\b[^>]*\bonClick=/.test(app + share));
// Icon-only buttons carry aria-label: buttons whose visible text is only an
// icon are the clear-search and similar; assert each aria-hidden icon button
// pattern with no text node nearby is labelled by checking known cases.
check("clear search labelled",
  app.includes('clearLabel={tr("Clear search")}') && app.includes("aria-label={clearLabel}"));
check("every img has alt", count(app + share, /<img\b/g) === count(app + share, /<img\b[^>]*\balt=/g));
check("decorative icons aria-hidden", count(app, /aria-hidden \/>/g) > 50);

// Landmarks and headings.
check("one main landmark", count(app, /<main\b/g) === 1);
check("banner headers present", count(app, /<header\b/g) === 2);
check("nav landmarks labelled", count(app, /<nav\b[^>]*aria-label=/g) >= 3);
check("skip link to main", app.includes('href="#main-content"'));
check("empty state title is a heading", /function EmptyState[\s\S]{0,900}<TitleTag\b/.test(app) && app.includes('level === 1 ? "h1" : "h2"'));
check("home stats term before definition", (() => {
  const start = app.indexOf('aria-label={tr("Platform activity")}');
  const slice = app.slice(start, start + 1200);
  return slice.indexOf("<dt") > -1 && slice.indexOf("<dt") < slice.indexOf("<dd");
})());
check("no aria-label on plain div without role", !/<div\b(?![^>]*\brole=)[^>]*\baria-label=/.test(app));
check("no aria-label on plain span", !/<span\b(?![^>]*\brole=)[^>]*\baria-label=/.test(app));
check("comparison scroll region has role", /overflow-x-auto[\s\S]{0,300}role="region"/.test(app));

// Live regions for success and error.
check("status live regions", count(app + share, /role="status"/g) >= 20);
check("alert live regions", count(app + share, /role="alert"/g) >= 10);
check("view change announced", app.includes('className="sr-only" role="status"'));
check("field errors describedby", app.includes('"aria-describedby"') && app.includes('"aria-invalid"'));
check("field hint kept beside error", !app.includes("hint && !error ? hintId"));

// Focus: visible, trap-free inline confirms with return and Escape.
check("focus-visible ring in theme", theme.includes(":focus-visible"));
check("docs section focus not suppressed", !app.includes('scroll-mt-24 focus:outline-none'));
check("main focus visible rule", theme.includes("#main-content:focus-visible"));
check("confirm escape handling", count(app, /Escape/g) >= 4);
check("confirm focus return helper", app.includes("focusSoonById"));
check("share panel aria-controls", share.includes("aria-controls"));
check("share panel escape closes", share.includes("Escape"));
check("report focus return", app.includes("report-trigger-"));
check("feedback focus return", app.includes("feedback-trigger-"));

// Touch targets and text zoom: rem text sizes, 44px minimums.
check("no fixed px text sizes", !/text-\[\d+px\]/.test(app + share));
check("base touch target rule", theme.includes("min-height: 2.75rem"));
check("person link target padded", /\.person-link, \.external-link \{[^}]*padding-block: 0\.85rem/.test(theme));
check("external link target padded", theme.includes(".external-link"));
// Step 62: Step 59 consolidated every member link into the MemberLink
// component. Step 64: the label ships in 5 mark-state variants (mark
// unknown, not checked, opened once, marked dead, marked suspicious)
// and covers every usage site; count both instead of scattered labels.
check("external links warn new tab", count(app, /opens in a new tab/g) === 5 && count(app, /<MemberLink/g) >= 13);
check("new tab warning translated", (zhMap.get("{a}: {b}, member link, not checked (opens in a new tab)") ?? "").endsWith("（在新标签页打开）"));

// Reduced motion and colour-alone status.
check("reduced motion block", theme.includes("prefers-reduced-motion: reduce"));
check("forced colors block", theme.includes("forced-colors: active"));
check("status badge carries text label", app.includes("STATUS_LABEL[status]"));
check("checklist state sr text", app.includes('tr(": ready")') && app.includes('tr(": not yet")'));

// Contrast recomputation: every foreground token on every surface, plus
// badge mixes (68% colour toward white on 14% colour over each surface).
function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function mix(a, b, p) {
  return "#" + [1, 3, 5].map((i) =>
    Math.round(parseInt(a.slice(i, i + 2), 16) * p + parseInt(b.slice(i, i + 2), 16) * (1 - p))
      .toString(16).padStart(2, "0")).join("");
}
const tokens = {};
for (const m of theme.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)) tokens[m[1]] = m[2];
const surfaces = ["bg", "bg-deep", "surface", "card", "card-raised"];
const foregrounds = ["text", "dim", "faint", "accent", "accent2", "success", "warning", "danger"];
let pairs = 0;
let worst = { ratio: 99, pair: "" };
for (const fg of foregrounds) for (const bg of surfaces) {
  pairs += 1;
  const r = ratio(tokens[fg], tokens[bg]);
  if (r < worst.ratio) worst = { ratio: r, pair: `${fg} on ${bg}` };
  check(`contrast ${fg} on ${bg}`, r >= 4.5, r.toFixed(2));
}
for (const fg of ["accent", "accent2", "success", "warning", "danger"]) for (const bg of surfaces) {
  pairs += 1;
  const r = ratio(mix(tokens[fg], "#ffffff", 0.68), mix(tokens[fg], tokens[bg], 0.14));
  if (r < worst.ratio) worst = { ratio: r, pair: `badge ${fg} on ${bg}` };
  check(`badge contrast ${fg} on ${bg}`, r >= 4.5, r.toFixed(2));
}
pairs += 2;
check("contrast on-accent", ratio(tokens["on-accent"], tokens.accent) >= 4.5);
check("contrast on-accent2", ratio(tokens["on-accent2"], tokens.accent2) >= 4.5);
check("placeholder faint on bg-deep", ratio(tokens.faint, tokens["bg-deep"]) >= 4.5);
check("differs badge black on warning", ratio("#000000", tokens.warning) >= 4.5);
pairs += 2;

// Documentation carries the Step 32 section in both languages.
check("documentation Step 32 section", app.includes("Step 32 accessibility depth"));
check("documentation Step 32 translated", zhMap.get("Step 32 accessibility depth") === "第 32 步无障碍深度");

console.log(`controls inventoried: ${totalControls} ${JSON.stringify(inventory)}`);
console.log(`contrast pairs recomputed: ${pairs}, worst ${worst.pair} ${worst.ratio.toFixed(2)}:1`);
console.log(`step32 checks: ${checks}, failures: ${failures}`);
if (failures > 0) process.exit(1);
