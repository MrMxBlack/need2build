// Translation key parity check for NEED2BUILD interface languages.
//
// Extracts every English interface key the client can render:
//   - tr("...") calls in App.tsx (including conditional key choices)
//   - label maps, categories, filter/nav labels and the category guide
//   - tr/translate keys and word maps in i18n.tsx (server system text)
//   - server error messages, validation messages and analytics labels
//     from server/src/actions.ts, plus the exact system sentences the
//     server stores in history and notification bodies
// and fails if any key is missing from the shipped Chinese dictionary
// (client/src/zh.ts, generated from i18n/zh-source.json), has an empty
// translation, or drops a {placeholder}. Member-written content is never
// a key. Run: bun scripts/check-i18n.mjs
import ts from "../node_modules/typescript/lib/typescript.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadZh } from "./zh-dict.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const keys = new Set();
const add = (k) => {
  if (k) keys.add(k);
};
const parse = (rel) => {
  const file = path.join(root, rel);
  const src = fs.readFileSync(file, "utf8");
  return ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
};

for (const clientFile of ["client/src/App.tsx", "client/src/share-card.tsx"]) {
  const sf = parse(clientFile);
  const MAPS = new Set([
    "STATUS_LABEL", "DEVICE_LABEL", "PLATFORM_LABEL", "ISSUE_LABEL", "TIMELINE_EVENT_LABEL",
    "REPORT_REASON_LABEL", "TARGET_TYPE_LABEL", "LINK_KIND_LABEL", "LINK_WARNING_MESSAGE", "MODERATION_ACTION_LABEL", "STAT_LABEL", "STAT_LABEL_SINGULAR", "RISK_REASON_LABEL", "TIMELINE_EVENT_LABEL", "BACKUP_REFUSAL_TEXT",
  ]);
  const collectStrings = (rootNode) => {
    const collect = (n, parent) => {
      const compared =
        parent &&
        ts.isBinaryExpression(parent) &&
        (parent.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
          parent.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken);
      if (ts.isStringLiteral(n) && !compared) add(n.text);
      n.forEachChild((c) => collect(c, n));
    };
    if (rootNode) collect(rootNode, null);
  };
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (node.expression.text === "tr") collectStrings(node.arguments[0]);
      // Step 28 date helpers take lang directly and translate their
      // plain unavailable wording through translate(lang, "...").
      if (node.expression.text === "translate") collectStrings(node.arguments[1]);
      // Step 26 notices store the English key and render it in the
      // current language, so their keys are interface keys too.
      if (node.expression.text === "errorNotice") collectStrings(node.arguments[1]);
      if (node.expression.text === "showNotice") collectStrings(node.arguments[0]);
      if (node.expression.text === "copyText") collectStrings(node.arguments[1]);
      if (
        ["setNotice", "setSuccessNotice", "setExportNotice", "setInviteNotice", "setCommentNotice", "setStatusNotice", "setMilestoneNotice", "setProgressNotice", "setTestingNotice", "setNameError"].includes(
          node.expression.text,
        ) &&
        node.arguments[0] &&
        ts.isObjectLiteralExpression(node.arguments[0])
      )
        for (const prop of node.arguments[0].properties)
          if (ts.isPropertyAssignment(prop) && prop.name.getText(sf) === "text")
            collectStrings(prop.initializer);
    }
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(sf) === "text" &&
      ts.isObjectLiteralExpression(node.parent) &&
      node.parent.properties.some(
        (prop) =>
          ts.isPropertyAssignment(prop) && ["error", "vars", "server"].includes(prop.name.getText(sf)),
      )
    )
      collectStrings(node.initializer);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const name = node.name.text;
      if (MAPS.has(name) && ts.isObjectLiteralExpression(node.initializer))
        for (const prop of node.initializer.properties)
          if (ts.isPropertyAssignment(prop) && ts.isStringLiteral(prop.initializer)) add(prop.initializer.text);
      if (name === "CATEGORIES" && ts.isAsExpression(node.initializer))
        for (const el of node.initializer.expression.elements) if (ts.isStringLiteral(el)) add(el.text);
      if ((name === "FILTERS" || name === "NAV") && ts.isArrayLiteralExpression(node.initializer))
        for (const el of node.initializer.elements)
          if (ts.isObjectLiteralExpression(el))
            for (const prop of el.properties)
              if (
                ts.isPropertyAssignment(prop) &&
                prop.name.getText(sf) === "label" &&
                ts.isStringLiteral(prop.initializer)
              )
                add(prop.initializer.text);
      if (name === "CATEGORY_GUIDE" && ts.isObjectLiteralExpression(node.initializer)) {
        const collect = (n) => {
          if (
            ts.isPropertyAssignment(n) &&
            ["prompt", "weak", "strong"].includes(n.name.getText(sf)) &&
            ts.isStringLiteral(n.initializer)
          )
            add(n.initializer.text);
          n.forEachChild(collect);
        };
        collect(node.initializer);
      }
    }
    node.forEachChild(visit);
  };
  visit(sf);
}

