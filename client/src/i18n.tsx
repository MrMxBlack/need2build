import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { setFailureNoticeText } from "@hatch/space-sdk/client";
import { parseStoredLanguage, parseStrictInstantMs } from "./device-state";
import { zhLookup } from "./zh";

// Interface language: English (default) or Simplified Chinese. The choice
// is remembered on this device only. Member-written content (need text,
// comments, proposals, feedback, names, bios) is never translated or
// altered; only interface strings and known server-generated system text
// (errors, history events, notification framing) render in the viewer's
// chosen language. NEED codes, numbers and links stay exact.
export type Lang = "en" | "zh";

const STORAGE_KEY = "need2build-lang";

export type Translate = (en: string, vars?: Record<string, string | number | null | undefined>) => string;

function fill(template: string, vars?: Record<string, string | number | null | undefined>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_whole, name: string) =>
    vars[name] === undefined || vars[name] === null ? "" : String(vars[name]),
  );
}

export function translate(lang: Lang, en: string, vars?: Record<string, string | number | null | undefined>): string {
  if (lang === "en") return fill(en, vars);
  return fill(zhLookup(en) ?? en, vars);
}

export function localeOf(lang: Lang): string {
  return lang === "zh" ? "zh-CN" : "en-GB";
}

// Words the server embeds inside system sentences. Each maps to an English
// interface key that already lives in the dictionary.
const CHANGED_FIELDS: Record<string, string> = {
  title: "title",
  description: "description",
  "why it matters": "why it matters",
  "who experiences it": "who experiences it",
  "what success looks like": "what success looks like",
  category: "category",
  "reference link": "reference link",
  "screenshot replaced": "screenshot replaced",
  "screenshot added": "screenshot added",
  "screenshot removed": "screenshot removed",
  "proposed solution": "proposed solution",
  "what will be built": "what will be built",
  "technical approach": "technical approach",
  timeline: "timeline",
  limitations: "limitations",
  "demo link": "demo link",
  "repository link": "repository link",
  "completion note": "completion note",
  "easy to use": "Easy to use",
  "solved the problem": "Solved the problem",
  "what worked": "What worked",
  "what failed": "what failed",
  "improvements": "improvements",
  "would use again": "Would use again",
  "bug report": "Bug report",
  device: "Device",
  platform: "Platform",
  "issue type": "issue type",
  rating: "Rating",
};

