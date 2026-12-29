// Step 47 real-device approximations: static invariants for landscape,
// 320px, 200 percent text, keyboard, reduced motion and forced colours.
// Live evidence is the Chrome CDP run (emulated viewports and media,
// screenshots in EN and ZH); this script pins the fixes so they cannot
// silently regress. It never touches live data.
// Run: bun scripts/step47-device-approx-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadZh } from "./zh-dict.mjs";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
let checks = 0; const failures = [];
const check = (name, cond) => { checks++; if (!cond) failures.push(name); };
const app = read("client/src/App.tsx"), zh = read("client/src/zh.ts"),
  theme = read("client/src/theme.css"), share = read("client/src/share-card.tsx");

// 200 percent text: nothing may push past the viewport edge.
check("button max width", /button \{\s*max-width: 100%;/.test(theme));
check("nav icon capped to cell", theme.includes("width: min(2.6rem, 100%)"));
check("wordmark never breaks", /\.wordmark \{[^}]*white-space: nowrap/.test(theme));
check("wordmark small never breaks", /\.wordmark small \{\s*white-space: nowrap/.test(theme));
check("language toggle nowrap", app.includes("min-h-11 whitespace-nowrap rounded-full"));
check("language toggle flex-none", app.includes("inline-flex flex-none items-center rounded-full"));
check("mobile masthead wraps whole", app.includes("flex max-w-6xl flex-wrap items-center gap-x-3"));
check("share paragraph can shrink", share.includes('className="min-w-0 flex-1 basis-48') && !share.includes("min-w-48 flex-1"));

// Landscape short phone: one-row masthead, wider hero measure.
check("landscape compact nav links", theme.includes(".masthead .nav-link") && theme.includes("padding-inline: 0.55rem"));
check("landscape hero measure", theme.includes("max-width: 22ch"));
check("landscape media query present", theme.includes("@media (orientation: landscape) and (max-height: 500px)"));

// Forced colours: state survives without the accent fill.
check("forced colours current outline", theme.includes('[aria-current="page"], button[aria-pressed="true"]') && theme.includes("outline: 2px solid Highlight"));
check("forced colours borders", theme.includes("border-color: CanvasText"));
check("forced colours no blueprint ruling", /forced-colors: active\) \{[\s\S]*background-image: none/.test(theme));

// Reduced motion and keyboard focus stay wired.
check("reduced motion block", theme.includes("@media (prefers-reduced-motion: reduce)"));
check("focus visible ring", theme.includes(":focus-visible") && theme.includes("outline: 2px solid var(--accent)"));
check("skip link", app.includes('href="#main-content"'));
check("scroll margin under sticky bars", theme.includes("scroll-margin-top: 6.5rem") && theme.includes("scroll-margin-bottom: 6rem"));
check("main bottom padding clears nav", app.includes("pb-32 sm:px-6 md:pb-16"));
check("bottom nav safe area", app.includes("bottom-nav fixed inset-x-0 bottom-safe-offset-2 z-20")); // Step 74: floating nav safe-area offset since Step 73

// Documentation records the round honestly in both languages.
check("documentation step 47", app.includes("Step 47 real-device approximations"));
check("documentation step 47 translated", loadZh(root).map.get("Step 47 real-device approximations") === "第 47 步：真实设备近似验证");
check("emulation limits named", app.includes("what emulation cannot prove"));
check("no seeded activity claim", app.includes("no seeded live activity exists, and public sharing stays off"));

console.log(`step47 checks: ${checks}, failures: ${failures.length}`);
for (const f of failures) console.log(`FAIL ${f}`);
if (failures.length) process.exit(1);
