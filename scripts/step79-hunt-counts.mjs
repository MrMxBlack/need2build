// Step 79 hunt, script first, counts only. No fixes in this file.
// Bundle diet first: measure headroom against the 6,000 guard Step 78
// lowered to 4,500, then count the next worst inside defects.
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const app = read("client/src/App.tsx");
const device = read("client/src/device-state.ts");
const zh = read("client/src/zh.ts");
const gen = read("scripts/generate-zh.mjs");
const count = (re, s = app) => (s.match(re) ?? []).length;

const assets = fs.readdirSync(path.join(root, "client/dist/assets"));
const jsFile = assets.find((f) => f.endsWith(".js")) ?? "";
const jsBytes = fs.readFileSync(path.join(root, "client/dist/assets", jsFile));
const jsGzip = gzipSync(jsBytes).length;
const headroom = 392_537 - jsGzip;

const hunt = {
  // Bundle: guard 6,000, Step 78 shipped at least 4,500.
  jsRaw: jsBytes.length,
  jsGzip,
  headroom,
  deficitTo6000: Math.max(0, 6000 - headroom),
  guardInStep78: count(/>= 4500/g, read("scripts/step78-worst-defects-check.mjs")),
  registerGuard4500: count(/headroom at least 4,500/g),
  // Chinese phrase tokens: U+0100..U+07FF are all two UTF-8 bytes.
  zhTokensUsed: Number(gen.match(/PHRASES\.length < (\d+)/)?.[1] ?? 0),
  zhTokenCapacity2Byte: 0x800 - 0x100,
  zhTokensUnused: 0x800 - 0x100 - Number(gen.match(/PHRASES\.length < (\d+)/)?.[1] ?? 0),
  zhSourceBytes: Buffer.byteLength(zh),
  // Remaining writing with no device draft (server maxima).
  profileDraft: count(/profile-draft/g),
  profileMax: 60 + 300,
  availabilityDraft: count(/availability-draft/g),
  availabilityMax: 160 + 200,
  milestoneDraft: count(/milestone-draft/g),
  milestoneMax: 160,
  ownerReasonDraft: count(/suspend.*draft|reason-draft/g),
  launchLinkDraft: count(/launch-draft/g),
  draftHookUses: count(/useDeviceDraft\(/g),
  // Silent length caps: textareas vs visible counters.
  textareas: count(/<textarea\b/g),
  charCounters: count(/<CharCount/g),
  // Images: layout stability and lazy loading.
  images: count(/<img\b/g),
  imagesWithDimensions: count(/<img[^>]*\bwidth=/g),
  lazyImages: count(/loading="lazy"/g),
  // Keyboard hints on single-line fields.
  enterKeyHints: count(/enterKeyHint/g),
  fieldsTotal: count(/<(?:input|textarea|select)\b/g),
  // Polling and accessibility shape.
  refetchIntervals: count(/refetchInterval/g),
  ariaInvalidInSource: count(/aria-invalid/g),
  roleAlert: count(/role="alert"/g),
  knownDeviceKeyPatterns: count(/need2build:/g, device),
};
console.log(JSON.stringify(hunt, null, 2));