const STATUS_WORDS: Record<string, string> = {
  open: "Open",
  building: "Building",
  testing: "Testing",
  solved: "Solved",
  submitted: "Submitted",
  "under review": "Under Review",
  under_review: "Under Review",
  accepted: "Accepted",
  "in progress": "In Progress",
  in_progress: "In Progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

const VERDICT_WORDS: Record<string, string> = {
  yes: "Yes",
  partly: "Partly",
  no: "No",
  maybe: "Maybe",
};

const FIELD_WORDS: Record<string, string> = {
  "Reference link": "Reference link",
  "Demo URL": "Demo URL",
  "Repository URL": "Repository URL",
  "Evidence URL": "Evidence URL",
};

function changedList(lang: Lang, list: string): string {
  return list
    .split(", ")
    .map((item) => translate(lang, CHANGED_FIELDS[item] ?? item))
    .join(lang === "zh" ? "、" : ", ");
}

function statusWord(lang: Lang, word: string): string {
  return translate(lang, STATUS_WORDS[word] ?? word);
}

function fmtIso(lang: Lang, iso: string): string {
  const ms = parseStrictInstantMs(iso);
  // An impossible stored instant is said plainly, never rolled over into
  // a real-looking date and never shown raw as if it were one.
  if (ms === null) return translate(lang, "date not available");
  const date = new Date(ms);
  return date.toLocaleString(localeOf(lang), {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// Translates server-generated system text: validation and permission
// errors, append-only history descriptions and notification bodies. Known
// sentence shapes are matched so member-written parts inside them (a
// proposal title, a product name, a completion note) stay exactly as
// written. Anything unrecognized is returned unchanged, which is also what
// keeps member content safe: callers only pass system text here, never a
// comment or progress update body.
export function translateServerText(lang: Lang, text: string): string {
  if (!text) return text;
  // Transport failures are not member-facing language. Map worker, network
  // and generic server failures to one plain recoverable sentence in both
  // interface languages; real action errors keep their specific wording.
  if (/worker closed|failed to fetch|networkerror|network request failed|internal server error/i.test(text))
    return translate(
      lang,
      "The platform could not finish loading just now. Check your connection and try again; nothing you wrote was changed by this failure.",
    );
  if (lang === "en") {
    // Step 51 filled-state proof: English alerts showed the raw ISO
    // deadline (2026-12-30T10:11:56.835Z) while Chinese formatted it.
    // Format the instant in the known deadline shapes; every other
    // English system sentence stays exactly as the server wrote it.
    return text.replace(
      /(Feedback deadline: |new feedback deadline: |extended to |closed at )(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)/g,
      (_whole, prefix: string, iso: string) => `${prefix}${fmtIso(lang, iso)}`,
    );
  }
  const tr = (en: string, vars?: Record<string, string | number | null | undefined>) => translate(lang, en, vars);
  const exact = zhLookup(text);
  if (exact !== undefined) return exact;
  let m: RegExpMatchArray | null;

  m = text.match(/^Build proposal submitted: ([\s\S]+)$/);
  if (m?.[1]) return tr("Build proposal submitted: {a}", { a: m[1] });
  m = text.match(/^Milestone added: ([\s\S]+)$/);
  if (m?.[1]) return tr("Milestone added: {a}", { a: m[1] });
  m = text.match(/^Milestone completed: ([\s\S]+)$/);
  if (m?.[1]) return tr("Milestone completed: {a}", { a: m[1] });
  m = text.match(/^Milestone reopened: ([\s\S]+)$/);
  if (m?.[1]) return tr("Milestone reopened: {a}", { a: m[1] });
  m = text.match(/^Community testing for ([\s\S]+) closed because the proposal was (completed|cancelled)\.$/);
  if (m?.[1] && m[2])
    return tr(
      m[2] === "completed"
        ? "Community testing for {a} closed because the proposal was completed."
        : "Community testing for {a} closed because the proposal was cancelled.",
      { a: m[1] },
    );
  m = text.match(/^This proposal is (completed|cancelled), so its workspace is a closed record and milestones and progress can no longer change\.$/);
  if (m?.[1])
    return tr(
      m[1] === "completed"
        ? "This proposal is completed, so its workspace is a closed record and milestones and progress can no longer change."
        : "This proposal is cancelled, so its workspace is a closed record and milestones and progress can no longer change.",
    );
  m = text.match(/^Proposal "([\s\S]+)" evidence was updated\. Changed: (.+)\.$/);
  if (m?.[1] && m[2])
    return tr('Proposal "{a}" evidence was updated. Changed: {b}.', { a: m[1], b: changedList(lang, m[2]) });
  m = text.match(/^Proposal "([\s\S]+)" evidence was updated\.$/);
  if (m?.[1]) return tr('Proposal "{a}" evidence was updated.', { a: m[1] });
  m = text.match(/^Proposal "([\s\S]+)" moved to ([a-z ]+)\.(?: ([\s\S]+))?$/);
  if (m?.[1] && m[2]) {
    const base = tr('Proposal "{a}" moved to {b}.', { a: m[1], b: statusWord(lang, m[2]) });
    return m[3] ? `${base} ${m[3]}` : base;
  }
  m = text.match(/^Proposal "([\s\S]+)" (hidden|restored) by moderation\.$/);
  if (m?.[1] && m[2])
    return tr(
      m[2] === "hidden" ? 'Proposal "{a}" hidden by moderation.' : 'Proposal "{a}" restored by moderation.',
      { a: m[1] },
    );
  m = text.match(/^Build proposal "([\s\S]+)" was edited\. Changed: (.+)\.$/);
  if (m?.[1] && m[2])
    return tr('Build proposal "{a}" was edited. Changed: {b}.', { a: m[1], b: changedList(lang, m[2]) });
  m = text.match(/^Need edited by its author\. Changed: (.+)\.$/);
  if (m?.[1]) return tr("Need edited by its author. Changed: {a}.", { a: changedList(lang, m[1]) });
  m = text.match(/^Build proposal edited by its builder\. Changed: (.+)\.$/);
  if (m?.[1]) return tr("Build proposal edited by its builder. Changed: {a}.", { a: changedList(lang, m[1]) });
  m = text.match(/^The author edited (NEED-\d+)\. Changed: (.+)\.$/);
  if (m?.[1] && m[2]) return tr("The author edited {a}. Changed: {b}.", { a: m[1], b: changedList(lang, m[2]) });
  m = text.match(/^(NEED-\d+) was withdrawn by its author and has left the public board\.$/);
  if (m?.[1]) return tr("{a} was withdrawn by its author and has left the public board.", { a: m[1] });
  m = text.match(
    /^Community testing opened for ([\s\S]+?)\.(?: Feedback deadline: (\S+)\.)?(?: Tester target: (\d+) responses?\.)?$/,
  );
  if (m?.[1]) {
    let out = tr("Community testing opened for {a}.", { a: m[1] });
    if (m[2]) out += ` ${tr("Feedback deadline: {a}.", { a: fmtIso(lang, m[2]) })}`;
    if (m[3]) out += ` ${tr("Tester target: {a} responses.", { a: m[3] })}`;
    return out;
  }
  m = text.match(
    /^Testing opened for ([\s\S]+?) in (.+), a category you chose for testing alerts\.(?: Feedback deadline: (\S+)\.)?(?: The builder is looking for (\d+) tester responses?\.)? You received this in-app alert because Open to test is on in your Profile; turn it off there to stop future matched testing alerts\.$/,
  );
  if (m?.[1] && m[2]) {
    let out = tr("Testing opened for {a} in {b}, a category you chose for testing alerts.", {
      a: m[1],
      b: tr(m[2]),
    });
    if (m[3]) out += ` ${tr("Feedback deadline: {a}.", { a: fmtIso(lang, m[3]) })}`;
    if (m[4]) out += ` ${tr("The builder is looking for {a} tester responses.", { a: m[4] })}`;
    return `${out} ${tr("You received this in-app alert because Open to test is on in your Profile; turn it off there to stop future matched testing alerts.")}`;
  }
  m = text.match(/^Community testing for ([\s\S]+) was closed early by the builder\.$/);
  if (m?.[1]) return tr("Community testing for {a} was closed early by the builder.", { a: m[1] });
  m = text.match(/^Community testing for ([\s\S]+) reopened with a new feedback deadline: (\S+)\.$/);
  if (m?.[1] && m[2])
    return tr("Community testing for {a} reopened with a new feedback deadline: {b}.", {
      a: m[1],
      b: fmtIso(lang, m[2]),
    });
  m = text.match(/^Feedback deadline for ([\s\S]+) extended to (\S+)\.$/);
  if (m?.[1] && m[2])
    return tr("Feedback deadline for {a} extended to {b}.", { a: m[1], b: fmtIso(lang, m[2]) });
  m = text.match(
    /^Tester feedback received for ([\s\S]+): solved the problem: (yes|partly|no), would use again: (yes|maybe|no)\.$/,
  );
  if (m?.[1] && m[2] && m[3])
    return tr("Tester feedback received for {a}: solved the problem: {b}, would use again: {c}.", {
      a: m[1],
      b: translate(lang, VERDICT_WORDS[m[2]] ?? m[2]),
      c: translate(lang, VERDICT_WORDS[m[3]] ?? m[3]),
    });
  m = text.match(
    /^Tester feedback updated for ([\s\S]+): solved the problem: (yes|partly|no), would use again: (yes|maybe|no)\. Changed: (.+)\.$/,
  );
  if (m?.[1] && m[2] && m[3] && m[4])
    return tr("Tester feedback updated for {a}: solved the problem: {b}, would use again: {c}. Changed: {d}.", {
      a: m[1],
      b: translate(lang, VERDICT_WORDS[m[2]] ?? m[2]),
      c: translate(lang, VERDICT_WORDS[m[3]] ?? m[3]),
      d: changedList(lang, m[4]),
    });
  m = text.match(
    /^Tester feedback updated for ([\s\S]+): solved the problem: (yes|partly|no), would use again: (yes|maybe|no)\.$/,
  );
  if (m?.[1] && m[2] && m[3])
    return tr("Tester feedback updated for {a}: solved the problem: {b}, would use again: {c}.", {
      a: m[1],
      b: translate(lang, VERDICT_WORDS[m[2]] ?? m[2]),
      c: translate(lang, VERDICT_WORDS[m[3]] ?? m[3]),
    });
  m = text.match(
    /^Marked as a duplicate of (NEED-\d+) by moderation\. Support the original so interest is not split\.$/,
  );
  if (m?.[1])
    return tr("Marked as a duplicate of {a} by moderation. Support the original so interest is not split.", {
      a: m[1],
    });
  m = text.match(/^Category changed from (.+) to (.+) by moderation\.$/);
  if (m?.[1] && m[2])
    return tr("Category changed from {a} to {b} by moderation.", { a: tr(m[1]), b: tr(m[2]) });

  // Similar-need reason: shared terms are member words and stay exact.
  m = text.match(/^Shares key terms: ([\s\S]+)\.(?: Same category: (.+)\.)?$/);
  if (m?.[1]) {
    const base = tr("Shares key terms: {a}.", { a: m[1] });
    return m[2] ? `${base} ${tr("Same category: {a}.", { a: tr(m[2]) })}` : base;
  }
  // Trending reason: real counts only, composed of known parts.
  m = text.match(/^(.+) in the last (\d+) days$/);
  if (m?.[1] && m[2] && /^(\d+ (supports?|comments?|proposals?|new followers?)(, \d+ (supports?|comments?|proposals?|new followers?))*)$/.test(m[1])) {
    const parts = m[1].split(", ").map((part) => {
      const pm = part.match(/^(\d+) (support|supports|comment|comments|proposal|proposals|new follower|new followers)$/);
      if (!pm?.[1] || !pm[2]) return part;
      const key =
        pm[2] === "support" || pm[2] === "supports"
          ? "{a} supports"
          : pm[2] === "comment" || pm[2] === "comments"
            ? "{a} comments"
            : pm[2] === "proposal" || pm[2] === "proposals"
              ? "{a} proposals"
              : "{a} new followers";
      return tr(key, { a: pm[1] });
    });
    return tr("{a} in the last {b} days", { a: parts.join(lang === "zh" ? "、" : ", "), b: m[2] });
  }
  // Feedback readiness evidence line.
  const readiness = translateReadiness(lang, text);
  if (readiness !== null) return readiness;

  // Parameterized server errors.
  m = text.match(/^(Reference link|Demo URL|Repository URL|Evidence URL) must be a valid URL starting with https:\/\/ or http:\/\/$/);
  if (m?.[1]) return tr("{a} must be a valid URL starting with https:// or http://", { a: tr(FIELD_WORDS[m[1]] ?? m[1]) });
  m = text.match(/^(Reference link|Demo URL|Repository URL|Evidence URL) must start with https:\/\/ or http:\/\/$/);
  if (m?.[1]) return tr("{a} must start with https:// or http://", { a: tr(FIELD_WORDS[m[1]] ?? m[1]) });
  m = text.match(/^(Reference link|Demo URL|Repository URL|Evidence URL) must not contain credentials\.$/);
  if (m?.[1]) return tr("{a} must not contain credentials.", { a: tr(FIELD_WORDS[m[1]] ?? m[1]) });
  m = text.match(/^(Reference link|Demo URL|Repository URL|Evidence URL) must be a public link, not a local or private address\.$/);
  if (m?.[1])
    return tr("{a} must be a public link, not a local or private address.", { a: tr(FIELD_WORDS[m[1]] ?? m[1]) });
  m = text.match(/^A ([a-z_]+) proposal is a closed record and cannot be edited\.$/);
  if (m?.[1]) return tr("A {a} proposal is a closed record and cannot be edited.", { a: statusWord(lang, m[1]) });
  m = text.match(/^A proposal cannot move directly from ([a-z ]+) to ([a-z ]+)\.$/);
  if (m?.[1] && m[2])
    return tr("A proposal cannot move directly from {a} to {b}.", {
      a: statusWord(lang, m[1]),
      b: statusWord(lang, m[2]),
    });
  m = text.match(
    /^This testing request closed at (\S+) because its feedback deadline passed, so new feedback is no longer accepted\.$/,
  );
  if (m?.[1])
    return tr(
      "This testing request closed at {a} because its feedback deadline passed, so new feedback is no longer accepted.",
      { a: fmtIso(lang, m[1]) },
    );
  m = text.match(/^Your account is suspended from posting(?:: ([\s\S]+))?\. You can still browse\.$/);
  if (m) {
    const base = tr("Your account is suspended from posting. You can still browse.");
    return m[1] ? `${base} ${tr("Reason: {a}", { a: m[1] })}` : base;
  }
  // Anti-spam graduated limits, hold details and risk flags (Step 19).
  m = text.match(
    /^Hourly limit reached: (new|growing|established) accounts can post at most (\d+) (needs|comments|build proposals|tester feedback responses|reports|follows|supports) per hour\. The limit relaxes as your account ages and your genuine activity grows\. Please wait before posting more\.$/,
  );
  if (m?.[1] && m[2] && m[3])
    return tr(
      "Hourly limit reached: {a} accounts can post at most {b} {c} per hour. The limit relaxes as your account ages and your genuine activity grows. Please wait before posting more.",
      {
        a: tr(m[1] === "new" ? "New" : m[1] === "growing" ? "Growing" : "Established"),
        b: m[2],
        c: tr(m[3]),
      },
    );
  m = text.match(/^New account post carrying (\d+) links\.$/);
  if (m?.[1]) return tr("New account post carrying {a} links.", { a: m[1] });
  m = text.match(/^(\d+) (supports|follows) in 10 minutes\.$/);
  if (m?.[1] && m[2]) return tr(m[2] === "supports" ? "{a} supports in 10 minutes." : "{a} follows in 10 minutes.", { a: m[1] });
  m = text.match(/^(\d+) reports filed in 10 minutes\.$/);
  if (m?.[1]) return tr("{a} reports filed in 10 minutes.", { a: m[1] });
  m = text.match(
    /^(\d+) different members reported this in one hour\. Reports alone never hide content; the owner decides\.$/,
  );
  if (m?.[1])
    return tr("{a} different members reported this in one hour. Reports alone never hide content; the owner decides.", {
      a: m[1],
    });
  m = text.match(/^String must contain at most (\d+) character\(s\)$/);
  if (m?.[1]) return tr("This text is too long. The limit is {a} characters.", { a: m[1] });
  m = text.match(/^String must contain at least (\d+) character\(s\)$/);
  if (m?.[1]) return tr("This text is too short. It needs at least {a} characters.", { a: m[1] });
  return text;
}

const ISSUE_WORDS: Record<string, string> = {
  none: "No issue",
  bug: "Bug",
  usability: "Usability",
  performance: "Performance",
  accessibility: "Accessibility",
  content: "Content or wording",
  compatibility: "Compatibility",
  other: "Other issue",
  not_specified: "Not specified",
};

// The readiness line is composed on the server from real counts; each
// known shape is rebuilt in the viewer's language with the same numbers.
function translateReadiness(lang: Lang, text: string): string | null {
  const tr = (en: string, vars?: Record<string, string | number | null | undefined>) => translate(lang, en, vars);
  let m = text.match(
    /^No tester feedback yet: 0 of the (\d+) target tester responses? received, so there is no tester evidence to judge readiness from\.$/,
  );
  if (m?.[1])
    return tr(
      "No tester feedback yet: 0 of the {a} target tester responses received, so there is no tester evidence to judge readiness from.",
      { a: m[1] },
    );
  if (text === "No tester feedback yet, so there is no tester evidence to judge readiness from.")
    return tr(text);
  const issuePart = (raw: string): string | null => {
    const im = raw.match(/^ Most reported issue type: ([a-z_]+) \((\d+) of (\d+)\)\.$/);
    if (im?.[1] && im[2] && im[3])
      return ` ${tr("Most reported issue type: {a} ({b} of {c}).", {
        a: translate(lang, ISSUE_WORDS[im[1]] ?? im[1]),
        b: im[2],
        c: im[3],
      })}`;
    if (raw === " No structured issue type has been reported.")
      return ` ${tr("No structured issue type has been reported.")}`;
    return null;
  };
  const targetPart = (raw: string): string | null => {
    if (raw === "") return "";
    let tm = raw.match(/^ The builder's target of (\d+) tester responses? has been reached\.$/);
    if (tm?.[1]) return ` ${tr("The builder's target of {a} tester responses has been reached.", { a: tm[1] })}`;
    tm = raw.match(/^ (\d+) of the (\d+) target tester responses received so far\.$/);
    if (tm?.[1] && tm[2])
      return ` ${tr("{a} of the {b} target tester responses received so far.", { a: tm[1], b: tm[2] })}`;
    return null;
  };
  m = text.match(
    /^Only (\d+) tester responses? so far: (\d+) said it solved the problem, (\d+) partly, (\d+) no\.( Most reported issue type: [a-z_]+ \(\d+ of \d+\)\.| No structured issue type has been reported\.)((?: The builder's target of \d+ tester responses? has been reached\.| \d+ of the \d+ target tester responses received so far\.)?) That is too little evidence to judge readiness; treat it as an early signal only\.$/,
  );
  if (m?.[1] && m[2] && m[3] && m[4] && m[5] !== undefined && m[6] !== undefined) {
    const issue = issuePart(m[5]);
    const target = targetPart(m[6]);
    if (issue !== null && target !== null)
      return (
        tr("Only {a} tester responses so far: {b} said it solved the problem, {c} partly, {d} no.", {
          a: m[1],
          b: m[2],
          c: m[3],
          d: m[4],
        }) +
        issue +
        target +
        ` ${tr("That is too little evidence to judge readiness; treat it as an early signal only.")}`
      );
  }
  m = text.match(
    /^Tester evidence so far: (\d+) of (\d+) said it solved the problem, (\d+) partly, (\d+) no; (\d+) would use it again, (\d+) maybe, (\d+) no\.( Most reported issue type: [a-z_]+ \(\d+ of \d+\)\.| No structured issue type has been reported\.)((?: The builder's target of \d+ tester responses? has been reached\.| \d+ of the \d+ target tester responses received so far\.)?) This states the evidence only and does not declare the product ready or successful; the builder decides what to fix or ship next\.$/,
  );
  if (m?.[1] && m[2] && m[3] && m[4] && m[5] && m[6] && m[7] && m[8] !== undefined && m[9] !== undefined) {
    const issue = issuePart(m[8]);
    const target = targetPart(m[9]);
    if (issue !== null && target !== null)
      return (
        tr(
          "Tester evidence so far: {a} of {b} said it solved the problem, {c} partly, {d} no; {e} would use it again, {f} maybe, {g} no.",
          { a: m[1], b: m[2], c: m[3], d: m[4], e: m[5], f: m[6], g: m[7] },
        ) +
        issue +
        target +
        ` ${tr("This states the evidence only and does not declare the product ready or successful; the builder decides what to fix or ship next.")}`
      );
  }
  return null;
}

// Moderation log details may hold a member title or a suspension reason;
// only the two shapes the server itself composes are translated.
export function translateModerationDetail(lang: Lang, text: string): string {
  if (lang === "en" || !text) return text;
  const dup = text.match(/^duplicate of (\d+)$/);
  if (dup?.[1]) return translate(lang, "duplicate of {a}", { a: dup[1] });
  if (text === "opened OK") return translate(lang, "opened OK");
  if (text === "dead") return translate(lang, "dead");
  if (text === "suspicious") return translate(lang, "suspicious");
  const cat = text.match(/^(.+) -> (.+)$/);
  if (cat?.[1] && cat[2] && zhLookup(cat[1]) !== undefined && zhLookup(cat[2]) !== undefined)
    return `${translate(lang, cat[1])} -> ${translate(lang, cat[2])}`;
  return text;
}

interface LangContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  tr: Translate;
  trServer: (text: string) => string;
  storageNotice: boolean;
  dismissStorageNotice: () => void;
}

const LangContext = createContext<LangContextValue>({
  lang: "en",
  setLang: () => {},
  tr: (en, vars) => fill(en, vars),
  trServer: (text) => text,
  storageNotice: false,
  dismissStorageNotice: () => {},
});

function initialLang(): { lang: Lang; damaged: boolean } {
  try {
    const parsed = parseStoredLanguage(window.localStorage.getItem(STORAGE_KEY));
    if (parsed.damaged) window.localStorage.removeItem(STORAGE_KEY);
    return parsed;
  } catch {
    return { lang: "en", damaged: false };
  }
}

export function LangProvider({ children }: { children: ReactNode }) {
  const [initial] = useState(initialLang);
  const [lang, setLangState] = useState<Lang>(initial.lang);
  const [storageNotice, setStorageNotice] = useState(initial.damaged);
  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Device storage may be unavailable; the choice still applies now.
    }
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    setFailureNoticeText((_error, message) => translateServerText(lang, message));
    return () => setFailureNoticeText(undefined);
  }, [lang]);
  const tr = useCallback<Translate>((en, vars) => translate(lang, en, vars), [lang]);
  const trServer = useCallback((text: string) => translateServerText(lang, text), [lang]);
  const dismissStorageNotice = useCallback(() => setStorageNotice(false), []);
  return (
    <LangContext.Provider value={{ lang, setLang, tr, trServer, storageNotice, dismissStorageNotice }}>
      {children}
    </LangContext.Provider>
  );
}

export function useLang(): LangContextValue {
  return useContext(LangContext);
}
