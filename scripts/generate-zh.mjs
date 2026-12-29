// Regenerates client/src/zh.ts from i18n/zh-source.json (Step 57,
// tightened in Steps 61 and 64).
//
// Edit translations only in i18n/zh-source.json (English key to Chinese
// value), then run: bun scripts/generate-zh.mjs
// The generated file ships Chinese values plus 24-bit hashes of the
// English keys instead of repeating every English key in the bundle;
// the English strings already ship once in App.tsx, i18n.tsx and
// share-card.tsx. Step 64 keeps the values in source order, where
// strings written for one surface sit together and gzip can reuse
// their shared wording inside its window; the earlier hash order
// scattered similar values across the whole table and cost about
// 8,000 gzipped bytes. Hashes therefore travel packed four bytes
// each in the same order and zhLookup reads a map built at load.
// Step 67: phrase tokens fill U+0100 to U+01FF, two UTF-8 bytes;
// Step 75 extends the same two-byte range to U+02FF for 512 tokens;
// Step 77 extends it to U+04FF for 1024 tokens. Step 79 measured
// 1792 phrase tokens worse in gzip (headroom 3,973) and instead
// splits the two-byte range: 512 phrase tokens, then the 768 most
// frequent remaining three-byte characters remapped to single
// two-byte tokens against a CHARS table (payload gzip about 94,300
// against 101,000), wording exact, loader-verified entry by entry.
// each instead of the three-byte private-use range, wording exact.
// Phrase tokens fill the full token byte, chosen greedily below by
// counted saving so the table stays reproducible. --check exits
// non-zero if the shipped file differs.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zhHash } from "./zh-dict.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = JSON.parse(fs.readFileSync(path.join(root, "i18n/zh-source.json"), "utf8"));
const entries = Object.entries(source).map(([en, zh]) => ({ en, zh, hash: zhHash(en) }));
const seen = new Set();
for (const e of entries) {
  if (seen.has(e.hash)) throw new Error(`hash collision: ${JSON.stringify(e.en)}`);
  seen.add(e.hash);
  if (e.zh.includes("|"))
    throw new Error(`translation contains the separator character: ${JSON.stringify(e.en)}`);
  for (let i = 0; i < 1280; i++)
    if (e.zh.includes(String.fromCharCode(0x100 + i)))
      throw new Error(`translation contains a phrase token character: ${JSON.stringify(e.en)}`);
}
// Step 61 phrase tokens: the most repeated Chinese phrases ship once in
// a small table and travel as single U+0100-range characters inside the
// joined values. The generator refuses a translation that already
// contains a token character, and the parity loader decodes and verifies
// every value against the JSON source, so a token can never silently
// change wording.
// Step 64 filled the token byte to 256 phrases by counted saving and
// Step 68 chose the additions greedily in batches of eight on the
// already-encoded values, recounting after each batch, so every pick
// is priced on what is actually left. Step 74 measured the forced
// base list wasteful once the Step 73 identity and Step 74 section
// landed (bundle saving against Step 63 slipped to 5,971): the whole
// table is now chosen by the same greedy batches from an empty table
// with candidates up to 24 characters (Step 87, measured saving about 449 payload gzip bytes against 16) (measured payload gzip 103,021
// against 103,204 at 8), wording exact, regeneration deterministic
// (saving, then the phrase itself, breaks every tie). A candidate can never contain a token
// or the separator, so decoding stays a single exact pass.
const PHRASES = [];
let encodedValues = entries.map((e) => e.zh);
while (PHRASES.length < 512) {
  const counts = new Map();
  for (const value of encodedValues) {
    // Count inside runs between separator/token characters only: the
    // same candidates the per-character refusal admitted, counted
    // without rescanning every substring for a forbidden character.
    for (const run of value.split(/[|\u0100-\u02ff]/)) {
      for (let len = 2; len <= 24 && len <= run.length; len++) {
        for (let i = 0; i + len <= run.length; i++) {
          const s = run.slice(i, i + len);
          counts.set(s, (counts.get(s) ?? 0) + 1);
        }
      }
    }
  }
  const ranked = [...counts.entries()]
    .map(([s, c]) => { const bytes = Buffer.byteLength(s); return { s, saving: c * (bytes - 2) - (bytes + 3) }; })
    .filter((x) => x.saving > 0)
    .sort((a, b) => b.saving - a.saving || (a.s < b.s ? -1 : 1));
  const picked = [];
  for (const cand of ranked) {
    if (PHRASES.length + picked.length >= 512) break;
    if (picked.some((p) => p.includes(cand.s) || cand.s.includes(p))) continue;
    picked.push(cand.s);
    if (picked.length >= 8) break;
  }
  if (!picked.length) break;
  for (const phrase of picked) {
    const token = String.fromCharCode(0x100 + PHRASES.length);
    PHRASES.push(phrase);
    encodedValues = encodedValues.map((v) => v.split(phrase).join(token));
  }
}
if (PHRASES.length !== 512) throw new Error(`phrase table must fill 512 tokens, got ${PHRASES.length}`);
// Step 79 character tokens: after phrase encoding, the 768 most
// frequent remaining characters that cost three UTF-8 bytes travel
// as single two-byte tokens U+0300 to U+05FF against CHARS below.
// ASCII and two-byte characters are never remapped. Count, then the
// character itself, breaks every tie, so regeneration is exact.
const charCounts = new Map();
for (const value of encodedValues)
  for (const ch of value) {
    if (ch.codePointAt(0) < 0x800) continue;
    charCounts.set(ch, (charCounts.get(ch) ?? 0) + 1);
  }
