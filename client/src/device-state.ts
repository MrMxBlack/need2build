// Device-only state is untrusted input. It can be edited, truncated, copied
// from another version or damaged by browser storage pressure, so every
// value is parsed through a small pure sanitizer before the interface uses
// it. Sanitizers never throw and never invent member content: a damaged
// core value is discarded, while harmless extra keys or control characters
// are stripped and reported so the interface can say so plainly.

export type StoredLanguage = "en" | "zh";

export function parseStoredLanguage(raw: string | null): {
  lang: StoredLanguage;
  damaged: boolean;
} {
  if (raw === null) return { lang: "en", damaged: false };
  if (raw === "en" || raw === "zh") return { lang: raw, damaged: false };
  return { lang: "en", damaged: true };
}

export function parseStoredGuideDismissed(raw: string | null): {
  dismissed: boolean;
  damaged: boolean;
} {
  if (raw === null) return { dismissed: false, damaged: false };
  if (raw === "1") return { dismissed: true, damaged: false };
  if (raw === "0") return { dismissed: false, damaged: false };
  return { dismissed: false, damaged: true };
}

export type NeedDraftValues = {
  title: string;
  description: string;
  why: string;
  who: string;
  success: string;
  category: string;
  referenceUrl: string;
};

export type StoredNeedDraft = {
  values: NeedDraftValues;
  savedAt: string;
};

// The same maxima the server accepts. A draft may be incomplete, so minima
// are not applied here; an over-long field is damaged rather than silently
// truncated, because truncating member writing would change its meaning.
export const NEED_DRAFT_LIMITS: Record<keyof NeedDraftValues, number> = {
  title: 100,
  description: 1500,
  why: 1000,
  who: 500,
  success: 1000,
  category: 64,
  referenceUrl: 500,
};

// Step 69: the proposal form is the longest writing surface (8 fields,
// 7,420 characters at the server maxima) and had no draft at all, so a
// stray tap, a reload or a cancelled form erased it whole. It now
// autosaves on the device exactly like the need form, keyed to the need
// for a new proposal and to the proposal for an edit.
export type ProposalDraftValues = {
  title: string;
  solution: string;
  whatWillBeBuilt: string;
  technicalApproach: string;
  timeline: string;
  limitations: string;
  demoUrl: string;
  repoUrl: string;
};

export type StoredProposalDraft = {
  values: ProposalDraftValues;
  savedAt: string;
};

export const PROPOSAL_DRAFT_LIMITS: Record<keyof ProposalDraftValues, number> = {
  title: 120,
  solution: 2000,
  whatWillBeBuilt: 1500,
  technicalApproach: 1500,
  timeline: 300,
  limitations: 1000,
  demoUrl: 500,
  repoUrl: 500,
};

const MAX_DRAFT_RAW_LENGTH = 32_768;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;
// A device draft cannot predate the platform era; an epoch or year-1900
// stamp is damaged storage, not a draft a member saved.
const MIN_DRAFT_SAVED_AT_MS = Date.UTC(2020, 0, 1);

/* Strict instant parsing (Step 28). Date.parse rolls impossible calendar
   dates over (31 February becomes 3 March) and truncates fractional
   seconds beyond milliseconds, so a damaged stored stamp could silently
   become a different real time. This parser accepts only a real calendar
   date and time with an explicit timezone, at most millisecond precision,
   and a real-world UTC offset, and returns null for anything else. The
   server carries the same rules for feedback deadlines. */
const STRICT_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/;

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}

export function parseStrictInstantMs(raw: string): number | null {
  const m = STRICT_INSTANT.exec(raw);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] === undefined ? 0 : Number(m[6]);
  const milli = m[7] === undefined ? 0 : Number(m[7].padEnd(3, "0"));
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  let offsetMs = 0;
  const zone = m[8] ?? "Z";
  if (zone !== "Z") {
    const offsetHour = Number(zone.slice(1, 3));
    const offsetMinute = Number(zone.slice(4, 6));
    if (offsetMinute > 59 || offsetHour * 60 + offsetMinute > 14 * 60) return null;
    offsetMs = (zone.startsWith("-") ? -1 : 1) * (offsetHour * 60 + offsetMinute) * 60_000;
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second, milli) - offsetMs;
  return Number.isFinite(ms) ? ms : null;
}