{
  const sf = parse("client/src/i18n.tsx");
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      (node.expression.text === "tr" || node.expression.text === "translate")
    ) {
      const collect = (n, parent) => {
        const compared =
          parent &&
          ts.isBinaryExpression(parent) &&
          (parent.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
            parent.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken);
        if (ts.isStringLiteral(n) && !compared) add(n.text);
        n.forEachChild((c) => collect(c, n));
      };
      const arg = node.expression.text === "translate" ? node.arguments[1] : node.arguments[0];
      if (arg) collect(arg, node);
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer) &&
      ["CHANGED_FIELDS", "STATUS_WORDS", "VERDICT_WORDS", "FIELD_WORDS", "ISSUE_WORDS"].includes(node.name.text)
    )
      for (const prop of node.initializer.properties)
        if (ts.isPropertyAssignment(prop) && ts.isStringLiteral(prop.initializer)) add(prop.initializer.text);
    // Trending part keys chosen by a conditional into a `key` variable.
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "key" && node.initializer) {
      const collect = (n, parent) => {
        const compared =
          parent &&
          ts.isBinaryExpression(parent) &&
          (parent.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
            parent.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken);
        if (ts.isStringLiteral(n) && !compared) add(n.text);
        n.forEachChild((c) => collect(c, n));
      };
      collect(node.initializer, node);
    }
    node.forEachChild(visit);
  };
  visit(sf);
}

const server = fs.readFileSync(path.join(root, "server/src/actions.ts"), "utf8");
for (const m of server.matchAll(/throw new Error\("([^"]+)"\)/g)) add(m[1]);
for (const m of server.matchAll(/\.(?:min|max)\(\d+, "([^"]+)"\)/g)) add(m[1]);
for (const m of server.matchAll(/label: "([^"]+)"/g)) add(m[1]);
for (const extra of [
  "This need cannot be withdrawn while a builder's accepted, in-progress or testing proposal depends on it.",
  "This testing request is already closed: its feedback deadline has passed.",
  "This testing request is already closed.",
  "This testing request was closed by the builder, so new feedback is no longer accepted.",
  "This need was withdrawn by its author and can no longer be followed.",
  "Original problem submitted.",
  "Original problem submitted with a screenshot.",
  "Need withdrawn by its author. It has left the public board and counts; this history remains for the author and the platform owner.",
  "A community member supported this need.",
  "Completion evidence verified by moderation.",
  "Need hidden by moderation.",
  "Need restored by moderation.",
  "Featured by moderation.",
  "Removed from featured by moderation.",
  "Duplicate mark removed by moderation.",
  "A comment was hidden by moderation.",
  "A comment was restored by moderation.",
  "No tester feedback yet, so there is no tester evidence to judge readiness from.",
  "This share card is not available for hidden, withdrawn or unavailable content.",
  "You already posted this exact text recently. Repeating the same post does not help it reach more people; edit the original or write what is genuinely new.",
  "This feedback is almost identical to feedback you submitted recently. Please write what was specific to this test instead of repeating the earlier text.",
  "Almost identical to a post this member made in the last 7 days.",
  "Held for owner review, then approved and published.",
  "A proposal was hidden by moderation.",
])
  add(extra);

// Step 57: shipped zh.ts carries values plus key hashes; loadZh decodes
// it and verifies it against i18n/zh-source.json entry by entry.
const zhLoaded = loadZh(root);
const zh = zhLoaded.map;
console.log(`zh shipped mismatches: ${zhLoaded.mismatches}`);

const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
const missing = [...keys].filter((k) => !zh.has(k));
const empty = [...keys].filter((k) => zh.has(k) && zh.get(k).trim() === "" && k.trim() !== "");
const dropped = [...keys].filter((k) => zh.has(k) && placeholders(k) !== placeholders(zh.get(k)));
const unused = [...zh.keys()].filter((k) => !keys.has(k));
console.log(`interface keys: ${keys.size}, zh entries: ${zh.size}`);
console.log(`missing: ${missing.length}, empty: ${empty.length}, placeholder mismatches: ${dropped.length}, unused entries: ${unused.length}`);
for (const k of missing) console.log("MISSING", JSON.stringify(k));
for (const k of empty) console.log("EMPTY", JSON.stringify(k));
for (const k of dropped) console.log("PLACEHOLDER", JSON.stringify(k), "=>", JSON.stringify(zh.get(k)));
for (const k of unused) console.log("UNUSED", JSON.stringify(k));
if (missing.length || empty.length || dropped.length || zhLoaded.mismatches) process.exit(1);
console.log("i18n parity OK: zero missing keys");