const CHARS = [...charCounts.entries()]
  .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  .slice(0, 768)
  .map(([ch]) => ch)
  .join("");
if (CHARS.length !== 768) throw new Error(`character table must fill 768 tokens, got ${CHARS.length}`);
const charToken = new Map([...CHARS].map((ch, i) => [ch, String.fromCharCode(0x300 + i)]));
encodedValues = encodedValues.map((v) => [...v].map((ch) => charToken.get(ch) ?? ch).join(""));
// Packed 24-bit hashes in source order, little-endian, base64
// (Step 70: one byte per entry saved; the collision check above
// refuses any table where two keys share a 24-bit hash).
const hashBytes = Buffer.alloc(entries.length * 3);
entries.forEach((e, i) => {
  hashBytes[i * 3] = e.hash & 0xff;
  hashBytes[i * 3 + 1] = (e.hash >> 8) & 0xff;
  hashBytes[i * 3 + 2] = (e.hash >> 16) & 0xff;
});
const b64 = hashBytes.toString("base64");
const b64Lines = [];
for (let i = 0; i < b64.length; i += 100) b64Lines.push(b64.slice(i, i + 100));
// Split the joined values into source lines at separator boundaries so
// the generated file stays diffable; the runtime rejoins then splits.
const valueLines = [];
{
  let line = "";
  for (const encoded of encodedValues) {
    const piece = (line ? "|" : "") + encoded;
    if (line && Buffer.byteLength(line + piece) > 400) {
      valueLines.push(line);
      line = encoded;
    } else {
      line += piece;
    }
  }
  if (line) valueLines.push(line);
}

const out = `// Simplified Chinese interface strings (Step 57 bundle diet, Step 61
// encoding trim, Step 64 source order).
//
// Generated by scripts/generate-zh.mjs from i18n/zh-source.json, the
// readable English-to-Chinese source of truth. Do not edit this file by
// hand: edit the JSON, then run bun scripts/generate-zh.mjs.
//
// The bundle used to repeat every English key here (344,234 raw bytes of
// keys for 2,447 entries at Step 56) even though each English string
// already ships once in the interface code, and gzip cannot deduplicate
// copies that sit far apart. This file therefore ships only the Chinese
// values plus the 24-bit FNV-1a hashes of the English keys, packed three
// bytes each in the same order as the values (Step 70; the generator
// refuses a table with any 24-bit collision). Values stay in source
// order, where strings written for one surface sit together and gzip
// reuses their shared wording; the earlier hash order scattered similar
// values and cost about 8,000 gzipped bytes. Values travel as one
// separator-joined string (no translation contains the separator; the
// generator refuses one that does), with the 512 most repeated Chinese
// phrases tokenised to single U+0100 to U+02FF characters against the
// PHRASES table below, and the 768 most frequent remaining three-byte
// characters remapped to U+0300 to U+05FF against CHARS, decoded at load. Member-written content is
// never looked up here; only interface text and known server-generated
// system text are. A parity check extracts every interface key and
// fails if any key is missing, empty, placeholder-mismatched or unused,
// and verifies this generated file against the JSON source entry by
// entry, hash by hash, in order.
const HASHES_B64 =
${b64Lines.map((l, i) => `  ${JSON.stringify(l)}${i === b64Lines.length - 1 ? ";" : " +"}`).join("\n")}
const VALUES_JOINED =
${valueLines.map((l, i) => `  ${JSON.stringify(l)}${i === valueLines.length - 1 ? ";" : ' + "|" +'}`).join("\n")}

const PHRASES = ${JSON.stringify(PHRASES)};
const CHARS = ${JSON.stringify(CHARS)};
const VALUES = VALUES_JOINED.split("|").map((value) =>
  value.replace(/[\\u0100-\\u05FF]/g, (token) => {
    const at = token.charCodeAt(0) - 0x100;
    return (at < PHRASES.length ? PHRASES[at] : CHARS[at - PHRASES.length]) ?? token;
  }),
);
const BY_HASH = new Map<number, string>();
{
  const bytes = Uint8Array.from(atob(HASHES_B64), (c) => c.charCodeAt(0));
  for (let i = 0; i < VALUES.length; i++) {
    const at = i * 3;
    const hash =
      (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
    BY_HASH.set(hash, VALUES[i] ?? "");
  }
}

export const ZH_ENTRY_COUNT = VALUES.length;

export function zhLookup(en: string): string | undefined {
  let h = 0x811c9dc5;
  for (let i = 0; i < en.length; i++) {
    h ^= en.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= en.length;
  h = Math.imul(h, 0x01000193);
  return BY_HASH.get((h >>> 0) & 0xffffff);
}
`;

const target = path.join(root, "client/src/zh.ts");
if (process.argv.includes("--check")) {
  const current = fs.readFileSync(target, "utf8");
  console.log(`zh.ts generated check: entries=${entries.length} phrases=${PHRASES.length} chars=${CHARS.length} bytes=${Buffer.byteLength(out)} match=${current === out}`);
  if (current !== out) process.exit(1);
} else {
  fs.writeFileSync(target, out);
  console.log(`zh.ts written: entries=${entries.length} phrases=${PHRASES.length} chars=${CHARS.length} bytes=${Buffer.byteLength(out)}`);
}