/* A datetime-local value is a wall-clock reading on this device, not an
   instant. Converting it can silently move the time when clocks jump
   forward: 02:30 on a spring-forward night does not exist, and the
   browser rolls it to 03:30. That moved deadline must be refused plainly
   instead of stored. A repeated autumn hour does exist twice; the device
   picks one offset, the stored instant is exact, and the deadline is
   always displayed back with its timezone name so the member can check
   which occurrence was stored. */
export function parseLocalDeadlineInput(
  value: string,
): { ms: number; iso: string } | { error: "invalid" | "nonexistent" } {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!m) return { error: "invalid" };
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] === undefined ? 0 : Number(m[6]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return { error: "invalid" };
  if (hour > 23 || minute > 59 || second > 59) return { error: "invalid" };
  const local = new Date(year, month - 1, day, hour, minute, second);
  if (
    local.getFullYear() !== year ||
    local.getMonth() !== month - 1 ||
    local.getDate() !== day ||
    local.getHours() !== hour ||
    local.getMinutes() !== minute ||
    local.getSeconds() !== second
  )
    return { error: "nonexistent" };
  return { ms: local.getTime(), iso: local.toISOString() };
}

/* The only device-storage keys this platform writes. Anything else under
   the need2build prefix (a copied filter cache, a checklist cache from
   another build, a hand-edited value) is never read: checklist ticks and
   counts come from the server, and filters live only in memory. Unknown
   keys are removed with a plain notice instead of being trusted. */
const KNOWN_DEVICE_KEYS = new Set([
  "need2build-lang",
  "need2build-start-guide-dismissed",
  "need2build:submit-draft:v1",
  "need2build:profile-draft:v1",
  "need2build:availability-draft:v1",
  // Step 69 measured this key missing here: the phone check pack wrote
  // its ticks under it, and the unknown-key sweep removed them on the
  // next load, so a ticked pack silently reset to unticked.
  "need2build-phone-check-v1",
]);

export function findUnknownDeviceKeys(keys: readonly string[]): string[] {
  return keys.filter(
    (key) =>
      (key.startsWith("need2build") || key.startsWith("need2build:")) &&
      !KNOWN_DEVICE_KEYS.has(key) &&
      !/^need2build:(?:edit-draft|proposal-draft|proposal-edit-draft|comment-draft|comment-edit-draft|testing-draft|feedback-draft|feedback-edit-draft|progress-draft|status-draft|milestone-draft):\d{1,12}:v1$/.test(key) &&
      !/^need2build:report-draft:(?:need|comment|proposal)-\d{1,12}:v1$/.test(key),
  );
}

/* Direct-link fragments are untrusted input too. A need code with more
   digits than any real record can carry is an unknown code, never a
   rounded number that could open a different need, and the code shown
   back is bounded so a hostile link cannot flood the page. */
export type ParsedHash =
  | { kind: "need"; id: number }
  | { kind: "unknownNeed"; code: string }
  | { kind: "profile"; publicId: string }
  | { kind: "proposal"; id: number; section: string | null }
  | { kind: "unknownProposal"; code: string }
  | { kind: "tab"; tab: string }
  | { kind: "unknownLink"; code: string }
  | null;

