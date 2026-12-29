import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, like, lt, lte, ne, notExists, or, sql, sum } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";

const CATEGORIES = [
  "Developer Tools",
  "User Experience",
  "Circuit Ecosystem",
  "Data and Analytics",
  "Community",
  "Security and Reliability",
  "Education",
  "Other",
] as const;

/* Stored timestamps are untrusted at read time (Step 28). A damaged row
   can carry a millisecond value outside the representable date range, and
   Date.toISOString() throws on it, which would turn one bad row into a
   failed page or a failed export. Serializing a stored time therefore
   never throws: a valid instant keeps its exact ISO form, and an
   impossible one becomes an empty string (or null where the field is
   nullable) so the row, its counts and its export part stay exact while
   the interface says the date is not available instead of inventing one.
   A far-future but representable instant is shown exactly as stored;
   only new deadlines are bounded, at write time. */
function isValidDate(d: Date | null | undefined): d is Date {
  return d instanceof Date && Number.isFinite(d.getTime());
}
function safeIso(d: Date | null | undefined): string {
  return isValidDate(d) ? d.toISOString() : "";
}
function safeIsoOrNull(d: Date | null | undefined): string | null {
  return isValidDate(d) ? d.toISOString() : null;
}

/* Strict instant parsing (Step 28), mirroring the device-state parser.
   new Date() rolls impossible calendar dates over (31 February becomes
   3 March) and truncates fractional seconds beyond milliseconds, so a
   deadline typed or stored that way would silently become a different
   instant. Only a real calendar date and time with an explicit timezone,
   at most millisecond precision and a real-world UTC offset parses. */
const STRICT_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/;

function parseStrictInstantMs(raw: string): number | null {
  const m = STRICT_INSTANT.exec(raw);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] === undefined ? 0 : Number(m[6]);
  const milli = m[7] === undefined ? 0 : Number(m[7].padEnd(3, "0"));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth) return null;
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

const needStatus = z.enum(["open", "building", "testing", "solved"]);
const proposalStatus = z.enum([
  "submitted",
  "under_review",
  "accepted",
  "in_progress",
  "testing",
  "completed",
  "cancelled",
]);
/* Damaged stored statuses never crash a profile surface or inflate a
   count (Step 39): profile lists and counts include known statuses only. */
const NEED_STATUSES = ["open", "building", "testing", "solved"] as const;
const PROPOSAL_STATUSES = [
  "submitted",
  "under_review",
  "accepted",
  "in_progress",
  "testing",
  "completed",
  "cancelled",
] as const;

const needSummary = z.object({
  id: z.number(),
  code: z.string(),
  title: z.string(),
  description: z.string(),
  category: z.string(),
  status: needStatus,
  authorName: z.string(),
  authorPublicId: z.string().nullable(),
  supporterCount: z.number(),
  // Step 65 self-support honesty: true when the author is inside the
  // supporter count (a legacy self-support from before the refusal), so
  // every surface can say the count includes the author instead of
  // presenting it as pure community interest.
  authorSupported: z.boolean(),
  commentCount: z.number(),
  proposalCount: z.number(),
  supportedByMe: z.boolean(),
  followerCount: z.number(),
  followedByMe: z.boolean(),
  featured: z.boolean(),
  screenshotUrl: z.string().nullable(),
  duplicateOfId: z.number().nullable(),
  duplicateOfCode: z.string().nullable(),
  isMine: z.boolean(),
  editedAt: z.string().nullable(),
  withdrawn: z.boolean(),
  // Only ever true in responses the owner can already see; public lists
  // exclude hidden needs entirely. Lets the interface withhold public
  // actions such as share cards while a need is hidden.
  hidden: z.boolean(),
  // Anti-spam review hold (Step 19): only ever true for the author and the
  // owner, with the plain reason. Public lists exclude held needs entirely.
  held: z.boolean(),
  holdReason: z.string().nullable(),
  createdAt: z.string(),
});

const proposalSummary = z.object({
  id: z.number(),
  needId: z.number(),
  needCode: z.string(),
  needTitle: z.string(),
  title: z.string(),
  solution: z.string(),
  builderName: z.string(),
  builderPublicId: z.string().nullable(),
  status: proposalStatus,
  demoUrl: z.string().nullable(),
  repoUrl: z.string().nullable(),
  verified: z.boolean(),
  hidden: z.boolean(),
  held: z.boolean(),
  holdReason: z.string().nullable(),
  canManage: z.boolean(),
  isMine: z.boolean(),
  editedAt: z.string().nullable(),
  needWithdrawn: z.boolean(),
  createdAt: z.string(),
  // Step 35 workspace depth: milestone and progress counts travel with
  // every proposal summary so board, detail, workspace, comparison and
  // profile counts cannot disagree, and an active proposal with no
  // progress update for 14 days reads stale everywhere, honestly.
  milestonesDone: z.number(),
  milestonesTotal: z.number(),
  progressCount: z.number(),
  lastProgressAt: z.string().nullable(),
  daysSinceProgress: z.number(),
  stale: z.boolean(),
});

/* Directory availability (Step 14): opt-in only, off by default. A person
   appears in People only while openToBuild or openToTest is on, and never
   while suspended. No ranking or reputation is computed anywhere. */
const availabilitySchema = z.object({
  openToBuild: z.boolean(),
  openToTest: z.boolean(),
  categories: z.array(z.enum(CATEGORIES)),
  skillsText: z.string(),
  availabilityNote: z.string(),
});

function parseDirectoryCategories(raw: string): (typeof CATEGORIES)[number][] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return CATEGORIES.filter((c) => parsed.includes(c));
  } catch {
    return [];
  }
}

/** What other people may see: nothing at all while both switches are off,
 *  so stored draft text never leaks after opting out. */
function publicAvailabilityOf(profile: typeof schema.profiles.$inferSelect | undefined) {
  const a = availabilityOf(profile);
  if (!a.openToBuild && !a.openToTest)
    return { openToBuild: false, openToTest: false, categories: [] as (typeof CATEGORIES)[number][], skillsText: "", availabilityNote: "" };
  return a;
}

function availabilityOf(profile: typeof schema.profiles.$inferSelect | undefined) {
  if (!profile)
    return { openToBuild: false, openToTest: false, categories: [] as (typeof CATEGORIES)[number][], skillsText: "", availabilityNote: "" };
  return {
    openToBuild: profile.openToBuild === 1,
    openToTest: profile.openToTest === 1,
    categories: parseDirectoryCategories(profile.directoryCategories),
    skillsText: profile.skillsText,
    availabilityNote: profile.availabilityNote,
  };
}

/* Profile identity quality (Step 39). A public handle is only ever the
   routable shape the client fragment parser accepts; a damaged stored
   handle never lists in People with a broken link and is healed to a
   fresh handle on the member's next profile or availability save. An
   empty stored display name renders as the neutral community label on
   every public surface, never as a blank heading. */
const PUBLIC_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
function validPublicId(value: string | null | undefined): value is string {
  return typeof value === "string" && PUBLIC_ID_RE.test(value);
}
function publicDisplayName(raw: string | null | undefined, fallback = "Community member"): string {
  const trimmed = (raw ?? "").trim();
  return trimmed ? trimmed : fallback;
}
/** SQL form of validPublicId for directory queries. */
const validPublicIdSql = sql`profiles.public_id IS NOT NULL AND length(profiles.public_id) BETWEEN 1 AND 40 AND profiles.public_id NOT GLOB '*[^A-Za-z0-9_-]*'`;

/* Reserved display names are judged on the folded text, so fullwidth,
   zero-width, lookalike-letter and traditional-Chinese disguises of an
   official role refuse exactly like the plain spelling, while honest
   names that merely contain the letters (Admina, Officially Curious, a
   TapeOut community builder) still save. */
function foldProfileText(text: string): string {
  return foldRepeatChars(
    text
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff\u00ad]/g, ""),
  )
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function isReservedDisplayName(name: string): boolean {
  const folded = foldProfileText(name);
  if (/官方|管理员|版主|平台所有者|客服/.test(folded)) return true;
  if (
    /\b(platform owner|tapeout official|official tapeout|need2build official|official need2build|official support|verified tapeout|tapeout verified|official|admin|moderator|tapeout team|need2build team|tapeout staff|need2build staff|tapeout support|need2build support|support team)\b/.test(
      folded,
    )
  )
    return true;
  // Step 46: joined-up and leet disguises claim the same role without the
  // spaces the phrase rules look for (TapeOutOfficial, Admin123, 4dmin),
  // and a one-word name that is only the platform or a role (TapeOut,
  // Support, Staff) reads as the thing itself. Honest names that merely
  // contain the letters (Admina, Officially Curious, Supportive Sam,
  // Staffan, a TapeOut community builder) still save: a compound token
  // must be exactly a brand or role joined to a role word, or a role word
  // with only digits after it.
  const tokens = folded.split(" ").filter(Boolean);
  const leet = (token: string) =>
    token.replace(/[013457]/g, (c) => ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t" })[c] ?? c);
  const compound =
    /^(?:tapeout|need2build)(?:official|team|support|staff|verified|admin|moderator)[0-9]*$|^(?:official|verified)(?:tapeout|need2build)[0-9]*$|^(?:admin|moderator|official|support|staff)(?:team|official|support|staff)[0-9]*$|^(?:admin|moderator|official|support|staff)[0-9]+$/;
  const single =
    /^(?:tapeout|need2build|official|admin|moderator|support|staff|verified)[0-9]*$/;
  for (const token of tokens) {
    for (const variant of [token, leet(token)]) {
      if (compound.test(variant)) return true;
      if (tokens.length === 1 && single.test(variant)) return true;
    }
  }
  return false;
}
/** An official-role claim in profile words (Step 46): a bio or directory
 *  note that presents the member as the official team, support or owner
 *  is impersonation even when the display name is plain. A plain denial
 *  in front of the phrase (not official, independent) is honest and
 *  saves. The owner is exempt at the call site. */
function checkOfficialClaim(text: string, field: string) {
  const folded = foldProfileText(text);
  const claim =
    /\b(?:official tapeout|tapeout official|official need2build|need2build official|need2build team|tapeout team|platform owner|official support|support team|tapeout staff|need2build staff|official moderator|official admin)\b|官方客服|官方团队|平台所有者/g;
  for (const match of folded.matchAll(claim)) {
    const before = folded.slice(Math.max(0, (match.index ?? 0) - 40), match.index ?? 0);
    if (/\b(?:not|never|non|unofficial|independent)\b[^.]*$/.test(before)) continue;
    void field;
    throw new Error("That could be mistaken for an official role. NEED2BUILD is independent; describe yourself without claiming to be the official team, support or owner.");
  }
}
/** Invisible and direction-changing characters in any member text
 *  (Step 46): bidi overrides and isolates, word joiners, zero-width
 *  spaces, tag characters, soft hyphens and C0/C1 controls can make
 *  stored words read as something else on screen, in alerts, in history
 *  and on share cards, so every text field refuses them with a plain
 *  message. Emoji joiners, Arabic non-joiners, accents, tabs and
 *  newlines are honest writing and stay allowed. */
const UNSAFE_TEXT_RE =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u180e\u200b\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/u;
function checkSafeText(text: string) {
  if (UNSAFE_TEXT_RE.test(text))
    throw new Error("Text contains invisible or control characters. Remove them and try again.");
}
/** Bidi overrides, zero-width spaces and C0/C1 controls can spoof or break
 *  a name everywhere it renders. Emoji joiners stay allowed. */
function hasUnsafeProfileControls(text: string, allowNewlines = false): boolean {
  const pattern = allowNewlines
    ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\ufeff]/
    : /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\ufeff]/;
  return pattern.test(text);
}
function checkProfileText(text: string, field: string, allowNewlines = false) {
  if (hasUnsafeProfileControls(text, allowNewlines))
    throw new Error(`${field} contains invisible or control characters. Remove them and save again.`);
}
/** The name an automatic profile starts with: the verified identity name,
 *  unless it claims an official role, carries a link or unsafe controls,
 *  in which case the neutral label stands until the member chooses. */
function fallbackProfileName(me: { fallbackName: string; isOwner: boolean }): string {
  const raw = me.fallbackName.trim();
  if (
    !raw ||
    hasUnsafeProfileControls(raw) ||
    (!me.isOwner && (isReservedDisplayName(raw) || countLinks(raw) > 0))
  )
    return me.isOwner ? "Platform owner" : "Community member";
  return Array.from(raw).slice(0, 60).join("");
}

/* Testing workflow depth (Step 15): optional builder deadline and tester
   target, honest effective open/closed state (a passed deadline closes the
   request whether or not anyone pressed close), matched in-app alerts to
   opted-in testers, and feedback summaries computed only from real
   structured feedback rows. No summary ever declares success. */
/** A tester may correct their own feedback for 24 hours after submitting,
 *  and only while its request is still open (Step 36). After that the
 *  response is part of the record the builder already read. */
const FEEDBACK_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
const DEVICE_VALUES = ["phone", "tablet", "desktop", "other", "not_specified"] as const;
const PLATFORM_VALUES = ["android", "ios", "windows", "macos", "linux", "web", "other", "not_specified"] as const;
const ISSUE_VALUES = [
  "none",
  "bug",
  "usability",
  "performance",
  "accessibility",
  "content",
  "compatibility",
  "other",
  "not_specified",
] as const;

const feedbackSummarySchema = z.object({
  total: z.number(),
  solvedProblem: z.object({ yes: z.number(), partly: z.number(), no: z.number() }),
  easyToUse: z.object({ yes: z.number(), partly: z.number(), no: z.number() }),
  useAgain: z.object({ yes: z.number(), maybe: z.number(), no: z.number() }),
  devices: z.array(z.object({ value: z.string(), count: z.number() })),
  platforms: z.array(z.object({ value: z.string(), count: z.number() })),
  issues: z.array(z.object({ value: z.string(), count: z.number() })),
  rating: z.object({ average: z.number().nullable(), count: z.number() }),
  readiness: z.string(),
});
type FeedbackSummary = z.infer<typeof feedbackSummarySchema>;
type RawFeedbackSummary = Omit<FeedbackSummary, "readiness">;

const testingSummary = z.object({
  id: z.number(),
  proposalId: z.number(),
  needId: z.number(),
  needCode: z.string(),
  needTitle: z.string(),
  category: z.string(),
  productName: z.string(),
  whatToTest: z.string(),
  whoCanTest: z.string(),
  instructions: z.string(),
  limitations: z.string(),
  demoUrl: z.string(),
  deadline: z.string().nullable(),
  // Effective state: closed when the builder closed it early or the
  // deadline has passed, whatever the stored status still says.
  status: z.enum(["open", "closed"]),
  expired: z.boolean(),
  closingSoon: z.boolean(),
  closedReason: z.enum(["manual", "deadline_passed", "proposal_completed", "proposal_cancelled"]).nullable(),
  closedAt: z.string().nullable(),
  testerTarget: z.number().nullable(),
  targetRemaining: z.number().nullable(),
  needsMoreTesters: z.boolean(),
  targetReached: z.boolean(),
  canManage: z.boolean(),
  // The builder's own response never counts as tester feedback (Step 36),
  // so the card can say so instead of offering a form that will refuse.
  viewerIsBuilder: z.boolean(),
  feedbackCount: z.number(),
  summary: feedbackSummarySchema,
  createdAt: z.string(),
});

type TestingRow = typeof schema.testingRequests.$inferSelect;

function testingDeadlineAt(row: TestingRow): Date | null {
  if (isValidDate(row.deadlineAt)) return row.deadlineAt;
  // Legacy text-only deadline: parse strictly, so an impossible stored
  // date such as 31 February is no deadline instead of rolling over into
  // March and closing (or holding open) the request on a invented day.
  if (row.deadline) {
    const ms = parseStrictInstantMs(row.deadline.trim());
    if (ms !== null) return new Date(ms);
  }
  return null;
}

function testingState(row: TestingRow, now = new Date(), proposalStatus?: string) {
  const deadlineAt = testingDeadlineAt(row);
  const expired = row.status === "open" && deadlineAt !== null && deadlineAt.getTime() <= now.getTime();
  // A completed or cancelled proposal closes its testing dependents at the
  // transition (Step 35). A legacy stored-open request on such a proposal
  // still reads closed here, so no surface counts it open while feedback
  // is refused.
  const proposalClosed =
    proposalStatus === "completed" || proposalStatus === "cancelled"
      ? (`proposal_${proposalStatus}` as const)
      : null;
  const open = row.status === "open" && !expired && !proposalClosed;
  return {
    deadlineAt,
    expired,
    open,
    status: (open ? "open" : "closed") as "open" | "closed",
    closedReason: (row.status === "closed"
      ? (row.closedReason ?? "manual")
      : proposalClosed
        ? proposalClosed
        : expired
          ? "deadline_passed"
          : null) as
      | "manual"
      | "deadline_passed"
      | "proposal_completed"
      | "proposal_cancelled"
      | null,
    closingSoon:
      open && deadlineAt !== null && deadlineAt.getTime() - now.getTime() <= 7 * 24 * 60 * 60 * 1000,
  };
}

/** Effective deadline in SQL (Step 36): the stored instant when present,
 *  otherwise a legacy text-only deadline, but only when that text is a
 *  strict instant the same way testingDeadlineAt parses it. An impossible
 *  calendar date, a 24:00 time, fractional seconds beyond milliseconds or
 *  an out-of-range offset is no deadline in both places, so SQL counts and
 *  card state can never disagree about a legacy row. */
function effectiveDeadlineMsSql() {
  const d = schema.testingRequests.deadline;
  const legacyValid = sql`(
    ${d} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]*'
    AND ${d} NOT GLOB '*.[0-9][0-9][0-9][0-9]*'
    AND CAST(substr(${d}, 12, 2) AS INTEGER) <= 23
    AND CAST(substr(${d}, 15, 2) AS INTEGER) <= 59
    AND (substr(${d}, 17, 1) <> ':' OR CAST(substr(${d}, 18, 2) AS INTEGER) <= 59)
    AND (
      (substr(${d}, -1) = 'Z' AND date(${d}) = substr(${d}, 1, 10))
      OR (
        ${d} GLOB '*[+-][0-9][0-9]:[0-9][0-9]'
        AND CAST(substr(${d}, -2) AS INTEGER) <= 59
        AND CAST(substr(${d}, -5, 2) AS INTEGER) * 60 + CAST(substr(${d}, -2) AS INTEGER) <= 840
        AND date(${d}, substr(${d}, -6)) = substr(${d}, 1, 10)
      )
    )
  )`;
  return sql<number | null>`case
    when ${schema.testingRequests.deadlineAt} is not null then ${schema.testingRequests.deadlineAt}
    when ${legacyValid} then cast(strftime('%s', ${d}) as integer) * 1000
      + case when substr(${d}, 20, 1) = '.' then cast(substr(${d}, 21, 3) as integer)
          * case when substr(${d}, 22, 1) GLOB '[0-9]'
              then case when substr(${d}, 23, 1) GLOB '[0-9]' then 1 else 10 end
              else 100 end
        else 0 end
    else null end`;
}

/** SQL form of "effectively open": stored open and deadline not yet passed. */
function openTestingCondition(now = new Date()) {
  return and(
    eq(schema.testingRequests.status, "open"),
    sql`(${effectiveDeadlineMsSql()} IS NULL OR ${effectiveDeadlineMsSql()} > ${now.getTime()})`,
  );
}

/** Validates a builder-chosen feedback deadline: empty means none, anything
 *  else must be a real future date and time within one year. */
function parseTestingDeadline(raw: string): Date | null {
  const value = raw.trim();
  if (!value) return null;
  // A deadline is an instant, not a wall-clock guess. Reject a naive local
  // date-time instead of silently interpreting it in the server timezone.
  if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(value))
    throw new Error("Feedback deadline must include a timezone. Choose it again on this device, or leave it empty.");
  // Strict calendar parsing: 31 February, a leap day in a non-leap year,
  // 24:00, a leap second and fractional seconds beyond milliseconds are
  // refused instead of rolling over or truncating into another instant.
  const ms = parseStrictInstantMs(value);
  if (ms === null)
    throw new Error("Feedback deadline must be a valid date and time, or left empty for no deadline.");
  const parsed = new Date(ms);
  const now = Date.now();
  if (parsed.getTime() <= now)
    throw new Error("Feedback deadline must be in the future. Choose a later date and time, or leave it empty.");
  if (parsed.getTime() > now + 366 * 24 * 60 * 60 * 1000)
    throw new Error("Feedback deadline must be within one year from now.");
  return parsed;
}

function emptyRawSummary(): RawFeedbackSummary {
  return {
    total: 0,
    solvedProblem: { yes: 0, partly: 0, no: 0 },
    easyToUse: { yes: 0, partly: 0, no: 0 },
    useAgain: { yes: 0, maybe: 0, no: 0 },
    devices: [],
    platforms: [],
    issues: [],
    rating: { average: null, count: 0 },
  };
}

function readinessLine(raw: RawFeedbackSummary, testerTarget: number | null): string {
  if (raw.total === 0)
    return testerTarget
      ? `No tester feedback yet: 0 of the ${testerTarget} target tester ${testerTarget === 1 ? "response" : "responses"} received, so there is no tester evidence to judge readiness from.`
      : "No tester feedback yet, so there is no tester evidence to judge readiness from.";
  const targetPart = testerTarget
    ? raw.total >= testerTarget
      ? ` The builder's target of ${testerTarget} tester ${testerTarget === 1 ? "response" : "responses"} has been reached.`
      : ` ${raw.total} of the ${testerTarget} target tester responses received so far.`
    : "";
  const topIssue = raw.issues[0];
  const issuePart = topIssue
    ? ` Most reported issue type: ${topIssue.value} (${topIssue.count} of ${raw.total}).`
    : " No structured issue type has been reported.";
  if (raw.total < 3)
    return `Only ${raw.total} tester ${raw.total === 1 ? "response" : "responses"} so far: ${raw.solvedProblem.yes} said it solved the problem, ${raw.solvedProblem.partly} partly, ${raw.solvedProblem.no} no.${issuePart}${targetPart} That is too little evidence to judge readiness; treat it as an early signal only.`;
  return `Tester evidence so far: ${raw.solvedProblem.yes} of ${raw.total} said it solved the problem, ${raw.solvedProblem.partly} partly, ${raw.solvedProblem.no} no; ${raw.useAgain.yes} would use it again, ${raw.useAgain.maybe} maybe, ${raw.useAgain.no} no.${issuePart}${targetPart} This states the evidence only and does not declare the product ready or successful; the builder decides what to fix or ship next.`;
}

function finalizeSummary(raw: RawFeedbackSummary, testerTarget: number | null): FeedbackSummary {
  const sortBreakdown = (rows: { value: string; count: number }[]) =>
    [...rows].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  // The readiness line names the most reported issue, so it must read the
  // sorted breakdown, not grouped-query insertion order (Step 36).
  const sorted: RawFeedbackSummary = {
    ...raw,
    devices: sortBreakdown(raw.devices),
    platforms: sortBreakdown(raw.platforms),
    issues: sortBreakdown(raw.issues),
  };
  return { ...sorted, readiness: readinessLine(sorted, testerTarget) };
}

/** Exact structured-feedback aggregates per testing request, from grouped
 *  counts over real feedback rows only. Step 33: one grouped scan over
 *  every summary dimension instead of seven separate group-by queries
 *  over the same feedback rows; the aggregates are identical. Step 36:
 *  future-dated rows and rows whose verdicts are outside the structured
 *  values never enter a summary (they cannot be stated honestly in any
 *  bucket), out-of-range or fractional stored ratings never enter the
 *  average, and unknown device or platform values group as not specified
 *  while unknown issue values are not reported issues. The exact rating
 *  total travels with the raw summary so a proposal-level merge never
 *  averages already-rounded per-request averages. */
type RawFeedbackWithRating = { raw: RawFeedbackSummary; ratingTotal: number };

async function feedbackRawSummariesFor(
  ctx: Ctx,
  requestIds: number[],
): Promise<Map<number, RawFeedbackWithRating>> {
  const result = new Map<number, RawFeedbackWithRating>(
    requestIds.map((id) => [id, { raw: emptyRawSummary(), ratingTotal: 0 }]),
  );
  if (requestIds.length === 0) return result;
  const db = ctx.db<typeof schema>();
  const validRating = sql`case when ${schema.feedback.rating} between 1 and 5
    and ${schema.feedback.rating} = cast(${schema.feedback.rating} as integer)
    then ${schema.feedback.rating} end`;
  const rows = await db
    .select({
      id: schema.feedback.testingRequestId,
      solvedProblem: schema.feedback.solvedProblem,
      easyToUse: schema.feedback.easyToUse,
      useAgain: schema.feedback.useAgain,
      device: schema.feedback.device,
      platform: schema.feedback.platform,
      issueType: schema.feedback.issueType,
      n: count(),
      ratingTotal: sum(validRating),
      ratingCount: count(validRating),
    })
    .from(schema.feedback)
    .where(
      and(
        inArray(schema.feedback.testingRequestId, requestIds),
        lte(schema.feedback.createdAt, new Date()),
        inArray(schema.feedback.solvedProblem, ["yes", "partly", "no"]),
        inArray(schema.feedback.easyToUse, ["yes", "partly", "no"]),
        inArray(schema.feedback.useAgain, ["yes", "maybe", "no"]),
      ),
    )
    .groupBy(
      schema.feedback.testingRequestId,
      schema.feedback.solvedProblem,
      schema.feedback.easyToUse,
      schema.feedback.useAgain,
      schema.feedback.device,
      schema.feedback.platform,
      schema.feedback.issueType,
    );
  const bumpBreakdown = (
    raw: RawFeedbackSummary,
    pick: (raw: RawFeedbackSummary) => { value: string; count: number }[],
    value: string,
    n: number,
  ) => {
    const list = pick(raw);
    const existing = list.find((row) => row.value === value);
    if (existing) existing.count += n;
    else list.push({ value, count: n });
  };
  for (const row of rows) {
    const entry = result.get(row.id);
    if (!entry) continue;
    const raw = entry.raw;
    raw.solvedProblem[row.solvedProblem] = (raw.solvedProblem[row.solvedProblem] ?? 0) + row.n;
    raw.easyToUse[row.easyToUse] = (raw.easyToUse[row.easyToUse] ?? 0) + row.n;
    raw.useAgain[row.useAgain] = (raw.useAgain[row.useAgain] ?? 0) + row.n;
    bumpBreakdown(raw, (r) => r.devices,
      (DEVICE_VALUES as readonly string[]).includes(row.device) ? row.device : "not_specified", row.n);
    bumpBreakdown(raw, (r) => r.platforms,
      (PLATFORM_VALUES as readonly string[]).includes(row.platform) ? row.platform : "not_specified", row.n);
    // "None", unrecorded and unknown issue types are not reported issues.
    if (
      row.issueType !== "none" &&
      row.issueType !== "not_specified" &&
      (ISSUE_VALUES as readonly string[]).includes(row.issueType)
    )
      bumpBreakdown(raw, (r) => r.issues, row.issueType, row.n);
    if (row.ratingCount > 0) {
      entry.ratingTotal += Number(row.ratingTotal ?? 0);
      raw.rating.count += row.ratingCount;
    }
  }
  for (const entry of result.values()) {
    const raw = entry.raw;
    raw.total = raw.solvedProblem.yes + raw.solvedProblem.partly + raw.solvedProblem.no;
    raw.rating.average =
      raw.rating.count > 0 ? Math.round((entry.ratingTotal / raw.rating.count) * 100) / 100 : null;
  }
  return result;
}

async function feedbackSummariesFor(
  ctx: Ctx,
  requestIds: number[],
  targets: Map<number, number | null>,
): Promise<Map<number, FeedbackSummary>> {
  const rawById = await feedbackRawSummariesFor(ctx, requestIds);
  return new Map(
    [...rawById].map(([id, entry]) => [id, finalizeSummary(entry.raw, targets.get(id) ?? null)]),
  );
}

/** Proposal-level summary: per-request raw summaries merged with the exact
 *  rating total, so the merged average is the true average (Step 36). */
function mergeRawFeedbackSummaries(
  entries: RawFeedbackWithRating[],
  testerTarget: number | null,
): FeedbackSummary {
  const raw = emptyRawSummary();
  const mergeBreakdown = (
    into: { value: string; count: number }[],
    from: { value: string; count: number }[],
  ) => {
    for (const row of from) {
      const existing = into.find((r) => r.value === row.value);
      if (existing) existing.count += row.count;
      else into.push({ ...row });
    }
  };
  let ratingTotal = 0;
  for (const { raw: s, ratingTotal: entryTotal } of entries) {
    raw.total += s.total;
    raw.solvedProblem.yes += s.solvedProblem.yes;
    raw.solvedProblem.partly += s.solvedProblem.partly;
    raw.solvedProblem.no += s.solvedProblem.no;
    raw.easyToUse.yes += s.easyToUse.yes;
    raw.easyToUse.partly += s.easyToUse.partly;
    raw.easyToUse.no += s.easyToUse.no;
    raw.useAgain.yes += s.useAgain.yes;
    raw.useAgain.maybe += s.useAgain.maybe;
    raw.useAgain.no += s.useAgain.no;
    mergeBreakdown(raw.devices, s.devices);
    mergeBreakdown(raw.platforms, s.platforms);
    mergeBreakdown(raw.issues, s.issues);
    ratingTotal += entryTotal;
    raw.rating.count += s.rating.count;
  }
  raw.rating.average =
    raw.rating.count > 0 ? Math.round((ratingTotal / raw.rating.count) * 100) / 100 : null;
  return finalizeSummary(raw, testerTarget);
}

function identity(ctx: Ctx): { key: string; fallbackName: string; isOwner: boolean } {
  const v = ctx.viewer;
  if (!v) return { key: "anonymous", fallbackName: "Community member", isOwner: false };
  if (v.source === "peer")
    return { key: `peer:${v.museId}`, fallbackName: v.name?.trim() || "Community member", isOwner: false };
  // The owner's Muse acting for a connection: the action is the connection's,
  // never the owner's. Attributing it to the local owner key would let a
  // connection write as the owner (profile, supports, owner proposals).
  if (v.source === "local" && v.onBehalfOf)
    return {
      key: `peer:${v.onBehalfOf.museId}`,
      fallbackName: v.onBehalfOf.name?.trim() || "Community member",
      isOwner: false,
    };
  if (v.source === "local")
    return { key: `local:${v.userId}`, fallbackName: v.isOwner ? "Platform owner" : "Community member", isOwner: v.isOwner };
  return { key: `share:${v.tokenId}`, fallbackName: v.isOwner ? "Platform owner" : "Community member", isOwner: v.isOwner };
}

function requireIdentity(ctx: Ctx) {
  const id = identity(ctx);
  if (id.key === "anonymous") throw new Error("You need to be signed in to do that.");
  return id;
}

const SQL_IN_CHUNK = 400;

function chunks<T>(items: T[], size = SQL_IN_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Clamps a requested page to the last real page, so a list whose total
 *  shrank while someone was paging shows its final rows instead of a
 *  misleading empty page. */
/** Conditional updates compare updatedAt. A same-millisecond write must still
 * move the timestamp, or a second writer holding the old value could match. */
function nextUpdatedAt(previous: Date): Date {
  // A damaged impossible previous stamp must not poison the next write
  // with NaN; the new write simply carries the real current time.
  if (!isValidDate(previous)) return new Date();
  return new Date(Math.max(Date.now(), previous.getTime() + 1));
}

function pageWindow(total: number, page: number, pageSize: number) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const effectivePage = Math.min(Math.max(1, page), pageCount);
  return {
    page: effectivePage,
    pageCount,
    offset: (effectivePage - 1) * pageSize,
    hasMore: effectivePage * pageSize < total,
  };
}

/* Cursor pagination (Step 22). A cursor carries the exact sort tuple of
   the last row shown plus a snapshot boundary (the largest row id and the
   metric time when paging began), so records created while someone pages
   cannot shift, repeat or hide rows on later pages. The scope fingerprint
   binds a cursor to one filter/search combination; a cursor from another
   list is rejected plainly instead of paging the wrong list. Page numbers
   remain in responses for display and for older callers, but the client
   pages by cursor. */
type CursorKey = (string | number | null)[];
type ListCursor = {
  v: 1;
  scope: string;
  page: number;
  snapshot: number;
  asOf: number;
  key: CursorKey;
};

function cursorScope(parts: (string | number | boolean)[]): string {
  const raw = parts.join("\u0000");
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function encodeCursor(cursor: ListCursor): string {
  const bytes = new TextEncoder().encode(JSON.stringify(cursor));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeCursor(raw: string, scope: string): ListCursor | null {
  if (!raw) return null;
  try {
    const padded = raw.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (raw.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<ListCursor>;
    if (
      parsed.v !== 1 ||
      parsed.scope !== scope ||
      !Number.isInteger(parsed.page) ||
      (parsed.page ?? 0) < 1 ||
      (parsed.page ?? 0) > 1_000_000 ||
      !Number.isInteger(parsed.snapshot) ||
      (parsed.snapshot ?? -1) < 0 ||
      !Number.isInteger(parsed.asOf) ||
      (parsed.asOf ?? -1) < 0 ||
      // A snapshot moment from the future would let later rows and later
      // activity into pages that claim to be one stable snapshot.
      (parsed.asOf ?? 0) > Date.now() + 5 * 60_000 ||
      !Array.isArray(parsed.key) ||
      parsed.key.length > 6 ||
      parsed.key.some(
        (value) =>
          value !== null &&
          !(typeof value === "string" && value.length <= 200) &&
          !(typeof value === "number" && Number.isFinite(value)),
      )
    )
      throw new Error("invalid cursor");
    return parsed as ListCursor;
  } catch {
    throw new Error("This page link is no longer valid. Refresh the list and start from the first page.");
  }
}

function encodeOpaque(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeOpaque(raw: string): unknown {
  const padded = raw.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (raw.length % 4)) % 4);
  const binary = atob(padded);
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0)))) as unknown;
}

function nextCursor(
  scope: string,
  page: number,
  snapshot: number,
  asOf: number,
  key: CursorKey,
  hasMore: boolean,
): string | null {
  return hasMore ? encodeCursor({ v: 1, scope, page: page + 1, snapshot, asOf, key }) : null;
}

/** True when tuple `a` sorts strictly after tuple `b` in a descending
 *  numeric sort (score, metric, id). */
function afterDescending(a: number[], b: CursorKey): boolean {
  for (let i = 0; i < a.length; i++) {
    const other = typeof b[i] === "number" ? (b[i] as number) : 0;
    if ((a[i] ?? 0) !== other) return (a[i] ?? 0) < other;
  }
  return false;
}

function isUniqueConflict(error: unknown): boolean {
  // Drizzle wraps the driver error: the outer message is only "Failed query"
  // and the SQLite constraint code/message lives on the cause chain.
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current; depth++) {
    const record = current as { message?: unknown; code?: unknown; cause?: unknown };
    const text = `${typeof record.message === "string" ? record.message : ""} ${typeof record.code === "string" ? record.code : ""}`;
    if (/unique constraint|sqlite_constraint_unique|constraint failed/i.test(text)) return true;
    current = record.cause;
  }
  return /unique constraint|sqlite_constraint_unique|constraint failed/i.test(String(error));
}

async function nameMap(ctx: Ctx, keys?: string[]): Promise<Map<string, string>> {
  const db = ctx.db<typeof schema>();
  const result = new Map<string, string>();
  if (keys) {
    const unique = [...new Set(keys)];
    for (const part of chunks(unique)) {
      const rows = await db
        .select({ identityKey: schema.profiles.identityKey, displayName: schema.profiles.displayName })
        .from(schema.profiles)
        .where(inArray(schema.profiles.identityKey, part));
      for (const r of rows) result.set(r.identityKey, r.displayName);
    }
    return result;
  }
  // No silent 200-profile ceiling: page through every profile in bounded
  // reads. Callers that only need a few people pass their keys instead.
  for (let offset = 0; ; offset += 1000) {
    const rows = await db
      .select({ identityKey: schema.profiles.identityKey, displayName: schema.profiles.displayName })
      .from(schema.profiles)
      .orderBy(asc(schema.profiles.identityKey))
      .limit(1000)
      .offset(offset);
    for (const r of rows) result.set(r.identityKey, r.displayName);
    if (rows.length < 1000) break;
  }
  return result;
}

// Display name plus the opaque public profile handle for a set of identity
// keys. The identity key itself never leaves the server.
async function profileInfoMap(
  ctx: Ctx,
  keys: string[],
): Promise<Map<string, { displayName: string; publicId: string | null }>> {
  const unique = [...new Set(keys)];
  const result = new Map<string, { displayName: string; publicId: string | null }>();
  const db = ctx.db<typeof schema>();
  for (const part of chunks(unique)) {
    const rows = await db
      .select({
        identityKey: schema.profiles.identityKey,
        displayName: schema.profiles.displayName,
        publicId: schema.profiles.publicId,
      })
      .from(schema.profiles)
      .where(inArray(schema.profiles.identityKey, part));
    for (const r of rows)
      result.set(r.identityKey, {
        displayName: r.displayName,
        publicId: validPublicId(r.publicId) ? r.publicId : null,
      });
  }
  return result;
}

function newPublicId(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return `u${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

async function requireActive(ctx: Ctx) {
  const me = requireIdentity(ctx);
  if (!me.isOwner) {
    const [suspended] = await ctx
      .db<typeof schema>()
      .select()
      .from(schema.suspensions)
      .where(eq(schema.suspensions.identityKey, me.key))
      .limit(1);
    if (suspended)
      throw new Error(
        `Your account is suspended from posting${suspended.reason ? `: ${suspended.reason}` : ""}. You can still browse.`,
      );
  }
  // First write creates the public profile from the verified identity name,
  // so comments and notifications show who acted instead of a generic label.
  // An existing profile (name or bio the user chose) is never overwritten.
  const db = ctx.db<typeof schema>();
  const [profile] = await db
    .select({ identityKey: schema.profiles.identityKey, publicId: schema.profiles.publicId })
    .from(schema.profiles)
    .where(eq(schema.profiles.identityKey, me.key))
    .limit(1);
  if (!profile) {
    try {
      await db
        .insert(schema.profiles)
        .values({ identityKey: me.key, publicId: newPublicId(), displayName: fallbackProfileName(me), bio: "" });
    } catch {
      // A concurrent first write created it; the existing row wins.
    }
  } else if (!validPublicId(profile.publicId)) {
    // Profile predating public handles, or a damaged unroutable handle:
    // assign a routable one on the next write. The old value could never
    // open through a profile link, so nothing working is replaced.
    try {
      await db
        .update(schema.profiles)
        .set({ publicId: newPublicId() })
        .where(eq(schema.profiles.identityKey, me.key));
    } catch {
      // A handle collision retries on a later write; the profile still works.
    }
  }
  return me;
}

async function logModeration(
  ctx: Ctx,
  action: string,
  targetType: string,
  targetId: string | number,
  details: string,
  actorKey: string,
) {
  await ctx.db<typeof schema>().insert(schema.moderationLog).values({
    action,
    targetType,
    targetId: String(targetId),
    details,
    actorKey,
  });
}

function displayName(names: Map<string, string>, key: string, me: { key: string; fallbackName: string }) {
  return publicDisplayName(names.get(key), key === me.key ? me.fallbackName : "Community member");
}

function isPrivateIpv4(a: number, b: number, c: number): boolean {
  return (
    a === 0 || // 0.0.0.0/8 "this host"
    a === 10 || // private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT shared address space
    (a === 169 && b === 254) || // link-local (cloud metadata)
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 0 && c === 0) || // IETF special registry
    (a === 192 && b === 0 && c === 2) || // TEST-NET-1 documentation
    (a === 192 && b === 88 && c === 99) || // 6to4 relay (deprecated)
    (a === 192 && b === 168) || // private
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2 documentation
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3 documentation
    a >= 224 // multicast and reserved
  );
}

function isPrivateHost(host: string): boolean {
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))
    return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) return isPrivateIpv4(Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]));
  if (host.includes(":")) {
    // IPv6 literal (brackets already stripped by the caller).
    if (host === "::" || host === "::1") return true;
    const first = host.split(":")[0] ?? "";
    const head = parseInt(first || "0", 16);
    if ((head & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((head & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((head & 0xff00) === 0xff00) return true; // multicast
    if (host.startsWith("2001:db8:") || host === "2001:db8::") return true; // documentation
    // IPv4-mapped/compatible forms normalize to hex groups, e.g. ::ffff:7f00:1
    const mapped = host.match(/^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mapped) {
      const hi = parseInt(mapped[1] ?? "0", 16);
      const lo = parseInt(mapped[2] ?? "0", 16);
      return isPrivateIpv4(hi >> 8, hi & 0xff, lo >> 8);
    }
    if (host.startsWith("::ffff:")) return true;
  }
  return false;
}

/** Punycode label decoding (RFC 3492), so a homograph host can be judged
 *  on the letters a reader would see, not its xn-- spelling. Returns the
 *  label unchanged when it is not punycode or cannot decode. */
function decodePunycodeLabel(label: string): string {
  if (!label.startsWith("xn--")) return label;
  const input = label.slice(4);
  const output: number[] = [];
  let index = 0;
  const basic = input.lastIndexOf("-");
  if (basic >= 0) {
    for (const ch of input.slice(0, basic)) output.push(ch.codePointAt(0) ?? 0);
    index = basic + 1;
  }
  let n = 128;
  let i = 0;
  let bias = 72;
  const digit = (ch: string): number => {
    const code = ch.charCodeAt(0);
    if (code >= 48 && code <= 57) return code - 48 + 26;
    if (code >= 97 && code <= 122) return code - 97;
    if (code >= 65 && code <= 90) return code - 65;
    return 36;
  };
  while (index < input.length) {
    const oldi = i;
    let weight = 1;
    for (let k = 36; ; k += 36) {
      if (index >= input.length) return label;
      const d = digit(input[index++] ?? "");
      if (d >= 36) return label;
      i += d * weight;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (d < t) break;
      weight *= 36 - t;
      if (weight > 0x7fffffff) return label;
    }
    const outLength = output.length + 1;
    // Adapt the bias for the next delta (RFC 3492 section 6.1).
    let delta = Math.floor((i - oldi) / (oldi === 0 ? 700 : 2));
    delta += Math.floor(delta / outLength);
    let k = 0;
    while (delta > 455) {
      delta = Math.floor(delta / 35);
      k += 36;
    }
    bias = k + Math.floor((36 * delta) / (delta + 38));
    if (Math.floor(i / outLength) > 0x10ffff - n) return label;
    n += Math.floor(i / outLength);
    i %= outLength;
    output.splice(i, 0, n);
    i++;
  }
  try {
    return String.fromCodePoint(...output);
  } catch {
    return label;
  }
}

/** Reserved and internal name endings that never name a public site
 *  (Step 46): a link to router.home, nas.lan, wiki.corp or an .onion
 *  host is not a public demo, however it is spelled. */
const RESERVED_HOST_SUFFIXES = new Set([
  "localhost", "local", "internal", "intranet", "home", "lan", "corp",
  "invalid", "test", "example", "onion", "alt",
]);

function cleanUrl(raw: string | undefined | null, field: string): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${field} must be a valid URL starting with https:// or http://`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new Error(`${field} must start with https:// or http://`);
  if (url.username || url.password) throw new Error(`${field} must not contain credentials.`);
  if (url.port === "0") throw new Error(`${field} must be a public link with a real port.`);
  // URL hostname keeps IPv6 brackets ("[::1]") and may carry trailing dots.
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host) throw new Error(`${field} must be a valid URL starting with https:// or http://`);
  if (isPrivateHost(host))
    throw new Error(`${field} must be a public link, not a local or private address.`);
  const isIpLiteral = host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  if (!isIpLiteral) {
    const labels = host.split(".");
    // A single-label host (intranet, metadata) or a reserved ending can
    // only resolve inside a private network, never on the public web.
    if (
      labels.length < 2 ||
      labels.some((label) => !label || label.startsWith("-") || label.endsWith("-")) ||
      RESERVED_HOST_SUFFIXES.has(labels[labels.length - 1] ?? "")
    )
      throw new Error(`${field} must be a public link, not a local or private address.`);
    // A homograph brand host (Step 46): a non-ASCII or punycode label
    // whose letters fold to TapeOut or NEED2BUILD is impersonation,
    // however the lookalike letters are mixed. Honest international
    // domains and plain ASCII subdomains are untouched.
    for (const label of labels) {
      const decoded = decodePunycodeLabel(label);
      if (decoded === label && /^[\x00-\x7f]*$/.test(decoded)) continue;
      const foldedLabel = foldRepeatChars(
        decoded.normalize("NFKD").replace(/[\u0300-\u036f]/g, ""),
      )
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
      if (foldedLabel.includes("tapeout") || foldedLabel.includes("need2build"))
        throw new Error("That link looks like an impersonation of TapeOut or NEED2BUILD. Use the real public link.");
    }
    if (url.hostname.endsWith(".")) url.hostname = host;
  }
  return url.toString();
}

/* Link counting (Step 38). One URL counts once even when it carries
   www, and bare or obfuscated domains count too: hxxp, fullwidth
   punctuation, spaced dots and spelled-out "dot com" were all free
   passes before, while a single honest https://www link counted as
   two and held a genuine first post. File names (app.db, index.html)
   and version numbers are not links, and a sentence ending before a
   capitalised word is not a spaced domain. */
const LINK_TLDS =
  "com|net|org|io|xyz|top|site|online|link|click|app|dev|me|co|info|biz|cc|tv|gg|fun|live|store|shop|vip|pro|club|tech|ai|so|to|ly|be|ru|cn|su|tk|ml|ga|cf|gq|pw|icu|buzz|quest|sbs|cfd|bond|uno|fyi|lol|pics|photo|email|group|social|network|digital|agency|company|solutions|services|systems|technology|global|media|news|blog|website|host|page|space|money|cash|gold|bet|casino|poker|loan|credit|finance|bank|trade|market|exchange|wallet|token|coin|crypto";
function countLinks(raw: string): number {
  let text = raw.normalize("NFKD").replace(/[\u200b-\u200d\ufeff\u00ad]/g, "");
  let links = 0;
  const take = (pattern: RegExp) => {
    text = text.replace(pattern, () => {
      links++;
      return " ";
    });
  };
  // Whole URLs first, so the domain inside one is never counted again.
  take(new RegExp(`(?:https?:\\/\\/|hxxps?:\\/\\/|www\\.)[^\\s]+`, "gi"));
  // Bare domains with the dot attached: tapeout.net, example.com/path.
  take(new RegExp(`\\b[a-z0-9][a-z0-9-]*\\.(?:${LINK_TLDS})\\b(?:\\/[^\\s]*)?`, "gi"));
  // Spaced dots with a lowercase ending: example . com. A capitalised
  // word after a full stop is a sentence, not a domain.
  take(new RegExp(`\\b[a-z0-9][a-z0-9-]*\\s+\\.\\s+(?:${LINK_TLDS})\\b`, "g"));
  // Spelled out: cheapcoins dot com.
  take(new RegExp(`\\b[a-z0-9][a-z0-9-]*\\s+dot\\s+(?:${LINK_TLDS})\\b`, "gi"));
  return links;
}

/** Seed phrase and private key solicitation (Step 46): asking anyone to
 *  send, enter or confirm a seed phrase, recovery phrase, mnemonic or
 *  private key is the classic support scam, in English or Chinese, and
 *  this platform has no wallet and never needs one. A plain warning in
 *  front of the words (never share, warning, 不要, 切勿) is honest
 *  education and publishes. Lookalike letters fold first, so a disguised
 *  spelling meets the same rule. */
function checkSeedSolicitation(text: string) {
  const folded = foldRepeatChars(
    text.normalize("NFKD").replace(/[\u0300-\u036f\u200b-\u200d\ufeff]/g, ""),
  ).toLowerCase();
  const patterns = [
    /\b(?:send|share|enter|provide|confirm|verify|give|tell|submit|type|paste|reveal)\b[^.!?\n]{0,50}?\b(?:seed phrase|recovery phrase|secret phrase|mnemonic(?: phrase| words)?|private key|wallet password)\b/g,
    /\b(?:seed phrase|recovery phrase|secret phrase|mnemonic(?: phrase| words)?|private key|wallet password)\b[^.!?\n]{0,30}?\b(?:send|share|enter|provide|confirm|verify|submit|paste|reveal)\b/g,
    /(?:助记词|私钥|恢复短语)[^。！？\n]{0,20}?(?:发送|发给|提供|输入|验证|告诉|提交|索要)/g,
    /(?:发送|发给|提供|输入|验证|告诉|提交|索要)[^。！？\n]{0,20}?(?:助记词|私钥|恢复短语)/g,
  ];
  for (const pattern of patterns) {
    for (const match of folded.matchAll(pattern)) {
      const before = folded.slice(Math.max(0, (match.index ?? 0) - 90), match.index ?? 0);
      if (
        /\b(?:never|do not|don't|dont|warning|beware)\b[^.!?\n]*$/.test(before) ||
        /(?:不要|切勿|谨防|永远不会|不会索要)[^。！？\n]*$/.test(before)
      )
        continue;
      throw new Error("Never ask anyone for a seed phrase or private key. This platform has no wallet and never needs one. Remove that request and try again.");
    }
  }
}

function checkSpam(text: string, isOwner = false) {
  // Invisible and direction-changing characters refuse for everyone,
  // owner included: they spoof the record itself, not just its reach.
  checkSafeText(text);
  // The owner is exempt from every limit, hold and flag (Step 19),
  // including this link cap and the solicitation rule.
  if (isOwner) return;
  checkSeedSolicitation(text);
  if (countLinks(text) > 3)
    throw new Error("Too many links in one submission. Keep it to the problem itself.");
}

// --- Screenshot attachment -------------------------------------------------
// One optional image per need. The declared type is never trusted: bytes are
// decoded strictly, size-capped, checked against the format's magic bytes and
// trailer, dimension-capped against decompression bombs, and stripped of
// EXIF/XMP/text metadata segments before the bytes reach blob storage. The
// stored content type is derived from the verified bytes, not the client.
const SCREENSHOT_MAX_BYTES = 2 * 1024 * 1024;
const SCREENSHOT_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", 
} as const;
type ScreenshotType = keyof typeof SCREENSHOT_TYPES;

function decodeBase64Strict(dataBase64: string): Uint8Array {
  const compact = dataBase64.replace(/\s/g, "");
  if (!compact || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact))
    throw new Error("Screenshot data is not valid. Choose the image again.");
  let binary: string;
  try {
    binary = atob(compact);
  } catch {
    throw new Error("Screenshot data is not valid. Choose the image again.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function checkDimensions(width: number, height: number) {
  if (!width || !height || width > 8000 || height > 8000 || width * height > 25_000_000)
    throw new Error("Screenshot dimensions are too large. Use an image up to 8000 by 8000 pixels.");
}

function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  // Step 46 allowlist: only chunks an image needs to render survive.
  // Text, EXIF, ICC profiles and private or unknown chunks can all carry
  // metadata or a payload, so they are dropped whatever they call
  // themselves; a denylist of known metadata chunks missed them.
  const keep = new Set(["IHDR", "PLTE", "tRNS", "gAMA", "cHRM", "sRGB", "sBIT", "pHYs", "IDAT", "IEND"]);
  const parts: Uint8Array[] = [bytes.slice(0, 8)];
  let offset = 8;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;
  let firstChunk = true;
  while (offset + 8 <= bytes.length) {
    const length =
      ((bytes[offset] ?? 0) << 24) | ((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    const type = String.fromCharCode(bytes[offset + 4] ?? 0, bytes[offset + 5] ?? 0, bytes[offset + 6] ?? 0, bytes[offset + 7] ?? 0);
    const chunkEnd = offset + 12 + length;
    if (length < 0 || chunkEnd > bytes.length) throw new Error("Screenshot file is damaged or not a real PNG image.");
    if (firstChunk && type !== "IHDR")
      throw new Error("Screenshot file is damaged or not a real PNG image.");
    firstChunk = false;
    if (type === "IHDR") {
      if (sawIhdr || length !== 13)
        throw new Error("Screenshot file is damaged or not a real PNG image.");
      sawIhdr = true;
      const view = new DataView(bytes.buffer, bytes.byteOffset + offset + 8, 8);
      checkDimensions(view.getUint32(0), view.getUint32(4));
    }
    if (type === "IDAT") sawIdat = true;
    if (keep.has(type)) parts.push(bytes.slice(offset, chunkEnd));
    offset = chunkEnd;
    if (type === "IEND") {
      sawIend = true;
      break;
    }
  }
  // Anything after IEND is not part of the image; a polyglot payload there
  // rejects the whole upload instead of being silently carried along. A
  // header with no image data is a disguise, not a screenshot.
  if (!sawIhdr || !sawIdat || !sawIend || offset !== bytes.length)
    throw new Error("Screenshot file is damaged or not a real PNG image.");
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9)
    throw new Error("Screenshot file is damaged or not a real JPEG image.");
  const parts: Uint8Array[] = [bytes.slice(0, 2)];
  let offset = 2;
  let sawFrame = false;
  let sawScan = false;
  while (offset + 2 <= bytes.length) {
    if (bytes[offset] !== 0xff) throw new Error("Screenshot file is damaged or not a real JPEG image.");
    let marker = bytes[offset + 1] ?? 0;
    while (marker === 0xff) {
      offset++;
      marker = bytes[offset + 1] ?? 0;
    }
    if (marker === 0xd9) {
      // End of image must be the end of the file: anything after the
      // first EOI is an appended payload, not image data (Step 46).
      if (offset + 2 !== bytes.length)
        throw new Error("Screenshot file is damaged or not a real JPEG image.");
      parts.push(bytes.slice(offset, offset + 2));
      offset += 2;
      break;
    }
    if (offset + 4 > bytes.length)
      throw new Error("Screenshot file is damaged or not a real JPEG image.");
    const segmentLength = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    if (segmentLength < 2 || offset + 2 + segmentLength > bytes.length)
      throw new Error("Screenshot file is damaged or not a real JPEG image.");
    if (marker === 0xda) {
      // Start of scan: keep the header, then walk the entropy-coded data
      // marker by marker. Stuffed FF00 bytes and restart markers are
      // image data; any other marker ends the scan and resumes segment
      // parsing, so a payload hidden after an early EOI is caught by the
      // EOI rule above instead of riding along inside the scan.
      sawScan = true;
      parts.push(bytes.slice(offset, offset + 2 + segmentLength));
      let scan = offset + 2 + segmentLength;
      const scanStart = scan;
      while (scan < bytes.length) {
        if (bytes[scan] !== 0xff) {
          scan++;
          continue;
        }
        const next = bytes[scan + 1] ?? 0;
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
          scan += 2;
          continue;
        }
        if (next === 0xff) {
          scan++;
          continue;
        }
        break;
      }
      if (scan >= bytes.length)
        throw new Error("Screenshot file is damaged or not a real JPEG image.");
      parts.push(bytes.slice(scanStart, scan));
      offset = scan;
      continue;
    }
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof && segmentLength >= 7) {
      sawFrame = true;
      const height = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
      const width = ((bytes[offset + 7] ?? 0) << 8) | (bytes[offset + 8] ?? 0);
      checkDimensions(width, height);
    }
    // Step 46: every APPn segment and COM comment is dropped. EXIF and
    // XMP live in APP1, ICC profiles in APP2, Photoshop data in APP13,
    // and the rest can carry thumbnails or text; none of it is needed to
    // render the screenshot. Quantisation, Huffman, frame and restart
    // segments stay.
    const isAppSegment = marker >= 0xe0 && marker <= 0xef;
    if (!isAppSegment && marker !== 0xfe) parts.push(bytes.slice(offset, offset + 2 + segmentLength));
    offset += 2 + segmentLength;
  }
  if (!sawFrame || !sawScan || offset !== bytes.length)
    throw new Error("Screenshot file is damaged or not a real JPEG image.");
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function stripWebpMetadata(bytes: Uint8Array): Uint8Array {
  const riffSize =
    (bytes[4] ?? 0) | ((bytes[5] ?? 0) << 8) | ((bytes[6] ?? 0) << 16) | ((bytes[7] ?? 0) << 24);
  if (riffSize !== bytes.length - 8) throw new Error("Screenshot file is damaged or not a real WebP image.");
  // Step 46 allowlist, as with PNG: only image-bearing chunks survive.
  // EXIF, XMP, ICC profiles and unknown chunks are dropped whatever
  // they call themselves.
  const keep = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF"]);
  const parts: Uint8Array[] = [];
  let offset = 12;
  let sawImage = false;
  while (offset + 8 <= bytes.length) {
    const type = String.fromCharCode(bytes[offset] ?? 0, bytes[offset + 1] ?? 0, bytes[offset + 2] ?? 0, bytes[offset + 3] ?? 0);
    const length =
      (bytes[offset + 4] ?? 0) | ((bytes[offset + 5] ?? 0) << 8) | ((bytes[offset + 6] ?? 0) << 16) | ((bytes[offset + 7] ?? 0) << 24);
    const chunkEnd = offset + 8 + length + (length % 2);
    if (length < 0 || chunkEnd > bytes.length) throw new Error("Screenshot file is damaged or not a real WebP image.");
    const data = offset + 8;
    if (type === "VP8 " || type === "VP8L" || type === "ANMF") sawImage = true;
    if (type === "VP8X" && length >= 10) {
      const width = 1 + ((bytes[data + 4] ?? 0) | ((bytes[data + 5] ?? 0) << 8) | ((bytes[data + 6] ?? 0) << 16));
      const height = 1 + ((bytes[data + 7] ?? 0) | ((bytes[data + 8] ?? 0) << 8) | ((bytes[data + 9] ?? 0) << 16));
      checkDimensions(width, height);
      const chunk = bytes.slice(offset, chunkEnd);
      // Clear the EXIF/XMP/ICC feature flags so the header matches the
      // chunks kept.
      chunk[8] = (chunk[8] ?? 0) & ~0x2c;
      parts.push(chunk);
    } else if (type === "VP8L") {
      // Lossless header: signature byte, then 14 bits width-1 and
      // 14 bits height-1. A tiny file can declare a huge canvas, so the
      // dimensions are capped like every other format (Step 46).
      if (length < 5 || bytes[data] !== 0x2f)
        throw new Error("Screenshot file is damaged or not a real WebP image.");
      const bits =
        (bytes[data + 1] ?? 0) | ((bytes[data + 2] ?? 0) << 8) |
        ((bytes[data + 3] ?? 0) << 16) | ((bytes[data + 4] ?? 0) << 24);
      checkDimensions((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
      parts.push(bytes.slice(offset, chunkEnd));
    } else if (type === "VP8 ") {
      // Lossy frame header: 3 byte tag, magic 9d 01 2a, then 14 bit
      // width and height with scale bits above them.
      if (
        length < 10 ||
        bytes[data + 3] !== 0x9d || bytes[data + 4] !== 0x01 || bytes[data + 5] !== 0x2a
      )
        throw new Error("Screenshot file is damaged or not a real WebP image.");
      const width = ((bytes[data + 6] ?? 0) | ((bytes[data + 7] ?? 0) << 8)) & 0x3fff;
      const height = ((bytes[data + 8] ?? 0) | ((bytes[data + 9] ?? 0) << 8)) & 0x3fff;
      checkDimensions(width, height);
      parts.push(bytes.slice(offset, chunkEnd));
    } else if (keep.has(type)) {
      parts.push(bytes.slice(offset, chunkEnd));
    }
    offset = chunkEnd;
  }
  // A VP8X header alone is a disguise, not an image: real image data
  // (VP8, VP8L or an animation frame) must be present.
  if (!sawImage || offset !== bytes.length)
    throw new Error("Screenshot file is damaged or not a real WebP image.");
  const bodyLength = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(12 + bodyLength);
  out.set(bytes.slice(0, 12), 0);
  const newRiffSize = 4 + bodyLength;
  out[4] = newRiffSize & 0xff;
  out[5] = (newRiffSize >> 8) & 0xff;
  out[6] = (newRiffSize >> 16) & 0xff;
  out[7] = (newRiffSize >> 24) & 0xff;
  let pos = 12;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function validateScreenshot(input: { dataBase64: string; mimeType: string }): {
  bytes: Uint8Array;
  contentType: ScreenshotType;
  extension: string;
} {
  const declared = input.mimeType.trim().toLowerCase();
  if (!(declared in SCREENSHOT_TYPES))
    throw new Error("Screenshot must be a PNG, JPEG or WebP image.");
  const raw = decodeBase64Strict(input.dataBase64);
  if (raw.length === 0) throw new Error("Screenshot is empty. Choose the image again.");
  if (raw.length > SCREENSHOT_MAX_BYTES)
    throw new Error("Screenshot is too large. The limit is 2 MB; crop or compress it and try again.");
  const isPng =
    raw.length > 8 && raw[0] === 0x89 && raw[1] === 0x50 && raw[2] === 0x4e && raw[3] === 0x47 &&
    raw[4] === 0x0d && raw[5] === 0x0a && raw[6] === 0x1a && raw[7] === 0x0a;
  const isJpeg = raw.length > 3 && raw[0] === 0xff && raw[1] === 0xd8 && raw[2] === 0xff;
  const isWebp =
    raw.length > 12 &&
    String.fromCharCode(raw[0] ?? 0, raw[1] ?? 0, raw[2] ?? 0, raw[3] ?? 0) === "RIFF" &&
    String.fromCharCode(raw[8] ?? 0, raw[9] ?? 0, raw[10] ?? 0, raw[11] ?? 0) === "WEBP";
  const actual: ScreenshotType | null = isPng ? "image/png" : isJpeg ? "image/jpeg" : isWebp ? "image/webp" : null;
  if (!actual) throw new Error("That file is not a real PNG, JPEG or WebP image.");
  if (actual !== declared)
    throw new Error("Screenshot type does not match the file contents. Choose the image again.");
  const bytes =
    actual === "image/png" ? stripPngMetadata(raw) : actual === "image/jpeg" ? stripJpegMetadata(raw) : stripWebpMetadata(raw);
  return { bytes, contentType: actual, extension: SCREENSHOT_TYPES[actual] };
}

/* ---- Anti-spam and new-account protection (Step 19) -------------------
   Graduated hourly limits relax with account age and genuine visible
   activity. The owner is exempt from every limit, hold and flag here.
   Exact repeats of a member's own recent text are refused with a plain
   message; near-identical repeats and link-heavy first posts from new
   accounts are held for owner review instead of publishing instantly.
   A hold is never silent and never a deletion: the author and the owner
   see it with its reason, and only the owner approves or hides it.
   Reports never hide content by themselves, however many arrive. */

type LimitKind = "need" | "comment" | "proposal" | "feedback" | "report" | "follow" | "support";
type MemberTier = "new" | "growing" | "established" | "owner";

const TIER_LIMITS: Record<Exclude<MemberTier, "owner">, Record<LimitKind, number>> = {
  // Brand-new: account under 24 hours old, or fewer than 3 genuine visible
  // contributions (needs, comments, proposals, tester feedback).
  new: { need: 2, comment: 10, proposal: 3, feedback: 5, report: 5, follow: 20, support: 30 },
  // Growing: at least 24 hours old and at least 3 genuine contributions.
  growing: { need: 5, comment: 30, proposal: 10, feedback: 20, report: 20, follow: 60, support: 60 },
  // Established: at least 7 days old and at least 10 genuine contributions.
  established: { need: 10, comment: 60, proposal: 20, feedback: 40, report: 40, follow: 120, support: 120 },
};

const LIMIT_LABEL: Record<LimitKind, string> = {
  need: "needs",
  comment: "comments",
  proposal: "build proposals",
  feedback: "tester feedback responses",
  report: "reports",
  follow: "follows",
  support: "supports",
};

type Standing = {
  tier: MemberTier;
  accountAgeDays: number;
  genuineActivity: number;
  limits: Record<LimitKind, number> | null;
};

async function memberStanding(
  ctx: Ctx,
  me: { key: string; isOwner: boolean },
): Promise<Standing> {
  if (me.isOwner)
    return { tier: "owner", accountAgeDays: 0, genuineActivity: 0, limits: null };
  const db = ctx.db<typeof schema>();
  const [profile] = await db
    .select({ createdAt: schema.profiles.createdAt })
    .from(schema.profiles)
    .where(eq(schema.profiles.identityKey, me.key))
    .limit(1);
  const ageMs =
    profile && isValidDate(profile.createdAt)
      ? Math.max(0, Date.now() - profile.createdAt.getTime())
      : 0;
  const countOf = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const [needs, comments, proposals, feedback] = await Promise.all([
    countOf(
      db
        .select({ n: count() })
        .from(schema.needs)
        .where(
          and(
            eq(schema.needs.authorKey, me.key),
            eq(schema.needs.hidden, 0),
            isNull(schema.needs.withdrawnAt),
          ),
        ),
    ),
    // Genuine means visible to the community (Step 38): comments on a
    // moderation-hidden or withdrawn need, proposals on such a need and
    // feedback on a hidden proposal earn no standing, so farming
    // activity where nobody can see it cannot relax the limits.
    countOf(
      db
        .select({ n: count() })
        .from(schema.comments)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.comments.needId))
        .where(
          and(
            eq(schema.comments.authorKey, me.key),
            eq(schema.comments.hidden, 0),
            isNull(schema.comments.deletedAt),
            eq(schema.needs.hidden, 0),
            isNull(schema.needs.withdrawnAt),
          ),
        ),
    ),
    countOf(
      db
        .select({ n: count() })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(
          and(
            eq(schema.proposals.builderKey, me.key),
            eq(schema.proposals.hidden, 0),
            eq(schema.needs.hidden, 0),
            isNull(schema.needs.withdrawnAt),
          ),
        ),
    ),
    countOf(
      db
        .select({ n: count() })
        .from(schema.feedback)
        .innerJoin(schema.testingRequests, eq(schema.testingRequests.id, schema.feedback.testingRequestId))
        .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(
          and(
            eq(schema.feedback.authorKey, me.key),
            eq(schema.proposals.hidden, 0),
            eq(schema.needs.hidden, 0),
            isNull(schema.needs.withdrawnAt),
          ),
        ),
    ),
  ]);
  const genuineActivity = needs + comments + proposals + feedback;
  const tier: MemberTier =
    ageMs >= 7 * 24 * 60 * 60 * 1000 && genuineActivity >= 10
      ? "established"
      : ageMs >= 24 * 60 * 60 * 1000 && genuineActivity >= 3
        ? "growing"
        : "new";
  return {
    tier,
    accountAgeDays: Math.floor(ageMs / (24 * 60 * 60 * 1000)),
    genuineActivity,
    limits: TIER_LIMITS[tier],
  };
}

/* Atomic rate-limit reservation (Step 22). The allowance is consumed by
   one conditional INSERT ... SELECT statement: SQLite evaluates the count
   and writes the reservation as a single statement, so concurrent
   requests cannot both observe room and slip past the limit. For content
   kinds the condition also considers rows written before reservations
   existed (max of reservation count and recent content count), so the
   transition does not grant a second allowance. A reservation is released
   when the attempt then fails validation or loses a race, so a genuine
   member is not charged for an action that never happened. */
const LEGACY_RATE_COUNT: Partial<Record<LimitKind, string>> = {
need: "SELECT COUNT(*) FROM needs WHERE author_key = ? AND created_at >= ?",
comment: "SELECT COUNT(*) FROM comments WHERE author_key = ? AND created_at >= ?",
proposal: "SELECT COUNT(*) FROM proposals WHERE builder_key = ? AND created_at >= ?",
feedback: "SELECT COUNT(*) FROM feedback WHERE author_key = ? AND created_at >= ?",
report: "SELECT COUNT(*) FROM reports WHERE reporter_key = ? AND created_at >= ?",
};

async function reserveRateAllowance(
  ctx: Ctx,
  key: string,
  kind: string,
  limit: number,
  legacyKind?: LimitKind,
): Promise<number | null> {
  const now = Date.now();
  const since = now - 60 * 60 * 1000;
  const legacy = legacyKind ? LEGACY_RATE_COUNT[legacyKind] : undefined;
  const db = ctx.db<typeof schema>();
  // Table and column names come only from the fixed map above, never from
  // caller input; every value is a bound parameter.
  const legacyCount = legacy
    ? sql`(${sql.raw(legacy.split("?")[0] ?? "")}${key}${sql.raw(" AND created_at >= ")}${since})`
    : sql`(SELECT COUNT(*) FROM rate_events WHERE user_key = ${key} AND kind = ${kind} AND created_at >= ${since})`;
  const rows = await db.all<{ id: number }>(sql`
    INSERT INTO rate_events (user_key, kind, created_at)
    SELECT ${key}, ${kind}, ${now}
    WHERE max(
      (SELECT COUNT(*) FROM rate_events WHERE user_key = ${key} AND kind = ${kind} AND created_at >= ${since}),
      ${legacyCount}
    ) < ${limit}
    RETURNING id
  `);
  return rows[0]?.id ?? null;
}

async function releaseRateReservation(ctx: Ctx, reservationId: number | null | undefined) {
  if (!reservationId) return;
  await ctx
    .db<typeof schema>()
    .delete(schema.rateEvents)
    .where(eq(schema.rateEvents.id, reservationId))
    .catch(() => undefined);
}

async function graduatedRateLimit(
  ctx: Ctx,
  kind: LimitKind,
  me: { key: string; isOwner: boolean },
  knownStanding?: Standing,
): Promise<Standing & { reservationId: number | null }> {
  const standing = knownStanding ?? (await memberStanding(ctx, me));
  if (me.isOwner || !standing.limits) return { ...standing, reservationId: null };
  const limit = standing.limits[kind];
  const reservationId = await reserveRateAllowance(ctx, me.key, kind, limit, kind);
  if (reservationId === null)
    throw new Error(
      `Hourly limit reached: ${standing.tier} accounts can post at most ${limit} ${LIMIT_LABEL[kind]} per hour. The limit relaxes as your account ages and your genuine activity grows. Please wait before posting more.`,
    );
  return { ...standing, reservationId };
}

/* Repeat comparison folds the disguises a copy-paste spammer actually
   uses (Step 38): zero-width characters, Cyrillic and Greek homoglyphs,
   accents, fullwidth letters, and traditional Chinese characters folded
   to simplified, so the same words in another costume still meet. */
const HOMOGLYPHS: Record<string, string> = {
  а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i", ј: "j",
  ѕ: "s", һ: "h", ԁ: "d", ɡ: "g", α: "a", ο: "o", ρ: "p", τ: "t", υ: "u",
  χ: "x", ω: "w", κ: "k", ν: "v", Α: "a", Β: "b", Ε: "e", Η: "h", Ι: "i",
  Κ: "k", Μ: "m", Ν: "n", Ο: "o", Ρ: "p", Τ: "t", Χ: "x", Ζ: "z",
  А: "a", В: "b", Е: "e", К: "k", М: "m", Н: "h", О: "o", Р: "p", С: "c",
  Т: "t", Х: "x", І: "i", Ј: "j", Ѕ: "s", Һ: "h",
};
const TRADITIONAL_TO_SIMPLIFIED: Record<string, string> = {
  區: "区", 員: "员", 無: "无", 斷: "断", 項: "项", 麼: "么", 這: "这", 裡: "里",
  們: "们", 個: "个", 為: "为", 與: "与", 對: "对", 時: "时", 間: "间", 還: "还",
  進: "进", 過: "过", 現: "现", 實: "实", 應: "应", 該: "该", 讓: "让", 給: "给",
  從: "从", 來: "来", 後: "后", 開: "开", 關: "关", 發: "发", 佈: "布", 點: "点",
  擊: "击", 鏈: "链", 結: "结", 網: "网", 頁: "页", 賺: "赚", 錢: "钱", 幣: "币",
  領: "领", 獎: "奖", 勵: "励", 參: "参", 會: "会", 帳: "账", 號: "号", 碼: "码",
  驗: "验", 證: "证", 錄: "录", 買: "买", 賣: "卖", 價: "价", 優: "优", 動: "动",
  聯: "联", 繫: "系", 訊: "讯", 廣: "广", 薦: "荐", 穩: "稳", 風: "风", 險: "险",
  團: "团", 隊: "队", 問: "问", 題: "题", 決: "决", 測: "测", 試: "试", 饋: "馈", 刪: "删", 隱: "隐", 舉: "举", 報: "报", 處: "处", 違: "违", 規: "规",
  則: "则", 賬: "账", 戶: "户", 鎖: "锁", 週: "周", 曆: "历", 態: "态", 維: "维", 護: "护", 淹: "淹", 沒: "没", 樣: "样", 裏: "里", 複: "复",
  終: "终", 誰: "谁", 說: "说", 話: "话", 語: "语", 認: "认", 識: "识", 讀: "读",
  寫: "写", 聽: "听", 見: "见", 視: "视", 覺: "觉", 觀: "观", 覽: "览", 訂: "订",
  閱: "阅", 郵: "邮", 傳: "传", 輸: "输", 達: "达", 選: "选", 擇: "择",
  運: "运", 載: "载", 軟: "软", 硬: "硬", 盤: "盘", 機: "机", 器: "器", 電: "电",
  腦: "脑", 顯: "显", 示: "示", 圖: "图", 像: "像", 聲: "声", 音: "音", 頻: "频", 檔: "档", 案: "案", 資: "资", 料: "料", 庫: "库", 數: "数", 據: "据",
  計: "计", 算: "算", 設: "设", 閉: "闭", 啟: "启", 靜: "静", 變: "变", 化: "化", 更: "更", 新: "新", 舊: "旧",
  歷: "历", 史: "史", 記: "记", 憶: "忆", 懷: "怀", 念: "念", 忘: "忘",
  陳: "陈", 強: "强", 張: "张", 劉: "刘", 楊: "杨", 黃: "黄", 吳: "吴", 鄭: "郑",
  謝: "谢", 韓: "韩", 馮: "冯", 於: "于", 蕭: "萧", 鄧: "邓", 許: "许", 呂: "吕",
  蘇: "苏", 盧: "卢", 蔣: "蒋", 賈: "贾", 葉: "叶", 閻: "阎", 鍾: "钟", 範: "范",
  譚: "谭", 鄒: "邹", 陸: "陆", 顧: "顾", 龍: "龙", 萬: "万", 湯: "汤", 賀: "贺",
  詞: "词", 鑰: "钥",
  賴: "赖", 龔: "龚", 羅: "罗", 梁: "梁", 宋: "宋", 林: "林", 徐: "徐", 孫: "孙",
  胡: "胡", 朱: "朱", 高: "高", 何: "何", 郭: "郭", 馬: "马", 周: "周", 王: "王",
  李: "李", 趙: "赵",
};
function foldRepeatChars(text: string): string {
  let folded = "";
  for (const ch of text)
    folded += HOMOGLYPHS[ch] ?? TRADITIONAL_TO_SIMPLIFIED[ch] ?? ch;
  return folded;
}

function normalizeForRepeat(text: string): string {
  return foldRepeatChars(
    text
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\u200b-\u200d\ufeff\u00ad]/g, ""),
  )
    .toLowerCase()
    .replace(/(?:https?:\/\/|hxxps?:\/\/|www\.)\S+/g, " link ")
    .replace(new RegExp(`\\b[a-z0-9][a-z0-9-]*\\.(?:${LINK_TLDS})\\b(?:\\/\\S*)?`, "g"), " link ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* Near means the same words, not merely the same topic: Jaccard at 0.85,
   or one text almost wholly contained in the other (the original plus a
   filler sentence scored under the old Jaccard bar and published). */
function repeatSimilarity(a: string, b: string): number {
  const setA = new Set(tokenize(a));
  const setB = new Set(tokenize(b));
  if (setA.size < 8 || setB.size < 8) return 0;
  let shared = 0;
  for (const token of setA) if (setB.has(token)) shared++;
  const jaccard = shared / (setA.size + setB.size - shared);
  const containment = shared / Math.min(setA.size, setB.size);
  return containment >= 0.92 && shared >= 12 ? Math.max(jaccard, 0.85) : jaccard;
}

type RepeatVerdict = "ok" | "exact" | "near";

/* Compares against the member's own recent posts of the same kind only
   (last 20, last 7 days). Other people's similar problems are the duplicate
   suggestion system's job, never a spam signal here. */
async function checkOwnRepeat(
  ctx: Ctx,
  kind: "need" | "comment" | "proposal" | "feedback",
  me: { key: string; isOwner: boolean },
  text: string,
  opts: { excludeId?: number; beforeId?: number } = {},
): Promise<RepeatVerdict> {
  if (me.isOwner) return "ok";
  const normalized = normalizeForRepeat(text);
  // Exactness is judged on the token sequence, so punctuation, spacing,
  // case, accents and Chinese punctuation cannot disguise a copy, while
  // word order still matters. Short courtesies ("Thank you, this
  // helps!") are exempt: repeating thanks on two needs is not spam, and
  // the hourly limit still bounds short-post flooding.
  const sequence = tokenize(normalized).join(" ");
  if (tokenize(normalized).length < 6 && normalized.length < 30) return "ok";
  const db = ctx.db<typeof schema>();
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const recent: string[] =
    kind === "need"
      ? (
          await db
            .select({ title: schema.needs.title, description: schema.needs.description })
            .from(schema.needs)
            .where(and(eq(schema.needs.authorKey, me.key), gte(schema.needs.createdAt, since), opts.excludeId ? ne(schema.needs.id, opts.excludeId) : undefined, opts.beforeId ? lt(schema.needs.id, opts.beforeId) : undefined))
            .orderBy(desc(schema.needs.id))
            .limit(20)
        ).map((r) => `${r.title} ${r.description}`)
      : kind === "comment"
        ? (
            await db
              .select({ content: schema.comments.content })
              .from(schema.comments)
              .where(
                and(
                  eq(schema.comments.authorKey, me.key),
                  gte(schema.comments.createdAt, since),
                  isNull(schema.comments.deletedAt),
                  opts.excludeId ? ne(schema.comments.id, opts.excludeId) : undefined, opts.beforeId ? lt(schema.comments.id, opts.beforeId) : undefined,
                ),
              )
              .orderBy(desc(schema.comments.id))
              .limit(20)
          ).map((r) => r.content)
        : kind === "proposal"
          ? (
              await db
                .select({ title: schema.proposals.title, solution: schema.proposals.solution })
                .from(schema.proposals)
                .where(and(eq(schema.proposals.builderKey, me.key), gte(schema.proposals.createdAt, since), opts.excludeId ? ne(schema.proposals.id, opts.excludeId) : undefined, opts.beforeId ? lt(schema.proposals.id, opts.beforeId) : undefined))
                .orderBy(desc(schema.proposals.id))
                .limit(20)
            ).map((r) => `${r.title} ${r.solution}`)
          : (
              await db
                .select({
                  whatWorked: schema.feedback.whatWorked,
                  whatFailed: schema.feedback.whatFailed,
                  improvements: schema.feedback.improvements,
                })
                .from(schema.feedback)
                .where(and(eq(schema.feedback.authorKey, me.key), gte(schema.feedback.createdAt, since), opts.excludeId ? ne(schema.feedback.id, opts.excludeId) : undefined, opts.beforeId ? lt(schema.feedback.id, opts.beforeId) : undefined))
                .orderBy(desc(schema.feedback.id))
                .limit(20)
            ).map((r) => `${r.whatWorked} ${r.whatFailed} ${r.improvements}`);
  let near = false;
  for (const prior of recent) {
    const priorNormalized = normalizeForRepeat(prior);
    if (tokenize(priorNormalized).join(" ") === sequence) return "exact";
    if (repeatSimilarity(normalized, priorNormalized) >= 0.85) near = true;
  }
  return near ? "near" : "ok";
}

const EXACT_REPEAT_MESSAGE =
  "You already posted this exact text recently. Repeating the same post does not help it reach more people; edit the original or write what is genuinely new.";
const NEAR_REPEAT_FEEDBACK_MESSAGE =
  "This feedback is almost identical to feedback you submitted recently. Please write what was specific to this test instead of repeating the earlier text.";
const NEAR_REPEAT_EDIT_MESSAGE =
  "This edit makes the post almost identical to another post you made recently. Write what is genuinely new instead of repeating the earlier text.";
const LINK_HEAVY_EDIT_MESSAGE =
  "This edit adds several links to a new account post. Keep it to the problem itself, or wait until your account has more genuine activity.";

/* Edit paths obey the same anti-spam rules as publishing (Step 38):
   publishing clean and then editing in link spam or a copy of another
   own post was a free bypass. The edit is refused with a plain reason
   and the original stays untouched; removing links from a held post
   stays allowed, because only an increase past the link bar is refused. */
async function checkEditSpam(
  ctx: Ctx,
  kind: "need" | "comment" | "proposal" | "feedback",
  me: { key: string; isOwner: boolean },
  selfId: number,
  repeatText: string,
  linkText: string,
  oldLinkText: string,
) {
  if (me.isOwner) return;
  const repeat = await checkOwnRepeat(ctx, kind, me, repeatText, { excludeId: selfId });
  if (repeat === "exact") throw new Error(EXACT_REPEAT_MESSAGE);
  if (repeat === "near")
    throw new Error(kind === "feedback" ? NEAR_REPEAT_FEEDBACK_MESSAGE : NEAR_REPEAT_EDIT_MESSAGE);
  const standing = await memberStanding(ctx, me);
  const newLinks = countLinks(linkText);
  if (standing.tier === "new" && newLinks >= 2 && newLinks > countLinks(oldLinkText))
    throw new Error(LINK_HEAVY_EDIT_MESSAGE);
}

type HoldReason =
  | "link_heavy_first_post"
  | "near_identical_repeat"
  | "support_burst"
  | "follow_burst"
  | "report_burst"
  | "mass_reports";

/* Content holds hide the item until the owner decides. Risk flags
   (bursts, mass reports) hold nothing back and must never be treated as
   a hold: approving a flag only dismisses it, and a flag on
   moderation-hidden content neither labels it held nor restores it. */
const HOLD_REASONS = ["link_heavy_first_post", "near_identical_repeat"] as const;
const FLAG_REASONS = ["support_burst", "follow_burst", "report_burst", "mass_reports"] as const;

/* Decides whether a new need, comment or proposal is held for owner review.
   Only new-tier accounts are held for links (2 or more links across the
   text and link fields); near-identical repeats are held at every tier.
   Returns the reason and a plain detail, or null to publish instantly. */
function holdDecision(
  standing: Standing,
  repeat: RepeatVerdict,
  linkCount: number,
): { reason: HoldReason; detail: string } | null {
  if (standing.tier === "owner") return null;
  if (repeat === "near")
    return {
    reason: "near_identical_repeat",
    detail: "Almost identical to a post this member made in the last 7 days.",
    };
  if (standing.tier === "new" && linkCount >= 2)
    return {
      reason: "link_heavy_first_post",
      detail: `New account post carrying ${linkCount} links.`,
    };
  return null;
}

async function createHold(
  ctx: Ctx,
  targetType: "need" | "comment" | "proposal" | "account",
  targetId: number | null,
  authorKey: string,
  reason: HoldReason,
  detail: string,
) {
  await ctx.db<typeof schema>().insert(schema.moderationHolds).values({
    targetType,
    targetId,
    authorKey,
    reason,
    detail,
  });
}

/* Risk flags (bursts, mass reports) hold nothing back and punish nobody:
   they put one explained item in the owner's risk queue, at most one
   pending flag per member, reason and target at a time. */
async function flagRisk(
  ctx: Ctx,
  targetType: "need" | "comment" | "proposal" | "account",
  targetId: number | null,
  authorKey: string,
  reason: HoldReason,
  detail: string,
) {
  const db = ctx.db<typeof schema>();
  // At most one pending flag per member, reason and target, however old
  // it is (Step 38): the old one-hour dedupe window let a second burst
  // pile a duplicate into the owner's queue while the first still
  // waited. The check-then-insert race is closed after the insert: if
  // an earlier pending flag exists, the newer duplicate removes itself,
  // so concurrent bursts still leave exactly one.
  const pendingFlag = () =>
    db
      .select({ id: schema.moderationHolds.id })
      .from(schema.moderationHolds)
      .where(
        and(
          eq(schema.moderationHolds.authorKey, authorKey),
          eq(schema.moderationHolds.reason, reason),
          eq(schema.moderationHolds.status, "pending"),
          targetId === null
            ? isNull(schema.moderationHolds.targetId)
            : eq(schema.moderationHolds.targetId, targetId),
        ),
      )
      .orderBy(asc(schema.moderationHolds.id))
      .limit(1);
  const [existing] = await pendingFlag();
  if (existing) return;
  const [inserted] = await db
    .insert(schema.moderationHolds)
    .values({ targetType, targetId, authorKey, reason, detail })
    .returning({ id: schema.moderationHolds.id });
  if (!inserted) return;
  const [earliest] = await pendingFlag();
  if (earliest && earliest.id < inserted.id)
    await db
      .delete(schema.moderationHolds)
      .where(eq(schema.moderationHolds.id, inserted.id))
      .catch(() => undefined);
}

async function pendingHoldFor(
  ctx: Ctx,
  targetType: "need" | "comment" | "proposal",
  targetId: number,
) {
  const [hold] = await ctx
    .db<typeof schema>()
    .select()
    .from(schema.moderationHolds)
    .where(
      and(
        eq(schema.moderationHolds.targetType, targetType),
        eq(schema.moderationHolds.targetId, targetId),
        eq(schema.moderationHolds.status, "pending"),
        inArray(schema.moderationHolds.reason, [...HOLD_REASONS]),
      ),
    )
    .orderBy(desc(schema.moderationHolds.id))
    .limit(1);
  return hold ?? null;
}

async function resolvePendingHolds(
  ctx: Ctx,
  targetType: "need" | "comment" | "proposal",
  targetId: number,
  status: "approved" | "hidden" | "dismissed",
  resolvedBy: string,
  reasons?: readonly HoldReason[],
): Promise<number> {
  const resolved = await ctx
    .db<typeof schema>()
    .update(schema.moderationHolds)
    .set({ status, resolvedAt: new Date(), resolvedBy })
    .where(
      and(
        eq(schema.moderationHolds.targetType, targetType),
        eq(schema.moderationHolds.targetId, targetId),
        eq(schema.moderationHolds.status, "pending"),
        reasons ? inArray(schema.moderationHolds.reason, [...reasons]) : undefined,
      ),
    )
    .returning({ id: schema.moderationHolds.id });
  return resolved.length;
}

/* Support and follow bursts: 15 or more in 10 minutes puts one explained
   flag in the risk queue. The hourly graduated limit is the only hard stop;
   the flag itself changes nothing for the member. */
async function checkBurst(
  ctx: Ctx,
  kind: "support" | "follow",
  me: { key: string; isOwner: boolean },
) {
  if (me.isOwner) return;
  const since = new Date(Date.now() - 10 * 60 * 1000);
  const [row] = await ctx
    .db<typeof schema>()
    .select({ n: count() })
    .from(schema.rateEvents)
    .where(
      and(
        eq(schema.rateEvents.userKey, me.key),
        eq(schema.rateEvents.kind, kind),
        gte(schema.rateEvents.createdAt, since),
      ),
    );
  const n = row?.n ?? 0;
  if (n >= 15)
    await flagRisk(
      ctx,
      "account",
      null,
      me.key,
      kind === "support" ? "support_burst" : "follow_burst",
      `${n} ${kind === "support" ? "supports" : "follows"} in 10 minutes.`,
    );
}

async function recomputeNeedStatus(ctx: Ctx, needId: number) {
  const db = ctx.db<typeof schema>();
  const [need] = await db
    .select({ withdrawnAt: schema.needs.withdrawnAt })
    .from(schema.needs)
    .where(eq(schema.needs.id, needId))
    .limit(1);
  // A withdrawn need is terminal: proposal moderation must not rewrite its
  // status or timestamps after the author withdrew it.
  if (!need || need.withdrawnAt) return;
  const rows = await db
    .select({ status: schema.proposals.status })
    .from(schema.proposals)
    .where(and(eq(schema.proposals.needId, needId), eq(schema.proposals.hidden, 0)))
    .groupBy(schema.proposals.status);
  const statuses = new Set(rows.map((r) => r.status));
  const status = statuses.has("completed")
    ? "solved"
    : statuses.has("testing")
      ? "testing"
      : statuses.has("accepted") || statuses.has("in_progress")
        ? "building"
        : "open";
  await db
    .update(schema.needs)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(schema.needs.id, needId), isNull(schema.needs.withdrawnAt)));
}

// Moderation-hidden content is read-only for everyone but the owner: a builder
// must not keep adding milestones, progress, testing or status changes to a
// proposal (or a proposal on a need) that moderation has removed.
async function requireProposalWritable(
  ctx: Ctx,
  proposal: { id: number; needId: number; hidden: number },
  me: { isOwner: boolean },
) {
  const [need] = await ctx
    .db<typeof schema>()
    .select({ hidden: schema.needs.hidden, withdrawnAt: schema.needs.withdrawnAt })
    .from(schema.needs)
    .where(eq(schema.needs.id, proposal.needId))
    .limit(1);
  if (need?.withdrawnAt)
    throw new Error("This need was withdrawn by its author, so its build work is closed.");
  if (me.isOwner) return;
  if (proposal.hidden) {
    if (await pendingHoldFor(ctx, "proposal", proposal.id))
      throw new Error(
        "This proposal is held for owner review and is not public yet. Build work opens if the owner approves it.",
      );
    throw new Error("This proposal was removed by moderation.");
  }
  if (!need || need.hidden) throw new Error("This proposal was removed by moderation.");
}

// A completed or cancelled proposal is a closed record (Step 35): its
// milestones and progress freeze with it. The owner reopening a completed
// proposal into testing, or reviving a cancelled one into submitted, is
// what opens work again. Completion evidence itself can still be
// corrected on a completed record, which resets verification.
function requireProposalWorkOpen(proposal: { status: string }) {
  if (proposal.status === "completed" || proposal.status === "cancelled")
    throw new Error(
      `This proposal is ${proposal.status}, so its workspace is a closed record and milestones and progress can no longer change.`,
    );
}

async function addTimeline(
  ctx: Ctx,
  needId: number,
  proposalId: number | null,
  eventType: string,
  description: string,
  actorKey: string,
  evidenceUrl: string | null = null,
): Promise<number | null> {
  const db = ctx.db<typeof schema>();
  const values = { needId, proposalId, eventType, description, actorKey, evidenceUrl };
  // The partial unique index makes a first-support history event once-only
  // even when two tabs support at the same moment.
  const inserted =
    eventType === "community_support"
      ? await db.insert(schema.timelineEvents).values(values).onConflictDoNothing().returning({ id: schema.timelineEvents.id })
      : await db.insert(schema.timelineEvents).values(values).returning({ id: schema.timelineEvents.id });
  return inserted[0]?.id ?? null;
}

/* History visibility (Step 40). A need's timeline is public, but events
   tied to a moderation-hidden or still-held proposal carry that proposal's
   title, milestone names and progress words in their descriptions, so
   they are withheld from everyone except the proposal's builder and the
   platform owner until the proposal is public again. An event pointing at
   a proposal that does not belong to this need (damaged or orphaned) is
   likewise owner-only. Need-level events stay public, including generic
   moderation events that carry no hidden content. */
function timelineVisibility(needId: number, me: { key: string; isOwner: boolean }) {
  if (me.isOwner) return eq(schema.timelineEvents.needId, needId);
  return and(
    eq(schema.timelineEvents.needId, needId),
    or(
      isNull(schema.timelineEvents.proposalId),
      sql`EXISTS (SELECT 1 FROM proposals p WHERE p.id = ${schema.timelineEvents.proposalId} AND p.need_id = ${needId} AND (p.hidden = 0 OR p.builder_key = ${me.key}))`,
    ),
  );
}

/* A stored link is untrusted at read time (Step 46): only a public
   http or https URL may reach the screen, an export or a completion
   check as a link, so a damaged javascript:, data: or private value
   renders as no link instead of a click target, on every surface, not
   only in history. The stored row itself is never rewritten. */
function safeStoredUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    return cleanUrl(raw, "Evidence URL");
  } catch {
    return null;
  }
}

const timelineEventShape = z.object({
  id: z.number(),
  eventType: z.string(),
  description: z.string(),
  actorName: z.string(),
  actorPublicId: z.string().nullable(),
  evidenceUrl: z.string().nullable(),
  createdAt: z.string(),
});

async function mapTimelineRows(
  ctx: Ctx,
  rows: (typeof schema.timelineEvents.$inferSelect)[],
  me: { key: string; fallbackName: string },
) {
  const people = await profileInfoMap(ctx, rows.map((t) => t.actorKey));
  return rows.map((t) => ({
    id: t.id,
    eventType: t.eventType,
    description: t.description,
    actorName: publicDisplayName(
      people.get(t.actorKey)?.displayName,
      t.actorKey === me.key ? me.fallbackName : "Community member",
    ),
    actorPublicId: people.get(t.actorKey)?.publicId ?? null,
    evidenceUrl: safeStoredUrl(t.evidenceUrl),
    createdAt: safeIso(t.createdAt),
  }));
}

/* Discussion comment shape and mapping, shared by the need page window
   and the earlier-comments pager (Step 61) so both apply exactly the
   same visibility, tombstone and hold rules. */
const commentShape = z.object({
  id: z.number(),
  authorName: z.string(),
  authorPublicId: z.string().nullable(),
  content: z.string(),
  isMine: z.boolean(),
  editedAt: z.string().nullable(),
  deleted: z.boolean(),
  held: z.boolean(),
  holdReason: z.string().nullable(),
  createdAt: z.string(),
});

function commentVisibilityFor(needId: number, me: { key: string; isOwner: boolean }) {
  return me.isOwner
    ? eq(schema.comments.needId, needId)
    : and(
        eq(schema.comments.needId, needId),
        or(eq(schema.comments.hidden, 0), eq(schema.comments.authorKey, me.key)),
      );
}

async function mapCommentRows(
  ctx: Ctx,
  rows: (typeof schema.comments.$inferSelect)[],
  me: { key: string; fallbackName: string },
  people?: Map<string, { displayName: string; publicId: string | null }>,
) {
  const db = ctx.db<typeof schema>();
  const holdRows = rows.length
    ? await db
        .select({ targetId: schema.moderationHolds.targetId, reason: schema.moderationHolds.reason })
        .from(schema.moderationHolds)
        .where(
          and(
            eq(schema.moderationHolds.targetType, "comment"),
            inArray(schema.moderationHolds.targetId, rows.map((c) => c.id)),
            eq(schema.moderationHolds.status, "pending"),
            inArray(schema.moderationHolds.reason, [...HOLD_REASONS]),
          ),
        )
        .limit(rows.length)
    : [];
  const holdByComment = new Map(holdRows.map((r) => [r.targetId, r.reason]));
  const info = people ?? (await profileInfoMap(ctx, rows.map((c) => c.authorKey)));
  const personName = (key: string) =>
    publicDisplayName(info.get(key)?.displayName, key === me.key ? me.fallbackName : "Community member");
  return rows.map((c) => ({
    id: c.id,
    // A deleted comment's tombstone does not identify its author.
    authorName: c.deletedAt ? "" : personName(c.authorKey),
    authorPublicId: c.deletedAt ? null : (info.get(c.authorKey)?.publicId ?? null),
    // Deleted content was scrubbed at deletion time; the empty string
    // here is belt and braces so a tombstone can never carry words.
    content: c.deletedAt ? "" : c.content,
    isMine: c.authorKey === me.key,
    editedAt: c.editedAt ? safeIso(c.editedAt) : null,
    deleted: c.deletedAt !== null,
    held: holdByComment.has(c.id),
    holdReason: holdByComment.get(c.id) ?? null,
    createdAt: safeIso(c.createdAt),
  }));
}

// --- Follow and notifications ---------------------------------------------
// The need author, active followers and (for proposal activity) the builder
// are notified in-app. The actor never notifies themselves, suspended
// members receive nothing new, and an identical unread alert from the last
// hour resurfaces with a fresh timestamp instead of stacking or staying
// buried. Nothing is created for
// moderation-hidden needs or proposals, and listing re-checks visibility so
// content hidden later stops showing through old notifications.
type NotificationType =
  | "comment"
  | "proposal"
  | "proposal_status"
  | "milestone"
  | "progress"
  | "testing"
  | "feedback"
  | "need_edited"
  | "need_withdrawn"
  | "proposal_edited"
  | "testing_match";

const RATE_EVENT_LIMITS = {
  follow: 120,
  follow_remove: 120,
  support: 120,
  milestone_add: 30,
  milestone_toggle: 60,
  progress: 30,
  testing: 10,
  proposal_status: 30,
  mark_read: 240,
  need_edit: 20,
  need_withdraw: 5,
  comment_edit: 30,
  feedback_edit: 30,
  comment_delete: 30,
  proposal_edit: 20,
  availability_update: 30,
  profile_update: 30,
  testing_manage: 30,
  owner_export: 10,
  member_export: 10,
  owner_export_continue: 1000,
  member_export_continue: 1000,
} as const;
type RateEventKind = keyof typeof RATE_EVENT_LIMITS;

/** Consumes one allowance atomically and returns the reservation id.
 *  Callers release it when the action then fails validation or loses a
 *  race; recordRateEvent is retained as a no-op for call sites that used
 *  to record after success, because the reservation is already the record. */
async function checkRateEvent(ctx: Ctx, kind: RateEventKind, key: string): Promise<number> {
  const reservationId = await reserveRateAllowance(ctx, key, kind, RATE_EVENT_LIMITS[kind]);
  if (reservationId === null)
    throw new Error("Rate limit reached for this hour. Please wait before doing more.");
  return reservationId;
}

async function recordRateEvent(_ctx: Ctx, _kind: RateEventKind, _key: string) {
  // The atomic reservation in checkRateEvent is the rate record.
}

function previewText(text: string, maxChars: number): string {
  const chars = Array.from(text);
  return chars.length <= maxChars ? text : `${chars.slice(0, Math.max(0, maxChars - 1)).join("")}…`;
}

async function notifyNeedActivity(
  ctx: Ctx,
  opts: {
    needId: number;
    proposalId: number | null;
    type: NotificationType;
    sourceId: number | null;
    actorKey: string;
    body: string;
    // Extra people this event concerns beyond author, followers and the
    // linked builder: supporters and proposal builders for edits/withdrawal.
    extraRecipients?: string[];
    // Deterministic source-event key. Retrying the same originating action
    // cannot create a second copy for the same recipient.
    dedupeKey?: string;
    // Withdrawal itself must still notify after the need is withdrawn.
    allowWithdrawn?: boolean;
  },
) {
  const db = ctx.db<typeof schema>();
  const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, opts.needId)).limit(1);
  if (!need || need.hidden) return;
  if (need.withdrawnAt && !opts.allowWithdrawn) return;
  let builderKey: string | null = null;
  if (opts.proposalId !== null) {
    const [proposal] = await db
      .select()
      .from(schema.proposals)
      .where(eq(schema.proposals.id, opts.proposalId))
      .limit(1);
    if (!proposal || proposal.hidden) return;
    builderKey = proposal.builderKey;
  }
  const followerRows: { userKey: string }[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await db
      .select({ userKey: schema.follows.userKey })
      .from(schema.follows)
      .where(and(eq(schema.follows.needId, opts.needId), eq(schema.follows.active, 1)))
      .orderBy(asc(schema.follows.id))
      .limit(1000)
      .offset(offset);
    followerRows.push(...page);
    if (page.length < 1000) break;
  }
  const recipients = new Set<string>([
    need.authorKey,
    ...followerRows.map((r) => r.userKey),
    ...(opts.extraRecipients ?? []),
  ]);
  if (builderKey) recipients.add(builderKey);
  recipients.delete(opts.actorKey);
  recipients.delete("anonymous");
  if (recipients.size === 0) return;
  const body = previewText(opts.body, 300);
  // Suspended members receive no new alerts, matching matched tester
  // alerts: suspension stops posting, and an unread badge they cannot act
  // on must not keep growing. They can still clear old alerts and unfollow.
  // Burst coalescing: an identical unread alert (same actor, kind, record
  // and wording) from the last hour already says everything this event
  // would say, so flipping a milestone, re-editing a need or bouncing a
  // proposal status cannot stack copies on one member. A different wording
  // or a read alert never coalesces, and distinct comments or progress
  // updates carry distinct sources and wording, so they still alert.
  // Step 55: coalescing must not bury the repeat. On a burst day the
  // identical alert can sit 180 places down the unread list, so the
  // member never sees that the milestone completed again. The newest
  // identical unread alert per recipient is resurfaced with a fresh
  // timestamp instead of stacking: same row, same badge count, back at
  // the top of the list. Suspended recipients are not resurfaced either,
  // because the event happened while they receive nothing new.
  const coalesceSince = new Date(Date.now() - 60 * 60 * 1000);
  const suspendedKeys = new Set<string>();
  const identicalByRecipient = new Map<string, number>();
  for (const part of chunks([...recipients])) {
    const [suspendedRows, identicalUnread] = await Promise.all([
      db
        .select({ identityKey: schema.suspensions.identityKey })
        .from(schema.suspensions)
        .where(inArray(schema.suspensions.identityKey, part)),
      opts.type === "need_withdrawn"
        ? Promise.resolve([] as { id: number; recipientKey: string }[])
        : db
            .select({ id: schema.notifications.id, recipientKey: schema.notifications.recipientKey })
            .from(schema.notifications)
            .where(
              and(
                inArray(schema.notifications.recipientKey, part),
                eq(schema.notifications.actorKey, opts.actorKey),
                eq(schema.notifications.type, opts.type),
                eq(schema.notifications.needId, opts.needId),
                opts.proposalId === null
                  ? isNull(schema.notifications.proposalId)
                  : eq(schema.notifications.proposalId, opts.proposalId),
                opts.sourceId === null
                  ? isNull(schema.notifications.sourceId)
                  : eq(schema.notifications.sourceId, opts.sourceId),
                eq(schema.notifications.body, body),
                isNull(schema.notifications.readAt),
                gte(schema.notifications.createdAt, coalesceSince),
              ),
            ),
    ]);
    for (const r of suspendedRows) {
      recipients.delete(r.identityKey);
      suspendedKeys.add(r.identityKey);
    }
    for (const r of identicalUnread) {
      recipients.delete(r.recipientKey);
      const prior = identicalByRecipient.get(r.recipientKey);
      if (prior === undefined || r.id > prior) identicalByRecipient.set(r.recipientKey, r.id);
    }
  }
  const resurfaceIds = [...identicalByRecipient.entries()]
    .filter(([recipientKey]) => !suspendedKeys.has(recipientKey))
    .map(([, id]) => id);
  for (let i = 0; i < resurfaceIds.length; i += 200) {
    await db
      .update(schema.notifications)
      .set({ createdAt: new Date() })
      .where(
        and(
          inArray(schema.notifications.id, resurfaceIds.slice(i, i + 200)),
          isNull(schema.notifications.readAt),
        ),
      );
  }
  if (recipients.size === 0) return;
  const rows = [...recipients].map((recipientKey) => ({
    recipientKey,
    actorKey: opts.actorKey,
    needId: opts.needId,
    proposalId: opts.proposalId,
    type: opts.type,
    sourceId: opts.sourceId,
    dedupeKey: opts.dedupeKey ?? null,
    body,
  }));
  // Chunked inserts keep one popular need from building a single huge write.
  for (let i = 0; i < rows.length; i += 200) {
    await db.insert(schema.notifications).values(rows.slice(i, i + 200)).onConflictDoNothing();
  }
}

/** In-app alert to opted-in testers whose chosen categories match this
 *  need's category, when a testing request opens or reopens. Opt-out is
 *  respected at send time (open to test off, or no matching category, means
 *  no alert), suspended members are excluded, the builder and actor never
 *  alert themselves, nobody who already received the plain testing alert
 *  for this request gets a second one, and a partial unique index makes
 *  one matched alert per tester per request a database fact. In-app only:
 *  nothing is emailed or pushed. */
async function notifyMatchedTesters(
  ctx: Ctx,
  opts: {
    need: NeedRow;
    proposal: ProposalRow;
    request: TestingRow;
    actorKey: string;
  },
) {
  const db = ctx.db<typeof schema>();
  if (opts.need.hidden || opts.need.withdrawnAt || opts.proposal.hidden) return;
  const candidates: (typeof schema.profiles.$inferSelect)[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await db
      .select()
      .from(schema.profiles)
      .where(eq(schema.profiles.openToTest, 1))
      .orderBy(asc(schema.profiles.identityKey))
      .limit(1000)
      .offset(offset);
    candidates.push(...page);
    if (page.length < 1000) break;
  }
  const matched = candidates.filter(
    (p) =>
      p.identityKey !== opts.actorKey &&
      p.identityKey !== opts.proposal.builderKey &&
      parseDirectoryCategories(p.directoryCategories).includes(opts.need.category),
  );
  if (matched.length === 0) return;
  const keys = matched.map((p) => p.identityKey);
  const excluded = new Set<string>();
  for (const part of chunks(keys)) {
    const [suspendedRows, alreadyRows] = await Promise.all([
      db
        .select({ identityKey: schema.suspensions.identityKey })
        .from(schema.suspensions)
        .where(inArray(schema.suspensions.identityKey, part)),
      db
        .select({ recipientKey: schema.notifications.recipientKey })
        .from(schema.notifications)
        .where(
          and(
            eq(schema.notifications.sourceId, opts.request.id),
            inArray(schema.notifications.type, ["testing", "testing_match"]),
            inArray(schema.notifications.recipientKey, part),
          ),
        ),
    ]);
    for (const r of suspendedRows) excluded.add(r.identityKey);
    for (const r of alreadyRows) excluded.add(r.recipientKey);
  }
  const recipients = keys.filter((k) => !excluded.has(k));
  if (recipients.length === 0) return;
  const state = testingState(opts.request);
  const deadlinePart = state.deadlineAt
    ? ` Feedback deadline: ${safeIso(state.deadlineAt)}.`
    : "";
  const targetPart = opts.request.testerTarget
    ? ` The builder is looking for ${opts.request.testerTarget} tester ${opts.request.testerTarget === 1 ? "response" : "responses"}.`
    : "";
  const body = (
    `Testing opened for ${opts.request.productName} in ${opts.need.category}, a category you chose for testing alerts.${deadlinePart}${targetPart} ` +
    "You received this in-app alert because Open to test is on in your Profile; turn it off there to stop future matched testing alerts."
  );
  const rows = recipients.map((recipientKey) => ({
    recipientKey,
    actorKey: opts.actorKey,
    needId: opts.need.id,
    proposalId: opts.proposal.id,
    type: "testing_match" as const,
    sourceId: opts.request.id,
    dedupeKey: `testing-match:${opts.request.id}`,
    body,
  }));
  for (let i = 0; i < rows.length; i += 200) {
    await db.insert(schema.notifications).values(rows.slice(i, i + 200)).onConflictDoNothing();
  }
}

/** After a need's category changes (author edit or owner reassignment),
 *  testers who opted into the new category are matched to its already-open
 *  testing requests (Step 36). The per-request deduplication in
 *  notifyMatchedTesters keeps it to one alert per tester per request, so
 *  recategorizing back and forth never stacks copies, and opting out
 *  before the change means no alert. */
async function notifyMatchedTestersForNeed(
  ctx: Ctx,
  need: NeedRow,
  actorKey: string,
) {
  if (need.hidden || need.withdrawnAt) return;
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({ request: schema.testingRequests, proposal: schema.proposals })
    .from(schema.testingRequests)
    .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
    .where(
      and(
        eq(schema.proposals.needId, need.id),
        eq(schema.proposals.hidden, 0),
        ne(schema.proposals.status, "completed"),
        ne(schema.proposals.status, "cancelled"),
        openTestingCondition(),
      ),
    )
    .orderBy(asc(schema.testingRequests.id))
    .limit(50);
  for (const row of rows)
    await notifyMatchedTesters(ctx, { need, proposal: row.proposal, request: row.request, actorKey });
}

// Visibility rule shared by the notification list and the unread badge: a
// notification is only visible while its need (and proposal or comment, when
// linked) is visible. The owner reviewing moderation still sees their own.
function notificationVisibility(me: { key: string; isOwner: boolean }) {
  if (me.isOwner) return [];
  return [
    eq(schema.needs.hidden, 0),
    // After withdrawal only the withdrawal notice itself stays visible to
    // supporters and followers; earlier activity on the need is withheld,
    // while the author keeps seeing their own need's notifications.
    or(
      isNull(schema.needs.withdrawnAt),
      eq(schema.notifications.type, "need_withdrawn"),
      eq(schema.needs.authorKey, me.key),
    ),
    or(isNull(schema.notifications.proposalId), eq(schema.proposals.hidden, 0)),
    or(
      ne(schema.notifications.type, "comment"),
      and(eq(schema.comments.hidden, 0), isNull(schema.comments.deletedAt)),
    ),
  ];
}

async function countUnreadNotifications(ctx: Ctx, me: { key: string; isOwner: boolean }, snapshot?: number): Promise<number> {
  const [row] = await ctx
    .db<typeof schema>()
    .select({ n: count() })
    .from(schema.notifications)
    .innerJoin(schema.needs, eq(schema.needs.id, schema.notifications.needId))
    .leftJoin(schema.proposals, eq(schema.proposals.id, schema.notifications.proposalId))
    .leftJoin(
      schema.comments,
      and(eq(schema.comments.id, schema.notifications.sourceId), eq(schema.notifications.type, "comment")),
    )
    .where(
      and(
        eq(schema.notifications.recipientKey, me.key),
        isNull(schema.notifications.readAt),
        snapshot ? lte(schema.notifications.id, snapshot) : undefined,
        ...notificationVisibility(me),
      ),
    );
  return row?.n ?? 0;
}

type NeedRow = typeof schema.needs.$inferSelect;

async function summarizeNeeds(ctx: Ctx, rows: NeedRow[]) {
  if (rows.length === 0) return [];
  const db = ctx.db<typeof schema>();
  const me = identity(ctx);
  const ids = rows.map((n) => n.id);
  const [authorProfiles, supportCounts, authorSupportRows, commentCounts, proposalCounts, mySupports, followCounts, myFollows, holdRows] = await Promise.all([
    profileInfoMap(ctx, rows.map((n) => n.authorKey)),
    db
      .select({ needId: schema.supports.needId, n: count() })
      .from(schema.supports)
      .where(inArray(schema.supports.needId, ids))
      .groupBy(schema.supports.needId),
    // Legacy self-supports only: new ones are refused in toggleSupport.
    db
      .select({ needId: schema.supports.needId })
      .from(schema.supports)
      .innerJoin(schema.needs, eq(schema.needs.id, schema.supports.needId))
      .where(and(inArray(schema.supports.needId, ids), eq(schema.supports.userKey, schema.needs.authorKey)))
      .limit(ids.length),
    db
      .select({ needId: schema.comments.needId, n: count() })
      .from(schema.comments)
      .where(
        and(
          inArray(schema.comments.needId, ids),
          eq(schema.comments.hidden, 0),
          isNull(schema.comments.deletedAt),
        ),
      )
      .groupBy(schema.comments.needId),
    db
      .select({ needId: schema.proposals.needId, n: count() })
      .from(schema.proposals)
      .where(and(inArray(schema.proposals.needId, ids), eq(schema.proposals.hidden, 0)))
      .groupBy(schema.proposals.needId),
    me.key === "anonymous"
      ? Promise.resolve([] as { needId: number }[])
      : db
          .select({ needId: schema.supports.needId })
          .from(schema.supports)
          .where(and(inArray(schema.supports.needId, ids), eq(schema.supports.userKey, me.key))),
    db
      .select({ needId: schema.follows.needId, n: count() })
      .from(schema.follows)
      .where(and(inArray(schema.follows.needId, ids), eq(schema.follows.active, 1)))
      .groupBy(schema.follows.needId),
    me.key === "anonymous"
      ? Promise.resolve([] as { needId: number }[])
      : db
          .select({ needId: schema.follows.needId })
          .from(schema.follows)
          .where(
            and(inArray(schema.follows.needId, ids), eq(schema.follows.userKey, me.key), eq(schema.follows.active, 1)),
          ),
    db
      .select({ targetId: schema.moderationHolds.targetId, reason: schema.moderationHolds.reason })
      .from(schema.moderationHolds)
      .where(
        and(
          eq(schema.moderationHolds.targetType, "need"),
          inArray(schema.moderationHolds.targetId, ids),
          eq(schema.moderationHolds.status, "pending"),
          inArray(schema.moderationHolds.reason, [...HOLD_REASONS]),
        ),
      )
      .limit(ids.length),
  ]);
  const holdByNeed = new Map(holdRows.map((r) => [r.targetId, r.reason]));
  const toMap = (list: { needId: number; n: number }[]) => new Map(list.map((r) => [r.needId, r.n]));
  const supporters = toMap(supportCounts);
  const authorSupported = new Set(authorSupportRows.map((r) => r.needId));
  const comments = toMap(commentCounts);
  const proposals = toMap(proposalCounts);
  const mine = new Set(mySupports.map((r) => r.needId));
  const followers = toMap(followCounts);
  const following = new Set(myFollows.map((r) => r.needId));
  // A moderation-hidden or withdrawn need's screenshot is withheld from
  // everyone except the owner reviewing it and, for a withdrawn need, its
  // author; public lists never carry such rows at all.
  const screenshotUrls = new Map<number, string>();
  await Promise.all(
    rows
      .filter(
        (n) =>
          n.screenshotBlobKey &&
          ((!n.hidden && !n.withdrawnAt) || me.isOwner || (n.withdrawnAt && n.authorKey === me.key)),
      )
      .map(async (n) => {
        try {
          screenshotUrls.set(n.id, await ctx.blobs.getUrl(n.screenshotBlobKey as string));
        } catch {
          // A missing blob renders as no screenshot, never as a broken page.
        }
      }),
  );
  return rows.map((n) => ({
    id: n.id,
    code: `NEED-${String(n.id).padStart(4, "0")}`,
    title: n.title,
    description: n.description,
    category: n.category,
    status: n.status,
    authorName: publicDisplayName(
      authorProfiles.get(n.authorKey)?.displayName,
      n.authorKey === me.key ? me.fallbackName : "Community member",
    ),
    authorPublicId: authorProfiles.get(n.authorKey)?.publicId ?? null,
    supporterCount: supporters.get(n.id) ?? 0,
    authorSupported: authorSupported.has(n.id),
    commentCount: comments.get(n.id) ?? 0,
    proposalCount: proposals.get(n.id) ?? 0,
    supportedByMe: mine.has(n.id),
    followerCount: followers.get(n.id) ?? 0,
    followedByMe: following.has(n.id),
    featured: n.featured === 1,
    screenshotUrl: screenshotUrls.get(n.id) ?? null,
    duplicateOfId: n.duplicateOfId,
    duplicateOfCode: n.duplicateOfId ? `NEED-${String(n.duplicateOfId).padStart(4, "0")}` : null,
    isMine: n.authorKey === me.key,
    editedAt: n.editedAt ? safeIso(n.editedAt) : null,
    withdrawn: n.withdrawnAt !== null,
    hidden: n.hidden === 1,
    held: holdByNeed.has(n.id) && (me.isOwner || n.authorKey === me.key),
    holdReason:
      holdByNeed.has(n.id) && (me.isOwner || n.authorKey === me.key)
        ? (holdByNeed.get(n.id) ?? null)
        : null,
    createdAt: safeIso(n.createdAt),
  }));
}

type ProposalRow = typeof schema.proposals.$inferSelect;

async function summarizeProposals(
  ctx: Ctx,
  rows: ProposalRow[],
  includeHiddenNeed = false,
  includeWithdrawnNeed = false,
) {
  if (rows.length === 0) return [];
  const db = ctx.db<typeof schema>();
  const me = identity(ctx);
  const needIds = [...new Set(rows.map((p) => p.needId))];
  const [builderProfiles, needs, proposalHoldRows] = await Promise.all([
    profileInfoMap(ctx, rows.map((p) => p.builderKey)),
    db.select().from(schema.needs).where(inArray(schema.needs.id, needIds)).limit(needIds.length),
    db
      .select({ targetId: schema.moderationHolds.targetId, reason: schema.moderationHolds.reason })
      .from(schema.moderationHolds)
      .where(
        and(
          eq(schema.moderationHolds.targetType, "proposal"),
          inArray(schema.moderationHolds.targetId, rows.map((p) => p.id)),
          eq(schema.moderationHolds.status, "pending"),
          inArray(schema.moderationHolds.reason, [...HOLD_REASONS]),
        ),
      )
      .limit(rows.length),
  ]);
  const needById = new Map(needs.map((n) => [n.id, n]));
  const holdByProposal = new Map(proposalHoldRows.map((r) => [r.targetId, r.reason]));
  const proposalIds = rows.map((p) => p.id);
  const [milestoneCountRows, progressCountRows] = await Promise.all([
    db
      .select({
        proposalId: schema.milestones.proposalId,
        total: count(),
        done: sql<number>`sum(case when ${schema.milestones.done} = 1 then 1 else 0 end)`,
      })
      .from(schema.milestones)
      .where(inArray(schema.milestones.proposalId, proposalIds))
      .groupBy(schema.milestones.proposalId),
    db
      .select({
        proposalId: schema.progressUpdates.proposalId,
        n: count(),
        lastAt: sql<number | null>`max(${schema.progressUpdates.createdAt})`,
      })
      .from(schema.progressUpdates)
      .where(inArray(schema.progressUpdates.proposalId, proposalIds))
      .groupBy(schema.progressUpdates.proposalId),
  ]);
  const milestoneCounts = new Map(milestoneCountRows.map((r) => [r.proposalId, r]));
  const progressCounts = new Map(progressCountRows.map((r) => [r.proposalId, r]));
  return rows
    .filter((p) => {
      const need = needById.get(p.needId);
      if (!need) return false;
      if (need.hidden && !includeHiddenNeed && !me.isOwner) return false;
      // A withdrawn need's proposals leave public lists; the builder, the
      // need author and the owner can still reach the workspace record.
      if (
        need.withdrawnAt &&
        !includeWithdrawnNeed &&
        !me.isOwner &&
        p.builderKey !== me.key &&
        need.authorKey !== me.key
      )
        return false;
      if (p.hidden && !me.isOwner && p.builderKey !== me.key) return false;
      return true;
    })
    .map((p) => {
      const need = needById.get(p.needId);
      const progress = progressCounts.get(p.id);
      const lastProgressMs =
        progress?.lastAt !== null && progress?.lastAt !== undefined && Number.isFinite(progress.lastAt)
          ? progress.lastAt
          : null;
      const referenceMs = lastProgressMs ?? (isValidDate(p.createdAt) ? p.createdAt.getTime() : null);
      const daysSinceProgress =
        referenceMs === null ? 0 : Math.max(0, Math.floor((Date.now() - referenceMs) / (24 * 60 * 60 * 1000)));
      const active = p.status === "accepted" || p.status === "in_progress" || p.status === "testing";
      return {
        id: p.id,
        needId: p.needId,
        needCode: `NEED-${String(p.needId).padStart(4, "0")}`,
        needTitle: need?.title ?? "",
        title: p.title,
        solution: p.solution,
        builderName: publicDisplayName(
          builderProfiles.get(p.builderKey)?.displayName,
          p.builderKey === me.key ? me.fallbackName : "Community member",
        ),
        builderPublicId: builderProfiles.get(p.builderKey)?.publicId ?? null,
        status: p.status,
        demoUrl: safeStoredUrl(p.demoUrl),
        repoUrl: safeStoredUrl(p.repoUrl),
        // The badge belongs to completed evidence only; a legacy verified
        // flag on an unfinished proposal never renders.
        verified: p.verified === 1 && p.status === "completed",
        hidden: p.hidden === 1,
        held: holdByProposal.has(p.id) && (me.isOwner || p.builderKey === me.key),
        holdReason:
          holdByProposal.has(p.id) && (me.isOwner || p.builderKey === me.key)
            ? (holdByProposal.get(p.id) ?? null)
            : null,
        canManage: p.builderKey === me.key || me.isOwner,
        isMine: p.builderKey === me.key,
        editedAt: p.editedAt ? safeIso(p.editedAt) : null,
        needWithdrawn: need?.withdrawnAt != null,
        createdAt: safeIso(p.createdAt),
        milestonesDone: milestoneCounts.get(p.id)?.done ?? 0,
        milestonesTotal: milestoneCounts.get(p.id)?.total ?? 0,
        progressCount: progress?.n ?? 0,
        lastProgressAt: lastProgressMs === null ? null : safeIsoOrNull(new Date(lastProgressMs)),
        daysSinceProgress,
        stale: active && referenceMs !== null && daysSinceProgress >= 14,
      };
    });
}

async function summarizeTesting(ctx: Ctx, rows: TestingRow[], includeOwnRecord = false) {
  if (rows.length === 0) return [];
  const db = ctx.db<typeof schema>();
  const me = identity(ctx);
  const proposalIds = [...new Set(rows.map((t) => t.proposalId))];
  const proposals = await db
    .select()
    .from(schema.proposals)
    .where(inArray(schema.proposals.id, proposalIds))
    .limit(proposalIds.length);
  const proposalById = new Map(proposals.map((p) => [p.id, p]));
  const needIds = [...new Set(proposals.map((p) => p.needId))];
  const needs = needIds.length
    ? await db.select().from(schema.needs).where(inArray(schema.needs.id, needIds)).limit(needIds.length)
    : ([] as NeedRow[]);
  const needById = new Map(needs.map((n) => [n.id, n]));
  // Hidden or withdrawn content contributes no testing card and no summary
  // on public surfaces, matching the Testing Center and comparison rules.
  // The one exception (Step 36) is the workspace record itself: a builder
  // or owner who can already open a hidden proposal workspace sees its
  // testing and feedback together there, instead of a feedback list with
  // no request or summary beside it. Public lists never pass the flag.
  const visible = rows.filter((t) => {
    const proposal = proposalById.get(t.proposalId);
    const need = proposal ? needById.get(proposal.needId) : undefined;
    if (!proposal || !need) return false;
    if (!proposal.hidden && !need.hidden && !need.withdrawnAt) return true;
    if (!includeOwnRecord) return false;
    if (me.isOwner) return true;
    if (proposal.hidden) return proposal.builderKey === me.key && !need.hidden;
    if (need.hidden) return false;
    return proposal.builderKey === me.key || need.authorKey === me.key;
  });
  const summaries = await feedbackSummariesFor(
    ctx,
    visible.map((t) => t.id),
    new Map(visible.map((t) => [t.id, t.testerTarget])),
  );
  const now = new Date();
  return visible.map((t) => {
    const proposal = proposalById.get(t.proposalId) as ProposalRow;
    const need = needById.get(proposal.needId) as NeedRow;
    const state = testingState(t, now, proposal.status);
    const summary = summaries.get(t.id) ?? finalizeSummary(emptyRawSummary(), t.testerTarget);
    const targetRemaining =
      t.testerTarget === null ? null : Math.max(0, t.testerTarget - summary.total);
    return {
      id: t.id,
      proposalId: t.proposalId,
      needId: need.id,
      needCode: `NEED-${String(need.id).padStart(4, "0")}`,
      needTitle: need.title,
      category: need.category,
      productName: t.productName,
      whatToTest: t.whatToTest,
      whoCanTest: t.whoCanTest,
      instructions: t.instructions,
      limitations: t.limitations,
      demoUrl: safeStoredUrl(t.demoUrl) ?? "",
      deadline: safeIsoOrNull(state.deadlineAt),
      status: state.status,
      expired: state.expired,
      closingSoon: state.closingSoon,
      closedReason: state.closedReason,
      closedAt: t.closedAt ? safeIso(t.closedAt) : state.expired && state.deadlineAt ? safeIso(state.deadlineAt) : null,
      testerTarget: t.testerTarget,
      targetRemaining,
      needsMoreTesters: state.open && targetRemaining !== null && targetRemaining > 0,
      targetReached: t.testerTarget !== null && summary.total >= t.testerTarget,
      canManage: proposal.builderKey === me.key || me.isOwner,
      viewerIsBuilder: proposal.builderKey === me.key,
      feedbackCount: summary.total,
      summary,
      createdAt: safeIso(t.createdAt),
    };
  });
}

/* ---- Search, duplicate detection and trending (Step 12) ----------------
   All three are computed on the server from real stored text and real
   activity rows only. Nothing here invents a match, a count or activity. */

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "to", "of", "for", "in", "on", "is", "are", "was", "were", "be", "been",
  "with", "that", "this", "it", "its", "we", "i", "you", "they", "he", "she", "my", "our", "your", "their",
  "as", "at", "by", "from", "not", "no", "do", "does", "can", "cannot", "cant", "when", "what", "how",
  "need", "needs", "needed", "want", "wants", "would", "should", "there", "here", "into", "after", "before",
]);

const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function hasCjk(text: string): boolean {
  return CJK_CHAR.test(text);
}

/** Lowercase, strip accents, split into word/number tokens. Punctuation,
 *  SQL wildcards and quotes simply disappear, so a search string can never
 *  act as a pattern or injection: it is only ever compared as plain tokens.
 *  CJK text has no spaces, so a CJK run becomes overlapping bigrams: a
 *  shorter Chinese query inside a longer stored phrase then matches, and
 *  mixed English and Chinese text keeps both token systems. */
const ASCII_ONLY = /^[\x00-\x7F]*$/;
function tokenize(text: string): string[] {
  // Step 43 fast path, exact for ASCII text: NFKD decomposition and
  // diacritic stripping change no ASCII character, ASCII letters and
  // digits are the only letter/number characters present, and no CJK
  // run can occur, so lowercasing and splitting on non-alphanumerics
  // yields the identical token list without normalize or per-character
  // script tests. Any non-ASCII character takes the full path below.
  if (ASCII_ONLY.test(text))
    return text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 0);
  const raw = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0);
  const tokens: string[] = [];
  for (const word of raw) {
    let run = "";
    let runCjk: boolean | null = null;
    const flush = () => {
      if (!run) return;
      if (!runCjk) {
        tokens.push(run);
      } else {
        const chars = Array.from(run);
        if (chars.length === 1) tokens.push(run);
        else for (let i = 0; i < chars.length - 1; i++) tokens.push(`${chars[i]}${chars[i + 1]}`);
      }
      run = "";
      runCjk = null;
    };
    for (const ch of word) {
      const cjk = CJK_CHAR.test(ch);
      if (run && cjk !== runCjk) flush();
      run += ch;
      runCjk = cjk;
    }
    flush();
  }
  return tokens;
}

function contentTokens(text: string): string[] {
  // Two-character CJK bigrams are real words; the length rule exists only
  // to drop short Latin fragments.
  return tokenize(text).filter((w) => (w.length > 2 || hasCjk(w)) && !STOPWORDS.has(w));
}

/* Token search for People skills and the solution library (Step 31).
   The old whole-phrase substring match failed whenever word order or
   punctuation differed ("typescript react" never found "React,
   TypeScript") and whenever accents differed ("jose" never found
   "José"). Each query token must now appear in at least one searched
   field, in any order, with Latin accents folded through a GLOB
   character class. Tokens come from tokenize(), so wildcards, quotes
   and GLOB specials in the typed text can never act as a pattern. */
const ACCENT_CLASSES: Record<string, string> = {
  a: "aàáâãäåāăą", e: "eèéêëēĕėęě", i: "iìíîïĩīĭįı", o: "oòóôõöøōŏő",
  u: "uùúûüũūŭůűų", y: "yýÿŷ", n: "nñńň", c: "cçćĉċč", s: "sśŝşš",
  z: "zźżž", l: "lĺļľł", r: "rŕř", g: "gĝğġģ", d: "dďđ", t: "tţťŧ",
};
function foldedGlobPattern(token: string): string {
  let pattern = "*";
  for (const ch of token) {
    const cls = ACCENT_CLASSES[ch];
    pattern += cls ? `[${cls}${cls.toUpperCase()}]` : ch;
  }
  return `${pattern}*`;
}
function tokenSearchTokens(q: string): string[] {
  return [...new Set(tokenize(q))]
    .filter((t) => (t.length >= 2 || hasCjk(t)) && !STOPWORDS.has(t))
    .slice(0, 8);
}
function tokenSearchCondition(columns: unknown[], tokens: string[]) {
  const perToken = tokens.map((token) => {
    const pattern = foldedGlobPattern(token);
    const fields = columns.map((column) => sql`lower(${column}) GLOB ${pattern}`);
    return sql`(${sql.join(fields, sql` OR `)})`;
  });
  return sql`(${sql.join(perToken, sql` AND `)})`;
}

/** Light suffix stripping so "updates", "updated" and "update" meet. */
function stem(word: string): string {
  if (hasCjk(word)) return word;
  let w = word;
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith("es")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

/** Bounded Levenshtein: returns the distance, or limit+1 as soon as the
 *  words are provably further apart than the limit. */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prevPrev: number[] | null = null;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
      // Step 53: a swapped pair of neighbouring letters is one typo, not
      // two. Plain Levenshtein counted "serach" and "phnoe" as two edits,
      // so a swapped-letter keyword on its own matched nobody at all.
      if (prevPrev && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, (prevPrev[j - 2] ?? 0) + 1);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > limit) return limit + 1;
    prevPrev = prev;
    prev = cur;
  }
  return prev[b.length] ?? limit + 1;
}

/** How well one query token matches one stored token, 0..1.
 *  Exact 1, same stem 0.9, prefix 0.8, one typo in a word of 6+ letters
 *  0.65, one typo in a word of 4 or 5 letters 0.45, two typos in a word
 *  of 8+ letters 0.5. Short words must match exactly or by stem, so typo
 *  tolerance never turns "cat" into "car". Step 53 measured the old flat
 *  0.65 letting a 4-letter typo neighbour in a title ("mode" matching
 *  "code" and "mark") outrank an exact word in a description ("dark");
 *  a short word has many one-typo neighbours, so it is weaker evidence. */
function tokenMatch(query: string, stored: string): number {
  if (query === stored) return 1;
  if (hasCjk(query) || hasCjk(stored)) {
    // A one-character CJK query may sit inside a stored bigram. Anything
    // looser would invent matches between different Chinese words.
    return Array.from(query).length === 1 && stored.includes(query) ? 0.8 : 0;
  }
  if (stem(query) === stem(stored)) return 0.9;
  if (
    query.length >= 4 &&
    stored.length >= 4 &&
    Math.abs(query.length - stored.length) <= 3 &&
    (stored.startsWith(query) || query.startsWith(stored))
  )
    return 0.8;
  if (query.length >= 8 && editDistance(query, stored, 2) <= 2) return 0.5;
  if (query.length >= 4 && editDistance(query, stored, 1) <= 1)
    return query.length >= 6 ? 0.65 : 0.45;
  return 0;
}

type NeedTextFields = {
  title: string;
  description: string;
  whyItMatters: string;
  whoExperiences: string;
  successDefinition: string;
  category: string;
};

const CATEGORY_SEARCH_ALIASES: Record<string, string> = {
  "Developer Tools": "开发者工具 开发工具",
  "User Experience": "用户体验 使用体验",
  "Circuit Ecosystem": "电路生态系统 电路生态",
  "Data and Analytics": "数据与分析 数据分析",
  Community: "社区",
  "Security and Reliability": "安全与可靠性 安全可靠",
  Education: "教育 学习",
  Other: "其他",
};

/* Step 53 core-term expansion. The platform is bilingual, but member
   words stay exact, so an English search could never surface the
   Chinese need about the same problem and a Chinese search could never
   surface the English one: on the 84-need labelled corpus that held
   Chinese-query recall to 0.583 and mixed-query recall to 0.625. A
   bounded dictionary of platform core terms now expands each query
   token to its other-language counterpart at quality 0.6, so the
   same-language need still ranks first and the sibling follows. This
   is not translation: a term outside the dictionary does not cross
   languages, and Documentation says so. Keys are stems for English
   and two-character pieces for Chinese, matching how tokens arrive. */
const SEARCH_SYNONYM_PAIRS: [string, string][] = [
  ["wallet", "钱包"], ["recovery", "恢复"], ["recover", "恢复"],
  ["login", "登录"], ["password", "密码"], ["account", "账户"],
  ["notification", "通知"], ["alert", "提醒"], ["reminder", "提醒"],
  ["quiet", "免打"], ["mute", "打扰"], ["night", "夜间"],
  ["circuit", "电路"], ["diagram", "路图"], ["zoom", "放大"],
  ["search", "搜索"], ["duplicate", "重复"], ["feedback", "反馈"],
  ["test", "测试"], ["tester", "测试"], ["rating", "评分"],
  ["device", "设备"], ["export", "导出"], ["backup", "备份"],
  ["data", "数据"], ["spam", "垃圾"], ["comment", "评论"],
  ["moderation", "处理"], ["queue", "队列"], ["report", "举报"],
  ["proposal", "方案"], ["builder", "构建"], ["build", "构建"],
  ["milestone", "里程"], ["deadline", "截止"], ["date", "日期"],
  ["screenshot", "截图"], ["phone", "手机"], ["mobile", "手机"],
  ["beginner", "新手"], ["onboarding", "入门"], ["guide", "指南"],
  ["translation", "翻译"], ["chinese", "中文"], ["english", "英文"],
  ["language", "语言"], ["category", "类别"], ["status", "状态"],
  ["member", "成员"], ["user", "用户"], ["need", "需求"],
  ["problem", "问题"], ["solution", "方案"], ["community", "社区"],
  ["security", "安全"], ["education", "教育"], ["developer", "开发"],
  ["analytics", "分析"], ["summary", "汇总"], ["dashboard", "汇总"], ["comparison", "对比"],
  ["compare", "对比"], ["setting", "设置"], ["title", "标题"],
  ["button", "按钮"], ["navigation", "导航"], ["keyboard", "键盘"],
  ["text", "文字"], ["theme", "主题"], ["draft", "草稿"],
  ["offline", "离线"], ["connection", "连接"], ["network", "网络"],
  ["upload", "上传"], ["download", "下载"], ["import", "导入"],
  ["chart", "图表"], ["statistics", "统计"], ["hidden", "隐藏"],
  ["link", "链接"], ["avatar", "头像"], ["reputation", "信誉"],
  ["ranking", "排名"], ["follow", "关注"], ["directory", "目录"],
  ["skill", "技能"], ["history", "历史"], ["version", "版本"],
  ["performance", "性能"], ["loading", "加载"], ["simulator", "模拟"],
  ["tutorial", "教程"], ["template", "模板"], ["calendar", "日历"],
  ["checklist", "清单"], ["workspace", "工作"], ["task", "任务"],
  ["progress", "进度"], ["target", "目标"], ["bug", "错误"],
  ["evidence", "证据"], ["demo", "演示"], ["first", "第一"],
  ["find", "寻找"], ["time", "时间"], ["limit", "限制"],
  ["seed", "助记"], ["phrase", "记词"], ["lost", "丢失"], ["project", "项目"],
  ["limitation", "限制"], ["timeline", "时间"], ["hour", "时间"],
  // A few same-language synonyms members actually type.
  ["mode", "theme"], ["crash", "freeze"], ["big", "huge"],
  ["broken", "dead"], ["signin", "login"],
];
const SEARCH_SYNONYMS = new Map<string, string[]>();
for (const [a, b] of SEARCH_SYNONYM_PAIRS) {
  for (const [from, to] of [[a, b], [b, a]] as const) {
    const list = SEARCH_SYNONYMS.get(from) ?? [];
    if (!list.includes(to)) list.push(to);
    SEARCH_SYNONYMS.set(from, list);
  }
}
function searchSynonyms(token: string): string[] {
  const direct = SEARCH_SYNONYMS.get(token) ?? [];
  const stemmed = hasCjk(token) ? [] : (SEARCH_SYNONYMS.get(stem(token)) ?? []);
  return [...new Set([...direct, ...stemmed])].filter((s) => s !== token).slice(0, 3);
}

/* Step 53 natural-question query words. A typed question carries words
   that name no problem ("why", "where", "me", "them") and Chinese
   question pieces built from grammatical characters (怎么, 么办, 了助).
   Counting them as required search terms made real Chinese questions
   match nobody: the half-of-terms bar demanded matches for pieces no
   need contains. These are dropped from the query only; stored text
   and the index are untouched, so a need that literally contains the
   word is still findable by its content words. */
const QUESTION_STOPWORDS = new Set([
  "why", "where", "who", "whom", "whose", "which", "me", "him", "her",
  "us", "them", "please", "thanks", "anyone", "somebody", "someone",
  "something", "anything", "get", "got", "keep", "keeps", "still",
  "tell", "use", "used", "using", "make", "made", "see", "look", "looking",
]);
const CJK_QUESTION_CHARS = new Set([..."的了是我你他她它们这那吗呢吧怎幺么谁哪什"]);
function isQuestionToken(token: string): boolean {
  if (QUESTION_STOPWORDS.has(token)) return true;
  if (!hasCjk(token)) return false;
  return Array.from(token).some((ch) => CJK_QUESTION_CHARS.has(ch));
}

type DraftFields = NeedTextFields;

/** Weighted token map for duplicate comparison: title words count most,
 *  then the description, then the supporting problem fields. */
function draftTokenWeights(fields: DraftFields): Map<string, number> {
  const weights = new Map<string, number>();
  const add = (text: string, weight: number) => {
    for (const w of new Set(contentTokens(text))) {
      const key = stem(w);
      weights.set(key, Math.max(weights.get(key) ?? 0, weight));
    }
  };
  add(fields.title, 3);
  add(fields.description, 2);
  add(fields.whyItMatters, 1.5);
  add(fields.whoExperiences, 1);
  add(fields.successDefinition, 1);
  return weights;
}

/* Inverted search index (Step 22). Every need's tokens are stored once
   with their best search and similarity weights. Search expands the query
   against the indexed vocabulary (exact, stem, prefix and bounded typo
   matches), then SQL aggregates only needs that actually contain a matched
   term: relevance is exact over all matches, with no 5,000-candidate
   ceiling and no full-text scan of unrelated needs. Similar-need lookup
   ranks candidates by indexed overlap in SQL and exact-scores at most
   250 of them. The index is derived data: visibility, category and
   status are always rechecked against the needs table, and a missing or
   stale index row is rebuilt from the stored need before searching. */
type IndexTerm = { term: string; stem: string; termLength: number; searchWeight: number; similarWeight: number };

// Step 43: stems repeat across needs (the same vocabulary), so cache
// them instead of re-stemming every occurrence during a bulk rebuild.
// The cache is exact (stem is a pure function) and bounded: it clears
// rather than growing without limit in a long-lived worker.
const stemCache = new Map<string, string>();
function stemCached(term: string): string {
  let cached = stemCache.get(term);
  if (cached === undefined) {
    if (stemCache.size >= 50_000) stemCache.clear();
    cached = stem(term);
    stemCache.set(term, cached);
  }
  return cached;
}

function needIndexTerms(need: NeedRow): IndexTerm[] {
  const byTerm = new Map<string, IndexTerm>();
  const add = (text: string, searchWeight: number, similarWeight: number) => {
    // Step 43: tokenize each field once. The similarity pass previously
    // re-tokenized the same text through contentTokens; filtering the
    // one token list by the same content rule gives identical terms.
    const tokens = new Set(tokenize(text));
    for (const term of tokens) {
      const existing = byTerm.get(term);
      if (existing) existing.searchWeight = Math.max(existing.searchWeight, searchWeight);
      else
        byTerm.set(term, {
          term,
          stem: stemCached(term),
          termLength: Array.from(term).length,
          searchWeight,
          similarWeight: 0,
        });
    }
    if (similarWeight > 0) {
      for (const term of tokens) {
        if (!(term.length > 2 || hasCjk(term)) || STOPWORDS.has(term)) continue;
        const existing = byTerm.get(term);
        if (existing) existing.similarWeight = Math.max(existing.similarWeight, similarWeight);
      }
    }
  };
  add(need.title, 10, 3);
  add(`${need.category} ${CATEGORY_SEARCH_ALIASES[need.category] ?? ""}`, 6, 0);
  add(need.description, 4, 2);
  add(need.whyItMatters, 3, 1.5);
  add(need.whoExperiences, 3, 1);
  add(need.successDefinition, 3, 1);
  return [...byTerm.values()];
}

/** Batch statements applying stem document-frequency deltas. Increments
 *  upsert; decrements only touch existing rows and never go below zero,
 *  so a stem counted before this table existed cannot go negative. */
function stemDfStatements(
  db: ReturnType<Ctx["db"]>,
  deltas: Map<string, number>,
): BatchItem<"sqlite">[] {
  const statements: BatchItem<"sqlite">[] = [];
  const increments = [...deltas.entries()].filter(([, delta]) => delta > 0);
  for (const part of chunks(increments, 500))
    statements.push(
      db
        .insert(schema.needSearchStemDf)
        .values(part.map(([stem, delta]) => ({ stem, docCount: delta })))
        .onConflictDoUpdate({
          target: schema.needSearchStemDf.stem,
          set: { docCount: sql`need_search_stem_df.doc_count + excluded.doc_count` },
        }),
    );
  const decrementsByAmount = new Map<number, string[]>();
  for (const [stem, delta] of deltas) {
    if (delta >= 0) continue;
    const list = decrementsByAmount.get(-delta) ?? [];
    list.push(stem);
    decrementsByAmount.set(-delta, list);
  }
  for (const [amount, stems] of decrementsByAmount)
    for (const part of chunks(stems, 500))
      statements.push(
        db
          .update(schema.needSearchStemDf)
          .set({ docCount: sql`max(0, need_search_stem_df.doc_count - ${amount})` })
          .where(inArray(schema.needSearchStemDf.stem, part)),
      );
  return statements;
}

async function indexNeed(ctx: Ctx, need: NeedRow) {
  const db = ctx.db<typeof schema>();
  const terms = needIndexTerms(need);
  const oldStemRows = await db
    .select({ stem: schema.needSearchTerms.stem })
    .from(schema.needSearchTerms)
    .where(and(eq(schema.needSearchTerms.needId, need.id), gt(schema.needSearchTerms.similarWeight, 0)))
    .groupBy(schema.needSearchTerms.stem);
  const oldStems = new Set(oldStemRows.map((row) => row.stem));
  const newStems = new Set(terms.filter((term) => term.similarWeight > 0).map((term) => term.stem));
  const dfDeltas = new Map<string, number>();
  for (const stem of newStems) if (!oldStems.has(stem)) dfDeltas.set(stem, 1);
  for (const stem of oldStems) if (!newStems.has(stem)) dfDeltas.set(stem, -1);
  const stemWeights = new Map<string, number>();
  for (const term of terms)
    if (term.similarWeight > 0)
      stemWeights.set(term.stem, Math.max(stemWeights.get(term.stem) ?? 0, term.similarWeight));
  const similarNormSq = [...stemWeights.values()].reduce((sum, w) => sum + w * w, 0);
  const statements: BatchItem<"sqlite">[] = [
    db.delete(schema.needSearchTerms).where(eq(schema.needSearchTerms.needId, need.id)),
  ];
  for (const part of chunks(terms, 200))
    statements.push(
      db.insert(schema.needSearchTerms).values(
        part.map((term) => ({
          needId: need.id,
          term: term.term,
          stem: term.stem,
          termLength: term.termLength,
          searchWeight: term.searchWeight,
          similarWeight: term.similarWeight,
        })),
      )
        // Two first loads can rebuild the same need at once; identical
        // term rows must not turn that race into a 500.
        .onConflictDoNothing(),
    );
  for (const part of chunks(terms, 200))
    statements.push(
      db
        .insert(schema.needSearchVocab)
        .values(part.map((term) => ({ term: term.term, stem: term.stem, termLength: term.termLength })))
        .onConflictDoNothing(),
    );
  statements.push(
    db
      .insert(schema.needSearchIndexState)
      .values({
        needId: need.id,
        // An impossible stored updatedAt cannot be copied into the index
        // state (the driver refuses NaN); the epoch sentinel plus the
        // range guard in ensureNeedSearchIndex keeps the terms indexed
        // without rebuilding this row on every search.
        indexedUpdatedAt: isValidDate(need.updatedAt) ? need.updatedAt : new Date(0),
        similarNormSq,
      })
      .onConflictDoUpdate({
        target: schema.needSearchIndexState.needId,
        set: {
          indexedUpdatedAt: isValidDate(need.updatedAt) ? need.updatedAt : new Date(0),
          similarNormSq,
        },
      }),
  );
  statements.push(...stemDfStatements(db, dfDeltas));
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
}

/** Bulk index replacement for a batch of needs: one delete, chunked term
 *  inserts and chunked state upserts in a single batch, so rebuilding the
 *  index for thousands of pre-index rows stays bounded and fast. */
async function indexNeeds(ctx: Ctx, needs: NeedRow[]) {
  if (needs.length === 0) return;
  const db = ctx.db<typeof schema>();
  const statements: BatchItem<"sqlite">[] = [];
  for (const part of chunks(needs.map((need) => need.id)))
    statements.push(db.delete(schema.needSearchTerms).where(inArray(schema.needSearchTerms.needId, part)));
  const termRows: (typeof schema.needSearchTerms.$inferInsert)[] = [];
  const vocabByTerm = new Map<string, typeof schema.needSearchVocab.$inferInsert>();
  const oldStemsByNeed = new Map<number, Set<string>>();
  for (const part of chunks(needs.map((need) => need.id))) {
    const rows = await db
      .select({ needId: schema.needSearchTerms.needId, stem: schema.needSearchTerms.stem })
      .from(schema.needSearchTerms)
      .where(and(inArray(schema.needSearchTerms.needId, part), gt(schema.needSearchTerms.similarWeight, 0)))
      .groupBy(schema.needSearchTerms.needId, schema.needSearchTerms.stem);
    for (const row of rows) {
      const set = oldStemsByNeed.get(row.needId) ?? new Set<string>();
      set.add(row.stem);
      oldStemsByNeed.set(row.needId, set);
    }
  }
  const dfDeltas = new Map<string, number>();
  const bumpDelta = (stem: string, delta: number) =>
    dfDeltas.set(stem, (dfDeltas.get(stem) ?? 0) + delta);
  const stateRows: (typeof schema.needSearchIndexState.$inferInsert)[] = [];
  for (const need of needs) {
    const terms = needIndexTerms(need);
    const stemWeights = new Map<string, number>();
    for (const term of terms) {
      termRows.push({
        needId: need.id,
        term: term.term,
        stem: term.stem,
        termLength: term.termLength,
        searchWeight: term.searchWeight,
        similarWeight: term.similarWeight,
      });
      if (term.similarWeight > 0)
        stemWeights.set(term.stem, Math.max(stemWeights.get(term.stem) ?? 0, term.similarWeight));
      if (!vocabByTerm.has(term.term))
        vocabByTerm.set(term.term, { term: term.term, stem: term.stem, termLength: term.termLength });
    }
    const oldStems = oldStemsByNeed.get(need.id) ?? new Set<string>();
    for (const stem of stemWeights.keys()) if (!oldStems.has(stem)) bumpDelta(stem, 1);
    for (const stem of oldStems) if (!stemWeights.has(stem)) bumpDelta(stem, -1);
    stateRows.push({
      needId: need.id,
      indexedUpdatedAt: isValidDate(need.updatedAt) ? need.updatedAt : new Date(0),
      similarNormSq: [...stemWeights.values()].reduce((sum, w) => sum + w * w, 0),
    });
  }
  // Step 43: insert term rows in (term, need) order. The term and stem
  // indexes then grow in key order instead of revisiting random B-tree
  // pages for every need, which measured materially faster on a bulk
  // rebuild; the stored rows are identical, only their insert order
  // changes. Vocabulary rows likewise insert in term order.
  termRows.sort((a, b) =>
    a.term < b.term ? -1 : a.term > b.term ? 1 : (a.needId ?? 0) - (b.needId ?? 0),
  );
  for (const part of chunks(termRows, 1000))
    // Concurrent first loads rebuild the same rows; identical terms are
    // already correct, so a conflict is success, never a 500.
    statements.push(db.insert(schema.needSearchTerms).values(part).onConflictDoNothing());
  const vocabRows = [...vocabByTerm.values()].sort((a, b) =>
    a.term < b.term ? -1 : a.term > b.term ? 1 : 0,
  );
  for (const part of chunks(vocabRows, 1000))
    statements.push(db.insert(schema.needSearchVocab).values(part).onConflictDoNothing());
  statements.push(...stemDfStatements(db, dfDeltas));
  for (const part of chunks(stateRows, 1000))
    statements.push(
      db
        .insert(schema.needSearchIndexState)
        .values(part)
        .onConflictDoUpdate({
          target: schema.needSearchIndexState.needId,
          set: {
            indexedUpdatedAt: sql`excluded.indexed_updated_at`,
            similarNormSq: sql`excluded.similar_norm_sq`,
          },
        }),
    );
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
}

/** Rebuilds missing or stale index rows in bounded batches. This is how
 *  the pre-index live NEED-0001 and any directly restored rows enter the
 *  index without a migration guessing at tokenization in SQL. */
async function ensureNeedSearchIndex(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  for (;;) {
    const rows = await db
      .select({ need: schema.needs })
      .from(schema.needs)
      .leftJoin(schema.needSearchIndexState, eq(schema.needSearchIndexState.needId, schema.needs.id))
      .where(
        or(
          isNull(schema.needSearchIndexState.needId),
          sql`(${schema.needSearchIndexState.indexedUpdatedAt} != ${schema.needs.updatedAt}
            AND ${schema.needs.updatedAt} BETWEEN -8640000000000000 AND 8640000000000000)`,
        ),
      )
      .orderBy(asc(schema.needs.id))
      .limit(1000);
    if (rows.length === 0) return;
    await indexNeeds(ctx, rows.map((row) => row.need));
    if (rows.length < 1000) return;
  }
}

type ExpandedSearchTerm = { term: string; queryIndex: number; quality: number; factor: number };

async function expandSearchTerms(ctx: Ctx, queryTokens: string[]): Promise<ExpandedSearchTerm[]> {
  const db = ctx.db<typeof schema>();
  const expanded: ExpandedSearchTerm[] = [];
  for (let queryIndex = 0; queryIndex < queryTokens.length; queryIndex++) {
    const q = queryTokens[queryIndex] ?? "";
    const qLength = Array.from(q).length;
    const typoRange = qLength >= 8 ? 2 : qLength >= 4 ? 1 : 0;
    // Step 33: expansion reads the distinct vocabulary table, not every
    // term occurrence. The typo length band previously deduplicated
    // hundreds of thousands of posting rows per query token at sandbox
    // scale; the vocabulary holds each distinct term once, so the same
    // stem, prefix, typo and single-CJK lookups stay indexed and small.
    // A lingering vocabulary term with no postings scores nobody.
    const queries: Promise<{ term: string }[]>[] = [
      db.all<{ term: string }>(sql`SELECT term FROM need_search_vocab WHERE stem = ${stem(q)}`),
      db.all<{ term: string }>(sql`SELECT term FROM need_search_vocab WHERE term = ${q}`),
    ];
    if (qLength >= 4) {
      queries.push(
        db.all<{ term: string }>(sql`
          SELECT term FROM need_search_vocab
          WHERE term_length BETWEEN ${qLength} AND ${qLength + 3} AND term LIKE ${`${q}%`}
        `),
        db.all<{ term: string }>(sql`
          SELECT term FROM need_search_vocab
          WHERE term_length BETWEEN ${Math.max(4, qLength - 3)} AND ${qLength - 1}
            AND substr(${q}, 1, term_length) = term
        `),
      );
    }
    if (typoRange > 0)
      queries.push(
        db.all<{ term: string }>(sql`
          SELECT term FROM need_search_vocab
          WHERE term_length BETWEEN ${qLength - typoRange} AND ${qLength + typoRange}
        `),
      );
    if (hasCjk(q) && qLength === 1)
      queries.push(
        db.all<{ term: string }>(sql`
          SELECT term FROM need_search_vocab WHERE term LIKE ${`%${q}%`}
        `),
      );
    const terms = new Set<string>();
    for (const rows of await Promise.all(queries)) for (const row of rows) terms.add(row.term);
    for (const term of terms) {
      const quality = tokenMatch(q, term);
      if (quality > 0) expanded.push({ term, queryIndex, quality, factor: 1 });
    }
    // Step 53 core-term expansion: the other-language counterpart (and a
    // few same-language synonyms) matches at quality 0.6 of its own
    // exact or stem match, under the same query index, so a mixed query
    // counts the concept once per typed token and the same-language
    // need still outranks its sibling. Exact and stem vocabulary
    // lookups only: no prefix or typo fan-out for a word nobody typed.
    for (const synonym of searchSynonyms(q)) {
      const synonymRows = await Promise.all([
        db.all<{ term: string }>(sql`SELECT term FROM need_search_vocab WHERE stem = ${stem(synonym)}`),
        db.all<{ term: string }>(sql`SELECT term FROM need_search_vocab WHERE term = ${synonym}`),
      ]);
      const synonymTerms = new Set<string>();
      for (const rows of synonymRows) for (const row of rows) synonymTerms.add(row.term);
      for (const term of synonymTerms) {
        const match = tokenMatch(synonym, term);
        if (match >= 0.9) expanded.push({ term, queryIndex, quality: 0.6 * match, factor: 1 });
      }
    }
  }
  // Step 53 inverse document frequency: a word stored on half the board
  // ("members", "open", "test") is weak evidence next to a word stored
  // on one need ("demo", "助记"). Each expanded term carries a factor
  // from its real posting count, 1 for a term on a single need down to
  // about 0.18 for a term on every need, so common-word matches stop
  // outranking the need that matches the rare typed words.
  if (expanded.length > 0) {
    const terms = [...new Set(expanded.map((entry) => entry.term))];
    const [totalRows, dfParts] = await Promise.all([
      db.all<{ n: number }>(sql`SELECT count(*) AS n FROM needs`),
      Promise.all(
        chunks(terms).map((part) =>
          db.all<{ term: string; df: number }>(sql`
            SELECT term, count(DISTINCT need_id) AS df FROM need_search_terms
            WHERE term IN (${sql.join(part.map((term) => sql`${term}`), sql`, `)})
            GROUP BY term
          `),
        ),
      ),
    ]);
    const total = totalRows[0]?.n ?? 0;
    if (total > 1) {
      const dfByTerm = new Map<string, number>();
      for (const rows of dfParts) for (const row of rows) dfByTerm.set(row.term, row.df);
      const scale = Math.log(1 + total / 2);
      for (const entry of expanded) {
        const df = dfByTerm.get(entry.term) ?? 0;
        entry.factor = Math.min(1, Math.max(0.15, Math.log(1 + total / (1 + df)) / scale));
      }
    }
  }
  return expanded;
}

type SearchScoreRow = { id: number; score: number; matchedTokens: number; total?: number };

async function searchNeedScores(
  ctx: Ctx,
  opts: {
    queryTokens: string[];
    phrase: string;
    category: string;
    status: string | null;
    snapshot: number;
    expanded: ExpandedSearchTerm[];
    nearMissesOnly?: boolean;
    page?: { afterScore: number | null; afterId: number | null; limit: number; offset: number };
  },
): Promise<SearchScoreRow[]> {
  if (opts.expanded.length === 0) return [];
  const db = ctx.db<typeof schema>();
  // Step 53: the old bar, at least half the typed terms, was measured
  // excluding the right need from natural Chinese questions, where
  // overlapping two-character pieces inflate the term count to about
  // twice the number of concepts. The bar now counts each Chinese
  // piece as half a concept and still demands at least half the
  // concepts, so an English question keeps its strict bar while a
  // Chinese question is judged on the words it actually carries.
  const cjkCount = opts.queryTokens.filter((t) => hasCjk(t)).length;
  const conceptCount = opts.queryTokens.length - cjkCount + Math.ceil(cjkCount / 2);
  // A two-concept query demands both concepts: Step 53 measured
  // one-concept matches ("wallet" alone for "wallet recovery", a typo
  // neighbour alone for "dark mode") filling the first page under the
  // right result. When nothing matches both, the near-miss suggestions
  // still surface the closest real needs instead of a silent zero.
  const threshold =
    conceptCount <= 1 ? 1 : conceptCount === 2 ? 2 : Math.ceil(conceptCount / 2);
  const values = sql.join(
    opts.expanded.map(
      (entry) => sql`(${entry.term}, ${entry.queryIndex}, ${entry.quality}, ${entry.factor})`,
    ),
    sql`, `,
  );
  const aliasCategories = CATEGORIES.filter((category) =>
    (CATEGORY_SEARCH_ALIASES[category] ?? "").includes(opts.phrase),
  );
  const phraseBonus =
    opts.phrase.length >= 4 || (opts.phrase.length >= 2 && hasCjk(opts.phrase))
      ? sql`CASE
          WHEN instr(lower(n.title), ${opts.phrase}) > 0 THEN 20
          WHEN instr(lower(n.description), ${opts.phrase}) > 0 THEN 8
          ${aliasCategories.length > 0
            ? sql`WHEN n.category IN (${sql.join(aliasCategories.map((category) => sql`${category}`), sql`, `)}) THEN 8`
            : sql``}
          ELSE 0 END`
      : sql`0`;
  const categoryCondition =
    opts.category === "All" ? sql`` : sql`AND n.category = ${opts.category}`;
  const statusCondition = opts.status ? sql`AND n.status = ${opts.status}` : sql``;
  const having = opts.nearMissesOnly
    ? sql`HAVING matched_tokens < ${threshold} AND score > 0 ORDER BY score DESC, id DESC LIMIT 3`
    : sql`HAVING matched_tokens >= ${threshold}`;
  // Step 53: an exact term earns a small bonus over field weight alone,
  // so an exact word in a description is not beaten by a typo neighbour
  // in a title. Stem, prefix, typo and synonym matches earn no bonus.
  const scoredSql = sql`
    WITH expanded(term, query_index, quality, factor) AS (VALUES ${values}),
    per_token AS (
      SELECT t.need_id AS need_id, e.query_index AS query_index,
             max((t.search_weight * e.quality
                 + CASE WHEN e.quality >= 1 THEN 2 ELSE 0 END) * e.factor) AS best
      FROM expanded e
      JOIN need_search_terms t ON t.term = e.term
      JOIN needs n ON n.id = t.need_id
      WHERE n.hidden = 0 AND n.withdrawn_at IS NULL AND n.id <= ${opts.snapshot}
        ${categoryCondition} ${statusCondition}
      GROUP BY t.need_id, e.query_index
    ),
    scored AS (
      SELECT p.need_id AS id,
             sum(p.best) + (${phraseBonus}) AS score,
             count(*) AS matched_tokens
      FROM per_token p
      JOIN needs n ON n.id = p.need_id
      GROUP BY p.need_id, n.title, n.description, n.category
      ${having}
    )
  `;
  if (opts.page) {
    const cursorCondition =
      opts.page.afterScore === null
        ? sql``
        : sql`WHERE score < ${opts.page.afterScore} OR (score = ${opts.page.afterScore} AND id < ${opts.page.afterId ?? 0})`;
    const rows = await db.all<{ id: number; score: number; matched_tokens: number; total: number }>(sql`
      ${scoredSql}
      SELECT id, score, matched_tokens, (SELECT count(*) FROM scored) AS total
      FROM scored
      ${cursorCondition}
      ORDER BY score DESC, id DESC
      LIMIT ${opts.page.limit} OFFSET ${opts.page.offset}
    `);
    return rows.map((row) => ({ id: row.id, score: row.score, matchedTokens: row.matched_tokens, total: row.total }));
  }
  const rows = await db.all<{ id: number; score: number; matched_tokens: number }>(sql`
    ${scoredSql}
    SELECT id, score, matched_tokens FROM scored
  `);
  return rows.map((row) => ({ id: row.id, score: row.score, matchedTokens: row.matched_tokens }));
}

async function matchedTermsForNeeds(
  ctx: Ctx,
  needIds: number[],
  expanded: ExpandedSearchTerm[],
): Promise<Map<number, string[]>> {
  const result = new Map<number, string[]>();
  if (needIds.length === 0 || expanded.length === 0) return result;
  const db = ctx.db<typeof schema>();
  const qualityByTerm = new Map<string, { queryIndex: number; quality: number }[]>();
  for (const entry of expanded) {
    const list = qualityByTerm.get(entry.term) ?? [];
    list.push(entry);
    qualityByTerm.set(entry.term, list);
  }
  const best = new Map<string, { term: string; value: number }>();
  for (const idPart of chunks(needIds)) {
    for (const termPart of chunks([...qualityByTerm.keys()])) {
      const rows = await db
        .select({
          needId: schema.needSearchTerms.needId,
          term: schema.needSearchTerms.term,
          weight: schema.needSearchTerms.searchWeight,
        })
        .from(schema.needSearchTerms)
        .where(
          and(
            inArray(schema.needSearchTerms.needId, idPart),
            inArray(schema.needSearchTerms.term, termPart),
          ),
        );
      for (const row of rows) {
        for (const entry of qualityByTerm.get(row.term) ?? []) {
          const key = `${row.needId}:${entry.queryIndex}`;
          const value = row.weight * entry.quality;
          if (value > (best.get(key)?.value ?? 0)) best.set(key, { term: row.term, value });
        }
      }
    }
  }
  for (const [key, value] of best) {
    const needId = Number(key.split(":")[0]);
    const list = result.get(needId) ?? [];
    if (!list.includes(value.term) && list.length < 12) list.push(value.term);
    result.set(needId, list);
  }
  return result;
}

/* Step 31 labelled-corpus calibration: reworded duplicates scored
   0.62 to 0.84, genuinely different needs sharing generic words scored
   0.18 to 0.23. The threshold sits in the measured gap so the warning
   stays trustworthy; a weaker overlap is not dressed up as a duplicate. */
const SIMILARITY_THRESHOLD = 0.28;

const similarNeedSummary = needSummary.extend({
  similarity: z.number(),
  sharedTerms: z.array(z.string()),
  reason: z.string(),
});

/** Closest existing needs to a draft, by weighted token similarity across
 *  title and every problem field. Indexed overlap ranks the candidate set
 *  in SQL (at most 250 exact-scored since Step 33 measured the old 1,000
 *  cap at seconds on a 12,000-need board; the approximate SQL rank already
 *  puts a true duplicate near the top, and only five are ever shown), so
 *  an older duplicate is not lost behind newer needs. Shared terms are
 *  ranked by inverse document frequency over the visible board. */
async function similarNeeds(ctx: Ctx, draft: DraftFields, excludeId?: number) {
  const db = ctx.db<typeof schema>();
  const mine = draftTokenWeights(draft);
  if (mine.size === 0) return [];
  await ensureNeedSearchIndex(ctx);
  // Step 33 candidate pruning: a draft full of common words shares terms
  // with most of a large board, and scanning those posting lists took
  // seconds at 12,000 needs. Candidate generation therefore uses the
  // draft's rarest stems (document frequency at most a fifth of the
  // visible board, at most 16 stems, at least the 8 rarest), which are
  // the stems that actually distinguish a duplicate. Exact scoring
  // below still uses every draft stem. A duplicate sharing only
  // ultra-common words with the draft can be missed; the bound is
  // stated in Documentation rather than hidden.
  const [visibleCountRow, draftDfRows] = await Promise.all([
    db
      .select({ n: count() })
      .from(schema.needs)
      .where(and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt))),
    db
      .select({ stem: schema.needSearchStemDf.stem, docCount: schema.needSearchStemDf.docCount })
      .from(schema.needSearchStemDf)
      .where(inArray(schema.needSearchStemDf.stem, [...mine.keys()])),
  ]);
  const visibleTotal = Math.max(1, visibleCountRow[0]?.n ?? 1);
  const draftDf = new Map(draftDfRows.map((row) => [row.stem, Math.max(0, row.docCount)]));
  const stemsByRarity = [...mine.entries()].sort(
    (a, b) => (draftDf.get(a[0]) ?? 0) - (draftDf.get(b[0]) ?? 0) || b[1] - a[1],
  );
  const rarityCeiling = Math.max(50, Math.floor(visibleTotal / 5));
  const candidateStems = stemsByRarity
    .filter(([stem]) => (draftDf.get(stem) ?? 0) <= rarityCeiling)
    .slice(0, 16);
  const draftEntries =
    candidateStems.length >= Math.min(8, stemsByRarity.length)
      ? candidateStems
      : stemsByRarity.slice(0, Math.min(8, stemsByRarity.length));
  const draftValues = sql.join(
    draftEntries.map(([term, weight]) => sql`(${term}, ${weight})`),
    sql`, `,
  );
  // Visibility is checked once per candidate need after aggregation, not
  // once per shared term row: a draft full of common words shares terms
  // with most of a large board, and the per-row needs join dominated the
  // measured detail-page cost at 12,000 needs. The result set is the
  // same top visible candidates either way.
  const candidateRows = await db.all<{ id: number; shared: number; approx: number }>(sql`
    WITH draft(stem, weight) AS (VALUES ${draftValues}),
    shared AS (
      SELECT t.need_id AS need_id, t.stem AS stem, max(t.similar_weight) AS weight
      FROM need_search_terms t
      JOIN draft d ON d.stem = t.stem
      WHERE t.similar_weight > 0
        AND (${excludeId ?? 0} = 0 OR t.need_id != ${excludeId ?? 0})
      GROUP BY t.need_id, t.stem
    ),
    scored AS (
      SELECT s.need_id AS id, count(*) AS shared,
             sum(d.weight * s.weight) / sqrt(max(state.similar_norm_sq, 0.0001)) AS approx
      FROM shared s
      JOIN draft d ON d.stem = s.stem
      JOIN need_search_index_state state ON state.need_id = s.need_id
      GROUP BY s.need_id
      HAVING count(*) >= 2
    )
    SELECT scored.id AS id, scored.shared AS shared, scored.approx AS approx
    FROM scored
    JOIN needs n ON n.id = scored.id
    WHERE n.hidden = 0 AND n.withdrawn_at IS NULL
    ORDER BY scored.approx DESC, scored.id DESC
    LIMIT 250
  `);
  if (candidateRows.length === 0) return [];
  const candidateIds = candidateRows.map((row) => row.id);
  const [candidateParts, termParts] = await Promise.all([
    Promise.all(
      chunks(candidateIds).map((part) =>
        db
          .select()
          .from(schema.needs)
          .where(
            and(
              inArray(schema.needs.id, part),
              eq(schema.needs.hidden, 0),
              isNull(schema.needs.withdrawnAt),
            ),
          ),
      ),
    ),
    Promise.all(
      chunks(candidateIds).map((part) =>
        db
          .select({
            needId: schema.needSearchTerms.needId,
            term: schema.needSearchTerms.term,
            stem: schema.needSearchTerms.stem,
            weight: schema.needSearchTerms.similarWeight,
          })
          .from(schema.needSearchTerms)
          .where(
            and(
              inArray(schema.needSearchTerms.needId, part),
              gt(schema.needSearchTerms.similarWeight, 0),
            ),
          ),
      ),
    ),
  ]);
  const candidates: NeedRow[] = candidateParts.flat();
  if (candidates.length === 0) return [];
  const theirs = new Map<number, Map<string, number>>();
  const originalByNeedStem = new Map<string, string>();
  for (const rows of termParts) {
    for (const row of rows) {
      const map = theirs.get(row.needId) ?? new Map<string, number>();
      map.set(row.stem, Math.max(map.get(row.stem) ?? 0, row.weight));
      theirs.set(row.needId, map);
      const key = `${row.needId}:${row.stem}`;
      if (!originalByNeedStem.has(key)) originalByNeedStem.set(key, row.term);
    }
  }
  const allStems = new Set<string>([...mine.keys()]);
  for (const map of theirs.values()) for (const stemKey of map.keys()) allStems.add(stemKey);
  // Inverse document frequency reads the maintained stem frequencies
  // instead of recounting every candidate stem's posting list.
  const docFreq = new Map<string, number>();
  const docFreqParts = await Promise.all(
    chunks([...allStems]).map((part) =>
      db
        .select({ stem: schema.needSearchStemDf.stem, docCount: schema.needSearchStemDf.docCount })
        .from(schema.needSearchStemDf)
        .where(inArray(schema.needSearchStemDf.stem, part)),
    ),
  );
  for (const rows of docFreqParts)
    for (const row of rows) docFreq.set(row.stem, Math.max(0, row.docCount));
  const visibleCount = visibleTotal;
  // One logarithm per distinct stem, not one per stem per candidate.
  const idfSq = new Map<string, number>();
  for (const key of allStems) {
    const value = Math.log(1 + visibleCount / (1 + (docFreq.get(key) ?? 0)));
    idfSq.set(key, value * value);
  }
  const norm = (map: Map<string, number>) => {
    let sum = 0;
    for (const [k, w] of map) sum += w * w * (idfSq.get(k) ?? 0);
    return Math.sqrt(sum);
  };
  const myNorm = norm(mine);
  if (myNorm === 0) return [];
  const draftOriginalByStem = new Map<string, string>();
  for (const text of [draft.title, draft.description])
    for (const w of contentTokens(text))
      if (!draftOriginalByStem.has(stem(w))) draftOriginalByStem.set(stem(w), w);
  const scored = candidates
    .map((need) => {
      const other = theirs.get(need.id) ?? new Map<string, number>();
      let dot = 0;
      const shared: { term: string; strength: number }[] = [];
      for (const [key, w] of mine) {
        const ow = other.get(key);
        if (ow) {
          const strength = w * ow * (idfSq.get(key) ?? 0);
          dot += strength;
          shared.push({ term: key, strength });
        }
      }
      const otherNorm = norm(other);
      const similarity = otherNorm === 0 ? 0 : dot / (myNorm * otherNorm);
      shared.sort((a, b) => b.strength - a.strength);
      return {
        need,
        similarity,
        sharedTerms: shared
          .slice(0, 6)
          .map(
            (s) =>
              originalByNeedStem.get(`${need.id}:${s.term}`) ??
              draftOriginalByStem.get(s.term) ??
              s.term,
          ),
      };
    })
    .filter((s) => s.similarity >= SIMILARITY_THRESHOLD && s.sharedTerms.length >= 2)
    .sort((a, b) => b.similarity - a.similarity || b.need.id - a.need.id)
    .slice(0, 5);
  const summaries = await summarizeNeeds(ctx, scored.map((s) => s.need));
  const byId = new Map(scored.map((s) => [s.need.id, s]));
  return summaries.map((summary) => {
    const s = byId.get(summary.id);
    const sharedTerms = s?.sharedTerms ?? [];
    const sameCategory = draft.category !== "" && summary.category === draft.category;
    return {
      ...summary,
      similarity: Math.round((s?.similarity ?? 0) * 100),
      sharedTerms,
      reason:
        `Shares key terms: ${sharedTerms.join(", ")}.` +
        (sameCategory ? ` Same category: ${summary.category}.` : ""),
    };
  });
}

/* Trending: only real activity from the last 30 days counts.
   score = sum over counted events of weight x 0.5^(age in days / 7)
   weights: proposal 5, support 3, comment 2, follow 1.
   Fairness caps (Step 31): one account can contribute at most 3 counted
   comments and 2 counted proposals to one need, so a single burst cannot
   outrank broader support; supports and follows are already one per
   account, and a follow counts from when it first happened, so toggling
   follow off and on cannot manufacture freshness. The why-trending line
   reports the counted events, exactly the events behind the score.
   A need with no activity in the window has no trending score and is
   not listed as trending at all. Featured status plays no part. */
const TRENDING_WINDOW_DAYS = 30;
const TRENDING_HALF_LIFE_DAYS = 7;
const TRENDING_WEIGHTS = { proposal: 5, support: 3, comment: 2, follow: 1 } as const;

type TrendingInfo = {
  score: number;
  supports: number;
  comments: number;
  proposals: number;
  follows: number;
  reason: string;
};

function trendingReason(info: Omit<TrendingInfo, "reason">): string {
  const parts: string[] = [];
  const add = (n: number, singular: string, plural: string) => {
    if (n > 0) parts.push(`${n} ${n === 1 ? singular : plural}`);
  };
  add(info.supports, "support", "supports");
  add(info.comments, "comment", "comments");
  add(info.proposals, "proposal", "proposals");
  add(info.follows, "new follower", "new followers");
  return parts.length > 0 ? `${parts.join(", ")} in the last ${TRENDING_WINDOW_DAYS} days` : "";
}

async function trendingByNeed(
  ctx: Ctx,
  needIds?: number[],
  opts?: { asOf?: number; snapshot?: number },
): Promise<Map<number, TrendingInfo>> {
  const db = ctx.db<typeof schema>();
  const now = opts?.asOf ?? Date.now();
  const snapshot = opts?.snapshot;
  const sinceMs = now - TRENDING_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const halfLifeMs = TRENDING_HALF_LIFE_DAYS * 24 * 60 * 60 * 1000;
  const scoped = needIds && needIds.length > 0 && needIds.length <= SQL_IN_CHUNK ? needIds : null;
  const wanted = needIds && needIds.length > 0 ? new Set(needIds) : null;
  // SQLite here has no pow(), so exact event timestamps are grouped in SQL
  // and decay is computed in code. There is no arbitrary event ceiling: a
  // busy 30 days returns more grouped rows instead of silently dropping
  // events from the score or the reason counts. Step 33 measured 6-hour
  // bucketing as no faster when events are sparse per need, so the exact
  // timestamps stay.
  // Step 43: the same grouped rows are read as raw integer milliseconds
  // instead of through the ORM Date mapping, scores accumulate in typed
  // arrays indexed by need id instead of a map of objects, decay is
  // cached per exact timestamp (the identical value, never a bucket),
  // and the fairness caps are applied in one sorted pass instead of
  // building a string-keyed map of arrays per author. Weights, caps,
  // window, decay formula, rounding and reason counts are unchanged,
  // so scores and order are identical; covering partial indexes
  // (migration 0018) serve the four activity scans.
  const scopedCondition = (column: string) =>
    scoped ? sql` AND ${sql.raw(column)} IN (${sql.join(scoped.map((id) => sql`${id}`), sql`, `)})` : sql``;
  const snapshotCondition = (column: string) =>
    snapshot ? sql` AND ${sql.raw(column)} <= ${snapshot}` : sql``;
  type ActivityRow = { need_id: number; at: number; n: number };
  type AuthoredRow = ActivityRow & { author_key: string };
  const [supportRows, commentRows, proposalRows, followRows] = await Promise.all([
    db.all<ActivityRow>(sql`
      SELECT need_id, created_at AS at, count(*) AS n FROM supports
      WHERE created_at >= ${sinceMs} AND created_at <= ${now}
        ${snapshotCondition("need_id")}${scopedCondition("need_id")}
      GROUP BY need_id, created_at`),
    db.all<AuthoredRow>(sql`
      SELECT need_id, author_key, created_at AS at, count(*) AS n FROM comments
      WHERE created_at >= ${sinceMs} AND created_at <= ${now}
        AND hidden = 0 AND deleted_at IS NULL
        ${snapshotCondition("need_id")}${scopedCondition("need_id")}
      GROUP BY need_id, author_key, created_at`),
    db.all<AuthoredRow>(sql`
      SELECT need_id, builder_key AS author_key, created_at AS at, count(*) AS n FROM proposals
      WHERE created_at >= ${sinceMs} AND created_at <= ${now}
        AND hidden = 0
        ${snapshotCondition("need_id")}${scopedCondition("need_id")}
      GROUP BY need_id, builder_key, created_at`),
    db.all<ActivityRow>(sql`
      SELECT need_id, created_at AS at, count(*) AS n FROM follows
      WHERE created_at >= ${sinceMs} AND created_at <= ${now}
        AND active = 1
        ${snapshotCondition("need_id")}${scopedCondition("need_id")}
      GROUP BY need_id, created_at`),
  ]);
  let maxId = snapshot ?? 0;
  for (const rows of [supportRows, commentRows, proposalRows, followRows])
    for (const row of rows) if (row.need_id > maxId) maxId = row.need_id;
  const scores = new Float64Array(maxId + 1);
  const counts = {
    supports: new Int32Array(maxId + 1),
    comments: new Int32Array(maxId + 1),
    proposals: new Int32Array(maxId + 1),
    follows: new Int32Array(maxId + 1),
  };
  const decayByAt = new Map<number, number>();
  const decay = (at: number): number => {
    let value = decayByAt.get(at);
    if (value === undefined) {
      value = 0.5 ** (Math.max(0, now - at) / halfLifeMs);
      decayByAt.set(at, value);
    }
    return value;
  };
  const bump = (
    rows: ActivityRow[],
    kind: keyof typeof counts,
    weight: number,
  ) => {
    const kindCounts = counts[kind];
    for (const row of rows) {
      if (wanted && !wanted.has(row.need_id)) continue;
      scores[row.need_id] = (scores[row.need_id] ?? 0) + weight * row.n * decay(row.at);
      kindCounts[row.need_id] = (kindCounts[row.need_id] ?? 0) + row.n;
    }
  };
  // Fairness caps in one pass: rows sorted by need, author, newest first,
  // so each author's counted events are exactly their newest ones up to
  // the cap, as before.
  const bumpCapped = (
    rows: AuthoredRow[],
    kind: "comments" | "proposals",
    weight: number,
    cap: number,
  ) => {
    rows.sort(
      (a, b) =>
        a.need_id - b.need_id ||
        (a.author_key < b.author_key ? -1 : a.author_key > b.author_key ? 1 : b.at - a.at),
    );
    const kindCounts = counts[kind];
    let lastNeed = -1;
    let lastAuthor = "";
    let remaining = 0;
    for (const row of rows) {
      if (row.need_id !== lastNeed || row.author_key !== lastAuthor) {
        lastNeed = row.need_id;
        lastAuthor = row.author_key;
        remaining = cap;
      }
      if (remaining <= 0) continue;
      const take = Math.min(row.n, remaining);
      remaining -= take;
      if (wanted && !wanted.has(row.need_id)) continue;
      scores[row.need_id] = (scores[row.need_id] ?? 0) + weight * take * decay(row.at);
      kindCounts[row.need_id] = (kindCounts[row.need_id] ?? 0) + take;
    }
  };
  bump(supportRows, "supports", TRENDING_WEIGHTS.support);
  bumpCapped(commentRows, "comments", TRENDING_WEIGHTS.comment, 3);
  bumpCapped(proposalRows, "proposals", TRENDING_WEIGHTS.proposal, 2);
  bump(followRows, "follows", TRENDING_WEIGHTS.follow);
  const result = new Map<number, TrendingInfo>();
  for (let id = 1; id <= maxId; id++) {
    const score = scores[id] ?? 0;
    if (score <= 0) continue;
    const info = {
      score: Math.round(score * 100) / 100,
      supports: counts.supports[id] ?? 0,
      comments: counts.comments[id] ?? 0,
      proposals: counts.proposals[id] ?? 0,
      follows: counts.follows[id] ?? 0,
    };
    result.set(id, { ...info, reason: trendingReason(info) });
  }
  return result;
}

const trendingNeedSummary = needSummary.extend({
  trendingScore: z.number(),
  trendingReason: z.string(),
  trendingActivity: z.object({
    supports: z.number(),
    comments: z.number(),
    proposals: z.number(),
    follows: z.number(),
  }),
});

const okResponse = z.object({ ok: z.literal(true) });

/* Owner analytics, data export and backup (Step 16).
   Analytics is owner-only and every number is counted from stored rows at
   request time: totals, last 7 and 30 day activity, breakdowns, an honest
   need-to-completed conversion funnel, stale needs, closing-soon testing
   and moderation queue health. Zero is shown as zero; nothing is estimated
   or padded. Exports never carry account identity keys, secrets, blob keys
   or other members' private notification content: people appear only by
   display name and opaque public profile handle. An export is a copy for
   the owner's records; restore is a manual owner process, never automatic. */
const analyticsResponse = z.object({
  generatedAt: z.string(),
  range7From: z.string(),
  range30From: z.string(),
  staleAfterDays: z.number(),
  activity: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      total: z.number(),
      last7: z.number(),
      last30: z.number(),
    }),
  ),
  needsVisible: z.number(),
  needsHidden: z.number(),
  needsWithdrawn: z.number(),
  proposalsByState: z.array(z.object({ state: z.string(), count: z.number() })),
  needsByCategory: z.array(z.object({ category: z.string(), count: z.number() })),
  needsByStatus: z.array(z.object({ status: z.string(), count: z.number() })),
  conversion: z.array(
    z.object({
      stage: z.string(),
      label: z.string(),
      needs: z.number(),
      pctOfPrevious: z.number().nullable(),
      pctOfNeeds: z.number().nullable(),
    }),
  ),
  staleNeeds: z.object({
    count: z.number(),
    items: z.array(
      z.object({
        id: z.number(),
        code: z.string(),
        title: z.string(),
        category: z.string(),
        status: z.string(),
        createdAt: z.string(),
        ageDays: z.number(),
      }),
    ),
  }),
  closingSoonTesting: z.object({
    count: z.number(),
    items: z.array(
      z.object({
        id: z.number(),
        productName: z.string(),
        needCode: z.string(),
        needTitle: z.string(),
        deadlineAt: z.string(),
        feedbackCount: z.number(),
        testerTarget: z.number().nullable(),
      }),
    ),
  }),
  moderation: z.object({
    openReports: z.number(),
    resolvedReports: z.number(),
    oldestOpenReportAt: z.string().nullable(),
    pendingProposals: z.number(),
    unverifiedCompletions: z.number(),
    hiddenNeeds: z.number(),
    hiddenProposals: z.number(),
    hiddenComments: z.number(),
    suspendedAccounts: z.number(),
    lastModerationAt: z.string().nullable(),
  }),
});

type AnalyticsResult = z.infer<typeof analyticsResponse>;

function pct(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 1000) / 10;
}

async function ownerAnalytics(ctx: Ctx): Promise<AnalyticsResult> {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  const dayMs = 24 * 60 * 60 * 1000;
  const from7 = new Date(now.getTime() - 7 * dayMs);
  const from30 = new Date(now.getTime() - 30 * dayMs);
  const staleAfterDays = 14;
  const staleCutoff = new Date(now.getTime() - staleAfterDays * dayMs);
  const closingHorizon = new Date(now.getTime() + 7 * dayMs);
  const visibleNeed = and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt));
  const n = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;

  const [
    needsTotal, needs7, needs30,
    supportsTotal, supports7, supports30,
    commentsTotal, comments7, comments30,
    proposalsTotal, proposals7, proposals30,
    testingTotal, testing7, testing30,
    feedbackTotal, feedback7, feedback30,
    followsTotal, follows7, follows30,
    reportsTotal, reports7, reports30,
    profilesTotal, profiles7, profiles30,
    needsVisible, needsHidden, needsWithdrawn,
  ] = await Promise.all([
    n(db.select({ n: count() }).from(schema.needs)),
    n(db.select({ n: count() }).from(schema.needs).where(and(gte(schema.needs.createdAt, from7), lte(schema.needs.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.needs).where(and(gte(schema.needs.createdAt, from30), lte(schema.needs.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.supports)),
    n(db.select({ n: count() }).from(schema.supports).where(and(gte(schema.supports.createdAt, from7), lte(schema.supports.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.supports).where(and(gte(schema.supports.createdAt, from30), lte(schema.supports.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.comments).where(isNull(schema.comments.deletedAt))),
    n(db.select({ n: count() }).from(schema.comments).where(and(isNull(schema.comments.deletedAt), and(gte(schema.comments.createdAt, from7), lte(schema.comments.createdAt, now))))),
    n(db.select({ n: count() }).from(schema.comments).where(and(isNull(schema.comments.deletedAt), and(gte(schema.comments.createdAt, from30), lte(schema.comments.createdAt, now))))),
    n(db.select({ n: count() }).from(schema.proposals)),
    n(db.select({ n: count() }).from(schema.proposals).where(and(gte(schema.proposals.createdAt, from7), lte(schema.proposals.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.proposals).where(and(gte(schema.proposals.createdAt, from30), lte(schema.proposals.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.testingRequests)),
    n(db.select({ n: count() }).from(schema.testingRequests).where(and(gte(schema.testingRequests.createdAt, from7), lte(schema.testingRequests.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.testingRequests).where(and(gte(schema.testingRequests.createdAt, from30), lte(schema.testingRequests.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.feedback)),
    n(db.select({ n: count() }).from(schema.feedback).where(and(gte(schema.feedback.createdAt, from7), lte(schema.feedback.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.feedback).where(and(gte(schema.feedback.createdAt, from30), lte(schema.feedback.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.follows).where(eq(schema.follows.active, 1))),
    n(db.select({ n: count() }).from(schema.follows).where(and(eq(schema.follows.active, 1), and(gte(schema.follows.updatedAt, from7), lte(schema.follows.updatedAt, now))))),
    n(db.select({ n: count() }).from(schema.follows).where(and(eq(schema.follows.active, 1), and(gte(schema.follows.updatedAt, from30), lte(schema.follows.updatedAt, now))))),
    n(db.select({ n: count() }).from(schema.reports)),
    n(db.select({ n: count() }).from(schema.reports).where(and(gte(schema.reports.createdAt, from7), lte(schema.reports.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.reports).where(and(gte(schema.reports.createdAt, from30), lte(schema.reports.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.profiles)),
    n(db.select({ n: count() }).from(schema.profiles).where(and(gte(schema.profiles.createdAt, from7), lte(schema.profiles.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.profiles).where(and(gte(schema.profiles.createdAt, from30), lte(schema.profiles.createdAt, now)))),
    n(db.select({ n: count() }).from(schema.needs).where(visibleNeed)),
    n(db.select({ n: count() }).from(schema.needs).where(and(eq(schema.needs.hidden, 1), isNull(schema.needs.withdrawnAt)))),
    n(db.select({ n: count() }).from(schema.needs).where(isNotNull(schema.needs.withdrawnAt))),
  ]);

  const [proposalStateRows, categoryRows, statusRows] = await Promise.all([
    db.select({ state: schema.proposals.status, n: count() }).from(schema.proposals).groupBy(schema.proposals.status),
    db.select({ category: schema.needs.category, n: count() }).from(schema.needs).where(visibleNeed).groupBy(schema.needs.category),
    db.select({ status: schema.needs.status, n: count() }).from(schema.needs).where(visibleNeed).groupBy(schema.needs.status),
  ]);
  const stateMap = new Map(proposalStateRows.map((r) => [r.state, r.n]));
  const categoryMap = new Map(categoryRows.map((r) => [r.category, r.n]));
  const statusMap = new Map(statusRows.map((r) => [r.status, r.n]));

  // Conversion funnel over visible needs only, counting each need once per
  // stage however many proposals or testing requests it carries.
  const distinctNeeds = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const [withProposal, withTesting, withCompleted] = await Promise.all([
    distinctNeeds(
      db
        .select({ n: sql<number>`count(distinct ${schema.proposals.needId})` })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(and(eq(schema.proposals.hidden, 0), visibleNeed)),
    ),
    distinctNeeds(
      db
        .select({ n: sql<number>`count(distinct ${schema.proposals.needId})` })
        .from(schema.testingRequests)
        .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(and(eq(schema.proposals.hidden, 0), visibleNeed)),
    ),
    distinctNeeds(
      db
        .select({ n: sql<number>`count(distinct ${schema.proposals.needId})` })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(and(eq(schema.proposals.hidden, 0), eq(schema.proposals.status, "completed"), visibleNeed)),
    ),
  ]);
  const stages = [
    { stage: "needs", label: "Visible needs", needs: needsVisible },
    { stage: "proposal", label: "With a proposal", needs: withProposal },
    { stage: "testing", label: "Reached testing", needs: withTesting },
    { stage: "completed", label: "With a completed solution", needs: withCompleted },
  ];
  const conversion = stages.map((s, i) => ({
    ...s,
    pctOfPrevious: i === 0 ? null : pct(s.needs, stages[i - 1]?.needs ?? 0),
    pctOfNeeds: pct(s.needs, needsVisible),
  }));

  // Stale: visible, older than the stale window, and no visible proposal
  // yet. The anti-join keeps the count exact at any board size.
  const staleCondition = and(
    visibleNeed,
    lte(schema.needs.createdAt, staleCutoff),
    notExists(
      db
        .select({ id: schema.proposals.id })
        .from(schema.proposals)
        .where(and(eq(schema.proposals.needId, schema.needs.id), eq(schema.proposals.hidden, 0))),
    ),
  );
  const staleCount = await n(db.select({ n: count() }).from(schema.needs).where(staleCondition));
  const stale = await db
    .select({
      id: schema.needs.id,
      title: schema.needs.title,
      category: schema.needs.category,
      status: schema.needs.status,
      createdAt: schema.needs.createdAt,
    })
    .from(schema.needs)
    .where(staleCondition)
    .orderBy(asc(schema.needs.createdAt), asc(schema.needs.id))
    .limit(10);

  const closingCondition = and(
    openTestingCondition(now),
    sql`${effectiveDeadlineMsSql()} IS NOT NULL AND ${effectiveDeadlineMsSql()} <= ${closingHorizon.getTime()}`, 
    eq(schema.proposals.hidden, 0),
    ne(schema.proposals.status, "completed"),
    ne(schema.proposals.status, "cancelled"),
    visibleNeed,
  );
  const closingCount = await n(
    db
      .select({ n: count() })
      .from(schema.testingRequests)
      .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
      .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
      .where(closingCondition),
  );
  const closingRows = await db
    .select({ request: schema.testingRequests, needId: schema.needs.id, needTitle: schema.needs.title })
    .from(schema.testingRequests)
    .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
    .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
    .where(closingCondition)
    .orderBy(asc(effectiveDeadlineMsSql()), asc(schema.testingRequests.id))
    .limit(10);
  const closingFeedback = closingRows.length
    ? await db
        .select({ id: schema.feedback.testingRequestId, n: count() })
        .from(schema.feedback)
        .where(
          and(
            inArray(schema.feedback.testingRequestId, closingRows.map((r) => r.request.id)),
            lte(schema.feedback.createdAt, now),
            inArray(schema.feedback.solvedProblem, ["yes", "partly", "no"]),
            inArray(schema.feedback.easyToUse, ["yes", "partly", "no"]),
            inArray(schema.feedback.useAgain, ["yes", "maybe", "no"]),
          ),
        )
        .groupBy(schema.feedback.testingRequestId)
    : [];
  const closingFeedbackMap = new Map(closingFeedback.map((r) => [r.id, r.n]));

  const [
    openReports, resolvedReports, pendingProposals, unverifiedCompletions,
    hiddenProposals, hiddenComments, suspendedAccounts,
  ] = await Promise.all([
    n(db.select({ n: count() }).from(schema.reports).where(eq(schema.reports.status, "open"))),
    n(db.select({ n: count() }).from(schema.reports).where(eq(schema.reports.status, "resolved"))),
    n(
      db
        .select({ n: count() })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(and(eq(schema.proposals.hidden, 0), inArray(schema.proposals.status, ["submitted", "under_review"]), isNull(schema.needs.withdrawnAt))),
    ),
    n(
      db
        .select({ n: count() })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(and(eq(schema.proposals.hidden, 0), eq(schema.proposals.status, "completed"), eq(schema.proposals.verified, 0), isNull(schema.needs.withdrawnAt))),
    ),
    n(db.select({ n: count() }).from(schema.proposals).where(eq(schema.proposals.hidden, 1))),
    n(db.select({ n: count() }).from(schema.comments).where(and(eq(schema.comments.hidden, 1), isNull(schema.comments.deletedAt)))),
    n(db.select({ n: count() }).from(schema.suspensions)),
  ]);
  const [oldestOpenReport] = await db
    .select({ createdAt: schema.reports.createdAt })
    .from(schema.reports)
    .where(eq(schema.reports.status, "open"))
    .orderBy(asc(schema.reports.createdAt), asc(schema.reports.id))
    .limit(1);
  const [lastModeration] = await db
    .select({ createdAt: schema.moderationLog.createdAt })
    .from(schema.moderationLog)
    .orderBy(desc(schema.moderationLog.id))
    .limit(1);

  return {
    generatedAt: now.toISOString(),
    range7From: from7.toISOString(),
    range30From: from30.toISOString(),
    staleAfterDays,
    activity: [
      { key: "needs", label: "Needs submitted", total: needsTotal, last7: needs7, last30: needs30 },
      { key: "supports", label: "Supports given", total: supportsTotal, last7: supports7, last30: supports30 },
      { key: "comments", label: "Comments (not deleted)", total: commentsTotal, last7: comments7, last30: comments30 },
      { key: "proposals", label: "Proposals submitted", total: proposalsTotal, last7: proposals7, last30: proposals30 },
      { key: "testing", label: "Testing requests opened", total: testingTotal, last7: testing7, last30: testing30 },
      { key: "feedback", label: "Tester feedback received", total: feedbackTotal, last7: feedback7, last30: feedback30 },
      { key: "follows", label: "Active follows (by last follow time)", total: followsTotal, last7: follows7, last30: follows30 },
      { key: "reports", label: "Reports filed", total: reportsTotal, last7: reports7, last30: reports30 },
      { key: "profiles", label: "Member profiles created", total: profilesTotal, last7: profiles7, last30: profiles30 },
    ],
    needsVisible,
    needsHidden,
    needsWithdrawn,
    proposalsByState: proposalStatus.options.map((state) => ({ state, count: stateMap.get(state) ?? 0 })),
    needsByCategory: CATEGORIES.map((category) => ({ category, count: categoryMap.get(category) ?? 0 })),
    needsByStatus: needStatus.options.map((status) => ({ status, count: statusMap.get(status) ?? 0 })),
    conversion,
    staleNeeds: {
      count: staleCount,
      items: stale.map((r) => ({
        id: r.id,
        code: `NEED-${String(r.id).padStart(4, "0")}`,
        title: r.title,
        category: r.category,
        status: r.status,
        createdAt: safeIso(r.createdAt),
        ageDays: Math.floor((now.getTime() - r.createdAt.getTime()) / dayMs),
      })),
    },
    closingSoonTesting: {
      count: closingCount,
      items: closingRows.map((r) => ({
        id: r.request.id,
        productName: r.request.productName,
        needCode: `NEED-${String(r.needId).padStart(4, "0")}`,
        needTitle: r.needTitle,
        deadlineAt: safeIso(testingDeadlineAt(r.request)),
        feedbackCount: closingFeedbackMap.get(r.request.id) ?? 0,
        testerTarget: r.request.testerTarget,
      })),
    },
    moderation: {
      openReports,
      resolvedReports,
      oldestOpenReportAt: oldestOpenReport ? safeIso(oldestOpenReport.createdAt) : null,
      pendingProposals,
      unverifiedCompletions,
      hiddenNeeds: needsHidden,
      hiddenProposals,
      hiddenComments,
      suspendedAccounts,
      lastModerationAt: lastModeration ? safeIso(lastModeration.createdAt) : null,
    },
  };
}

/* Owner daily brief (Step 24). One owner-only read that turns the real
   queues into a priority order for the day: held content first, then risk
   flags, reports, pending proposals, testing closing soon, stale needs,
   and finally new members and activity in a stated 24 hour window. Every
   count and age is computed from stored rows at request time; zero is a
   real zero. The brief never acts by itself: each row only points at the
   exact queue or record, and every moderation decision stays a separate
   deliberate owner action written to the moderation log. */
const dailyBriefPriority = z.object({
  key: z.enum([
    "holds",
    "flags",
    "reports",
    "pending_proposals",
    "testing_closing",
    "stale_needs",
    "new_members",
    "new_activity",
  ]),
  priority: z.number(),
  count: z.number(),
  oldestAt: z.string().nullable(),
  waitingSeconds: z.number().nullable(),
  nextAt: z.string().nullable(),
  nextTitle: z.string(),
  nextCode: z.string(),
  nextReason: z.string(),
  nextTargetType: z.string(),
  nextTargetId: z.number().nullable(),
  nextNeedId: z.number().nullable(),
  nextProposalId: z.number().nullable(),
  nextPublicId: z.string().nullable(),
  nextAuthorName: z.string(),
  nextCount: z.number().nullable(),
});
const dailyBriefResponse = z.object({
  generatedAt: z.string(),
  windowStart: z.string(),
  windowHours: z.number(),
  staleAfterDays: z.number(),
  closingWithinDays: z.number(),
  priorities: z.array(dailyBriefPriority),
  activity: z.object({
    total: z.number(),
    needs: z.number(),
    comments: z.number(),
    proposals: z.number(),
    supports: z.number(),
    follows: z.number(),
    testingRequests: z.number(),
    feedback: z.number(),
    reports: z.number(),
  }),
  newMembers: z.array(
    z.object({
      displayName: z.string(),
      publicId: z.string().nullable(),
      joinedAt: z.string(),
    }),
  ),
  backup: z.object({
    tracked: z.boolean(),
    lastCompleteJsonExportAt: z.string().nullable(),
    lastAnyExportAt: z.string().nullable(),
    ageSeconds: z.number().nullable(),
    reminderAfterDays: z.number(),
    due: z.boolean(),
  }),
  checklist: z.array(
    z.object({
      key: z.enum([
        "review_holds",
        "clear_reports",
        "pending_proposals",
        "closing_testing",
        "stale_needs",
        "backup",
      ]),
      status: z.enum(["attention", "clear", "due", "recorded"]),
      count: z.number(),
    }),
  ),
});
type DailyBriefResult = z.infer<typeof dailyBriefResponse>;
type DailyBriefPriority = z.infer<typeof dailyBriefPriority>;

async function ownerDailyBrief(
  ctx: Ctx,
  me: { key: string; fallbackName: string; isOwner: boolean },
): Promise<DailyBriefResult> {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  const dayMs = 24 * 60 * 60 * 1000;
  const windowStart = new Date(now.getTime() - dayMs);
  const staleAfterDays = 14;
  const closingWithinDays = 7;
  const staleCutoff = new Date(now.getTime() - staleAfterDays * dayMs);
  const closingHorizon = new Date(now.getTime() + closingWithinDays * dayMs);
  const visibleNeed = and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt));
  const countOf = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const waiting = (oldest: Date | null | undefined) =>
    isValidDate(oldest) ? Math.max(0, Math.floor((now.getTime() - oldest.getTime()) / 1000)) : null;
  const base = (
    key: DailyBriefPriority["key"],
    priority: number,
    count: number,
    oldestAt: Date | null,
  ): DailyBriefPriority => ({
    key,
    priority,
    count,
    oldestAt: safeIsoOrNull(oldestAt),
    waitingSeconds: count > 0 ? waiting(oldestAt) : null,
    nextAt: null,
    nextTitle: "",
    nextCode: "",
    nextReason: "",
    nextTargetType: "",
    nextTargetId: null,
    nextNeedId: null,
    nextProposalId: null,
    nextPublicId: null,
    nextAuthorName: "",
    nextCount: null,
  });

  const holdCondition = and(
    eq(schema.moderationHolds.status, "pending"),
    inArray(schema.moderationHolds.reason, [...HOLD_REASONS]),
  );
  const flagCondition = and(
    eq(schema.moderationHolds.status, "pending"),
    inArray(schema.moderationHolds.reason, [...FLAG_REASONS]),
  );
  const pendingProposalCondition = and(
    eq(schema.proposals.hidden, 0),
    inArray(schema.proposals.status, ["submitted", "under_review"]),
    isNull(schema.needs.withdrawnAt),
  );
  const closingCondition = and(
    openTestingCondition(now),
    sql`${effectiveDeadlineMsSql()} IS NOT NULL AND ${effectiveDeadlineMsSql()} <= ${closingHorizon.getTime()}`, 
    eq(schema.proposals.hidden, 0),
    ne(schema.proposals.status, "completed"),
    ne(schema.proposals.status, "cancelled"),
    visibleNeed,
  );
  const staleCondition = and(
    visibleNeed,
    lte(schema.needs.createdAt, staleCutoff),
    notExists(
      db
        .select({ id: schema.proposals.id })
        .from(schema.proposals)
        .where(and(eq(schema.proposals.needId, schema.needs.id), eq(schema.proposals.hidden, 0))),
    ),
  );
  const newMemberCondition = and(
    and(gte(schema.profiles.createdAt, windowStart), lte(schema.profiles.createdAt, now)),
    ne(schema.profiles.identityKey, me.key),
  );

  const [
    holdCount, flagCount, reportCount, pendingCount, closingCount, staleCount, newMemberCount,
    oldestHoldRows, oldestFlagRows, oldestReportRows, oldestPendingRows,
    soonestClosingRows, oldestClosingRows, oldestStaleRows,
    newestMemberRows, oldestMemberRows,
  ] = await Promise.all([
    countOf(db.select({ n: count() }).from(schema.moderationHolds).where(holdCondition)),
    countOf(db.select({ n: count() }).from(schema.moderationHolds).where(flagCondition)),
    countOf(db.select({ n: count() }).from(schema.reports).where(eq(schema.reports.status, "open"))),
    countOf(
      db
        .select({ n: count() })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(pendingProposalCondition),
    ),
    countOf(
      db
        .select({ n: count() })
        .from(schema.testingRequests)
        .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(closingCondition),
    ),
    countOf(db.select({ n: count() }).from(schema.needs).where(staleCondition)),
    countOf(db.select({ n: count() }).from(schema.profiles).where(newMemberCondition)),
    db.select().from(schema.moderationHolds).where(holdCondition)
      .orderBy(asc(schema.moderationHolds.createdAt), asc(schema.moderationHolds.id)).limit(1),
    db.select().from(schema.moderationHolds).where(flagCondition)
      .orderBy(asc(schema.moderationHolds.createdAt), asc(schema.moderationHolds.id)).limit(1),
    db.select().from(schema.reports).where(eq(schema.reports.status, "open"))
      .orderBy(asc(schema.reports.createdAt), asc(schema.reports.id)).limit(1),
    db.select({ proposal: schema.proposals, needTitle: schema.needs.title })
      .from(schema.proposals)
      .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
      .where(pendingProposalCondition)
      .orderBy(asc(schema.proposals.createdAt), asc(schema.proposals.id)).limit(1),
    db.select({ request: schema.testingRequests, needId: schema.needs.id, needTitle: schema.needs.title })
      .from(schema.testingRequests)
      .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
      .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
      .where(closingCondition)
      .orderBy(asc(effectiveDeadlineMsSql()), asc(schema.testingRequests.id)).limit(1),
    db.select({ createdAt: schema.testingRequests.createdAt })
      .from(schema.testingRequests)
      .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
      .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
      .where(closingCondition)
      .orderBy(asc(schema.testingRequests.createdAt), asc(schema.testingRequests.id)).limit(1),
    db.select().from(schema.needs).where(staleCondition)
      .orderBy(asc(schema.needs.createdAt), asc(schema.needs.id)).limit(1),
    db.select().from(schema.profiles).where(newMemberCondition)
      .orderBy(desc(schema.profiles.createdAt), desc(schema.profiles.identityKey)).limit(5),
    db.select({ createdAt: schema.profiles.createdAt }).from(schema.profiles).where(newMemberCondition)
      .orderBy(asc(schema.profiles.createdAt), asc(schema.profiles.identityKey)).limit(1),
  ]);
  const oldestHold = oldestHoldRows[0] ?? null;
  const oldestFlag = oldestFlagRows[0] ?? null;
  const oldestReport = oldestReportRows[0] ?? null;
  const oldestPending = oldestPendingRows[0] ?? null;
  const soonestClosing = soonestClosingRows[0] ?? null;
  const oldestStale = oldestStaleRows[0] ?? null;

  const names = await nameMap(ctx, [
    ...(oldestHold ? [oldestHold.authorKey] : []),
    ...(oldestFlag ? [oldestFlag.authorKey] : []),
    ...(oldestReport ? [oldestReport.reporterKey] : []),
    ...(oldestPending ? [oldestPending.proposal.builderKey] : []),
  ]);
  const holdTarget = async (hold: typeof schema.moderationHolds.$inferSelect | null) => {
    if (!hold || !hold.targetId) return { title: "", needId: null as number | null, proposalId: null as number | null };
    if (hold.targetType === "need") {
      const [row] = await db.select({ title: schema.needs.title }).from(schema.needs)
        .where(eq(schema.needs.id, hold.targetId)).limit(1);
      return { title: row?.title ?? "", needId: hold.targetId, proposalId: null };
    }
    if (hold.targetType === "proposal") {
      const [row] = await db.select({ title: schema.proposals.title, needId: schema.proposals.needId })
        .from(schema.proposals).where(eq(schema.proposals.id, hold.targetId)).limit(1);
      return { title: row?.title ?? "", needId: row?.needId ?? null, proposalId: hold.targetId };
    }
    if (hold.targetType === "comment") {
      const [row] = await db.select({ content: schema.comments.content, needId: schema.comments.needId })
        .from(schema.comments).where(eq(schema.comments.id, hold.targetId)).limit(1);
      return { title: row ? previewText(row.content, 160) : "", needId: row?.needId ?? null, proposalId: null };
    }
    return { title: "", needId: null, proposalId: null };
  };
  const [holdNext, flagNext] = await Promise.all([holdTarget(oldestHold), holdTarget(oldestFlag)]);
  const reportNeedId = !oldestReport
    ? null
    : oldestReport.targetType === "need"
      ? oldestReport.targetId
      : oldestReport.targetType === "comment"
        ? ((await db.select({ needId: schema.comments.needId }).from(schema.comments)
            .where(eq(schema.comments.id, oldestReport.targetId)).limit(1))[0]?.needId ?? null)
        : ((await db.select({ needId: schema.proposals.needId }).from(schema.proposals)
            .where(eq(schema.proposals.id, oldestReport.targetId)).limit(1))[0]?.needId ?? null);
  const briefProfiles = await profileInfoMap(ctx, [
    ...(oldestHold ? [oldestHold.authorKey] : []),
    ...(oldestFlag ? [oldestFlag.authorKey] : []),
  ]);

  const [closingFeedbackCount, staleSupporterCount] = await Promise.all([
    soonestClosing
      ? countOf(db.select({ n: count() }).from(schema.feedback)
          .where(
            and(
              eq(schema.feedback.testingRequestId, soonestClosing.request.id),
              lte(schema.feedback.createdAt, now),
              inArray(schema.feedback.solvedProblem, ["yes", "partly", "no"]),
              inArray(schema.feedback.easyToUse, ["yes", "partly", "no"]),
              inArray(schema.feedback.useAgain, ["yes", "maybe", "no"]),
            ),
          ))
      : Promise.resolve(0),
    oldestStale
      ? countOf(db.select({ n: count() }).from(schema.supports)
          .where(eq(schema.supports.needId, oldestStale.id)))
      : Promise.resolve(0),
  ]);

  const [
    activityNeeds, activityComments, activityProposals, activitySupports,
    activityFollows, activityTesting, activityFeedback, activityReports,
    firstNeed, firstComment, firstProposal, firstSupport,
    firstFollow, firstTesting, firstFeedback, firstReport,
  ] = await Promise.all([
    countOf(db.select({ n: count() }).from(schema.needs).where(and(gte(schema.needs.createdAt, windowStart), lte(schema.needs.createdAt, now)))),
    countOf(db.select({ n: count() }).from(schema.comments)
      .where(and(isNull(schema.comments.deletedAt), and(gte(schema.comments.createdAt, windowStart), lte(schema.comments.createdAt, now))))),
    countOf(db.select({ n: count() }).from(schema.proposals).where(and(gte(schema.proposals.createdAt, windowStart), lte(schema.proposals.createdAt, now)))),
    countOf(db.select({ n: count() }).from(schema.supports).where(and(gte(schema.supports.createdAt, windowStart), lte(schema.supports.createdAt, now)))),
    countOf(db.select({ n: count() }).from(schema.follows)
      .where(and(eq(schema.follows.active, 1), and(gte(schema.follows.updatedAt, windowStart), lte(schema.follows.updatedAt, now))))),
    countOf(db.select({ n: count() }).from(schema.testingRequests).where(and(gte(schema.testingRequests.createdAt, windowStart), lte(schema.testingRequests.createdAt, now)))),
    countOf(db.select({ n: count() }).from(schema.feedback).where(and(gte(schema.feedback.createdAt, windowStart), lte(schema.feedback.createdAt, now)))),
    countOf(db.select({ n: count() }).from(schema.reports).where(and(gte(schema.reports.createdAt, windowStart), lte(schema.reports.createdAt, now)))),
    db.select({ at: schema.needs.createdAt }).from(schema.needs)
      .where(and(gte(schema.needs.createdAt, windowStart), lte(schema.needs.createdAt, now))).orderBy(asc(schema.needs.createdAt)).limit(1),
    db.select({ at: schema.comments.createdAt }).from(schema.comments)
      .where(and(isNull(schema.comments.deletedAt), and(gte(schema.comments.createdAt, windowStart), lte(schema.comments.createdAt, now))))
      .orderBy(asc(schema.comments.createdAt)).limit(1),
    db.select({ at: schema.proposals.createdAt }).from(schema.proposals)
      .where(and(gte(schema.proposals.createdAt, windowStart), lte(schema.proposals.createdAt, now))).orderBy(asc(schema.proposals.createdAt)).limit(1),
    db.select({ at: schema.supports.createdAt }).from(schema.supports)
      .where(and(gte(schema.supports.createdAt, windowStart), lte(schema.supports.createdAt, now))).orderBy(asc(schema.supports.createdAt)).limit(1),
    db.select({ at: schema.follows.updatedAt }).from(schema.follows)
      .where(and(eq(schema.follows.active, 1), and(gte(schema.follows.updatedAt, windowStart), lte(schema.follows.updatedAt, now))))
      .orderBy(asc(schema.follows.updatedAt)).limit(1),
    db.select({ at: schema.testingRequests.createdAt }).from(schema.testingRequests)
      .where(and(gte(schema.testingRequests.createdAt, windowStart), lte(schema.testingRequests.createdAt, now))).orderBy(asc(schema.testingRequests.createdAt)).limit(1),
    db.select({ at: schema.feedback.createdAt }).from(schema.feedback)
      .where(and(gte(schema.feedback.createdAt, windowStart), lte(schema.feedback.createdAt, now))).orderBy(asc(schema.feedback.createdAt)).limit(1),
    db.select({ at: schema.reports.createdAt }).from(schema.reports)
      .where(and(gte(schema.reports.createdAt, windowStart), lte(schema.reports.createdAt, now))).orderBy(asc(schema.reports.createdAt)).limit(1),
  ]);
  const activityTotal =
    activityNeeds + activityComments + activityProposals + activitySupports +
    activityFollows + activityTesting + activityFeedback + activityReports;
  const activityOldest = [
    firstNeed[0]?.at, firstComment[0]?.at, firstProposal[0]?.at, firstSupport[0]?.at,
    firstFollow[0]?.at, firstTesting[0]?.at, firstFeedback[0]?.at, firstReport[0]?.at,
  ].filter((d): d is Date => Boolean(d)).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

  // Export tracking is honest because every owner export part is written to
  // the moderation log; only a completed JSON export counts as a backup.
  const [lastCompleteJsonRows, lastAnyExportRows] = await Promise.all([
    db.select({ createdAt: schema.moderationLog.createdAt }).from(schema.moderationLog)
      .where(and(
        eq(schema.moderationLog.action, "owner_export"),
        eq(schema.moderationLog.targetId, "json"),
        like(schema.moderationLog.details, "complete %"),
      ))
      .orderBy(desc(schema.moderationLog.id)).limit(1),
    db.select({ createdAt: schema.moderationLog.createdAt }).from(schema.moderationLog)
      .where(eq(schema.moderationLog.action, "owner_export"))
      .orderBy(desc(schema.moderationLog.id)).limit(1),
  ]);
  const lastCompleteJson = lastCompleteJsonRows[0]?.createdAt ?? null;
  const backupAgeSeconds = waiting(lastCompleteJson);
  const reminderAfterDays = 7;
  const backupDue =
    !isValidDate(lastCompleteJson) ||
    lastCompleteJson.getTime() > now.getTime() + 5 * 60_000 ||
    (backupAgeSeconds ?? 0) > reminderAfterDays * 24 * 60 * 60;

  const priorities: DailyBriefPriority[] = [
    {
      ...base("holds", 1, holdCount, oldestHold?.createdAt ?? null),
      nextTitle: holdNext.title,
      nextCode: holdNext.needId ? `NEED-${String(holdNext.needId).padStart(4, "0")}` : "",
      nextReason: oldestHold?.reason ?? "",
      nextTargetType: oldestHold?.targetType ?? "",
      nextTargetId: oldestHold?.targetId ?? null,
      nextNeedId: holdNext.needId,
      nextProposalId: holdNext.proposalId,
      nextPublicId: oldestHold ? (briefProfiles.get(oldestHold.authorKey)?.publicId ?? null) : null,
      nextAuthorName: oldestHold ? displayName(names, oldestHold.authorKey, me) : "",
    },
    {
      ...base("flags", 2, flagCount, oldestFlag?.createdAt ?? null),
      nextTitle: flagNext.title,
      nextCode: flagNext.needId ? `NEED-${String(flagNext.needId).padStart(4, "0")}` : "",
      nextReason: oldestFlag?.reason ?? "",
      nextTargetType: oldestFlag?.targetType ?? "",
      nextTargetId: oldestFlag?.targetId ?? null,
      nextNeedId: flagNext.needId,
      nextProposalId: flagNext.proposalId,
      nextPublicId: oldestFlag ? (briefProfiles.get(oldestFlag.authorKey)?.publicId ?? null) : null,
      nextAuthorName: oldestFlag ? displayName(names, oldestFlag.authorKey, me) : "",
    },
    {
      ...base("reports", 3, reportCount, oldestReport?.createdAt ?? null),
      nextReason: oldestReport?.reason ?? "",
      nextTargetType: oldestReport?.targetType ?? "",
      nextTargetId: oldestReport?.targetId ?? null,
      nextNeedId: reportNeedId,
      nextProposalId: oldestReport?.targetType === "proposal" ? oldestReport.targetId : null,
      nextAuthorName: oldestReport ? displayName(names, oldestReport.reporterKey, me) : "",
    },
    {
      ...base("pending_proposals", 4, pendingCount, oldestPending?.proposal.createdAt ?? null),
      nextTitle: oldestPending?.proposal.title ?? "",
      nextCode: oldestPending ? `NEED-${String(oldestPending.proposal.needId).padStart(4, "0")}` : "",
      nextNeedId: oldestPending?.proposal.needId ?? null,
      nextProposalId: oldestPending?.proposal.id ?? null,
      nextAuthorName: oldestPending ? displayName(names, oldestPending.proposal.builderKey, me) : "",
    },
    {
      ...base("testing_closing", 5, closingCount, oldestClosingRows[0]?.createdAt ?? null),
      nextAt: soonestClosing ? safeIsoOrNull(testingDeadlineAt(soonestClosing.request)) : null,
      nextTitle: soonestClosing?.request.productName ?? "",
      nextCode: soonestClosing ? `NEED-${String(soonestClosing.needId).padStart(4, "0")}` : "",
      nextNeedId: soonestClosing?.needId ?? null,
      nextProposalId: soonestClosing?.request.proposalId ?? null,
      nextCount: soonestClosing ? closingFeedbackCount : null,
    },
    {
      ...base("stale_needs", 6, staleCount, oldestStale?.createdAt ?? null),
      nextTitle: oldestStale?.title ?? "",
      nextCode: oldestStale ? `NEED-${String(oldestStale.id).padStart(4, "0")}` : "",
      nextNeedId: oldestStale?.id ?? null,
      nextCount: oldestStale ? staleSupporterCount : null,
    },
    {
      ...base("new_members", 7, newMemberCount, oldestMemberRows[0]?.createdAt ?? null),
      nextAt: safeIsoOrNull(newestMemberRows[0]?.createdAt),
      nextTitle: newestMemberRows[0]?.displayName ?? "",
      nextPublicId: newestMemberRows[0]?.publicId ?? null,
    },
    base("new_activity", 8, activityTotal, activityOldest),
  ];

  return {
    generatedAt: now.toISOString(),
    windowStart: windowStart.toISOString(),
    windowHours: 24,
    staleAfterDays,
    closingWithinDays,
    priorities,
    activity: {
      total: activityTotal,
      needs: activityNeeds,
      comments: activityComments,
      proposals: activityProposals,
      supports: activitySupports,
      follows: activityFollows,
      testingRequests: activityTesting,
      feedback: activityFeedback,
      reports: activityReports,
    },
    newMembers: newestMemberRows.map((row) => ({
      displayName: row.displayName,
      publicId: row.publicId,
      joinedAt: safeIso(row.createdAt),
    })),
    backup: {
      tracked: true,
      lastCompleteJsonExportAt: safeIsoOrNull(lastCompleteJson),
      lastAnyExportAt: safeIsoOrNull(lastAnyExportRows[0]?.createdAt),
      ageSeconds: backupAgeSeconds,
      reminderAfterDays,
      due: backupDue,
    },
    checklist: [
      { key: "review_holds", status: holdCount + flagCount > 0 ? "attention" : "clear", count: holdCount + flagCount },
      { key: "clear_reports", status: reportCount > 0 ? "attention" : "clear", count: reportCount },
      { key: "pending_proposals", status: pendingCount > 0 ? "attention" : "clear", count: pendingCount },
      { key: "closing_testing", status: closingCount > 0 ? "attention" : "clear", count: closingCount },
      { key: "stale_needs", status: staleCount > 0 ? "attention" : "clear", count: staleCount },
      { key: "backup", status: backupDue ? "due" : "recorded", count: backupDue ? 1 : 0 },
    ],
  };
}

/* Export continuation (Step 22). An export is a snapshot: the first call
   records the largest row key in every table, and each call returns at
   most pageSize rows per table after the previous chunk's last key.
   Rows created after the snapshot are excluded, exact snapshot totals are
   carried in every part, and nextCursor is null only when every table is
   complete. There is no silent row cap. The client follows continuations
   and merges them into one download; an API caller that stops early holds
   a part whose content and response both say it is incomplete. Step 41:
   continuations are server-held sessions the client cannot forge or edit,
   and a snapshot hash rechecked at completion refuses the export plainly
   if records were edited, deleted or replaced while it was prepared, so a
   mixed file is never stamped complete or recorded as a backup. */

const exportResponse = z.object({
  filename: z.string(),
  contentType: z.string(),
  content: z.string(),
  exportedAt: z.string(),
  rowCounts: z.array(z.object({ table: z.string(), rows: z.number() })),
  totalRowCounts: z.array(z.object({ table: z.string(), rows: z.number() })),
  truncatedTables: z.array(z.string()),
  nextCursor: z.string().nullable(),
  complete: z.boolean(),
});

type ExportResult = z.infer<typeof exportResponse>;
type ExportState = {
  v: 1;
  kind: "owner" | "member";
  format: string;
  issuedAt: number;
  snapshot: Record<string, number>;
  after: Record<string, number>;
  counts: Record<string, number>;
  totals: Record<string, number>;
  notificationsExcludedCount: number;
  // Hash of every stored row inside the snapshot bounds, taken when the
  // export starts and rechecked when it completes (Step 41). A row edited,
  // deleted or replaced under a reused rowid during the export changes the
  // hash, and the export refuses instead of stamping a mixed file complete.
  hash: string;
};

function isoOrNull(d: Date | null | undefined): string | null {
  return safeIsoOrNull(d);
}

/** One CSV cell: spreadsheet formula prefixes are neutralised, and commas,
 *  quotes and line breaks are quoted with doubled inner quotes. */
function csvCell(value: string | number | boolean | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  // Spreadsheet formula prefixes are neutralised even after leading spaces
  // or line breaks, which spreadsheet apps trim before evaluating. Only
  // text cells are guarded: a real negative number stays a number.
  if (typeof value === "string" && /^\s*[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

function toCsv(headers: string[], rows: (string | number | boolean | null)[][]): string {
  // A UTF-8 BOM so spreadsheet apps open Chinese text correctly instead of
  // guessing a legacy encoding.
  return "\uFEFF" + [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

async function publicRefMap(ctx: Ctx, keys: string[]) {
  const result = new Map<string, { publicId: string | null; displayName: string }>();
  const db = ctx.db<typeof schema>();
  for (const part of chunks([...new Set(keys)])) {
    const rows = await db
      .select({
        identityKey: schema.profiles.identityKey,
        publicId: schema.profiles.publicId,
        displayName: schema.profiles.displayName,
      })
      .from(schema.profiles)
      .where(inArray(schema.profiles.identityKey, part));
    for (const r of rows)
      result.set(r.identityKey, {
        publicId: validPublicId(r.publicId) ? r.publicId : null,
        displayName: publicDisplayName(r.displayName),
      });
  }
  return result;
}

function personRef(
  refs: Map<string, { publicId: string | null; displayName: string }>,
  key: string,
): { publicId: string | null; displayName: string } {
  return refs.get(key) ?? { publicId: null, displayName: "Community member" };
}

/* Export continuations are server-held sessions (Step 41). The cursor the
   client carries is an opaque token plus a part number; the snapshot state
   itself never leaves the server. A forged or edited cursor therefore
   cannot claim completeness, shrink totals or the snapshot, refresh its
   own expiry, cross formats or kinds, or continue another member's export:
   the token must exist, belong to this identity, kind and format, be
   unexpired, and name either the next part or the part just served. The
   just-served part replays identically, so a lost response retries safely
   instead of skipping rows; anything older refuses. */
type ExportSessionCtx = { token: string | null; servedPart: number; replay: boolean };

const EXPORT_SESSION_TTL_MS = 60 * 60 * 1000;
const EXPORT_CHANGED_MESSAGE =
  "Records changed while this export was being prepared. Start the export again so the file is one snapshot.";
const EXPORT_CURSOR_MESSAGE =
  "This export continuation is no longer valid. Start the export again.";

function validExportState(value: unknown): value is ExportState {
  const parsed = value as Partial<ExportState> | null;
  const recordOk = (entry: unknown) =>
    Boolean(entry) &&
    typeof entry === "object" &&
    !Array.isArray(entry) &&
    Object.keys(entry as Record<string, unknown>).length <= 32 &&
    Object.values(entry as Record<string, unknown>).every(
      (v) => typeof v === "number" && Number.isInteger(v) && v >= 0,
    );
  return Boolean(
    parsed &&
    parsed.v === 1 &&
    (parsed.kind === "owner" || parsed.kind === "member") &&
    typeof parsed.format === "string" &&
    Number.isInteger(parsed.issuedAt) &&
    Number.isInteger(parsed.notificationsExcludedCount) &&
    (parsed.notificationsExcludedCount ?? -1) >= 0 &&
    typeof parsed.hash === "string" &&
    recordOk(parsed.snapshot) &&
    recordOk(parsed.after) &&
    recordOk(parsed.counts) &&
    recordOk(parsed.totals),
  );
}

async function loadExportSession(
  ctx: Ctx,
  cursorRaw: string,
  kind: "owner" | "member",
  format: string,
  identityKey: string,
): Promise<{ state: ExportState | null; session: ExportSessionCtx }> {
  if (!cursorRaw) return { state: null, session: { token: null, servedPart: 0, replay: false } };
  try {
    const parsed = decodeOpaque(cursorRaw) as { t?: unknown; p?: unknown };
    if (typeof parsed.t !== "string" || !/^[0-9a-f]{48}$/.test(parsed.t) ||
        !Number.isInteger(parsed.p) || (parsed.p as number) < 1)
      throw new Error("invalid export cursor");
    const db = ctx.db<typeof schema>();
    const [row] = await db
      .select()
      .from(schema.exportSessions)
      .where(eq(schema.exportSessions.token, parsed.t))
      .limit(1);
    if (
      !row ||
      row.kind !== kind ||
      row.format !== format ||
      row.identityKey !== identityKey ||
      !isValidDate(row.expiresAt) ||
      row.expiresAt.getTime() <= Date.now()
    )
      throw new Error("invalid export cursor");
    const part = parsed.p as number;
    if (part === row.part) {
      const state = JSON.parse(row.state) as unknown;
      if (!validExportState(state) || state.kind !== kind || state.format !== format)
        throw new Error("invalid export cursor");
      return { state, session: { token: row.token, servedPart: part, replay: false } };
    }
    if (part === row.part - 1 && row.lastState) {
      const state = JSON.parse(row.lastState) as unknown;
      if (!validExportState(state) || state.kind !== kind || state.format !== format)
        throw new Error("invalid export cursor");
      return { state, session: { token: row.token, servedPart: part, replay: true } };
    }
    throw new Error("invalid export cursor");
  } catch {
    throw new Error(EXPORT_CURSOR_MESSAGE);
  }
}

/** Persist the served part and return the next cursor, or null when the
    export is complete. A replay writes nothing and reissues the same
    cursor the original part carried. */
async function settleExportSession(
  ctx: Ctx,
  session: ExportSessionCtx,
  kind: "owner" | "member",
  format: string,
  identityKey: string,
  servedState: ExportState,
  nextState: ExportState,
  complete: boolean,
): Promise<string | null> {
  const db = ctx.db<typeof schema>();
  if (session.replay && session.token)
    return complete ? null : encodeOpaque({ t: session.token, p: session.servedPart + 1 });
  if (!session.token) {
    if (complete) return null;
    // Opportunistic cleanup of expired sessions; live ones are untouched.
    await db.delete(schema.exportSessions).where(lt(schema.exportSessions.expiresAt, new Date()));
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const token = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    await db.insert(schema.exportSessions).values({
      token,
      kind,
      format,
      identityKey,
      state: JSON.stringify(nextState),
      lastState: JSON.stringify(servedState),
      part: 1,
      expiresAt: new Date(servedState.issuedAt + EXPORT_SESSION_TTL_MS),
    });
    return encodeOpaque({ t: token, p: 1 });
  }
  await db
    .update(schema.exportSessions)
    .set({
      state: JSON.stringify(nextState),
      lastState: JSON.stringify(servedState),
      part: session.servedPart + 1,
    })
    .where(eq(schema.exportSessions.token, session.token));
  return complete ? null : encodeOpaque({ t: session.token, p: session.servedPart + 1 });
}

/* Snapshot integrity hash (Step 41): FNV-1a over every stored row inside
   the snapshot bounds, read in bounded chunks. Table names and filters
   come only from fixed export definitions in this file. */
type ExportHashSpec = {
  table: string;
  bound: number;
  filter: ReturnType<typeof sql> | null;
};

async function hashExportSnapshot(ctx: Ctx, specs: ExportHashSpec[]): Promise<string> {
  const db = ctx.db<typeof schema>();
  let hash = 0xcbf29ce484222325n;
  const mix = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      hash ^= BigInt(text.charCodeAt(i));
      hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
    }
  };
  for (const spec of specs) {
    mix(`|${spec.table}|`);
    let after = 0;
    for (;;) {
      const rows = await db.all<Record<string, unknown>>(
        sql`SELECT *, rowid AS __rk FROM ${sql.raw(spec.table)}
            WHERE rowid > ${after} AND rowid <= ${spec.bound}
            ${spec.filter ? sql`AND (${spec.filter})` : sql``}
            ORDER BY rowid LIMIT 200`,
      );
      if (rows.length === 0) break;
      for (const row of rows) mix(JSON.stringify(row));
      after = Number(rows[rows.length - 1]?.__rk ?? after);
      if (rows.length < 200) break;
    }
  }
  return hash.toString(16).padStart(16, "0");
}

/** Refuse, plainly, when the records moved under the export: a deleted row
    stalls the counts below the snapshot totals, a replaced row pushes them
    past, and any edit, delete or replacement inside the bounds changes the
    completion hash. The client discards the parts; nothing is stamped
    complete and no backup is recorded. */
async function verifyExportSnapshot(
  ctx: Ctx,
  specs: ExportHashSpec[],
  state: ExportState,
  finished: { complete: boolean; exportedCounts: Record<string, number> },
  chunkList: ExportTableChunk[],
): Promise<void> {
  const countsMoved = Object.entries(finished.exportedCounts).some(
    ([table, n]) => n > (state.totals[table] ?? 0),
  );
  const stalled = !finished.complete && chunkList.every((chunk) => !chunk.hasMore);
  if (countsMoved || stalled) throw new Error(EXPORT_CHANGED_MESSAGE);
  if (finished.complete && (await hashExportSnapshot(ctx, specs)) !== state.hash)
    throw new Error(EXPORT_CHANGED_MESSAGE);
}

async function exportSnapshotMax(ctx: Ctx, tables: string[]): Promise<Record<string, number>> {
  const db = ctx.db<typeof schema>();
  const snapshot: Record<string, number> = {};
  for (const table of tables) {
    // Table names come only from fixed export table lists in this file.
    const rows = await db.all<{ maxKey: number }>(
      sql`SELECT coalesce(max(rowid), 0) AS maxKey FROM ${sql.raw(table)}`,
    );
    snapshot[table] = rows[0]?.maxKey ?? 0;
  }
  return snapshot;
}

function takeExportChunk<T extends { key: number }>(rows: T[], pageSize: number) {
  const hasMore = rows.length > pageSize;
  const taken = hasMore ? rows.slice(0, pageSize) : rows;
  return { rows: taken, hasMore, lastKey: taken[taken.length - 1]?.key ?? null };
}

type ExportTableChunk = {
  table: string;
  rows: unknown[];
  hasMore: boolean;
  lastKey: number | null;
};

function finishExportState(state: ExportState, chunksByTable: ExportTableChunk[]) {
  const nextAfter = { ...state.after };
  const nextCounts = { ...state.counts };
  const incomplete: string[] = [];
  for (const chunk of chunksByTable) {
    if (chunk.lastKey !== null) nextAfter[chunk.table] = chunk.lastKey;
    nextCounts[chunk.table] = (nextCounts[chunk.table] ?? 0) + chunk.rows.length;
    if (chunk.hasMore || (nextCounts[chunk.table] ?? 0) < (state.totals[chunk.table] ?? 0))
      incomplete.push(chunk.table);
  }
  const complete = incomplete.length === 0;
  const nextState: ExportState = { ...state, after: nextAfter, counts: nextCounts };
  return { complete, incomplete, nextState, exportedCounts: nextCounts };
}

async function ownerExport(
  ctx: Ctx,
  format: string,
  cursorRaw: string,
  pageSize: number,
  identityKey: string,
): Promise<ExportResult> {
  const db = ctx.db<typeof schema>();
  const allTables = [
    "profiles", "needs", "supports", "comments", "proposals", "milestones",
    "progressUpdates", "testingRequests", "feedback", "timelineEvents", "reports",
    "follows", "suspensions", "moderationLog", "moderationHolds", "linkChecks",
  ];
  const sqlTable: Record<string, string> = {
  profiles: "profiles",
  needs: "needs",
  supports: "supports",
  comments: "comments",
  proposals: "proposals",
  milestones: "milestones",
  progressUpdates: "progress_updates",
  testingRequests: "testing_requests",
  feedback: "feedback",
  timelineEvents: "timeline_events",
  reports: "reports",
  follows: "follows",
  suspensions: "suspensions",
  moderationLog: "moderation_log",
  moderationHolds: "moderation_holds",
  linkChecks: "link_checks",
  };
  const wantedTables =
    format === "json"
      ? allTables
      : format === "csv_needs"
        ? ["needs"]
        : format === "csv_proposals"
          ? ["proposals"]
          : format === "csv_feedback"
            ? ["feedback"]
            : format === "csv_history"
              ? ["timelineEvents"]
              : [];
  if (wantedTables.length === 0) throw new Error("Unknown export format.");
  const loaded = await loadExportSession(ctx, cursorRaw, "owner", format, identityKey);
  let state = loaded.state;
  if (!state) {
    const snapshot = await exportSnapshotMax(ctx, wantedTables.map((table) => sqlTable[table] ?? table));
    const snapshotByTable: Record<string, number> = {};
    const totals: Record<string, number> = {};
    for (const table of wantedTables) {
      const maxKey = snapshot[sqlTable[table] ?? table] ?? 0;
      snapshotByTable[table] = maxKey;
      const rows = await db.all<{ n: number }>(
        sql`SELECT COUNT(*) AS n FROM ${sql.raw(sqlTable[table] ?? table)} WHERE rowid <= ${maxKey}`,
      );
      totals[table] = rows[0]?.n ?? 0;
    }
    const [notificationRow] = await db.select({ n: count() }).from(schema.notifications);
    state = {
      v: 1,
      kind: "owner",
      format,
      issuedAt: Date.now(),
      snapshot: snapshotByTable,
      after: Object.fromEntries(wantedTables.map((table) => [table, 0])),
      counts: Object.fromEntries(wantedTables.map((table) => [table, 0])),
      totals,
      notificationsExcludedCount: notificationRow?.n ?? 0,
      hash: await hashExportSnapshot(
        ctx,
        wantedTables.map((table) => ({
          table: sqlTable[table] ?? table,
          bound: snapshotByTable[table] ?? 0,
          filter: null,
        })),
      ),
    };
  }
  // One export time for every part: the snapshot moment, so a replayed part
  // is byte-identical and the merged file names when its records were read.
  const exportedAt = new Date(state.issuedAt);
  const stamp = exportedAt.toISOString().slice(0, 10);
  const hashSpecs: ExportHashSpec[] = wantedTables.map((table) => ({
    table: sqlTable[table] ?? table,
    bound: state.snapshot[table] ?? 0,
    filter: null,
  }));
  const after = (table: string) => state.after[table] ?? 0;
  const upto = (table: string) => state.snapshot[table] ?? 0;
  const limit = pageSize + 1;
  const fetchers: Record<string, () => Promise<{ key: number; row: never }[]>> = {
    profiles: async () =>
      (await db.select({ key: sql<number>`rowid`, row: schema.profiles }).from(schema.profiles)
        .where(sql`rowid > ${after("profiles")} AND rowid <= ${upto("profiles")}`)
        .orderBy(sql`rowid`).limit(limit)) as never,
    needs: async () =>
      (await db.select({ key: schema.needs.id, row: schema.needs }).from(schema.needs)
        .where(and(gt(schema.needs.id, after("needs")), lte(schema.needs.id, upto("needs"))))
        .orderBy(asc(schema.needs.id)).limit(limit)) as never,
    supports: async () =>
      (await db.select({ key: schema.supports.id, row: schema.supports }).from(schema.supports)
        .where(and(gt(schema.supports.id, after("supports")), lte(schema.supports.id, upto("supports"))))
        .orderBy(asc(schema.supports.id)).limit(limit)) as never,
    comments: async () =>
      (await db.select({ key: schema.comments.id, row: schema.comments }).from(schema.comments)
        .where(and(gt(schema.comments.id, after("comments")), lte(schema.comments.id, upto("comments"))))
        .orderBy(asc(schema.comments.id)).limit(limit)) as never,
    proposals: async () =>
      (await db.select({ key: schema.proposals.id, row: schema.proposals }).from(schema.proposals)
        .where(and(gt(schema.proposals.id, after("proposals")), lte(schema.proposals.id, upto("proposals"))))
        .orderBy(asc(schema.proposals.id)).limit(limit)) as never,
    milestones: async () =>
      (await db.select({ key: schema.milestones.id, row: schema.milestones }).from(schema.milestones)
        .where(and(gt(schema.milestones.id, after("milestones")), lte(schema.milestones.id, upto("milestones"))))
        .orderBy(asc(schema.milestones.id)).limit(limit)) as never,
    progressUpdates: async () =>
      (await db.select({ key: schema.progressUpdates.id, row: schema.progressUpdates }).from(schema.progressUpdates)
        .where(and(gt(schema.progressUpdates.id, after("progressUpdates")), lte(schema.progressUpdates.id, upto("progressUpdates"))))
        .orderBy(asc(schema.progressUpdates.id)).limit(limit)) as never,
    testingRequests: async () =>
      (await db.select({ key: schema.testingRequests.id, row: schema.testingRequests }).from(schema.testingRequests)
        .where(and(gt(schema.testingRequests.id, after("testingRequests")), lte(schema.testingRequests.id, upto("testingRequests"))))
        .orderBy(asc(schema.testingRequests.id)).limit(limit)) as never,
    feedback: async () =>
      (await db.select({ key: schema.feedback.id, row: schema.feedback }).from(schema.feedback)
        .where(and(gt(schema.feedback.id, after("feedback")), lte(schema.feedback.id, upto("feedback"))))
        .orderBy(asc(schema.feedback.id)).limit(limit)) as never,
    timelineEvents: async () =>
      (await db.select({ key: schema.timelineEvents.id, row: schema.timelineEvents }).from(schema.timelineEvents)
        .where(and(gt(schema.timelineEvents.id, after("timelineEvents")), lte(schema.timelineEvents.id, upto("timelineEvents"))))
        .orderBy(asc(schema.timelineEvents.id)).limit(limit)) as never,
    reports: async () =>
      (await db.select({ key: schema.reports.id, row: schema.reports }).from(schema.reports)
        .where(and(gt(schema.reports.id, after("reports")), lte(schema.reports.id, upto("reports"))))
        .orderBy(asc(schema.reports.id)).limit(limit)) as never,
    follows: async () =>
      (await db.select({ key: schema.follows.id, row: schema.follows }).from(schema.follows)
        .where(and(gt(schema.follows.id, after("follows")), lte(schema.follows.id, upto("follows"))))
        .orderBy(asc(schema.follows.id)).limit(limit)) as never,
    suspensions: async () =>
      (await db.select({ key: sql<number>`rowid`, row: schema.suspensions }).from(schema.suspensions)
        .where(sql`rowid > ${after("suspensions")} AND rowid <= ${upto("suspensions")}`)
        .orderBy(sql`rowid`).limit(limit)) as never,
    moderationLog: async () =>
      (await db.select({ key: schema.moderationLog.id, row: schema.moderationLog }).from(schema.moderationLog)
        .where(and(gt(schema.moderationLog.id, after("moderationLog")), lte(schema.moderationLog.id, upto("moderationLog"))))
        .orderBy(asc(schema.moderationLog.id)).limit(limit)) as never,
    moderationHolds: async () =>
      (await db.select({ key: schema.moderationHolds.id, row: schema.moderationHolds }).from(schema.moderationHolds)
        .where(and(gt(schema.moderationHolds.id, after("moderationHolds")), lte(schema.moderationHolds.id, upto("moderationHolds"))))
        .orderBy(asc(schema.moderationHolds.id)).limit(limit)) as never,
    linkChecks: async () =>
      (await db.select({ key: sql<number>`rowid`, row: schema.linkChecks }).from(schema.linkChecks)
        .where(sql`rowid > ${after("linkChecks")} AND rowid <= ${upto("linkChecks")}`)
        .orderBy(sql`rowid`).limit(limit)) as never,
  };
  const rawByTable = new Map<string, { key: number; row: Record<string, unknown> }[]>();
  const chunkMeta = new Map<string, { hasMore: boolean; lastKey: number | null }>();
  for (const table of wantedTables) {
    const fetched = (await fetchers[table]?.()) ?? [];
    const chunk = takeExportChunk(fetched, pageSize);
    rawByTable.set(table, chunk.rows as { key: number; row: Record<string, unknown> }[]);
    chunkMeta.set(table, { hasMore: chunk.hasMore, lastKey: chunk.lastKey });
  }
  const rowsOf = <T,>(table: string): T[] =>
    (rawByTable.get(table) ?? []).map((entry) => entry.row as T);
  const identityKeys: string[] = [];
  const collect = (table: string, fields: string[]) => {
    for (const row of rowsOf<Record<string, unknown>>(table))
      for (const field of fields) if (typeof row[field] === "string") identityKeys.push(row[field] as string);
  };
  collect("needs", ["authorKey"]);
  collect("supports", ["userKey"]);
  collect("comments", ["authorKey"]);
  collect("proposals", ["builderKey"]);
  collect("progressUpdates", ["authorKey"]);
  collect("feedback", ["authorKey"]);
  collect("timelineEvents", ["actorKey"]);
  collect("reports", ["reporterKey"]);
  collect("follows", ["userKey"]);
  collect("suspensions", ["identityKey", "suspendedBy"]);
  collect("moderationLog", ["actorKey"]);
  collect("moderationHolds", ["authorKey", "resolvedBy"]);
  collect("linkChecks", ["checkedBy"]);
  for (const row of rowsOf<typeof schema.moderationLog.$inferSelect>("moderationLog"))
    if (row.targetType === "user") identityKeys.push(row.targetId);
  const refs = await publicRefMap(ctx, identityKeys);

  const needsOut = rowsOf<typeof schema.needs.$inferSelect>("needs").map((r) => ({
    id: r.id, code: `NEED-${String(r.id).padStart(4, "0")}`, title: r.title,
    description: r.description, whyItMatters: r.whyItMatters, whoExperiences: r.whoExperiences,
    successDefinition: r.successDefinition, category: r.category, referenceUrl: safeStoredUrl(r.referenceUrl),
    hasScreenshot: r.screenshotBlobKey !== null, screenshotContentType: r.screenshotContentType,
    author: personRef(refs, r.authorKey), status: r.status, hidden: r.hidden === 1,
    featured: r.featured === 1, duplicateOfId: r.duplicateOfId, editedAt: isoOrNull(r.editedAt),
    withdrawnAt: isoOrNull(r.withdrawnAt), createdAt: safeIso(r.createdAt),
    updatedAt: safeIso(r.updatedAt),
  }));
  const proposalsOut = rowsOf<typeof schema.proposals.$inferSelect>("proposals").map((r) => ({
    id: r.id, needId: r.needId, needCode: `NEED-${String(r.needId).padStart(4, "0")}`,
    builder: personRef(refs, r.builderKey), title: r.title, solution: r.solution,
    whatWillBeBuilt: r.whatWillBeBuilt, technicalApproach: r.technicalApproach, timeline: r.timeline,
    limitations: r.limitations, demoUrl: safeStoredUrl(r.demoUrl), repoUrl: safeStoredUrl(r.repoUrl), status: r.status,
    completionNote: r.completionNote, verified: r.verified === 1, hidden: r.hidden === 1,
    editedAt: isoOrNull(r.editedAt), createdAt: safeIso(r.createdAt), updatedAt: safeIso(r.updatedAt),
  }));
  const feedbackOut = rowsOf<typeof schema.feedback.$inferSelect>("feedback").map((r) => ({
    id: r.id, testingRequestId: r.testingRequestId, author: personRef(refs, r.authorKey),
    easyToUse: r.easyToUse, solvedProblem: r.solvedProblem, whatWorked: r.whatWorked,
    whatFailed: r.whatFailed, improvements: r.improvements, useAgain: r.useAgain, bugReport: r.bugReport,
    device: r.device, platform: r.platform, issueType: r.issueType, rating: r.rating,
    editedAt: isoOrNull(r.editedAt), createdAt: safeIso(r.createdAt),
  }));
  const historyOut = rowsOf<typeof schema.timelineEvents.$inferSelect>("timelineEvents").map((r) => ({
    id: r.id, needId: r.needId, needCode: `NEED-${String(r.needId).padStart(4, "0")}`,
    proposalId: r.proposalId, eventType: r.eventType, description: r.description,
    actor: personRef(refs, r.actorKey), evidenceUrl: safeStoredUrl(r.evidenceUrl), createdAt: safeIso(r.createdAt),
  }));

  const tables: Record<string, unknown[]> = {
    profiles: rowsOf<typeof schema.profiles.$inferSelect>("profiles").map((r) => ({
      publicId: r.publicId, displayName: r.displayName, bio: r.bio,
      openToBuild: r.openToBuild === 1, openToTest: r.openToTest === 1,
      directoryCategories: parseDirectoryCategories(r.directoryCategories),
      skillsText: r.skillsText, availabilityNote: r.availabilityNote,
      profileSetAt: isoOrNull(r.profileSetAt),
      availabilityChosenAt: isoOrNull(r.availabilityChosenAt),
      createdAt: safeIso(r.createdAt), updatedAt: safeIso(r.updatedAt),
    })),
    needs: needsOut,
    supports: rowsOf<typeof schema.supports.$inferSelect>("supports").map((r) => ({
      id: r.id, needId: r.needId, supporter: personRef(refs, r.userKey), createdAt: safeIso(r.createdAt),
    })),
    comments: rowsOf<typeof schema.comments.$inferSelect>("comments").map((r) => ({
      id: r.id, needId: r.needId, author: personRef(refs, r.authorKey), content: r.content,
      hidden: r.hidden === 1, editedAt: isoOrNull(r.editedAt), deletedAt: isoOrNull(r.deletedAt),
      createdAt: safeIso(r.createdAt),
    })),
    proposals: proposalsOut,
    milestones: rowsOf<typeof schema.milestones.$inferSelect>("milestones").map((r) => ({
      id: r.id, proposalId: r.proposalId, title: r.title, done: r.done === 1,
      createdAt: safeIso(r.createdAt), completedAt: isoOrNull(r.completedAt),
    })),
    progressUpdates: rowsOf<typeof schema.progressUpdates.$inferSelect>("progressUpdates").map((r) => ({
      id: r.id, proposalId: r.proposalId, author: personRef(refs, r.authorKey), content: r.content,
      evidenceUrl: safeStoredUrl(r.evidenceUrl), createdAt: safeIso(r.createdAt),
    })),
    testingRequests: rowsOf<typeof schema.testingRequests.$inferSelect>("testingRequests").map((r) => ({
      id: r.id, proposalId: r.proposalId, productName: r.productName, whatToTest: r.whatToTest,
      whoCanTest: r.whoCanTest, instructions: r.instructions, limitations: r.limitations, demoUrl: safeStoredUrl(r.demoUrl),
      deadlineAt: isoOrNull(testingDeadlineAt(r)), testerTarget: r.testerTarget, status: r.status,
      closedAt: isoOrNull(r.closedAt), closedReason: r.closedReason, createdAt: safeIso(r.createdAt),
    })),
    feedback: feedbackOut,
    timelineEvents: historyOut,
    reports: rowsOf<typeof schema.reports.$inferSelect>("reports").map((r) => ({
      id: r.id, targetType: r.targetType, targetId: r.targetId, reporter: personRef(refs, r.reporterKey),
      reason: r.reason, details: r.details, status: r.status, createdAt: safeIso(r.createdAt),
    })),
    follows: rowsOf<typeof schema.follows.$inferSelect>("follows").map((r) => ({
      id: r.id, needId: r.needId, follower: personRef(refs, r.userKey), active: r.active === 1,
      createdAt: safeIso(r.createdAt), updatedAt: safeIso(r.updatedAt),
    })),
    suspensions: rowsOf<typeof schema.suspensions.$inferSelect>("suspensions").map((r) => ({
      member: personRef(refs, r.identityKey), reason: r.reason,
      suspendedBy: personRef(refs, r.suspendedBy), createdAt: safeIso(r.createdAt),
    })),
    moderationLog: rowsOf<typeof schema.moderationLog.$inferSelect>("moderationLog").map((r) => ({
      id: r.id, action: r.action, targetType: r.targetType,
      targetId: r.targetType === "user" ? (refs.get(r.targetId)?.publicId ?? null) : r.targetId,
      target: r.targetType === "user" ? personRef(refs, r.targetId) : null,
      details: r.details, actor: personRef(refs, r.actorKey), createdAt: safeIso(r.createdAt),
    })),
    moderationHolds: rowsOf<typeof schema.moderationHolds.$inferSelect>("moderationHolds").map((r) => ({
      id: r.id, targetType: r.targetType, targetId: r.targetId, author: personRef(refs, r.authorKey),
      reason: r.reason, detail: r.detail, status: r.status, createdAt: safeIso(r.createdAt),
      resolvedAt: isoOrNull(r.resolvedAt), resolvedBy: r.resolvedBy ? personRef(refs, r.resolvedBy) : null,
    })),
    // Step 60: owner manual link checks ride in the backup, so a restore
    // rehearsal rebuilds them too. The checker appears by public handle
    // and display name like everyone else; the URL is the member link the
    // owner marked, kept exact so the mark still names its link.
    linkChecks: rowsOf<typeof schema.linkChecks.$inferSelect>("linkChecks").map((r) => ({
      url: r.url, status: r.status, checkedBy: personRef(refs, r.checkedBy),
      checkedAt: safeIso(r.checkedAt),
    })),
  };
  const chunkList: ExportTableChunk[] = wantedTables.map((table) => ({
    table,
    rows: tables[table] ?? [],
    hasMore: chunkMeta.get(table)?.hasMore ?? false,
    lastKey: chunkMeta.get(table)?.lastKey ?? null,
  }));
  const finished = finishExportState(state, chunkList);
  await verifyExportSnapshot(ctx, hashSpecs, state, finished, chunkList);
  const nextCursor = await settleExportSession(
    ctx, loaded.session, "owner", format, identityKey, state, finished.nextState, finished.complete,
  );
  const rowCounts = chunkList.map((chunk) => ({ table: chunk.table, rows: chunk.rows.length }));
  const totalRowCounts = wantedTables.map((table) => ({ table, rows: state.totals[table] ?? 0 }));

  if (format !== "json") {
    const csvTables: Record<string, { file: string; csv: string }> = {
      csv_needs: {
        file: `need2build-needs-${stamp}.csv`,
        csv: toCsv(
          ["id", "code", "title", "description", "why_it_matters", "who_experiences", "success_definition", "category", "reference_url", "has_screenshot", "author_name", "author_public_id", "status", "hidden", "featured", "duplicate_of_id", "edited_at", "withdrawn_at", "created_at", "updated_at"],
          needsOut.map((r) => [r.id, r.code, r.title, r.description, r.whyItMatters, r.whoExperiences, r.successDefinition, r.category, r.referenceUrl, r.hasScreenshot, r.author.displayName, r.author.publicId, r.status, r.hidden, r.featured, r.duplicateOfId, r.editedAt, r.withdrawnAt, r.createdAt, r.updatedAt]),
        ),
      },
      csv_proposals: {
        file: `need2build-proposals-${stamp}.csv`,
        csv: toCsv(
          ["id", "need_id", "need_code", "builder_name", "builder_public_id", "title", "solution", "what_will_be_built", "technical_approach", "timeline", "limitations", "demo_url", "repo_url", "status", "completion_note", "verified", "hidden", "edited_at", "created_at", "updated_at"],
          proposalsOut.map((r) => [r.id, r.needId, r.needCode, r.builder.displayName, r.builder.publicId, r.title, r.solution, r.whatWillBeBuilt, r.technicalApproach, r.timeline, r.limitations, r.demoUrl, r.repoUrl, r.status, r.completionNote, r.verified, r.hidden, r.editedAt, r.createdAt, r.updatedAt]),
        ),
      },
      csv_feedback: {
        file: `need2build-feedback-${stamp}.csv`,
        csv: toCsv(
          ["id", "testing_request_id", "author_name", "author_public_id", "easy_to_use", "solved_problem", "what_worked", "what_failed", "improvements", "use_again", "bug_report", "device", "platform", "issue_type", "rating", "edited_at", "created_at"],
          feedbackOut.map((r) => [r.id, r.testingRequestId, r.author.displayName, r.author.publicId, r.easyToUse, r.solvedProblem, r.whatWorked, r.whatFailed, r.improvements, r.useAgain, r.bugReport, r.device, r.platform, r.issueType, r.rating, r.editedAt, r.createdAt]),
        ),
      },
      csv_history: {
        file: `need2build-history-${stamp}.csv`,
        csv: toCsv(
          ["id", "need_id", "need_code", "proposal_id", "event_type", "description", "actor_name", "actor_public_id", "evidence_url", "created_at"],
          historyOut.map((r) => [r.id, r.needId, r.needCode, r.proposalId, r.eventType, r.description, r.actor.displayName, r.actor.publicId, r.evidenceUrl, r.createdAt]),
        ),
      },
    };
    const chosen = csvTables[format];
    if (!chosen) throw new Error("Unknown export format.");
    return {
      filename: chosen.file,
      contentType: "text/csv",
      content: chosen.csv,
      exportedAt: exportedAt.toISOString(),
      rowCounts,
      totalRowCounts,
      truncatedTables: finished.incomplete,
      nextCursor,
      complete: finished.complete,
    };
  }

  const payload = {
    format: "need2build-owner-backup",
    // Version 3 (Step 60): linkChecks table included, and the merged
    // download carries a SHA-256 checksum manifest the owner interface
    // computes over the exact file contents before download.
    version: 3,
    exportedAt: exportedAt.toISOString(),
    complete: finished.complete,
    nextCursor,
    rowCounts,
    totalRowCounts,
    exportedRowCounts: wantedTables.map((table) => ({
      table,
      rows: finished.exportedCounts[table] ?? 0,
    })),
    truncatedTables: finished.incomplete,
    excluded: [
      "account identity keys",
      "secrets and credentials (none are stored in these tables)",
      "private notification content (count only, below)",
      "screenshot image bytes and blob keys (hasScreenshot flag only)",
      "rate limit counters",
      "search index tokens (derived data, rebuilt from needs)",
    ],
    notificationsExcludedCount: state.notificationsExcludedCount,
    restoreNote:
      "This file is a copy of the platform records for the owner's archive, including the owner manual link checks. There is no automatic restore: restoring is a manual owner process, and people are identified by public handle and display name, not by account identity. The downloaded file carries a SHA-256 checksum manifest over its exact contents; check the file in Moderation before any manual restore, and refuse it if the manifest, row counts or structure do not match. A restore rehearsal from this file alone rebuilds every table above row for row with placeholder people; it cannot bring back account identity linkage, private notifications (count only above), screenshot images (flag and type only), rate limit counters, or the derived search index, which rebuilds from needs. A person with no public handle in this file cannot be told apart from another unnamed person.",
    tables: Object.fromEntries(wantedTables.map((table) => [table, tables[table] ?? []])),
  };
  return {
    filename: `need2build-backup-${stamp}.json`,
    contentType: "application/json",
    content: JSON.stringify(payload, null, 2),
    exportedAt: exportedAt.toISOString(),
    rowCounts,
    totalRowCounts,
    truncatedTables: finished.incomplete,
    nextCursor,
    complete: finished.complete,
  };
}

/* Rows a member export reads, for the snapshot hash: their own records,
   plus the needs whose titles ride along in support and follow rows. */
function memberHashSpecs(meKey: string, snapshot: Record<string, number>): ExportHashSpec[] {
  const bound = (table: string) => snapshot[table] ?? 0;
  return [
    { table: "profiles", bound: bound("profile"), filter: sql`identity_key = ${meKey}` },
    { table: "needs", bound: bound("myNeeds"), filter: sql`author_key = ${meKey}` },
    {
      table: "needs", bound: Number.MAX_SAFE_INTEGER,
      filter: sql`id IN (SELECT need_id FROM supports WHERE user_key = ${meKey})
                   OR id IN (SELECT need_id FROM follows WHERE user_key = ${meKey})`,
    },
    { table: "proposals", bound: bound("myProposals"), filter: sql`builder_key = ${meKey}` },
    { table: "comments", bound: bound("myComments"), filter: sql`author_key = ${meKey}` },
    { table: "supports", bound: bound("mySupports"), filter: sql`user_key = ${meKey}` },
    { table: "follows", bound: bound("myFollows"), filter: sql`user_key = ${meKey}` },
    { table: "feedback", bound: bound("myFeedback"), filter: sql`author_key = ${meKey}` },
    { table: "progress_updates", bound: bound("myProgressUpdates"), filter: sql`author_key = ${meKey}` },
    {
      table: "testing_requests", bound: bound("myTestingRequests"),
      filter: sql`proposal_id IN (SELECT id FROM proposals WHERE builder_key = ${meKey})`,
    },
    {
      table: "milestones", bound: bound("myMilestones"),
      filter: sql`proposal_id IN (SELECT id FROM proposals WHERE builder_key = ${meKey})`,
    },
    { table: "reports", bound: bound("myReports"), filter: sql`reporter_key = ${meKey}` },
    { table: "notifications", bound: bound("myNotifications"), filter: sql`recipient_key = ${meKey}` },
    // Notification actor names ride along by public handle.
    {
      table: "profiles", bound: Number.MAX_SAFE_INTEGER,
      filter: sql`identity_key IN (SELECT actor_key FROM notifications WHERE recipient_key = ${meKey})`,
    },
  ];
}

async function memberExport(
  ctx: Ctx,
  meKey: string,
  cursorRaw: string,
  pageSize: number,
): Promise<ExportResult> {
  const db = ctx.db<typeof schema>();
  const tableNames = [
    "profile", "myNeeds", "myProposals", "myComments", "mySupports", "myFollows",
    "myFeedback", "myProgressUpdates", "myTestingRequests", "myMilestones", "myReports",
    "myNotifications",
  ];
  const loaded = await loadExportSession(ctx, cursorRaw, "member", "json", meKey);
  let state = loaded.state;
  if (!state) {
    const snapshot = await exportSnapshotMax(ctx, [
      "profiles", "needs", "proposals", "comments", "supports", "follows", "feedback",
      "progress_updates", "testing_requests", "milestones", "reports", "notifications",
    ]);
    const snapshotByTable: Record<string, number> = {
      profile: snapshot.profiles ?? 0,
      myNeeds: snapshot.needs ?? 0,
      myProposals: snapshot.proposals ?? 0,
      myComments: snapshot.comments ?? 0,
      mySupports: snapshot.supports ?? 0,
      myFollows: snapshot.follows ?? 0,
      myFeedback: snapshot.feedback ?? 0,
      myProgressUpdates: snapshot.progress_updates ?? 0,
      myTestingRequests: snapshot.testing_requests ?? 0,
      myMilestones: snapshot.milestones ?? 0,
      myReports: snapshot.reports ?? 0,
      myNotifications: snapshot.notifications ?? 0,
    };
    const countOf = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
    const totals: Record<string, number> = {
      profile: await countOf(
        db.select({ n: count() }).from(schema.profiles)
          .where(and(eq(schema.profiles.identityKey, meKey), sql`rowid <= ${snapshotByTable.profile ?? 0}`)),
      ),
      myNeeds: await countOf(
        db.select({ n: count() }).from(schema.needs)
          .where(and(eq(schema.needs.authorKey, meKey), lte(schema.needs.id, snapshotByTable.myNeeds ?? 0))),
      ),
      myProposals: await countOf(
        db.select({ n: count() }).from(schema.proposals)
          .where(and(eq(schema.proposals.builderKey, meKey), lte(schema.proposals.id, snapshotByTable.myProposals ?? 0))),
      ),
      myComments: await countOf(
        db.select({ n: count() }).from(schema.comments)
          .where(and(eq(schema.comments.authorKey, meKey), lte(schema.comments.id, snapshotByTable.myComments ?? 0))),
      ),
      mySupports: await countOf(
        db.select({ n: count() }).from(schema.supports)
          .where(and(eq(schema.supports.userKey, meKey), lte(schema.supports.id, snapshotByTable.mySupports ?? 0))),
      ),
      myFollows: await countOf(
        db.select({ n: count() }).from(schema.follows)
          .where(and(eq(schema.follows.userKey, meKey), lte(schema.follows.id, snapshotByTable.myFollows ?? 0))),
      ),
      myFeedback: await countOf(
        db.select({ n: count() }).from(schema.feedback)
          .where(and(eq(schema.feedback.authorKey, meKey), lte(schema.feedback.id, snapshotByTable.myFeedback ?? 0))),
      ),
      myProgressUpdates: await countOf(
        db.select({ n: count() }).from(schema.progressUpdates)
          .where(and(eq(schema.progressUpdates.authorKey, meKey), lte(schema.progressUpdates.id, snapshotByTable.myProgressUpdates ?? 0))),
      ),
      myTestingRequests: await countOf(
        db.select({ n: count() }).from(schema.testingRequests)
          .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
          .where(and(eq(schema.proposals.builderKey, meKey), lte(schema.testingRequests.id, snapshotByTable.myTestingRequests ?? 0))),
      ),
      myMilestones: await countOf(
        db.select({ n: count() }).from(schema.milestones)
          .innerJoin(schema.proposals, eq(schema.proposals.id, schema.milestones.proposalId))
          .where(and(eq(schema.proposals.builderKey, meKey), lte(schema.milestones.id, snapshotByTable.myMilestones ?? 0))),
      ),
      myReports: await countOf(
        db.select({ n: count() }).from(schema.reports)
          .where(and(eq(schema.reports.reporterKey, meKey), lte(schema.reports.id, snapshotByTable.myReports ?? 0))),
      ),
      myNotifications: await countOf(
        db.select({ n: count() }).from(schema.notifications)
          .where(and(eq(schema.notifications.recipientKey, meKey), lte(schema.notifications.id, snapshotByTable.myNotifications ?? 0))),
      ),
    };
    state = {
      v: 1,
      kind: "member",
      format: "json",
      issuedAt: Date.now(),
      snapshot: snapshotByTable,
      after: Object.fromEntries(tableNames.map((table) => [table, 0])),
      counts: Object.fromEntries(tableNames.map((table) => [table, 0])),
      totals,
      notificationsExcludedCount: 0,
      hash: await hashExportSnapshot(ctx, memberHashSpecs(meKey, snapshotByTable)),
    };
  }
  const exportedAt = new Date(state.issuedAt);
  const stamp = exportedAt.toISOString().slice(0, 10);
  const hashSpecs = memberHashSpecs(meKey, state.snapshot);
  const after = (table: string) => state.after[table] ?? 0;
  const upto = (table: string) => state.snapshot[table] ?? 0;
  const limit = pageSize + 1;
  const [profile] =
    after("profile") === 0
      ? await db.select().from(schema.profiles)
          .where(and(eq(schema.profiles.identityKey, meKey), sql`rowid <= ${upto("profile")}`))
          .limit(1)
      : [];
  const fetched = {
    myNeeds: takeExportChunk(
      (await db.select({ key: schema.needs.id, row: schema.needs }).from(schema.needs)
        .where(and(eq(schema.needs.authorKey, meKey), gt(schema.needs.id, after("myNeeds")), lte(schema.needs.id, upto("myNeeds"))))
        .orderBy(asc(schema.needs.id)).limit(limit)).map((r) => ({ key: r.key, row: r.row })),
      pageSize,
    ),
    myProposals: takeExportChunk(
      (await db.select({ key: schema.proposals.id, row: schema.proposals }).from(schema.proposals)
        .where(and(eq(schema.proposals.builderKey, meKey), gt(schema.proposals.id, after("myProposals")), lte(schema.proposals.id, upto("myProposals"))))
        .orderBy(asc(schema.proposals.id)).limit(limit)).map((r) => ({ key: r.key, row: r.row })),
      pageSize,
    ),
    myComments: takeExportChunk(
      (await db.select({ key: schema.comments.id, row: schema.comments }).from(schema.comments)
        .where(and(eq(schema.comments.authorKey, meKey), gt(schema.comments.id, after("myComments")), lte(schema.comments.id, upto("myComments"))))
        .orderBy(asc(schema.comments.id)).limit(limit)).map((r) => ({ key: r.key, row: r.row })),
      pageSize,
    ),
    mySupports: takeExportChunk(
      (await db.select({ key: schema.supports.id, support: schema.supports, needTitle: schema.needs.title })
        .from(schema.supports)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.supports.needId))
        .where(and(eq(schema.supports.userKey, meKey), gt(schema.supports.id, after("mySupports")), lte(schema.supports.id, upto("mySupports"))))
        .orderBy(asc(schema.supports.id)).limit(limit)).map((r) => ({ key: r.key, row: r })),
      pageSize,
    ),
    myFollows: takeExportChunk(
      (await db.select({ key: schema.follows.id, follow: schema.follows, needTitle: schema.needs.title })
        .from(schema.follows)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.follows.needId))
        .where(and(eq(schema.follows.userKey, meKey), gt(schema.follows.id, after("myFollows")), lte(schema.follows.id, upto("myFollows"))))
        .orderBy(asc(schema.follows.id)).limit(limit)).map((r) => ({ key: r.key, row: r })),
      pageSize,
    ),
    myFeedback: takeExportChunk(
      (await db.select({ key: schema.feedback.id, row: schema.feedback }).from(schema.feedback)
        .where(and(eq(schema.feedback.authorKey, meKey), gt(schema.feedback.id, after("myFeedback")), lte(schema.feedback.id, upto("myFeedback"))))
        .orderBy(asc(schema.feedback.id)).limit(limit)).map((r) => ({ key: r.key, row: r.row })),
      pageSize,
    ),
    myProgressUpdates: takeExportChunk(
      (await db.select({ key: schema.progressUpdates.id, row: schema.progressUpdates }).from(schema.progressUpdates)
        .where(and(eq(schema.progressUpdates.authorKey, meKey), gt(schema.progressUpdates.id, after("myProgressUpdates")), lte(schema.progressUpdates.id, upto("myProgressUpdates"))))
        .orderBy(asc(schema.progressUpdates.id)).limit(limit)).map((r) => ({ key: r.key, row: r.row })),
      pageSize,
    ),
    myTestingRequests: takeExportChunk(
      (await db.select({ key: schema.testingRequests.id, row: schema.testingRequests })
        .from(schema.testingRequests)
        .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
        .where(and(eq(schema.proposals.builderKey, meKey), gt(schema.testingRequests.id, after("myTestingRequests")), lte(schema.testingRequests.id, upto("myTestingRequests"))))
        .orderBy(asc(schema.testingRequests.id)).limit(limit)).map((r) => ({ key: r.key, row: r.row })),
      pageSize,
    ),
    myMilestones: takeExportChunk(
      (await db.select({ key: schema.milestones.id, row: schema.milestones })
        .from(schema.milestones)
        .innerJoin(schema.proposals, eq(schema.proposals.id, schema.milestones.proposalId))
        .where(and(eq(schema.proposals.builderKey, meKey), gt(schema.milestones.id, after("myMilestones")), lte(schema.milestones.id, upto("myMilestones"))))
        .orderBy(asc(schema.milestones.id)).limit(limit)).map((r) => ({ key: r.key, row: r.row })),
      pageSize,
    ),
    myReports: takeExportChunk(
      (await db.select({ key: schema.reports.id, row: schema.reports }).from(schema.reports)
        .where(and(eq(schema.reports.reporterKey, meKey), gt(schema.reports.id, after("myReports")), lte(schema.reports.id, upto("myReports"))))
        .orderBy(asc(schema.reports.id)).limit(limit)).map((r) => ({ key: r.key, row: r.row })),
      pageSize,
    ),
    myNotifications: takeExportChunk(
      (await db.select({ key: schema.notifications.id, row: schema.notifications }).from(schema.notifications)
        .where(and(eq(schema.notifications.recipientKey, meKey), gt(schema.notifications.id, after("myNotifications")), lte(schema.notifications.id, upto("myNotifications"))))
        .orderBy(asc(schema.notifications.id)).limit(limit)).map((r) => ({ key: r.key, row: r.row })),
      pageSize,
    ),
  };
  const refs = await publicRefMap(ctx, [
    meKey,
    ...fetched.myNotifications.rows.map((entry) => entry.row.actorKey),
  ]);
  const tables: Record<string, unknown> = {
    profile: profile
      ? {
          publicId: profile.publicId, displayName: profile.displayName, bio: profile.bio,
          openToBuild: profile.openToBuild === 1, openToTest: profile.openToTest === 1,
          directoryCategories: parseDirectoryCategories(profile.directoryCategories),
          skillsText: profile.skillsText, availabilityNote: profile.availabilityNote,
          profileSetAt: isoOrNull(profile.profileSetAt),
          availabilityChosenAt: isoOrNull(profile.availabilityChosenAt),
          createdAt: safeIso(profile.createdAt), updatedAt: safeIso(profile.updatedAt),
        }
      : null,
    myNeeds: fetched.myNeeds.rows.map(({ row: r }) => ({
      id: r.id, code: `NEED-${String(r.id).padStart(4, "0")}`, title: r.title, description: r.description,
      whyItMatters: r.whyItMatters, whoExperiences: r.whoExperiences, successDefinition: r.successDefinition,
      category: r.category, referenceUrl: safeStoredUrl(r.referenceUrl), hasScreenshot: r.screenshotBlobKey !== null,
      screenshotContentType: r.screenshotContentType,
      status: r.status, hidden: r.hidden === 1, featured: r.featured === 1, duplicateOfId: r.duplicateOfId,
      editedAt: isoOrNull(r.editedAt), withdrawnAt: isoOrNull(r.withdrawnAt),
      createdAt: safeIso(r.createdAt), updatedAt: safeIso(r.updatedAt),
    })),
    myProposals: fetched.myProposals.rows.map(({ row: r }) => ({
      id: r.id, needId: r.needId, needCode: `NEED-${String(r.needId).padStart(4, "0")}`, title: r.title,
      solution: r.solution, whatWillBeBuilt: r.whatWillBeBuilt, technicalApproach: r.technicalApproach,
      timeline: r.timeline, limitations: r.limitations, demoUrl: safeStoredUrl(r.demoUrl), repoUrl: safeStoredUrl(r.repoUrl),
      status: r.status, completionNote: r.completionNote, verified: r.verified === 1, hidden: r.hidden === 1,
      editedAt: isoOrNull(r.editedAt), createdAt: safeIso(r.createdAt), updatedAt: safeIso(r.updatedAt),
    })),
    myComments: fetched.myComments.rows.map(({ row: r }) => ({
      id: r.id, needId: r.needId, needCode: `NEED-${String(r.needId).padStart(4, "0")}`, content: r.content,
      hidden: r.hidden === 1, editedAt: isoOrNull(r.editedAt), deletedAt: isoOrNull(r.deletedAt),
      createdAt: safeIso(r.createdAt),
    })),
    mySupports: fetched.mySupports.rows.map(({ row: r }) => ({
      needId: r.support.needId, needCode: `NEED-${String(r.support.needId).padStart(4, "0")}`,
      needTitle: r.needTitle, createdAt: safeIso(r.support.createdAt),
    })),
    myFollows: fetched.myFollows.rows.map(({ row: r }) => ({
      needId: r.follow.needId, needCode: `NEED-${String(r.follow.needId).padStart(4, "0")}`,
      needTitle: r.needTitle, active: r.follow.active === 1,
      createdAt: safeIso(r.follow.createdAt), updatedAt: safeIso(r.follow.updatedAt),
    })),
    myFeedback: fetched.myFeedback.rows.map(({ row: r }) => ({
      id: r.id, testingRequestId: r.testingRequestId, easyToUse: r.easyToUse, solvedProblem: r.solvedProblem,
      whatWorked: r.whatWorked, whatFailed: r.whatFailed, improvements: r.improvements, useAgain: r.useAgain,
      bugReport: r.bugReport, device: r.device, platform: r.platform, issueType: r.issueType, rating: r.rating,
      editedAt: isoOrNull(r.editedAt), createdAt: safeIso(r.createdAt),
    })),
    myProgressUpdates: fetched.myProgressUpdates.rows.map(({ row: r }) => ({
      id: r.id, proposalId: r.proposalId, content: r.content, evidenceUrl: safeStoredUrl(r.evidenceUrl),
      createdAt: safeIso(r.createdAt),
    })),
    myTestingRequests: fetched.myTestingRequests.rows.map(({ row: r }) => ({
      id: r.id, proposalId: r.proposalId, productName: r.productName, whatToTest: r.whatToTest,
      whoCanTest: r.whoCanTest, instructions: r.instructions, limitations: r.limitations, demoUrl: safeStoredUrl(r.demoUrl),
      deadlineAt: isoOrNull(testingDeadlineAt(r)), testerTarget: r.testerTarget, status: r.status,
      closedAt: isoOrNull(r.closedAt), createdAt: safeIso(r.createdAt),
    })),
    myMilestones: fetched.myMilestones.rows.map(({ row: r }) => ({
      id: r.id, proposalId: r.proposalId, title: r.title, done: r.done === 1,
      createdAt: safeIso(r.createdAt), completedAt: isoOrNull(r.completedAt),
    })),
    myReports: fetched.myReports.rows.map(({ row: r }) => ({
      id: r.id, targetType: r.targetType, targetId: r.targetId, reason: r.reason,
      details: r.details, status: r.status, createdAt: safeIso(r.createdAt),
    })),
    myNotifications: fetched.myNotifications.rows.map(({ row: r }) => ({
      id: r.id, type: r.type, needId: r.needId, needCode: `NEED-${String(r.needId).padStart(4, "0")}`,
      proposalId: r.proposalId, actor: personRef(refs, r.actorKey), body: r.body,
      readAt: isoOrNull(r.readAt), createdAt: safeIso(r.createdAt),
    })),
  };
  const chunkList: ExportTableChunk[] = [
    {
      table: "profile",
      rows: profile ? [tables.profile] : [],
      hasMore: false,
      lastKey: after("profile") === 0 ? Math.max(1, upto("profile")) : after("profile"),
    },
    ...tableNames.slice(1).map((table) => {
      const chunk = fetched[table as keyof typeof fetched];
      return {
        table,
        rows: tables[table] as unknown[],
        hasMore: chunk.hasMore,
        lastKey: chunk.lastKey,
      };
    }),
  ];
  const finished = finishExportState(state, chunkList);
  await verifyExportSnapshot(ctx, hashSpecs, state, finished, chunkList);
  const nextCursor = await settleExportSession(
    ctx, loaded.session, "member", "json", meKey, state, finished.nextState, finished.complete,
  );
  const rowCounts = chunkList.map((chunk) => ({ table: chunk.table, rows: chunk.rows.length }));
  const totalRowCounts = tableNames.map((table) => ({ table, rows: state.totals[table] ?? 0 }));
  const payload = {
    format: "need2build-my-data",
    version: 2,
    exportedAt: exportedAt.toISOString(),
    complete: finished.complete,
    nextCursor,
    rowCounts,
    totalRowCounts,
    exportedRowCounts: tableNames.map((table) => ({ table, rows: finished.exportedCounts[table] ?? 0 })),
    truncatedTables: finished.incomplete,
    note: "Only your own records are included. Your account identity key is never exported, and other members appear only where they acted on your notifications, by display name and public handle.",
    tables,
  };
  return {
    filename: `need2build-my-data-${stamp}.json`,
    contentType: "application/json",
    content: JSON.stringify(payload, null, 2),
    exportedAt: exportedAt.toISOString(),
    rowCounts,
    totalRowCounts,
    truncatedTables: finished.incomplete,
    nextCursor,
    complete: finished.complete,
  };
}

/* Owner link health (Step 59). Every member-supplied URL in real records
   is listed for the owner with its host, where it appears and the last
   manual check. The server never fetches a member URL: fetching arbitrary
   member addresses server-side is an SSRF surface (private, loopback and
   cloud-metadata hosts, redirects into them, DNS rebinding between the
   check and the fetch), and spelling validation at submit time cannot
   close it because DNS answers change after the link is stored. There is
   deliberately no fetch call anywhere in this file. Liveness is recorded
   only when the owner opens a link themselves and marks what they saw; a
   link with no check row is honestly unknown, never "verified safe". */
const LINK_KINDS = ["reference", "demo", "repository", "evidence", "testing_demo"] as const;
type LinkKind = (typeof LINK_KINDS)[number];

const linkHealthResponse = z.object({
  generatedAt: z.string(),
  totalLinks: z.number(),
  uncheckedLinks: z.number(),
  truncated: z.boolean(),
  items: z.array(
    z.object({
      url: z.string(),
      host: z.string(),
      kinds: z.array(z.enum(LINK_KINDS)),
      records: z.array(z.string()),
      occurrences: z.number(),
      checkStatus: z.enum(["opened_ok", "dead", "suspicious"]).nullable(),
      lastCheckedAt: z.string().nullable(),
    }),
  ),
});
type LinkHealthResult = z.infer<typeof linkHealthResponse>;

async function collectMemberLinks(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const byUrl = new Map<
    string,
    { url: string; kinds: Set<LinkKind>; records: Set<string>; occurrences: number }
  >();
  const add = (url: string | null, kind: LinkKind, record: string) => {
    if (!url) return;
    const row = byUrl.get(url) ?? { url, kinds: new Set(), records: new Set(), occurrences: 0 };
    row.kinds.add(kind);
    if (row.records.size < 6) row.records.add(record);
    row.occurrences++;
    byUrl.set(url, row);
  };
  const code = (id: number) => `NEED-${String(id).padStart(4, "0")}`;
  for (const n of await db
    .select({ id: schema.needs.id, referenceUrl: schema.needs.referenceUrl })
    .from(schema.needs)
    .where(isNotNull(schema.needs.referenceUrl)))
    add(n.referenceUrl, "reference", code(n.id));
  for (const p of await db
    .select({
      needId: schema.proposals.needId,
      demoUrl: schema.proposals.demoUrl,
      repoUrl: schema.proposals.repoUrl,
    })
    .from(schema.proposals)) {
    add(p.demoUrl, "demo", code(p.needId));
    add(p.repoUrl, "repository", code(p.needId));
  }
  for (const u of await db
    .select({
      evidenceUrl: schema.progressUpdates.evidenceUrl,
      needId: schema.proposals.needId,
    })
    .from(schema.progressUpdates)
    .innerJoin(schema.proposals, eq(schema.progressUpdates.proposalId, schema.proposals.id))
    .where(isNotNull(schema.progressUpdates.evidenceUrl)))
    add(u.evidenceUrl, "evidence", code(u.needId));
  for (const t of await db
    .select({ demoUrl: schema.testingRequests.demoUrl, needId: schema.proposals.needId })
    .from(schema.testingRequests)
    .innerJoin(schema.proposals, eq(schema.testingRequests.proposalId, schema.proposals.id)))
    add(t.demoUrl, "testing_demo", code(t.needId));
  for (const e of await db
    .select({ evidenceUrl: schema.timelineEvents.evidenceUrl, needId: schema.timelineEvents.needId })
    .from(schema.timelineEvents)
    .where(isNotNull(schema.timelineEvents.evidenceUrl)))
    add(e.evidenceUrl, "evidence", code(e.needId));
  return byUrl;
}

async function ownerLinkHealth(ctx: Ctx): Promise<LinkHealthResult> {
  const db = ctx.db<typeof schema>();
  const byUrl = await collectMemberLinks(ctx);
  const checks = new Map(
    (await db.select().from(schema.linkChecks)).map((row) => [row.url, row]),
  );
  const items = [...byUrl.values()].map((row) => {
    let host = row.url;
    try {
      host = new URL(row.url).hostname.toLowerCase();
    } catch {
      // A damaged stored row keeps its raw spelling; it is never fetched.
    }
    const check = checks.get(row.url);
    return {
      url: row.url,
      host,
      kinds: LINK_KINDS.filter((kind) => row.kinds.has(kind)),
      records: [...row.records].sort(),
      occurrences: row.occurrences,
      checkStatus: check?.status ?? null,
      lastCheckedAt: check ? safeIsoOrNull(check.checkedAt) : null,
    };
  });
  // Unchecked first, then the oldest check, so the owner works the list
  // in the order that most needs eyes.
  items.sort((a, b) => {
    if (a.lastCheckedAt === null && b.lastCheckedAt !== null) return -1;
    if (a.lastCheckedAt !== null && b.lastCheckedAt === null) return 1;
    if (a.lastCheckedAt && b.lastCheckedAt && a.lastCheckedAt !== b.lastCheckedAt)
      return a.lastCheckedAt < b.lastCheckedAt ? -1 : 1;
    return a.host < b.host ? -1 : a.host > b.host ? 1 : 0;
  });
  const CAP = 100;
  return {
    generatedAt: new Date().toISOString(),
    totalLinks: items.length,
    uncheckedLinks: items.filter((item) => item.checkStatus === null).length,
    truncated: items.length > CAP,
    items: items.slice(0, CAP),
  };
}

export const Actions = {
  getHome: defineAction({
    description: "Returns real platform counts and the latest needs, active builds, testing requests and completed solutions.",
    request: z.object({}),
    response: z.object({
      counts: z.object({
        totalNeeds: z.number(),
        building: z.number(),
        testing: z.number(),
        completed: z.number(),
      }),
      featured: z.array(needSummary),
      trending: z.array(trendingNeedSummary),
      recent: z.array(needSummary),
      activeBuilds: z.array(proposalSummary),
      lookingForTesters: z.array(testingSummary),
      recentlyCompleted: z.array(proposalSummary),
      viewerName: z.string(),
      isOwner: z.boolean(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const me = identity(ctx);
      const names = await nameMap(ctx, [me.key]);
      const countWhere = async (query: Promise<{ n: number }[]>) => (await query)[0]?.n ?? 0;
      const [totalNeeds, building, testingCount, completedCount] = await Promise.all([
        countWhere(db.select({ n: count() }).from(schema.needs).where(and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt)))),
        countWhere(
          db.select({ n: count() }).from(schema.needs).where(and(and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt)), eq(schema.needs.status, "building"))),
        ),
        // Counts must match what visitors can actually see: a testing request
        // or completion on moderation-hidden content does not count.
        countWhere(
          db
            .select({ n: count() })
            .from(schema.testingRequests)
            .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(
              and(
                openTestingCondition(),
                eq(schema.proposals.hidden, 0),
                ne(schema.proposals.status, "completed"),
                ne(schema.proposals.status, "cancelled"),
                and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt)),
              ),
            ),
        ),
        countWhere(
          db
            .select({ n: count() })
            .from(schema.proposals)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(
              and(eq(schema.proposals.hidden, 0), eq(schema.proposals.status, "completed"), and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt))),
            ),
        ),
      ]);
      // Step 33: the independent Home sections load together instead of
      // one after another; on a slow connection each sequential round
      // trip was paid in full before the next section even started.
      const [featuredRows, trendingMap, recentRows, activeJoined, completedJoined, testingJoined] =
        await Promise.all([
          db
            .select()
            .from(schema.needs)
            .where(and(and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt)), eq(schema.needs.featured, 1)))
            .orderBy(desc(schema.needs.id))
            .limit(4),
          // Trending is ranked only by real activity in the last 30 days
          // with time decay (see trendingByNeed). No activity means an
          // empty list, never a padded one.
          trendingByNeed(ctx),
          db
            .select()
            .from(schema.needs)
            .where(and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt)))
            .orderBy(desc(schema.needs.id))
            .limit(4),
          db
            .select({ proposal: schema.proposals })
            .from(schema.proposals)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(
              and(
                eq(schema.proposals.hidden, 0),
                and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt)),
                inArray(schema.proposals.status, ["accepted", "in_progress", "testing"]),
              ),
            )
            .orderBy(desc(schema.proposals.id))
            .limit(4),
          db
            .select({ proposal: schema.proposals })
            .from(schema.proposals)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(
              and(eq(schema.proposals.hidden, 0), and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt)), eq(schema.proposals.status, "completed")),
            )
            .orderBy(desc(schema.proposals.id))
            .limit(4),
          db
            .select({ request: schema.testingRequests })
            .from(schema.testingRequests)
            .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(
              and(
                openTestingCondition(),
                eq(schema.proposals.hidden, 0),
                ne(schema.proposals.status, "completed"),
                ne(schema.proposals.status, "cancelled"),
                and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt)),
              ),
            )
            .orderBy(desc(schema.testingRequests.id))
            .limit(4),
        ]);
      const trendingIds = [...trendingMap.entries()]
        .sort((a, b) => b[1].score - a[1].score || b[0] - a[0])
        .slice(0, 12)
        .map(([id]) => id);
      const trendingCandidates = trendingIds.length
        ? await db
            .select()
            .from(schema.needs)
            .where(
              and(
                inArray(schema.needs.id, trendingIds),
                eq(schema.needs.hidden, 0),
                isNull(schema.needs.withdrawnAt),
              ),
            )
            .limit(trendingIds.length)
        : [];
      const trendingById = new Map(trendingCandidates.map((n) => [n.id, n]));
      const trendingRows = trendingIds
        .map((id) => trendingById.get(id))
        .filter((n): n is NeedRow => Boolean(n))
        .slice(0, 4);
      const active = activeJoined.map((r) => r.proposal);
      const completed = completedJoined.map((r) => r.proposal);
      const testingRows = testingJoined.map((r) => r.request);
      const [featured, trendingSummaries, recent, activeBuilds, lookingForTesters, recentlyCompleted] =
        await Promise.all([
          summarizeNeeds(ctx, featuredRows),
          summarizeNeeds(ctx, trendingRows),
          summarizeNeeds(ctx, recentRows),
          summarizeProposals(ctx, active),
          summarizeTesting(ctx, testingRows),
          summarizeProposals(ctx, completed),
        ]);
      return {
        counts: { totalNeeds, building, testing: testingCount, completed: completedCount },
        featured,
        trending: trendingSummaries.map((summary) => {
          const info = trendingMap.get(summary.id);
          return {
            ...summary,
            trendingScore: info?.score ?? 0,
            trendingReason: info?.reason ?? "",
            trendingActivity: {
              supports: info?.supports ?? 0,
              comments: info?.comments ?? 0,
              proposals: info?.proposals ?? 0,
              follows: info?.follows ?? 0,
            },
          };
        }),
        recent,
        activeBuilds,
        lookingForTesters,
        recentlyCompleted,
        viewerName: displayName(names, me.key, me),
        isOwner: me.isOwner,
      };
    },
  }),

  listNeeds: defineAction({
    description:
      "Lists one bounded cursor page of needs. Search is relevance-ranked on the server through an inverted token index across title, description, why it matters, who experiences it, success definition, category and NEED code, with English and Chinese token matching and close-typo tolerance; matched terms come back for highlighting, and a no-match search returns suggestions drawn only from real categories and real needs. Filters: latest, trending (real recent activity with time decay), most supported, most discussed, or a status. A cursor snapshot keeps later pages stable when new needs arrive.",
    request: z.object({
      search: z.string().max(200).default(""),
      filter: z
        .enum(["latest", "trending", "supported", "discussed", "open", "building", "testing", "solved"])
        .default("latest"),
      category: z.string().max(60).default("All"),
      page: z.number().int().min(1).max(10000).default(1),
      pageSize: z.number().int().min(1).max(50).default(20),
      cursor: z.string().max(2000).default(""),
    }),
    response: z.object({
      needs: z.array(
        needSummary.extend({
          matchedTerms: z.array(z.string()),
          trendingReason: z.string(),
        }),
      ),
      total: z.number(),
      page: z.number(),
      pageSize: z.number(),
      hasMore: z.boolean(),
      nextCursor: z.string().nullable(),
      searchTruncated: z.boolean(),
      suggestions: z.object({
        categories: z.array(z.object({ category: z.string(), count: z.number() })),
        needs: z.array(needSummary),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const q = args.search.trim();
      const scope = cursorScope(["needs", q, args.filter, args.category, args.pageSize]);
      const cursor = decodeCursor(args.cursor, scope);
      let snapshot = cursor?.snapshot ?? 0;
      const asOf = cursor?.asOf ?? Date.now();
      if (!cursor) {
        const rows = await db.all<{ maxId: number }>(
          sql`SELECT coalesce(max(id), 0) AS maxId FROM needs`,
        );
        snapshot = rows[0]?.maxId ?? 0;
      }
      const statusFilter = ["open", "building", "testing", "solved"].includes(args.filter)
        ? (args.filter as "open" | "building" | "testing" | "solved")
        : null;
      const conditions = [
        eq(schema.needs.hidden, 0),
        isNull(schema.needs.withdrawnAt),
        lte(schema.needs.id, snapshot),
      ];
      if (args.category !== "All")
        conditions.push(eq(schema.needs.category, args.category as (typeof CATEGORIES)[number]));
      if (statusFilter) conditions.push(eq(schema.needs.status, statusFilter));
      const codeMatch = q.match(/^(?:need[-\s]?|#)0*(\d+)$/i);

      type Entry = { id: number; score: number; metric: number; need?: NeedRow };
      let entries: Entry[] = [];
      let nearMissRows: NeedRow[] = [];
      let total = 0;
      let page = cursor?.page ?? args.page;
      let hasMore = false;
      let pageEntries: Entry[] = [];
      let trending = new Map<number, TrendingInfo>();
      let expanded: ExpandedSearchTerm[] = [];
      let pagedSearch = false;
      const tupleOf = (entry: Entry): number[] =>
        q ? [entry.score, entry.metric, entry.id] : [entry.metric, entry.id];

      if (!q && (args.filter === "supported" || args.filter === "discussed")) {
        const [totalRow] = await db.select({ n: count() }).from(schema.needs).where(and(...conditions));
        total = totalRow?.n ?? 0;
        const win = pageWindow(total, args.page, args.pageSize);
        if (!cursor) page = win.page;
        const metric =
          args.filter === "supported"
            ? db
                .select({ needId: schema.supports.needId, n: count().as("n") })
                .from(schema.supports)
                .where(lte(schema.supports.createdAt, new Date(asOf)))
                .groupBy(schema.supports.needId)
                .as("support_metric")
            : db
                .select({ needId: schema.comments.needId, n: count().as("n") })
                .from(schema.comments)
                .where(
                  and(
                    eq(schema.comments.hidden, 0),
                    isNull(schema.comments.deletedAt),
                    lte(schema.comments.createdAt, new Date(asOf)),
                  ),
                )
                .groupBy(schema.comments.needId)
                .as("comment_metric");
        const metricValue = sql<number>`coalesce(${metric.n}, 0)`;
        const cursorCondition = cursor
          ? or(
              sql`coalesce(${metric.n}, 0) < ${Number(cursor.key[0] ?? 0)}`,
              and(
                sql`coalesce(${metric.n}, 0) = ${Number(cursor.key[0] ?? 0)}`,
                lt(schema.needs.id, Number(cursor.key[1] ?? 0)),
              ),
            )
          : undefined;
        const rows = await db
          .select({ need: schema.needs, metric: metricValue })
          .from(schema.needs)
          .leftJoin(metric, eq(metric.needId, schema.needs.id))
          .where(and(...conditions, cursorCondition))
          .orderBy(desc(metricValue), desc(schema.needs.id))
          .limit(args.pageSize + 1)
          .offset(cursor ? 0 : win.offset);
        hasMore = rows.length > args.pageSize;
        pageEntries = rows.slice(0, args.pageSize).map((row) => ({
          id: row.need.id,
          score: 0,
          metric: row.metric,
          need: row.need,
        }));
      } else if (!q && args.filter !== "trending") {
        const [totalRow] = await db.select({ n: count() }).from(schema.needs).where(and(...conditions));
        total = totalRow?.n ?? 0;
        const win = pageWindow(total, args.page, args.pageSize);
        if (!cursor) page = win.page;
        const rows = await db
          .select()
          .from(schema.needs)
          .where(
            and(
              ...conditions,
              cursor ? lt(schema.needs.id, Number(cursor.key[0] ?? 0)) : undefined,
            ),
          )
          .orderBy(desc(schema.needs.id))
          .limit(args.pageSize + 1)
          .offset(cursor ? 0 : win.offset);
        hasMore = rows.length > args.pageSize;
        pageEntries = rows.slice(0, args.pageSize).map((need) => ({
          id: need.id,
          score: 0,
          metric: need.id,
          need,
        }));
      } else {
        if (codeMatch) {
          const id = Number(codeMatch[1]);
          const rows =
            id <= snapshot
              ? await db
                  .select({ id: schema.needs.id })
                  .from(schema.needs)
                  .where(and(...conditions, eq(schema.needs.id, id)))
                  .limit(1)
              : [];
          entries = rows.map((row) => ({ id: row.id, score: 1000, metric: row.id }));
        } else if (q) {
          await ensureNeedSearchIndex(ctx);
          // Stopwords carry no discovery signal: "how do i recover my
          // wallet" must rank on recover and wallet, not demand matches
          // for how, do and my, and "the" alone matches nobody. Step 53
          // also drops natural-question words and Chinese question
          // pieces, and reads up to 16 terms: a Chinese question is
          // many two-character pieces, and the old 12-term cap cut the
          // keyword tail off the end of the question.
          const queryTokens = [...new Set(tokenize(q))]
            .filter(
              (t) =>
                (t.length >= 2 || /^\d+$/.test(t) || hasCjk(t)) &&
                !STOPWORDS.has(t) &&
                !isQuestionToken(t),
            )
            .slice(0, 16);
          const phrase = q.toLowerCase().replace(/\s+/g, " ");
          expanded = await expandSearchTerms(ctx, queryTokens);
          const canPageInSql =
            (args.filter === "latest" || statusFilter !== null) && !/^\d+$/.test(q);
          if (canPageInSql) {
            pagedSearch = true;
            let offset = cursor ? 0 : (args.page - 1) * args.pageSize;
            let scoreRows = await searchNeedScores(ctx, {
              queryTokens,
              phrase,
              category: args.category,
              status: statusFilter,
              snapshot,
              expanded,
              page: {
                afterScore: cursor ? Number(cursor.key[0] ?? 0) : null,
                afterId: cursor ? Number(cursor.key[2] ?? cursor.key[1] ?? 0) : null,
                limit: args.pageSize + 1,
                offset,
              },
            });
            total = scoreRows[0]?.total ?? 0;
            if (scoreRows.length === 0 && offset > 0) {
              // Legacy out-of-range page numbers clamp to the last real page.
              const allRows = await searchNeedScores(ctx, {
                queryTokens,
                phrase,
                category: args.category,
                status: statusFilter,
                snapshot,
                expanded,
              });
              total = allRows.length;
              const win = pageWindow(total, args.page, args.pageSize);
              page = win.page;
              offset = win.offset;
              scoreRows = await searchNeedScores(ctx, {
                queryTokens,
                phrase,
                category: args.category,
                status: statusFilter,
                snapshot,
                expanded,
                page: { afterScore: null, afterId: null, limit: args.pageSize + 1, offset },
              });
            }
            hasMore = scoreRows.length > args.pageSize;
            pageEntries = scoreRows
              .slice(0, args.pageSize)
              .map((row) => ({ id: row.id, score: row.score, metric: row.id }));
            entries = pageEntries;
          } else {
            const scoreRows = await searchNeedScores(ctx, {
              queryTokens,
              phrase,
              category: args.category,
              status: statusFilter,
              snapshot,
              expanded,
            });
            entries = scoreRows.map((row) => ({ id: row.id, score: row.score, metric: row.id }));
          }
          if (/^\d+$/.test(q)) {
            const id = Number(q);
            if (id <= snapshot) {
              const [codeNeed] = await db
                .select({ id: schema.needs.id })
                .from(schema.needs)
                .where(and(...conditions, eq(schema.needs.id, id)))
                .limit(1);
              if (codeNeed) {
                const existing = entries.find((entry) => entry.id === id);
                if (existing) existing.score = 1000;
                else entries.push({ id, score: 1000, metric: id });
              }
            }
          }
          if ((pagedSearch ? total === 0 : entries.length === 0) && queryTokens.length > 0) {
            const near = await searchNeedScores(ctx, {
              queryTokens,
              phrase,
              category: args.category,
              status: statusFilter,
              snapshot,
              expanded,
              nearMissesOnly: true,
            });
            // A search inside the wrong category still recovers: the
            // closest real needs are suggested across categories, clearly
            // as suggestions, never as results inside the chosen filter.
            const nearRows = near.length > 0 || args.category === "All"
              ? near
              : (await searchNeedScores(ctx, {
                  queryTokens,
                  phrase,
                  category: "All",
                  status: statusFilter,
                  snapshot,
                  expanded,
                }))
                  .sort((a, b) => b.score - a.score || b.id - a.id)
                  .slice(0, 3);
            if (nearRows.length > 0) {
              const rows = await db
                .select()
                .from(schema.needs)
                .where(and(
                  eq(schema.needs.hidden, 0),
                  isNull(schema.needs.withdrawnAt),
                  lte(schema.needs.id, snapshot),
                  inArray(schema.needs.id, nearRows.map((row) => row.id)),
                ));
              const byId = new Map(rows.map((row) => [row.id, row]));
              nearMissRows = nearRows.flatMap((row) => {
                const need = byId.get(row.id);
                return need ? [need] : [];
              });
            }
          }
        } else {
          trending = await trendingByNeed(ctx, undefined, { asOf, snapshot });
          const ids = [...trending.keys()];
          // Step 43: one visible-id query for the whole snapshot instead
          // of one chunked IN query per 400 trending ids (30 queries at
          // 12,000 needs, measured as a large share of trending time).
          // The visible set is identical: same conditions, no ceiling.
          const visibleRows = await db
            .select({ id: schema.needs.id })
            .from(schema.needs)
            .where(and(...conditions));
          const visibleIds = new Set(visibleRows.map((row) => row.id));
          entries = ids
            .filter((id) => visibleIds.has(id))
            .map((id) => ({ id, score: 0, metric: trending.get(id)?.score ?? 0 }));
        }

        if (!pagedSearch) {
        if (q && args.filter === "trending") {
          trending = await trendingByNeed(ctx, entries.map((entry) => entry.id), { asOf, snapshot });
          for (const entry of entries) entry.metric = trending.get(entry.id)?.score ?? 0;
        } else if (q && (args.filter === "supported" || args.filter === "discussed")) {
          const counts = new Map<number, number>();
          for (const part of chunks(entries.map((entry) => entry.id))) {
            const rows =
              args.filter === "supported"
                ? await db
                    .select({ needId: schema.supports.needId, n: count() })
                    .from(schema.supports)
                    .where(
                      and(
                        inArray(schema.supports.needId, part),
                        lte(schema.supports.createdAt, new Date(asOf)),
                      ),
                    )
                    .groupBy(schema.supports.needId)
                : await db
                    .select({ needId: schema.comments.needId, n: count() })
                    .from(schema.comments)
                    .where(
                      and(
                        inArray(schema.comments.needId, part),
                        eq(schema.comments.hidden, 0),
                        isNull(schema.comments.deletedAt),
                        lte(schema.comments.createdAt, new Date(asOf)),
                      ),
                    )
                    .groupBy(schema.comments.needId);
            for (const row of rows) counts.set(row.needId, row.n);
          }
          for (const entry of entries) entry.metric = counts.get(entry.id) ?? 0;
        } else if (q) {
          for (const entry of entries) entry.metric = entry.id;
        }
        entries.sort((a, b) => {
          const left = tupleOf(a);
          const right = tupleOf(b);
          for (let i = 0; i < left.length; i++)
            if ((left[i] ?? 0) !== (right[i] ?? 0)) return (right[i] ?? 0) - (left[i] ?? 0);
          return 0;
        });
        total = entries.length;
        const remaining = cursor
          ? entries.filter((entry) => afterDescending(tupleOf(entry), cursor.key))
          : entries.slice(pageWindow(total, args.page, args.pageSize).offset);
        if (!cursor) page = pageWindow(total, args.page, args.pageSize).page;
        hasMore = remaining.length > args.pageSize;
        pageEntries = remaining.slice(0, args.pageSize);
        }
        const pageIds = pageEntries.map((entry) => entry.id);
        const rows: NeedRow[] = [];
        for (const part of chunks(pageIds))
          rows.push(
            ...(await db
              .select()
              .from(schema.needs)
              .where(and(...conditions, inArray(schema.needs.id, part)))),
          );
        const rowById = new Map(rows.map((row) => [row.id, row]));
        for (const entry of pageEntries) entry.need = rowById.get(entry.id);
        pageEntries = pageEntries.filter((entry) => entry.need);
      }

      const summaries = await summarizeNeeds(
        ctx,
        pageEntries.flatMap((entry) => (entry.need ? [entry.need] : [])),
      );
      const matchedById = q && !codeMatch
        ? await matchedTermsForNeeds(ctx, pageEntries.map((entry) => entry.id), expanded)
        : new Map<number, string[]>();
      let suggestions: {
        categories: { category: string; count: number }[];
        needs: Awaited<ReturnType<typeof summarizeNeeds>>;
      } = { categories: [], needs: [] };
      if (total === 0 && q) {
        const categoryRows = await db
          .select({ category: schema.needs.category, n: count() })
          .from(schema.needs)
          .where(
            and(
              eq(schema.needs.hidden, 0),
              isNull(schema.needs.withdrawnAt),
              lte(schema.needs.id, snapshot),
            ),
          )
          .groupBy(schema.needs.category)
          .limit(20);
        suggestions = {
          categories: categoryRows
            .map((r) => ({ category: r.category, count: r.n }))
            .sort((a, b) => b.count - a.count),
          needs: await summarizeNeeds(ctx, nearMissRows),
        };
      }
      const last = pageEntries[pageEntries.length - 1];
      return {
        needs: summaries.map((summary) => ({
          ...summary,
          matchedTerms:
            codeMatch || /^\d+$/.test(q)
              ? [
                  ...(matchedById.get(summary.id) ?? []),
                  ...(summary.id === Number(codeMatch?.[1] ?? q)
                    ? [`need-${String(summary.id).padStart(4, "0")}`]
                    : []),
                ]
              : (matchedById.get(summary.id) ?? []),
          trendingReason: args.filter === "trending" ? (trending.get(summary.id)?.reason ?? "") : "",
        })),
        total,
        page,
        pageSize: args.pageSize,
        hasMore,
        nextCursor: last ? nextCursor(scope, page, snapshot, asOf, tupleOf(last), hasMore) : null,
        searchTruncated: false,
        suggestions,
      };
    },
  }),

  findSimilar: defineAction({
    description:
      "Finds existing needs similar to a draft for duplicate detection, using normalized token similarity across title and all problem fields, with the shared key terms as the reason.",
    request: z.object({
      title: z.string().max(100),
      description: z.string().max(1500).default(""),
      whyItMatters: z.string().max(1000).default(""),
      whoExperiences: z.string().max(500).default(""),
      successDefinition: z.string().max(1000).default(""),
      category: z.string().max(60).default(""),
      excludeNeedId: z.number().int().positive().optional(),
    }),
    response: z.object({ similar: z.array(similarNeedSummary) }),
    async handler(ctx, args) {
      if (args.title.trim().length < 8) return { similar: [] };
      return {
        similar: await similarNeeds(
          ctx,
          {
            title: args.title,
            description: args.description,
            whyItMatters: args.whyItMatters,
            whoExperiences: args.whoExperiences,
            successDefinition: args.successDefinition,
            category: args.category,
          },
          args.excludeNeedId,
        ),
      };
    },
  }),

  submitNeed: defineAction({
    description: "Publishes a new need after server-side validation and returns its NEED id code. New-account link-heavy or near-identical submissions are held for owner review instead, visible to the author with the reason.",
    request: z.object({
      title: z.string().trim().min(8, "Title must be at least 8 characters.").max(100),
      description: z.string().trim().min(30, "Description must be at least 30 characters.").max(1500),
      whyItMatters: z.string().trim().min(10, "Tell us why this matters (at least 10 characters).").max(1000),
      whoExperiences: z.string().trim().min(3, "Tell us who experiences this problem.").max(500),
      successDefinition: z.string().trim().min(10, "Describe what success looks like (at least 10 characters).").max(1000),
      category: z.enum(CATEGORIES),
      referenceUrl: z.string().max(500).default(""),
      screenshot: z
        .object({
          // 2 MB decoded is about 2.8M base64 characters; the cap rejects
          // oversized payloads before any decoding work happens.
          dataBase64: z.string().min(1).max(2_800_000, "Screenshot is too large. The limit is 2 MB."),
          mimeType: z.string().max(40),
        })
        .nullable()
        .optional(),
    }),
    response: z.object({ id: z.number(), code: z.string(), held: z.boolean(), holdReason: z.string().nullable() }),
    async handler(ctx, args) {
      const me = await requireActive(ctx);
      const standing = await memberStanding(ctx, me);
      const needText = `${args.title} ${args.description} ${args.whyItMatters} ${args.whoExperiences} ${args.successDefinition}`;
      checkSpam(needText, me.isOwner);
      const referenceUrl = cleanUrl(args.referenceUrl, "Reference link");
      const repeat = await checkOwnRepeat(ctx, "need", me, `${args.title} ${args.description}`);
      if (repeat === "exact") throw new Error(EXACT_REPEAT_MESSAGE);
      // Every free-text field counts toward link stuffing; the validated
      // reference link field does not (Step 38), so an honest first need
      // with a reference and one link in the text publishes.
      let hold = holdDecision(standing, repeat, countLinks(needText));
      const screenshot = args.screenshot ? validateScreenshot(args.screenshot) : null;
      const reservation = await graduatedRateLimit(ctx, "need", me, standing);
      const db = ctx.db<typeof schema>();
      let screenshotBlobKey: string | null = null;
      let insertedId: number | null = null;
      try {
        if (screenshot) {
          screenshotBlobKey = `need-screenshots/${crypto.randomUUID()}.${screenshot.extension}`;
          await ctx.blobs.put(screenshotBlobKey, screenshot.bytes, { contentType: screenshot.contentType });
        }
        const [inserted] = await db
          .insert(schema.needs)
          .values({
            title: args.title,
            description: args.description,
            whyItMatters: args.whyItMatters,
            whoExperiences: args.whoExperiences,
            successDefinition: args.successDefinition,
            category: args.category,
            referenceUrl,
            screenshotBlobKey,
            screenshotContentType: screenshot?.contentType ?? null,
            authorKey: me.key,
            hidden: hold ? 1 : 0,
          })
          .returning();
        if (!inserted) throw new Error("Could not publish the need. Please try again.");
        insertedId = inserted.id;
        // Concurrent identical submissions both pass the pre-insert
        // check; the later row rechecks against earlier rows only and
        // removes or holds itself, so at most one copy publishes.
        const raced = await checkOwnRepeat(ctx, "need", me, `${args.title} ${args.description}`, {
          beforeId: inserted.id,
        });
        if (raced === "exact") throw new Error(EXACT_REPEAT_MESSAGE);
        if (raced === "near" && !hold) {
          hold = holdDecision(standing, "near", 0);
          await db.update(schema.needs).set({ hidden: 1 }).where(eq(schema.needs.id, inserted.id));
        }
        await indexNeed(ctx, { ...inserted, hidden: hold ? 1 : inserted.hidden });
        if (hold) await createHold(ctx, "need", inserted.id, me.key, hold.reason, hold.detail);
        await addTimeline(
          ctx,
          inserted.id,
          null,
          "need_submitted",
          screenshot ? "Original problem submitted with a screenshot." : "Original problem submitted.",
          me.key,
          referenceUrl,
        );
        ctx.invalidateQueries();
        return { id: inserted.id, code: `NEED-${String(inserted.id).padStart(4, "0")}`, held: Boolean(hold), holdReason: hold?.reason ?? null };
      } catch (error) {
        // Do not leave a half-published need behind when its hold or
        // history write fails after the row was inserted.
        if (insertedId !== null)
          await db.delete(schema.needs).where(eq(schema.needs.id, insertedId)).catch(() => undefined);
        if (screenshotBlobKey) await ctx.blobs.delete(screenshotBlobKey).catch(() => undefined);
        await releaseRateReservation(ctx, reservation.reservationId);
        throw error;
      }
    },
  }),

  getNeed: defineAction({
    description: "Returns one need with its discussion (newest 100 comments visible to the viewer, plus one focused comment when an alert lands on it), proposals, append-only history and related needs.",
    request: z.object({
      id: z.number().int().positive(),
      // Step 55: opening a comment alert asks for that exact comment even
      // when it sits outside the newest-100 discussion window, so exact
      // landing never degrades to the section heading at burst scale.
      focusCommentId: z.number().int().positive().nullable().optional().default(null),
    }),
    response: z.object({
      need: needSummary.extend({
        whyItMatters: z.string(),
        whoExperiences: z.string(),
        successDefinition: z.string(),
        referenceUrl: z.string().nullable(),
      }),
      comments: z.array(commentShape),
      viewerIsOwner: z.boolean(),
      // Exact live discussion total visible to this viewer, so the
      // Discussion heading stays true when only the newest 100 show.
      commentsTotal: z.number(),
      proposals: z.array(proposalSummary),
      timeline: z.array(timelineEventShape),
      // Exact number of history events visible to this viewer, so a long
      // history pages honestly instead of truncating silently (Step 40).
      timelineTotal: z.number(),
      related: z.array(needSummary),
      truncation: z.object({
        comments: z.boolean(),
        proposals: z.boolean(),
        timeline: z.boolean(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = identity(ctx);
      const [row] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.id));
      const needHold = row?.hidden ? await pendingHoldFor(ctx, "need", args.id) : null;
      if (!row || (row.hidden && !me.isOwner && !(needHold && row.authorKey === me.key)))
        throw new Error("This need does not exist or was removed by moderation.");
      if (row.withdrawnAt && !me.isOwner && row.authorKey !== me.key) {
        // Public tombstone: the direct link explains the withdrawal without
        // leaking the withdrawn content, counts, discussion or history,
        // which remain readable only by the author and the owner.
        return {
          need: {
            id: row.id,
            code: `NEED-${String(row.id).padStart(4, "0")}`,
            // Minimal marker only: no stored category, status or dates.
            title: "This need was withdrawn by its author",
            description: "",
            category: "Other",
            status: "open" as const,
            authorName: "",
            authorPublicId: null,
            supporterCount: 0,
            authorSupported: false,
            commentCount: 0,
            proposalCount: 0,
            supportedByMe: false,
            followerCount: 0,
            followedByMe: false,
            featured: false,
            screenshotUrl: null,
            duplicateOfId: null,
            duplicateOfCode: null,
            isMine: false,
            editedAt: null,
            withdrawn: true,
            hidden: false,
            held: false,
            holdReason: null,
            createdAt: safeIso(row.withdrawnAt),
            whyItMatters: "",
            whoExperiences: "",
            successDefinition: "",
            referenceUrl: null,
          },
          comments: [],
          viewerIsOwner: false,
          commentsTotal: 0,
          proposals: [],
          timeline: [],
          timelineTotal: 0,
          related: [],
          truncation: { comments: false, proposals: false, timeline: false },
        };
      }
      const [summary] = await summarizeNeeds(ctx, [row]);
      if (!summary) throw new Error("This need could not be loaded.");
      const commentVisibility = commentVisibilityFor(args.id, me);
      const proposalVisibility = me.isOwner
        ? eq(schema.proposals.needId, args.id)
        : and(
            eq(schema.proposals.needId, args.id),
            or(eq(schema.proposals.hidden, 0), eq(schema.proposals.builderKey, me.key)),
          );
      const [allCommentRows, commentTotalRows, commentLiveTotalRows, proposalRowsRaw, proposalTotalRows, timelineRowsRaw, timelineTotalRows] =
        await Promise.all([
          // Step 55: newest 100, shown chronologically. The old oldest-100
          // window made every comment past the hundredth invisible in the
          // discussion, including the newest one an alert just named.
          db.select().from(schema.comments).where(commentVisibility).orderBy(desc(schema.comments.id)).limit(101),
          db.select({ n: count() }).from(schema.comments).where(commentVisibility),
          db
            .select({ n: count() })
            .from(schema.comments)
            .where(and(commentVisibility, isNull(schema.comments.deletedAt))),
          db.select().from(schema.proposals).where(proposalVisibility).orderBy(desc(schema.proposals.id)).limit(51),
          db.select({ n: count() }).from(schema.proposals).where(proposalVisibility),
          db
            .select()
            .from(schema.timelineEvents)
            .where(timelineVisibility(args.id, me))
            .orderBy(asc(schema.timelineEvents.id))
            .limit(201),
          db
            .select({ n: count() })
            .from(schema.timelineEvents)
            .where(timelineVisibility(args.id, me)),
        ]);
      const commentWindow = allCommentRows.slice(0, 100).reverse();
      const proposalRows = proposalRowsRaw.slice(0, 50);
      const timelineRows = timelineRowsRaw.slice(0, 200);
      // A focused comment outside the window joins the list in id order,
      // under exactly the same visibility rule: a hidden or foreign
      // comment id reveals nothing and simply does not appear.
      let commentRows = commentWindow;
      if (args.focusCommentId && !commentWindow.some((c) => c.id === args.focusCommentId)) {
        const [focused] = await db
          .select()
          .from(schema.comments)
          .where(and(commentVisibility, eq(schema.comments.id, args.focusCommentId)))
          .limit(1);
        if (focused) commentRows = [...commentWindow, focused].sort((a, b) => a.id - b.id);
      }
      // Held and moderation-hidden comments stay visible to their author
      // and the owner with the reason; everyone else never receives them.
      const people = await profileInfoMap(ctx, [
        ...commentRows.map((c) => c.authorKey),
        ...timelineRows.map((t) => t.actorKey),
      ]);
      const related = row.withdrawnAt
        ? []
        : (await similarNeeds(ctx, row, row.id)).slice(0, 3).map(({ similarity: _s, sharedTerms: _t, reason: _r, ...summary }) => summary);
      return {
        need: {
          ...summary,
          whyItMatters: row.whyItMatters,
          whoExperiences: row.whoExperiences,
          successDefinition: row.successDefinition,
          referenceUrl: safeStoredUrl(row.referenceUrl),
        },
        comments: await mapCommentRows(ctx, commentRows, me, people),
        viewerIsOwner: me.isOwner,
        commentsTotal: commentLiveTotalRows[0]?.n ?? 0,
        proposals: await summarizeProposals(ctx, proposalRows, false, true),
        timeline: await mapTimelineRows(ctx, timelineRows, me),
        timelineTotal: timelineTotalRows[0]?.n ?? 0,
        related,
        truncation: {
          comments: (commentTotalRows[0]?.n ?? 0) > Math.min(100, commentWindow.length),
          proposals: (proposalTotalRows[0]?.n ?? 0) > proposalRows.length,
          timeline: (timelineTotalRows[0]?.n ?? 0) > timelineRows.length,
        },
      };
    },
  }),

  getNeedTimeline: defineAction({
    description:
      "Returns one cursor page of a need's append-only history, oldest first, with the exact visible total. Hidden-proposal events stay visible only to that builder and the owner, and a withdrawn need's history stays with its author and the owner.",
    request: z.object({
      id: z.number().int().positive(),
      afterId: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(200).default(200),
    }),
    response: z.object({
      events: z.array(timelineEventShape),
      total: z.number(),
      hasMore: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = identity(ctx);
      const [row] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.id)).limit(1);
      const needHold = row?.hidden ? await pendingHoldFor(ctx, "need", args.id) : null;
      if (!row || (row.hidden && !me.isOwner && !(needHold && row.authorKey === me.key)))
        throw new Error("This need does not exist or was removed by moderation.");
      if (row.withdrawnAt && !me.isOwner && row.authorKey !== me.key)
        return { events: [], total: 0, hasMore: false };
      const visibility = timelineVisibility(args.id, me);
      const [rows, totalRows] = await Promise.all([
        db
          .select()
          .from(schema.timelineEvents)
          .where(and(visibility, gt(schema.timelineEvents.id, args.afterId)))
          .orderBy(asc(schema.timelineEvents.id))
          .limit(args.limit + 1),
        db.select({ n: count() }).from(schema.timelineEvents).where(visibility),
      ]);
      const page = rows.slice(0, args.limit);
      return {
        events: await mapTimelineRows(ctx, page, me),
        total: totalRows[0]?.n ?? 0,
        hasMore: rows.length > args.limit,
      };
    },
  }),

  getNeedComments: defineAction({
    description:
      "Returns one cursor page of a need's discussion earlier than a given comment id, oldest first within the page, under exactly the need page visibility rule, with the exact live total visible to the viewer. A withdrawn need's discussion stays with its author and the owner.",
    request: z.object({
      id: z.number().int().positive(),
      beforeId: z.number().int().positive(),
      limit: z.number().int().min(1).max(100).default(100),
    }),
    response: z.object({
      comments: z.array(commentShape),
      total: z.number(),
      hasMore: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = identity(ctx);
      const [row] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.id)).limit(1);
      const needHold = row?.hidden ? await pendingHoldFor(ctx, "need", args.id) : null;
      if (!row || (row.hidden && !me.isOwner && !(needHold && row.authorKey === me.key)))
        throw new Error("This need does not exist or was removed by moderation.");
      if (row.withdrawnAt && !me.isOwner && row.authorKey !== me.key)
        return { comments: [], total: 0, hasMore: false };
      const visibility = commentVisibilityFor(args.id, me);
      const [rows, totalRows] = await Promise.all([
        db
          .select()
          .from(schema.comments)
          .where(and(visibility, lt(schema.comments.id, args.beforeId)))
          .orderBy(desc(schema.comments.id))
          .limit(args.limit + 1),
        db
          .select({ n: count() })
          .from(schema.comments)
          .where(and(visibility, isNull(schema.comments.deletedAt))),
      ]);
      const page = rows.slice(0, args.limit).reverse();
      return {
        comments: await mapCommentRows(ctx, page, me),
        total: totalRows[0]?.n ?? 0,
        hasMore: rows.length > args.limit,
      };
    },
  }),

  editNeed: defineAction({
    description:
      "Edits the author's own need with the same validation as submission, records the changed fields in the append-only history, and notifies followers and proposal builders.",
    request: z.object({
      needId: z.number().int().positive(),
      title: z.string().trim().min(8, "Title must be at least 8 characters.").max(100),
      description: z.string().trim().min(30, "Description must be at least 30 characters.").max(1500),
      whyItMatters: z.string().trim().min(10, "Tell us why this matters (at least 10 characters).").max(1000),
      whoExperiences: z.string().trim().min(3, "Tell us who experiences this problem.").max(500),
      successDefinition: z.string().trim().min(10, "Describe what success looks like (at least 10 characters).").max(1000),
      category: z.enum(CATEGORIES),
      referenceUrl: z.string().max(500).default(""),
      screenshotAction: z.enum(["keep", "remove", "replace"]).default("keep"),
      screenshot: z
        .object({
          dataBase64: z.string().min(1).max(2_800_000, "Screenshot is too large. The limit is 2 MB."),
          mimeType: z.string().max(40),
        })
        .nullable()
        .optional(),
    }),
    response: z.object({ ok: z.literal(true), changed: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; changed: boolean }> {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.needId)).limit(1);
      if (!need) throw new Error("This need does not exist.");
      if (need.authorKey !== me.key) throw new Error("Only the author can edit this need.");
      if (need.hidden && !(await pendingHoldFor(ctx, "need", need.id)))
        throw new Error("This need was hidden by moderation and cannot be edited.");
      if (need.withdrawnAt) throw new Error("This need was withdrawn and is a closed record. It cannot be edited.");
      const editNeedText = `${args.title} ${args.description} ${args.whyItMatters} ${args.whoExperiences} ${args.successDefinition}`;
      checkSpam(editNeedText, me.isOwner);
      const referenceUrl = cleanUrl(args.referenceUrl, "Reference link");
      if (args.screenshotAction === "replace" && !args.screenshot)
        throw new Error("Choose a screenshot to replace the current one, or keep the existing screenshot.");
      const screenshot =
        args.screenshotAction === "replace" && args.screenshot ? validateScreenshot(args.screenshot) : null;
      const changed: string[] = [];
      if (args.title !== need.title) changed.push("title");
      if (args.description !== need.description) changed.push("description");
      if (args.whyItMatters !== need.whyItMatters) changed.push("why it matters");
      if (args.whoExperiences !== need.whoExperiences) changed.push("who experiences it");
      if (args.successDefinition !== need.successDefinition) changed.push("what success looks like");
      if (args.category !== need.category) changed.push("category");
      if (referenceUrl !== need.referenceUrl) changed.push("reference link");
      if (args.screenshotAction === "replace") changed.push(need.screenshotBlobKey ? "screenshot replaced" : "screenshot added");
      if (args.screenshotAction === "remove" && need.screenshotBlobKey) changed.push("screenshot removed");
      if (changed.length === 0) return { ok: true, changed: false };
      await checkEditSpam(
        ctx, "need", me, need.id,
        `${args.title} ${args.description}`,
        editNeedText,
        `${need.title} ${need.description} ${need.whyItMatters} ${need.whoExperiences} ${need.successDefinition}`,
      );
      const reservationId = await checkRateEvent(ctx, "need_edit", me.key);
      let newBlobKey: string | null = null;
      const now = nextUpdatedAt(need.updatedAt);
      try {
        if (screenshot) {
          newBlobKey = `need-screenshots/${crypto.randomUUID()}.${screenshot.extension}`;
          await ctx.blobs.put(newBlobKey, screenshot.bytes, { contentType: screenshot.contentType });
        }
        const updated = await db
          .update(schema.needs)
          .set({
            title: args.title,
            description: args.description,
            whyItMatters: args.whyItMatters,
            whoExperiences: args.whoExperiences,
            successDefinition: args.successDefinition,
            category: args.category,
            referenceUrl,
            screenshotBlobKey:
              args.screenshotAction === "replace"
                ? newBlobKey
                : args.screenshotAction === "remove"
                  ? null
                  : need.screenshotBlobKey,
            screenshotContentType:
              args.screenshotAction === "replace"
                ? (screenshot?.contentType ?? null)
                : args.screenshotAction === "remove"
                  ? null
                  : need.screenshotContentType,
            editedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.needs.id, args.needId),
              eq(schema.needs.updatedAt, need.updatedAt),
              isNull(schema.needs.withdrawnAt),
            ),
          )
          .returning({ id: schema.needs.id });
        if (updated.length === 0)
          throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
        const [freshNeed] = await db.select().from(schema.needs).where(eq(schema.needs.id, need.id)).limit(1);
        if (freshNeed) await indexNeed(ctx, freshNeed);
      } catch (error) {
        if (newBlobKey) await ctx.blobs.delete(newBlobKey).catch(() => undefined);
        await releaseRateReservation(ctx, reservationId);
        throw error;
      }
      await recordRateEvent(ctx, "need_edit", me.key);
      const code = `NEED-${String(need.id).padStart(4, "0")}`;
      const timelineId = await addTimeline(
        ctx,
        need.id,
        null,
        "need_edited",
        `Need edited by its author. Changed: ${changed.join(", ")}.`,
        me.key,
      );
      if (
        need.screenshotBlobKey &&
        (args.screenshotAction === "remove" || args.screenshotAction === "replace")
      )
        await ctx.blobs.delete(need.screenshotBlobKey).catch(() => undefined);
      const builderKeys: string[] = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await db
          .select({ builderKey: schema.proposals.builderKey })
          .from(schema.proposals)
          .where(
            and(
              eq(schema.proposals.needId, need.id),
              eq(schema.proposals.hidden, 0),
              ne(schema.proposals.status, "cancelled"),
            ),
          )
          .orderBy(asc(schema.proposals.id))
          .limit(1000)
          .offset(offset);
        builderKeys.push(...page.map((r) => r.builderKey));
        if (page.length < 1000) break;
      }
      await notifyNeedActivity(ctx, {
        needId: need.id,
        proposalId: null,
        type: "need_edited",
        sourceId: need.id,
        actorKey: me.key,
        body: `The author edited ${code}. Changed: ${changed.join(", ")}.`,
        extraRecipients: builderKeys,
        dedupeKey: timelineId ? `timeline:${timelineId}` : undefined,
      });
      if (changed.includes("category")) {
        const [freshNeed] = await db.select().from(schema.needs).where(eq(schema.needs.id, need.id)).limit(1);
        if (freshNeed) await notifyMatchedTestersForNeed(ctx, freshNeed, me.key);
      }
      ctx.invalidateQueries();
      return { ok: true, changed: true };
    },
  }),

  withdrawNeed: defineAction({
    description:
      "Withdraws the author's own need from the public board and counts, keeping its history for the author and owner and notifying supporters, followers and builders. Blocked while an accepted, in-progress or testing proposal depends on it.",
    request: z.object({ needId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.needId)).limit(1);
      if (!need) throw new Error("This need does not exist.");
      if (need.authorKey !== me.key) throw new Error("Only the author can withdraw this need.");
      const withdrawHold = need.hidden ? await pendingHoldFor(ctx, "need", need.id) : null;
      if (need.hidden && !withdrawHold)
        throw new Error("This need was hidden by moderation and cannot be withdrawn.");
      if (need.withdrawnAt) throw new Error("This need was already withdrawn.");
      const blocking = await db
        .select({ id: schema.proposals.id, status: schema.proposals.status })
        .from(schema.proposals)
        .where(
          and(
            eq(schema.proposals.needId, need.id),
            eq(schema.proposals.hidden, 0),
            inArray(schema.proposals.status, ["accepted", "in_progress", "testing"]),
          ),
        )
        .limit(1);
      if (blocking.length > 0)
        throw new Error(
          "This need cannot be withdrawn while a builder's accepted, in-progress or testing proposal depends on it.",
        );
      const reservationId = await checkRateEvent(ctx, "need_withdraw", me.key);
      const supporterKeys: string[] = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await db
          .select({ userKey: schema.supports.userKey })
          .from(schema.supports)
          .where(eq(schema.supports.needId, need.id))
          .orderBy(asc(schema.supports.id))
          .limit(1000)
          .offset(offset);
        supporterKeys.push(...page.map((r) => r.userKey));
        if (page.length < 1000) break;
      }
      const builderKeys: string[] = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await db
          .select({ builderKey: schema.proposals.builderKey })
          .from(schema.proposals)
          .where(
            and(
              eq(schema.proposals.needId, need.id),
              eq(schema.proposals.hidden, 0),
              ne(schema.proposals.status, "cancelled"),
            ),
          )
          .orderBy(asc(schema.proposals.id))
          .limit(1000)
          .offset(offset);
        builderKeys.push(...page.map((r) => r.builderKey));
        if (page.length < 1000) break;
      }
      const now = nextUpdatedAt(need.updatedAt);
      const withdrawn = await db
        .update(schema.needs)
        .set({ withdrawnAt: now, featured: 0, updatedAt: now })
        .where(
          and(
            eq(schema.needs.id, need.id),
            eq(schema.needs.updatedAt, need.updatedAt),
            isNull(schema.needs.withdrawnAt),
          ),
        )
        .returning({ id: schema.needs.id });
      if (withdrawn.length === 0) {
        await releaseRateReservation(ctx, reservationId);
        throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
      }
      await recordRateEvent(ctx, "need_withdraw", me.key);
      if (withdrawHold) await resolvePendingHolds(ctx, "need", need.id, "dismissed", me.key);
      const code = `NEED-${String(need.id).padStart(4, "0")}`;
      const timelineId = await addTimeline(
        ctx,
        need.id,
        null,
        "need_withdrawn",
        "Need withdrawn by its author. It has left the public board and counts; this history remains for the author and the platform owner.",
        me.key,
      );
      await notifyNeedActivity(ctx, {
        needId: need.id,
        proposalId: null,
        type: "need_withdrawn",
        sourceId: need.id,
        actorKey: me.key,
        body: `${code} was withdrawn by its author and has left the public board.`,
        extraRecipients: [...supporterKeys, ...builderKeys],
        dedupeKey: timelineId ? `timeline:${timelineId}` : undefined,
        allowWithdrawn: true,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  editComment: defineAction({
    description: "Edits the author's own discussion comment and marks it as edited with a timestamp.",
    request: z.object({
      commentId: z.number().int().positive(),
      content: z.string().trim().min(1, "Write something first.").max(1000),
    }),
    response: z.object({ ok: z.literal(true), changed: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; changed: boolean }> {
      const me = await requireActive(ctx);
      checkSpam(args.content, me.isOwner);
      const db = ctx.db<typeof schema>();
      const [comment] = await db
        .select()
        .from(schema.comments)
        .where(eq(schema.comments.id, args.commentId))
        .limit(1);
      if (!comment) throw new Error("This comment does not exist.");
      if (comment.authorKey !== me.key) throw new Error("Only the author can edit this comment.");
      if (comment.hidden && !(await pendingHoldFor(ctx, "comment", comment.id)))
        throw new Error("This comment was hidden by moderation and cannot be edited.");
      if (comment.deletedAt) throw new Error("A deleted comment cannot be edited.");
      const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, comment.needId)).limit(1);
      if (!need || need.hidden) throw new Error("This comment does not exist.");
      if (need.withdrawnAt) throw new Error("This need was withdrawn, so its discussion is closed.");
      if (args.content === comment.content) return { ok: true, changed: false };
      await checkEditSpam(ctx, "comment", me, comment.id, args.content, args.content, comment.content);
      const reservationId = await checkRateEvent(ctx, "comment_edit", me.key);
      const updated = await db
        .update(schema.comments)
        .set({ content: args.content, editedAt: new Date() })
        .where(
          and(
            eq(schema.comments.id, args.commentId),
            eq(schema.comments.content, comment.content),
            isNull(schema.comments.deletedAt),
          ),
        )
        .returning({ id: schema.comments.id });
      if (updated.length === 0) {
        await releaseRateReservation(ctx, reservationId);
        throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
      }
      // Alerts carried the comment text; refresh those copies too, so the
      // words the author replaced do not keep circulating (deleting the
      // comment already scrubs them entirely).
      await db
        .update(schema.notifications)
        .set({ body: previewText(args.content, 300) })
        .where(
          and(eq(schema.notifications.type, "comment"), eq(schema.notifications.sourceId, args.commentId)),
        );
      await recordRateEvent(ctx, "comment_edit", me.key);
      ctx.invalidateQueries();
      return { ok: true, changed: true };
    },
  }),

  deleteComment: defineAction({
    description:
      "Deletes the author's own comment, scrubbing its content and leaving a tombstone in the discussion thread.",
    request: z.object({ commentId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [comment] = await db
        .select()
        .from(schema.comments)
        .where(eq(schema.comments.id, args.commentId))
        .limit(1);
      if (!comment) throw new Error("This comment does not exist.");
      if (comment.authorKey !== me.key) throw new Error("Only the author can delete this comment.");
      const deleteHold = comment.hidden ? await pendingHoldFor(ctx, "comment", comment.id) : null;
      if (comment.hidden && !deleteHold)
        throw new Error("This comment was hidden by moderation and cannot be deleted by its author.");
      if (comment.deletedAt) throw new Error("This comment was already deleted.");
      const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, comment.needId)).limit(1);
      if (!need || need.hidden) throw new Error("This comment does not exist.");
      const reservationId = await checkRateEvent(ctx, "comment_delete", me.key);
      const deleted = await db
        .update(schema.comments)
        .set({ content: "", deletedAt: new Date() })
        .where(and(eq(schema.comments.id, args.commentId), isNull(schema.comments.deletedAt)))
        .returning({ id: schema.comments.id });
      if (deleted.length === 0) {
        await releaseRateReservation(ctx, reservationId);
        throw new Error("This comment was already deleted.");
      }
      if (deleteHold) await resolvePendingHolds(ctx, "comment", comment.id, "dismissed", me.key);
      // Notifications carried the comment text; scrub those copies too.
      await db
        .update(schema.notifications)
        .set({ body: "" })
        .where(
          and(eq(schema.notifications.type, "comment"), eq(schema.notifications.sourceId, args.commentId)),
        );
      await recordRateEvent(ctx, "comment_delete", me.key);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  editProposal: defineAction({
    description:
      "Edits the builder's own proposal while it is not completed or cancelled, records the changed fields in the need history, and notifies the need author and followers.",
    request: z.object({
      proposalId: z.number().int().positive(),
      title: z.string().trim().min(8, "Proposal title must be at least 8 characters.").max(120),
      solution: z.string().trim().min(30, "Describe the proposed solution (at least 30 characters).").max(2000),
      whatWillBeBuilt: z.string().trim().min(10).max(1500),
      technicalApproach: z.string().trim().min(10).max(1500),
      timeline: z.string().trim().min(3).max(300),
      limitations: z.string().trim().min(3).max(1000),
      demoUrl: z.string().max(500).default(""),
      repoUrl: z.string().max(500).default(""),
    }),
    response: z.object({ ok: z.literal(true), changed: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; changed: boolean }> {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [proposal] = await db
        .select()
        .from(schema.proposals)
        .where(eq(schema.proposals.id, args.proposalId))
        .limit(1);
      if (!proposal) throw new Error("This proposal does not exist.");
      if (proposal.builderKey !== me.key) throw new Error("Only the builder can edit this proposal.");
      const proposalHold = proposal.hidden ? await pendingHoldFor(ctx, "proposal", proposal.id) : null;
      if (proposal.hidden && !proposalHold)
        throw new Error("This proposal was hidden by moderation and cannot be edited.");
      if (proposal.status === "completed" || proposal.status === "cancelled")
        throw new Error(`A ${proposal.status} proposal is a closed record and cannot be edited.`);
      const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, proposal.needId)).limit(1);
      if (!need || need.hidden) throw new Error("This proposal does not exist.");
      if (need.withdrawnAt) throw new Error("This need was withdrawn, so its proposals can no longer be edited.");
      const editProposalText = `${args.title} ${args.solution} ${args.whatWillBeBuilt} ${args.technicalApproach} ${args.timeline} ${args.limitations}`;
      checkSpam(editProposalText, me.isOwner);
      const demoUrl = cleanUrl(args.demoUrl, "Demo URL");
      const repoUrl = cleanUrl(args.repoUrl, "Repository URL");
      const changed: string[] = [];
      if (args.title !== proposal.title) changed.push("title");
      if (args.solution !== proposal.solution) changed.push("proposed solution");
      if (args.whatWillBeBuilt !== proposal.whatWillBeBuilt) changed.push("what will be built");
      if (args.technicalApproach !== proposal.technicalApproach) changed.push("technical approach");
      if (args.timeline !== proposal.timeline) changed.push("timeline");
      if (args.limitations !== proposal.limitations) changed.push("limitations");
      if (demoUrl !== proposal.demoUrl) changed.push("demo link");
      if (repoUrl !== proposal.repoUrl) changed.push("repository link");
      if (changed.length === 0) return { ok: true, changed: false };
      await checkEditSpam(
        ctx, "proposal", me, proposal.id,
        `${args.title} ${args.solution}`,
        editProposalText,
        `${proposal.title} ${proposal.solution} ${proposal.whatWillBeBuilt} ${proposal.technicalApproach} ${proposal.timeline} ${proposal.limitations}`,
      );
      const reservationId = await checkRateEvent(ctx, "proposal_edit", me.key);
      const now = nextUpdatedAt(proposal.updatedAt);
      const updated = await db
        .update(schema.proposals)
        .set({
          title: args.title,
          solution: args.solution,
          whatWillBeBuilt: args.whatWillBeBuilt,
          technicalApproach: args.technicalApproach,
          timeline: args.timeline,
          limitations: args.limitations,
          demoUrl,
          repoUrl,
          verified: 0,
          editedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.proposals.id, args.proposalId),
            eq(schema.proposals.updatedAt, proposal.updatedAt),
            ne(schema.proposals.status, "completed"),
            ne(schema.proposals.status, "cancelled"),
          ),
        )
        .returning({ id: schema.proposals.id });
      if (updated.length === 0) {
        await releaseRateReservation(ctx, reservationId);
        throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
      }
      await recordRateEvent(ctx, "proposal_edit", me.key);
      // A held proposal's edit enters history like any other (Step 40);
      // timeline visibility withholds it from the public until the
      // proposal is approved, so approval never rewrites the record.
      const timelineId = await addTimeline(
        ctx,
        proposal.needId,
        proposal.id,
        "proposal_edited",
        `Build proposal edited by its builder. Changed: ${changed.join(", ")}.`,
        me.key,
      );
      await notifyNeedActivity(ctx, {
        needId: proposal.needId,
        proposalId: proposal.id,
        type: "proposal_edited",
        sourceId: proposal.id,
        actorKey: me.key,
        body: `Build proposal "${args.title}" was edited. Changed: ${changed.join(", ")}.`,
        dedupeKey: timelineId ? `timeline:${timelineId}` : `proposal-edited:${proposal.id}:${now.getTime()}`,
      });
      ctx.invalidateQueries();
      return { ok: true, changed: true };
    },
  }),

  toggleSupport: defineAction({
    description:
      "Supports a need once per account, or withdraws that support. The author cannot add support to their own need; withdrawing a legacy self-support still works. Counts are computed on the server. Sending the desired supported state makes retries and double taps idempotent.",
    request: z.object({
      needId: z.number().int().positive(),
      supported: z.boolean().optional(),
    }),
    response: z.object({ supported: z.boolean(), supporterCount: z.number() }),
    async handler(ctx, args) {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.needId));
      if (!need || need.hidden) throw new Error("This need does not exist.");
      const loadExisting = async () =>
        (
          await db
            .select()
            .from(schema.supports)
            .where(and(eq(schema.supports.needId, args.needId), eq(schema.supports.userKey, me.key)))
            .limit(1)
        )[0];
      let existing = await loadExisting();
      const desired = args.supported ?? !existing;
      // Step 65: support reads as community interest, so the author
      // cannot add their own. An existing legacy self-support stays
      // counted and labelled until the author withdraws it; a retry of
      // the already-supported state stays idempotent, never an error.
      if (desired && !existing && need.authorKey === me.key)
        throw new Error("You cannot support your own need. Support counts community interest, not the author.");
      if (need.withdrawnAt && desired && !existing)
        throw new Error("This need was withdrawn by its author and can no longer be supported.");
      if (desired && !existing) {
        const reservation = await graduatedRateLimit(ctx, "support", me);
        let insertedByMe = true;
        try {
          await db.insert(schema.supports).values({ needId: args.needId, userKey: me.key });
          await checkBurst(ctx, "support", me);
        } catch (error) {
          await releaseRateReservation(ctx, reservation.reservationId);
          if (!isUniqueConflict(error)) throw error;
          existing = await loadExisting();
          if (!existing) throw error;
          insertedByMe = false;
        }
        if (insertedByMe) {
          // Support history reconciles with the supporter count (Step 40):
          // the first support, each withdrawal and each return are events,
          // so supports minus withdrawals always equals the count. The
          // partial unique index keeps the first-support event once-only.
          const [priorSupport] = await db
            .select({ id: schema.timelineEvents.id })
            .from(schema.timelineEvents)
            .where(
              and(
                eq(schema.timelineEvents.needId, args.needId),
                eq(schema.timelineEvents.actorKey, me.key),
                eq(schema.timelineEvents.eventType, "community_support"),
              ),
            )
            .limit(1);
          if (priorSupport)
            await addTimeline(ctx, args.needId, null, "support_restored", "A community member supported this need again.", me.key);
          else
            await addTimeline(ctx, args.needId, null, "community_support", "A community member supported this need.", me.key);
        }
      } else if (!desired && existing) {
        const deleted = await db
          .delete(schema.supports)
          .where(and(eq(schema.supports.needId, args.needId), eq(schema.supports.userKey, me.key)))
          .returning({ id: schema.supports.id });
        if (deleted.length > 0)
          await addTimeline(ctx, args.needId, null, "support_withdrawn", "A community member withdrew support for this need.", me.key);
      }
      const [countRow] = await db
        .select({ n: count() })
        .from(schema.supports)
        .where(eq(schema.supports.needId, args.needId));
      const finalExisting = await loadExisting();
      ctx.invalidateQueries();
      return { supported: Boolean(finalExisting), supporterCount: countRow?.n ?? 0 };
    },
  }),

  addComment: defineAction({
    description: "Adds a discussion comment to a need.",
    request: z.object({
      needId: z.number().int().positive(),
      content: z.string().trim().min(1, "Write something first.").max(1000),
    }),
    response: z.object({ ok: z.literal(true), held: z.boolean(), holdReason: z.string().nullable() }),
    async handler(ctx, args): Promise<{ ok: true; held: boolean; holdReason: string | null }> {
      const me = await requireActive(ctx);
      const standing = await memberStanding(ctx, me);
      checkSpam(args.content, me.isOwner);
      const repeat = await checkOwnRepeat(ctx, "comment", me, args.content);
      if (repeat === "exact") throw new Error(EXACT_REPEAT_MESSAGE);
      let hold = holdDecision(standing, repeat, countLinks(args.content));
      const db = ctx.db<typeof schema>();
      const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.needId));
      if (!need || need.hidden) throw new Error("This need does not exist.");
      if (need.withdrawnAt) throw new Error("This need was withdrawn by its author.");
      const reservation = await graduatedRateLimit(ctx, "comment", me, standing);
      let inserted: typeof schema.comments.$inferSelect | undefined;
      try {
        [inserted] = await db
          .insert(schema.comments)
          .values({ needId: args.needId, authorKey: me.key, content: args.content, hidden: hold ? 1 : 0 })
          .returning();
        if (!inserted) throw new Error("Could not post the comment. Please try again.");
        // Concurrent identical comments: the later row rechecks against
        // earlier rows only and removes or holds itself.
        const raced = await checkOwnRepeat(ctx, "comment", me, args.content, { beforeId: inserted.id });
        if (raced === "exact") throw new Error(EXACT_REPEAT_MESSAGE);
        if (raced === "near" && !hold) {
          hold = holdDecision(standing, "near", 0);
          await db.update(schema.comments).set({ hidden: 1 }).where(eq(schema.comments.id, inserted.id));
        }
        if (hold) await createHold(ctx, "comment", inserted.id, me.key, hold.reason, hold.detail);
      } catch (error) {
        // Never leave a hidden comment with no hold row explaining it.
        if (inserted)
          await db.delete(schema.comments).where(eq(schema.comments.id, inserted.id)).catch(() => undefined);
        await releaseRateReservation(ctx, reservation.reservationId);
        throw error;
      }
      if (!hold)
        await notifyNeedActivity(ctx, {
          needId: args.needId,
          proposalId: null,
          type: "comment",
          sourceId: inserted?.id ?? null,
          dedupeKey: inserted ? `comment:${inserted.id}` : undefined,
          actorKey: me.key,
          body: args.content,
        });
      ctx.invalidateQueries();
      return { ok: true, held: Boolean(hold), holdReason: hold?.reason ?? null };
    },
  }),

  submitProposal: defineAction({
    description: "Submits a build proposal against an existing need. Multiple proposals per need are allowed.",
    request: z.object({
      needId: z.number().int().positive(),
      title: z.string().trim().min(8, "Proposal title must be at least 8 characters.").max(120),
      solution: z.string().trim().min(30, "Describe the proposed solution (at least 30 characters).").max(2000),
      whatWillBeBuilt: z.string().trim().min(10).max(1500),
      technicalApproach: z.string().trim().min(10).max(1500),
      timeline: z.string().trim().min(3).max(300),
      limitations: z.string().trim().min(3).max(1000),
      demoUrl: z.string().max(500).default(""),
      repoUrl: z.string().max(500).default(""),
    }),
    response: z.object({ id: z.number(), held: z.boolean(), holdReason: z.string().nullable() }),
    async handler(ctx, args) {
      const me = await requireActive(ctx);
      const standing = await memberStanding(ctx, me);
      const proposalText = `${args.title} ${args.solution} ${args.whatWillBeBuilt} ${args.technicalApproach} ${args.timeline} ${args.limitations}`;
      checkSpam(proposalText, me.isOwner);
      const demoUrl = cleanUrl(args.demoUrl, "Demo URL");
      const repoUrl = cleanUrl(args.repoUrl, "Repository URL");
      const repeat = await checkOwnRepeat(ctx, "proposal", me, `${args.title} ${args.solution}`);
      if (repeat === "exact") throw new Error(EXACT_REPEAT_MESSAGE);
      // Free-text links count in every field; the validated demo and
      // repository link fields do not (Step 38), so an honest new
      // builder with both links publishes instead of being held.
      let hold = holdDecision(standing, repeat, countLinks(proposalText));
      const db = ctx.db<typeof schema>();
      const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.needId));
      if (!need || need.hidden) throw new Error("This need does not exist.");
      if (need.withdrawnAt) throw new Error("This need was withdrawn by its author.");
      const reservation = await graduatedRateLimit(ctx, "proposal", me, standing);
      let inserted: typeof schema.proposals.$inferSelect | undefined;
      try {
        [inserted] = await db
          .insert(schema.proposals)
        .values({
          needId: args.needId,
          builderKey: me.key,
          title: args.title,
          solution: args.solution,
          whatWillBeBuilt: args.whatWillBeBuilt,
          technicalApproach: args.technicalApproach,
          timeline: args.timeline,
          limitations: args.limitations,
          demoUrl,
          repoUrl,
            hidden: hold ? 1 : 0,
          })
          .returning();
      } catch (error) {
        await releaseRateReservation(ctx, reservation.reservationId);
        throw error;
      }
      if (!inserted) {
        await releaseRateReservation(ctx, reservation.reservationId);
        throw new Error("Could not submit the proposal.");
      }
      // Concurrent identical proposals: the later row rechecks against
      // earlier rows only and removes or holds itself.
      const raced = await checkOwnRepeat(ctx, "proposal", me, `${args.title} ${args.solution}`, {
        beforeId: inserted.id,
      });
      if (raced === "exact") {
        await db.delete(schema.proposals).where(eq(schema.proposals.id, inserted.id)).catch(() => undefined);
        await releaseRateReservation(ctx, reservation.reservationId);
        throw new Error(EXACT_REPEAT_MESSAGE);
      }
      if (raced === "near" && !hold) {
        hold = holdDecision(standing, "near", 0);
        await db.update(schema.proposals).set({ hidden: 1 }).where(eq(schema.proposals.id, inserted.id));
      }
      if (hold) {
        // Held proposals leave no public history or notification until the
        // owner approves them; the builder sees the hold with its reason.
        // The submitted event is still written now (Step 40) and withheld
        // by timeline visibility, so edits made while held and the later
        // approval read in true order instead of approval rewriting it.
        try {
          await createHold(ctx, "proposal", inserted.id, me.key, hold.reason, hold.detail);
          await addTimeline(ctx, args.needId, inserted.id, "proposal_submitted", `Build proposal submitted: ${args.title}`, me.key, demoUrl ?? repoUrl);
        } catch (error) {
          // Never leave a hidden proposal with no hold row explaining it.
          await db.delete(schema.proposals).where(eq(schema.proposals.id, inserted.id)).catch(() => undefined);
          await releaseRateReservation(ctx, reservation.reservationId);
          throw error;
        }
      } else {
        await addTimeline(ctx, args.needId, inserted.id, "proposal_submitted", `Build proposal submitted: ${args.title}`, me.key, demoUrl ?? repoUrl);
        await notifyNeedActivity(ctx, {
          needId: args.needId,
          proposalId: inserted.id,
          type: "proposal",
          sourceId: inserted.id,
          dedupeKey: `proposal:${inserted.id}`,
          actorKey: me.key,
          body: `Build proposal submitted: ${args.title}`,
        });
      }
      ctx.invalidateQueries();
      return { id: inserted.id, held: Boolean(hold), holdReason: hold?.reason ?? null };
    },
  }),

  getProposal: defineAction({
    description: "Returns a build workspace: proposal, original need, milestones, progress updates, testing requests with deadline, tester target and feedback summaries, a proposal-level feedback summary, and individual tester feedback. A focused milestone, progress update, testing request or feedback row named by an alert is included even beyond the shown window bounds.",
    request: z.object({
      id: z.number().int().positive(),
      // Step 61: opening a workspace alert asks for that exact row even
      // when it sits beyond the first 100 milestones, newest 50 progress
      // updates, newest 20 testing requests or newest 100 feedback rows,
      // so exact landing never degrades to the section heading. A focused
      // id from another proposal reveals nothing and simply does not appear.
      focusMilestoneId: z.number().int().positive().nullable().optional().default(null),
      focusProgressId: z.number().int().positive().nullable().optional().default(null),
      focusTestingId: z.number().int().positive().nullable().optional().default(null),
      focusFeedbackId: z.number().int().positive().nullable().optional().default(null),
    }),
    response: z.object({
      proposal: proposalSummary.extend({
        whatWillBeBuilt: z.string(),
        technicalApproach: z.string(),
        timeline: z.string(),
        limitations: z.string(),
        completionNote: z.string().nullable(),
      }),
      milestones: z.array(z.object({ id: z.number(), title: z.string(), done: z.boolean() })),
      updates: z.array(
        z.object({
          id: z.number(),
          authorName: z.string(),
          authorPublicId: z.string().nullable(),
          content: z.string(),
          evidenceUrl: z.string().nullable(),
          createdAt: z.string(),
        }),
      ),
      testing: z.array(testingSummary),
      feedbackSummary: feedbackSummarySchema,
      feedback: z.array(
        z.object({
          id: z.number(),
          testingRequestId: z.number(),
          authorName: z.string(),
          authorPublicId: z.string().nullable(),
          easyToUse: z.string(),
          solvedProblem: z.string(),
          whatWorked: z.string(),
          whatFailed: z.string(),
          improvements: z.string(),
          useAgain: z.string(),
          bugReport: z.string().nullable(),
          device: z.string(),
          platform: z.string(),
          issueType: z.string(),
          rating: z.number().nullable(),
          editedAt: z.string().nullable(),
          // True only for the viewer's own feedback while its request is
          // open and the 24 hour edit window has not passed (Step 36).
          canEdit: z.boolean(),
          createdAt: z.string(),
        }),
      ),
      truncation: z.object({
        milestones: z.boolean(),
        updates: z.boolean(),
        testing: z.boolean(),
        feedback: z.boolean(),
      }),
      viewerIsOwner: z.boolean(),
      viewerIsNeedAuthor: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = identity(ctx);
      const [row] = await db.select().from(schema.proposals).where(eq(schema.proposals.id, args.id));
      if (!row) throw new Error("This build proposal does not exist.");
      const [summary] = await summarizeProposals(ctx, [row]);
      if (!summary) throw new Error("This build proposal is not available or was removed by moderation.");
      const [milestoneRowsRaw, updateRowsRaw, testingRowsRaw] = await Promise.all([
        db
          .select()
          .from(schema.milestones)
          .where(eq(schema.milestones.proposalId, args.id))
          .orderBy(asc(schema.milestones.id))
          .limit(101),
        db
          .select()
          .from(schema.progressUpdates)
          .where(eq(schema.progressUpdates.proposalId, args.id))
          .orderBy(desc(schema.progressUpdates.id))
          .limit(51),
        db
          .select()
          .from(schema.testingRequests)
          .where(eq(schema.testingRequests.proposalId, args.id))
          .orderBy(desc(schema.testingRequests.id))
          .limit(21),
      ]);
      const milestoneWindow = milestoneRowsRaw.slice(0, 100);
      const updateWindow = updateRowsRaw.slice(0, 50);
      const testingWindow = testingRowsRaw.slice(0, 20);
      // Step 61 exact landing beyond the bounds: a focused row outside
      // its window joins the list in id order, scoped to this proposal so
      // a foreign id reveals nothing. Truncation flags below still report
      // the window truth; one focused row never claims the list is whole.
      let milestoneRows = milestoneWindow;
      if (args.focusMilestoneId && !milestoneWindow.some((m) => m.id === args.focusMilestoneId)) {
        const [focused] = await db
          .select()
          .from(schema.milestones)
          .where(and(eq(schema.milestones.proposalId, args.id), eq(schema.milestones.id, args.focusMilestoneId)))
          .limit(1);
        if (focused) milestoneRows = [...milestoneWindow, focused].sort((a, b) => a.id - b.id);
      }
      let updateRows = updateWindow;
      if (args.focusProgressId && !updateWindow.some((u) => u.id === args.focusProgressId)) {
        const [focused] = await db
          .select()
          .from(schema.progressUpdates)
          .where(and(eq(schema.progressUpdates.proposalId, args.id), eq(schema.progressUpdates.id, args.focusProgressId)))
          .limit(1);
        if (focused) updateRows = [...updateWindow, focused].sort((a, b) => b.id - a.id);
      }
      // A focused feedback row may belong to a testing request outside
      // the newest 20; that request joins the list too, so the landed
      // feedback keeps its real context. The proposal feedback summary
      // and target below still describe the window set only.
      let focusedFeedback: typeof schema.feedback.$inferSelect | null = null;
      if (args.focusFeedbackId) {
        const [found] = await db
          .select({ feedback: schema.feedback })
          .from(schema.feedback)
          .innerJoin(schema.testingRequests, eq(schema.testingRequests.id, schema.feedback.testingRequestId))
          .where(and(eq(schema.testingRequests.proposalId, args.id), eq(schema.feedback.id, args.focusFeedbackId)))
          .limit(1);
        focusedFeedback = found?.feedback ?? null;
      }
      let testingRows = testingWindow;
      const extraTestingIds = [args.focusTestingId, focusedFeedback?.testingRequestId ?? null].filter(
        (v): v is number => v !== null && !testingWindow.some((t) => t.id === v),
      );
      if (extraTestingIds.length) {
        const extra = await db
          .select()
          .from(schema.testingRequests)
          .where(and(eq(schema.testingRequests.proposalId, args.id), inArray(schema.testingRequests.id, extraTestingIds)))
          .limit(extraTestingIds.length);
        if (extra.length) testingRows = [...testingWindow, ...extra].sort((a, b) => b.id - a.id);
      }
      const testing = await summarizeTesting(ctx, testingRows, true);
      const windowTesting = testing.filter((t) => testingWindow.some((w) => w.id === t.id));
      // Feedback rows travel for the window requests, so the list, the
      // cards and the summary describe the same set as an unfocused
      // visit; a focused feedback row joins on top of that window.
      const windowTestingIds = windowTesting.map((t) => t.id);
      const feedbackRowsRaw = windowTestingIds.length
        ? await db
            .select()
            .from(schema.feedback)
            .where(inArray(schema.feedback.testingRequestId, windowTestingIds))
            .orderBy(desc(schema.feedback.id))
            .limit(101)
        : [];
      let feedbackRows = feedbackRowsRaw.slice(0, 100);
      if (focusedFeedback && !feedbackRows.some((f) => f.id === focusedFeedback.id))
        feedbackRows = [...feedbackRows, focusedFeedback].sort((a, b) => b.id - a.id);
      const people = await profileInfoMap(ctx, [
        ...updateRows.map((u) => u.authorKey),
        ...feedbackRows.map((f) => f.authorKey),
      ]);
      const personName = (key: string) =>
        people.get(key)?.displayName ?? (key === me.key ? me.fallbackName : "Community member");
      const [needRow] = await db
        .select({ authorKey: schema.needs.authorKey, hidden: schema.needs.hidden, withdrawnAt: schema.needs.withdrawnAt })
        .from(schema.needs)
        .where(eq(schema.needs.id, row.needId))
        .limit(1);
      const openRequestIds = new Set(testing.filter((t) => t.status === "open").map((t) => t.id));
      const feedbackEditable =
        !row.hidden && Boolean(needRow && !needRow.hidden && !needRow.withdrawnAt) &&
        row.status !== "completed" && row.status !== "cancelled";
      const nowMs = Date.now();
      // Proposal summary merges the summarized requests' raw aggregates
      // only, with the exact rating total (Step 36).
      const proposalTarget =
        windowTesting.length > 0 && windowTesting.every((t) => t.testerTarget !== null)
          ? windowTesting.reduce((sum, t) => sum + (t.testerTarget ?? 0), 0)
          : null;
      return {
        proposal: {
          ...summary,
          whatWillBeBuilt: row.whatWillBeBuilt,
          technicalApproach: row.technicalApproach,
          timeline: row.timeline,
          limitations: row.limitations,
          completionNote: row.completionNote,
        },
        milestones: milestoneRows.map((m) => ({ id: m.id, title: m.title, done: m.done === 1 })),
        updates: updateRows.map((u) => ({
          id: u.id,
          authorName: personName(u.authorKey),
          authorPublicId: people.get(u.authorKey)?.publicId ?? null,
          content: u.content,
          evidenceUrl: safeStoredUrl(u.evidenceUrl),
          createdAt: safeIso(u.createdAt),
        })),
        testing,
        feedbackSummary: mergeRawFeedbackSummaries(
          [...(await feedbackRawSummariesFor(ctx, windowTestingIds)).values()],
          proposalTarget,
        ),
        feedback: feedbackRows.map((f) => ({
          id: f.id,
          testingRequestId: f.testingRequestId,
          authorName: personName(f.authorKey),
          authorPublicId: people.get(f.authorKey)?.publicId ?? null,
          easyToUse: f.easyToUse,
          solvedProblem: f.solvedProblem,
          whatWorked: f.whatWorked,
          whatFailed: f.whatFailed,
          improvements: f.improvements,
          useAgain: f.useAgain,
          bugReport: f.bugReport,
          device: f.device,
          platform: f.platform,
          issueType: f.issueType,
          rating: f.rating,
          editedAt: f.editedAt ? safeIso(f.editedAt) : null,
          canEdit:
            feedbackEditable &&
            f.authorKey === me.key &&
            openRequestIds.has(f.testingRequestId) &&
            isValidDate(f.createdAt) &&
            f.createdAt.getTime() <= nowMs &&
            nowMs - f.createdAt.getTime() <= FEEDBACK_EDIT_WINDOW_MS,
          createdAt: safeIso(f.createdAt),
        })),
        truncation: {
          milestones: milestoneRowsRaw.length > milestoneWindow.length,
          updates: updateRowsRaw.length > updateWindow.length,
          testing: testingRowsRaw.length > testingWindow.length,
          feedback: feedbackRowsRaw.length > Math.min(100, feedbackRowsRaw.length),
        },
        viewerIsOwner: me.isOwner,
        viewerIsNeedAuthor: Boolean(
          needRow && needRow.authorKey === me.key && me.key !== "anonymous",
        ),
      };
    },
  }),

  compareProposals: defineAction({
    description:
      "Returns the visible proposals on one need side by side for comparison: builder, state, solution, scope, approach, timeline, limitations, links, milestones and progress. Moderation-hidden proposals are excluded for everyone, cancelled proposals keep their honest state, and no winner is declared.",
    request: z.object({ needId: z.number().int().positive() }),
    response: z.object({
      needCode: z.string(),
      needTitle: z.string(),
      totalVisible: z.number(),
      truncated: z.boolean(),
      proposals: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          builderName: z.string(),
          builderPublicId: z.string().nullable(),
          status: proposalStatus,
          solution: z.string(),
          whatWillBeBuilt: z.string(),
          technicalApproach: z.string(),
          timeline: z.string(),
          limitations: z.string(),
          demoUrl: z.string().nullable(),
          repoUrl: z.string().nullable(),
          verified: z.boolean(),
          editedAt: z.string().nullable(),
          createdAt: z.string(),
          milestones: z.array(z.object({ title: z.string(), done: z.boolean() })),
          milestonesDone: z.number(),
          milestonesTotal: z.number(),
          milestonesTruncated: z.boolean(),
          progressCount: z.number(),
          latestProgress: z
            .object({ content: z.string(), evidenceUrl: z.string().nullable(), createdAt: z.string() })
            .nullable(),
          testingCount: z.number(),
          isMine: z.boolean(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = identity(ctx);
      const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.needId)).limit(1);
      if (!need || (need.hidden && !me.isOwner))
        throw new Error("This need does not exist or was removed by moderation.");
      if (need.withdrawnAt && !me.isOwner && need.authorKey !== me.key)
        throw new Error("This need was withdrawn by its author, so its proposals are not shown.");
      const visibleWhere = and(eq(schema.proposals.needId, args.needId), eq(schema.proposals.hidden, 0));
      const [totalRow] = await db.select({ n: count() }).from(schema.proposals).where(visibleWhere);
      const totalVisible = totalRow?.n ?? 0;
      // Chronological order only: comparison never ranks or picks a winner.
      const rows = await db
        .select()
        .from(schema.proposals)
        .where(visibleWhere)
        .orderBy(asc(schema.proposals.id))
        .limit(12);
      const ids = rows.map((p) => p.id);
      const [builders, milestoneLists, milestoneCounts, progressCounts, latestRows, testingCounts] = await Promise.all([
        profileInfoMap(ctx, rows.map((p) => p.builderKey)),
        Promise.all(
          rows.map((proposal) =>
            db
              .select()
              .from(schema.milestones)
              .where(eq(schema.milestones.proposalId, proposal.id))
              .orderBy(asc(schema.milestones.id))
              .limit(51),
          ),
        ),
        ids.length
          ? db
              .select({
                proposalId: schema.milestones.proposalId,
                total: count(),
                done: sql<number>`sum(case when ${schema.milestones.done} = 1 then 1 else 0 end)`,
              })
              .from(schema.milestones)
              .where(inArray(schema.milestones.proposalId, ids))
              .groupBy(schema.milestones.proposalId)
          : Promise.resolve([] as { proposalId: number; total: number; done: number }[]),
        ids.length
          ? db
              .select({ proposalId: schema.progressUpdates.proposalId, n: count() })
              .from(schema.progressUpdates)
              .where(inArray(schema.progressUpdates.proposalId, ids))
              .groupBy(schema.progressUpdates.proposalId)
          : Promise.resolve([] as { proposalId: number; n: number }[]),
        Promise.all(
          rows.map(async (proposal) => {
            const [latest] = await db
              .select()
              .from(schema.progressUpdates)
              .where(eq(schema.progressUpdates.proposalId, proposal.id))
              .orderBy(desc(schema.progressUpdates.id))
              .limit(1);
            return latest;
          }),
        ).then((latest) =>
          latest.filter((row): row is typeof schema.progressUpdates.$inferSelect => Boolean(row)),
        ),
        ids.length
          ? db
              .select({ proposalId: schema.testingRequests.proposalId, n: count() })
              .from(schema.testingRequests)
              .where(inArray(schema.testingRequests.proposalId, ids))
              .groupBy(schema.testingRequests.proposalId)
          : Promise.resolve([] as { proposalId: number; n: number }[]),
      ]);
      const milestoneCountById = new Map(milestoneCounts.map((r) => [r.proposalId, r]));
      const progressById = new Map(progressCounts.map((r) => [r.proposalId, r.n]));
      const testingById = new Map(testingCounts.map((r) => [r.proposalId, r.n]));
      const latestById = new Map<number, (typeof schema.progressUpdates.$inferSelect)>();
      for (const u of latestRows) if (!latestById.has(u.proposalId)) latestById.set(u.proposalId, u);
      return {
        needCode: `NEED-${String(need.id).padStart(4, "0")}`,
        needTitle: need.title,
        totalVisible,
        truncated: totalVisible > rows.length,
        proposals: rows.map((p, index) => {
          const milestoneList = milestoneLists[index] ?? [];
          const milestones = milestoneList
            .slice(0, 50)
            .map((m) => ({ title: m.title, done: m.done === 1 }));
          const milestoneCount = milestoneCountById.get(p.id);
          const latest = latestById.get(p.id);
          return {
            id: p.id,
            title: p.title,
            builderName:
              builders.get(p.builderKey)?.displayName ??
              (p.builderKey === me.key ? me.fallbackName : "Community member"),
            builderPublicId: builders.get(p.builderKey)?.publicId ?? null,
            status: p.status,
            solution: p.solution,
            whatWillBeBuilt: p.whatWillBeBuilt,
            technicalApproach: p.technicalApproach,
            timeline: p.timeline,
            limitations: p.limitations,
            demoUrl: safeStoredUrl(p.demoUrl),
            repoUrl: safeStoredUrl(p.repoUrl),
            verified: p.verified === 1 && p.status === "completed",
            editedAt: p.editedAt ? safeIso(p.editedAt) : null,
            createdAt: safeIso(p.createdAt),
            milestones,
            milestonesDone: milestoneCount?.done ?? 0,
            milestonesTotal: milestoneCount?.total ?? 0,
            milestonesTruncated: milestoneList.length > milestones.length,
            progressCount: progressById.get(p.id) ?? 0,
            latestProgress: latest
              ? { content: latest.content, evidenceUrl: safeStoredUrl(latest.evidenceUrl), createdAt: safeIso(latest.createdAt) }
              : null,
            testingCount: testingById.get(p.id) ?? 0,
            isMine: p.builderKey === me.key,
          };
        }),
      };
    },
  }),

  listBuilds: defineAction({
    description: "Lists one bounded cursor page of build proposals with their linked needs; the cursor snapshot keeps later pages stable when new proposals arrive.",
    request: z.object({
      page: z.number().int().min(1).max(10000).default(1),
      pageSize: z.number().int().min(1).max(50).default(20),
      cursor: z.string().max(2000).default(""),
    }),
    response: z.object({
      proposals: z.array(proposalSummary),
      total: z.number(),
      page: z.number(),
      hasMore: z.boolean(),
      nextCursor: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const scope = cursorScope(["builds", args.pageSize]);
      const cursor = decodeCursor(args.cursor, scope);
      const snapshot =
        cursor?.snapshot ??
        (await db.all<{ maxId: number }>(sql`SELECT coalesce(max(id), 0) AS maxId FROM proposals`))[0]?.maxId ??
        0;
      const asOf = cursor?.asOf ?? Date.now();
      const where = and(
        eq(schema.proposals.hidden, 0),
        eq(schema.needs.hidden, 0),
        isNull(schema.needs.withdrawnAt),
        lte(schema.proposals.id, snapshot),
      );
      const [totalRow] = await db
        .select({ n: count() })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(where);
      const total = totalRow?.n ?? 0;
      const win = pageWindow(total, args.page, args.pageSize);
      const joined = await db
        .select({ proposal: schema.proposals })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(and(where, cursor ? lt(schema.proposals.id, Number(cursor.key[0] ?? 0)) : undefined))
        .orderBy(desc(schema.proposals.id))
        .limit(args.pageSize + 1)
        .offset(cursor ? 0 : win.offset);
      const hasMore = joined.length > args.pageSize;
      const pageRows = joined.slice(0, args.pageSize);
      const page = cursor?.page ?? win.page;
      const last = pageRows[pageRows.length - 1]?.proposal;
      return {
        proposals: await summarizeProposals(ctx, pageRows.map((r) => r.proposal)),
        total,
        page,
        hasMore,
        nextCursor: last ? nextCursor(scope, page, snapshot, asOf, [last.id], hasMore) : null,
      };
    },
  }),

  listSolutions: defineAction({
    description: "Searches one bounded cursor page of the solution library: proposals in testing or completed, linked to their original needs; the cursor snapshot keeps later pages stable when new solutions arrive.",
    request: z.object({
      search: z.string().max(200).default(""),
      page: z.number().int().min(1).max(10000).default(1),
      pageSize: z.number().int().min(1).max(50).default(20),
      cursor: z.string().max(2000).default(""),
    }),
    response: z.object({
      solutions: z.array(proposalSummary),
      total: z.number(),
      page: z.number(),
      hasMore: z.boolean(),
      nextCursor: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const q = args.search.trim();
      const scope = cursorScope(["solutions", q, args.pageSize]);
      const cursor = decodeCursor(args.cursor, scope);
      const snapshot =
        cursor?.snapshot ??
        (await db.all<{ maxId: number }>(sql`SELECT coalesce(max(id), 0) AS maxId FROM proposals`))[0]?.maxId ??
        0;
      const asOf = cursor?.asOf ?? Date.now();
      const conditions = [
        eq(schema.proposals.hidden, 0),
        eq(schema.needs.hidden, 0),
        isNull(schema.needs.withdrawnAt),
        inArray(schema.proposals.status, ["testing", "completed"]),
        lte(schema.proposals.id, snapshot),
      ];
      if (q) {
        const searchTokens = tokenSearchTokens(q);
        if (searchTokens.length === 0) {
          conditions.push(eq(schema.proposals.id, -1));
        } else {
          conditions.push(
            tokenSearchCondition(
              [schema.proposals.title, schema.proposals.solution, schema.needs.title, schema.profiles.displayName],
              searchTokens,
            ),
          );
        }
      }
      const where = and(...conditions);
      const [totalRow] = await db
        .select({ n: count() })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .leftJoin(schema.profiles, eq(schema.profiles.identityKey, schema.proposals.builderKey))
        .where(where);
      const total = totalRow?.n ?? 0;
      const win = pageWindow(total, args.page, args.pageSize);
      const joined = await db
        .select({ proposal: schema.proposals })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .leftJoin(schema.profiles, eq(schema.profiles.identityKey, schema.proposals.builderKey))
        .where(and(where, cursor ? lt(schema.proposals.id, Number(cursor.key[0] ?? 0)) : undefined))
        .orderBy(desc(schema.proposals.id))
        .limit(args.pageSize + 1)
        .offset(cursor ? 0 : win.offset);
      const hasMore = joined.length > args.pageSize;
      const pageRows = joined.slice(0, args.pageSize);
      const page = cursor?.page ?? win.page;
      const last = pageRows[pageRows.length - 1]?.proposal;
      return {
        solutions: await summarizeProposals(ctx, pageRows.map((r) => r.proposal)),
        total,
        page,
        hasMore,
        nextCursor: last ? nextCursor(scope, page, snapshot, asOf, [last.id], hasMore) : null,
      };
    },
  }),

  listTesting: defineAction({
    description:
      "Lists one bounded cursor page of Testing Center requests with real filter counts. Filters: open now (deadline not passed), closing soon (deadline within 7 days), needs more testers (open and below the builder's tester target), or all including honestly closed and expired requests; optionally one category. Moderation-hidden and withdrawn content never appears or counts, and the cursor snapshot keeps later pages stable when new requests arrive.",
    request: z.object({
      filter: z.enum(["open", "closing_soon", "needs_more", "all"]).default("open"),
      category: z.enum(["All", ...CATEGORIES]).default("All"),
      page: z.number().int().min(1).max(10000).default(1),
      pageSize: z.number().int().min(1).max(50).default(20),
      cursor: z.string().max(2000).default(""),
    }),
    response: z.object({
      requests: z.array(testingSummary),
      total: z.number(),
      page: z.number(),
      hasMore: z.boolean(),
      nextCursor: z.string().nullable(),
      counts: z.object({
        open: z.number(),
        closingSoon: z.number(),
        needsMore: z.number(),
        all: z.number(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const scope = cursorScope(["testing", args.filter, args.category, args.pageSize]);
      const cursor = decodeCursor(args.cursor, scope);
      const snapshot =
        cursor?.snapshot ??
        (await db.all<{ maxId: number }>(sql`SELECT coalesce(max(id), 0) AS maxId FROM testing_requests`))[0]?.maxId ??
        0;
      const asOf = cursor?.asOf ?? Date.now();
      const now = new Date(asOf);
      const closingHorizon = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      // "All" includes requests on completed or cancelled proposals with
      // their honest closed reason (Step 36); only the open-family filters
      // exclude them, because completion closes testing.
      const visible = and(
        eq(schema.proposals.hidden, 0),
        eq(schema.needs.hidden, 0),
        isNull(schema.needs.withdrawnAt),
        lte(schema.testingRequests.id, snapshot),
        args.category === "All" ? undefined : eq(schema.needs.category, args.category),
      );
      const effectiveDeadline = effectiveDeadlineMsSql();
      const openCondition = and(
        eq(schema.testingRequests.status, "open"),
        ne(schema.proposals.status, "completed"),
        ne(schema.proposals.status, "cancelled"),
        sql`(${effectiveDeadline} IS NULL OR ${effectiveDeadline} > ${now.getTime()})`,
      );
      const closingCondition = and(
        openCondition,
        sql`${effectiveDeadline} IS NOT NULL AND ${effectiveDeadline} <= ${closingHorizon.getTime()}`,
      );
      const feedbackMetric = db
        .select({ testingRequestId: schema.feedback.testingRequestId, n: count().as("n") })
        .from(schema.feedback)
        .where(
          and(
            lte(schema.feedback.createdAt, now),
            inArray(schema.feedback.solvedProblem, ["yes", "partly", "no"]),
            inArray(schema.feedback.easyToUse, ["yes", "partly", "no"]),
            inArray(schema.feedback.useAgain, ["yes", "maybe", "no"]),
          ),
        )
        .groupBy(schema.feedback.testingRequestId)
        .as("feedback_metric");
      const needsMoreCondition = and(
        openCondition,
        isNotNull(schema.testingRequests.testerTarget),
        sql`coalesce(${feedbackMetric.n}, 0) < ${schema.testingRequests.testerTarget}`,
      );
      // Step 33: one joined scan with conditional sums instead of four
      // count queries, each of which rebuilt the feedback-metric
      // subquery over every feedback row. Counts are identical.
      const openSql = sql`(${schema.testingRequests.status} = 'open' AND ${schema.proposals.status} NOT IN ('completed', 'cancelled') AND (${effectiveDeadline} IS NULL OR ${effectiveDeadline} > ${now.getTime()}))`;
      const [countRow] = await db
        .select({
          open: sql<number>`coalesce(sum(case when ${openSql} then 1 else 0 end), 0)`,
          closingSoon: sql<number>`coalesce(sum(case when ${openSql} AND ${effectiveDeadline} IS NOT NULL AND ${effectiveDeadline} <= ${closingHorizon.getTime()} then 1 else 0 end), 0)`,
          needsMore: sql<number>`coalesce(sum(case when ${openSql} AND ${schema.testingRequests.testerTarget} IS NOT NULL AND coalesce(${feedbackMetric.n}, 0) < ${schema.testingRequests.testerTarget} then 1 else 0 end), 0)`,
          all: count(),
        })
        .from(schema.testingRequests)
        .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .leftJoin(feedbackMetric, eq(feedbackMetric.testingRequestId, schema.testingRequests.id))
        .where(visible);
      const openCount = countRow?.open ?? 0;
      const closingSoonCount = countRow?.closingSoon ?? 0;
      const needsMoreCount = countRow?.needsMore ?? 0;
      const allCount = countRow?.all ?? 0;
      const counts = { open: openCount, closingSoon: closingSoonCount, needsMore: needsMoreCount, all: allCount };
      const total =
        args.filter === "all"
          ? allCount
          : args.filter === "open"
            ? openCount
            : args.filter === "closing_soon"
              ? closingSoonCount
              : needsMoreCount;
      const win = pageWindow(total, args.page, args.pageSize);
      const filterCondition =
        args.filter === "all"
          ? undefined
          : args.filter === "open"
            ? openCondition
            : args.filter === "closing_soon"
              ? closingCondition
              : needsMoreCondition;
      const remaining = sql<number>`case when ${schema.testingRequests.testerTarget} is null then 0 else max(0, ${schema.testingRequests.testerTarget} - coalesce(${feedbackMetric.n}, 0)) end`;
      let cursorCondition: ReturnType<typeof or> | ReturnType<typeof lt> | undefined;
      if (cursor && args.filter === "closing_soon") {
        const deadline = new Date(Number(cursor.key[0] ?? 0));
        const lastId = Number(cursor.key[1] ?? 0);
        cursorCondition = or(
          sql`${effectiveDeadline} > ${deadline.getTime()}`,
          and(sql`${effectiveDeadline} = ${deadline.getTime()}`, lt(schema.testingRequests.id, lastId)),
        );
      } else if (cursor && args.filter === "needs_more") {
        const lastRemaining = Number(cursor.key[0] ?? 0);
        const lastDeadline = typeof cursor.key[1] === "number" ? new Date(cursor.key[1]) : null;
        const lastId = Number(cursor.key[2] ?? 0);
        cursorCondition = or(
          sql`(${remaining}) < ${lastRemaining}`,
          and(
            sql`(${remaining}) = ${lastRemaining}`,
            lastDeadline
              ? or(
                  sql`${effectiveDeadline} > ${lastDeadline.getTime()}`,
                  and(sql`${effectiveDeadline} = ${lastDeadline.getTime()}`, lt(schema.testingRequests.id, lastId)),
                )
              : or(
                  sql`${effectiveDeadline} IS NOT NULL`,
                  and(sql`${effectiveDeadline} IS NULL`, lt(schema.testingRequests.id, lastId)),
                ),
          ),
        );
      } else if (cursor) {
        cursorCondition = lt(schema.testingRequests.id, Number(cursor.key[0] ?? 0));
      }
      const joined = await db
        .select({ request: schema.testingRequests, remaining })
        .from(schema.testingRequests)
        .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .leftJoin(feedbackMetric, eq(feedbackMetric.testingRequestId, schema.testingRequests.id))
        .where(and(visible, filterCondition, cursorCondition))
        .orderBy(
          ...(args.filter === "closing_soon"
            ? [asc(effectiveDeadline), desc(schema.testingRequests.id)]
            : args.filter === "needs_more"
              ? [desc(remaining), asc(effectiveDeadline), desc(schema.testingRequests.id)]
              : [desc(schema.testingRequests.id)]),
        )
        .limit(args.pageSize + 1)
        .offset(cursor ? 0 : win.offset);
      const hasMore = joined.length > args.pageSize;
      const pageRows = joined.slice(0, args.pageSize);
      const page = cursor?.page ?? win.page;
      const last = pageRows[pageRows.length - 1];
      const lastKey: CursorKey = last
        ? args.filter === "closing_soon"
          ? [testingDeadlineAt(last.request)?.getTime() ?? 0, last.request.id]
          : args.filter === "needs_more"
            ? [last.remaining, testingDeadlineAt(last.request)?.getTime() ?? null, last.request.id]
            : [last.request.id]
        : [];
      return {
        requests: await summarizeTesting(ctx, pageRows.map((r) => r.request)),
        total,
        page,
        hasMore,
        nextCursor: last ? nextCursor(scope, page, snapshot, asOf, lastKey, hasMore) : null,
        counts,
      };
    },
  }),

  updateProposalStatus: defineAction({
    description: "Moves a proposal through its states along one transition graph. The builder drives building, testing, completion and cancellation; the need author can mark a submitted or under review proposal under review or accepted; the owner alone reopens completed into testing or revives cancelled into submitted. Completion requires evidence and closes open testing requests.",
    request: z.object({
      proposalId: z.number().int().positive(),
      status: proposalStatus,
      evidenceUrl: z.string().max(500).default(""),
      completionNote: z.string().trim().max(1500).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [proposal] = await db.select().from(schema.proposals).where(eq(schema.proposals.id, args.proposalId));
      if (!proposal) throw new Error("This proposal does not exist.");
      const [needRow] = await db
        .select({ authorKey: schema.needs.authorKey })
        .from(schema.needs)
        .where(eq(schema.needs.id, proposal.needId))
        .limit(1);
      const isBuilder = proposal.builderKey === me.key;
      const isNeedAuthor = Boolean(needRow && needRow.authorKey === me.key);
      if (!isBuilder && !me.isOwner && !isNeedAuthor)
        throw new Error("Only the builder, the need author or the platform owner can change this proposal's status.");
      await requireProposalWritable(ctx, proposal, me);
      // One transition graph for everyone (Step 35). Testing is entered by
      // opening a testing request, never by the status select alone, and
      // left back to in progress only once no request is effectively open.
      // The need author reviews: submitted and under review proposals can
      // be marked under review or accepted by the author, even while
      // another builder is already building. The owner alone can reopen a
      // completed proposal into testing or revive a cancelled one into
      // submitted; nobody skips the graph.
      const allowed: Record<string, string[]> = {
        submitted: ["under_review", "accepted", "cancelled"],
        under_review: ["accepted", "cancelled", "submitted"],
        accepted: ["in_progress", "testing", "cancelled"],
        in_progress: ["testing", "completed", "cancelled"],
        testing: ["in_progress", "completed", "cancelled"],
        completed: [],
        cancelled: [],
      };
      const authorReview =
        isNeedAuthor &&
        !isBuilder &&
        !me.isOwner &&
        (proposal.status === "submitted" || proposal.status === "under_review") &&
        (args.status === "under_review" || args.status === "accepted");
      if (isNeedAuthor && !isBuilder && !me.isOwner && args.status !== proposal.status && !authorReview)
        throw new Error(
          "The need author can mark a submitted or under review proposal as under review or accepted. Building, testing, completion and cancellation belong to the builder.",
        );
      const ownerExtra =
        me.isOwner &&
        ((proposal.status === "completed" && args.status === "testing") ||
          (proposal.status === "cancelled" && args.status === "submitted"));
      if (args.status !== proposal.status && !ownerExtra && !allowed[proposal.status]?.includes(args.status)) {
        if (args.status === "testing" && (proposal.status === "accepted" || proposal.status === "in_progress"))
          throw new Error(
            "Open a testing request to move this proposal into testing, so testers always have a real request to answer.",
          );
        throw new Error(
          `A proposal cannot move directly from ${proposal.status.replace(/_/g, " ")} to ${args.status.replace(/_/g, " ")}.`,
        );
      }
      if (args.status === "testing" && (proposal.status === "accepted" || proposal.status === "in_progress")) {
        const [openRequest] = await db
          .select({ n: count() })
          .from(schema.testingRequests)
          .where(and(eq(schema.testingRequests.proposalId, proposal.id), openTestingCondition()));
        if ((openRequest?.n ?? 0) === 0)
          throw new Error(
            "Open a testing request to move this proposal into testing, so testers always have a real request to answer.",
          );
      }
      if (proposal.status === "testing" && args.status === "in_progress") {
        const [openRequest] = await db
          .select({ n: count() })
          .from(schema.testingRequests)
          .where(and(eq(schema.testingRequests.proposalId, proposal.id), openTestingCondition()));
        if ((openRequest?.n ?? 0) > 0)
          throw new Error(
            "Close the open testing request before returning this proposal to in progress, so the Testing Center and the workspace agree.",
          );
      }
      const evidenceUrl = cleanUrl(args.evidenceUrl, "Evidence URL");
      checkSpam(args.completionNote, me.isOwner);
      if (args.status === "completed") {
        if (!evidenceUrl && !safeStoredUrl(proposal.demoUrl))
          throw new Error("Completion needs evidence: provide a working demo or release URL.");
        if (args.completionNote.length < 10)
          throw new Error("Completion needs a short note describing what was delivered (at least 10 characters).");
      }
      const nextDemoUrl = evidenceUrl ?? (args.status === "completed" ? safeStoredUrl(proposal.demoUrl) : proposal.demoUrl);
      const nextCompletionNote =
        args.status === "completed"
          ? args.completionNote
          : proposal.status === "completed"
            ? null
            : proposal.completionNote;
      const statusChanged = args.status !== proposal.status;
      const evidenceChanged = nextDemoUrl !== proposal.demoUrl || nextCompletionNote !== proposal.completionNote;
      if (proposal.status === "cancelled" && !statusChanged && evidenceChanged)
        throw new Error("This proposal is cancelled, so its evidence is a closed record and can no longer change.");
      if (authorReview && evidenceChanged)
        throw new Error("The need author reviews the proposal state only and cannot change its evidence.");
      if (!statusChanged && !evidenceChanged) return { ok: true };
      const reservationId = await checkRateEvent(ctx, "proposal_status", me.key);
      const updated = await db
        .update(schema.proposals)
        .set({
          status: args.status,
          demoUrl: nextDemoUrl,
          verified: args.status === "completed" && !evidenceChanged ? proposal.verified : 0,
          completionNote: nextCompletionNote,
          updatedAt: nextUpdatedAt(proposal.updatedAt),
        })
        .where(
          and(
            eq(schema.proposals.id, args.proposalId),
            eq(schema.proposals.status, proposal.status),
            eq(schema.proposals.updatedAt, proposal.updatedAt),
          ),
        )
        .returning({ id: schema.proposals.id });
      if (updated.length === 0) {
        await releaseRateReservation(ctx, reservationId);
        throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
      }
      await recomputeNeedStatus(ctx, proposal.needId);
      // Completing or cancelling closes every still-open testing request
      // on the proposal (Step 35), each with its own history event, so
      // the Testing Center, Home count and workspace never keep calling
      // a request open while feedback on it is refused.
      const closedRequests: { id: number; productName: string }[] = [];
      if (statusChanged && (args.status === "completed" || args.status === "cancelled")) {
        const openRows = await db
          .select({ id: schema.testingRequests.id, productName: schema.testingRequests.productName })
          .from(schema.testingRequests)
          .where(and(eq(schema.testingRequests.proposalId, proposal.id), eq(schema.testingRequests.status, "open")));
        for (const request of openRows) {
          const closed = await db
            .update(schema.testingRequests)
            .set({
              status: "closed",
              closedAt: new Date(),
              closedReason: args.status === "completed" ? "proposal_completed" : "proposal_cancelled",
            })
            .where(and(eq(schema.testingRequests.id, request.id), eq(schema.testingRequests.status, "open")))
            .returning({ id: schema.testingRequests.id });
          if (closed.length > 0) closedRequests.push(request);
        }
      }
      const evidenceFields: string[] = [];
      if (nextDemoUrl !== proposal.demoUrl) evidenceFields.push("demo link");
      if (nextCompletionNote !== proposal.completionNote) evidenceFields.push("completion note");
      const description = statusChanged
        ? `Proposal "${proposal.title}" moved to ${args.status.replace(/_/g, " ")}.${args.status === "completed" ? ` ${args.completionNote}` : ""}`
        : `Proposal "${proposal.title}" evidence was updated. Changed: ${evidenceFields.join(", ")}.`;
      const timelineId = await addTimeline(
        ctx,
        proposal.needId,
        proposal.id,
        statusChanged ? `proposal_${args.status}` : "proposal_evidence_updated",
        description,
        me.key,
        nextDemoUrl,
      );
      for (const request of closedRequests) {
        await addTimeline(
          ctx,
          proposal.needId,
          proposal.id,
          "testing_closed",
          `Community testing for ${request.productName} closed because the proposal was ${args.status}.`,
          me.key,
        );
      }
      await recordRateEvent(ctx, "proposal_status", me.key);
      await notifyNeedActivity(ctx, {
        needId: proposal.needId,
        proposalId: proposal.id,
        type: "proposal_status",
        sourceId: proposal.id,
        actorKey: me.key,
        body: description,
        dedupeKey: timelineId ? `timeline:${timelineId}` : undefined,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addMilestone: defineAction({
    description: "Adds a milestone to a build workspace. Builder or owner only.",
    request: z.object({ proposalId: z.number().int().positive(), title: z.string().trim().min(3).max(160) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [proposal] = await db.select().from(schema.proposals).where(eq(schema.proposals.id, args.proposalId));
      if (!proposal) throw new Error("This proposal does not exist.");
      if (proposal.builderKey !== me.key && !me.isOwner) throw new Error("Only the builder can add milestones.");
      checkSpam(args.title, me.isOwner);
      await requireProposalWritable(ctx, proposal, me);
      requireProposalWorkOpen(proposal);
      const reservationId = await checkRateEvent(ctx, "milestone_add", me.key);
      let inserted: typeof schema.milestones.$inferSelect | undefined;
      try {
        [inserted] = await db
          .insert(schema.milestones)
          .values({ proposalId: args.proposalId, title: args.title })
          .returning();
      } catch (error) {
        await releaseRateReservation(ctx, reservationId);
        throw error;
      }
      await recordRateEvent(ctx, "milestone_add", me.key);
      const timelineId = await addTimeline(
        ctx, proposal.needId, proposal.id, "milestone_added", `Milestone added: ${args.title}`, me.key,
      );
      await notifyNeedActivity(ctx, {
        needId: proposal.needId,
        proposalId: proposal.id,
        type: "milestone",
        sourceId: inserted?.id ?? null,
        dedupeKey: timelineId ? `timeline:${timelineId}` : inserted ? `milestone-added:${inserted.id}` : undefined,
        actorKey: me.key,
        body: `Milestone added: ${args.title}`,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  toggleMilestone: defineAction({
    description: "Marks a milestone done or not done. Builder or owner only.",
    request: z.object({ milestoneId: z.number().int().positive(), done: z.boolean().optional() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [milestone] = await db.select().from(schema.milestones).where(eq(schema.milestones.id, args.milestoneId));
      if (!milestone) throw new Error("This milestone does not exist.");
      const [proposal] = await db.select().from(schema.proposals).where(eq(schema.proposals.id, milestone.proposalId));
      if (!proposal || (proposal.builderKey !== me.key && !me.isOwner))
        throw new Error("Only the builder can update milestones.");
      await requireProposalWritable(ctx, proposal, me);
      requireProposalWorkOpen(proposal);
      const desiredDone = args.done ?? milestone.done !== 1;
      if ((milestone.done === 1) === desiredDone) return { ok: true };
      const reservationId = await checkRateEvent(ctx, "milestone_toggle", me.key);
      const done = desiredDone ? 1 : 0;
      const updated = await db
        .update(schema.milestones)
        .set({ done, completedAt: done ? new Date() : null })
        .where(and(eq(schema.milestones.id, args.milestoneId), eq(schema.milestones.done, milestone.done)))
        .returning({ id: schema.milestones.id });
      if (updated.length === 0) {
        // A concurrent desired-state retry may already have reached the same
        // state; that is success, not a stale overwrite. Only the opposite
        // final state is a real conflict.
        const [current] = await db
          .select({ done: schema.milestones.done })
          .from(schema.milestones)
          .where(eq(schema.milestones.id, args.milestoneId))
          .limit(1);
        await releaseRateReservation(ctx, reservationId);
        if (current && (current.done === 1) === desiredDone) return { ok: true };
        throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
      }
      await recordRateEvent(ctx, "milestone_toggle", me.key);
      const timelineId = await addTimeline(
        ctx,
        proposal.needId,
        proposal.id,
        done ? "milestone_completed" : "milestone_reopened",
        done ? `Milestone completed: ${milestone.title}` : `Milestone reopened: ${milestone.title}`,
        me.key,
      );
      // Reopening is recorded in history above but does not alert:
      // flipping a milestone must not stack a second unread alert beside
      // the completion one (Step 34 burst rule).
      if (done)
        await notifyNeedActivity(ctx, {
          needId: proposal.needId,
          proposalId: proposal.id,
          type: "milestone",
          sourceId: milestone.id,
          actorKey: me.key,
          body: `Milestone completed: ${milestone.title}`,
          dedupeKey: timelineId ? `timeline:${timelineId}` : undefined,
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addProgressUpdate: defineAction({
    description: "Publishes a progress update in a build workspace. Builder or owner only.",
    request: z.object({
      proposalId: z.number().int().positive(),
      content: z.string().trim().min(3).max(1500),
      evidenceUrl: z.string().max(500).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [proposal] = await db.select().from(schema.proposals).where(eq(schema.proposals.id, args.proposalId));
      if (!proposal) throw new Error("This proposal does not exist.");
      if (proposal.builderKey !== me.key && !me.isOwner) throw new Error("Only the builder can post progress updates.");
      checkSpam(args.content, me.isOwner);
      await requireProposalWritable(ctx, proposal, me);
      requireProposalWorkOpen(proposal);
      const evidenceUrl = cleanUrl(args.evidenceUrl, "Evidence URL");
      const reservationId = await checkRateEvent(ctx, "progress", me.key);
      let inserted: typeof schema.progressUpdates.$inferSelect | undefined;
      try {
        [inserted] = await db
          .insert(schema.progressUpdates)
          .values({
            proposalId: args.proposalId,
            authorKey: me.key,
            content: args.content,
            evidenceUrl,
          })
          .returning();
      } catch (error) {
        await releaseRateReservation(ctx, reservationId);
        throw error;
      }
      await recordRateEvent(ctx, "progress", me.key);
      await addTimeline(ctx, proposal.needId, proposal.id, "progress_update", previewText(args.content, 300), me.key, evidenceUrl);
      await notifyNeedActivity(ctx, {
        needId: proposal.needId,
        proposalId: proposal.id,
        type: "progress",
        sourceId: inserted?.id ?? null,
        dedupeKey: inserted ? `progress:${inserted.id}` : undefined,
        actorKey: me.key,
        body: args.content,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  createTestingRequest: defineAction({
    description:
      "Publishes a testing request for a proposal and moves it into testing. Builder or owner only. Optional feedback deadline (future, within one year) and tester target; opted-in testers whose chosen categories match the need receive one in-app alert.",
    request: z.object({
      proposalId: z.number().int().positive(),
      productName: z.string().trim().min(2).max(120),
      whatToTest: z.string().trim().min(10).max(1000),
      whoCanTest: z.string().trim().min(3).max(300),
      instructions: z.string().trim().min(10).max(2000),
      limitations: z.string().trim().min(3).max(1000),
      demoUrl: z.string().trim().min(1, "A demo URL is required for testing.").max(500),
      deadline: z.string().trim().max(40).default(""),
      testerTarget: z.number().int().min(1).max(1000).nullable().default(null),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [proposal] = await db.select().from(schema.proposals).where(eq(schema.proposals.id, args.proposalId));
      if (!proposal) throw new Error("This proposal does not exist.");
      if (proposal.builderKey !== me.key && !me.isOwner)
        throw new Error("Only the builder can request testing for this proposal.");
      await requireProposalWritable(ctx, proposal, me);
      if (!["accepted", "in_progress", "testing"].includes(proposal.status))
        throw new Error("Testing can only open after a proposal is accepted and building has started.");
      checkSpam(
        `${args.productName} ${args.whatToTest} ${args.whoCanTest} ${args.instructions} ${args.limitations}`,
        me.isOwner,
      );
      const demoUrl = cleanUrl(args.demoUrl, "Demo URL");
      if (!demoUrl) throw new Error("A demo URL is required for testing.");
      const deadlineAt = parseTestingDeadline(args.deadline);
      const reservationId = await checkRateEvent(ctx, "testing", me.key);
      const [inserted] = await db
        .insert(schema.testingRequests)
        .values({
          proposalId: args.proposalId,
          productName: args.productName,
          whatToTest: args.whatToTest,
          whoCanTest: args.whoCanTest,
          instructions: args.instructions,
          limitations: args.limitations,
          demoUrl,
          deadline: deadlineAt ? deadlineAt.toISOString() : null,
          deadlineAt,
          testerTarget: args.testerTarget,
        })
        .returning();
      if (!inserted) {
        await releaseRateReservation(ctx, reservationId);
        throw new Error("Could not publish the testing request.");
      }
      const moved = await db
        .update(schema.proposals)
        .set({ status: "testing", demoUrl, verified: 0, updatedAt: nextUpdatedAt(proposal.updatedAt) })
        .where(
          and(
            eq(schema.proposals.id, args.proposalId),
            eq(schema.proposals.status, proposal.status),
            eq(schema.proposals.updatedAt, proposal.updatedAt),
          ),
        )
        .returning({ id: schema.proposals.id });
      if (moved.length === 0) {
        await db.delete(schema.testingRequests).where(eq(schema.testingRequests.id, inserted.id)).catch(() => undefined);
        await releaseRateReservation(ctx, reservationId);
        throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
      }
      await recomputeNeedStatus(ctx, proposal.needId);
      await recordRateEvent(ctx, "testing", me.key);
      const deadlinePart = deadlineAt ? ` Feedback deadline: ${deadlineAt.toISOString()}.` : "";
      const targetPart = args.testerTarget
        ? ` Tester target: ${args.testerTarget} ${args.testerTarget === 1 ? "response" : "responses"}.`
        : "";
      await addTimeline(
        ctx,
        proposal.needId,
        proposal.id,
        "testing_started",
        `Community testing opened for ${args.productName}.${deadlinePart}${targetPart}`,
        me.key,
        demoUrl,
      );
      await notifyNeedActivity(ctx, {
        needId: proposal.needId,
        proposalId: proposal.id,
        type: "testing",
        sourceId: inserted.id,
        dedupeKey: `testing-opened:${inserted.id}`,
        actorKey: me.key,
        body: `Community testing opened for ${args.productName}.${deadlinePart}${targetPart}`,
      });
      const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, proposal.needId)).limit(1);
      if (need) await notifyMatchedTesters(ctx, { need, proposal, request: inserted, actorKey: me.key });
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  manageTestingRequest: defineAction({
    description:
      "Builder or owner only: extends a testing request's feedback deadline (reopening it if it had closed or expired) or closes it early. Every change enters the need history and notifies the author and followers in-app.",
    request: z.object({
      testingRequestId: z.number().int().positive(),
      action: z.enum(["extend", "close"]),
      deadline: z.string().trim().max(40).default(""),
    }),
    response: z.object({
      ok: z.literal(true),
      status: z.enum(["open", "closed"]),
      deadline: z.string().nullable(),
    }),
    async handler(ctx, args): Promise<{ ok: true; status: "open" | "closed"; deadline: string | null }> {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [request] = await db
        .select()
        .from(schema.testingRequests)
        .where(eq(schema.testingRequests.id, args.testingRequestId))
        .limit(1);
      if (!request) throw new Error("This testing request does not exist.");
      const [proposal] = await db
        .select()
        .from(schema.proposals)
        .where(eq(schema.proposals.id, request.proposalId))
        .limit(1);
      if (!proposal) throw new Error("This testing request does not exist.");
      if (proposal.builderKey !== me.key && !me.isOwner)
        throw new Error("Only the builder can extend or close this testing request.");
      await requireProposalWritable(ctx, proposal, me);
      const reservationId = await checkRateEvent(ctx, "testing_manage", me.key);
      const state = testingState(request, new Date(), proposal.status);
      // Compare the stored deadline columns exactly as read, including a
      // legacy text-only deadline whose instant column is still null.
      const storedDeadlineMatches = and(
        isValidDate(request.deadlineAt)
          ? eq(schema.testingRequests.deadlineAt, request.deadlineAt)
          : isNull(schema.testingRequests.deadlineAt),
        request.deadline
          ? eq(schema.testingRequests.deadline, request.deadline)
          : isNull(schema.testingRequests.deadline),
      );
      if (args.action === "close") {
        if (!state.open) {
          await releaseRateReservation(ctx, reservationId);
          throw new Error(
            state.expired
              ? "This testing request is already closed: its feedback deadline has passed."
              : "This testing request is already closed.",
          );
        }
        const closedAt = new Date();
        const closed = await db
          .update(schema.testingRequests)
          .set({ status: "closed", closedAt, closedReason: "manual" })
          .where(
            and(
              eq(schema.testingRequests.id, request.id),
              eq(schema.testingRequests.status, request.status),
              storedDeadlineMatches,
            ),
          )
          .returning({ id: schema.testingRequests.id });
        if (closed.length === 0) {
          await releaseRateReservation(ctx, reservationId);
          throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
        }
        // Closing the last effectively open request returns a testing
        // proposal to in progress, so workspace and need status do not keep
        // claiming community testing is running when it is not. A completed
        // or cancelled proposal is never moved by closing a request.
        const [otherOpen] = await db
          .select({ n: count() })
          .from(schema.testingRequests)
          .where(and(eq(schema.testingRequests.proposalId, proposal.id), openTestingCondition()));
        if ((otherOpen?.n ?? 0) === 0 && proposal.status === "testing") {
          await db
            .update(schema.proposals)
            .set({ status: "in_progress", updatedAt: nextUpdatedAt(proposal.updatedAt) })
            .where(and(eq(schema.proposals.id, proposal.id), eq(schema.proposals.status, "testing")));
          await recomputeNeedStatus(ctx, proposal.needId);
        }
        await recordRateEvent(ctx, "testing_manage", me.key);
        const timelineId = await addTimeline(
          ctx,
          proposal.needId,
          proposal.id,
          "testing_closed",
          `Community testing for ${request.productName} was closed early by the builder.`,
          me.key,
        );
        await notifyNeedActivity(ctx, {
          needId: proposal.needId,
          proposalId: proposal.id,
          type: "testing",
          sourceId: request.id,
          actorKey: me.key,
          body: `Community testing for ${request.productName} was closed early by the builder.`,
          dedupeKey: timelineId ? `timeline:${timelineId}` : undefined,
        });
        ctx.invalidateQueries();
        return { ok: true, status: "closed", deadline: safeIsoOrNull(state.deadlineAt) };
      }
      if (!["accepted", "in_progress", "testing"].includes(proposal.status)) {
        await releaseRateReservation(ctx, reservationId);
        throw new Error("This testing request is not open.");
      }
      let deadlineAt: Date | null;
      try {
        deadlineAt = parseTestingDeadline(args.deadline);
      } catch (error) {
        await releaseRateReservation(ctx, reservationId);
        throw error;
      }
      if (!deadlineAt) {
        await releaseRateReservation(ctx, reservationId);
        throw new Error("Choose a new feedback deadline to extend this testing request.");
      }
      if (state.open && state.deadlineAt && deadlineAt.getTime() <= state.deadlineAt.getTime()) {
        await releaseRateReservation(ctx, reservationId);
        throw new Error("The new deadline must be later than the current deadline to extend testing.");
      }
      const reopening = !state.open;
      const [updated] = await db
        .update(schema.testingRequests)
        .set({
          status: "open",
          deadline: deadlineAt.toISOString(),
          deadlineAt,
          closedAt: null,
          closedReason: null,
        })
        .where(
          and(
            eq(schema.testingRequests.id, request.id),
            eq(schema.testingRequests.status, request.status),
            storedDeadlineMatches,
            request.closedAt
              ? eq(schema.testingRequests.closedAt, request.closedAt)
              : isNull(schema.testingRequests.closedAt),
          ),
        )
        .returning();
      if (!updated) {
        await releaseRateReservation(ctx, reservationId);
        throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
      }
      if (proposal.status !== "testing") {
        await db
          .update(schema.proposals)
          .set({ status: "testing", updatedAt: nextUpdatedAt(proposal.updatedAt) })
          .where(and(eq(schema.proposals.id, proposal.id), eq(schema.proposals.status, proposal.status)));
        await recomputeNeedStatus(ctx, proposal.needId);
      }
      await recordRateEvent(ctx, "testing_manage", me.key);
      const description = reopening
        ? `Community testing for ${request.productName} reopened with a new feedback deadline: ${deadlineAt.toISOString()}.`
        : `Feedback deadline for ${request.productName} extended to ${deadlineAt.toISOString()}.`;
      const timelineId = await addTimeline(
        ctx,
        proposal.needId,
        proposal.id,
        reopening ? "testing_reopened" : "testing_deadline_extended",
        description,
        me.key,
      );
      await notifyNeedActivity(ctx, {
        needId: proposal.needId,
        proposalId: proposal.id,
        type: "testing",
        sourceId: request.id,
        actorKey: me.key,
        body: description,
        dedupeKey: timelineId ? `timeline:${timelineId}` : undefined,
      });
      if (reopening && updated) {
        const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, proposal.needId)).limit(1);
        if (need) await notifyMatchedTesters(ctx, { need, proposal, request: updated, actorKey: me.key });
      }
      ctx.invalidateQueries();
      return { ok: true, status: "open", deadline: deadlineAt.toISOString() };
    },
  }),

  submitFeedback: defineAction({
    description:
      "Submits structured tester feedback for an open testing request, including device, platform, main issue type and an optional 1 to 5 rating. One response per tester, the builder's own response never counts, and expired or closed requests reject new feedback with the reason.",
    request: z.object({
      testingRequestId: z.number().int().positive(),
      easyToUse: z.enum(["yes", "partly", "no"]),
      solvedProblem: z.enum(["yes", "partly", "no"]),
      whatWorked: z.string().trim().min(3).max(1000),
      whatFailed: z.string().trim().min(3).max(1000),
      improvements: z.string().trim().min(3).max(1000),
      useAgain: z.enum(["yes", "maybe", "no"]),
      bugReport: z.string().trim().max(1000).default(""),
      device: z.enum(DEVICE_VALUES).default("not_specified"),
      platform: z.enum(PLATFORM_VALUES).default("not_specified"),
      issueType: z.enum(ISSUE_VALUES).default("not_specified"),
      rating: z.number().int().min(1).max(5).nullable().default(null),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [request] = await db
        .select()
        .from(schema.testingRequests)
        .where(eq(schema.testingRequests.id, args.testingRequestId));
      if (!request) throw new Error("This testing request does not exist.");
      const state = testingState(request);
      if (!state.open) {
        if (state.expired && state.deadlineAt)
          throw new Error(
            `This testing request closed at ${safeIso(state.deadlineAt)} because its feedback deadline passed, so new feedback is no longer accepted.`,
          );
        throw new Error(
          request.closedReason === "proposal_completed"
            ? "This testing request closed because the proposal was completed, so new feedback is no longer accepted."
            : request.closedReason === "proposal_cancelled"
              ? "This testing request closed because the proposal was cancelled, so new feedback is no longer accepted."
              : "This testing request was closed by the builder, so new feedback is no longer accepted.",
        );
      }
      // A testing request whose proposal or need was hidden by moderation is
      // closed to feedback, matching what the Testing Center shows.
      const [linkedProposal] = await db
        .select()
        .from(schema.proposals)
        .where(eq(schema.proposals.id, request.proposalId))
        .limit(1);
      if (
        !linkedProposal ||
        linkedProposal.hidden ||
        linkedProposal.status === "completed" ||
        linkedProposal.status === "cancelled"
      )
        throw new Error("This testing request is not open.");
      const [linkedNeed] = await db
        .select({ hidden: schema.needs.hidden, withdrawnAt: schema.needs.withdrawnAt })
        .from(schema.needs)
        .where(eq(schema.needs.id, linkedProposal.needId))
        .limit(1);
      if (!linkedNeed || linkedNeed.hidden || linkedNeed.withdrawnAt)
        throw new Error("This testing request is not open.");
      // The builder judging their own build is not tester evidence
      // (Step 36); it would inflate every verdict and target count.
      if (linkedProposal.builderKey === me.key)
        throw new Error(
          "You built this proposal, so your own response does not count as tester feedback. Ask community testers instead.",
        );
      const [priorFeedback] = await db
        .select({ id: schema.feedback.id })
        .from(schema.feedback)
        .where(and(eq(schema.feedback.testingRequestId, args.testingRequestId), eq(schema.feedback.authorKey, me.key)))
        .limit(1);
      if (priorFeedback)
        throw new Error(
          "You already submitted feedback for this testing request. You can edit it from the workspace within 24 hours while testing stays open.",
        );
      checkSpam(`${args.whatWorked} ${args.whatFailed} ${args.improvements} ${args.bugReport}`, me.isOwner);
      const repeat = await checkOwnRepeat(
        ctx,
        "feedback",
        me,
        `${args.whatWorked} ${args.whatFailed} ${args.improvements}`,
      );
      if (repeat === "exact") throw new Error(EXACT_REPEAT_MESSAGE);
      if (repeat === "near") throw new Error(NEAR_REPEAT_FEEDBACK_MESSAGE);
      const reservation = await graduatedRateLimit(ctx, "feedback", me);
      let inserted: { id: number } | undefined;
      try {
        // One conditional statement closes the feedback-versus-close race:
        // the row is written only if the request is still effectively open
        // and its proposal and need are still public at insert time.
        const rows = await db.all<{ id: number }>(sql`
          INSERT INTO feedback (
            testing_request_id, author_key, easy_to_use, solved_problem,
            what_worked, what_failed, improvements, use_again, bug_report,
            device, platform, issue_type, rating, created_at
          )
          SELECT
            ${args.testingRequestId}, ${me.key}, ${args.easyToUse}, ${args.solvedProblem},
            ${args.whatWorked}, ${args.whatFailed}, ${args.improvements}, ${args.useAgain},
            ${args.bugReport || null}, ${args.device}, ${args.platform}, ${args.issueType},
            ${args.rating}, ${Date.now()}
          WHERE EXISTS (
            SELECT 1
            FROM testing_requests
            JOIN proposals p ON p.id = testing_requests.proposal_id
            JOIN needs n ON n.id = p.need_id
            WHERE testing_requests.id = ${args.testingRequestId}
              AND testing_requests.status = 'open'
              AND (${effectiveDeadlineMsSql()} IS NULL OR ${effectiveDeadlineMsSql()} > ${Date.now()})
              AND p.builder_key <> ${me.key}
              AND p.hidden = 0
              AND p.status NOT IN ('completed', 'cancelled')
              AND n.hidden = 0
              AND n.withdrawn_at IS NULL
          )
          RETURNING id
        `);
        inserted = rows[0];
      } catch (error) {
        await releaseRateReservation(ctx, reservation.reservationId);
        if (isUniqueConflict(error))
          throw new Error(
          "You already submitted feedback for this testing request. You can edit it from the workspace within 24 hours while testing stays open.",
        );
        throw error;
      }
      if (!inserted) {
        await releaseRateReservation(ctx, reservation.reservationId);
        const [racedPrior] = await db
          .select({ id: schema.feedback.id })
          .from(schema.feedback)
          .where(and(eq(schema.feedback.testingRequestId, args.testingRequestId), eq(schema.feedback.authorKey, me.key)))
          .limit(1);
        if (racedPrior) throw new Error(
          "You already submitted feedback for this testing request. You can edit it from the workspace within 24 hours while testing stays open.",
        );
        throw new Error("This testing request is not open.");
      }
      // Concurrent identical feedback on two requests: the later row
      // rechecks against earlier rows only and removes itself.
      const racedFeedback = await checkOwnRepeat(
        ctx, "feedback", me,
        `${args.whatWorked} ${args.whatFailed} ${args.improvements}`,
        { beforeId: inserted.id },
      );
      if (racedFeedback !== "ok") {
        await db.delete(schema.feedback).where(eq(schema.feedback.id, inserted.id)).catch(() => undefined);
        await releaseRateReservation(ctx, reservation.reservationId);
        throw new Error(racedFeedback === "exact" ? EXACT_REPEAT_MESSAGE : NEAR_REPEAT_FEEDBACK_MESSAGE);
      }
      await addTimeline(
        ctx,
        linkedProposal.needId,
        linkedProposal.id,
        "tester_feedback",
        `Tester feedback received for ${request.productName}: solved the problem: ${args.solvedProblem}, would use again: ${args.useAgain}.`,
        me.key,
      );
      await notifyNeedActivity(ctx, {
        needId: linkedProposal.needId,
        proposalId: linkedProposal.id,
        type: "feedback",
        sourceId: inserted?.id ?? null,
        dedupeKey: inserted ? `feedback:${inserted.id}` : undefined,
        actorKey: me.key,
        body: `Tester feedback received for ${request.productName}: solved the problem: ${args.solvedProblem}, would use again: ${args.useAgain}.`,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  editFeedback: defineAction({
    description:
      "Edits the tester's own structured feedback within 24 hours of submitting and only while its testing request is still open. The edit shows an Edited marker, enters the need history, refreshes alert copies and recomputes every summary from the corrected response.",
    request: z.object({
      feedbackId: z.number().int().positive(),
      easyToUse: z.enum(["yes", "partly", "no"]),
      solvedProblem: z.enum(["yes", "partly", "no"]),
      whatWorked: z.string().trim().min(3).max(1000),
      whatFailed: z.string().trim().min(3).max(1000),
      improvements: z.string().trim().min(3).max(1000),
      useAgain: z.enum(["yes", "maybe", "no"]),
      bugReport: z.string().trim().max(1000).default(""),
      device: z.enum(DEVICE_VALUES).default("not_specified"),
      platform: z.enum(PLATFORM_VALUES).default("not_specified"),
      issueType: z.enum(ISSUE_VALUES).default("not_specified"),
      rating: z.number().int().min(1).max(5).nullable().default(null),
    }),
    response: z.object({ ok: z.literal(true), changed: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; changed: boolean }> {
      const me = await requireActive(ctx);
      const db = ctx.db<typeof schema>();
      const [feedback] = await db
        .select()
        .from(schema.feedback)
        .where(eq(schema.feedback.id, args.feedbackId))
        .limit(1);
      if (!feedback) throw new Error("This feedback does not exist.");
      if (feedback.authorKey !== me.key)
        throw new Error("Only the tester who wrote this feedback can edit it.");
      const [request] = await db
        .select()
        .from(schema.testingRequests)
        .where(eq(schema.testingRequests.id, feedback.testingRequestId))
        .limit(1);
      if (!request) throw new Error("This feedback does not exist.");
      const [proposal] = await db
        .select()
        .from(schema.proposals)
        .where(eq(schema.proposals.id, request.proposalId))
        .limit(1);
      if (!proposal) throw new Error("This feedback does not exist.");
      const [need] = await db
        .select({ hidden: schema.needs.hidden, withdrawnAt: schema.needs.withdrawnAt })
        .from(schema.needs)
        .where(eq(schema.needs.id, proposal.needId))
        .limit(1);
      const state = testingState(request, new Date(), proposal.status);
      if (
        !state.open ||
        proposal.hidden ||
        proposal.status === "completed" ||
        proposal.status === "cancelled" ||
        !need ||
        need.hidden ||
        need.withdrawnAt
      )
        throw new Error(
          "This testing request is closed, so feedback on it can no longer be edited. The response stays in the record as submitted.",
        );
      const nowMs = Date.now();
      if (
        !isValidDate(feedback.createdAt) ||
        feedback.createdAt.getTime() > nowMs ||
        nowMs - feedback.createdAt.getTime() > FEEDBACK_EDIT_WINDOW_MS
      )
        throw new Error(
          "Feedback can be edited within 24 hours of submitting, while testing stays open. That window has passed, so this response stays in the record as submitted.",
        );
      const unchanged =
        feedback.easyToUse === args.easyToUse &&
        feedback.solvedProblem === args.solvedProblem &&
        feedback.whatWorked === args.whatWorked &&
        feedback.whatFailed === args.whatFailed &&
        feedback.improvements === args.improvements &&
        feedback.useAgain === args.useAgain &&
        (feedback.bugReport ?? "") === args.bugReport &&
        feedback.device === args.device &&
        feedback.platform === args.platform &&
        feedback.issueType === args.issueType &&
        feedback.rating === args.rating;
      if (unchanged) return { ok: true, changed: false };
      checkSpam(`${args.whatWorked} ${args.whatFailed} ${args.improvements} ${args.bugReport}`, me.isOwner);
      await checkEditSpam(
        ctx, "feedback", me, feedback.id,
        `${args.whatWorked} ${args.whatFailed} ${args.improvements}`,
        `${args.whatWorked} ${args.whatFailed} ${args.improvements} ${args.bugReport}`,
        `${feedback.whatWorked} ${feedback.whatFailed} ${feedback.improvements} ${feedback.bugReport ?? ""}`,
      );
      const reservationId = await checkRateEvent(ctx, "feedback_edit", me.key);
      let updated: { id: number } | undefined;
      try {
        // One conditional statement closes the edit-versus-close race: the
        // correction lands only while the request is still effectively
        // open, its proposal and need are still public, and the row is
        // still inside the edit window at write time.
        const rows = await db.all<{ id: number }>(sql`
          UPDATE feedback SET
            easy_to_use = ${args.easyToUse},
            solved_problem = ${args.solvedProblem},
            what_worked = ${args.whatWorked},
            what_failed = ${args.whatFailed},
            improvements = ${args.improvements},
            use_again = ${args.useAgain},
            bug_report = ${args.bugReport || null},
            device = ${args.device},
            platform = ${args.platform},
            issue_type = ${args.issueType},
            rating = ${args.rating},
            edited_at = ${nowMs}
          WHERE id = ${args.feedbackId}
            AND author_key = ${me.key}
            AND created_at <= ${nowMs}
            AND created_at >= ${nowMs - FEEDBACK_EDIT_WINDOW_MS}
            AND EXISTS (
              SELECT 1
              FROM testing_requests
              JOIN proposals p ON p.id = testing_requests.proposal_id
              JOIN needs n ON n.id = p.need_id
              WHERE testing_requests.id = ${request.id}
                AND testing_requests.status = 'open'
                AND (${effectiveDeadlineMsSql()} IS NULL OR ${effectiveDeadlineMsSql()} > ${nowMs})
                AND p.hidden = 0
                AND p.status NOT IN ('completed', 'cancelled')
                AND n.hidden = 0
                AND n.withdrawn_at IS NULL
            )
          RETURNING id
        `);
        updated = rows[0];
      } catch (error) {
        await releaseRateReservation(ctx, reservationId);
        throw error;
      }
      if (!updated) {
        await releaseRateReservation(ctx, reservationId);
        throw new Error(
          "This testing request is closed, so feedback on it can no longer be edited. The response stays in the record as submitted.",
        );
      }
      await recordRateEvent(ctx, "feedback_edit", me.key);
      const feedbackFields: string[] = [];
      if (feedback.easyToUse !== args.easyToUse) feedbackFields.push("easy to use");
      if (feedback.solvedProblem !== args.solvedProblem) feedbackFields.push("solved the problem");
      if (feedback.whatWorked !== args.whatWorked) feedbackFields.push("what worked");
      if (feedback.whatFailed !== args.whatFailed) feedbackFields.push("what failed");
      if (feedback.improvements !== args.improvements) feedbackFields.push("improvements");
      if (feedback.useAgain !== args.useAgain) feedbackFields.push("would use again");
      if ((feedback.bugReport ?? "") !== args.bugReport) feedbackFields.push("bug report");
      if (feedback.device !== args.device) feedbackFields.push("device");
      if (feedback.platform !== args.platform) feedbackFields.push("platform");
      if (feedback.issueType !== args.issueType) feedbackFields.push("issue type");
      if (feedback.rating !== args.rating) feedbackFields.push("rating");
      await addTimeline(
        ctx,
        proposal.needId,
        proposal.id,
        "tester_feedback_edited",
        `Tester feedback updated for ${request.productName}: solved the problem: ${args.solvedProblem}, would use again: ${args.useAgain}. Changed: ${feedbackFields.join(", ")}.`,
        me.key,
      );
      // Alert copies carried the old verdict; refresh them like edited
      // comments, so replaced words do not keep circulating.
      await db
        .update(schema.notifications)
        .set({
          body: `Tester feedback received for ${request.productName}: solved the problem: ${args.solvedProblem}, would use again: ${args.useAgain}.`,
        })
        .where(
          and(eq(schema.notifications.type, "feedback"), eq(schema.notifications.sourceId, args.feedbackId)),
        );
      ctx.invalidateQueries();
      return { ok: true, changed: true };
    },
  }),

  submitReport: defineAction({
    description: "Reports a need, comment or proposal for moderation.",
    request: z.object({
      targetType: z.enum(["need", "comment", "proposal"]),
      targetId: z.number().int().positive(),
      reason: z.enum(["spam", "harassment", "misleading", "fake_link", "plagiarism", "malicious_link", "other"]),
      details: z.string().trim().max(1000).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = await requireActive(ctx);
      checkSafeText(args.details);
      const db = ctx.db<typeof schema>();
      const targetExists =
        args.targetType === "need"
          ? (
              await db
                .select({ id: schema.needs.id })
                .from(schema.needs)
                .where(and(eq(schema.needs.id, args.targetId), isNull(schema.needs.withdrawnAt)))
                .limit(1)
            ).length > 0
          : args.targetType === "comment"
            ? (
                await db
                  .select({ id: schema.comments.id })
                  .from(schema.comments)
                  .where(and(eq(schema.comments.id, args.targetId), isNull(schema.comments.deletedAt)))
                  .limit(1)
              ).length > 0
            : (await db.select({ id: schema.proposals.id }).from(schema.proposals).where(eq(schema.proposals.id, args.targetId)).limit(1)).length > 0;
      if (!targetExists)
        throw new Error("The content you are reporting does not exist or was already withdrawn or deleted.");
      const [priorReport] = await db
        .select({ id: schema.reports.id })
        .from(schema.reports)
        .where(
          and(
            eq(schema.reports.targetType, args.targetType),
            eq(schema.reports.targetId, args.targetId),
            eq(schema.reports.reporterKey, me.key),
            eq(schema.reports.status, "open"),
          ),
        )
        .limit(1);
      if (priorReport) throw new Error("You already reported this. It is in the moderation queue.");
      const reservation = await graduatedRateLimit(ctx, "report", me);
      try {
        await db.insert(schema.reports).values({
          targetType: args.targetType,
          targetId: args.targetId,
          reporterKey: me.key,
          reason: args.reason,
          details: args.details,
        });
      } catch (error) {
        await releaseRateReservation(ctx, reservation.reservationId);
        if (isUniqueConflict(error))
          throw new Error("You already reported this. It is in the moderation queue.");
        throw error;
      }
      // Report abuse protection: however many reports arrive, content is
      // never hidden by reports alone. A sudden pile-on or one member
      // reporting in a burst only adds an explained item to the owner's
      // risk queue; hiding stays an owner decision.
      const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
      const [targetReportCount] = await db
        .select({ n: sql<number>`count(distinct ${schema.reports.reporterKey})` })
        .from(schema.reports)
        .where(
          and(
            eq(schema.reports.targetType, args.targetType),
            eq(schema.reports.targetId, args.targetId),
            eq(schema.reports.status, "open"),
            gte(schema.reports.createdAt, hourAgo),
          ),
        );
      const distinctReporters = targetReportCount?.n ?? 0;
      if (distinctReporters >= 5) {
        const [targetAuthorKey] =
          args.targetType === "need"
            ? (await db.select({ k: schema.needs.authorKey }).from(schema.needs).where(eq(schema.needs.id, args.targetId)).limit(1)).map((r) => r.k)
            : args.targetType === "comment"
              ? (await db.select({ k: schema.comments.authorKey }).from(schema.comments).where(eq(schema.comments.id, args.targetId)).limit(1)).map((r) => r.k)
              : (await db.select({ k: schema.proposals.builderKey }).from(schema.proposals).where(eq(schema.proposals.id, args.targetId)).limit(1)).map((r) => r.k);
        if (targetAuthorKey)
          await flagRisk(
            ctx,
            args.targetType,
            args.targetId,
            targetAuthorKey,
            "mass_reports",
            `${distinctReporters} different members reported this in one hour. Reports alone never hide content; the owner decides.`,
          );
      }
      const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
      const [ownReports] = await db
        .select({ n: count() })
        .from(schema.reports)
        .where(and(eq(schema.reports.reporterKey, me.key), gte(schema.reports.createdAt, tenMinutesAgo)));
      if ((ownReports?.n ?? 0) >= 5 && !me.isOwner)
        await flagRisk(
          ctx,
          "account",
          null,
          me.key,
          "report_burst",
          `${ownReports?.n ?? 0} reports filed in 10 minutes.`,
        );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setFollow: defineAction({
    description: "Follows or unfollows a need for in-app update notifications. One follow per account; repeating the same state changes nothing, and unfollowing stays available while suspended.",
    request: z.object({ needId: z.number().int().positive(), following: z.boolean() }),
    response: z.object({ following: z.boolean(), followerCount: z.number() }),
    async handler(ctx, args) {
      // Following is a write and needs an active account; unfollowing is
      // opting out and is never blocked, suspended or not.
      const me = args.following ? await requireActive(ctx) : requireIdentity(ctx);
      const db = ctx.db<typeof schema>();
      const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.needId)).limit(1);
      if (!need || ((need.hidden || need.withdrawnAt) && args.following))
        throw new Error(
          need?.withdrawnAt
            ? "This need was withdrawn by its author and can no longer be followed."
            : "This need does not exist.",
        );
      const [existing] = await db
        .select()
        .from(schema.follows)
        .where(and(eq(schema.follows.needId, args.needId), eq(schema.follows.userKey, me.key)))
        .limit(1);
      const currentlyFollowing = existing?.active === 1;
      if (currentlyFollowing !== args.following) {
        const reservationId = args.following
          ? (await graduatedRateLimit(ctx, "follow", me)).reservationId
          : await checkRateEvent(ctx, "follow_remove", me.key);
        let changedByMe = true;
        if (existing) {
          const updated = await db
            .update(schema.follows)
            .set({ active: args.following ? 1 : 0, updatedAt: new Date() })
            .where(and(eq(schema.follows.id, existing.id), eq(schema.follows.active, existing.active)))
            .returning({ id: schema.follows.id });
          if (updated.length === 0) {
            await releaseRateReservation(ctx, reservationId);
            // Desired-state calls are idempotent: a twin tab that already
            // reached the requested state is a success, not an error. Only
            // a row that moved the other way is a real conflict.
            const [raced] = await db
              .select()
              .from(schema.follows)
              .where(and(eq(schema.follows.needId, args.needId), eq(schema.follows.userKey, me.key)))
              .limit(1);
            if (!raced || (raced.active === 1) !== args.following)
              throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
            changedByMe = false;
          }
        } else {
          try {
            await db.insert(schema.follows).values({ needId: args.needId, userKey: me.key, active: 1 });
          } catch (error) {
            await releaseRateReservation(ctx, reservationId);
            if (!isUniqueConflict(error)) throw error;
            const [raced] = await db
              .select()
              .from(schema.follows)
              .where(and(eq(schema.follows.needId, args.needId), eq(schema.follows.userKey, me.key)))
              .limit(1);
            if (!raced || raced.active !== 1) throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
            changedByMe = false;
          }
        }
        if (args.following && changedByMe) await checkBurst(ctx, "follow", me);
      }
      const [countRow] = await db
        .select({ n: count() })
        .from(schema.follows)
        .where(and(eq(schema.follows.needId, args.needId), eq(schema.follows.active, 1)));
      const [finalRow] = await db
        .select({ active: schema.follows.active })
        .from(schema.follows)
        .where(and(eq(schema.follows.needId, args.needId), eq(schema.follows.userKey, me.key)))
        .limit(1);
      ctx.invalidateQueries();
      return { following: finalRow?.active === 1, followerCount: countRow?.n ?? 0 };
    },
  }),

  getUnreadNotificationCount: defineAction({
    description: "Returns the signed-in viewer's visible unread notification count for the navigation badge.",
    request: z.object({}),
    response: z.object({ unreadCount: z.number(), signedIn: z.boolean() }),
    async handler(ctx) {
      const me = identity(ctx);
      if (me.key === "anonymous") return { unreadCount: 0, signedIn: false };
      return { unreadCount: await countUnreadNotifications(ctx, me), signedIn: true };
    },
  }),

  listNotifications: defineAction({
    description: "Lists one bounded cursor page of the viewer's in-app notifications, newest activity first (a coalesced repeat resurfaces its unread alert instead of stacking), with the visible unread total; the cursor snapshot keeps later pages stable when new notifications arrive.",
    request: z.object({
      page: z.number().int().min(1).max(10000).default(1),
      pageSize: z.number().int().min(1).max(50).default(20),
      unreadOnly: z.boolean().default(false),
      cursor: z.string().max(2000).default(""),
    }),
    response: z.object({
      notifications: z.array(
        z.object({
          id: z.number(),
          type: z.string(),
          title: z.string(),
          actorName: z.string(),
          body: z.string(),
          needId: z.number(),
          needCode: z.string(),
          needTitle: z.string(),
          proposalId: z.number().nullable(),
          // The exact source row (comment, milestone, progress update,
          // testing request or feedback) so opening the alert lands on
          // that record and section, not just the top of its page.
          sourceId: z.number().nullable(),
          read: z.boolean(),
          createdAt: z.string(),
        }),
      ),
      total: z.number(),
      unreadCount: z.number(),
      page: z.number(),
      pageSize: z.number(),
      hasMore: z.boolean(),
      nextCursor: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const me = requireIdentity(ctx);
      const db = ctx.db<typeof schema>();
      // Step 55: ordering is (createdAt, id) so a resurfaced coalesced
      // alert returns to the top; the scope version rejects pre-Step-55
      // cursors plainly instead of paging by the old id-only key.
      const scope = cursorScope(["notifications-resurface-v2", me.key, args.unreadOnly, args.pageSize]);
      const cursor = decodeCursor(args.cursor, scope);
      const cursorTime = cursor ? Number(cursor.key[0]) : null;
      const cursorId = cursor ? Number(cursor.key[1]) : null;
      if (cursor && (!Number.isFinite(cursorTime) || !Number.isFinite(cursorId)))
        throw new Error("This page link is no longer valid. Refresh the list and start from the first page.");
      const snapshot =
        cursor?.snapshot ??
        (await db.all<{ maxId: number }>(sql`SELECT coalesce(max(id), 0) AS maxId FROM notifications`))[0]?.maxId ??
        0;
      const asOf = cursor?.asOf ?? Date.now();
      const conditions = [
        eq(schema.notifications.recipientKey, me.key),
        lte(schema.notifications.id, snapshot),
        ...notificationVisibility(me),
      ];
      if (args.unreadOnly) conditions.push(isNull(schema.notifications.readAt));
      const where = and(...conditions);
      const joinedQuery = () =>
        db
          .select({ notification: schema.notifications, needTitle: schema.needs.title, needWithdrawnAt: schema.needs.withdrawnAt, needAuthorKey: schema.needs.authorKey })
          .from(schema.notifications)
          .innerJoin(schema.needs, eq(schema.needs.id, schema.notifications.needId))
          .leftJoin(schema.proposals, eq(schema.proposals.id, schema.notifications.proposalId))
          .leftJoin(
            schema.comments,
            and(eq(schema.comments.id, schema.notifications.sourceId), eq(schema.notifications.type, "comment")),
          )
          .where(
            and(
              where,
              cursor && cursorTime !== null && cursorId !== null
                ? or(
                    lt(schema.notifications.createdAt, new Date(cursorTime)),
                    and(
                      eq(schema.notifications.createdAt, new Date(cursorTime)),
                      lt(schema.notifications.id, cursorId),
                    ),
                  )
                : undefined,
            ),
          );
      const [totalRow] = await db
        .select({ n: count() })
        .from(schema.notifications)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.notifications.needId))
        .leftJoin(schema.proposals, eq(schema.proposals.id, schema.notifications.proposalId))
        .leftJoin(
          schema.comments,
          and(eq(schema.comments.id, schema.notifications.sourceId), eq(schema.notifications.type, "comment")),
        )
        .where(where);
      const total = totalRow?.n ?? 0;
      const win = pageWindow(total, args.page, args.pageSize);
      const fetchedRows = await joinedQuery()
        .orderBy(desc(schema.notifications.createdAt), desc(schema.notifications.id))
        .limit(args.pageSize + 1)
        .offset(cursor ? 0 : win.offset);
      const hasMore = fetchedRows.length > args.pageSize;
      const rows = fetchedRows.slice(0, args.pageSize);
      const page = cursor?.page ?? win.page;
      const lastNotification = rows[rows.length - 1]?.notification;
      const names = await nameMap(ctx, rows.map((r) => r.notification.actorKey));
      const verbs: Record<string, string> = {
      comment: "commented on",
      proposal: "submitted a build proposal for",
      proposal_status: "changed a proposal status on",
      milestone: "updated a milestone on",
      progress: "posted a progress update on",
      testing: "opened community testing on",
      feedback: "sent tester feedback on",
      need_edited: "edited",
      need_withdrawn: "withdrew",
      proposal_edited: "edited a build proposal on",
      testing_match: "opened testing that matches your tester categories on",
      };
      return {
        notifications: rows.map((r) => {
          const n = r.notification;
          const code = `NEED-${String(n.needId).padStart(4, "0")}`;
          return {
            id: n.id,
            type: n.type,
            title: `${displayName(names, n.actorKey, me)} ${verbs[n.type] ?? "updated"} ${code}`,
            actorName: displayName(names, n.actorKey, me),
            body: n.body,
            needId: n.needId,
            needCode: code,
            // A withdrawn need's title leaves with the record (Step 46):
            // the withdrawal alert names the code only, exactly like
            // the public tombstone. The author and owner keep the title
            // they can still open.
            needTitle:
              r.needWithdrawnAt && !me.isOwner && r.needAuthorKey !== me.key ? "" : r.needTitle,
            proposalId: n.proposalId,
            sourceId: n.sourceId,
            read: n.readAt !== null,
            createdAt: safeIso(n.createdAt),
          };
        }),
        total,
        unreadCount: await countUnreadNotifications(ctx, me, snapshot),
        page,
        pageSize: args.pageSize,
        hasMore,
        nextCursor: lastNotification
          ? nextCursor(
              scope, page, snapshot, asOf,
              [isValidDate(lastNotification.createdAt) ? lastNotification.createdAt.getTime() : 0, lastNotification.id],
              hasMore,
            )
          : null,
      };
    },
  }),

  markNotificationRead: defineAction({
    description: "Marks one of the viewer's own notifications as read; clearing alerts stays available while suspended.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = requireIdentity(ctx);
      const db = ctx.db<typeof schema>();
      // Only a notification the viewer can actually see can be marked:
      // a withheld one (hidden or deleted source) reads as nonexistent,
      // exactly as in the list and the unread count.
      const [existing] = await db
        .select({ id: schema.notifications.id, readAt: schema.notifications.readAt })
        .from(schema.notifications)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.notifications.needId))
        .leftJoin(schema.proposals, eq(schema.proposals.id, schema.notifications.proposalId))
        .leftJoin(
          schema.comments,
          and(eq(schema.comments.id, schema.notifications.sourceId), eq(schema.notifications.type, "comment")),
        )
        .where(
          and(
            eq(schema.notifications.id, args.id),
            eq(schema.notifications.recipientKey, me.key),
            ...notificationVisibility(me),
          ),
        )
        .limit(1);
      if (!existing) throw new Error("This notification does not exist.");
      if (existing.readAt) return { ok: true };
      const reservationId = await checkRateEvent(ctx, "mark_read", me.key);
      const updated = await db
        .update(schema.notifications)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(schema.notifications.id, args.id),
            eq(schema.notifications.recipientKey, me.key),
            isNull(schema.notifications.readAt),
          ),
        )
        .returning({ id: schema.notifications.id });
      if (updated.length === 0) await releaseRateReservation(ctx, reservationId);
      await recordRateEvent(ctx, "mark_read", me.key);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  markAllNotificationsRead: defineAction({
    description: "Marks all of the viewer's visible unread notifications as read and returns how many changed, matching the list and unread count exactly.",
    request: z.object({}),
    response: z.object({ marked: z.number() }),
    async handler(ctx) {
      const me = requireIdentity(ctx);
      const db = ctx.db<typeof schema>();
      const reservationId = await checkRateEvent(ctx, "mark_read", me.key);
      // Mark exactly the notifications the list and unread count show.
      // Withheld rows (hidden or deleted source) stay unread, so the
      // returned count can never exceed the visible unread total.
      const visible = await db
        .select({ id: schema.notifications.id })
        .from(schema.notifications)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.notifications.needId))
        .leftJoin(schema.proposals, eq(schema.proposals.id, schema.notifications.proposalId))
        .leftJoin(
          schema.comments,
          and(eq(schema.comments.id, schema.notifications.sourceId), eq(schema.notifications.type, "comment")),
        )
        .where(
          and(
            eq(schema.notifications.recipientKey, me.key),
            isNull(schema.notifications.readAt),
            ...notificationVisibility(me),
          ),
        );
      const visibleIds = visible.map((row) => row.id);
      const updated = visibleIds.length
        ? await db
            .update(schema.notifications)
            .set({ readAt: new Date() })
            .where(
              and(
                inArray(schema.notifications.id, visibleIds),
                eq(schema.notifications.recipientKey, me.key),
                isNull(schema.notifications.readAt),
              ),
            )
            .returning({ id: schema.notifications.id })
        : [];
      if (updated.length === 0) await releaseRateReservation(ctx, reservationId);
      await recordRateEvent(ctx, "mark_read", me.key);
      ctx.invalidateQueries();
      return { marked: updated.length };
    },
  }),

  listPeople: defineAction({
    description:
      "Lists one bounded cursor page of the opt-in People directory: only members who turned on open to build or open to test, never suspended members, ordered by name ignoring letter case with no ranking. Filter by builder or tester and category, or search by name, bio, skill, availability note or category in English or Chinese, with accents and traditional characters folded. Counts are real visible activity only, and the cursor snapshot keeps later pages stable when new members opt in.",
    request: z.object({
      role: z.enum(["all", "builder", "tester"]).default("all"),
      category: z.enum(["All", ...CATEGORIES]).default("All"),
      search: z.string().max(120).default(""),
      page: z.number().int().min(1).max(10000).default(1),
      pageSize: z.number().int().min(1).max(50).default(20),
      cursor: z.string().max(2000).default(""),
    }),
    response: z.object({
      people: z.array(
        z.object({
          publicId: z.string(),
          displayName: z.string(),
          bio: z.string(),
          joinedAt: z.string(),
          isMe: z.boolean(),
          availability: availabilitySchema,
          counts: z.object({
            needsSubmitted: z.number(),
            proposals: z.number(),
            completedSolutions: z.number(),
            feedbackGiven: z.number(),
            supportsGiven: z.number(),
          }),
        }),
      ),
      total: z.number(),
      page: z.number(),
      hasMore: z.boolean(),
      nextCursor: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = identity(ctx);
      const scope = cursorScope(["people", args.role, args.category, args.search.trim(), args.pageSize]);
      const cursor = decodeCursor(args.cursor, scope);
      const snapshot =
        cursor?.snapshot ??
        (await db.all<{ maxId: number }>(sql`SELECT coalesce(max(rowid), 0) AS maxId FROM profiles`))[0]?.maxId ??
        0;
      const asOf = cursor?.asOf ?? Date.now();
      const conditions = [
        validPublicIdSql,
        isNull(schema.suspensions.identityKey),
        sql`profiles.rowid <= ${snapshot}`,
      ];
      if (args.role === "builder") conditions.push(eq(schema.profiles.openToBuild, 1));
      else if (args.role === "tester") conditions.push(eq(schema.profiles.openToTest, 1));
      else {
        const either = or(eq(schema.profiles.openToBuild, 1), eq(schema.profiles.openToTest, 1));
        if (either) conditions.push(either);
      }
      if (args.category !== "All")
        conditions.push(like(schema.profiles.directoryCategories, `%"${args.category}"%`));
      const where = and(...conditions);
      const searchTokens = tokenSearchTokens(args.search.trim())
        .map((token) => foldProfileText(token))
        .filter((token) => token.length > 0);
      let total = 0;
      let page = 1;
      let hasMore = false;
      let profiles: (typeof schema.profiles.$inferSelect)[] = [];
      if (args.search.trim() && searchTokens.length === 0) {
        // A search of pure wildcards or stopwords matches nobody,
        // never everybody.
        total = 0;
        page = 1;
      } else if (searchTokens.length > 0) {
        // Search folds accents (composed or decomposed), traditional
        // Chinese and category aliases on both sides, which SQL GLOB
        // cannot express. Candidates are the opted-in directory only,
        // read in bounded pages and matched in memory; the snapshot,
        // ordering and cursor rules are the same as the plain list.
        const matched: (typeof schema.profiles.$inferSelect)[] = [];
        for (let offset = 0; ; offset += 1000) {
          const rows = await db
            .select({ profile: schema.profiles })
            .from(schema.profiles)
            .leftJoin(schema.suspensions, eq(schema.suspensions.identityKey, schema.profiles.identityKey))
            .where(where)
            .orderBy(sql`lower(${schema.profiles.displayName})`, asc(schema.profiles.publicId))
            .limit(1000)
            .offset(offset);
          for (const { profile } of rows) {
            const categories = parseDirectoryCategories(profile.directoryCategories);
            const haystack = foldProfileText(
              [
                profile.displayName,
                profile.bio,
                profile.skillsText,
                profile.availabilityNote,
                ...categories,
                ...categories.map((c) => CATEGORY_SEARCH_ALIASES[c] ?? ""),
              ].join(" "),
            );
            if (searchTokens.every((token) => haystack.includes(token))) matched.push(profile);
          }
          if (rows.length < 1000) break;
        }
        total = matched.length;
        const win = pageWindow(total, args.page, args.pageSize);
        page = cursor?.page ?? win.page;
        let startIndex = win.offset;
        if (cursor) {
          const cursorName = String(cursor.key[0] ?? "").toLowerCase();
          const cursorId = String(cursor.key[1] ?? "");
          startIndex = matched.findIndex((profile) => {
            const name = profile.displayName.toLowerCase();
            return name > cursorName || (name === cursorName && (profile.publicId ?? "") > cursorId);
          });
          if (startIndex === -1) startIndex = matched.length;
        }
        profiles = matched.slice(startIndex, startIndex + args.pageSize);
        hasMore = startIndex + profiles.length < total;
      } else {
        const [totalRow] = await db
          .select({ n: count() })
          .from(schema.profiles)
          .leftJoin(schema.suspensions, eq(schema.suspensions.identityKey, schema.profiles.identityKey))
          .where(where);
        total = totalRow?.n ?? 0;
        const win = pageWindow(total, args.page, args.pageSize);
        page = cursor?.page ?? win.page;
        const cursorName = String(cursor?.key[0] ?? "");
        const cursorCondition = cursor
          ? or(
              sql`lower(${schema.profiles.displayName}) > lower(${cursorName})`,
              and(
                sql`lower(${schema.profiles.displayName}) = lower(${cursorName})`,
                gt(schema.profiles.publicId, String(cursor.key[1] ?? "")),
              ),
            )
          : undefined;
        const fetchedRows = await db
          .select({ profile: schema.profiles })
          .from(schema.profiles)
          .leftJoin(schema.suspensions, eq(schema.suspensions.identityKey, schema.profiles.identityKey))
          .where(and(where, cursorCondition))
          .orderBy(sql`lower(${schema.profiles.displayName})`, asc(schema.profiles.publicId))
          .limit(args.pageSize + 1)
          .offset(cursor ? 0 : win.offset);
        hasMore = fetchedRows.length > args.pageSize;
        profiles = fetchedRows.slice(0, args.pageSize).map((r) => r.profile);
      }
      const lastProfile = profiles[profiles.length - 1];
      const keys = profiles.map((p) => p.identityKey);
      const visibleNeed = and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt));
      const emptyCounts = () => ({
        needsSubmitted: 0,
        proposals: 0,
        completedSolutions: 0,
        feedbackGiven: 0,
        supportsGiven: 0,
      });
      const countsByKey = new Map<string, ReturnType<typeof emptyCounts>>();
      for (const key of keys) countsByKey.set(key, emptyCounts());
      if (keys.length > 0) {
        const [needRows, proposalRows, feedbackRows, supportRows] = await Promise.all([
          db
            .select({ key: schema.needs.authorKey, n: count() })
            .from(schema.needs)
            .where(and(inArray(schema.needs.authorKey, keys), visibleNeed, inArray(schema.needs.status, [...NEED_STATUSES]), lte(schema.needs.createdAt, new Date(asOf))))
            .groupBy(schema.needs.authorKey),
          db
            .select({ key: schema.proposals.builderKey, status: schema.proposals.status, n: count() })
            .from(schema.proposals)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(and(inArray(schema.proposals.builderKey, keys), eq(schema.proposals.hidden, 0), visibleNeed, inArray(schema.proposals.status, [...PROPOSAL_STATUSES]), lte(schema.proposals.createdAt, new Date(asOf))))
            .groupBy(schema.proposals.builderKey, schema.proposals.status),
          db
            .select({ key: schema.feedback.authorKey, n: count() })
            .from(schema.feedback)
            .innerJoin(schema.testingRequests, eq(schema.testingRequests.id, schema.feedback.testingRequestId))
            .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(and(inArray(schema.feedback.authorKey, keys), eq(schema.proposals.hidden, 0), visibleNeed, lte(schema.feedback.createdAt, new Date(asOf))))
            .groupBy(schema.feedback.authorKey),
          db
            .select({ key: schema.supports.userKey, n: count() })
            .from(schema.supports)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.supports.needId))
            .where(and(inArray(schema.supports.userKey, keys), visibleNeed, lte(schema.supports.createdAt, new Date(asOf))))
            .groupBy(schema.supports.userKey),
        ]);
        for (const r of needRows) {
          const c = countsByKey.get(r.key);
          if (c) c.needsSubmitted = r.n;
        }
        for (const r of proposalRows) {
          const c = countsByKey.get(r.key);
          if (!c) continue;
          c.proposals += r.n;
          if (r.status === "completed") c.completedSolutions += r.n;
        }
        for (const r of feedbackRows) {
          const c = countsByKey.get(r.key);
          if (c) c.feedbackGiven = r.n;
        }
        for (const r of supportRows) {
          const c = countsByKey.get(r.key);
          if (c) c.supportsGiven = r.n;
        }
      }
      return {
        people: profiles.flatMap((p) =>
          validPublicId(p.publicId)
            ? [
                {
                  publicId: p.publicId,
                  displayName: publicDisplayName(p.displayName),
                  bio: p.bio,
                  joinedAt: safeIso(p.createdAt),
                  isMe: p.identityKey === me.key,
                  availability: publicAvailabilityOf(p),
                  counts: countsByKey.get(p.identityKey) ?? emptyCounts(),
                },
              ]
            : [],
        ),
        total,
        page,
        hasMore,
        nextCursor:
          lastProfile?.publicId
            ? nextCursor(scope, page, snapshot, asOf, [lastProfile.displayName, lastProfile.publicId], hasMore)
            : null,
      };
    },
  }),

  updateAvailability: defineAction({
    description:
      "Sets the viewer's opt-in directory availability: open to build, open to test, category skills or interests, short skills text and an availability note. Both switches off removes the viewer from the People directory. Signed-in only; suspended members cannot opt in but can always opt out.",
    request: z.object({
      openToBuild: z.boolean(),
      openToTest: z.boolean(),
      categories: z.array(z.enum(CATEGORIES)).max(8).default([]),
      skillsText: z.string().trim().max(160).default(""),
      availabilityNote: z.string().trim().max(200).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = requireIdentity(ctx);
      const db = ctx.db<typeof schema>();
      if ((args.openToBuild || args.openToTest) && !me.isOwner) {
        const [suspended] = await db
          .select({ identityKey: schema.suspensions.identityKey })
          .from(schema.suspensions)
          .where(eq(schema.suspensions.identityKey, me.key))
          .limit(1);
        if (suspended)
          throw new Error("Your account is suspended from posting, so you cannot join the directory right now. You can still browse.");
      }
      checkProfileText(args.skillsText, "Skills or interests");
      checkProfileText(args.availabilityNote, "Availability note", true);
      if (!me.isOwner) {
        checkOfficialClaim(args.skillsText, "Skills or interests");
        checkOfficialClaim(args.availabilityNote, "Availability note");
      }
      checkSpam(`${args.skillsText} ${args.availabilityNote}`, me.isOwner);
      const reservationId = await checkRateEvent(ctx, "availability_update", me.key);
      const categories = CATEGORIES.filter((c) => args.categories.includes(c));
      const values = {
        availabilityChosenAt: new Date(),
        openToBuild: args.openToBuild ? 1 : 0,
        openToTest: args.openToTest ? 1 : 0,
        directoryCategories: JSON.stringify(categories),
        skillsText: args.skillsText,
        availabilityNote: args.availabilityNote,
        updatedAt: new Date(),
      };
      try {
        await db
          .insert(schema.profiles)
          .values({ identityKey: me.key, publicId: newPublicId(), displayName: fallbackProfileName(me), bio: "", ...values })
          .onConflictDoUpdate({
            target: schema.profiles.identityKey,
            set: {
              ...values,
              // First explicit availability choice wins; later saves keep it.
              availabilityChosenAt: sql`coalesce(${schema.profiles.availabilityChosenAt}, ${Date.now()})`,
              // A routable handle is kept; a missing or damaged one heals.
              publicId: sql`CASE WHEN ${validPublicIdSql} THEN profiles.public_id ELSE ${newPublicId()} END`,
            },
          });
      } catch (error) {
        await releaseRateReservation(ctx, reservationId);
        throw error;
      }
      await recordRateEvent(ctx, "availability_update", me.key);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getPublicProfile: defineAction({
    description:
      "Returns a community member's public profile by its opaque public id: display name, bio, join date and server-computed counts and bounded cursor pages of their visible needs, proposals by state, completed solutions with evidence links, tester feedback and supports given. Hidden, withdrawn and moderation-removed content is excluded; suspended profiles return a neutral unavailable state.",
    request: z.object({
      publicId: z.string().trim().min(1).max(40),
      needsPage: z.number().int().min(1).max(10000).default(1),
      proposalsPage: z.number().int().min(1).max(10000).default(1),
      completedPage: z.number().int().min(1).max(10000).default(1),
      feedbackPage: z.number().int().min(1).max(10000).default(1),
      needsCursor: z.string().max(2000).default(""),
      proposalsCursor: z.string().max(2000).default(""),
      completedCursor: z.string().max(2000).default(""),
      feedbackCursor: z.string().max(2000).default(""),
    }),
    response: z.object({
      state: z.enum(["ok", "not_found", "unavailable"]),
      displayName: z.string(),
      bio: z.string(),
      joinedAt: z.string().nullable(),
      availability: availabilitySchema,
      isMe: z.boolean(),
      counts: z.object({
        needsSubmitted: z.number(),
        proposalsTotal: z.number(),
        proposalsByState: z.object({
          submitted: z.number(),
          under_review: z.number(),
          accepted: z.number(),
          in_progress: z.number(),
          testing: z.number(),
          completed: z.number(),
          cancelled: z.number(),
        }),
        completedSolutions: z.number(),
        feedbackGiven: z.number(),
        supportsGiven: z.number(),
      }),
      needs: z.array(needSummary),
      needsTotal: z.number(),
      needsPage: z.number(),
      needsHasMore: z.boolean(),
      needsNextCursor: z.string().nullable(),
      proposals: z.array(proposalSummary),
      proposalsTotal: z.number(),
      proposalsPage: z.number(),
      proposalsHasMore: z.boolean(),
      proposalsNextCursor: z.string().nullable(),
      completed: z.array(
        z.object({
          id: z.number(),
          needId: z.number(),
          needCode: z.string(),
          needTitle: z.string(),
          title: z.string(),
          demoUrl: z.string().nullable(),
          repoUrl: z.string().nullable(),
          verified: z.boolean(),
          completionNote: z.string().nullable(),
          createdAt: z.string(),
        }),
      ),
      completedTotal: z.number(),
      completedPage: z.number(),
      completedHasMore: z.boolean(),
      completedNextCursor: z.string().nullable(),
      feedback: z.array(
        z.object({
          id: z.number(),
          proposalId: z.number(),
          needCode: z.string(),
          needTitle: z.string(),
          productName: z.string(),
          solvedProblem: z.string(),
          useAgain: z.string(),
          whatWorked: z.string(),
          device: z.string(),
          platform: z.string(),
          issueType: z.string(),
          rating: z.number().nullable(),
          createdAt: z.string(),
        }),
      ),
      feedbackTotal: z.number(),
      feedbackPage: z.number(),
      feedbackHasMore: z.boolean(),
      feedbackNextCursor: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = identity(ctx);
      const pageSize = 10;
      const empty = (state: "not_found" | "unavailable") => ({
        state,
        displayName: "",
        bio: "",
        joinedAt: null,
        availability: { openToBuild: false, openToTest: false, categories: [], skillsText: "", availabilityNote: "" },
        isMe: false,
        counts: {
          needsSubmitted: 0,
          proposalsTotal: 0,
          proposalsByState: {
            submitted: 0,
            under_review: 0,
            accepted: 0,
            in_progress: 0,
            testing: 0,
            completed: 0,
            cancelled: 0,
          },
          completedSolutions: 0,
          feedbackGiven: 0,
          supportsGiven: 0,
        },
        needs: [],
        needsTotal: 0,
        needsPage: 1,
        needsHasMore: false,
        needsNextCursor: null,
        proposals: [],
        proposalsTotal: 0,
        proposalsPage: 1,
        proposalsHasMore: false,
        proposalsNextCursor: null,
        completed: [],
        completedTotal: 0,
        completedPage: 1,
        completedHasMore: false,
        completedNextCursor: null,
        feedback: [],
        feedbackTotal: 0,
        feedbackPage: 1,
        feedbackHasMore: false,
        feedbackNextCursor: null,
      });
      const [profile] = await db
        .select()
        .from(schema.profiles)
        .where(eq(schema.profiles.publicId, args.publicId))
        .limit(1);
      if (!profile) return empty("not_found");
      const [suspension] = await db
        .select({ identityKey: schema.suspensions.identityKey })
        .from(schema.suspensions)
        .where(eq(schema.suspensions.identityKey, profile.identityKey))
        .limit(1);
      // Neutral state only: no name, bio, activity or suspension detail.
      if (suspension) return empty("unavailable");
      const key = profile.identityKey;
      const visibleNeed = and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt));
      const cursorFor = (list: string, raw: string) =>
        decodeCursor(raw, cursorScope(["public-profile", args.publicId, list, pageSize]));
      const needsCursor = cursorFor("needs", args.needsCursor);
      const proposalsCursor = cursorFor("proposals", args.proposalsCursor);
      const completedCursor = cursorFor("completed", args.completedCursor);
      const feedbackCursor = cursorFor("feedback", args.feedbackCursor);
      const maxId = async (table: string) =>
        (await db.all<{ maxId: number }>(sql`SELECT coalesce(max(id), 0) AS maxId FROM ${sql.raw(table)}`))[0]
          ?.maxId ?? 0;
      const needsSnapshot = needsCursor?.snapshot ?? (await maxId("needs"));
      const proposalsSnapshot = proposalsCursor?.snapshot ?? (await maxId("proposals"));
      const completedSnapshot = completedCursor?.snapshot ?? proposalsSnapshot;
      const feedbackSnapshot = feedbackCursor?.snapshot ?? (await maxId("feedback"));
      const profileAsOf = Math.min(
        needsCursor?.asOf ?? Date.now(),
        proposalsCursor?.asOf ?? Date.now(),
        completedCursor?.asOf ?? Date.now(),
        feedbackCursor?.asOf ?? Date.now(),
      );
      // Future-dated activity counts nowhere public (Step 39), matching
      // People and the profile share card; each list keeps its own
      // cursor moment so its count and pages cannot disagree.
      const needsAsOf = needsCursor?.asOf ?? profileAsOf;
      const proposalsAsOf = proposalsCursor?.asOf ?? profileAsOf;
      const completedAsOf = completedCursor?.asOf ?? profileAsOf;
      const feedbackAsOf = feedbackCursor?.asOf ?? profileAsOf;
      const countOf = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
      const [needsTotal, proposalStateRows, completedTotal, feedbackTotal, supportsGiven] = await Promise.all([
        countOf(
          db
            .select({ n: count() })
            .from(schema.needs)
            .where(and(eq(schema.needs.authorKey, key), visibleNeed, inArray(schema.needs.status, [...NEED_STATUSES]), lte(schema.needs.id, needsSnapshot), lte(schema.needs.createdAt, new Date(needsAsOf)))),
        ),
        db
          .select({ status: schema.proposals.status, n: count() })
          .from(schema.proposals)
          .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
          .where(and(eq(schema.proposals.builderKey, key), eq(schema.proposals.hidden, 0), visibleNeed, inArray(schema.proposals.status, [...PROPOSAL_STATUSES]), lte(schema.proposals.id, proposalsSnapshot), lte(schema.proposals.createdAt, new Date(proposalsAsOf))))
          .groupBy(schema.proposals.status),
        countOf(
          db
            .select({ n: count() })
            .from(schema.proposals)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(and(eq(schema.proposals.builderKey, key), eq(schema.proposals.hidden, 0), eq(schema.proposals.status, "completed"), visibleNeed, lte(schema.proposals.id, completedSnapshot), lte(schema.proposals.createdAt, new Date(completedAsOf)))),
        ),
        countOf(
          db
            .select({ n: count() })
            .from(schema.feedback)
            .innerJoin(schema.testingRequests, eq(schema.testingRequests.id, schema.feedback.testingRequestId))
            .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(and(eq(schema.feedback.authorKey, key), eq(schema.proposals.hidden, 0), visibleNeed, lte(schema.feedback.id, feedbackSnapshot), lte(schema.feedback.createdAt, new Date(feedbackAsOf)))),
        ),
        countOf(
          db
            .select({ n: count() })
            .from(schema.supports)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.supports.needId))
            .where(and(eq(schema.supports.userKey, key), visibleNeed, lte(schema.supports.createdAt, new Date(profileAsOf)))),
        ),
      ]);
      const proposalsByState = {
        submitted: 0,
        under_review: 0,
        accepted: 0,
        in_progress: 0,
        testing: 0,
        completed: 0,
        cancelled: 0,
      };
      for (const row of proposalStateRows)
        if (row.status in proposalsByState) proposalsByState[row.status] = row.n;
      const proposalsTotal = Object.values(proposalsByState).reduce((a, b) => a + b, 0);
      const needsWin = pageWindow(needsTotal, args.needsPage, pageSize);
      const proposalsWin = pageWindow(proposalsTotal, args.proposalsPage, pageSize);
      const completedWin = pageWindow(completedTotal, args.completedPage, pageSize);
      const feedbackWin = pageWindow(feedbackTotal, args.feedbackPage, pageSize);
      const [needFetched, proposalFetched, completedFetched, feedbackFetched] = await Promise.all([
        db
          .select()
          .from(schema.needs)
          .where(
            and(
              eq(schema.needs.authorKey, key),
              visibleNeed,
              inArray(schema.needs.status, [...NEED_STATUSES]),
              lte(schema.needs.id, needsSnapshot),
              lte(schema.needs.createdAt, new Date(needsAsOf)),
              needsCursor ? lt(schema.needs.id, Number(needsCursor.key[0] ?? 0)) : undefined,
            ),
          )
          .orderBy(desc(schema.needs.id))
          .limit(pageSize + 1)
          .offset(needsCursor ? 0 : needsWin.offset),
        db
          .select({ proposal: schema.proposals })
          .from(schema.proposals)
          .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
          .where(
            and(
              eq(schema.proposals.builderKey, key),
              eq(schema.proposals.hidden, 0),
              visibleNeed,
              inArray(schema.proposals.status, [...PROPOSAL_STATUSES]),
              lte(schema.proposals.id, proposalsSnapshot),
              lte(schema.proposals.createdAt, new Date(proposalsAsOf)),
              proposalsCursor ? lt(schema.proposals.id, Number(proposalsCursor.key[0] ?? 0)) : undefined,
            ),
          )
          .orderBy(desc(schema.proposals.id))
          .limit(pageSize + 1)
          .offset(proposalsCursor ? 0 : proposalsWin.offset),
        db
          .select({ proposal: schema.proposals, needTitle: schema.needs.title })
          .from(schema.proposals)
          .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
          .where(
            and(
              eq(schema.proposals.builderKey, key),
              eq(schema.proposals.hidden, 0),
              eq(schema.proposals.status, "completed"),
              visibleNeed,
              lte(schema.proposals.id, completedSnapshot),
              lte(schema.proposals.createdAt, new Date(completedAsOf)),
              completedCursor ? lt(schema.proposals.id, Number(completedCursor.key[0] ?? 0)) : undefined,
            ),
          )
          .orderBy(desc(schema.proposals.id))
          .limit(pageSize + 1)
          .offset(completedCursor ? 0 : completedWin.offset),
        db
          .select({
            feedback: schema.feedback,
            proposalId: schema.proposals.id,
            needId: schema.needs.id,
            needTitle: schema.needs.title,
            productName: schema.testingRequests.productName,
          })
          .from(schema.feedback)
          .innerJoin(schema.testingRequests, eq(schema.testingRequests.id, schema.feedback.testingRequestId))
          .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
          .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
          .where(
            and(
              eq(schema.feedback.authorKey, key),
              eq(schema.proposals.hidden, 0),
              visibleNeed,
              lte(schema.feedback.id, feedbackSnapshot),
              lte(schema.feedback.createdAt, new Date(feedbackAsOf)),
              feedbackCursor ? lt(schema.feedback.id, Number(feedbackCursor.key[0] ?? 0)) : undefined,
            ),
          )
          .orderBy(desc(schema.feedback.id))
          .limit(pageSize + 1)
          .offset(feedbackCursor ? 0 : feedbackWin.offset),
      ]);
      const needRows = needFetched.slice(0, pageSize);
      const proposalJoined = proposalFetched.slice(0, pageSize);
      const completedJoined = completedFetched.slice(0, pageSize);
      const feedbackJoined = feedbackFetched.slice(0, pageSize);
      const needsHasMore = needFetched.length > pageSize;
      const proposalsHasMore = proposalFetched.length > pageSize;
      const completedHasMore = completedFetched.length > pageSize;
      const feedbackHasMore = feedbackFetched.length > pageSize;
      const needsPage = needsCursor?.page ?? needsWin.page;
      const proposalsPage = proposalsCursor?.page ?? proposalsWin.page;
      const completedPage = completedCursor?.page ?? completedWin.page;
      const feedbackPage = feedbackCursor?.page ?? feedbackWin.page;
      const profileCursor = (
        list: string,
        page: number,
        snapshot: number,
        asOf: number,
        lastId: number | undefined,
        hasMore: boolean,
      ) =>
        lastId
          ? nextCursor(cursorScope(["public-profile", args.publicId, list, pageSize]), page, snapshot, asOf, [lastId], hasMore)
          : null;
      return {
        state: "ok" as const,
        displayName: publicDisplayName(profile.displayName),
        bio: profile.bio,
        joinedAt: safeIso(profile.createdAt),
        availability: publicAvailabilityOf(profile),
        isMe: key === me.key,
        counts: {
          needsSubmitted: needsTotal,
          proposalsTotal,
          proposalsByState,
          completedSolutions: completedTotal,
          feedbackGiven: feedbackTotal,
          supportsGiven,
        },
        needs: await summarizeNeeds(ctx, needRows),
        needsTotal,
        needsPage,
        needsHasMore,
        needsNextCursor: profileCursor("needs", needsPage, needsSnapshot, needsCursor?.asOf ?? profileAsOf, needRows[needRows.length - 1]?.id, needsHasMore),
        proposals: await summarizeProposals(ctx, proposalJoined.map((r) => r.proposal)),
        proposalsTotal,
        proposalsPage,
        proposalsHasMore,
        proposalsNextCursor: profileCursor("proposals", proposalsPage, proposalsSnapshot, proposalsCursor?.asOf ?? profileAsOf, proposalJoined[proposalJoined.length - 1]?.proposal.id, proposalsHasMore),
        completed: completedJoined.map((r) => ({
          id: r.proposal.id,
          needId: r.proposal.needId,
          needCode: `NEED-${String(r.proposal.needId).padStart(4, "0")}`,
          needTitle: r.needTitle,
          title: r.proposal.title,
          demoUrl: safeStoredUrl(r.proposal.demoUrl),
          repoUrl: safeStoredUrl(r.proposal.repoUrl),
          verified: r.proposal.verified === 1,
          completionNote: r.proposal.completionNote,
          createdAt: safeIso(r.proposal.createdAt),
        })),
        completedTotal,
        completedPage,
        completedHasMore,
        completedNextCursor: profileCursor("completed", completedPage, completedSnapshot, completedCursor?.asOf ?? profileAsOf, completedJoined[completedJoined.length - 1]?.proposal.id, completedHasMore),
        feedback: feedbackJoined.map((r) => ({
          id: r.feedback.id,
          proposalId: r.proposalId,
          needCode: `NEED-${String(r.needId).padStart(4, "0")}`,
          needTitle: r.needTitle,
          productName: r.productName,
          // Damaged stored verdicts read as not specified, never raw.
          solvedProblem: ["yes", "partly", "no"].includes(r.feedback.solvedProblem)
            ? r.feedback.solvedProblem
            : "not_specified",
          useAgain: ["yes", "maybe", "no"].includes(r.feedback.useAgain)
            ? r.feedback.useAgain
            : "not_specified",
          whatWorked: r.feedback.whatWorked,
          device: (DEVICE_VALUES as readonly string[]).includes(r.feedback.device)
            ? r.feedback.device
            : "not_specified",
          platform: (PLATFORM_VALUES as readonly string[]).includes(r.feedback.platform)
            ? r.feedback.platform
            : "not_specified",
          issueType: (ISSUE_VALUES as readonly string[]).includes(r.feedback.issueType)
            ? r.feedback.issueType
            : "not_specified",
          rating:
            r.feedback.rating !== null &&
            Number.isInteger(r.feedback.rating) &&
            r.feedback.rating >= 1 &&
            r.feedback.rating <= 5
              ? r.feedback.rating
              : null,
          createdAt: safeIso(r.feedback.createdAt),
        })),
        feedbackTotal,
        feedbackPage,
        feedbackHasMore,
        feedbackNextCursor: profileCursor("feedback", feedbackPage, feedbackSnapshot, feedbackCursor?.asOf ?? profileAsOf, feedbackJoined[feedbackJoined.length - 1]?.feedback.id, feedbackHasMore),
      };
    },
  }),

  getShareCard: defineAction({
    description:
      "Returns the real, visible record behind a downloadable share card for a need, a completed solution or a public profile: title or name, NEED code where relevant, category, status, author or builder, date and server-counted supporter, proposal and tester feedback numbers. Hidden, withdrawn, suspended, unavailable or not-yet-completed content is refused for everyone, because a card is a public artifact.",
    request: z.object({
      kind: z.enum(["need", "solution", "profile"]),
      id: z.number().int().min(0).max(100000000).default(0),
      publicId: z.string().trim().max(40).default(""),
    }),
    response: z.object({
      kind: z.enum(["need", "solution", "profile"]),
      code: z.string().nullable(),
      title: z.string(),
      subtitle: z.string(),
      categories: z.array(z.string()),
      status: z.string(),
      personName: z.string(),
      personRole: z.enum(["author", "builder", "member"]),
      date: z.string().nullable(),
      verified: z.boolean(),
      fragment: z.string(),
      stats: z.array(
        z.object({
          key: z.enum([
            "supporters",
            "proposals",
            "testerFeedback",
            "followers",
            "needs",
            "completed",
            "feedbackGiven",
            "supportsGiven",
          ]),
          value: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const me = identity(ctx);
      const countOf = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
      const unavailable = "This share card is not available for hidden, withdrawn or unavailable content.";
      if (args.kind === "need" || args.kind === "solution") {
        let need: typeof schema.needs.$inferSelect | undefined;
        let proposal: typeof schema.proposals.$inferSelect | undefined;
        if (args.kind === "need") {
          [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.id)).limit(1);
          if (!need) throw new Error("This need does not exist or was removed by moderation.");
        } else {
          [proposal] = await db
            .select()
            .from(schema.proposals)
            .where(eq(schema.proposals.id, args.id))
            .limit(1);
          if (!proposal) throw new Error("This build proposal does not exist.");
          if (proposal.status !== "completed")
            throw new Error("A solution share card is available only after the proposal is completed.");
          [need] = await db
            .select()
            .from(schema.needs)
            .where(eq(schema.needs.id, proposal.needId))
            .limit(1);
          if (!need) throw new Error("This build proposal is not available or was removed by moderation.");
        }
        // A card leaves the platform, so it is stricter than a page view:
        // hidden or withdrawn content is refused for the author, builder
        // and owner too, not only for other people. A suspended author or
        // builder is refused the same way a suspended profile is: the
        // record stays readable on the board, but a public card must not
        // promote a member moderation has suspended. Damaged stored
        // values (an unknown status, an empty title) refuse instead of
        // printing raw on a public artifact.
        if (need.hidden || need.withdrawnAt || proposal?.hidden) throw new Error(unavailable);
        const knownNeedStatus = ["open", "building", "testing", "solved"].includes(need.status);
        const cardTitle = proposal ? proposal.title : need.title;
        if (!knownNeedStatus || !cardTitle.trim()) throw new Error(unavailable);
        const [suspendedPerson] = await db
          .select({ identityKey: schema.suspensions.identityKey })
          .from(schema.suspensions)
          .where(
            eq(
              schema.suspensions.identityKey,
              proposal ? proposal.builderKey : need.authorKey,
            ),
          )
          .limit(1);
        if (suspendedPerson) throw new Error(unavailable);
        const code = `NEED-${String(need.id).padStart(4, "0")}`;
        const [supporters, proposals, followers, testerFeedback, people] = await Promise.all([
          countOf(
            db.select({ n: count() }).from(schema.supports).where(eq(schema.supports.needId, need.id)),
          ),
          countOf(
            db
              .select({ n: count() })
              .from(schema.proposals)
              .where(and(eq(schema.proposals.needId, need.id), eq(schema.proposals.hidden, 0))),
          ),
          countOf(
            db
              .select({ n: count() })
              .from(schema.follows)
              .where(and(eq(schema.follows.needId, need.id), eq(schema.follows.active, 1))),
          ),
          proposal
            ? countOf(
                db
                  .select({ n: count() })
                  .from(schema.feedback)
                  .innerJoin(
                    schema.testingRequests,
                    eq(schema.testingRequests.id, schema.feedback.testingRequestId),
                  )
                  .where(eq(schema.testingRequests.proposalId, proposal.id)),
              )
            : countOf(
                db
                  .select({ n: count() })
                  .from(schema.feedback)
                  .innerJoin(
                    schema.testingRequests,
                    eq(schema.testingRequests.id, schema.feedback.testingRequestId),
                  )
                  .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
                  .where(
                    and(eq(schema.proposals.needId, need.id), eq(schema.proposals.hidden, 0)),
                  ),
              ),
          profileInfoMap(ctx, [need.authorKey, ...(proposal ? [proposal.builderKey] : [])]),
        ]);
        if (proposal) {
          // The card date is when the work was completed, read from the
          // append-only history, not when the proposal was submitted and
          // not a later verification touch. A legacy completed proposal
          // without that event falls back to its last update.
          const [completion] = await db
            .select({ createdAt: schema.timelineEvents.createdAt })
            .from(schema.timelineEvents)
            .where(
              and(
                eq(schema.timelineEvents.proposalId, proposal.id),
                eq(schema.timelineEvents.eventType, "proposal_completed"),
              ),
            )
            .orderBy(desc(schema.timelineEvents.id))
            .limit(1);
          const builderName = people.get(proposal.builderKey)?.displayName?.trim();
          return {
            kind: "solution" as const,
            code,
            title: proposal.title,
            subtitle: need.title,
            categories: [need.category],
            status: proposal.status,
            personName:
              builderName ||
              (proposal.builderKey === me.key ? me.fallbackName : "Community member"),
            personRole: "builder" as const,
            date: safeIsoOrNull(completion?.createdAt ?? proposal.updatedAt),
            verified: proposal.verified === 1,
            fragment: `#proposal/${proposal.id}`,
            stats: [
              { key: "supporters" as const, value: supporters },
              { key: "proposals" as const, value: proposals },
              { key: "testerFeedback" as const, value: testerFeedback },
            ],
          };
        }
        return {
          kind: "need" as const,
          code,
          title: need.title,
          subtitle: need.description,
          categories: [need.category],
          status: need.status,
          personName:
            people.get(need.authorKey)?.displayName?.trim() ||
            (need.authorKey === me.key ? me.fallbackName : "Community member"),
          personRole: "author" as const,
          date: safeIsoOrNull(need.createdAt),
          verified: false,
          fragment: `#need/${code}`,
          stats: [
            { key: "supporters" as const, value: supporters },
            { key: "proposals" as const, value: proposals },
            { key: "testerFeedback" as const, value: testerFeedback },
            { key: "followers" as const, value: followers },
          ],
        };
      }
      const [profile] = await db
        .select()
        .from(schema.profiles)
        .where(eq(schema.profiles.publicId, args.publicId))
        .limit(1);
      // The fragment must be the canonical stored handle in the exact
      // shape the client router parses. A damaged stored handle (empty,
      // or carrying characters a fragment cannot hold) refuses instead
      // of minting a link that lands nowhere.
      if (!profile || !profile.publicId || !/^[A-Za-z0-9_-]{1,40}$/.test(profile.publicId))
        throw new Error("This profile is unavailable");
      const [suspension] = await db
        .select({ identityKey: schema.suspensions.identityKey })
        .from(schema.suspensions)
        .where(eq(schema.suspensions.identityKey, profile.identityKey))
        .limit(1);
      if (suspension) throw new Error(unavailable);
      const key = profile.identityKey;
      const shareAsOf = new Date();
      const visibleNeed = and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt));
      const [needs, proposals, completed, feedbackGiven, supportsGiven] = await Promise.all([
        countOf(
          db
            .select({ n: count() })
            .from(schema.needs)
            .where(and(eq(schema.needs.authorKey, key), visibleNeed, inArray(schema.needs.status, [...NEED_STATUSES]), lte(schema.needs.createdAt, shareAsOf))),
        ),
        countOf(
          db
            .select({ n: count() })
            .from(schema.proposals)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(and(eq(schema.proposals.builderKey, key), eq(schema.proposals.hidden, 0), visibleNeed, inArray(schema.proposals.status, [...PROPOSAL_STATUSES]), lte(schema.proposals.createdAt, shareAsOf))),
        ),
        countOf(
          db
            .select({ n: count() })
            .from(schema.proposals)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(
              and(
                eq(schema.proposals.builderKey, key),
                eq(schema.proposals.hidden, 0),
                eq(schema.proposals.status, "completed"),
                visibleNeed,
                lte(schema.proposals.createdAt, shareAsOf),
              ),
            ),
        ),
        countOf(
          db
            .select({ n: count() })
            .from(schema.feedback)
            .innerJoin(schema.testingRequests, eq(schema.testingRequests.id, schema.feedback.testingRequestId))
            .innerJoin(schema.proposals, eq(schema.proposals.id, schema.testingRequests.proposalId))
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(and(eq(schema.feedback.authorKey, key), eq(schema.proposals.hidden, 0), visibleNeed, lte(schema.feedback.createdAt, shareAsOf))),
        ),
        countOf(
          db
            .select({ n: count() })
            .from(schema.supports)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.supports.needId))
            .where(and(eq(schema.supports.userKey, key), visibleNeed, lte(schema.supports.createdAt, shareAsOf))),
        ),
      ]);
      const availability = publicAvailabilityOf(profile);
      const profileName = profile.displayName.trim() || "Community member";
      return {
        kind: "profile" as const,
        code: null,
        title: profileName,
        subtitle: profile.bio,
        categories: availability.categories,
        status:
          availability.openToBuild && availability.openToTest
            ? "open_to_build_and_test"
            : availability.openToBuild
              ? "open_to_build"
              : availability.openToTest
                ? "open_to_test"
                : "member",
        personName: profileName,
        personRole: "member" as const,
        date: safeIsoOrNull(profile.createdAt),
        verified: false,
        fragment: `#profile/${profile.publicId}`,
        stats: [
          { key: "needs" as const, value: needs },
          { key: "proposals" as const, value: proposals },
          { key: "completed" as const, value: completed },
          { key: "feedbackGiven" as const, value: feedbackGiven },
          { key: "supportsGiven" as const, value: supportsGiven },
        ],
      };
    },
  }),

  getProfile: defineAction({
    description: "Returns the viewer's profile, real activity counts and bounded lists of their needs, proposals and supports.",
    request: z.object({}),
    response: z.object({
      displayName: z.string(),
      bio: z.string(),
      availability: availabilitySchema,
      publicId: z.string().nullable(),
      isOwner: z.boolean(),
      signedIn: z.boolean(),
      suspended: z.boolean(),
      suspensionReason: z.string(),
      counts: z.object({
        myNeeds: z.number(),
        myProposals: z.number(),
        supportedNeeds: z.number(),
        followedNeeds: z.number(),
        feedbackGiven: z.number(),
        withdrawnNeeds: z.number(),
      }),
      standing: z.object({
        tier: z.string(),
        accountAgeDays: z.number(),
        genuineActivity: z.number(),
        limits: z
          .object({
            need: z.number(),
            comment: z.number(),
            proposal: z.number(),
            feedback: z.number(),
            report: z.number(),
            follow: z.number(),
            support: z.number(),
          })
          .nullable(),
      }),
      myHolds: z.array(
        z.object({
          id: z.number(),
          targetType: z.string(),
          targetId: z.number().nullable(),
          needId: z.number().nullable(),
          reason: z.string(),
          detail: z.string(),
          title: z.string(),
          createdAt: z.string(),
        }),
      ),
      myNeeds: z.array(needSummary),
      withdrawnNeeds: z.array(needSummary),
      myProposals: z.array(proposalSummary),
      supportedNeeds: z.array(needSummary),
      followedNeeds: z.array(needSummary),
      feedbackGiven: z.number(),
      // Step 23 first-member checklist, derived only from real server
      // records: explicit profile/availability saves and stored first
      // actions. Anonymous viewers get all false; nothing is inferred
      // from browsing, device state or account age.
      onboarding: z.object({
        profileSet: z.boolean(),
        availabilityChosen: z.boolean(),
        supportedOrFollowed: z.boolean(),
        contributed: z.boolean(),
      }),
    }),
    async handler(ctx) {
      const me = identity(ctx);
      const db = ctx.db<typeof schema>();
      const names = await nameMap(ctx, [me.key]);
      const [profile] = await db.select().from(schema.profiles).where(eq(schema.profiles.identityKey, me.key)).limit(1);
      const [suspension] =
        me.key === "anonymous"
          ? []
          : await db.select().from(schema.suspensions).where(eq(schema.suspensions.identityKey, me.key)).limit(1);
      const countOf = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
      const [myNeedsCount, myProposalsCount, supportedCount, followedCount, feedbackGiven, withdrawnCount] =
        await Promise.all([
        // Own counts label the own lists below (Step 39): hidden and held
        // needs and proposals on hidden or withdrawn needs stay in the
        // member's own record, while public counts exclude them. Known
        // statuses only, so a damaged row cannot crash or inflate either.
        countOf(db.select({ n: count() }).from(schema.needs).where(and(eq(schema.needs.authorKey, me.key), isNull(schema.needs.withdrawnAt), inArray(schema.needs.status, [...NEED_STATUSES])))),
        countOf(
          db
            .select({ n: count() })
            .from(schema.proposals)
            .where(and(eq(schema.proposals.builderKey, me.key), inArray(schema.proposals.status, [...PROPOSAL_STATUSES]))),
        ),
        countOf(
          db
            .select({ n: count() })
            .from(schema.supports)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.supports.needId))
            .where(
              and(
                eq(schema.supports.userKey, me.key),
                eq(schema.needs.hidden, 0),
                isNull(schema.needs.withdrawnAt),
                inArray(schema.needs.status, [...NEED_STATUSES]),
              ),
            ),
        ),
        countOf(
          db
            .select({ n: count() })
            .from(schema.follows)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.follows.needId))
            .where(and(eq(schema.follows.userKey, me.key), eq(schema.follows.active, 1), eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt), inArray(schema.needs.status, [...NEED_STATUSES]))),
        ),
        countOf(db.select({ n: count() }).from(schema.feedback).where(eq(schema.feedback.authorKey, me.key))),
        countOf(
          db
            .select({ n: count() })
            .from(schema.needs)
            .where(and(eq(schema.needs.authorKey, me.key), isNotNull(schema.needs.withdrawnAt), inArray(schema.needs.status, [...NEED_STATUSES]))),
        ),
        ]);
      const [rawSupports, rawFollows, authoredNeedsTotal, rawProposalsTotal] = await Promise.all([
        // Withdrawing support deletes the support row, but the need's
        // append-only history keeps the first-support event; either real
        // record proves the first action happened.
        countOf(
          db
            .select({ n: count() })
            .from(schema.timelineEvents)
            .where(and(eq(schema.timelineEvents.actorKey, me.key), eq(schema.timelineEvents.eventType, "community_support"))),
        ),
        countOf(db.select({ n: count() }).from(schema.follows).where(eq(schema.follows.userKey, me.key))),
        countOf(db.select({ n: count() }).from(schema.needs).where(eq(schema.needs.authorKey, me.key))),
        countOf(db.select({ n: count() }).from(schema.proposals).where(eq(schema.proposals.builderKey, me.key))),
      ]);
      // Step 33: the five Profile lists load together, not in sequence.
      const [myNeedRows, withdrawnNeedRows, myProposalRows, supportedJoined, followedJoined] = await Promise.all([
        db
                .select()
                .from(schema.needs)
                .where(and(eq(schema.needs.authorKey, me.key), isNull(schema.needs.withdrawnAt), inArray(schema.needs.status, [...NEED_STATUSES])))
                .orderBy(desc(schema.needs.id))
                .limit(20),
        db
                .select()
                .from(schema.needs)
                .where(and(eq(schema.needs.authorKey, me.key), isNotNull(schema.needs.withdrawnAt), inArray(schema.needs.status, [...NEED_STATUSES])))
                .orderBy(desc(schema.needs.withdrawnAt), desc(schema.needs.id))
                .limit(20),
        db
                .select()
                .from(schema.proposals)
                .where(and(eq(schema.proposals.builderKey, me.key), inArray(schema.proposals.status, [...PROPOSAL_STATUSES])))
                .orderBy(desc(schema.proposals.id))
                .limit(20),
        db
                .select({ need: schema.needs })
                .from(schema.supports)
                .innerJoin(schema.needs, eq(schema.needs.id, schema.supports.needId))
                .where(and(eq(schema.supports.userKey, me.key), eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt), inArray(schema.needs.status, [...NEED_STATUSES])))
                .orderBy(desc(schema.supports.id))
                .limit(20),
        db
                .select({ need: schema.needs })
                .from(schema.follows)
                .innerJoin(schema.needs, eq(schema.needs.id, schema.follows.needId))
                .where(and(eq(schema.follows.userKey, me.key), eq(schema.follows.active, 1), eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt), inArray(schema.needs.status, [...NEED_STATUSES])))
                .orderBy(desc(schema.follows.updatedAt), desc(schema.follows.id))
                .limit(20),
      ]);
      const standing = await memberStanding(ctx, me);
      const holdRows =
        me.key === "anonymous"
          ? []
          : await db
              .select()
              .from(schema.moderationHolds)
              .where(
                and(
                  eq(schema.moderationHolds.authorKey, me.key),
                  eq(schema.moderationHolds.status, "pending"),
                  inArray(schema.moderationHolds.reason, [...HOLD_REASONS]),
                  inArray(schema.moderationHolds.targetType, ["need", "comment", "proposal"]),
                ),
              )
              .orderBy(desc(schema.moderationHolds.id))
              .limit(20);
      const myHolds = [];
      for (const hold of holdRows) {
        let title = "";
        let needId: number | null = null;
        if (hold.targetType === "need" && hold.targetId) {
          const [row] = await db
            .select({ title: schema.needs.title })
            .from(schema.needs)
            .where(eq(schema.needs.id, hold.targetId))
            .limit(1);
          title = row ? `NEED-${String(hold.targetId).padStart(4, "0")}: ${row.title}` : "";
          needId = hold.targetId;
        } else if (hold.targetType === "comment" && hold.targetId) {
          const [row] = await db
            .select({ content: schema.comments.content, needId: schema.comments.needId })
            .from(schema.comments)
            .where(eq(schema.comments.id, hold.targetId))
            .limit(1);
          title = row ? previewText(row.content, 120) : "";
          needId = row?.needId ?? null;
        } else if (hold.targetType === "proposal" && hold.targetId) {
          const [row] = await db
            .select({ title: schema.proposals.title, needId: schema.proposals.needId })
            .from(schema.proposals)
            .where(eq(schema.proposals.id, hold.targetId))
            .limit(1);
          title = row?.title ?? "";
          needId = row?.needId ?? null;
        }
        myHolds.push({
          id: hold.id,
          targetType: hold.targetType,
          targetId: hold.targetId,
          needId,
          reason: hold.reason,
          detail: hold.detail,
          title,
          createdAt: safeIso(hold.createdAt),
        });
      }
      const [myNeedSummaries, withdrawnSummaries, myProposalSummaries, supportedSummaries, followedSummaries] =
        await Promise.all([
          summarizeNeeds(ctx, myNeedRows),
          summarizeNeeds(ctx, withdrawnNeedRows),
          summarizeProposals(ctx, myProposalRows, true, true),
          summarizeNeeds(ctx, supportedJoined.map((r) => r.need)),
          summarizeNeeds(ctx, followedJoined.map((r) => r.need)),
        ]);
      return {
        displayName: displayName(names, me.key, me),
        bio: profile?.bio ?? "",
        standing,
        myHolds,
        availability: availabilityOf(profile),
        publicId: validPublicId(profile?.publicId) ? profile.publicId : null,
        isOwner: me.isOwner,
        signedIn: me.key !== "anonymous",
        suspended: Boolean(suspension),
        suspensionReason: suspension?.reason ?? "",
        counts: {
          myNeeds: myNeedsCount,
          myProposals: myProposalsCount,
          supportedNeeds: supportedCount,
          followedNeeds: followedCount,
          feedbackGiven,
          withdrawnNeeds: withdrawnCount,
        },
        myNeeds: myNeedSummaries,
        withdrawnNeeds: withdrawnSummaries,
        myProposals: myProposalSummaries,
        supportedNeeds: supportedSummaries,
        followedNeeds: followedSummaries,
        feedbackGiven,
        onboarding: {
          profileSet: Boolean(profile?.profileSetAt),
          availabilityChosen: Boolean(profile?.availabilityChosenAt),
          supportedOrFollowed: rawSupports + supportedCount + rawFollows > 0,
          contributed: authoredNeedsTotal + rawProposalsTotal + feedbackGiven > 0,
        },
      };
    },
  }),

  updateProfile: defineAction({
    description:
      "Updates the viewer's display name and bio shown across the platform. A single-character name is allowed; names claiming an official role, carrying a link or invisible control characters are refused, however disguised. Signed-in only and rate limited like availability.",
    request: z.object({
      displayName: z.string().trim().min(1, "Display name must be at least 1 character.").max(60),
      bio: z.string().trim().max(300).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = await requireActive(ctx);
      checkProfileText(args.displayName, "Display name");
      checkProfileText(args.bio, "Bio", true);
      if (!me.isOwner && (isReservedDisplayName(args.displayName) || countLinks(args.displayName) > 0))
        throw new Error("That display name could be mistaken for an official role. Choose another.");
      if (!me.isOwner) checkOfficialClaim(args.bio, "Bio");
      checkSpam(args.bio, me.isOwner);
      const db = ctx.db<typeof schema>();
      const reservationId = await checkRateEvent(ctx, "profile_update", me.key);
      try {
        await db
          .insert(schema.profiles)
          .values({
            identityKey: me.key,
            publicId: newPublicId(),
            displayName: args.displayName,
            bio: args.bio,
            profileSetAt: new Date(),
          })
          .onConflictDoUpdate({
            target: schema.profiles.identityKey,
            set: {
              displayName: args.displayName,
              bio: args.bio,
              profileSetAt: sql`coalesce(${schema.profiles.profileSetAt}, ${Date.now()})`,
              publicId: sql`CASE WHEN ${validPublicIdSql} THEN profiles.public_id ELSE ${newPublicId()} END`,
              updatedAt: new Date(),
            },
          });
      } catch (error) {
        await releaseRateReservation(ctx, reservationId);
        throw error;
      }
      await recordRateEvent(ctx, "profile_update", me.key);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getAdmin: defineAction({
    description: "Owner-only moderation queues with a continuation cursor for every bounded queue: the anti-spam risk queue with the reason each item was flagged, reports, pending proposals, duplicates, categories, featured and hidden content, suspensions and the moderation log.",
    request: z.object({
      cursors: z
        .object({
          reports: z.string().max(2000).default(""),
          riskQueue: z.string().max(2000).default(""),
          pendingProposals: z.string().max(2000).default(""),
          unverifiedCompletions: z.string().max(2000).default(""),
          hiddenNeeds: z.string().max(2000).default(""),
          withdrawnNeeds: z.string().max(2000).default(""),
          hiddenProposals: z.string().max(2000).default(""),
          hiddenComments: z.string().max(2000).default(""),
          featuredNeeds: z.string().max(2000).default(""),
          recentNeeds: z.string().max(2000).default(""),
          suspensions: z.string().max(2000).default(""),
          moderationLog: z.string().max(2000).default(""),
        })
        .default({
          reports: "",
          riskQueue: "",
          pendingProposals: "",
          unverifiedCompletions: "",
          hiddenNeeds: "",
          withdrawnNeeds: "",
          hiddenProposals: "",
          hiddenComments: "",
          featuredNeeds: "",
          recentNeeds: "",
          suspensions: "",
          moderationLog: "",
        }),
    }),
    response: z.object({
      isOwner: z.boolean(),
      reports: z.array(
        z.object({
          id: z.number(),
          targetType: z.string(),
          targetId: z.number(),
          reason: z.string(),
          details: z.string(),
          reporterName: z.string(),
          targetAuthorKey: z.string(),
          targetAuthorName: z.string(),
          targetAuthorPublicId: z.string().nullable(),
          needId: z.number().nullable(),
          status: z.string(),
          createdAt: z.string(),
        }),
      ),
      riskQueue: z.array(
        z.object({
          id: z.number(),
          targetType: z.string(),
          targetId: z.number().nullable(),
          needId: z.number().nullable(),
          reason: z.string(),
          detail: z.string(),
          title: z.string(),
          authorKey: z.string(),
          authorName: z.string(),
          authorPublicId: z.string().nullable(),
          contentHeld: z.boolean(),
          createdAt: z.string(),
        }),
      ),
      pendingProposals: z.array(proposalSummary),
      unverifiedCompletions: z.array(proposalSummary),
      hiddenNeeds: z.array(needSummary),
      withdrawnNeeds: z.array(needSummary),
      hiddenProposals: z.array(proposalSummary),
      hiddenComments: z.array(
        z.object({
          id: z.number(),
          needId: z.number(),
          needCode: z.string(),
          needTitle: z.string(),
          authorName: z.string(),
          content: z.string(),
          createdAt: z.string(),
        }),
      ),
      featuredNeeds: z.array(needSummary),
      recentNeeds: z.array(needSummary),
      categoryCounts: z.array(z.object({ category: z.string(), count: z.number() })),
      duplicateGroups: z.array(z.object({ need: needSummary, similar: z.array(similarNeedSummary) })),
      suspensions: z.array(
        z.object({ identityKey: z.string(), displayName: z.string(), publicId: z.string().nullable(), reason: z.string(), createdAt: z.string() }),
      ),
      moderationLog: z.array(
        z.object({
          id: z.number(),
          action: z.string(),
          targetType: z.string(),
          targetId: z.string(),
          details: z.string(),
          actorName: z.string(),
          createdAt: z.string(),
        }),
      ),
      queueCounts: z.object({
        reports: z.number(),
        riskQueue: z.number(),
        pendingProposals: z.number(),
        unverifiedCompletions: z.number(),
        hiddenNeeds: z.number(),
        withdrawnNeeds: z.number(),
        hiddenProposals: z.number(),
        hiddenComments: z.number(),
        featuredNeeds: z.number(),
        recentNeeds: z.number(),
        suspensions: z.number(),
        moderationLog: z.number(),
      }),
      queueCursors: z.object({
        reports: z.string().nullable(),
        riskQueue: z.string().nullable(),
        pendingProposals: z.string().nullable(),
        unverifiedCompletions: z.string().nullable(),
        hiddenNeeds: z.string().nullable(),
        withdrawnNeeds: z.string().nullable(),
        hiddenProposals: z.string().nullable(),
        hiddenComments: z.string().nullable(),
        featuredNeeds: z.string().nullable(),
        recentNeeds: z.string().nullable(),
        suspensions: z.string().nullable(),
        moderationLog: z.string().nullable(),
      }),
      queueHasMore: z.object({
        reports: z.boolean(),
        riskQueue: z.boolean(),
        pendingProposals: z.boolean(),
        unverifiedCompletions: z.boolean(),
        hiddenNeeds: z.boolean(),
        withdrawnNeeds: z.boolean(),
        hiddenProposals: z.boolean(),
        hiddenComments: z.boolean(),
        featuredNeeds: z.boolean(),
        recentNeeds: z.boolean(),
        suspensions: z.boolean(),
        moderationLog: z.boolean(),
      }),
    }),
    async handler(ctx, args) {
      const me = identity(ctx);
      if (!me.isOwner)
        return {
          isOwner: false,
          reports: [],
          riskQueue: [],
          pendingProposals: [],
          unverifiedCompletions: [],
          hiddenNeeds: [],
          withdrawnNeeds: [],
          hiddenProposals: [],
          hiddenComments: [],
          featuredNeeds: [],
          recentNeeds: [],
          categoryCounts: [],
          duplicateGroups: [],
          suspensions: [],
          moderationLog: [],
          queueCounts: {
            reports: 0,
            riskQueue: 0,
            pendingProposals: 0,
            unverifiedCompletions: 0,
            hiddenNeeds: 0,
            withdrawnNeeds: 0,
            hiddenProposals: 0,
            hiddenComments: 0,
            featuredNeeds: 0,
            recentNeeds: 0,
            suspensions: 0,
            moderationLog: 0,
          },
          queueCursors: {
            reports: null, riskQueue: null, pendingProposals: null, unverifiedCompletions: null,
            hiddenNeeds: null, withdrawnNeeds: null, hiddenProposals: null, hiddenComments: null, featuredNeeds: null,
            recentNeeds: null, suspensions: null, moderationLog: null,
          },
          queueHasMore: {
            reports: false, riskQueue: false, pendingProposals: false, unverifiedCompletions: false,
            hiddenNeeds: false, withdrawnNeeds: false, hiddenProposals: false, hiddenComments: false, featuredNeeds: false,
            recentNeeds: false, suspensions: false, moderationLog: false,
          },
        };
      const db = ctx.db<typeof schema>();
      const adminCursor = (queue: string, raw: string) =>
        decodeCursor(raw, cursorScope(["admin", queue]));
      const cursors = {
        reports: adminCursor("reports", args.cursors.reports),
        riskQueue: adminCursor("riskQueue", args.cursors.riskQueue),
        pendingProposals: adminCursor("pendingProposals", args.cursors.pendingProposals),
        unverifiedCompletions: adminCursor("unverifiedCompletions", args.cursors.unverifiedCompletions),
        hiddenNeeds: adminCursor("hiddenNeeds", args.cursors.hiddenNeeds),
        withdrawnNeeds: adminCursor("withdrawnNeeds", args.cursors.withdrawnNeeds),
        hiddenProposals: adminCursor("hiddenProposals", args.cursors.hiddenProposals),
        hiddenComments: adminCursor("hiddenComments", args.cursors.hiddenComments),
        featuredNeeds: adminCursor("featuredNeeds", args.cursors.featuredNeeds),
        recentNeeds: adminCursor("recentNeeds", args.cursors.recentNeeds),
        suspensions: adminCursor("suspensions", args.cursors.suspensions),
        moderationLog: adminCursor("moderationLog", args.cursors.moderationLog),
      };
      const maxId = async (table: string) =>
        (await db.all<{ maxId: number }>(sql`SELECT coalesce(max(rowid), 0) AS maxId FROM ${sql.raw(table)}`))[0]
          ?.maxId ?? 0;
      const snapshots = {
        reports: cursors.reports?.snapshot ?? (await maxId("reports")),
        riskQueue: cursors.riskQueue?.snapshot ?? (await maxId("moderation_holds")),
        pendingProposals: cursors.pendingProposals?.snapshot ?? (await maxId("proposals")),
        unverifiedCompletions: cursors.unverifiedCompletions?.snapshot ?? (await maxId("proposals")),
        hiddenNeeds: cursors.hiddenNeeds?.snapshot ?? (await maxId("needs")),
        withdrawnNeeds: cursors.withdrawnNeeds?.snapshot ?? (await maxId("needs")),
        hiddenProposals: cursors.hiddenProposals?.snapshot ?? (await maxId("proposals")),
        hiddenComments: cursors.hiddenComments?.snapshot ?? (await maxId("comments")),
        featuredNeeds: cursors.featuredNeeds?.snapshot ?? (await maxId("needs")),
        recentNeeds: cursors.recentNeeds?.snapshot ?? (await maxId("needs")),
        suspensions: cursors.suspensions?.snapshot ?? (await maxId("suspensions")),
        moderationLog: cursors.moderationLog?.snapshot ?? (await maxId("moderation_log")),
      };
      const afterCreatedId = (cursor: ListCursor | null) =>
        cursor
          ? or(
              gt(schema.reports.createdAt, new Date(Number(cursor.key[0] ?? 0))),
              and(
                eq(schema.reports.createdAt, new Date(Number(cursor.key[0] ?? 0))),
                gt(schema.reports.id, Number(cursor.key[1] ?? 0)),
              ),
            )
          : undefined;
      const reportFetched = await db
        .select()
        .from(schema.reports)
        .where(
          and(
            eq(schema.reports.status, "open"),
            lte(schema.reports.id, snapshots.reports),
            afterCreatedId(cursors.reports),
          ),
        )
        .orderBy(asc(schema.reports.createdAt), asc(schema.reports.id))
        .limit(51);
      const reportRows = reportFetched.slice(0, 50);
      // Resolve reported target authors in batches, never one query per row.
      const targetAuthor = new Map<number, string>();
      const targetNeed = new Map<number, number | null>();
      {
        const needIds = reportRows.filter((r) => r.targetType === "need").map((r) => r.targetId);
        const commentIds = reportRows.filter((r) => r.targetType === "comment").map((r) => r.targetId);
        const proposalIds = reportRows.filter((r) => r.targetType === "proposal").map((r) => r.targetId);
        const [needAuthors, commentAuthors, proposalAuthors] = await Promise.all([
          needIds.length
            ? db
                .select({ id: schema.needs.id, k: schema.needs.authorKey })
                .from(schema.needs)
                .where(inArray(schema.needs.id, needIds))
            : Promise.resolve([] as { id: number; k: string }[]),
          commentIds.length
            ? db
                .select({ id: schema.comments.id, k: schema.comments.authorKey, needId: schema.comments.needId })
                .from(schema.comments)
                .where(inArray(schema.comments.id, commentIds))
            : Promise.resolve([] as { id: number; k: string; needId: number }[]),
          proposalIds.length
            ? db
                .select({ id: schema.proposals.id, k: schema.proposals.builderKey, needId: schema.proposals.needId })
                .from(schema.proposals)
                .where(inArray(schema.proposals.id, proposalIds))
            : Promise.resolve([] as { id: number; k: string; needId: number }[]),
        ]);
        const byType = {
          need: new Map(needAuthors.map((r) => [r.id, r.k])),
          comment: new Map(commentAuthors.map((r) => [r.id, r.k])),
          proposal: new Map(proposalAuthors.map((r) => [r.id, r.k])),
        };
        const needByType = {
          need: new Map(needAuthors.map((r) => [r.id, r.id])),
          comment: new Map(commentAuthors.map((r) => [r.id, r.needId])),
          proposal: new Map(proposalAuthors.map((r) => [r.id, r.needId])),
        };
        for (const r of reportRows) {
          targetAuthor.set(r.id, byType[r.targetType].get(r.targetId) ?? "");
          targetNeed.set(r.id, needByType[r.targetType].get(r.targetId) ?? null);
        }
      }
      const pendingFetched = await db
        .select({ proposal: schema.proposals })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(
          and(
            eq(schema.proposals.hidden, 0),
            inArray(schema.proposals.status, ["submitted", "under_review"]),
            isNull(schema.needs.withdrawnAt),
            lte(schema.proposals.id, snapshots.pendingProposals),
            cursors.pendingProposals
              ? or(
                  gt(schema.proposals.createdAt, new Date(Number(cursors.pendingProposals.key[0] ?? 0))),
                  and(
                    eq(schema.proposals.createdAt, new Date(Number(cursors.pendingProposals.key[0] ?? 0))),
                    gt(schema.proposals.id, Number(cursors.pendingProposals.key[1] ?? 0)),
                  ),
                )
              : undefined,
          ),
        )
        .orderBy(asc(schema.proposals.createdAt), asc(schema.proposals.id))
        .limit(21);
      const pendingJoined = pendingFetched.slice(0, 20);
      const pending = pendingJoined.map((r) => r.proposal);
      const unverifiedFetched = await db
        .select({ proposal: schema.proposals })
        .from(schema.proposals)
        .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
        .where(
          and(
            eq(schema.proposals.hidden, 0),
            eq(schema.proposals.status, "completed"),
            eq(schema.proposals.verified, 0),
            isNull(schema.needs.withdrawnAt),
            lte(schema.proposals.id, snapshots.unverifiedCompletions),
            cursors.unverifiedCompletions
              ? or(
                  gt(schema.proposals.createdAt, new Date(Number(cursors.unverifiedCompletions.key[0] ?? 0))),
                  and(
                    eq(schema.proposals.createdAt, new Date(Number(cursors.unverifiedCompletions.key[0] ?? 0))),
                    gt(schema.proposals.id, Number(cursors.unverifiedCompletions.key[1] ?? 0)),
                  ),
                )
              : undefined,
          ),
        )
        .orderBy(asc(schema.proposals.createdAt), asc(schema.proposals.id))
        .limit(21);
      const unverifiedJoined = unverifiedFetched.slice(0, 20);
      const unverified = unverifiedJoined.map((r) => r.proposal);
      const hiddenNeedFetched = await db
        .select()
        .from(schema.needs)
        .where(
          and(
            eq(schema.needs.hidden, 1),
            isNull(schema.needs.withdrawnAt),
            lte(schema.needs.id, snapshots.hiddenNeeds),
            cursors.hiddenNeeds ? lt(schema.needs.id, Number(cursors.hiddenNeeds.key[0] ?? 0)) : undefined,
          ),
        )
        .orderBy(desc(schema.needs.id))
        .limit(21);
      const hiddenNeedRows = hiddenNeedFetched.slice(0, 20);
      const withdrawnNeedFetched = await db
        .select()
        .from(schema.needs)
        .where(
          and(
            isNotNull(schema.needs.withdrawnAt),
            lte(schema.needs.id, snapshots.withdrawnNeeds),
            cursors.withdrawnNeeds
              ? or(
                  lt(schema.needs.withdrawnAt, new Date(Number(cursors.withdrawnNeeds.key[0] ?? 0))),
                  and(
                    eq(schema.needs.withdrawnAt, new Date(Number(cursors.withdrawnNeeds.key[0] ?? 0))),
                    lt(schema.needs.id, Number(cursors.withdrawnNeeds.key[1] ?? 0)),
                  ),
                )
              : undefined,
          ),
        )
        .orderBy(desc(schema.needs.withdrawnAt), desc(schema.needs.id))
        .limit(21);
      const withdrawnNeedRows = withdrawnNeedFetched.slice(0, 20);
      const hiddenProposalFetched = await db
        .select()
        .from(schema.proposals)
        .where(
          and(
            eq(schema.proposals.hidden, 1),
            lte(schema.proposals.id, snapshots.hiddenProposals),
            cursors.hiddenProposals ? lt(schema.proposals.id, Number(cursors.hiddenProposals.key[0] ?? 0)) : undefined,
          ),
        )
        .orderBy(desc(schema.proposals.id))
        .limit(21);
      const hiddenProposalRows = hiddenProposalFetched.slice(0, 20);
      const hiddenCommentFetched = await db
        .select()
        .from(schema.comments)
        .where(
          and(
            eq(schema.comments.hidden, 1),
            isNull(schema.comments.deletedAt),
            lte(schema.comments.id, snapshots.hiddenComments),
            cursors.hiddenComments ? lt(schema.comments.id, Number(cursors.hiddenComments.key[0] ?? 0)) : undefined,
          ),
        )
        .orderBy(desc(schema.comments.id))
        .limit(21);
      const hiddenCommentRows = hiddenCommentFetched.slice(0, 20);
      const featuredFetched = await db
        .select()
        .from(schema.needs)
        .where(
          and(
            eq(schema.needs.hidden, 0),
            isNull(schema.needs.withdrawnAt),
            eq(schema.needs.featured, 1),
            lte(schema.needs.id, snapshots.featuredNeeds),
            cursors.featuredNeeds ? lt(schema.needs.id, Number(cursors.featuredNeeds.key[0] ?? 0)) : undefined,
          ),
        )
        .orderBy(desc(schema.needs.id))
        .limit(21);
      const featuredRows = featuredFetched.slice(0, 20);
      const recentFetched = await db
        .select()
        .from(schema.needs)
        .where(
          and(
            eq(schema.needs.hidden, 0),
            isNull(schema.needs.withdrawnAt),
            lte(schema.needs.id, snapshots.recentNeeds),
            cursors.recentNeeds ? lt(schema.needs.id, Number(cursors.recentNeeds.key[0] ?? 0)) : undefined,
          ),
        )
        .orderBy(desc(schema.needs.id))
        .limit(21);
      const recentRows = recentFetched.slice(0, 20);
      const categoryRows = await db
        .select({ category: schema.needs.category, n: count() })
        .from(schema.needs)
        .where(
          and(
            eq(schema.needs.hidden, 0),
            isNull(schema.needs.withdrawnAt),
            lte(schema.needs.id, snapshots.recentNeeds),
          ),
        )
        .groupBy(schema.needs.category);
      const categoryCountMap = new Map(categoryRows.map((r) => [r.category, r.n]));
      const suspensionFetched = await db
        .select()
        .from(schema.suspensions)
        .where(
          and(
            sql`suspensions.rowid <= ${snapshots.suspensions}`,
            cursors.suspensions
              ? or(
                  gt(schema.suspensions.createdAt, new Date(Number(cursors.suspensions.key[0] ?? 0))),
                  and(
                    eq(schema.suspensions.createdAt, new Date(Number(cursors.suspensions.key[0] ?? 0))),
                    gt(schema.suspensions.identityKey, String(cursors.suspensions.key[1] ?? "")),
                  ),
                )
              : undefined,
          ),
        )
        .orderBy(asc(schema.suspensions.createdAt), asc(schema.suspensions.identityKey))
        .limit(51);
      const suspensionRows = suspensionFetched.slice(0, 50);
      const logFetched = await db
        .select()
        .from(schema.moderationLog)
        .where(
          and(
            lte(schema.moderationLog.id, snapshots.moderationLog),
            cursors.moderationLog ? lt(schema.moderationLog.id, Number(cursors.moderationLog.key[0] ?? 0)) : undefined,
          ),
        )
        .orderBy(desc(schema.moderationLog.id))
        .limit(31);
      const logRows = logFetched.slice(0, 30);
      const holdFetched = await db
        .select()
        .from(schema.moderationHolds)
        .where(
          and(
            eq(schema.moderationHolds.status, "pending"),
            lte(schema.moderationHolds.id, snapshots.riskQueue),
            cursors.riskQueue
              ? or(
                  gt(schema.moderationHolds.createdAt, new Date(Number(cursors.riskQueue.key[0] ?? 0))),
                  and(
                    eq(schema.moderationHolds.createdAt, new Date(Number(cursors.riskQueue.key[0] ?? 0))),
                    gt(schema.moderationHolds.id, Number(cursors.riskQueue.key[1] ?? 0)),
                  ),
                )
              : undefined,
          ),
        )
        .orderBy(asc(schema.moderationHolds.createdAt), asc(schema.moderationHolds.id))
        .limit(51);
      const holdRows = holdFetched.slice(0, 50);
      const riskQueue: {
        hold: typeof schema.moderationHolds.$inferSelect;
        title: string;
        needId: number | null;
        contentHeld: boolean;
      }[] = [];
      {
        const needIds = holdRows.filter((h) => h.targetType === "need" && h.targetId).map((h) => h.targetId as number);
        const commentIds = holdRows.filter((h) => h.targetType === "comment" && h.targetId).map((h) => h.targetId as number);
        const proposalIds = holdRows.filter((h) => h.targetType === "proposal" && h.targetId).map((h) => h.targetId as number);
        const [needTargets, commentTargets, proposalTargets] = await Promise.all([
          needIds.length
            ? db.select().from(schema.needs).where(inArray(schema.needs.id, needIds))
            : Promise.resolve([] as NeedRow[]),
          commentIds.length
            ? db.select().from(schema.comments).where(inArray(schema.comments.id, commentIds))
            : Promise.resolve([] as (typeof schema.comments.$inferSelect)[]),
          proposalIds.length
            ? db.select().from(schema.proposals).where(inArray(schema.proposals.id, proposalIds))
            : Promise.resolve([] as ProposalRow[]),
        ]);
        const needById = new Map(needTargets.map((r) => [r.id, r]));
        const commentById = new Map(commentTargets.map((r) => [r.id, r]));
        const proposalById = new Map(proposalTargets.map((r) => [r.id, r]));
        for (const hold of holdRows) {
          let title = "";
          let needId: number | null = null;
          let contentHeld = false;
          if (hold.targetType === "need" && hold.targetId) {
            const row = needById.get(hold.targetId);
            title = row ? `NEED-${String(hold.targetId).padStart(4, "0")}: ${row.title}` : "";
            needId = hold.targetId;
            contentHeld = Boolean(row?.hidden) && (HOLD_REASONS as readonly string[]).includes(hold.reason);
          } else if (hold.targetType === "comment" && hold.targetId) {
            const row = commentById.get(hold.targetId);
            title = row ? previewText(row.content, 160) : "";
            needId = row?.needId ?? null;
            contentHeld = Boolean(row?.hidden) && (HOLD_REASONS as readonly string[]).includes(hold.reason);
          } else if (hold.targetType === "proposal" && hold.targetId) {
            const row = proposalById.get(hold.targetId);
            title = row?.title ?? "";
            needId = row?.needId ?? null;
            contentHeld = Boolean(row?.hidden) && (HOLD_REASONS as readonly string[]).includes(hold.reason);
          }
          riskQueue.push({ hold, title, needId, contentHeld });
        }
      }
      const names = await nameMap(ctx, [
        ...holdRows.map((r) => r.authorKey),
        ...reportRows.map((r) => r.reporterKey),
        ...[...targetAuthor.values()].filter(Boolean),
        ...suspensionRows.map((r) => r.identityKey),
        ...hiddenCommentRows.map((r) => r.authorKey),
        ...logRows.map((r) => r.actorKey),
      ]);
      const queueProfiles = await profileInfoMap(ctx, [
        ...holdRows.map((r) => r.authorKey),
        ...[...targetAuthor.values()].filter(Boolean),
        ...suspensionRows.map((r) => r.identityKey),
        ...logRows.filter((r) => r.targetType === "user").map((r) => r.targetId),
      ]);
      const hiddenCommentNeedRows = hiddenCommentRows.length
        ? await db
            .select({ id: schema.needs.id, title: schema.needs.title })
            .from(schema.needs)
            .where(inArray(schema.needs.id, [...new Set(hiddenCommentRows.map((r) => r.needId))]))
        : [];
      const hiddenCommentNeedTitle = new Map(hiddenCommentNeedRows.map((r) => [r.id, r.title]));
      // Duplicate candidates start from the newest 100 visible needs, then
      // the search index adds the strongest older matches for those needs.
      // Exact scoring stays bounded (at most 300 rows), but an old original
      // is no longer invisible merely because 100 newer needs arrived.
      const recentDuplicateRows = await db
        .select()
        .from(schema.needs)
        .where(
          and(
            eq(schema.needs.hidden, 0),
            isNull(schema.needs.withdrawnAt),
            lte(schema.needs.id, snapshots.recentNeeds),
          ),
        )
        .orderBy(desc(schema.needs.id))
        .limit(100);
      await ensureNeedSearchIndex(ctx);
      const recentDuplicateIds = recentDuplicateRows.map((n) => n.id);
      const olderDuplicateIds =
        recentDuplicateIds.length === 0
          ? []
          : (
              await db.all<{ needId: number }>(sql`
                WITH recent_terms AS (
                  SELECT stem, max(similar_weight) AS weight
                  FROM need_search_terms
                  WHERE need_id IN (${sql.join(recentDuplicateIds.map((id) => sql`${id}`), sql`, `)})
                    AND similar_weight > 0
                  GROUP BY stem
                ),
                stem_df AS (
                  SELECT t.stem AS stem, count(DISTINCT t.need_id) AS df
                  FROM need_search_terms t
                  JOIN recent_terms r ON r.stem = t.stem
                  WHERE t.similar_weight > 0
                  GROUP BY t.stem
                  HAVING count(DISTINCT t.need_id) <= 500
                )
                SELECT b.need_id AS needId,
                       sum(r.weight * b.similar_weight / d.df) AS overlap
                FROM recent_terms r
                JOIN stem_df d ON d.stem = r.stem
                JOIN need_search_terms b ON b.stem = r.stem
                JOIN needs n ON n.id = b.need_id
                WHERE b.similar_weight > 0
                  AND n.hidden = 0
                  AND n.withdrawn_at IS NULL
                  AND n.id <= ${snapshots.recentNeeds}
                GROUP BY b.need_id
                ORDER BY overlap DESC, b.need_id DESC
                LIMIT 200
              `)
            ).map((row) => row.needId);
      const duplicateIdSet = new Set(recentDuplicateIds);
      const extraDuplicateIds = olderDuplicateIds.filter((id) => !duplicateIdSet.has(id)).slice(0, 200);
      const extraDuplicateRows =
        extraDuplicateIds.length === 0
          ? []
          : await db
              .select()
              .from(schema.needs)
              .where(
                and(
                  inArray(schema.needs.id, extraDuplicateIds),
                  eq(schema.needs.hidden, 0),
                  isNull(schema.needs.withdrawnAt),
                ),
              );
      const duplicateRows = [...recentDuplicateRows, ...extraDuplicateRows];
      const duplicateWeights = duplicateRows.map((n) => draftTokenWeights(n));
      const duplicateDocFreq = new Map<string, number>();
      for (const map of duplicateWeights)
        for (const key of map.keys()) duplicateDocFreq.set(key, (duplicateDocFreq.get(key) ?? 0) + 1);
      const duplicateIdf = (key: string) =>
        Math.log(1 + duplicateRows.length / (1 + (duplicateDocFreq.get(key) ?? 0)));
      const duplicateNorms = duplicateWeights.map((map) =>
        Math.sqrt([...map.entries()].reduce((sum, [k, w]) => sum + (w * duplicateIdf(k)) ** 2, 0)),
      );
      type DuplicateCandidate = { need: NeedRow; similarity: number; sharedTerms: string[] };
      const duplicateCandidates = new Map<number, DuplicateCandidate[]>();
      const duplicateBaseOrder = duplicateRows
        .map((row, index) => ({ row, index }))
        .sort((a, b) => a.row.id - b.row.id);
      for (const { index: i } of duplicateBaseOrder) {
        if (duplicateCandidates.size >= 5) break;
        const base = duplicateRows[i];
        const baseWeights = duplicateWeights[i];
        if (!base || base.duplicateOfId !== null || !baseWeights || (duplicateNorms[i] ?? 0) === 0) continue;
        const matches: DuplicateCandidate[] = [];
        for (let j = 0; j < duplicateRows.length; j++) {
          const other = duplicateRows[j];
          const otherWeights = duplicateWeights[j];
          if (!other || !otherWeights || other.id <= base.id || other.duplicateOfId === base.id) continue;
          let dot = 0;
          const shared: { term: string; strength: number }[] = [];
          for (const [key, w] of baseWeights) {
            const ow = otherWeights.get(key);
            if (ow) {
              const strength = w * ow * duplicateIdf(key) ** 2;
              dot += strength;
              shared.push({ term: key, strength });
            }
          }
          const similarity =
            (duplicateNorms[j] ?? 0) === 0 ? 0 : dot / ((duplicateNorms[i] ?? 1) * (duplicateNorms[j] ?? 1));
          if (similarity < SIMILARITY_THRESHOLD || shared.length < 2) continue;
          shared.sort((a, b) => b.strength - a.strength);
          const originalByStem = new Map<string, string>();
          for (const text of [other.title, other.description, base.title, base.description])
            for (const w of contentTokens(text)) if (!originalByStem.has(stem(w))) originalByStem.set(stem(w), w);
          matches.push({
            need: other,
            similarity,
            sharedTerms: shared.slice(0, 6).map((entry) => originalByStem.get(entry.term) ?? entry.term),
          });
        }
        if (matches.length > 0)
          duplicateCandidates.set(
            base.id,
            matches.sort((a, b) => b.similarity - a.similarity || b.need.id - a.need.id).slice(0, 5),
          );
      }
      const duplicateInvolved = new Map<number, NeedRow>();
      for (const [baseId, matches] of duplicateCandidates) {
        const base = duplicateRows.find((n) => n.id === baseId);
        if (base) duplicateInvolved.set(base.id, base);
        for (const match of matches) duplicateInvolved.set(match.need.id, match.need);
      }
      const duplicateSummaries = await summarizeNeeds(ctx, [...duplicateInvolved.values()]);
      const duplicateSummaryById = new Map(duplicateSummaries.map((summary) => [summary.id, summary]));
      const duplicateGroups: { need: z.infer<typeof needSummary>; similar: z.infer<typeof similarNeedSummary>[] }[] = [];
      for (const [baseId, matches] of duplicateCandidates) {
        const summary = duplicateSummaryById.get(baseId);
        if (!summary) continue;
        duplicateGroups.push({
          need: summary,
          similar: matches.flatMap((match) => {
            const matchSummary = duplicateSummaryById.get(match.need.id);
            if (!matchSummary) return [];
            const sameCategory = matchSummary.category === summary.category;
            return [
              {
                ...matchSummary,
                similarity: Math.round(match.similarity * 100),
                sharedTerms: match.sharedTerms,
                reason:
                  `Shares key terms: ${match.sharedTerms.join(", ")}.` +
                  (sameCategory ? ` Same category: ${matchSummary.category}.` : ""),
              },
            ];
          }),
        });
      }
      const countOf = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
      const [
        reportsCount, riskCount, pendingCount, unverifiedCount, hiddenNeedsCount,
        withdrawnNeedsCount, hiddenProposalsCount, hiddenCommentsCount, featuredCount, recentCount,
        suspensionsCount, moderationLogCount,
      ] = await Promise.all([
        countOf(db.select({ n: count() }).from(schema.reports).where(and(eq(schema.reports.status, "open"), lte(schema.reports.id, snapshots.reports)))),
        countOf(db.select({ n: count() }).from(schema.moderationHolds).where(and(eq(schema.moderationHolds.status, "pending"), lte(schema.moderationHolds.id, snapshots.riskQueue)))),
        countOf(
          db
            .select({ n: count() })
            .from(schema.proposals)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(
              and(
                eq(schema.proposals.hidden, 0),
                inArray(schema.proposals.status, ["submitted", "under_review"]),
                isNull(schema.needs.withdrawnAt),
                lte(schema.proposals.id, snapshots.pendingProposals),
              ),
            ),
        ),
        countOf(
          db
            .select({ n: count() })
            .from(schema.proposals)
            .innerJoin(schema.needs, eq(schema.needs.id, schema.proposals.needId))
            .where(
              and(
                eq(schema.proposals.hidden, 0),
                eq(schema.proposals.status, "completed"),
                eq(schema.proposals.verified, 0),
                isNull(schema.needs.withdrawnAt),
                lte(schema.proposals.id, snapshots.unverifiedCompletions),
              ),
            ),
        ),
        countOf(db.select({ n: count() }).from(schema.needs).where(and(eq(schema.needs.hidden, 1), isNull(schema.needs.withdrawnAt), lte(schema.needs.id, snapshots.hiddenNeeds)))),
        countOf(db.select({ n: count() }).from(schema.needs).where(and(isNotNull(schema.needs.withdrawnAt), lte(schema.needs.id, snapshots.withdrawnNeeds)))),
        countOf(db.select({ n: count() }).from(schema.proposals).where(and(eq(schema.proposals.hidden, 1), lte(schema.proposals.id, snapshots.hiddenProposals)))),
        countOf(db.select({ n: count() }).from(schema.comments).where(and(eq(schema.comments.hidden, 1), isNull(schema.comments.deletedAt), lte(schema.comments.id, snapshots.hiddenComments)))),
        countOf(
          db
            .select({ n: count() })
            .from(schema.needs)
            .where(and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt), eq(schema.needs.featured, 1), lte(schema.needs.id, snapshots.featuredNeeds))),
        ),
        countOf(
          db
            .select({ n: count() })
            .from(schema.needs)
            .where(and(eq(schema.needs.hidden, 0), isNull(schema.needs.withdrawnAt), lte(schema.needs.id, snapshots.recentNeeds))),
        ),
        countOf(db.select({ n: count() }).from(schema.suspensions).where(sql`suspensions.rowid <= ${snapshots.suspensions}`)),
        countOf(db.select({ n: count() }).from(schema.moderationLog).where(lte(schema.moderationLog.id, snapshots.moderationLog))),
      ]);
      return {
        isOwner: true,
        riskQueue: riskQueue.map(({ hold, title, needId, contentHeld }) => ({
          id: hold.id,
          targetType: hold.targetType,
          targetId: hold.targetId,
          needId,
          reason: hold.reason,
          detail: hold.detail,
          title,
          authorKey: hold.authorKey,
          authorName: displayName(names, hold.authorKey, me),
          authorPublicId: queueProfiles.get(hold.authorKey)?.publicId ?? null,
          contentHeld,
          createdAt: safeIso(hold.createdAt),
        })),
        reports: reportRows.map((r) => ({
          id: r.id,
          targetType: r.targetType,
          targetId: r.targetId,
          reason: r.reason,
          details: r.details,
          reporterName: displayName(names, r.reporterKey, me),
          targetAuthorKey: targetAuthor.get(r.id) ?? "",
          targetAuthorName: (() => {
            const key = targetAuthor.get(r.id);
            return key ? displayName(names, key, me) : "Unknown";
          })(),
          targetAuthorPublicId: queueProfiles.get(targetAuthor.get(r.id) ?? "")?.publicId ?? null,
          needId: targetNeed.get(r.id) ?? null,
          status: r.status,
          createdAt: safeIso(r.createdAt),
        })),
        pendingProposals: await summarizeProposals(ctx, pending, true),
        unverifiedCompletions: await summarizeProposals(ctx, unverified, true),
        hiddenNeeds: await summarizeNeeds(ctx, hiddenNeedRows),
        withdrawnNeeds: await summarizeNeeds(ctx, withdrawnNeedRows),
        hiddenProposals: await summarizeProposals(ctx, hiddenProposalRows, true, true),
        hiddenComments: hiddenCommentRows.map((r) => ({
          id: r.id,
          needId: r.needId,
          needCode: `NEED-${String(r.needId).padStart(4, "0")}`,
          needTitle: hiddenCommentNeedTitle.get(r.needId) ?? "",
          authorName: displayName(names, r.authorKey, me),
          content: r.content,
          createdAt: safeIso(r.createdAt),
        })),
        featuredNeeds: await summarizeNeeds(ctx, featuredRows),
        recentNeeds: await summarizeNeeds(ctx, recentRows),
        categoryCounts: CATEGORIES.map((category) => ({ category, count: categoryCountMap.get(category) ?? 0 })),
        duplicateGroups,
        suspensions: suspensionRows.map((r) => ({
          identityKey: r.identityKey,
          displayName: displayName(names, r.identityKey, me),
          publicId: queueProfiles.get(r.identityKey)?.publicId ?? null,
          reason: r.reason,
          createdAt: safeIso(r.createdAt),
        })),
        moderationLog: logRows.map((r) => ({
          id: r.id,
          action: r.action,
          targetType: r.targetType,
          // A user target is shown by public handle, never identity key.
          targetId: r.targetType === "user" ? (queueProfiles.get(r.targetId)?.publicId ?? "") : r.targetId,
          details: r.details,
          actorName: displayName(names, r.actorKey, me),
          createdAt: safeIso(r.createdAt),
        })),
        queueCounts: {
          reports: reportsCount,
          riskQueue: riskCount,
          pendingProposals: pendingCount,
          unverifiedCompletions: unverifiedCount,
          hiddenNeeds: hiddenNeedsCount,
          withdrawnNeeds: withdrawnNeedsCount,
          hiddenProposals: hiddenProposalsCount,
          hiddenComments: hiddenCommentsCount,
          featuredNeeds: featuredCount,
          recentNeeds: recentCount,
          suspensions: suspensionsCount,
          moderationLog: moderationLogCount,
        },
        queueHasMore: {
          reports: reportFetched.length > 50,
          riskQueue: holdFetched.length > 50,
          pendingProposals: pendingFetched.length > 20,
          unverifiedCompletions: unverifiedFetched.length > 20,
          hiddenNeeds: hiddenNeedFetched.length > 20,
          withdrawnNeeds: withdrawnNeedFetched.length > 20,
          hiddenProposals: hiddenProposalFetched.length > 20,
          hiddenComments: hiddenCommentFetched.length > 20,
          featuredNeeds: featuredFetched.length > 20,
          recentNeeds: recentFetched.length > 20,
          suspensions: suspensionFetched.length > 50,
          moderationLog: logFetched.length > 30,
        },
        queueCursors: {
          reports: reportRows.length
            ? nextCursor(cursorScope(["admin", "reports"]), (cursors.reports?.page ?? 1), snapshots.reports, cursors.reports?.asOf ?? Date.now(), [reportRows[reportRows.length - 1]?.createdAt.getTime() ?? 0, reportRows[reportRows.length - 1]?.id ?? 0], reportFetched.length > 50)
            : null,
          riskQueue: holdRows.length
            ? nextCursor(cursorScope(["admin", "riskQueue"]), (cursors.riskQueue?.page ?? 1), snapshots.riskQueue, cursors.riskQueue?.asOf ?? Date.now(), [holdRows[holdRows.length - 1]?.createdAt.getTime() ?? 0, holdRows[holdRows.length - 1]?.id ?? 0], holdFetched.length > 50)
            : null,
          pendingProposals: pending.length
            ? nextCursor(cursorScope(["admin", "pendingProposals"]), (cursors.pendingProposals?.page ?? 1), snapshots.pendingProposals, cursors.pendingProposals?.asOf ?? Date.now(), [pending[pending.length - 1]?.createdAt.getTime() ?? 0, pending[pending.length - 1]?.id ?? 0], pendingFetched.length > 20)
            : null,
          unverifiedCompletions: unverified.length
            ? nextCursor(cursorScope(["admin", "unverifiedCompletions"]), (cursors.unverifiedCompletions?.page ?? 1), snapshots.unverifiedCompletions, cursors.unverifiedCompletions?.asOf ?? Date.now(), [unverified[unverified.length - 1]?.createdAt.getTime() ?? 0, unverified[unverified.length - 1]?.id ?? 0], unverifiedFetched.length > 20)
            : null,
          hiddenNeeds: hiddenNeedRows.length
            ? nextCursor(cursorScope(["admin", "hiddenNeeds"]), (cursors.hiddenNeeds?.page ?? 1), snapshots.hiddenNeeds, cursors.hiddenNeeds?.asOf ?? Date.now(), [hiddenNeedRows[hiddenNeedRows.length - 1]?.id ?? 0], hiddenNeedFetched.length > 20)
            : null,
          withdrawnNeeds: withdrawnNeedRows.length
            ? nextCursor(cursorScope(["admin", "withdrawnNeeds"]), (cursors.withdrawnNeeds?.page ?? 1), snapshots.withdrawnNeeds, cursors.withdrawnNeeds?.asOf ?? Date.now(), [withdrawnNeedRows[withdrawnNeedRows.length - 1]?.withdrawnAt?.getTime() ?? 0, withdrawnNeedRows[withdrawnNeedRows.length - 1]?.id ?? 0], withdrawnNeedFetched.length > 20)
            : null,
          hiddenProposals: hiddenProposalRows.length
            ? nextCursor(cursorScope(["admin", "hiddenProposals"]), (cursors.hiddenProposals?.page ?? 1), snapshots.hiddenProposals, cursors.hiddenProposals?.asOf ?? Date.now(), [hiddenProposalRows[hiddenProposalRows.length - 1]?.id ?? 0], hiddenProposalFetched.length > 20)
            : null,
          hiddenComments: hiddenCommentRows.length
            ? nextCursor(cursorScope(["admin", "hiddenComments"]), (cursors.hiddenComments?.page ?? 1), snapshots.hiddenComments, cursors.hiddenComments?.asOf ?? Date.now(), [hiddenCommentRows[hiddenCommentRows.length - 1]?.id ?? 0], hiddenCommentFetched.length > 20)
            : null,
          featuredNeeds: featuredRows.length
            ? nextCursor(cursorScope(["admin", "featuredNeeds"]), (cursors.featuredNeeds?.page ?? 1), snapshots.featuredNeeds, cursors.featuredNeeds?.asOf ?? Date.now(), [featuredRows[featuredRows.length - 1]?.id ?? 0], featuredFetched.length > 20)
            : null,
          recentNeeds: recentRows.length
            ? nextCursor(cursorScope(["admin", "recentNeeds"]), (cursors.recentNeeds?.page ?? 1), snapshots.recentNeeds, cursors.recentNeeds?.asOf ?? Date.now(), [recentRows[recentRows.length - 1]?.id ?? 0], recentFetched.length > 20)
            : null,
          suspensions: suspensionRows.length
            ? nextCursor(cursorScope(["admin", "suspensions"]), (cursors.suspensions?.page ?? 1), snapshots.suspensions, cursors.suspensions?.asOf ?? Date.now(), [suspensionRows[suspensionRows.length - 1]?.createdAt.getTime() ?? 0, suspensionRows[suspensionRows.length - 1]?.identityKey ?? ""], suspensionFetched.length > 50)
            : null,
          moderationLog: logRows.length
            ? nextCursor(cursorScope(["admin", "moderationLog"]), (cursors.moderationLog?.page ?? 1), snapshots.moderationLog, cursors.moderationLog?.asOf ?? Date.now(), [logRows[logRows.length - 1]?.id ?? 0], logFetched.length > 30)
            : null,
        },
      };
    },
  }),

  adminAction: defineAction({
    description: "Owner-only moderation: hide or restore content, feature or mark duplicates, manage categories, suspend users, resolve reports and verify completions. Every action is logged.",
    request: z.object({
      kind: z.enum([
        "hide_need",
        "restore_need",
        "resolve_report",
        "verify_proposal",
        "hide_comment",
        "restore_comment",
        "hide_proposal",
        "restore_proposal",
        "feature_need",
        "unfeature_need",
        "mark_duplicate",
        "unmark_duplicate",
        "set_category",
        "suspend_user",
        "lift_suspension",
        "approve_hold",
        "hide_hold",
      ]),
      id: z.number().int().min(0).default(0),
      relatedId: z.number().int().min(0).default(0),
      targetKey: z.string().max(200).default(""),
      category: z.enum(CATEGORIES).optional(),
      reason: z.string().trim().max(300).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const me = await requireActive(ctx);
      if (!me.isOwner) throw new Error("Moderation is restricted to the platform owner.");
      checkSafeText(args.reason);
      const db = ctx.db<typeof schema>();
      const needTimeline = async (needId: number, type: string, description: string, proposalId: number | null = null) => {
        const [need] = await db.select({ id: schema.needs.id }).from(schema.needs).where(eq(schema.needs.id, needId)).limit(1);
        if (need) await addTimeline(ctx, needId, proposalId, type, description, me.key);
      };
      if (args.kind === "hide_need" || args.kind === "restore_need") {
        const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.id)).limit(1);
        if (!need) throw new Error("This need does not exist.");
        const desiredHidden = args.kind === "hide_need" ? 1 : 0;
        const pendingHold = await pendingHoldFor(ctx, "need", args.id);
        if (need.hidden === desiredHidden && !pendingHold) return { ok: true };
        if (need.hidden !== desiredHidden) {
          const updated = await db
            .update(schema.needs)
            .set(
              desiredHidden
                ? { hidden: 1, featured: 0, updatedAt: new Date() }
                : { hidden: 0, updatedAt: new Date() },
            )
            .where(and(eq(schema.needs.id, args.id), eq(schema.needs.hidden, need.hidden)))
            .returning({ id: schema.needs.id });
          if (updated.length === 0)
            throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
          await needTimeline(
            args.id,
            args.kind === "hide_need" ? "moderation_hidden" : "moderation_restored",
            args.kind === "hide_need" ? "Need hidden by moderation." : "Need restored by moderation.",
          );
        }
        await resolvePendingHolds(
          ctx,
          "need",
          args.id,
          args.kind === "hide_need" ? "hidden" : "approved",
          me.key,
        );
        await logModeration(ctx, args.kind, "need", args.id, "", me.key);
      } else if (args.kind === "feature_need" || args.kind === "unfeature_need") {
        const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.id)).limit(1);
        if (!need || need.hidden || need.withdrawnAt) throw new Error("Only a visible need can be featured.");
        if (args.kind === "feature_need" && need.duplicateOfId !== null)
          throw new Error("A need marked as a duplicate cannot be featured. Remove the duplicate mark first.");
        const desiredFeatured = args.kind === "feature_need" ? 1 : 0;
        if (need.featured === desiredFeatured) return { ok: true };
        const updated = await db
          .update(schema.needs)
          .set({ featured: desiredFeatured, updatedAt: new Date() })
          .where(and(eq(schema.needs.id, args.id), eq(schema.needs.featured, need.featured)))
          .returning({ id: schema.needs.id });
        if (updated.length === 0) throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
        await needTimeline(
          args.id,
          args.kind === "feature_need" ? "need_featured" : "need_unfeatured",
          args.kind === "feature_need" ? "Featured by moderation." : "Removed from featured by moderation.",
        );
        await logModeration(ctx, args.kind, "need", args.id, need.title, me.key);
      } else if (args.kind === "mark_duplicate" || args.kind === "unmark_duplicate") {
        const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.id)).limit(1);
        if (!need) throw new Error("This need does not exist.");
        if (need.withdrawnAt) throw new Error("A withdrawn need is a closed record and cannot be marked.");
        if (args.kind === "mark_duplicate") {
          if (!args.relatedId || args.relatedId === args.id)
            throw new Error("Choose the original need this duplicates.");
          const [original] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.relatedId)).limit(1);
          if (!original || original.hidden || original.withdrawnAt)
            throw new Error("The original need does not exist, is hidden, or was withdrawn.");
          if (original.duplicateOfId !== null)
            throw new Error("That original is itself marked as a duplicate. Choose its original need instead.");
          const [pointingHere] = await db
            .select({ n: count() })
            .from(schema.needs)
            .where(eq(schema.needs.duplicateOfId, args.id));
          if ((pointingHere?.n ?? 0) > 0)
            throw new Error("Other needs are marked as duplicates of this one. Remove or repoint those marks first.");
          if (need.duplicateOfId === args.relatedId) return { ok: true };
          const marked = await db
            .update(schema.needs)
            .set({ duplicateOfId: args.relatedId, featured: 0, updatedAt: nextUpdatedAt(need.updatedAt) })
            .where(
              and(
                eq(schema.needs.id, args.id),
                need.duplicateOfId === null
                  ? isNull(schema.needs.duplicateOfId)
                  : eq(schema.needs.duplicateOfId, need.duplicateOfId),
              ),
            )
            .returning({ id: schema.needs.id });
          if (marked.length === 0)
            throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
          await needTimeline(
            args.id,
            "marked_duplicate",
            `Marked as a duplicate of NEED-${String(args.relatedId).padStart(4, "0")} by moderation. Support the original so interest is not split.`,
          );
          await logModeration(ctx, args.kind, "need", args.id, `duplicate of ${args.relatedId}`, me.key);
        } else {
          if (need.duplicateOfId === null) return { ok: true };
          const unmarked = await db
            .update(schema.needs)
            .set({ duplicateOfId: null, updatedAt: nextUpdatedAt(need.updatedAt) })
            .where(and(eq(schema.needs.id, args.id), eq(schema.needs.duplicateOfId, need.duplicateOfId)))
            .returning({ id: schema.needs.id });
          if (unmarked.length === 0)
            throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
          await needTimeline(args.id, "duplicate_mark_removed", "Duplicate mark removed by moderation.");
          await logModeration(ctx, args.kind, "need", args.id, "", me.key);
        }
      } else if (args.kind === "set_category") {
        if (!args.category) throw new Error("Choose a category.");
        const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, args.id)).limit(1);
        if (!need) throw new Error("This need does not exist.");
        if (need.withdrawnAt) throw new Error("A withdrawn need is a closed record; its category cannot change.");
        if (need.category === args.category) return { ok: true };
        const recategorized = await db
          .update(schema.needs)
          .set({ category: args.category, updatedAt: nextUpdatedAt(need.updatedAt) })
          .where(and(eq(schema.needs.id, args.id), eq(schema.needs.category, need.category)))
          .returning({ id: schema.needs.id });
        if (recategorized.length === 0)
          throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
        const [freshNeed] = await db.select().from(schema.needs).where(eq(schema.needs.id, need.id)).limit(1);
        if (freshNeed) await indexNeed(ctx, freshNeed);
        await needTimeline(args.id, "category_changed", `Category changed from ${need.category} to ${args.category} by moderation.`);
        await logModeration(ctx, args.kind, "need", args.id, `${need.category} -> ${args.category}`, me.key);
        if (freshNeed) await notifyMatchedTestersForNeed(ctx, freshNeed, me.key);
      } else if (args.kind === "hide_proposal" || args.kind === "restore_proposal") {
        const [proposal] = await db.select().from(schema.proposals).where(eq(schema.proposals.id, args.id)).limit(1);
        if (!proposal) throw new Error("This proposal does not exist.");
        const desiredHidden = args.kind === "hide_proposal" ? 1 : 0;
        const pendingHold = await pendingHoldFor(ctx, "proposal", args.id);
        if (proposal.hidden === desiredHidden && !pendingHold) return { ok: true };
        if (proposal.hidden === desiredHidden && pendingHold && args.kind === "hide_proposal")
          await needTimeline(proposal.needId, "proposal_hidden", "A proposal was hidden by moderation.", proposal.id);
        if (proposal.hidden !== desiredHidden) {
          const updated = await db
            .update(schema.proposals)
            .set({ hidden: desiredHidden, updatedAt: new Date() })
            .where(and(eq(schema.proposals.id, args.id), eq(schema.proposals.hidden, proposal.hidden)))
            .returning({ id: schema.proposals.id });
          if (updated.length === 0)
            throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
          await recomputeNeedStatus(ctx, proposal.needId);
          // A held proposal restored from the hidden queue is publishing
          // for the first time, exactly as through approve_hold: one alert,
          // and its submitted event (written at submission since Step 40,
          // or backfilled here for older held rows) always reads before
          // the restored event, never after it.
          let firstPublication = false;
          if (args.kind === "restore_proposal") {
            const [submittedEvent] = await db
              .select({ id: schema.timelineEvents.id })
              .from(schema.timelineEvents)
              .where(
                and(
                  eq(schema.timelineEvents.proposalId, proposal.id),
                  eq(schema.timelineEvents.eventType, "proposal_submitted"),
                ),
              )
              .limit(1);
            if (!submittedEvent) {
              await addTimeline(
                ctx,
                proposal.needId,
                proposal.id,
                "proposal_submitted",
                `Build proposal submitted: ${proposal.title}`,
                proposal.builderKey,
                proposal.demoUrl ?? proposal.repoUrl,
              );
              firstPublication = true;
            }
            if (pendingHold) firstPublication = true;
          }
          await needTimeline(
            proposal.needId,
            args.kind === "hide_proposal" ? "proposal_hidden" : "proposal_restored",
            args.kind === "hide_proposal"
              ? `Proposal "${proposal.title}" hidden by moderation.`
              : `Proposal "${proposal.title}" restored by moderation.`,
            proposal.id,
          );
          if (firstPublication)
            await notifyNeedActivity(ctx, {
              needId: proposal.needId,
              proposalId: proposal.id,
              type: "proposal",
              sourceId: proposal.id,
              dedupeKey: `proposal:${proposal.id}`,
              actorKey: proposal.builderKey,
              body: `Build proposal submitted: ${proposal.title}`,
            });
        }
        await resolvePendingHolds(
          ctx,
          "proposal",
          args.id,
          args.kind === "hide_proposal" ? "hidden" : "approved",
          me.key,
        );
        await logModeration(ctx, args.kind, "proposal", args.id, proposal.title, me.key);
      } else if (args.kind === "hide_comment") {
        const [comment] = await db.select().from(schema.comments).where(eq(schema.comments.id, args.id)).limit(1);
        if (!comment) throw new Error("This comment does not exist.");
        const pendingHold = await pendingHoldFor(ctx, "comment", args.id);
        if (comment.hidden && !pendingHold) return { ok: true };
        if (!comment.hidden) {
          await db.update(schema.comments).set({ hidden: 1 }).where(eq(schema.comments.id, args.id));
          await needTimeline(comment.needId, "comment_hidden", "A comment was hidden by moderation.");
        }
        await resolvePendingHolds(ctx, "comment", args.id, "hidden", me.key);
        await logModeration(ctx, args.kind, "comment", args.id, "", me.key);
      } else if (args.kind === "restore_comment") {
        const [comment] = await db.select().from(schema.comments).where(eq(schema.comments.id, args.id)).limit(1);
        if (!comment) throw new Error("This comment does not exist.");
        if (comment.deletedAt) throw new Error("A deleted comment cannot be restored.");
        const pendingHold = await pendingHoldFor(ctx, "comment", args.id);
        if (!comment.hidden && !pendingHold) return { ok: true };
        if (comment.hidden) {
          const restored = await db
            .update(schema.comments)
            .set({ hidden: 0 })
            .where(and(eq(schema.comments.id, args.id), eq(schema.comments.hidden, 1), isNull(schema.comments.deletedAt)))
            .returning({ id: schema.comments.id });
          if (restored.length === 0)
            throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
          // A held comment restored from the queue was never public, so
          // it leaves no restored trace; only a comment moderation hid
          // after publication reads hidden then restored (Step 40).
          if (!pendingHold)
            await needTimeline(comment.needId, "comment_restored", "A comment was restored by moderation.");
          await notifyNeedActivity(ctx, {
            needId: comment.needId,
            proposalId: null,
            type: "comment",
            sourceId: comment.id,
            dedupeKey: `comment:${comment.id}`,
            actorKey: comment.authorKey,
            body: comment.content,
          });
        }
        await resolvePendingHolds(ctx, "comment", args.id, "approved", me.key);
        await logModeration(ctx, args.kind, "comment", args.id, "", me.key);
      } else if (args.kind === "approve_hold" || args.kind === "hide_hold") {
        const [hold] = await db
          .select()
          .from(schema.moderationHolds)
          .where(eq(schema.moderationHolds.id, args.id))
          .limit(1);
        if (!hold || hold.status !== "pending")
          throw new Error("This risk queue item was already decided.");
        const approve = args.kind === "approve_hold";
        const isFlag = (FLAG_REASONS as readonly string[]).includes(hold.reason);
        if (approve && isFlag) {
          // A flag holds nothing back, so approving it only dismisses the
          // flag. Content, including moderation-hidden content, is
          // untouched and any real hold stays for its own decision.
          const dismissed = await db
            .update(schema.moderationHolds)
            .set({ status: "dismissed", resolvedAt: new Date(), resolvedBy: me.key })
            .where(and(eq(schema.moderationHolds.id, hold.id), eq(schema.moderationHolds.status, "pending")))
            .returning({ id: schema.moderationHolds.id });
          if (dismissed.length === 0) throw new Error("This risk queue item was already decided.");
        } else if (hold.targetType === "account") {
          if (!approve)
            throw new Error("An account flag holds no content to hide. Approve it to dismiss, or suspend the account.");
          const dismissed = await db
            .update(schema.moderationHolds)
            .set({ status: "dismissed", resolvedAt: new Date(), resolvedBy: me.key })
            .where(and(eq(schema.moderationHolds.id, hold.id), eq(schema.moderationHolds.status, "pending")))
            .returning({ id: schema.moderationHolds.id });
          if (dismissed.length === 0) throw new Error("This risk queue item was already decided.");
        } else if (hold.targetType === "need" && hold.targetId) {
          const [need] = await db.select().from(schema.needs).where(eq(schema.needs.id, hold.targetId)).limit(1);
          if (!need) throw new Error("This need does not exist.");
          if (approve && need.withdrawnAt) {
            const dismissed = await resolvePendingHolds(ctx, "need", hold.targetId, "dismissed", me.key, HOLD_REASONS);
            if (dismissed === 0) throw new Error("This risk queue item was already decided.");
            await logModeration(ctx, args.kind, hold.targetType, hold.targetId ?? hold.id, hold.reason, me.key);
            ctx.invalidateQueries();
            return { ok: true };
          }
          await db
            .update(schema.needs)
            .set(
              approve
                ? { hidden: 0, updatedAt: new Date() }
                : { hidden: 1, featured: 0, updatedAt: new Date() },
            )
            .where(eq(schema.needs.id, hold.targetId));
          const resolvedHolds = await resolvePendingHolds(ctx, "need", hold.targetId, approve ? "approved" : "hidden", me.key, approve ? HOLD_REASONS : undefined);
          if (resolvedHolds === 0) throw new Error("This risk queue item was already decided.");
          if (!approve || need.hidden)
            await needTimeline(
              hold.targetId,
              approve ? "review_approved" : "moderation_hidden",
              approve
                ? "Held for owner review, then approved and published."
                : "Need hidden by moderation.",
            );
        } else if (hold.targetType === "comment" && hold.targetId) {
          const [comment] = await db
            .select()
            .from(schema.comments)
            .where(eq(schema.comments.id, hold.targetId))
            .limit(1);
          if (!comment) throw new Error("This comment does not exist.");
          if (approve && comment.deletedAt) {
            const dismissed = await resolvePendingHolds(ctx, "comment", hold.targetId, "dismissed", me.key, HOLD_REASONS);
            if (dismissed === 0) throw new Error("This risk queue item was already decided.");
            await logModeration(ctx, args.kind, hold.targetType, hold.targetId ?? hold.id, hold.reason, me.key);
            ctx.invalidateQueries();
            return { ok: true };
          }
          await db
            .update(schema.comments)
            .set({ hidden: approve ? 0 : 1 })
            .where(eq(schema.comments.id, hold.targetId));
          const resolvedHolds = await resolvePendingHolds(ctx, "comment", hold.targetId, approve ? "approved" : "hidden", me.key, approve ? HOLD_REASONS : undefined);
          if (resolvedHolds === 0) throw new Error("This risk queue item was already decided.");
          if (approve && comment.hidden && !comment.deletedAt)
            await notifyNeedActivity(ctx, {
              needId: comment.needId,
              proposalId: null,
              type: "comment",
              sourceId: comment.id,
              dedupeKey: `comment:${comment.id}`,
              actorKey: comment.authorKey,
              body: comment.content,
            });
          // Hiding a held comment leaves no public history trace: it was
          // never public, and comment events carry no target to filter by.
          else if (!approve && !comment.hidden)
            await needTimeline(comment.needId, "comment_hidden", "A comment was hidden by moderation.");
        } else if (hold.targetType === "proposal" && hold.targetId) {
          const [proposal] = await db
            .select()
            .from(schema.proposals)
            .where(eq(schema.proposals.id, hold.targetId))
            .limit(1);
          if (!proposal) throw new Error("This proposal does not exist.");
          const wasHeld = proposal.hidden === 1;
          await db
            .update(schema.proposals)
            .set({ hidden: approve ? 0 : 1, updatedAt: new Date() })
            .where(eq(schema.proposals.id, hold.targetId));
          const resolvedHolds = await resolvePendingHolds(ctx, "proposal", hold.targetId, approve ? "approved" : "hidden", me.key, approve ? HOLD_REASONS : undefined);
          if (resolvedHolds === 0) throw new Error("This risk queue item was already decided.");
          await recomputeNeedStatus(ctx, proposal.needId);
          if (approve && wasHeld) {
            const [submittedEvent] = await db
              .select({ id: schema.timelineEvents.id })
              .from(schema.timelineEvents)
              .where(
                and(
                  eq(schema.timelineEvents.proposalId, proposal.id),
                  eq(schema.timelineEvents.eventType, "proposal_submitted"),
                ),
              )
              .limit(1);
            if (!submittedEvent)
              await addTimeline(
                ctx,
                proposal.needId,
                proposal.id,
                "proposal_submitted",
                `Build proposal submitted: ${proposal.title}`,
                proposal.builderKey,
                proposal.demoUrl ?? proposal.repoUrl,
              );
            await needTimeline(
              proposal.needId,
              "review_approved",
              "Held for owner review, then approved and published.",
              proposal.id,
            );
            await notifyNeedActivity(ctx, {
              needId: proposal.needId,
              proposalId: proposal.id,
              type: "proposal",
              sourceId: proposal.id,
              dedupeKey: `proposal:${proposal.id}`,
              actorKey: proposal.builderKey,
              body: `Build proposal submitted: ${proposal.title}`,
            });
          } else if (!approve) {
            await needTimeline(
              proposal.needId,
              "proposal_hidden",
              "A proposal was hidden by moderation.",
              proposal.id,
            );
          }
        }
        await logModeration(ctx, args.kind, hold.targetType, hold.targetId ?? hold.id, hold.reason, me.key);
      } else if (args.kind === "resolve_report") {
        const [report] = await db.select().from(schema.reports).where(eq(schema.reports.id, args.id)).limit(1);
        if (!report) throw new Error("This report does not exist.");
        if (report.status === "resolved") return { ok: true };
        const updated = await db
          .update(schema.reports)
          .set({ status: "resolved" })
          .where(and(eq(schema.reports.id, args.id), eq(schema.reports.status, "open")))
          .returning({ id: schema.reports.id });
        if (updated.length === 0) return { ok: true };
        await logModeration(ctx, args.kind, "report", args.id, "", me.key);
      } else if (args.kind === "suspend_user") {
        const key = args.targetKey.trim();
        if (!key || key === "anonymous") throw new Error("No account identified for suspension.");
        if (key === me.key) throw new Error("The platform owner cannot suspend their own account.");
        const [existing] = await db.select().from(schema.suspensions).where(eq(schema.suspensions.identityKey, key)).limit(1);
        if (existing) throw new Error("This account is already suspended.");
        try {
          await db.insert(schema.suspensions).values({ identityKey: key, reason: args.reason, suspendedBy: me.key });
        } catch (error) {
          if (isUniqueConflict(error)) throw new Error("This account is already suspended.");
          throw error;
        }
        await logModeration(ctx, args.kind, "user", key, args.reason, me.key);
      } else if (args.kind === "lift_suspension") {
        const key = args.targetKey.trim();
        if (!key) throw new Error("No account identified.");
        const lifted = await db
          .delete(schema.suspensions)
          .where(eq(schema.suspensions.identityKey, key))
          .returning({ identityKey: schema.suspensions.identityKey });
        if (lifted.length === 0) return { ok: true };
        await logModeration(ctx, args.kind, "user", key, "", me.key);
      } else {
        const [proposal] = await db.select().from(schema.proposals).where(eq(schema.proposals.id, args.id)).limit(1);
        if (!proposal) throw new Error("This proposal does not exist.");
        const [proposalNeed] = await db
          .select({ withdrawnAt: schema.needs.withdrawnAt })
          .from(schema.needs)
          .where(eq(schema.needs.id, proposal.needId))
          .limit(1);
        const verifiedDemoUrl = safeStoredUrl(proposal.demoUrl);
        if (proposal.status !== "completed" || !verifiedDemoUrl || proposal.hidden || proposalNeed?.withdrawnAt)
          throw new Error("Only a visible completed proposal with a working demo link can be verified.");
        if (proposal.verified) return { ok: true };
        const verified = await db
          .update(schema.proposals)
          .set({ verified: 1, updatedAt: new Date() })
          .where(
            and(
              eq(schema.proposals.id, args.id),
              eq(schema.proposals.verified, 0),
              eq(schema.proposals.status, "completed"),
              eq(schema.proposals.demoUrl, verifiedDemoUrl),
              eq(schema.proposals.updatedAt, proposal.updatedAt),
              eq(schema.proposals.hidden, 0),
            ),
          )
          .returning({ id: schema.proposals.id });
        if (verified.length === 0) {
          const [current] = await db
            .select({ verified: schema.proposals.verified, demoUrl: schema.proposals.demoUrl })
            .from(schema.proposals)
            .where(eq(schema.proposals.id, args.id))
            .limit(1);
          if (current?.verified && current.demoUrl === proposal.demoUrl) return { ok: true };
          throw new Error("This record changed while you were working. Refresh and try again so you do not overwrite the newer change.");
        }
        await addTimeline(ctx, proposal.needId, proposal.id, "completion_verified", "Completion evidence verified by moderation.", me.key, verifiedDemoUrl);
        await logModeration(ctx, args.kind, "proposal", args.id, proposal.title, me.key);
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getOwnerAnalytics: defineAction({
    description:
      "Owner-only analytics counted from real records: totals and last 7 and 30 day activity, category, status and proposal-state breakdowns, need-to-completed conversion, stale needs, closing-soon testing and moderation queue health. Non-owners and anonymous visitors are refused on the server.",
    request: z.object({}),
    response: analyticsResponse,
    async handler(ctx): Promise<AnalyticsResult> {
      const me = identity(ctx);
      if (!me.isOwner) throw new Error("Owner analytics is restricted to the platform owner.");
      return ownerAnalytics(ctx);
    },
  }),

  getOwnerDailyBrief: defineAction({
    description:
      "Owner-only daily brief counted from real records in priority order: anti-spam holds, risk flags, open reports, pending proposals, testing closing within 7 days, stale needs without proposals, and new members and activity in the last 24 hours, each with its exact count, oldest waiting age and next record, plus a daily checklist and the last completed JSON backup export from the moderation log. Non-owners and anonymous visitors are refused on the server and receive nothing private.",
    request: z.object({}),
    response: dailyBriefResponse,
    async handler(ctx): Promise<DailyBriefResult> {
      const me = identity(ctx);
      if (!me.isOwner) throw new Error("The owner daily brief is restricted to the platform owner.");
      return ownerDailyBrief(ctx, me);
    },
  }),

  exportOwnerData: defineAction({
    description:
      "Owner-only, rate-limited snapshot export in server-held continuation parts: a JSON backup or a CSV table for needs, proposals, feedback or history, with exact snapshot totals and a next cursor until complete. Forged or edited continuations are refused, and records changing during the export refuse it plainly instead of producing a mixed file. Account identity keys, secrets, blob keys and private notification content are excluded. The JSON backup includes the owner manual link checks and the merged download carries a SHA-256 checksum manifest. Restore is manual; there is no automatic restore.",
    request: z.object({
      format: z.enum(["json", "csv_needs", "csv_proposals", "csv_feedback", "csv_history"]),
      cursor: z.string().max(20000).default(""),
      pageSize: z.number().int().min(1).max(5000).default(1000),
    }),
    response: exportResponse,
    async handler(ctx, args): Promise<ExportResult> {
      const me = identity(ctx);
      if (!me.isOwner) throw new Error("Data export is restricted to the platform owner.");
      const reservationId = await checkRateEvent(
        ctx,
        args.cursor ? "owner_export_continue" : "owner_export",
        me.key,
      );
      try {
        const result = await ownerExport(ctx, args.format, args.cursor, args.pageSize, me.key);
        await logModeration(
          ctx,
          "owner_export",
          "export",
          args.format,
          `${result.complete ? "complete" : "part"} ` +
            result.rowCounts.map((r) => `${r.table}:${r.rows}`).join(", "),
          me.key,
        );
        return result;
      } catch (error) {
        await releaseRateReservation(ctx, reservationId);
        throw error;
      }
    },
  }),

  exportMyData: defineAction({
    description:
      "Signed-in member snapshot export of only their own records as JSON in server-held continuation parts: profile, needs, proposals, comments, supports, follows, feedback, progress, testing requests, milestones, reports they filed and their own notifications, with exact snapshot totals and a next cursor until complete. Forged continuations and another member's continuation are refused, and records changing during the export refuse it plainly. Rate limited; anonymous visitors are refused.",
    request: z.object({
      cursor: z.string().max(20000).default(""),
      pageSize: z.number().int().min(1).max(5000).default(1000),
    }),
    response: exportResponse,
    async handler(ctx, args): Promise<ExportResult> {
      const me = requireIdentity(ctx);
      const reservationId = await checkRateEvent(
        ctx,
        args.cursor ? "member_export_continue" : "member_export",
        me.key,
      );
      try {
        return await memberExport(ctx, me.key, args.cursor, args.pageSize);
      } catch (error) {
        await releaseRateReservation(ctx, reservationId);
        throw error;
      }
    },
  }),
  getOwnerLinkHealth: defineAction({
    description:
      "Owner-only list of every member-supplied external link in real records (need references, proposal demos and repositories, progress and timeline evidence, testing demos), each with its real host, where it appears, occurrence count and the last manual owner check, or an honest not-checked state. The server never fetches member URLs, so liveness is unknown until the owner opens a link and marks it. Non-owners and anonymous visitors are refused on the server.",
    request: z.object({}),
    response: linkHealthResponse,
    async handler(ctx): Promise<LinkHealthResult> {
      const me = identity(ctx);
      if (!me.isOwner) throw new Error("The owner link list is restricted to the platform owner.");
      return ownerLinkHealth(ctx);
    },
  }),

  setOwnerLinkCheck: defineAction({
    description:
      "Owner-only manual link check: after opening a member link themselves, the owner marks it opened OK, dead or suspicious with the current time. Only URLs that actually appear in member records can be marked, the server never fetches the URL, and the mark is recorded in the moderation log. Non-owners are refused on the server.",
    request: z.object({
      url: z.string().trim().min(1).max(500),
      status: z.enum(["opened_ok", "dead", "suspicious"]),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const me = identity(ctx);
      if (!me.isOwner) throw new Error("The owner link list is restricted to the platform owner.");
      const byUrl = await collectMemberLinks(ctx);
      if (!byUrl.has(args.url))
        throw new Error("That link does not appear in any member record, so it cannot be marked.");
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.linkChecks)
        .values({ url: args.url, status: args.status, checkedBy: me.key, checkedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.linkChecks.url,
          set: { status: args.status, checkedBy: me.key, checkedAt: new Date() },
        });
      let host = args.url;
      try {
        host = new URL(args.url).hostname.toLowerCase();
      } catch {
        // Keep the raw spelling in the log; nothing is fetched either way.
      }
      await logModeration(ctx, "link_check", "link", host, args.status === "opened_ok" ? "opened OK" : args.status, me.key);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getLinkStatuses: defineAction({
    description:
      "Returns the owner's manual check mark (opened OK, dead or suspicious) for up to 50 member link URLs, or null where the owner has not checked that link, so every member link in the interface can show the mark beside it instead of claiming not checked after the owner has marked it. Only the status is returned, never who checked or when, and the server never fetches the URLs.",
    request: z.object({
      urls: z.array(z.string().trim().min(1).max(500)).min(1).max(50),
    }),
    response: z.object({
      items: z.array(
        z.object({
          url: z.string(),
          status: z.enum(["opened_ok", "dead", "suspicious"]).nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const unique = [...new Set(args.urls)];
      const rows = await ctx
        .db<typeof schema>()
        .select({ url: schema.linkChecks.url, status: schema.linkChecks.status })
        .from(schema.linkChecks)
        .where(inArray(schema.linkChecks.url, unique));
      const byUrl = new Map(rows.map((row) => [row.url, row.status]));
      return { items: unique.map((url) => ({ url, status: byUrl.get(url) ?? null })) };
    },
  }),

  getLaunchLink: defineAction({
    description:
      "Returns the real public launch link the owner entered after enabling public sharing, or null while none is entered, whether the viewer is the platform owner, whether the owner confirmed public sharing is enabled, and the launch readiness gate, which is ready only when both the link is present and sharing is confirmed. Invite copy uses this link when present and keeps its marked placeholder while it is absent.",
    request: z.object({}),
    response: z.object({
      url: z.string().nullable(),
      viewerIsOwner: z.boolean(),
      sharingConfirmed: z.boolean(),
      launchReady: z.boolean(),
    }),
    async handler(ctx) {
      const me = identity(ctx);
      const rows = await ctx.db<typeof schema>().select().from(schema.platformSettings);
      const url = safeStoredUrl(rows.find((r) => r.key === "launch_link")?.value ?? null);
      const sharingConfirmed = rows.some((r) => r.key === "sharing_confirmed" && r.value === "1");
      // Step 63 launch gate: never ready while sharing is unconfirmed
      // (off, as far as anyone inside can prove) or the link is absent.
      return { url, viewerIsOwner: me.isOwner, sharingConfirmed, launchReady: Boolean(url) && sharingConfirmed };
    },
  }),

  setLaunchLink: defineAction({
    description:
      "Owner-only: records the real public launch link after public sharing is enabled, so launch and share-card invite copy carries the true address instead of a marked placeholder. An empty value clears it. The link must be a public https address; the change enters the moderation log. Non-owners are refused on the server.",
    request: z.object({
      url: z.string().trim().max(500).default(""),
      sharingConfirmed: z.boolean().optional(),
    }),
    response: z.object({
      url: z.string().nullable(),
      sharingConfirmed: z.boolean(),
      launchReady: z.boolean(),
    }),
    async handler(ctx, args) {
      const me = identity(ctx);
      if (!me.isOwner) throw new Error("Only the platform owner can set the public launch link.");
      const db = ctx.db<typeof schema>();
      if (!args.url) {
        // Clearing the link also clears the sharing confirmation, so the
        // gate can never stay ready on a stale confirmation alone.
        await db.delete(schema.platformSettings).where(eq(schema.platformSettings.key, "launch_link"));
        await db.delete(schema.platformSettings).where(eq(schema.platformSettings.key, "sharing_confirmed"));
        await logModeration(ctx, "launch_link", "platform", "launch_link", "cleared", me.key);
        ctx.invalidateQueries();
        return { url: null, sharingConfirmed: false, launchReady: false };
      }
      const raw = cleanUrl(args.url, "Public launch link");
      if (!raw || !raw.startsWith("https://"))
        throw new Error("Public launch link must start with https://");
      // Invite copy appends the record fragment, so a fragment on the
      // entered address itself would collide; store the bare address.
      const parsed = new URL(raw);
      parsed.hash = "";
      const cleaned = parsed.toString();
      await db
        .insert(schema.platformSettings)
        .values({ key: "launch_link", value: cleaned, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: schema.platformSettings.key,
          set: { value: cleaned, updatedAt: new Date() },
        });
      let sharingConfirmed = false;
      if (args.sharingConfirmed === true) {
        await db
          .insert(schema.platformSettings)
          .values({ key: "sharing_confirmed", value: "1", updatedAt: new Date() })
          .onConflictDoUpdate({ target: schema.platformSettings.key, set: { value: "1", updatedAt: new Date() } });
        sharingConfirmed = true;
      } else if (args.sharingConfirmed === false) {
        await db.delete(schema.platformSettings).where(eq(schema.platformSettings.key, "sharing_confirmed"));
      } else {
        const [row] = await db
          .select()
          .from(schema.platformSettings)
          .where(eq(schema.platformSettings.key, "sharing_confirmed"))
          .limit(1);
        sharingConfirmed = row?.value === "1";
      }
      await logModeration(ctx, "launch_link", "platform", "launch_link", new URL(cleaned).hostname.toLowerCase(), me.key);
      ctx.invalidateQueries();
      return { url: cleaned, sharingConfirmed, launchReady: sharingConfirmed };
    },
  }),

} satisfies ActionsModule;
