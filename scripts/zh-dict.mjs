// Shared Simplified Chinese dictionary loader for check scripts (Step 57,
// encoding tightened in Steps 61 and 64).
//
// The shipped client/src/zh.ts no longer repeats every English key: it
// carries the Chinese values as one separator-joined string in source
// order (Step 64, so similar values sit together for gzip) plus the
// 24-bit FNV-1a hashes of the English keys packed three bytes each in
// the same order, base64 encoded. The readable source of truth is
// i18n/zh-source.json; this loader decodes the shipped file and
// verifies it against that source entry by entry, in order, hash by
// hash, so a stale or hand-edited generated file is a counted
// mismatch, never a silent pass.
import ts from "../node_modules/typescript/lib/typescript.js";
import fs from "node:fs";
import path from "node:path";

export function zhHash(en) {
  let h = 0x811c9dc5;
  for (let i = 0; i < en.length; i++) {
    h ^= en.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= en.length;
  h = Math.imul(h, 0x01000193);
  // Step 70 bundle diet: 24 bits, collision-checked by the generator
  // against every shipped key (0 collisions at 2,668 entries), saves
  // one packed byte per entry against the 32-bit table.
  return (h >>> 0) & 0xffffff;
}

export function loadZh(root) {
  const src = fs.readFileSync(path.join(root, "client/src/zh.ts"), "utf8");
  const sf = ts.createSourceFile("zh.ts", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let hashesB64 = "";
  let joined = "";
  const phrases = [];
  let chars = "";
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const name = node.name.getText(sf);
      if (name === "PHRASES" && ts.isArrayLiteralExpression(node.initializer)) {
        for (const el of node.initializer.elements)
          if (ts.isStringLiteral(el)) phrases.push(el.text);
      }
      if (name === "CHARS" && ts.isStringLiteral(node.initializer)) chars = node.initializer.text;
      if (name === "HASHES_B64" || name === "VALUES_JOINED") {
        const collect = (n) => {
          if (ts.isStringLiteral(n)) {
            if (name === "HASHES_B64") hashesB64 += n.text;
            else joined += n.text;
          }
          n.forEachChild(collect);
        };
        collect(node.initializer);
      }
    }
    node.forEachChild(visit);
  };
  visit(sf);
  const values = (joined === "" ? [] : joined.split("|")).map((value) =>
    value.replace(/[\u0100-\u05FF]/g, (token) => {
      const at = token.charCodeAt(0) - 0x100;
      return (at < phrases.length ? phrases[at] : chars[at - phrases.length]) ?? token;
    }),
  );
  const bytes = Buffer.from(hashesB64, "base64");
  const hashes = [];
  for (let i = 0; i + 3 <= bytes.length; i += 3)
    hashes.push(bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16));
  // Trailing bytes would mean the table and the values disagree.
  if (bytes.length % 3 !== 0) hashes.push(-1);
  const source = JSON.parse(fs.readFileSync(path.join(root, "i18n/zh-source.json"), "utf8"));
  const byHash = new Map();
  hashes.forEach((h, i) => byHash.set(h, values[i]));
  const map = new Map();
  let mismatches = 0;
  const sourceEntries = Object.entries(source);
  sourceEntries.forEach(([en, zh], i) => {
    map.set(en, zh);
    if (byHash.get(zhHash(en)) !== zh) mismatches++;
    // Source order is part of the encoding: the shipped hash and value
    // at each position must be this entry's, not merely present.
    if (hashes[i] !== zhHash(en) || values[i] !== zh) mismatches++;
  });
  if (hashes.length !== values.length) mismatches += Math.abs(hashes.length - values.length);
  if (new Set(hashes).size !== hashes.length) mismatches += hashes.length - new Set(hashes).size;
  if (values.length !== sourceEntries.length) mismatches += Math.abs(values.length - sourceEntries.length);
  return { map, values, hashes, phrases, chars, mismatches, sourceCount: sourceEntries.length, shippedBytes: Buffer.byteLength(src) };
}