export function parseNeedHash(rawHash: string): ParsedHash {
  // Step 70: copied links often gain a trailing slash or a query
  // string, and plain tab names are real screens. Normalise those
  // instead of landing on an invalid-link page or home silently;
  // anything else unknown is named, never swallowed.
  if (/^#\/?profile\/+$/i.test(rawHash.split("?")[0] ?? ""))
    return { kind: "profile", publicId: "" };
  const hash = rawHash.replace(/^#\/?/, "").split(/[?#]/)[0]?.replace(/\/+$/, "") ?? "";
  if (!hash || hash === "main-content") return null;
  if (/^(home|explore|submit|builds|people|notifications|profile|docs|admin)$/i.test(hash))
    return { kind: "tab", tab: hash.toLowerCase() };
  // Workspace deep link (Step 35): #proposal/<id> with an optional known
  // section, so a builder workspace can be shared, refreshed and reopened
  // exactly like a need or a profile. Oversized ids are unknown, never
  // rounded into a different workspace.
  const proposalMatch = hash.match(/^proposal\/(\d+)(?:\/(milestones|progress|testing|feedback))?$/i);
  if (proposalMatch?.[1]) {
    if (proposalMatch[1].length > 12) return { kind: "unknownProposal", code: hash.slice(0, 40) };
    const id = Number(proposalMatch[1]);
    return id > 0
      ? { kind: "proposal", id, section: proposalMatch[2]?.toLowerCase() ?? null }
      : { kind: "unknownProposal", code: hash.slice(0, 40) };
  }
  if (/^proposal(\/|$)/i.test(hash)) return { kind: "unknownProposal", code: hash.slice(0, 40) };
  const profileMatch = hash.match(/^profile\/([A-Za-z0-9_-]{1,40})$/i);
  if (profileMatch?.[1]) return { kind: "profile", publicId: profileMatch[1] };
  if (/^profile(\/|$)/i.test(hash)) return { kind: "profile", publicId: "" };
  const match = hash.match(/^(?:need\/(?:NEED-)?|NEED-)0*(\d+)$/i);
  if (match?.[1]) {
    const digits = match[1];
    if (digits.length > 12) return { kind: "unknownNeed", code: hash.slice(0, 40) };
    const id = Number(digits);
    return id > 0 ? { kind: "need", id } : { kind: "unknownNeed", code: hash.slice(0, 40) };
  }
  if (/^need\//i.test(hash) || /^NEED-/i.test(hash))
    return { kind: "unknownNeed", code: hash.replace(/^need\//i, "").slice(0, 40) };
  return { kind: "unknownLink", code: `#${hash.slice(0, 39)}` };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripUnsafeControls(value: string): string {
  // Keep ordinary writing whitespace. Remove NUL and other C0/C1 controls
  // that can break layout, logs or later copy and paste.
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "");
}

function parseStoredDraft<V extends Record<string, string>>(
  raw: string | null,
  limits: Record<keyof V, number>,
  nowMs: number,
): { draft: { values: V; savedAt: string } | null; damaged: boolean } {
  if (raw === null) return { draft: null, damaged: false };
  if (raw.length === 0 || raw.length > MAX_DRAFT_RAW_LENGTH)
    return { draft: null, damaged: true };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { draft: null, damaged: true };
  }
  if (!isRecord(parsed) || !isRecord(parsed.values) || typeof parsed.savedAt !== "string")
    return { draft: null, damaged: true };

  const savedAtMs = parseStrictInstantMs(parsed.savedAt);
  if (
    savedAtMs === null ||
    savedAtMs < MIN_DRAFT_SAVED_AT_MS ||
    savedAtMs > nowMs + MAX_CLOCK_SKEW_MS
  )
    return { draft: null, damaged: true };

  const fields = Object.keys(limits) as (keyof V)[];
  let damaged =
    Object.keys(parsed).some((key) => key !== "values" && key !== "savedAt") ||
    Object.keys(parsed.values).some(
      (key) => !(fields as readonly string[]).includes(key),
    ) ||
    new Date(savedAtMs).toISOString() !== parsed.savedAt;

  const values = {} as V;
  for (const field of fields) {
    const value = parsed.values[field as string];
    if (typeof value !== "string" || value.length > limits[field])
      return { draft: null, damaged: true };
    const cleaned = stripUnsafeControls(value);
    if (cleaned !== value) damaged = true;
    values[field] = cleaned as V[keyof V];
  }

  return {
    draft: { values, savedAt: new Date(savedAtMs).toISOString() },
    damaged,
  };
}

export function parseStoredNeedDraft(
  raw: string | null,
  categories: readonly string[],
  nowMs = Date.now(),
): { draft: StoredNeedDraft | null; damaged: boolean } {
  const parsed = parseStoredDraft<NeedDraftValues>(raw, NEED_DRAFT_LIMITS, nowMs);
  if (parsed.draft && !categories.includes(parsed.draft.values.category))
    return { draft: null, damaged: true };
  return parsed;
}

export function parseStoredProposalDraft(
  raw: string | null,
  nowMs = Date.now(),
): { draft: StoredProposalDraft | null; damaged: boolean } {
  return parseStoredDraft<ProposalDraftValues>(raw, PROPOSAL_DRAFT_LIMITS, nowMs);
}

// Step 70: a typed comment (1,000 characters at the server maximum) had
// no draft, so navigation or a reload erased it. It reuses the draft
// shape with the comment text in the single title field.
export function parseStoredCommentDraft(
  raw: string | null,
  nowMs = Date.now(),
): { draft: { values: { title: string }; savedAt: string } | null; damaged: boolean } {
  return parseStoredDraft<{ title: string }>(raw, { title: 1000 }, nowMs);
}

// Step 77 hunt, counts first: the testing request form (8 fields, 4,920
// characters at the server maxima) and the feedback forms (4,000
// characters plus choices) were the longest writing surfaces with no
// draft at all, so a stray tap, a reload, Cancel or a killed app erased
// them whole, the same defect Steps 69 and 70 fixed for proposal and
// comment writing. They autosave on this device only now, keyed to the
// proposal, the testing request and the edited feedback row. The
// product name travels in the shared title field so the restore banner
// can name it; feedback choices travel as their exact enum strings and
// the rating as "" or "1" to "5", validated here, never guessed.
export type TestingDraftValues = {
  title: string;
  whatToTest: string;
  whoCanTest: string;
  instructions: string;
  limitations: string;
  demoUrl: string;
  deadline: string;
  testerTarget: string;
};

export const TESTING_DRAFT_LIMITS: Record<keyof TestingDraftValues, number> = {
  title: 120,
  whatToTest: 1000,
  whoCanTest: 300,
  instructions: 2000,
  limitations: 1000,
  demoUrl: 500,
  deadline: 40,
  testerTarget: 4,
};

export function parseStoredTestingDraft(
  raw: string | null,
  nowMs = Date.now(),
): { draft: { values: TestingDraftValues; savedAt: string } | null; damaged: boolean } {
  const parsed = parseStoredDraft<TestingDraftValues>(raw, TESTING_DRAFT_LIMITS, nowMs);
  if (!parsed.draft) return parsed;
  const { deadline, testerTarget } = parsed.draft.values;
  const deadlineOk = deadline === "" || !("error" in parseLocalDeadlineInput(deadline));
  const targetOk =
    testerTarget === "" ||
    (/^\d{1,4}$/.test(testerTarget) &&
      Number(testerTarget) >= 1 &&
      Number(testerTarget) <= 1000);
  if (!deadlineOk || !targetOk) return { draft: null, damaged: true };
  return parsed;
}

export type FeedbackDraftValues = {
  title: string;
  easyToUse: string;
  solvedProblem: string;
  whatWorked: string;
  whatFailed: string;
  improvements: string;
  useAgain: string;
  bugReport: string;
  device: string;
  platform: string;
  issueType: string;
  rating: string;
};

export const FEEDBACK_DRAFT_LIMITS: Record<keyof FeedbackDraftValues, number> = {
  title: 0,
  easyToUse: 6,
  solvedProblem: 6,
  whatWorked: 1000,
  whatFailed: 1000,
  improvements: 1000,
  useAgain: 5,
  bugReport: 1000,
  device: 13,
  platform: 13,
  issueType: 13,
  rating: 1,
};

const FEEDBACK_DRAFT_CHOICES: Partial<Record<keyof FeedbackDraftValues, readonly string[]>> = {
  easyToUse: ["yes", "partly", "no"],
  solvedProblem: ["yes", "partly", "no"],
  useAgain: ["yes", "maybe", "no"],
  device: ["phone", "tablet", "desktop", "other", "not_specified"],
  platform: ["android", "ios", "windows", "macos", "linux", "web", "other", "not_specified"],
  issueType: [
    "none", "bug", "usability", "performance", "accessibility",
    "content", "compatibility", "other", "not_specified",
  ],
  rating: ["", "1", "2", "3", "4", "5"],
};

export function parseStoredFeedbackDraft(
  raw: string | null,
  nowMs = Date.now(),
): { draft: { values: FeedbackDraftValues; savedAt: string } | null; damaged: boolean } {
  const parsed = parseStoredDraft<FeedbackDraftValues>(raw, FEEDBACK_DRAFT_LIMITS, nowMs);
  if (!parsed.draft) return parsed;
  for (const [field, choices] of Object.entries(FEEDBACK_DRAFT_CHOICES)) {
    const value = parsed.draft.values[field as keyof FeedbackDraftValues];
    if (!choices?.includes(value)) return { draft: null, damaged: true };
  }
  return parsed;
}

// Step 78 hunt, counts first: after Step 77 the longest writing with
// no draft was the workspace progress update and the status or
// completion note (2,000 characters each at the server maxima), then
// the report details and the comment edit (1,000 each). A reload, a
// stray tap or a killed app erased all four. They autosave on this
// device only now, keyed to the proposal, the reported record and the
// edited comment. The main text travels in the shared title field;
// status and report reason travel as their exact enum strings and are
// validated here, never guessed.
export type ProgressDraftValues = { title: string; evidenceUrl: string };
export type StatusDraftValues = { title: string; evidenceUrl: string; status: string };
export type ReportDraftValues = { title: string; reason: string };

function parseChoiceDraft<V extends Record<string, string>>(
  raw: string | null,
  limits: Record<keyof V, number>,
  field: keyof V,
  choices: readonly string[],
  nowMs: number,
): { draft: { values: V; savedAt: string } | null; damaged: boolean } {
  const parsed = parseStoredDraft<V>(raw, limits, nowMs);
  if (!parsed.draft) return parsed;
  if (!choices.includes(parsed.draft.values[field] ?? ""))
    return { draft: null, damaged: true };
  return parsed;
}

export const parseStoredProgressDraft = (raw: string | null, nowMs = Date.now()) =>
  parseStoredDraft<ProgressDraftValues>(raw, { title: 1500, evidenceUrl: 500 }, nowMs);

export const parseStoredStatusDraft = (raw: string | null, nowMs = Date.now()) =>
  parseChoiceDraft<StatusDraftValues>(
    raw,
    { title: 1500, evidenceUrl: 500, status: 20 },
    "status",
    ["submitted", "under_review", "accepted", "in_progress", "testing", "completed", "cancelled"],
    nowMs,
  );

export const parseStoredReportDraft = (raw: string | null, nowMs = Date.now()) =>
  parseChoiceDraft<ReportDraftValues>(
    raw,
    { title: 1000, reason: 20 },
    "reason",
    ["spam", "harassment", "misleading", "fake_link", "plagiarism", "malicious_link", "other"],
    nowMs,
  );

// A tiny latest-operation guard for clipboard, download and navigation
// completions. Starting a newer operation, hiding the panel or leaving the
// view invalidates the old token, so a late completion cannot overwrite a
// newer notice or navigate away from the screen the member chose next.
export function createLatestGuard() {
  let current = 0;
  return {
    begin(): number {
      current += 1;
      return current;
    },
    isCurrent(token: number): boolean {
      return token === current;
    },
    invalidate(): void {
      current += 1;
    },
  };
}

export type LatestGuard = ReturnType<typeof createLatestGuard>;

// Copy with an honest result. The legacy fallback returns a boolean from
// execCommand; ignoring it used to claim success for a copy that never
// happened. The temporary textarea is always removed.
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection copy below.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.inset = "0 auto auto 0";
  area.style.opacity = "0";
  document.body.appendChild(area);
  try {
    area.focus();
    area.select();
    area.setSelectionRange(0, area.value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

// Step 79 hunt, counts first: after Step 78 the longest writing with
// no draft was the profile name and bio (360 characters at the server
// maxima), the directory availability skills and note (360) and the
// workspace milestone (160). They autosave on this device only now.
// The main text travels in the shared title field; availability
// switches and categories travel as one exact choice string,
// validated here, never guessed.
export type ProfileDraftValues = { title: string; bio: string };
export type AvailabilityDraftValues = { title: string; note: string; choices: string };

export const parseStoredProfileDraft = (raw: string | null, nowMs = Date.now()) =>
  parseStoredDraft<ProfileDraftValues>(raw, { title: 60, bio: 300 }, nowMs);

export const parseStoredMilestoneDraft = (raw: string | null, nowMs = Date.now()) =>
  parseStoredDraft<{ title: string }>(raw, { title: 160 }, nowMs);

const AVAILABILITY_CATEGORIES = [
  "Developer Tools", "User Experience", "Circuit Ecosystem",
  "Data and Analytics", "Community", "Security and Reliability",
  "Education", "Other",
];

export function parseStoredAvailabilityDraft(
  raw: string | null,
  nowMs = Date.now(),
): { draft: { values: AvailabilityDraftValues; savedAt: string } | null; damaged: boolean } {
  const parsed = parseStoredDraft<AvailabilityDraftValues>(
    raw, { title: 160, note: 200, choices: 220 }, nowMs,
  );
  if (!parsed.draft) return parsed;
  const parts = parsed.draft.values.choices.split("|");
  const cats = parts[2] === "" || parts[2] === undefined ? [] : parts[2].split(",");
  const ok = parts.length === 3
    && (parts[0] === "0" || parts[0] === "1")
    && (parts[1] === "0" || parts[1] === "1")
    && cats.every((c) => AVAILABILITY_CATEGORIES.includes(c))
    && new Set(cats).size === cats.length;
  if (!ok) return { draft: null, damaged: true };
  return parsed;
}
