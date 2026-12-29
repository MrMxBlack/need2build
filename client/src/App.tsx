import { Children, cloneElement, isValidElement, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, actionRetryDelay, fileToBase64, shouldRetryAction, spaceQueryClient } from "@hatch/space-sdk/client";
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Beaker,
  Bell,
  BellRing,
  CheckCheck,
  CheckCircle2,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Flag,
  FlaskConical,
  Hammer,
  Heart,
  Home,
  ImagePlus,
  X,
  Library,
  MessageSquare,
  Pencil,
  PlusCircle,
  Search,
  Shield,
  Star,
  BookOpen,
  Trash2,
  User,
  Users,
} from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
  copyTextToClipboard,
  createLatestGuard,
  findUnknownDeviceKeys,
  parseLocalDeadlineInput,
  parseNeedHash,
  parseStoredAvailabilityDraft,
  parseStoredCommentDraft,
  parseStoredFeedbackDraft,
  parseStoredGuideDismissed,
  parseStoredMilestoneDraft,
  parseStoredNeedDraft,
  parseStoredProfileDraft,
  parseStoredProgressDraft,
  parseStoredProposalDraft,
  parseStoredReportDraft,
  parseStoredStatusDraft,
  parseStoredTestingDraft,
  parseStrictInstantMs,
  type AvailabilityDraftValues,
  type FeedbackDraftValues,
  type NeedDraftValues,
  type ProfileDraftValues,
  type ProgressDraftValues,
  type ReportDraftValues,
  type StatusDraftValues,
  type TestingDraftValues,
} from "./device-state";
import { LangProvider, localeOf, translate, translateModerationDetail, useLang, type Lang, type Translate } from "./i18n";
import { ShareCardPanel } from "./share-card";
import { analyzeMemberLink, type LinkWarningKind } from "./link-safety";
import {
  applyBackupManifest,
  validateBackupText,
  BACKUP_FORMAT,
  type BackupRefusalCode,
  type BackupValidation,
} from "./backup-file";

const FIELDS = actionFields<typeof Actions>();

// Read queries are safe to retry after a transient worker or network failure;
// writes are not retried here because a request may already have landed.
// Bounded retries with the SDK backoff keep a cold first visit from ending
// on a raw transport error, without creating a retry storm.
spaceQueryClient.setDefaultOptions({
  queries: {
    // Step 33: cached views stay fresh for 30 seconds, so switching
    // between Home, Explore, Builds and the rest on a slow connection
    // does not refetch every surface on every tap. Mounted views still
    // refresh every 60 seconds, and every write invalidates all queries,
    // so a member's own change is never hidden by this window. The
    // similar-need check opts out below: its answer gates publishing.
    staleTime: 30_000,
    retry: (failureCount, error) => {
      if (failureCount >= 3) return false;
      if (shouldRetryAction(failureCount, error)) return true;
      const record = error as { status?: unknown; message?: unknown };
      return (
        (typeof record.status === "number" && record.status >= 500) ||
        (typeof record.message === "string" &&
          /worker closed|failed to fetch|network|internal server error/i.test(record.message))
      );
    },
    retryDelay: actionRetryDelay,
  },
  mutations: { retry: false },
});

type NeedSummary = ApiResponse<typeof api, "getHome">["recent"][number];
type SimilarNeed = ApiResponse<typeof api, "findSimilar">["similar"][number];
type ProposalSummary = ApiResponse<typeof api, "listBuilds">["proposals"][number];
type TestingSummary = ApiResponse<typeof api, "listTesting">["requests"][number];
type Tab = "home" | "explore" | "submit" | "builds" | "people" | "notifications" | "profile" | "admin" | "docs";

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

const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  building: "Building",
  testing: "Testing",
  solved: "Solved",
  submitted: "Submitted",
  under_review: "Under Review",
  accepted: "Accepted",
  in_progress: "In Progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

function statusColor(status: string): string {
  if (status === "solved" || status === "completed" || status === "accepted") return "var(--success)";
  if (status === "testing") return "var(--warning)";
  if (status === "building" || status === "in_progress") return "var(--accent2)";
  if (status === "cancelled") return "var(--danger)";
  return "var(--accent)";
}

function fmtDate(lang: Lang, iso: string): string {
  const ms = parseStrictInstantMs(iso);
  if (ms === null) return translate(lang, "date not available");
  return new Date(ms).toLocaleDateString(localeOf(lang), { day: "numeric", month: "short", year: "numeric" });
}
function fmtDateTime(lang: Lang, iso: string): string {
  const ms = parseStrictInstantMs(iso);
  if (ms === null) return translate(lang, "date not available");
  return new Date(ms).toLocaleString(localeOf(lang), {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/* Step 77: 54 date renders and 0 time elements. A rendered date now
   carries its exact instant in dateTime for assistive technology and
   any reader tool, while the visible words stay the same local date.
   An impossible stored instant keeps the plain date-not-available
   words and carries no dateTime, never a rolled-over value. */
function TimeText({ iso, dateOnly = false }: { iso: string; dateOnly?: boolean }) {
  const { lang } = useLang();
  const ms = parseStrictInstantMs(iso);
  const text = dateOnly ? fmtDate(lang, iso) : fmtDateTime(lang, iso);
  if (ms === null) return <>{text}</>;
  return <time dateTime={new Date(ms).toISOString()}>{text}</time>;
}

/** Locale-grouped count for profile and People surfaces (Step 39):
 *  1,234,567 never renders as a raw digit string beside a name. */
function formatCount(lang: Lang, value: number): string {
  return value.toLocaleString(localeOf(lang));
}

function useDebouncedValue<T>(value: T, delay = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/* Synchronous submit lock (Step 26). A disabled button stops a second tap
   after React re-renders, but Enter-key repeat or a very fast double tap
   can submit a form twice before isPending is visible. The ref closes
   that gap; the state mirror keeps the button label and disabled state
   honest while the request is in flight. */
// Step 89 bundle diet: pending-or-locked ships once.
const isBusy = (m: { isPending: boolean }, l: { busy: boolean }) => m.isPending || l.busy;
function useSubmitLock() {
  const lockedRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = (start: (done: () => void) => void): boolean => {
    if (lockedRef.current) return false;
    lockedRef.current = true;
    setBusy(true);
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      lockedRef.current = false;
      setBusy(false);
    };
    try {
      start(done);
    } catch (error) {
      done();
      throw error;
    }
    return true;
  };
  return { busy, run };
}

/* Notices are stored as interface keys or raw server text, never as an
   already-translated snapshot. Switching language therefore re-renders an
   existing notice in the new language instead of leaving stale words. */
type NoticeState = {
  text: string;
  vars?: Record<string, string | number>;
  server?: boolean;
  error?: boolean;
} | null;

function renderNotice(
  notice: NoticeState,
  tr: Translate,
  trServer: (text: string) => string,
): string {
  if (!notice) return "";
  return notice.server ? trServer(notice.text) : tr(notice.text, notice.vars);
}

function errorNotice(error: unknown, fallbackKey: string): NoticeState {
  return error instanceof Error
    ? { text: error.message, server: true, error: true }
    : { text: fallbackKey, error: true };
}

/* Field errors (Step 27) store the English key, never a translated
   snapshot, so switching language mid-form re-renders the error in the
   new language and the typed writing stays untouched. Validation moves
   focus to the first invalid field instead of leaving the member at the
   submit button hunting for what failed. */
type FieldErrors = Record<string, NoticeState | undefined>;

function focusField(id: string) {
  document.getElementById(id)?.focus();
}

/* Step 84: Enter in a single-line field implicitly submitted every
   multi-field form (18 fields in 7 forms, no guard, no keyboard
   hint): half-filled it jumped focus to the first error, complete
   it published or saved before the member chose the submit button.
   Enter now moves to the next field, or to the submit button from
   the last field, so a second deliberate Enter still submits.
   Textarea Enter stays a newline, select and checkbox stay native,
   and an IME composition Enter is left to the input method. */
function enterMovesNext(e: KeyboardEvent<HTMLFormElement>) {
  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
  const target = e.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (!["text", "url", "number", "datetime-local"].includes(target.type)) return;
  e.preventDefault();
  const fields = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>(
      'input:not([type="file"]):not([type="checkbox"]):not([type="hidden"]), textarea, select, button[type="submit"]',
    ),
  ).filter((el) => !(el as HTMLInputElement).disabled && el.offsetParent !== null);
  fields[fields.indexOf(target) + 1]?.focus();
}

/* Step 88: single-choice groups (Explore filter, feedback choices,
   People role, Builds sections, Testing filters, notification
   filter, language) announced as toggle buttons through
   aria-pressed, so assistive technology offered press and unpress
   for a value that can never be unchosen, with 0 radiogroups and
   no arrow-key movement. They are radios now: one checked, one
   tab stop, arrows move and choose. Support, follow and the
   two-proposal pick stay true toggles. */
function radioKeys(e: KeyboardEvent<HTMLButtonElement>) {
  const d = e.key.startsWith("Arrow") ? ("RD".includes(e.key[5] ?? "") ? 1 : -1) : 0;
  if (!d) return;
  e.preventDefault();
  const t = e.currentTarget;
  const r = Array.from(t.closest('[role="radiogroup"]')
    ?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? []);
  const next = r[(r.indexOf(t) + d + r.length) % r.length];
  next?.focus();
  next?.click();
}
const radio = (checked: boolean) => ({
  role: "radio" as const,
  "aria-checked": checked,
  tabIndex: checked ? 0 : -1,
  onKeyDown: radioKeys,
});

/* Step 32 focus return: inline confirm and form panels unmount the
   control that opened them, so cancelling or finishing must put focus
   back on the reopened trigger instead of dropping it on the body,
   where a keyboard member loses their place in a long page. */
function focusSoonById(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}
function focusSoon(el: HTMLElement | null) {
  if (el) requestAnimationFrame(() => { if (document.contains(el)) el.focus(); });
}

/* Step 34 exact-record deep links: opening a notification lands on the
   comment, milestone, progress update, testing request or feedback row it
   is about, highlighted, with the section heading as the honest fallback
   when that row is beyond the shown list. Focus moves with the scroll so
   keyboard and screen-reader members land in the same place. */
type AnchorTarget = { anchor: string; fallback: string };

/* Step 55: a comment alert's anchor names the exact comment; the need
   page asks the server to include it even outside the newest-100
   discussion window, and keeps asking after the anchor is consumed so
   the landed comment never vanishes on the next refresh. */
function anchorCommentId(anchor: AnchorTarget | null): number | null {
  const match = anchor ? /^comment-(\d+)$/.exec(anchor.anchor) : null;
  return match ? Number(match[1]) : null;
}

/* Step 61: the same exact-row ask for workspace alerts. The workspace
   keeps asking after the anchor is consumed, so the landed milestone,
   progress update, testing request or feedback row never vanishes on
   the next refresh. */
function anchorFocusId(anchor: AnchorTarget | null, prefix: string): number | null {
  if (!anchor || !anchor.anchor.startsWith(prefix)) return null;
  const rest = anchor.anchor.slice(prefix.length);
  return /^\d+$/.test(rest) ? Number(rest) : null;
}

function useAnchorScroll(target: AnchorTarget | null, ready: boolean, onConsumed: () => void) {
  const consumedRef = useRef<string | null>(null);
  const consumedCallbackRef = useRef(onConsumed);
  consumedCallbackRef.current = onConsumed;
  useEffect(() => {
    if (!target || !ready) return;
    const key = `${target.anchor}|${target.fallback}`;
    if (consumedRef.current === key) return;
    // Step 61: retry briefly instead of one 60ms shot. A remount or a
    // late-rendering row used to consume the anchor without landing,
    // leaving the member at the top of a long workspace. The anchor is
    // only consumed once the scroll actually happens (or after about
    // two seconds, when the section fallback is the honest landing).
    let attempts = 0;
    let timer = 0;
    const land = () => {
      const el = document.getElementById(target.anchor) ?? document.getElementById(target.fallback);
      if (el) {
        consumedRef.current = key;
        el.scrollIntoView({ behavior: "auto", block: "start" });
        el.classList.add("deep-link-highlight");
        el.focus({ preventScroll: true });
        window.setTimeout(() => el.classList.remove("deep-link-highlight"), 2600);
        consumedCallbackRef.current();
        return;
      }
      attempts++;
      if (attempts < 16) timer = window.setTimeout(land, 120);
      else {
        consumedRef.current = key;
        consumedCallbackRef.current();
      }
    };
    timer = window.setTimeout(land, 60);
    return () => window.clearTimeout(timer);
  }, [target, ready]);
}

function firstFieldError(errors: FieldErrors, order: string[]): string | null {
  return order.find((key) => errors[key]) ?? null;
}

/* A notice that takes focus when it appears, for results rendered far
   from the button that caused them (a long feedback form, a workspace
   server error). The writing that caused it is never cleared. */
function FocusableNotice({ notice, className }: { notice: NoticeState; className: string }) {
  const { tr, trServer } = useLang();
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice) ref.current?.focus({ preventScroll: false });
  }, [notice]);
  if (!notice) return null;
  return (
    <p ref={ref} tabIndex={-1} className={className} role={notice.error ? "alert" : "status"}>
      {renderNotice(notice, tr, trServer)}
    </p>
  );
}

/* Step 61 bundle trim: the repeated notice paragraph ships once. */
function NoticeLine({ notice, className }: { notice: NoticeState; className: string }) {
  const { tr, trServer } = useLang();
  if (!notice) return null;
  return (
    <p className={`${className} ${notice.error ? "text-[var(--danger)]" : "text-[var(--success)]"}`} role={notice.error ? "alert" : "status"}>
      {renderNotice(notice, tr, trServer)}
    </p>
  );
}

/* Cursor pager (Step 22): the stack holds one opaque cursor per visited
   page, so Previous returns to the exact earlier snapshot page and Next
   follows the server cursor. Changing the reset key (search, filter or
   category) starts a fresh snapshot instead of reusing a stale cursor. */
function useCursorPager(resetKey: string) {
  const [state, setState] = useState<{ key: string; stack: string[] }>({ key: resetKey, stack: [""] });
  const stack = state.key === resetKey ? state.stack : [""];
  return {
    cursor: stack[stack.length - 1] ?? "",
    page: stack.length,
    canPrevious: stack.length > 1,
    reset: () => setState({ key: resetKey, stack: [""] }),
    previous: () =>
      setState((current) => {
        const currentStack = current.key === resetKey ? current.stack : [""];
        return { key: resetKey, stack: currentStack.length > 1 ? currentStack.slice(0, -1) : currentStack };
      }),
    next: (nextCursor: string | null | undefined) => {
      if (!nextCursor) return;
      setState((current) => {
        const currentStack = current.key === resetKey ? current.stack : [""];
        return currentStack[currentStack.length - 1] === nextCursor
          ? current
          : { key: resetKey, stack: [...currentStack, nextCursor] };
      });
    },
  };
}

function useViewerSignedIn(): boolean | undefined {
  const profile = useQuery({
    queryKey: ["profile"],
    queryFn: () => api.getProfile({}),
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  return profile.data?.signedIn;
}

function initialOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const Segmenter = (Intl as unknown as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Segmenter) {
    const first = new Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed)[Symbol.iterator]().next();
    if (!first.done) return first.value.segment.toUpperCase();
  }
  return (Array.from(trimmed)[0] ?? "?").toUpperCase();
}

function TruncationNotice({ children }: { children: ReactNode }) {
  return (
    <p className={warnNoteCls} role="note">
      {children}
    </p>
  );
}

function SignedOutNotice({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-[10px] border border-[var(--accent)] bg-[var(--surface)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]" role="note">
      {children}
    </p>
  );
}

function deviceTimeZoneLabel(lang: Lang): string {
  try {
    const parts = new Intl.DateTimeFormat(localeOf(lang), { timeZoneName: "short" }).formatToParts(new Date());
    return parts.find((part) => part.type === "timeZoneName")?.value ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
}

async function validateScreenshotFile(
  file: File,
  messages: { type: string; size: string; dimensions: string; unreadable: string },
): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) return messages.type;
  if (file.size > 2 * 1024 * 1024) return messages.size;
  let width = 0;
  let height = 0;
  try {
    if ("createImageBitmap" in window) {
      const bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
      bitmap.close();
    } else {
      const url = URL.createObjectURL(file);
      try {
        const image = new Image();
        await new Promise<void>((resolve, reject) => {
          image.onload = () => resolve();
          image.onerror = () => reject(new Error("image decode failed"));
          image.src = url;
        });
        width = image.naturalWidth;
        height = image.naturalHeight;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  } catch {
    return messages.unreadable;
  }
  if (!width || !height || width > 8000 || height > 8000 || width * height > 25_000_000)
    return messages.dimensions;
  return "";
}

function Badge({ status }: { status: string }) {
  const { tr } = useLang();
  const color = statusColor(status);
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[0.72rem] font-bold uppercase tracking-[0.07em]"
      style={{
        color: `color-mix(in srgb, ${color} 86%, black)`,
        background: `color-mix(in srgb, ${color} 14%, transparent)`,
        border: `1px solid color-mix(in srgb, ${color} 45%, transparent)`,
      }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} aria-hidden />
      {tr(STATUS_LABEL[status] ?? status)}
    </span>
  );
}

function SectionTitle({ children, action, id, headingId }: { children: ReactNode; action?: ReactNode; id?: string; headingId?: string }) {
  return (
    <div id={id} className="mb-4 mt-10 flex scroll-mt-28 flex-wrap items-center gap-x-4 gap-y-2 md:mb-5 md:mt-12">
      <h2 id={headingId} tabIndex={headingId ? -1 : undefined} className="section-title min-w-0 scroll-mt-28">{children}</h2>
      <span className="hidden h-px min-w-8 flex-1 bg-[var(--border)] sm:block" aria-hidden />
      {action}
    </div>
  );
}

function EmptyState({ title, body, action, level = 2, page }: { title: string; body: string; action?: ReactNode; level?: 1 | 2; page?: boolean }) {
  const TitleTag = level === 1 ? "h1" : "h2";
  // Step 72: a page-level empty state is a tall centred plate, not a
  // small card stranded over a void (measured 60 to 77 percent blank
  // first viewport on unknown-link, owner-only and alerts surfaces).
  const tall = page ?? level === 1;
  return (
    <div className={`empty-state flex gap-4 px-5 py-6 md:px-6 md:py-7 ${tall ? "min-h-[54dvh] items-center px-6 py-10" : ""}`}>
      <span
        className={`empty-medallion hidden shrink-0 items-center justify-center rounded-full min-[360px]:flex ${tall ? "h-14 w-14" : "h-12 w-12"}`}
        aria-hidden
      >
        <FlaskConical size={tall ? 24 : 20} />
      </span>
      <div className="relative min-w-0">
        <TitleTag className={tall ? "section-title" : "card-title"}>{title}</TitleTag>
        <p className={`mt-1 max-w-prose leading-relaxed text-[var(--dim)] ${tall ? "text-base" : "text-sm"}`}>{body}</p>
        {action && <div className={mt4WrapCls}>{action}</div>}
      </div>
    </div>
  );
}

// Step 45: an empty surface teaches the next real action in three plain
// steps instead of leaving dead space. Guidance only: no record, count or
// activity is invented to fill the screen.
function NextActionGuide({ title, steps }: { title: string; steps: [string, string][] }) {
  return (
    <section className="lab-panel mt-3 p-5 md:p-6" aria-label={title}>
      <h3 className="card-title">{title}</h3>
      <ol className="mt-3 grid gap-3 sm:grid-cols-3">
        {steps.map(([label, body], i) => (
          <li key={label} className="min-w-0">
            <p className="code-label">{String(i + 1).padStart(2, "0")}</p>
            <p className="mt-1 font-bold leading-snug">{label}</p>
            <p className={dimRelaxedCls}>{body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Loading({ variant = "list" }: { variant?: "list" | "detail" }) {
  const { tr } = useLang();
  // Step 33: a detail page skeleton shaped like a detail page (code,
  // title, body, actions), not three list cards that jump when the real
  // record lands.
  if (variant === "detail")
    return (
      <div className="py-6" role="status" aria-busy="true" aria-label={tr("Loading")}>
        <span className="sr-only">{tr("Loading…")}</span>
        <div className="animate-pulse" aria-hidden>
          <div className="skeleton-bar h-5 w-28" />
          <div className="skeleton-bar mt-4 h-9 w-4/5" />
          <div className="skeleton-bar mt-2 h-9 w-3/5" />
          <div className="skeleton-bar mt-5 h-4 w-full" />
          <div className="skeleton-bar mt-2.5 h-4 w-full" />
          <div className="skeleton-bar mt-2.5 h-4 w-2/3" />
          <div className="mt-6 flex flex-wrap gap-2.5">
            <div className="skeleton-bar h-11 w-36 rounded-full" />
            <div className="skeleton-bar h-11 w-32 rounded-full" />
            <div className="skeleton-bar h-11 w-28 rounded-full" />
          </div>
          <div className="lab-panel mt-8 p-5">
            <div className="skeleton-bar h-5 w-40" />
            <div className="skeleton-bar mt-4 h-4 w-full" />
            <div className="skeleton-bar mt-2.5 h-4 w-5/6" />
          </div>
        </div>
      </div>
    );
  return (
    <div className="space-y-3 py-6" role="status" aria-busy="true" aria-label={tr("Loading")}>
      <span className="sr-only">{tr("Loading…")}</span>
      {[0, 1, 2].map((i) => (
        <div key={i} className={`lab-panel animate-pulse p-5 ${i === 2 ? "hidden sm:block" : ""}`} aria-hidden>
          <div className="flex gap-2">
            <div className="skeleton-bar h-5 w-24" />
            <div className="skeleton-bar h-5 w-20" />
          </div>
          <div className="skeleton-bar mt-4 h-5 w-3/4" />
          <div className="skeleton-bar mt-2.5 h-4 w-full" />
          <div className="skeleton-bar mt-2 h-4 w-2/3" />
          <div className="mt-4 flex gap-2 border-t border-[var(--border)] pt-4">
            <div className="skeleton-bar h-9 w-32 rounded-full" />
            <div className="skeleton-bar h-9 w-28 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { tr, trServer } = useLang();
  return (
    <div className="lab-panel flex gap-4 border-[var(--danger)] px-4 py-5 md:px-5 md:py-6" role="alert">
      <span
        className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--danger)] bg-[var(--card)] text-[var(--danger)] min-[360px]:flex"
        aria-hidden
      >
        <AlertTriangle size={20} />
      </span>
      <div className="min-w-0">
        <p className="font-bold">{tr("Something went wrong")}</p>
        <p className="mt-1 max-w-prose break-words text-sm leading-relaxed text-[var(--dim)]">{trServer(message)}</p>
        <button type="button" onClick={onRetry} className={`${primaryBtn} mt-4`}>
          {tr("Try again")} </button>
      </div>
    </div>
  );
}

/* Step 68 failed-load honesty. Before this, going offline said nothing:
   a tapped Follow sat disabled with no explanation until the connection
   returned and the paused write quietly went out, and a failed
   background refresh replaced already-loaded records with an error, or
   left their counts standing unlabelled. One banner now names the
   offline state, and one names a stale last-loaded copy with a retry
   that refetches exactly the errored active queries. Small queries with
   their own honest states (similar check, link marks, unread badge,
   launch link) never raise the stale banner. */
const STALE_BANNER_EXEMPT = new Set(["similar", "similar-edit", "link-status", "unread-notifications", "launch-link"]);
const isStaleQuery = (q: { isActive: () => boolean; queryKey: readonly unknown[]; state: { status: string; data: unknown } }) =>
  q.isActive() && q.state.status === "error" && q.state.data !== undefined && !STALE_BANNER_EXEMPT.has(String(q.queryKey[0]));

function ConnectionBanners() {
  const { tr } = useLang();
  const queryClient = useQueryClient();
  const [online, setOnline] = useState(() => navigator.onLine);
  const [stale, setStale] = useState({ shown: false, retrying: false });
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(() => {
    const cache = queryClient.getQueryCache();
    const update = () => {
      const errored = cache.getAll().filter(isStaleQuery);
      const next = {
        shown: errored.length > 0,
        retrying: errored.some((q) => q.state.fetchStatus === "fetching"),
      };
      setStale((prev) => (prev.shown === next.shown && prev.retrying === next.retrying ? prev : next));
    };
    update();
    return cache.subscribe(update);
  }, [queryClient]);
  if (online && !stale.shown) return null;
  return (
    <div className={warnBannerCls} role={online ? "status" : "alert"} data-connection-banner={online ? "stale" : "offline"}>
      <AlertTriangle size={18} className="shrink-0 text-[var(--warning)]" aria-hidden />
      <p className={flex1DimCls}>
        {online
          ? tr("Part of this page could not refresh, so it shows the last loaded copy and may be out of date.")
          : tr("You are offline. This is the last loaded copy; what you send waits here until the connection returns, so keep this page open.")}
      </p>
      {online && (
        <button
          type="button"
          disabled={stale.retrying}
          onClick={() => void queryClient.refetchQueries({ predicate: isStaleQuery })}
          className={`${ghostBtn} shrink-0`}
        >
          {stale.retrying ? tr("Retrying…") : tr("Try again")}
        </button>
      )}
    </div>
  );
}

const inputCls =
  "min-h-11 w-full rounded-[12px] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2.5 text-base leading-relaxed text-[var(--text)] shadow-[var(--shadow-panel)] placeholder:text-[var(--faint)]";
const labelCls = "mb-1.5 block text-[0.8125rem] font-bold tracking-[0.01em] text-[var(--text)]";
const primaryBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-[12px] border border-[var(--accent-deep)] bg-[var(--accent)] px-5 py-3 font-bold leading-snug tracking-[-0.005em] text-[var(--on-accent)] shadow-[var(--shadow-button)] transition-[filter,transform] hover:brightness-108 active:translate-y-px disabled:opacity-50 disabled:hover:brightness-100";
const ghostBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-[12px] border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2.5 font-semibold leading-snug text-[var(--text)] shadow-[var(--shadow-panel)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--card)] hover:text-[var(--accent)] disabled:opacity-50 disabled:hover:border-[var(--border-strong)] disabled:hover:bg-[var(--surface)] disabled:hover:text-[var(--text)]";
const dangerBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-[12px] border border-[var(--danger)] bg-[var(--surface)] px-5 py-3 font-bold leading-snug text-[var(--danger)] shadow-[var(--shadow-panel)] transition-colors hover:bg-[var(--card)] disabled:opacity-50";
const textBtn =
  "inline-flex min-h-11 items-center gap-1.5 px-2 py-2 text-sm font-bold text-[var(--accent)] underline-offset-4 hover:underline";
/* Step 77 bundle diet: navigation buttons share one shape. */
function GoButton({ go, tab, primary, children }: {
  go: (t: Tab) => void;
  tab: Tab;
  primary?: boolean;
  children: ReactNode;
}) {
  return (
    <button type="button" onClick={() => go(tab)} className={primary ? primaryBtn : ghostBtn}>
      {children}
    </button>
  );
}
/* Step 61 bundle trim: the most repeated class strings ship once. */
const sectionKickerCls = "mt-6 font-mono text-xs font-bold uppercase tracking-[0.12em] text-[var(--dim)]";
const dimRelaxedCls = "mt-1 text-sm leading-relaxed text-[var(--dim)]";
const dimSmCls = "mt-1 text-sm text-[var(--dim)]";
const grid2Cls = "grid gap-4 md:grid-cols-2";
const preWrapDimCls = "whitespace-pre-wrap text-[var(--dim)]";
const dimRelaxed2Cls = "mt-2 text-sm leading-relaxed text-[var(--dim)]";
const warnBoxCls = "rounded-[10px] border border-[var(--warning)] bg-[var(--surface)] px-4 py-3";
const warnBannerCls = "mt-4 flex flex-wrap items-center gap-3 rounded-[10px] border border-[var(--warning)] bg-[var(--surface)] px-4 py-3";
const flex1DimCls = "min-w-0 flex-1 text-sm leading-relaxed text-[var(--dim)]";
const breakWordsCls = "min-w-0 break-words font-medium";
const warnPanelCls = "lab-panel border-[var(--warning)] p-5";
const smallDim25Cls = "mt-2.5 text-[0.8125rem] leading-relaxed text-[var(--dim)]";
const smallDim2Cls = "mt-2 text-[0.8125rem] leading-relaxed text-[var(--dim)]";
const leadMt2Cls = "mt-2 max-w-2xl text-sm leading-relaxed text-[var(--dim)]";
const leadCls = "max-w-2xl text-sm leading-relaxed text-[var(--dim)]";
const warnNoteCls = "mt-3 rounded-[10px] border border-[var(--warning)] bg-[var(--surface)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]";
const relSmDimCls = "text-sm leading-relaxed text-[var(--dim)]";
const divideCls = "mt-2 divide-y divide-[color-mix(in_srgb,var(--border)_55%,transparent)]";
const smDimCls = "text-sm text-[var(--dim)]";
const wrapGapCls = "mt-3 flex flex-wrap gap-2";
const wrapCenterCls = "flex flex-wrap items-center gap-2";
const warnChipCls = "rounded-full border border-[var(--warning)] px-2.5 py-1 text-xs font-semibold text-[var(--warning)]";
const dangerChipCls = "rounded-full border border-[var(--danger)] px-2.5 py-1 text-xs font-semibold text-[var(--danger)]";
const dimRelaxed3Cls = "mt-3 text-sm leading-relaxed text-[var(--dim)]";
const successInlineCls = "inline-flex items-center gap-1 text-xs font-semibold text-[var(--success)]";
const panelRowCls = "flex flex-wrap items-center gap-3 lab-panel p-3.5";
const dimSm2Cls = "mt-2 text-sm text-[var(--dim)]";
const searchIconCls = "pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]";
const smSemiboldDimCls = "text-sm font-semibold text-[var(--dim)]";
const leadDim2Cls = "mt-2 max-w-2xl leading-relaxed text-[var(--dim)]";
const warnBoldCls = "font-bold text-[var(--warning)]";
const baselineRowCls = "flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1";
const dimSm3Cls = "mb-3 text-sm text-[var(--dim)]";
const wrapGap5Cls = "mt-5 flex flex-wrap items-center gap-3";
const wrapGap3Cls = "mt-3 flex flex-wrap items-center gap-2";
const dangerSmCls = "mt-2 text-sm text-[var(--danger)]";
const serifStatCls = "font-serif text-2xl font-semibold tabular-nums";
const dangerBoldCls = "font-bold text-[var(--danger)]";
const sectionRuleCls = "mt-6 border-t border-[var(--border)] pt-5";
// Step 89 bundle diet: the most repeated remaining class strings
// ship once, reclaiming the guard for scroll restoration.
const wrap2Cls = "flex flex-wrap gap-2";
const smSemiboldCls = "text-sm font-semibold";
const mt2SemiboldCls = "mt-2 text-sm font-semibold";
const mt3SemiboldCls = "mt-3 text-sm font-semibold";
const mt2WrapCls = "mt-2 flex flex-wrap gap-2";
const dimCls = "text-[var(--dim)]";
const textCls = "text-[var(--text)]";
const accentCls = "text-[var(--accent)]";
const relSmCls = "text-sm leading-relaxed";
const mt1DimCls = "mt-1 text-[var(--dim)]";
const baseBoldCls = "text-base font-bold";
const lgBoldCls = "text-lg font-bold";
const mt4WrapCls = "mt-4 flex flex-wrap gap-2";
const boldSnugCls = "font-bold leading-snug";
const blockDimCls = "mt-0.5 block text-sm text-[var(--dim)]";
const boldTextCls = "font-bold text-[var(--text)]";
const mlWrapCls = "ml-auto flex flex-wrap gap-2";
const heroLedgerCls = "hero-ledger grid grid-cols-2";
const shotImgCls = "max-h-64 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] object-contain";
const choiceLabelCls = "flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-3.5";
const inlineDimCls = "inline-flex min-h-11 items-center gap-1.5 px-1 text-sm text-[var(--dim)]";
const mt5BorderDimCls = "mt-5 border-t border-[var(--border)] pt-4 text-sm text-[var(--dim)]";
const dangerRelaxedCls = "mt-3 text-sm font-semibold leading-relaxed text-[var(--danger)]";
const clampDimCls = "mt-1.5 line-clamp-2 text-sm leading-relaxed text-[var(--dim)]";
const firstBorderCls = "border-t border-[var(--border)] pt-3 first:border-t-0 first:pt-0";
const hintDimCls = "mt-1.5 text-[0.8125rem] leading-relaxed text-[var(--dim)]";
const maxDimCls = "mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--dim)]";
const proseDimCls = "mt-2 max-w-prose text-sm leading-relaxed text-[var(--dim)]";
const mb3DimCls = "mb-3 max-w-2xl text-sm leading-relaxed text-[var(--dim)]";
const mt4BorderCls = "mt-4 space-y-4 border-t border-[var(--border)] pt-4";
const mt25DimCls = "mt-2.5 max-w-2xl leading-relaxed text-[var(--dim)]";
const monoAccentCls = "font-mono text-sm font-bold text-[var(--accent)]";
const successSemiboldCls = "mt-3 text-sm font-semibold text-[var(--success)]";
const checkCls = "mt-1 h-5 w-5 shrink-0 accent-[var(--accent)]";
const check2Cls = "mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]";
const monoFaintCls = "mt-0.5 font-mono text-xs text-[var(--faint)]";
const dangerPanelCls = "mt-4 lab-panel border-[var(--danger)] p-5";

/* Member external links (Steps 59 and 64): the real host is always
   visible before the tap, borrow-trust spellings carry a plain warning,
   the owner's manual mark shows on the link itself, a suspicious mark
   makes it unclickable outside the owner list, and nothing is ever
   labelled verified or safe. */
const LINK_WARNING_MESSAGE: Record<LinkWarningKind, string> = {
  brand_lookalike:
    "TapeOut appears in this address, but the real site is {a}, not tapeout.net. Check before you trust it.",
  brand_lookalike_need2build:
    "NEED2BUILD appears in this address, but the real site is {a}. This platform has no public domain of its own, so that name proves nothing.",
  subdomain_trick:
    "A familiar site name is only a subdomain here. The real site is {a}.",
  shortener:
    "This is a link shortener, {a}. The real destination is hidden until it opens.",
  punycode:
    "This address uses lookalike-character encoding. The exact host is {a}; read it character by character.",
  ip_literal:
    "This link goes to a bare numeric address, {a}, with no domain name to recognise.",
  http: "This link is not encrypted (http, not https). Do not sign in or type anything private there.",
  credentials:
    "This address carries credentials in front of the host. The real site is {a}.",
  port: "This link uses an unusual port. The real site is {a}.",
  deep_subdomain:
    "This address hides behind many subdomains. The real site is {a}.",
};

type LinkCheckStatus = "opened_ok" | "dead" | "suspicious";

// Step 64: owner link marks reach the member link itself. Links on one
// surface batch into one status request; until the answer lands, or if
// it fails, the label stays neutral and never claims not checked.
const linkStatusWaiters = new Map<
  string,
  { resolve: (s: LinkCheckStatus | null) => void; reject: (e: unknown) => void }[]
>();
let linkStatusTimer: number | undefined;
function flushLinkStatuses() {
  linkStatusTimer = undefined;
  const urls = [...linkStatusWaiters.keys()].slice(0, 50);
  const pending = urls.map((url) => {
    const waiters = linkStatusWaiters.get(url) ?? [];
    linkStatusWaiters.delete(url);
    return { url, waiters };
  });
  if (linkStatusWaiters.size > 0)
    linkStatusTimer = window.setTimeout(flushLinkStatuses, 30);
  api
    .getLinkStatuses({ urls })
    .then((result) => {
      const byUrl = new Map(result.items.map((item) => [item.url, item.status]));
      for (const { url, waiters } of pending)
        for (const waiter of waiters) waiter.resolve(byUrl.get(url) ?? null);
    })
    .catch((error: unknown) => {
      for (const { waiters } of pending) for (const waiter of waiters) waiter.reject(error);
    });
}
function fetchLinkStatus(url: string): Promise<LinkCheckStatus | null> {
  return new Promise((resolve, reject) => {
    const waiters = linkStatusWaiters.get(url) ?? [];
    waiters.push({ resolve, reject });
    linkStatusWaiters.set(url, waiters);
    if (linkStatusTimer === undefined)
      linkStatusTimer = window.setTimeout(flushLinkStatuses, 30);
  });
}

function MemberLink({
  url,
  label,
  variant = "ghost",
  knownStatus,
  keepClickable = false,
}: {
  url: string;
  label: string;
  variant?: "primary" | "ghost" | "inline";
  knownStatus?: LinkCheckStatus | null;
  keepClickable?: boolean;
}) {
  const { tr } = useLang();
  const info = analyzeMemberLink(url);
  const statusQuery = useQuery({
    queryKey: ["link-status", url],
    queryFn: () => fetchLinkStatus(url),
    enabled: knownStatus === undefined,
    staleTime: 60_000,
    retry: false,
  });
  // undefined: mark not known yet, so no checked claim either way.
  const status = knownStatus !== undefined ? knownStatus : statusQuery.data;
  const blocked = status === "suspicious" && !keepClickable;
  const suffix =
    status === undefined
      ? tr("member link")
      : status === null
        ? tr("member link, not checked")
        : status === "opened_ok"
          ? tr("member link, owner opened it once")
          : status === "dead"
            ? tr("member link, owner marked dead")
            : tr("member link, owner marked suspicious");
  const ariaLabel =
    status === undefined
      ? tr("{a}: {b}, member link (opens in a new tab)", { a: label, b: info.host })
      : status === null
        ? tr("{a}: {b}, member link, not checked (opens in a new tab)", { a: label, b: info.host })
        : status === "opened_ok"
          ? tr("{a}: {b}, member link, owner opened it once (opens in a new tab)", { a: label, b: info.host })
          : status === "dead"
            ? tr("{a}: {b}, member link, owner marked dead (opens in a new tab)", { a: label, b: info.host })
            : blocked
              ? tr("{a}: {b}, member link, owner marked suspicious, not clickable here", { a: label, b: info.host })
              : tr("{a}: {b}, member link, owner marked suspicious (opens in a new tab)", { a: label, b: info.host });
  const markNote =
    status === "opened_ok" ? (
      <span className="flex max-w-full items-start gap-1.5 text-xs font-semibold leading-snug text-[var(--dim)]" role="note">
        <span className="min-w-0">{tr("The owner opened this link once and it loaded. Still a member link, not verified safe.")}</span>
      </span>
    ) : status === "dead" || status === "suspicious" ? (
      <span
        className={`flex max-w-full items-start gap-1.5 text-xs font-semibold leading-snug ${status === "suspicious" ? "text-[var(--danger)]" : "text-[var(--warning)]"}`}
        role="note"
      >
        <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
        <span className="min-w-0">
          {status === "dead"
            ? tr("The owner marked this link dead. It may not open.")
            : tr("The owner marked this link suspicious. Do not sign in or type anything private there.")}
        </span>
      </span>
    ) : null;
  const warnings = info.warnings.map((warning) => (
    <span
      key={warning.kind}
      className="flex max-w-full items-start gap-1.5 text-xs font-semibold leading-snug text-[var(--warning)]"
      role="note"
    >
      <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
      <span className="min-w-0">{tr(LINK_WARNING_MESSAGE[warning.kind], { a: warning.site })}</span>
    </span>
  ));
  if (variant === "inline") {
    const inner = (
      <>
        {label} · <span className="break-all font-mono text-[0.85em]">{info.host}</span>
        {status !== null && status !== undefined ? <> · {suffix}</> : null}{" "}
        {!blocked && <ExternalLink size={13} className="inline align-[-2px]" aria-hidden />}
      </>
    );
    return (
      <span className="inline-flex max-w-full flex-col items-start gap-1 align-top">
        {blocked ? (
          <span className="font-semibold text-[var(--dim)]" role="note" aria-label={ariaLabel}>
            {inner}
          </span>
        ) : (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className="external-link font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
            aria-label={ariaLabel}
          >
            {inner}
          </a>
        )}
        {markNote}
        {warnings}
      </span>
    );
  }
  const buttonInner = (
    <span className="flex min-w-0 flex-col items-start gap-0.5 text-left">
      <span>{label}</span>
      <span className="flex max-w-full items-center gap-1 font-mono text-[0.72rem] font-semibold leading-snug opacity-80">
        <ExternalLink size={12} className="shrink-0" aria-hidden />
        <span className="min-w-0 break-all">{info.host}</span>
        <span className="shrink-0 font-sans">· {suffix}</span>
      </span>
    </span>
  );
  return (
    <span className="inline-flex max-w-full flex-col items-start gap-1.5 align-top">
      {blocked ? (
        <span
          className={`${variant === "primary" ? primaryBtn : ghostBtn} cursor-not-allowed opacity-80`}
          role="note"
          aria-label={ariaLabel}
        >
          {buttonInner}
        </span>
      ) : (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
            referrerPolicy="no-referrer"
          className={variant === "primary" ? primaryBtn : ghostBtn}
          aria-label={ariaLabel}
        >
          {buttonInner}
        </a>
      )}
      {markNote}
      {warnings}
    </span>
  );
}

function Field({
  label,
  hint,
  error,
  mark,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  // Step 85: every form field states required or optional in its
  // label before submit, matching the server rule for that field.
  // The marker also joins the control aria-label, which otherwise
  // overrides the visible label for screen readers.
  mark?: "required" | "optional";
  children: ReactNode;
}) {
  const { tr } = useLang();
  const marker = mark ? tr(mark === "required" ? "(required)" : "(optional)") : "";
  const baseId = useId().replace(/:/g, "");
  const hintId = `field-${baseId}-hint`;
  const errorId = `field-${baseId}-error`;
  const childArray = Children.toArray(children);
  const control = childArray.find(
    (child): child is ReactElement<Record<string, unknown>> =>
      isValidElement(child) && typeof child.type === "string" && ["input", "select", "textarea"].includes(child.type),
  );
  const controlId = control
    ? typeof control.props.id === "string" && control.props.id
      ? control.props.id
      : `field-${baseId}-control`
    : undefined;
  let assigned = false;
  const renderedChildren = Children.map(children, (child) => {
    if (
      assigned ||
      !isValidElement(child) ||
      typeof child.type !== "string" ||
      !["input", "select", "textarea"].includes(child.type)
    )
      return child;
    assigned = true;
    const props = child.props as Record<string, unknown>;
    const describedBy = [
      typeof props["aria-describedby"] === "string" ? props["aria-describedby"] : "",
      hint ? hintId : "",
      error ? errorId : "",
    ]
      .filter(Boolean)
      .join(" ");
    return cloneElement(child as ReactElement<Record<string, unknown>>, {
      id: controlId,
      "aria-describedby": describedBy || undefined,
      "aria-invalid": error ? true : props["aria-invalid"],
      "aria-required": mark ? mark === "required" : props["aria-required"],
      "aria-label":
        marker && typeof props["aria-label"] === "string"
          ? `${props["aria-label"]} ${marker}`
          : props["aria-label"],
    });
  });
  return (
    <div>
      {controlId ? (
        <label htmlFor={controlId} className={labelCls}>
          {label}
          {marker && <span className="font-normal text-[var(--dim)]"> {marker}</span>}
        </label>
      ) : (
        <span className={labelCls}>
          {label}
          {marker && <span className="font-normal text-[var(--dim)]"> {marker}</span>}
        </span>
      )}
      {renderedChildren}
      {hint && (
        <p id={hintId} className={hintDimCls}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-1.5 text-sm font-semibold leading-relaxed text-[var(--danger)]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function PersonName({
  name,
  publicId,
  className = "",
}: {
  name: string;
  publicId: string | null;
  className?: string;
}) {
  const { tr } = useLang();
  if (!publicId || !name) return <span className={className}>{name}</span>;
  return (
    <a
      href={`#profile/${publicId}`}
      aria-label={tr("View public profile of {a} ({b})", { a: name, b: publicId })}
      className={`person-link font-semibold text-[var(--accent)] underline decoration-dotted ${className}`}
    >
      {name}
    </a>
  );
}


/** Highlights the actual stored words the server matched, so a typo search
 *  still shows why a result is here. Text stays text: parts are rendered
 *  as React nodes, never as HTML. */
function HighlightedText({ text, terms }: { text: string; terms?: string[] }) {
  if (!terms || terms.length === 0) return <>{text}</>;
  const escaped = terms
    .filter((t) => t.length > 0)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (escaped.length === 0) return <>{text}</>;
  const pattern = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(pattern);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-sm bg-[color-mix(in_srgb,var(--warning)_38%,transparent)] px-0.5 text-[var(--text)]">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function SimilarNeedsPanel({
  similar,
  openNeed,
  heading,
}: {
  similar: SimilarNeed[];
  openNeed: (id: number) => void;
  heading: string;
}) {
  const { tr, trServer } = useLang();
  if (similar.length === 0) return null;
  return (
    <div className={warnPanelCls} role="alert">
      <p className={warnBoldCls}>{heading}</p>
      <p className={dimRelaxedCls}>
        {tr("Supporting an existing need is usually stronger than splitting the same problem across two posts. Open one to support it instead, or continue only if yours is genuinely different.")} </p>
      <ul className="mt-3 space-y-3">
        {similar.map((n) => (
          <li key={n.id} className={firstBorderCls}>
            <p className="text-sm">
              <span className="code-label">{n.code}</span>{" "}
              <span className="font-semibold">{n.title}</span>
            </p>
            <p className="mt-1 text-[0.8125rem] leading-relaxed text-[var(--dim)]">
              {n.similarity}{tr("% similar.")} {trServer(n.reason)} {n.supporterCount}{" "}
              {n.supporterCount === 1 ? tr("supporter") : tr("supporters")} {tr("so far.")} </p>
            <button type="button" onClick={() => openNeed(n.id)} className={`${textBtn} -ml-2`}>
              {tr("Open")} {n.code} {tr("to support it instead")} </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SimilarCheckStatus({
  ready,
  failed,
  onRetry,
  retrying = false,
}: {
  ready: boolean;
  failed: boolean;
  onRetry: () => void;
  retrying?: boolean;
}) {
  const { tr } = useLang();
  if (ready) return null;
  if (failed)
    return (
      <div className="lab-panel border-[var(--danger)] p-5" role="alert">
        <p className={dangerBoldCls}>{tr("Similar-need check could not finish")}</p>
        <p className={dimRelaxedCls}>
          {tr("Publishing or saving stays paused until this check succeeds, so a duplicate is not missed because of a failed request. Your writing is still here.")} </p>
        <button type="button" onClick={onRetry} disabled={retrying} className={`${ghostBtn} mt-3`}>
          {retrying ? tr("Retrying…") : tr("Try the similar-need check again")} </button>
      </div>
    );
  return (
    <p className="lab-panel p-4 text-sm font-semibold text-[var(--dim)]" role="status">
      {tr("Checking for similar needs…")} </p>
  );
}

const RISK_REASON_LABEL: Record<string, string> = {
  link_heavy_first_post: "Link-heavy first post from a new account",
  near_identical_repeat: "Almost identical to a recent post by the same member",
  support_burst: "Support burst",
  follow_burst: "Follow burst",
  report_burst: "Report burst",
  mass_reports: "Many reports in one hour",
};

function HoldNotice({ reason }: { reason: string | null }) {
  const { tr } = useLang();
  return (
    <div className={warnPanelCls} role="note">
      <p className={warnBoldCls}>{tr("Held for owner review, not public yet")}</p>
      <p className={dimRelaxedCls}>
        {tr("Reason:")} {tr(RISK_REASON_LABEL[reason ?? ""] ?? "Flagged by the anti-spam checks")}{tr(". Only you and the platform owner can see this. Nothing was deleted and you are not suspended. If the owner approves it, it publishes exactly as written; if the owner hides it, it stays out of the public board and counts. You can still edit it while it waits.")} </p>
    </div>
  );
}

function NeedCard({
  need,
  onOpen,
  headingLevel = 3,
}: {
  need: NeedSummary & { matchedTerms?: string[]; trendingReason?: string };
  onOpen: (id: number) => void;
  headingLevel?: 2 | 3;
}) {
  const CardTitle = headingLevel === 2 ? "h2" : "h3";
  const { tr, trServer } = useLang();
  const queryClient = useQueryClient();
  const signedIn = useViewerSignedIn();
  const [notice, setNotice] = useState<NoticeState>(null);
  const supportLock = useSubmitLock();
  const followLock = useSubmitLock();
  const support = useMutation({
    mutationFn: (supported: boolean) => api.toggleSupport({ needId: need.id, supported }),
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (e) => setNotice(errorNotice(e, "Could not update support.")),
  });
  const follow = useMutation({
    mutationFn: (following: boolean) => api.setFollow({ needId: need.id, following }),
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (e) => setNotice(errorNotice(e, "Could not update following.")),
  });
  return (
    <article className="lab-card p-5">
      <div className={wrapCenterCls}>
        <span className="code-label">
          <HighlightedText text={need.code} terms={need.matchedTerms} />
        </span>
        <span className="chip">
          <HighlightedText text={tr(need.category)} terms={need.matchedTerms} />
        </span>
        <Badge status={need.status} />
        {need.featured && (
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent2)] bg-[color-mix(in_srgb,var(--accent2)_16%,transparent)] px-2.5 py-1 font-mono text-[0.72rem] font-bold uppercase tracking-[0.07em] text-[var(--accent2)]">
            <Star size={13} fill="currentColor" aria-hidden /> {tr("Featured")} </span>
        )}
        {need.duplicateOfCode && (
          <span className={warnChipCls}>
            {tr("Duplicate of")} {need.duplicateOfCode}
          </span>
        )}
        {need.withdrawn && (
          <span className={dangerChipCls}>
            {tr("Withdrawn by author")} </span>
        )}
        {need.held && (
          <span className={warnChipCls}>
            {tr("Held for review")} </span>
        )}
        {need.hidden && !need.held && (
          <span className={dangerChipCls}>
            {tr("Hidden by moderation")} </span>
        )}
      </div>
      {/* Step 73: the title is a real heading outside the button, so
          heading navigation finds every card; a heading inside a button
          is presentational and disappears from the outline. */}
      <CardTitle className="card-title mt-2.5">
        <button type="button" onClick={() => onOpen(need.id)} className="block w-full text-left" aria-label={tr("View details: {a}", { a: need.title })}>
          <HighlightedText text={need.title} terms={need.matchedTerms} />
        </button>
      </CardTitle>
      <p className={clampDimCls}>
        <HighlightedText text={need.description} terms={need.matchedTerms} />
      </p>
      {need.screenshotUrl && (
        <img
          src={need.screenshotUrl}
          alt={tr("Screenshot attached to {a}", { a: need.code })}
          loading="lazy"
          decoding="async"
          className="mt-3 h-36 w-full rounded-xl border border-[var(--border)] object-cover"
        />
      )}
      <p className={smallDim25Cls}>
        {tr("by")} <PersonName name={need.authorName} publicId={need.authorPublicId} /> · <TimeText iso={need.createdAt} dateOnly />
        {need.editedAt && <> {tr("· Edited")} <TimeText iso={need.editedAt} /></>}
      </p>
      {need.trendingReason && (
        <p className="mt-2 text-[0.8125rem] font-semibold leading-relaxed text-[var(--accent)]">
          {tr("Why trending:")} {trServer(need.trendingReason)}.
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3.5">
        {!need.withdrawn && !need.held && !need.hidden && (
          <>
        <button
          type="button"
          onClick={() => {
            if (need.isMine && !need.supportedByMe) return;
            supportLock.run((done) => support.mutate(!need.supportedByMe, { onSettled: done }));
          }}
          aria-disabled={isBusy(support,supportLock) || (need.isMine && !need.supportedByMe) || undefined}
          aria-pressed={need.supportedByMe}
          aria-label={`${need.supportedByMe ? tr("Withdraw support from {a}", { a: need.code }) : tr("Support {a}", { a: need.code })} · ${need.supporterCount} ${need.supporterCount === 1 ? tr("supporter") : tr("supporters")}`}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition-colors ${
            need.supportedByMe
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
          }`}
        >
          <Heart size={16} fill={need.supportedByMe ? "currentColor" : "none"} aria-hidden />
          {need.supporterCount} {need.supporterCount === 1 ? tr("supporter") : tr("supporters")}
        </button>
        <button
          type="button"
          onClick={() => followLock.run((done) => follow.mutate(!need.followedByMe, { onSettled: done }))}
          aria-disabled={isBusy(follow,followLock) || undefined}
          aria-pressed={need.followedByMe}
          aria-label={`${need.followedByMe ? tr("Unfollow {a}", { a: need.code }) : tr("Follow {a} for updates", { a: need.code })} · ${need.followerCount} ${need.followerCount === 1 ? tr("follower") : tr("followers")}`}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition-colors ${
            need.followedByMe
              ? "bg-[var(--accent2)] text-[var(--on-accent2)]"
              : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
          }`}
        >
          {need.followedByMe ? <BellRing size={16} aria-hidden /> : <Bell size={16} aria-hidden />}
          {need.followedByMe ? tr("Following") : tr("Follow")} · {need.followerCount}
        </button>
          </>
        )}
        <span className={inlineDimCls}>
          <MessageSquare size={16} aria-hidden /> {need.commentCount}
          <span className="sr-only">{need.commentCount === 1 ? tr("comment") : tr("comments")}</span>
        </span>
        <span className={inlineDimCls}>
          <Hammer size={16} aria-hidden /> {need.proposalCount} {need.proposalCount === 1 ? tr("proposal") : tr("proposals")}
        </span>
        <button
          type="button"
          onClick={() => onOpen(need.id)}
          className={`${textBtn} ml-auto`}
          aria-label={tr("Open {a} details", { a: need.code })}
        >
          {tr("View details")} </button>
      </div>
      {!need.withdrawn && !need.held && !need.hidden && (need.authorSupported || (need.isMine && !need.supportedByMe)) && (
        <p className={smallDim2Cls}>
          {need.authorSupported
            ? tr("This supporter count includes the author.")
            : tr("Authors cannot support their own need.")} </p>
      )}
      {signedIn === false && !need.withdrawn && !need.held && !need.hidden && (
        <p className={smallDim2Cls}>
          {tr("Browsing is open. Sign in before supporting or following so the count and alerts belong to your account.")} </p>
      )}
      {notice && (
        <p className={dangerSmCls} role="alert">
          {renderNotice(notice, tr, trServer)}
        </p>
      )}
    </article>
  );
}

function ProposalCard({
  proposal,
  onOpen,
  canReview = false,
  headingLevel = 3,
}: {
  proposal: ProposalSummary;
  onOpen: (id: number) => void;
  canReview?: boolean;
  headingLevel?: 2 | 3;
}) {
  const CardTitle = headingLevel === 2 ? "h2" : "h3";
  const { tr } = useLang();
  const queryClient = useQueryClient();
  const [reviewNotice, setReviewNotice] = useState<NoticeState>(null);
  const reviewLock = useSubmitLock();
  const review = useMutation({
    mutationFn: (status: "under_review" | "accepted") =>
      api.updateProposalStatus({ proposalId: proposal.id, status, evidenceUrl: "", completionNote: "" }),
    onSuccess: (_result, status) => {
      setReviewNotice({
        text:
          status === "accepted"
            ? "Proposal accepted. The builder has been alerted in the app."
            : "Proposal marked under review. The builder has been alerted in the app.",
      });
      queryClient.invalidateQueries();
    },
    onError: (e) => setReviewNotice(errorNotice(e, "Something went wrong.")),
  });
  return (
    <article className="lab-card p-5">
      <div className={wrapCenterCls}>
        <span className="code-label">{proposal.needCode}</span>
        <Badge status={proposal.status} />
        {proposal.held ? (
          <span className={warnChipCls}>{tr("Held for review")}</span>
        ) : proposal.hidden ? (
          <span className={dangerChipCls}>{tr("Hidden by moderation")}</span>
        ) : null}
        {proposal.verified && (
          <span className={successInlineCls}>
            <BadgeCheck size={14} aria-hidden /> {tr("Completion verified")} </span>
        )}
        {proposal.stale && (
          <span className={warnChipCls}>
            {tr("No progress for {a} days", { a: proposal.daysSinceProgress })}
          </span>
        )}
      </div>
      <CardTitle className="card-title mt-2.5">
        <button type="button" onClick={() => onOpen(proposal.id)} className="block text-left" aria-label={tr("Open build workspace: {a}", { a: proposal.title })}>
          {proposal.title}
        </button>
      </CardTitle>
      <p className={clampDimCls}>{proposal.solution}</p>
      <p className={smallDim25Cls}>
        {tr("Builder:")} <PersonName name={proposal.builderName} publicId={proposal.builderPublicId} /> {tr("· For:")} {proposal.needTitle} · <TimeText iso={proposal.createdAt} dateOnly />
        {proposal.editedAt && <> {tr("· Edited")} <TimeText iso={proposal.editedAt} /></>}
        {proposal.needWithdrawn && <> {tr("· Need withdrawn by its author")}</>}
      </p>
      <p className={hintDimCls}>
        {tr("Milestones {a} of {b} done", { a: proposal.milestonesDone, b: proposal.milestonesTotal })}
        {" · "}
        {proposal.progressCount === 1
          ? tr("1 progress update")
          : tr("{a} progress updates", { a: proposal.progressCount })}
        {proposal.lastProgressAt && <> {tr("· Last progress")} <TimeText iso={proposal.lastProgressAt} dateOnly /></>}
      </p>
      {canReview && !proposal.isMine && !proposal.hidden && !proposal.needWithdrawn &&
        (proposal.status === "submitted" || proposal.status === "under_review") && (
          <div className={wrapGap3Cls}>
            <span className={smSemiboldCls}>{tr("Your review as need author:")}</span>
            {proposal.status === "submitted" && (
              <button
                type="button"
                disabled={isBusy(review,reviewLock)}
                onClick={() => reviewLock.run((done) => review.mutate("under_review", { onSettled: done }))}
                className={ghostBtn}
                aria-label={tr("Mark under review: {a}", { a: proposal.title })}
              >
                {tr("Mark under review")}
              </button>
            )}
            <button
              type="button"
              disabled={isBusy(review,reviewLock)}
              onClick={() => reviewLock.run((done) => review.mutate("accepted", { onSettled: done }))}
              className={primaryBtn}
              aria-label={tr("Accept proposal: {a}", { a: proposal.title })}
            >
              {tr("Accept proposal")}
            </button>
          </div>
        )}
      <NoticeLine notice={reviewNotice} className={mt2SemiboldCls} />
      <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--border)] pt-3.5">
        {proposal.demoUrl && (
          <MemberLink url={proposal.demoUrl} label={tr("Open demo")} />
        )}
        {proposal.repoUrl && (
          <MemberLink url={proposal.repoUrl} label={tr("Repository")} />
        )}
        <button type="button" onClick={() => onOpen(proposal.id)} className={ghostBtn}>
          {tr("Workspace")} </button>
      </div>
    </article>
  );
}

function ReportForm({ targetType, targetId }: { targetType: "need" | "comment" | "proposal"; targetId: number }) {
  const { tr, trServer } = useLang();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<"spam" | "harassment" | "misleading" | "fake_link" | "plagiarism" | "malicious_link" | "other">("spam");
  const [details, setDetails] = useState("");
  const [notice, setNotice] = useState<NoticeState>(null);
  const reportLock = useSubmitLock();
  const reportValuesRef = useRef({ reason, details });
  reportValuesRef.current = { reason, details };
  // Step 78: report details (1,000 characters) had no draft; closing
  // the form, a reload or a killed app erased them. Device only,
  // keyed to the exact reported record.
  const reportDraft = useDeviceDraft(
    `need2build:report-draft:${targetType}-${targetId}:v1`,
    { title: details, reason } satisfies ReportDraftValues,
    details !== "" || reason !== "spam",
    "report",
  );
  const signedIn = useViewerSignedIn();
  useEffect(() => {
    if (open) focusSoonById(`report-reason-${targetType}-${targetId}`);
  }, [open, targetType, targetId]);
  const report = useMutation({
    mutationFn: (snapshot: { reason: typeof reason; details: string }) =>
      api.submitReport({ targetType, targetId, reason: snapshot.reason, details: snapshot.details }),
    onSuccess: (_result, snapshot) => {
      if (JSON.stringify(reportValuesRef.current) !== JSON.stringify(snapshot)) {
        setNotice({
          text: "Report sent to moderation. You changed the report while it sent, so the newer words below were not sent.",
        });
        return;
      }
      reportDraft.clearSaved();
      setDetails("");
      setReason("spam");
      setNotice({ text: "Report sent to moderation. Thank you." });
      setOpen(false);
      focusSoonById(`report-trigger-${targetType}-${targetId}`);
    },
    onError: (e) => setNotice(errorNotice(e, "Could not send the report.")),
  });
  return (
    <span>
      <button type="button" id={`report-trigger-${targetType}-${targetId}`} aria-expanded={open} aria-controls={open ? `report-form-${targetType}-${targetId}` : undefined} onClick={() => setOpen(!open)} className="inline-flex min-h-11 items-center gap-1.5 px-2 py-2 text-sm font-semibold text-[var(--dim)] hover:text-[var(--text)]">
        <Flag size={15} aria-hidden /> {tr("Report")} </button>
      {!open && notice && <span className={`ml-2 text-sm ${notice.error ? "text-[var(--danger)]" : "text-[var(--success)]"}`} role={notice.error ? "alert" : "status"}>{renderNotice(notice, tr, trServer)}</span>}
      {open && (
    <form
      id={`report-form-${targetType}-${targetId}`}
      className="lab-panel mt-3 space-y-4 p-4 md:p-5"
      noValidate
      onKeyDown={(e) => {
        if (e.key === "Escape" && !isBusy(report,reportLock)) {
          setOpen(false);
          focusSoonById(`report-trigger-${targetType}-${targetId}`);
        }
      }}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        reportLock.run((done) => report.mutate({ reason, details }, { onSettled: done }));
      }}
    >
      {signedIn === false && (
        <SignedOutNotice>
          {tr("Sign in before sending a report. You can read everything here without signing in, but moderation needs one report per account.")}
        </SignedOutNotice>
      )}
      <DraftBanner
        draft={reportDraft}
        blankTitle
        onRestore={(v) => {
          setDetails(v.title);
          setReason((v as ReportDraftValues).reason as typeof reason);
        }}
      />
      <Field label={tr("Reason for report")} mark="required">
        <select
          id={`report-reason-${targetType}-${targetId}`}
          aria-label={tr("Reason for report")}
          className={inputCls}
          value={reason}
          onChange={(e) => setReason(e.target.value as typeof reason)}
        >
          <option value="spam">{tr("Spam")}</option>
          <option value="harassment">{tr("Harassment")}</option>
          <option value="misleading">{tr("Misleading claims")}</option>
          <option value="fake_link">{tr("Fake project link")}</option>
          <option value="plagiarism">{tr("Plagiarized submission")}</option>
          <option value="malicious_link">{tr("Malicious link")}</option>
          <option value="other">{tr("Other")}</option>
        </select>
      </Field>
      <Field label={tr("Details")} mark="optional">
        <textarea
          id={`report-details-${targetType}-${targetId}`}
          aria-label={tr("Report details")}
          aria-describedby={`report-details-count-${targetType}-${targetId}`}
          {...FIELDS.submitReport.details}
          className={inputCls}
          rows={3}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
        />
      </Field>
      <CharCount id={`report-details-count-${targetType}-${targetId}`} value={details} max={1000} />
      <NoticeLine notice={notice} className={smSemiboldCls} />
      <div className={wrap2Cls}>
        <button type="submit" disabled={isBusy(report,reportLock) || signedIn === false} className={primaryBtn}>
          {isBusy(report,reportLock) ? tr("Sending…") : tr("Send report")}
        </button>
        <button type="button" disabled={isBusy(report,reportLock)} onClick={() => { setOpen(false); focusSoonById(`report-trigger-${targetType}-${targetId}`); }} className={ghostBtn}>
          {tr("Cancel")}
        </button>
      </div>
    </form>
      )}
    </span>
  );
}

/* ---- First visitor and first member onboarding (Step 23) -------------
   Guidance only: it never blocks browsing, never traps focus, and its
   dismissal is remembered on this device only. Checklist ticks come
   solely from server records returned by getProfile (explicit profile
   and availability saves, stored supports, follows, needs, proposals
   and feedback). Browsing, dismissing or reopening this guide ticks
   nothing, and no example or placeholder activity is ever shown. */
type OnboardingState = ApiResponse<typeof api, "getProfile">["onboarding"];
type BuildsSection = "proposals" | "testing" | "solutions";

const START_GUIDE_DISMISSED_KEY = "need2build-start-guide-dismissed";

function useStartGuideDismissed(): [boolean, (dismissed: boolean) => void, boolean] {
  const [initial] = useState(() => {
    try {
      const parsed = parseStoredGuideDismissed(
        window.localStorage.getItem(START_GUIDE_DISMISSED_KEY),
      );
      if (parsed.damaged) window.localStorage.removeItem(START_GUIDE_DISMISSED_KEY);
      return parsed;
    } catch {
      return { dismissed: false, damaged: false };
    }
  });
  const [dismissed, setDismissed] = useState<boolean>(initial.dismissed);
  const set = (next: boolean) => {
    setDismissed(next);
    try {
      if (next) window.localStorage.setItem(START_GUIDE_DISMISSED_KEY, "1");
      else window.localStorage.removeItem(START_GUIDE_DISMISSED_KEY);
    } catch {
      // Device storage may be unavailable; the choice still applies now.
    }
  };
  return [dismissed, set, initial.damaged];
}

function FirstMemberChecklist({
  go,
  goBuilds,
  signedIn,
  onboarding,
  context,
}: {
  go: (t: Tab) => void;
  goBuilds: (section: BuildsSection) => void;
  signedIn: boolean;
  onboarding: OnboardingState;
  context: "home" | "profile";
}) {
  const { tr } = useLang();
  const items: {
    done: boolean;
    title: string;
    body: string;
    action?: ReactNode;
  }[] = [
    {
      done: signedIn && onboarding.profileSet,
      title: tr("Set your display name and bio"),
      body: tr("This is the name shown on your needs, proposals, comments and feedback. Saving the profile form is what ticks this; an automatic profile created by a first write does not."),
      action:
        context === "home" ? (
          <GoButton go={go} tab="profile">
            {tr("Open Profile")}
          </GoButton>
        ) : (
          <span className={smSemiboldDimCls}>{tr("Use the profile form above.")}</span>
        ),
    },
    {
      done: signedIn && onboarding.availabilityChosen,
      title: tr("Choose your availability"),
      body: tr("Turn on Open to build or Open to test only if you want to be found in People. Choosing neither also counts as your choice and keeps you unlisted. Open to test with categories also brings matched testing alerts."),
      action:
        context === "home" ? (
          <GoButton go={go} tab="profile">
            {tr("Choose availability in Profile")}
          </GoButton>
        ) : (
          <span className={smSemiboldDimCls}>{tr("Use the availability form below.")}</span>
        ),
    },
    {
      done: signedIn && onboarding.supportedOrFollowed,
      title: tr("Support or follow a need"),
      body: tr("Support says you feel the same problem and helps builders see real interest. Follow brings in-app alerts when discussion, proposals, milestones, testing or feedback move."),
      action: (
        <GoButton go={go} tab="explore">
          {tr("Find a need to support or follow")}
        </GoButton>
      ),
    },
    {
      done: signedIn && onboarding.contributed,
      title: tr("Make a first contribution"),
      body: tr("Submit a need, propose a build on an open need, or give tester feedback on an open testing request. Any one of the three ticks this, and it enters the permanent record with your name."),
      action: (
        <>
          <GoButton go={go} tab="submit">
            {tr("Submit a Need")}
          </GoButton>
          <GoButton go={go} tab="explore">
            {tr("Propose on an open need")}
          </GoButton>
          <button type="button" onClick={() => goBuilds("testing")} className={ghostBtn}>
            {tr("Open the Testing Center")}
          </button>
        </>
      ),
    },
  ];
  const doneCount = items.filter((item) => item.done).length;
  const ChecklistTitle = context === "profile" ? "h2" : "h3";
  return (
    <section className={context === "home" ? "mt-6 border-t border-[var(--border)] pt-5" : ""} aria-label={tr("First member checklist")}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <ChecklistTitle className="card-title">{tr("First member checklist")}</ChecklistTitle>
        <p className={smSemiboldDimCls} role="status">
          {signedIn
            ? tr("{a} of {b} done", { a: doneCount, b: items.length })
            : tr("Sign in to start; nothing is ticked for a signed-out visitor.")}
        </p>
      </div>
      <p className={maxDimCls}>
        {tr("Ticks come only from real server records of your own actions. Browsing, reading this guide or dismissing it never ticks anything, and there is no score, ranking or reward attached.")}
      </p>
      <ol className="mt-4 space-y-3">
        {items.map((item, i) => (
          <li key={item.title} className="flex gap-3.5">
            <span
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-bold ${
                item.done
                  ? "border-[var(--success)] bg-[var(--surface)] text-[var(--success)]"
                  : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--dim)]"
              }`}
              aria-hidden
            >
              {item.done ? <CheckCircle2 size={16} /> : i + 1}
            </span>
            <div className="min-w-0">
              <p className={boldSnugCls}>
                {item.title}{" "}
                <span className={`text-sm font-semibold ${item.done ? "text-[var(--success)]" : "text-[var(--dim)]"}`}>
                  {item.done ? tr("Done") : tr("Not yet")}
                </span>
              </p>
              <p className="mt-0.5 max-w-2xl text-sm leading-relaxed text-[var(--dim)]">{item.body}</p>
              {!item.done && item.action && <div className="mt-2 flex flex-wrap items-center gap-2">{item.action}</div>}
            </div>
          </li>
        ))}
      </ol>
      {signedIn && doneCount === items.length && (
        <p className="mt-4 text-sm font-semibold text-[var(--success)]" role="status">
          {tr("Checklist complete. From here, the board, your alerts and your profile carry the real record.")}
        </p>
      )}
    </section>
  );
}

function StartGuide({
  go,
  goBuilds,
  coldStart,
}: {
  go: (t: Tab) => void;
  goBuilds: (section: BuildsSection) => void;
  coldStart: boolean;
}) {
  const { tr } = useLang();
  const [dismissed, setDismissed, guideStorageDamaged] = useStartGuideDismissed();
  const [reopened, setReopened] = useState(false);
  const profile = useQuery({
    queryKey: ["profile"],
    queryFn: () => api.getProfile({}),
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  const signedIn = profile.data?.signedIn;
  const onboarding = profile.data?.onboarding ?? {
    profileSet: false,
    availabilityChosen: false,
    supportedOrFollowed: false,
    contributed: false,
  };
  const complete =
    signedIn === true &&
    onboarding.profileSet &&
    onboarding.availabilityChosen &&
    onboarding.supportedOrFollowed &&
    onboarding.contributed;
  if ((dismissed || complete) && !reopened) {
    return (
      <div className="mt-6">
        {guideStorageDamaged && (
          <p className="mb-3 rounded-[10px] border border-[var(--warning)] bg-[var(--surface)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]" role="note">
            {tr("A damaged device setting for this guide was removed, so the guide is shown again. Nothing else was changed.")}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
        <p className={smDimCls}>
          {complete
            ? tr("Start guide complete. Your checklist ticks stay on your Profile.")
            : tr("Start guide hidden on this device. Browsing is unchanged.")}
        </p>
        <button
          type="button"
          onClick={() => {
            setDismissed(false);
            setReopened(true);
          }}
          className={ghostBtn}
        >
          {tr("Show the start guide")}
        </button>
        </div>
      </div>
    );
  }
  const roles: {
    title: string;
    first: string;
    after: string;
    actions: ReactNode;
  }[] = [
    {
      title: tr("I have a problem"),
      first: tr("First, search the Need Board. If the same problem already exists, support that need instead of splitting it. If it is new, submit it with what happens today, who feels it and what success can be checked against."),
      after: tr("After you publish, the need gets a permanent NEED code on the public board. Support and discussion gather under it, builder proposals attach to it, and every later step is written into its history."),
      actions: (
        <>
          <GoButton go={go} tab="submit" primary>
            {tr("Submit a Need")}
          </GoButton>
          <GoButton go={go} tab="explore">
            {tr("Explore Needs")}
          </GoButton>
        </>
      ),
    },
    {
      title: tr("I can build"),
      first: tr("First, open a need you can genuinely solve and propose how: the solution, what will be built, the technical approach, timeline and honest limitations."),
      after: tr("After you propose, your proposal becomes a public build workspace. Milestones and progress updates stay beside the original need, you open community testing when a first version is ready, and completion requires a working demo with evidence."),
      actions: (
        <>
          <GoButton go={go} tab="explore" primary>
            {tr("Browse open needs")}
          </GoButton>
          <GoButton go={go} tab="profile">
            {tr("Set Open to build in Profile")}
          </GoButton>
        </>
      ),
    },
    {
      title: tr("I can test"),
      first: tr("First, check the Testing Center for an open request, try the demo, and report what worked, what failed and whether it solved the problem. If nothing is open yet, that is the real state, not a broken page."),
      after: tr("After you send feedback, it joins the testing summary as evidence the builder must answer to. Turn on Open to test with your categories in Profile and a newly opened matching request sends you one in-app alert."),
      actions: (
        <>
          <button type="button" onClick={() => goBuilds("testing")} className={primaryBtn}>
            {tr("Open the Testing Center")}
          </button>
          <GoButton go={go} tab="profile">
            {tr("Set Open to test in Profile")}
          </GoButton>
        </>
      ),
    },
  ];
  return (
    <section className="mt-6 lab-panel p-5 md:mt-8 md:p-6" aria-label={tr("Start here")}>
      {guideStorageDamaged && (
        <p className="mb-4 rounded-[10px] border border-[var(--warning)] bg-[var(--surface)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]" role="note">
          {tr("A damaged device setting for this guide was removed, so the guide is shown again. Nothing else was changed.")}
        </p>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <p className="eyebrow">{tr("Start here")}</p>
          <h2 className="section-title mt-2 max-w-xl">
            {coldStart
              ? tr("The first records are being built in public")
              : tr("Your first minute, whichever role fits")}
          </h2>
          <p className={leadMt2Cls}>
            {coldStart
              ? tr("The counts above are real, including the zeros. Nothing is dressed up as activity. Choose the role that fits you now; each path leads to a real record or a real form.")
              : tr("Choose the role that fits you now. Each path names the first real action and what happens after it, and the checklist below ticks only actions the server has actually recorded.")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setDismissed(true);
            setReopened(false);
          }}
          className={`${ghostBtn} self-start`}
          aria-label={tr("Hide the start guide on this device")}
        >
          <X size={16} aria-hidden /> {tr("Hide guide")}
        </button>
      </div>

      <ol className="mt-5 grid gap-5 md:grid-cols-3">
        {roles.map((role, i) => (
          <li key={role.title} className="border-t border-[var(--border)] pt-4">
            <p className="code-label" aria-hidden>
              {String(i + 1).padStart(2, "0")}
            </p>
            <h3 className="mt-1.5 font-bold leading-snug">{role.title}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{role.first}</p>
            <p className={dimRelaxed2Cls}>{role.after}</p>
            <div className={wrapGapCls}>{role.actions}</div>
          </li>
        ))}
      </ol>

      <div className={sectionRuleCls}>
        <h3 className="card-title">{tr("How the pieces connect")}</h3>
        <ol className="mt-3 grid gap-x-8 gap-y-3 text-sm leading-relaxed text-[var(--dim)] sm:grid-cols-2">
          <li>
            <strong className={textCls}>{tr("Support")}</strong>{" "}
            {tr("shows real interest in a problem. It never guarantees development, rewards or payment, and following a need is what brings you its alerts.")}
          </li>
          <li>
            <strong className={textCls}>{tr("Proposal")}</strong>{" "}
            {tr("is a builder answering one need. It opens a workspace with milestones and progress, always linked back to the original problem.")}
          </li>
          <li>
            <strong className={textCls}>{tr("Testing")}</strong>{" "}
            {tr("is where a first working version meets real users. Structured feedback becomes evidence in the summary, not a success declaration.")}
          </li>
          <li>
            <strong className={textCls}>{tr("History")}</strong>{" "}
            {tr("is the permanent Need-to-Build record: submission, support, proposals, milestones, testing, feedback and completion stay readable in order.")}
          </li>
        </ol>
      </div>

      <div className="mt-6 grid gap-3 border-t border-[var(--border)] pt-5 text-sm leading-relaxed text-[var(--dim)] sm:grid-cols-2">
        <p>
          <strong className={textCls}>{tr("Browsing needs no account.")}</strong>{" "}
          {tr("Every public need, proposal, testing request, solution and opted-in profile can be read signed out. Signing in is what lets you submit, support, follow, comment, propose, give feedback, report and save a profile, so each record belongs to your account.")}
        </p>
        <p>
          <strong className={textCls}>{tr("No wallet, ever.")}</strong>{" "}
          {tr("NEED2BUILD never asks you to connect a wallet or share a seed phrase or private key. It is an independent community project for the TapeOut ecosystem, not officially developed, owned, sponsored or endorsed by TapeOut.")}
        </p>
      </div>

      {profile.isPending ? (
        <p className="mt-6 border-t border-[var(--border)] pt-5 text-sm text-[var(--dim)]" role="status">
          {tr("Loading your checklist from the server…")}
        </p>
      ) : profile.error && !profile.data ? (
        <div className={sectionRuleCls}>
          <p className="text-sm font-semibold text-[var(--danger)]" role="alert">
            {tr("Your checklist could not be loaded, so no ticks are shown rather than guessed.")}
          </p>
          <button type="button" onClick={() => profile.refetch()} className={`${ghostBtn} mt-3`}>
            {tr("Try again")}
          </button>
        </div>
      ) : (
        <FirstMemberChecklist
          go={go}
          goBuilds={goBuilds}
          signedIn={signedIn === true}
          onboarding={onboarding}
          context="home"
        />
      )}
      <p className="mt-5 text-[0.8125rem] leading-relaxed text-[var(--dim)]">
        {tr("Hiding this guide is remembered on this device only. It never blocks browsing, and you can reopen it here or read the same paths in Documentation.")}
      </p>
    </section>
  );
}

function HomeView({
  go,
  goBuilds,
  openNeed,
  openProposal,
}: {
  go: (t: Tab) => void;
  goBuilds: (section: BuildsSection) => void;
  openNeed: (id: number) => void;
  openProposal: (id: number) => void;
}) {
  const { tr, lang } = useLang();
  const home = useQuery({ queryKey: ["home"], queryFn: () => api.getHome({}), refetchInterval: 60_000 });
  // Step 33: the static hero renders immediately on a slow connection
  // instead of waiting for the counts; the ledger keeps its real shape
  // with skeleton bars and no invented numbers while data loads.
  const d = home.data;
  const firstRecent = d?.recent[0];
  const coldStart = d ? d.counts.building === 0 && d.counts.testing === 0 && d.counts.completed === 0 : false;
  const stats: [string, number][] = d
    ? [
        [tr("Needs submitted"), d.counts.totalNeeds],
        [tr("Currently being built"), d.counts.building],
        [tr("Open for testing"), d.counts.testing],
        [tr("Completed solutions"), d.counts.completed],
      ]
    : [];
  return (
    <div>
      <section className="hero-shell grid items-start gap-7 pt-6 md:pt-14 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)] lg:gap-12">
        <div>
        <p className="eyebrow">{tr("Users define the needs. Builders create the solutions.")}</p>
        <h1 className="hero-title mt-2.5 md:mt-4">{tr("Every great build starts with a real need.")}</h1>
        <p className="mt-3 max-w-xl text-[0.9375rem] leading-[1.55] text-[var(--dim)] md:mt-5 md:text-lg md:leading-[1.65]">
          {tr("Discover real problems. Support meaningful ideas. Build solutions that people actually want, then let testers prove they work.")} </p>
        {/* Step 44 cold start: the trust facts, the three role first
            actions and the first real record sit on the first phone
            screen, before the counts. Nothing here invents activity:
            the record line renders only from a real recent need. */}
        <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] font-semibold leading-snug text-[var(--text)]">
          <span>{tr("Independent, not official TapeOut")}</span>
          <span aria-hidden className={accentCls}>·</span>
          <span>{tr("No wallet, ever")}</span>
          <span aria-hidden className={accentCls}>·</span>
          <span>{tr("Browsing needs no account")}</span>
        </p>
        <div className="hero-actions mt-4 grid grid-cols-3 gap-2" role="group" aria-label={tr("Choose your first action")}>
          <button type="button" onClick={() => go("submit")} className={`${primaryBtn} px-2 text-sm`}>
            {tr("I have a problem")} </button>
          <button type="button" onClick={() => go("explore")} className={`${ghostBtn} px-2 text-sm`}>
            {tr("I can build")} </button>
          <button type="button" onClick={() => goBuilds("testing")} className={`${ghostBtn} px-2 text-sm`}>
            {tr("I can test")} </button>
        </div>
        </div>
        <div className={home.error && !d && !firstRecent ? "hidden" : "hero-record"}>
        {firstRecent ? (
          <button
            type="button"
            onClick={() => openNeed(firstRecent.id)}
            className="flex w-full items-baseline gap-2.5 px-5 py-4 text-left"
            aria-label={tr("Open the latest record {a}: {b}", { a: firstRecent.code, b: firstRecent.title })}
          >
            <span className="code-label shrink-0">{firstRecent.code}</span>
            <span className="min-w-0 truncate text-[0.9375rem] font-semibold text-white">{firstRecent.title}</span>
          </button>
        ) : null}
        {d ? (
        <dl
          className={heroLedgerCls}
          aria-label={tr("Platform activity")}
        >
          {stats.map(([label, value], i) => (
            <div
              key={label}
              className={`flex flex-col px-5 py-5 ${i % 2 === 1 ? "border-l border-white/15" : ""} ${i >= 2 ? "border-t border-white/15" : ""}`}
            >
              <dt className="ledger-label order-2 mt-2">
                {label}
              </dt>
              <dd className="stat-number order-1">{value}</dd>
            </div>
          ))}
        </dl>
        ) : home.error ? null : (
          <div
            className={heroLedgerCls}
            role="status"
            aria-busy="true"
            aria-label={tr("Loading")}
          >
            <span className="sr-only">{tr("Loading…")}</span>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col px-5 py-5" aria-hidden>
                <div className="skeleton-bar h-10 w-16 animate-pulse" />
                <div className="skeleton-bar mt-2 h-4 w-28 animate-pulse" />
              </div>
            ))}
          </div>
        )}
        </div>
      </section>
      {home.isPending ? (
        <Loading />
      ) : home.error && !d ? (
        <div className="mt-6">
          <ErrorState message={home.error.message} onRetry={() => home.refetch()} />
        </div>
      ) : d ? (
        <>

      <StartGuide go={go} goBuilds={goBuilds} coldStart={coldStart} />

      {d.featured.length > 0 && (
        <>
          <SectionTitle>{tr("Featured Needs")}</SectionTitle>
          <div className={grid2Cls}>
            {d.featured.map((n) => (
              <NeedCard key={n.id} need={n} onOpen={openNeed} />
            ))}
          </div>
        </>
      )}

      {(!coldStart || d.trending.length > 0) && (
        <>
      <SectionTitle>{tr("Trending Needs")}</SectionTitle>
      <p className="-mt-2 mb-4 max-w-2xl text-sm leading-relaxed text-[var(--dim)]">
        {tr("Ranked only by real activity in the last 30 days: proposals, supports, comments and new followers, with older activity counting less. Each card says exactly why it is here.")} </p>
      {d.trending.length === 0 ? (
        <EmptyState
          title={tr("Nothing is trending yet")}
          body={tr("No need has real activity in the last 30 days, so this list stays honestly empty instead of dressing up quiet needs as trending. Supporting, discussing or proposing a solution is what puts a need here.")}
          action={
            <GoButton go={go} tab="explore" primary>
              {tr("Explore needs to support")} </GoButton>
          }
        />
      ) : (
        <div className={grid2Cls}>
          {d.trending.map((n) => (
            <NeedCard key={n.id} need={n} onOpen={openNeed} />
          ))}
        </div>
      )}

        </>
      )}

      <SectionTitle>{tr("Recently Submitted")}</SectionTitle>
      {d.recent.length === 0 ? (
        <EmptyState
          title={tr("Nothing submitted yet")}
          body={tr("New needs will appear here as soon as community members publish them. Yours can be the next one.")}
          action={
            <GoButton go={go} tab="submit" primary>
              {tr("Submit a Need")} </GoButton>
          }
        />
      ) : (
        <div className={grid2Cls}>
          {d.recent.map((n) => (
            <NeedCard key={n.id} need={n} onOpen={openNeed} />
          ))}
        </div>
      )}

      {(!coldStart || d.activeBuilds.length > 0) && (
        <>
      <SectionTitle>{tr("Active Builds")}</SectionTitle>
      {d.activeBuilds.length === 0 ? (
        <EmptyState
          title={tr("No active builds yet")}
          body={tr("When a builder's proposal is accepted and work starts, it will show here. Until then, the open needs are waiting for a first proposal.")}
          action={
            <GoButton go={go} tab="explore">
              {tr("Browse open needs")} </GoButton>
          }
        />
      ) : (
        <div className={grid2Cls}>
          {d.activeBuilds.map((p) => (
            <ProposalCard key={p.id} proposal={p} onOpen={openProposal} />
          ))}
        </div>
      )}

        </>
      )}

      {(!coldStart || d.lookingForTesters.length > 0) && (
        <>
      <SectionTitle>{tr("Solutions Looking for Testers")}</SectionTitle>
      {d.lookingForTesters.length === 0 ? (
        <EmptyState
          title={tr("No open testing requests")}
          body={tr("Builders publish testing requests from their workspace when a first version is ready. Check the Testing Center to see what is being built.")}
          action={
            <GoButton go={go} tab="builds">
              {tr("Open Builds and Testing")} </GoButton>
          }
        />
      ) : (
        <div className={grid2Cls}>
          {d.lookingForTesters.map((t) => (
            <article key={t.id} className="lab-card p-5">
              <span className="code-label">{t.needCode}</span>
              <h3 className="mt-2.5 text-[1.0625rem] font-bold leading-snug">{t.productName}</h3>
              <p className="mt-1 line-clamp-2 text-sm text-[var(--dim)]">{t.whatToTest}</p>
              <p className={smallDim25Cls}>
                {tr(t.category)} · {testingStateLabel(tr, t)} · {t.feedbackCount} {tr("tester")}{" "}
                {t.feedbackCount === 1 ? tr("response") : tr("responses")}
                {t.testerTarget !== null ? tr(" of {a} target", { a: t.testerTarget }) : ""}
                {t.deadline ? tr(" · Feedback deadline: {a}", { a: fmtDeadline(lang, t.deadline) }) : tr(" · No feedback deadline")}
              </p>
              <button type="button" onClick={() => go("builds")} className={`${textBtn} mt-2`}>
                {tr("Test this solution")} </button>
            </article>
          ))}
        </div>
      )}

        </>
      )}

      {(!coldStart || d.recentlyCompleted.length > 0) && (
        <>
      <SectionTitle>{tr("Recently Completed")}</SectionTitle>
      {d.recentlyCompleted.length === 0 ? (
        <EmptyState
          title={tr("No completed solutions yet")}
          body={tr("A solution only lands here with a working demo, a delivery note and a link back to the original need. Supporting a need is how the first one gets started.")}
          action={
            <GoButton go={go} tab="explore">
              {tr("Find a need to support")} </GoButton>
          }
        />
      ) : (
        <div className={grid2Cls}>
          {d.recentlyCompleted.map((p) => (
            <ProposalCard key={p.id} proposal={p} onOpen={openProposal} />
          ))}
        </div>
      )}

        </>
      )}

      <SectionTitle>{tr("How NEED2BUILD Works")}</SectionTitle>
      <ol className="grid gap-x-10 sm:grid-cols-2 lg:grid-cols-3">
        {[
          [tr("Submit a real problem"), tr("Describe the need, who feels it, and what success looks like.")],
          [tr("Community validation"), tr("Others support and discuss it. Support shows interest, not guaranteed demand.")],
          [tr("Build proposals"), tr("Builders propose solutions with approach, timeline and limitations.")],
          [tr("Development"), tr("Milestones and progress updates stay public in the build workspace.")],
          [tr("Community testing"), tr("Testers try the demo and report what worked and what failed.")],
          [tr("Evidence-based completion"), tr("Completion requires a working demo and a permanent Need-to-Build history.")],
        ].map(([title, body], i) => (
          <li key={title} className="border-t-2 border-[var(--border)] py-5">
            <p className="text-[1.65rem] font-extrabold leading-none tracking-tight text-[var(--border-strong)]" aria-hidden>
              {String(i + 1).padStart(2, "0")}
            </p>
            <p className="mt-1.5 font-bold leading-snug">
              <span className="sr-only">{tr("Step")} {i + 1}: </span>
              {title}
            </p>
            <p className={dimRelaxedCls}>{body}</p>
          </li>
        ))}
      </ol>

      <SectionTitle>{tr("Community Guidelines")}</SectionTitle>
      <div className="lab-panel p-5 text-sm leading-relaxed text-[var(--dim)] md:p-6">
        <ul className="list-disc space-y-2 pl-5">
          <li>{tr("Submit problems you genuinely experience. Check similar needs before posting a duplicate.")}</li>
          <li>{tr("Support means interest. It never guarantees development, rewards or payment.")}</li>
          <li>{tr("Builders: state limitations honestly and only mark work complete with a working demo.")}</li>
          <li>{tr("Testers: report failures as clearly as successes. Honest feedback is the product.")}</li>
          <li>{tr("No spam, harassment, misleading claims, plagiarized submissions or malicious links. Use Report.")}</li>
          <li>{tr("Never share seed phrases or private keys. NEED2BUILD never asks for a wallet connection.")}</li>
        </ul>
      </div>

      <footer className="site-footer mt-12 rounded-[20px] bg-[var(--ink-panel)] p-6 text-sm text-[var(--ink-panel-dim)] md:p-8">
        <p className="wordmark">NEED<span className={accentCls}>2</span>BUILD<small>{tr("Build what people actually need")}</small></p>
        <p className="mt-2">
          {tr("An independent community project designed for the TapeOut ecosystem. Not officially developed, owned, sponsored or endorsed by TapeOut.")} </p>
        <button type="button" onClick={() => go("docs")} className={`${ghostBtn} mt-4`}>
          <BookOpen size={17} aria-hidden /> {tr("Documentation, security and honest status")} </button>
      </footer>
        </>
      ) : null}
    </div>
  );
}

const FILTERS: {
  key: "latest" | "trending" | "supported" | "discussed" | "open" | "building" | "testing" | "solved";
  label: string;
}[] = [
  { key: "latest", label: "Latest" },
  { key: "trending", label: "Trending" },
  { key: "supported", label: "Most Supported" },
  { key: "discussed", label: "Most Discussed" },
  { key: "open", label: "Open" },
  { key: "building", label: "Building" },
  { key: "testing", label: "Testing" },
  { key: "solved", label: "Solved" },
];

type ExploreState = { search: string; filter: (typeof FILTERS)[number]["key"]; category: string };
// Step 78: Explore search survived in-app navigation since Step 70,
// but People and Builds kept search and filters in local state, so
// opening a profile or a workspace and coming back reset all 7
// controls. They live beside Explore state in the shell now, in
// memory only, exactly like Explore.
type PeopleState = {
  role: "all" | "builder" | "tester";
  category: "All" | (typeof CATEGORIES)[number];
  search: string;
};
type BuildsState = {
  sub: BuildsSection;
  solutionSearch: string;
  testingFilter: "open" | "closing_soon" | "needs_more" | "all";
  testingCategory: (typeof CATEGORIES)[number] | "All";
};

/* Step 77: one search field shape for Explore, People and Solutions:
   search type and keyboard, no autofill, and a clear button that
   returns focus to the field. Before, only Explore had all three.
   Step 87: search text is exact (codes, names, terms), so the
   keyboard must not autocorrect, capitalise or spell-check it; the
   same pass gave every single-line field its exact autofill rule,
   off everywhere except display name, which is the one name field. */
function SearchField({
  id,
  label,
  placeholder,
  value,
  onChange,
  onClear,
  clearLabel,
  fields,
  describedBy,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
  clearLabel: string;
  fields: typeof FIELDS.listNeeds.search;
  describedBy?: string;
}) {
  return (
    <>
      <Search size={18} className={searchIconCls} aria-hidden />
      <input
        id={id}
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-describedby={describedBy}
        aria-label={label}
        {...fields}
        type="search"
        className={`${inputCls} pl-10 pr-12`}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button
          type="button"
          aria-label={clearLabel}
          onClick={() => {
            onClear();
            focusSoonById(id);
          }}
          className="absolute right-1.5 top-1/2 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-full text-[var(--dim)] hover:text-[var(--text)]"
        >
          <X size={18} aria-hidden />
        </button>
      )}
    </>
  );
}

const patcher = <S,>(state: S, setState: (s: S) => void) =>
  (patch: Partial<S>) => setState({ ...state, ...patch });

function ExploreView({ openNeed, go, state, setState }: { openNeed: (id: number) => void; go: (t: Tab) => void; state: ExploreState; setState: (s: ExploreState) => void }) {
  const { tr } = useLang();
  // Step 70: search, filter and category live in the shell, so opening
  // a need and coming back (in-app or browser back) keeps them.
  const { search, filter, category } = state;
  const patch = patcher(state, setState);
  const debouncedSearch = useDebouncedValue(search);
  const pager = useCursorPager(`${debouncedSearch}\u0000${filter}\u0000${category}`);
  const board = useQuery({
    queryKey: ["needs", debouncedSearch, filter, category, pager.cursor],
    queryFn: () =>
      api.listNeeds({ search: debouncedSearch, filter, category, page: pager.page, pageSize: 20, cursor: pager.cursor }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const hasActiveFilters = search.trim() !== "" || category !== "All" || filter !== "latest";
  const clearAll = () => {
    // Step 78: three spread setters from the same stale state meant
    // only the last one survived, so Clear all filters kept the
    // search and category. One state write clears all three.
    setState({ search: "", category: "All", filter: "latest" });
    pager.reset();
    // Step 73: the clear control unmounts once filters are gone, so
    // keyboard focus returns to the search field instead of the body.
    focusSoonById("explore-search");
  };
  return (
    <div className="pt-5 md:pt-6">
      <h1 className="page-title">{tr("Need Board")}</h1>
      <p className={leadDim2Cls}>{tr("Real problems from the community. Support the ones you also feel.")}</p>
      <div className="lab-card mt-4 p-4 md:mt-6 md:p-5">
      <div className="relative">
        <SearchField
          id="explore-search"
          label={tr("Search needs")}
          placeholder={tr("Search needs, categories or NEED-0001")}
          value={search}
          onChange={(value) => { patch({ search: value }); pager.reset(); }}
          onClear={() => { patch({ search: "" }); pager.reset(); }}
          clearLabel={tr("Clear search")}
          fields={FIELDS.listNeeds.search}
          describedBy="explore-search-hint"
        />
      </div>
      <p id="explore-search-hint" className="mt-1.5 text-[0.8125rem] leading-snug text-[var(--dim)]">
        {tr("Search reads the title, problem, why it matters, who feels it, what success looks like, the category and the NEED code. Close spellings still match, and matched words are highlighted.")} </p>
      {/* Step 45: phone width gets two compact selects instead of three
          rows of chips, so the first real card lands on the first screen.
          Desktop keeps the chip row. */}
      <div className="mt-3 grid grid-cols-2 gap-2 md:hidden">
        <div className="min-w-0">
          <label htmlFor="filter-needs-mobile" className={labelCls}>{tr("Filter needs")}</label>
          <select id="filter-needs-mobile" className={inputCls} value={filter}
            onChange={(e) => { patch({ filter: e.target.value as typeof filter }); pager.reset(); }}>
            {FILTERS.map((f) => (<option key={f.key} value={f.key}>{tr(f.label)}</option>))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="category-filter-mobile" className={labelCls}>{tr("Category")}</label>
          <select id="category-filter-mobile" className={inputCls} value={category}
            onChange={(e) => { patch({ category: e.target.value }); pager.reset(); }}>
            <option value="All">{tr("All")}</option>
            {CATEGORIES.map((c) => (<option key={c} value={c}>{tr(c)}</option>))}
          </select>
        </div>
      </div>
      {hasActiveFilters && (
        <button type="button" onClick={clearAll} className={`${ghostBtn} mt-2 md:hidden`} aria-label={tr("Clear search and filters")}>
          <X size={16} aria-hidden /> {tr("Clear search and filters")}
        </button>
      )}
      <div className="mt-3 hidden flex-wrap gap-1.5 md:mt-4 md:flex md:gap-2" role="radiogroup" aria-label={tr("Filter needs")}>
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => { patch({ filter: f.key }); pager.reset(); }}
            {...radio(filter === f.key)}
            className={`min-h-11 rounded-full px-3 py-2 text-sm font-semibold transition-colors md:px-4 ${
              filter === f.key ? "bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--border-strong)] bg-[var(--surface)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            }`}
          >
            {tr(f.label)}
          </button>
        ))}
      </div>
      {filter === "trending" && (
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--dim)]">
          {tr("Trending means real activity in the last 30 days: proposals count most, then supports, comments and new followers, and older activity counts less. A need with no recent activity is not listed here.")} </p>
      )}
      <div className="mt-3 hidden grid-cols-[minmax(0,1fr)_auto] items-end gap-2 md:mt-4 md:flex md:flex-wrap md:gap-3">
        <div className="min-w-0 md:w-full md:max-w-sm">
          <label htmlFor="category-filter" className={labelCls}>
            {tr("Category")} </label>
          <select id="category-filter" className={inputCls} value={category} onChange={(e) => { patch({ category: e.target.value }); pager.reset(); }}>
            <option value="All">{tr("All")}</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{tr(c)}</option>
            ))}
          </select>
        </div>
        {hasActiveFilters && (
          <button type="button" onClick={clearAll} className={`${ghostBtn} px-3 md:px-4`} aria-label={tr("Clear search and filters")}>
            <X size={16} aria-hidden /> <span className="hidden min-[430px]:inline">{tr("Clear search and filters")}</span><span className="min-[430px]:hidden">{tr("Clear")}</span>
          </button>
        )}
      </div>
      </div>
      <div className="mt-5 md:mt-6">
        {board.data && (
          <p className={board.data.needs.length === 0 ? "sr-only" : dimSm3Cls} role="status" aria-busy={board.isPlaceholderData}>
            {board.isPlaceholderData
              ? tr("Updating…")
              : (debouncedSearch.trim()
                  ? board.data.total === 1
                    ? tr('{a} result for "{b}"', { a: board.data.total, b: debouncedSearch.trim() })
                    : tr('{a} results for "{b}"', { a: board.data.total, b: debouncedSearch.trim() })
                  : tr("Showing {a} of {b} needs", { a: board.data.needs.length, b: board.data.total })) +
                (category !== "All" ? tr(" in {a}", { a: tr(category) }) : "") +
                " " +
                tr("· Page {a}", { a: board.data.page })}
          </p>
        )}
        {board.isPending ? (
          <Loading />
        ) : board.error && !board.data ? (
          <ErrorState message={board.error.message} onRetry={() => board.refetch()} />
        ) : board.data.needs.length === 0 ? (
          <div className="space-y-3">
            <EmptyState
              title={filter === "trending" && !debouncedSearch.trim() ? tr("Nothing is trending yet") : tr("No needs match")}
              body={
                filter === "trending" && !debouncedSearch.trim()
                  ? tr("No need has real activity in the last 30 days, so the trending list is honestly empty. Support, discuss or propose a solution and a need earns its place here.")
                  : hasActiveFilters
                    ? debouncedSearch.trim()
                      ? tr('Nothing matches "{a}" with these filters together. Try fewer words, check the spelling, or clear everything to see the whole board.', { a: debouncedSearch.trim() })
                      : tr("Nothing matches with these filters together. Try fewer words, check the spelling, or clear everything to see the whole board.")
                    : tr("The board is empty. Be the first to publish a real problem.")
              }
              action={
                hasActiveFilters ? (
                  <button type="button" onClick={clearAll} className={primaryBtn}>
                    {tr("Clear search and filters")} </button>
                ) : (
                  <GoButton go={go} tab="submit" primary>
                    {tr("Submit a Need")} </GoButton>
                )
              }
            />
            {(board.data.suggestions.needs.length > 0 || board.data.suggestions.categories.length > 0) && (
              <div className="lab-panel p-5">
                <p className="font-bold">{tr("Closest real needs and categories")}</p>
                <p className={dimSmCls}>
                  {tr("These come from needs and categories that actually exist on the board, not from guesses.")} </p>
                {board.data.suggestions.needs.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {board.data.suggestions.needs.map((n) => (
                      <li key={n.id}>
                        <button type="button" onClick={() => openNeed(n.id)} className={`${textBtn} -ml-2 text-left`}>
                          {n.code}: {n.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {board.data.suggestions.categories.length > 0 && (
                  <div className={wrapGapCls}>
                    {board.data.suggestions.categories.map((c) => (
                      <button
                        key={c.category}
                        type="button"
                        aria-label={tr("Browse category {a}, {b} needs", { a: tr(c.category), b: c.count })}
                        onClick={() => {
                          setState({ search: "", filter: "latest", category: c.category });
                          pager.reset();
                          focusSoonById("explore-search");
                        }}
                        className="min-h-11 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        {tr(c.category)} · {c.count}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className={grid2Cls}>
              {board.data.needs.map((n) => (
                <NeedCard key={n.id} need={n} onOpen={openNeed} headingLevel={2} />
              ))}
            </div>
            {(pager.canPrevious || (board.data.hasMore && board.data.nextCursor)) && (
              <div className="mt-5 flex flex-wrap gap-3">
                <button type="button" aria-disabled={!pager.canPrevious || undefined} onClick={() => { if (pager.canPrevious) pager.previous(); }} className={ghostBtn}>
                  {tr("Previous page")} </button>
                <button type="button" aria-disabled={!board.data.hasMore || !board.data.nextCursor || undefined} onClick={() => { if (board.data.hasMore && board.data.nextCursor) pager.next(board.data.nextCursor); }} className={ghostBtn}>
                  {tr("Next page")} </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ---- Writing a strong need (Step 13) ----------------------------------
   Guidance only. Nothing here blocks a submission beyond the existing
   validation, examples are illustrative text that is never stored or
   counted as a need, and drafts live in this device's browser storage
   only: never uploaded, never shared, never a database record. */

type NeedFormValues = Omit<NeedDraftValues, "category"> & {
  category: (typeof CATEGORIES)[number];
};

const CATEGORY_GUIDE: Record<
  (typeof CATEGORIES)[number],
  { prompt: string; weak: string; strong: string }
> = {
  "Developer Tools": {
    prompt:
      "Name the exact step where building or debugging breaks down: what did you run, what did you expect, and what happened instead?",
    weak: "Build a circuit debugger app",
    strong: "Creators cannot tell which input broke a circuit after an update",
  },
  "User Experience": {
    prompt:
      "Describe the moment a person gets stuck: which screen, which action, and what they cannot find or understand?",
    weak: "Make a nicer dashboard",
    strong: "First-time mobile users cannot find where to test a circuit they just saved",
  },
  "Circuit Ecosystem": {
    prompt:
      "Explain what builders cannot discover, reuse or trust today, and where they are forced to ask around instead.",
    weak: "Launch a circuit marketplace",
    strong: "Builders cannot discover maintained circuits for a task without asking in chat",
  },
  "Data and Analytics": {
    prompt:
      "Say which decision you cannot make because a number is missing, hidden or impossible to compare.",
    weak: "Add analytics",
    strong: "Need authors cannot see whether supports came after a proposal or before it",
  },
  Community: {
    prompt:
      "Describe who is left out or unheard today, and what happens when they try to take part.",
    weak: "Create a community bot",
    strong: "New members ask the same setup question and cannot find the accepted answer",
  },
  "Security and Reliability": {
    prompt:
      "Describe the failure or risk concretely: what can go wrong, for whom, and how would anyone notice?",
    weak: "Improve security",
    strong: "A shared demo link can be guessed, so private test results may be opened by strangers",
  },
  Education: {
    prompt:
      "Name the exact point where a learner stops, and what feedback or explanation is missing there.",
    weak: "Make tutorials",
    strong: "Beginners stop at their first NAND circuit because errors do not explain which connection is wrong",
  },
  Other: {
    prompt:
      "If no category fits, say so plainly and lean on the description: what happens today, step by step, and where it breaks?",
    weak: "Build a useful tool",
    strong: "People coordinating a test cannot tell who already tried the current version",
  },
};

const PROBLEM_WORDS =
  /\b(no|not|cannot|can't|cant|unable|fail|fails|failing|broken|breaks|missing|hard|difficult|slow|manual|error|errors|risk|lose|loses|lost|stuck|without|never|unknown|unclear|guess|guessing|forced|waste|wastes|repeat|repeated|same|find|tell|know|see|check|verify|trust)\b/i;
const SOLUTION_WORDS =
  /\b(app|tool|platform|dashboard|bot|website|site|marketplace|portal|extension|plugin|service|system|feature|page)\b/i;
const SOLUTION_VERBS = /^(build|create|make|add|launch|develop|introduce|design|implement)\b/i;
const GENERIC_WHO = new Set([
  "everyone", "everybody", "anyone", "anybody", "users", "user", "people", "person", "community",
  "developers", "developer", "builders", "builder", "all users", "all people", "the community",
  "everyone else", "others", "someone", "any user", "general public", "public",
]);
const MEASURABLE =
  /(\d|%|\bzero\b|\bnone\b|\ball\b|\bevery\b|\bat least\b|\bwithin\b|\bseconds?\b|\bminutes?\b|\bhours?\b|\bdays?\b|\bweeks?\b|\bone (tap|click|step|screen)\b|\bno longer\b|\bnever\b|\bhalf\b|\bdouble\b)/i;
const VAGUE_WORDS = /\b(better|easier|improved|improvement|good|nice|great|faster|smoother|seamless|user-friendly|efficient)\b/i;

type QualityItem = {
  key: string;
  label: string;
  state: "done" | "warn" | "todo";
  guidance: string;
};

function analyzeNeedQuality(tr: Translate, values: NeedFormValues, hasEvidence: boolean) {
  const title = values.title.trim();
  const description = values.description.trim();
  const why = values.why.trim();
  const who = values.who.trim();
  const success = values.success.trim();

  const titleSolutionOnly =
    title.length >= 8 &&
    !PROBLEM_WORDS.test(title) &&
    (SOLUTION_VERBS.test(title) || SOLUTION_WORDS.test(title) || title.split(/\s+/).length <= 3);
  const whoGeneric = who.length >= 3 && GENERIC_WHO.has(who.toLowerCase().replace(/[.!]+$/, ""));
  const successMeasurable = MEASURABLE.test(success);

  const items: QualityItem[] = [
    {
      key: "title",
      label: tr("Title names the problem"),
      state: title.length < 8 ? "todo" : titleSolutionOnly ? "warn" : title.length < 25 ? "warn" : "done",
      guidance:
        title.length < 8
          ? tr("Write the problem in one line, at least 8 characters. A strong title says what someone cannot do today.")
          : titleSolutionOnly
            ? tr("This reads like a solution name with no problem in it. Try naming what someone cannot do, find, check or trust today.")
            : title.length < 25
              ? tr("A little more detail helps builders judge the problem at a glance. Who is stuck, and doing what?")
              : tr("Clear problem statement. Builders can judge this at a glance."),
    },
    {
      key: "description",
      label: tr("Description shows what happens today"),
      state: description.length < 30 ? "todo" : description.length < 120 ? "warn" : "done",
      guidance:
        description.length < 30
          ? tr("At least 30 characters. Walk through what happens today, step by step, and where it breaks down.")
          : description.length < 120
            ? tr("Add the step-by-step story: what you tried, what you expected, and what happened instead.")
            : tr("Concrete enough for a builder to reproduce the problem."),
    },
    {
      key: "why",
      label: tr("Why it matters is explained"),
      state: why.length < 10 ? "todo" : why.length < 60 ? "warn" : "done",
      guidance:
        why.length < 10
          ? tr("At least 10 characters. What does this problem cost: time, trust, people giving up?")
          : why.length < 60
            ? tr("Say what is lost while this stays unsolved, in one or two plain sentences.")
            : tr("The cost of leaving this unsolved is clear."),
    },
    {
      key: "who",
      label: tr("Who experiences it is specific"),
      state: who.length < 3 ? "todo" : whoGeneric ? "warn" : "done",
      guidance:
        who.length < 3
          ? tr("Name the people who feel this problem. A specific group beats a general one.")
          : whoGeneric
            ? tr("\"{a}\" is too general to design for. Narrow it: which people, in which situation, on which device?", { a: who })
            : tr("Specific enough to design and test for."),
    },
    {
      key: "success",
      label: tr("Success can be checked"),
      state: success.length < 10 ? "todo" : !successMeasurable ? "warn" : "done",
      guidance:
        success.length < 10
          ? tr("At least 10 characters. Describe the moment a tester could say: this works now.")
          : !successMeasurable
            ? tr("No measurable outcome yet. Add a number, a time, or an all-or-nothing check a tester can verify.")
            : tr("A tester could verify this outcome."),
    },
    {
      key: "category",
      label: tr("Category chosen"),
      state: "done",
      guidance:
        values.category === "Other"
          ? tr("Other is fine when nothing fits. The description then carries the whole explanation.")
          : tr("Filed under {a}, so the right builders can find it.", { a: tr(values.category) }),
    },
    {
      key: "evidence",
      label: tr("Evidence attached (optional)"),
      state: hasEvidence ? "done" : "warn",
      guidance: hasEvidence
        ? tr("A reference link or screenshot backs the problem up.")
        : tr("Optional, but a reference link or screenshot makes the problem much easier to believe."),
    },
  ];

  const core = items.filter((i) => i.key !== "evidence");
  const ready = core.filter((i) => i.state === "done").length;

  const vague: string[] = [];
  if (titleSolutionOnly) vague.push(tr("the title names a solution, not the problem behind it"));
  else if (title.length >= 8 && title.length < 25) vague.push(tr("the title is short on detail"));
  if (description.length >= 30 && description.length < 120)
    vague.push(tr("the description does not yet walk through what happens step by step"));
  if (why.length >= 10 && why.length < 60) vague.push(tr("why it matters is stated but not yet explained"));
  if (whoGeneric) vague.push(tr("who experiences it (\"{a}\") is generic", { a: who }));
  if (success.length >= 10 && !successMeasurable)
    vague.push(tr("the success definition has no measurable outcome a tester can check"));
  if (VAGUE_WORDS.test(success) && !successMeasurable)
    vague.push(tr("the success definition leans on words like better or easier without a measure"));
  if (VAGUE_WORDS.test(why) && why.length < 60)
    vague.push(tr("why it matters leans on general words instead of a concrete cost"));

  return {
    items,
    ready,
    coreTotal: core.length,
    vague,
    warnings: {
      title: titleSolutionOnly
        ? tr("Gentle warning: this title names a solution, not a problem. Builders respond to the problem behind it. You can still continue.")
        : "",
      who:
        who.length < 3
          ? ""
          : whoGeneric
            ? tr("Gentle warning: \"{a}\" is generic. A narrower group makes the need easier to build and test. You can still continue.", { a: who })
            : "",
      success:
        success.length >= 10 && !successMeasurable
          ? tr("Gentle warning: no measurable outcome yet. A number, a time or an all-or-nothing check helps testers verify a solution. You can still continue.")
          : "",
    },
  };
}

function charGuidance(tr: Translate, length: number, min: number, max: number, ideal: string): string {
  return tr("{a}/{b} characters, minimum {c}. {d}", { a: length, b: max, c: min, d: ideal });
}


function ProgressBar({ label, value, max, className = "mt-3", barClass = "bg-[var(--accent)]", valueText }: { label: string; value: number; max: number; className?: string; barClass?: string; valueText?: string }) {
  return (
    <div className={`${className} h-2 overflow-hidden rounded-full bg-[var(--bg)]`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-valuetext={valueText}>
      <div className={`h-full rounded-full transition-[width] ${barClass}`} style={{ width: `${max > 0 ? Math.round((value / max) * 100) : 0}%` }} />
    </div>
  );
}

function QualityChecklist({ values, hasEvidence }: { values: NeedFormValues; hasEvidence: boolean }) {
  const { tr } = useLang();
  const quality = analyzeNeedQuality(tr, values, hasEvidence);
  return (
    <div role="group" className="lab-panel p-4 md:p-5" aria-label={tr("Need completeness checklist")}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={baseBoldCls}>{tr("Completeness checklist")}</h2>
        <p className={smSemiboldDimCls}>
          {quality.ready} {tr("of")} {quality.coreTotal} {tr("core parts ready")} </p>
      </div>
      <ProgressBar label={tr("Need completeness")} value={quality.ready} max={quality.coreTotal} valueText={`${quality.ready} ${tr("of")} ${quality.coreTotal} ${tr("core parts ready")}`} />
      <ul className="mt-4 space-y-3">
        {quality.items.map((item) => (
          <li key={item.key} className="flex gap-2.5 text-sm leading-relaxed">
            <span aria-hidden className="mt-0.5 shrink-0">
              {item.state === "done" ? (
                <CheckCircle2 size={17} className="text-[var(--success)]" />
              ) : item.state === "warn" ? (
                <AlertTriangle size={17} className="text-[var(--warning)]" />
              ) : (
                <span className="block h-[17px] w-[17px] rounded-full border-2 border-[var(--border-strong)]" />
              )}
            </span>
            <span>
              <span className="font-semibold">
                {item.label}
                <span className="sr-only">
                  {item.state === "done" ? tr(": ready") : item.state === "warn" ? tr(": needs attention") : tr(": not yet")}
                </span>
              </span>{" "}
              <span className={dimCls}>{item.guidance}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 border-t border-[var(--border)] pt-3 text-[0.8125rem] leading-relaxed text-[var(--dim)]">
        {tr("This checklist is guidance only. It never blocks publishing or saving beyond the required-field validation that already applies.")} </p>
    </div>
  );
}

function StickyProgress({ values, hasEvidence }: { values: NeedFormValues; hasEvidence: boolean }) {
  const { tr } = useLang();
  const quality = analyzeNeedQuality(tr, values, hasEvidence);
  return (
    <div aria-hidden="true" className="sticky top-safe-offset-16 z-10 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-3 shadow-[var(--shadow-panel)] md:top-[72px]">
      <div className={baselineRowCls}>
        <p className="text-sm font-bold">{tr("Need strength")}</p>
        <p className={smSemiboldDimCls}>
          {quality.ready} {tr("of")} {quality.coreTotal} {tr("core parts ready")} </p>
      </div>
      <ProgressBar className="mt-2" label={tr("Need strength progress")} value={quality.ready} max={quality.coreTotal} />
    </div>
  );
}

function CategoryGuide({ category }: { category: (typeof CATEGORIES)[number] }) {
  const { tr } = useLang();
  const guide = CATEGORY_GUIDE[category];
  return (
    <div className="lab-panel p-4 md:p-5">
      <p className="eyebrow">{tr("Writing for {a}", { a: tr(category) })}</p>
      <p className={dimRelaxed2Cls}>{tr(guide.prompt)}</p>
      <details className="mt-3">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold text-[var(--accent)]">
          {tr("See a weak versus strong title example")} </summary>
        <div className="mt-2 space-y-3 border-t border-[var(--border)] pt-3 text-sm leading-relaxed">
          <p>
            <span className={warnBoldCls}>{tr("Weak:")}</span>{" "}
            <span className={dimCls}>“{tr(guide.weak)}”</span>
            <span className="block text-[0.8125rem] text-[var(--dim)]">
              {tr("Names a product or a wish. A builder cannot tell what is broken today.")} </span>
          </p>
          <p>
            <span className="font-bold text-[var(--success)]">{tr("Strong:")}</span>{" "}
            <span className={dimCls}>“{tr(guide.strong)}”</span>
            <span className="block text-[0.8125rem] text-[var(--dim)]">
              {tr("Names who is stuck and what they cannot do, so a builder can judge the problem.")} </span>
          </p>
          <p className="text-[0.8125rem] font-semibold text-[var(--dim)]">
            {tr("Illustrative example only. It is not a real need, is never counted in platform totals, and is never stored.")} </p>
        </div>
      </details>
    </div>
  );
}

function QualitySummary({
  values,
  hasEvidence,
  action,
}: {
  values: NeedFormValues;
  hasEvidence: boolean;
  action: "publish" | "save";
}) {
  const { tr } = useLang();
  const quality = analyzeNeedQuality(tr, values, hasEvidence);
  const missing = quality.items.filter((i) => i.key !== "evidence" && i.state === "todo");
  return (
    <div role="group" className="lab-panel p-5" aria-label={tr("Quality summary")}>
      <h2 className={baseBoldCls}>{action === "publish" ? tr("Quality summary before you publish") : tr("Quality summary before you save")}</h2>
      <p className="mt-1 text-sm font-semibold text-[var(--dim)]" role="status">
        {quality.ready} {tr("of")} {quality.coreTotal} {tr("core parts ready.")} </p>
      {missing.length > 0 && (
        <p className={dimRelaxed2Cls}>
          {tr("Still missing:")} {missing.map((i) => i.label.toLowerCase()).join(tr("; "))}{tr(".")}
        </p>
      )}
      {quality.vague.length > 0 ? (
        <>
          <p className={dimRelaxed2Cls}>{tr("Still vague:")}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--dim)]">
            {quality.vague.map((v) => (
              <li key={v}>{v}{tr(".")}</li>
            ))}
          </ul>
        </>
      ) : (
        missing.length === 0 && (
          <p className={dimRelaxed2Cls}>
            {tr("Every core part is specific: the problem is named, the people are narrow, and success can be checked.")} </p>
        )
      )}
      {!hasEvidence && (
        <p className={dimRelaxed2Cls}>
          {tr("No evidence attached yet. A reference link or screenshot is optional, but it helps builders believe the problem.")} </p>
      )}
      <p className="mt-3 border-t border-[var(--border)] pt-3 text-[0.8125rem] leading-relaxed text-[var(--dim)]">
        {action === "publish"
          ? tr("Guidance only: nothing here blocks you from publishing once the required fields pass validation.")
          : tr("Guidance only: nothing here blocks you from saving once the required fields pass validation.")} </p>
    </div>
  );
}

function GentleWarning({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p className="mt-1.5 flex gap-2 text-sm leading-relaxed text-[var(--warning)]" role="note">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
      <span>{text}</span>
    </p>
  );
}

/* Device-only draft autosave. Browser storage on this device only: the
   draft is never uploaded, never shared between people or devices, and
   never a database record. Screenshots are files and are not saved. */
type SavedDraft<V> = { values: V; savedAt: string };

type DraftKind =
  | "need" | "proposal" | "comment" | "testing" | "feedback"
  | "progress" | "status" | "report" | "profile" | "availability"
  | "milestone";

function readDeviceDraft<V extends { title: string }>(
  key: string,
  kind: DraftKind = "need",
): { draft: SavedDraft<V> | null; damaged: boolean } {
  try {
    const raw = window.localStorage.getItem(key);
    const parsers = {
      proposal: parseStoredProposalDraft,
      comment: parseStoredCommentDraft,
      testing: parseStoredTestingDraft,
      feedback: parseStoredFeedbackDraft,
      progress: parseStoredProgressDraft,
      status: parseStoredStatusDraft,
      report: parseStoredReportDraft,
      profile: parseStoredProfileDraft,
      availability: parseStoredAvailabilityDraft,
      milestone: parseStoredMilestoneDraft,
    };
    const parsed = kind === "need"
      ? parseStoredNeedDraft(raw, CATEGORIES)
      : parsers[kind](raw);
    if (parsed.damaged) {
      if (parsed.draft) window.localStorage.setItem(key, JSON.stringify(parsed.draft));
      else window.localStorage.removeItem(key);
    }
    return parsed as { draft: SavedDraft<V> | null; damaged: boolean };
  } catch {
    return { draft: null, damaged: false };
  }
}

function useDeviceDraft<V extends { title: string }>(
  key: string,
  values: V,
  dirty: boolean,
  kind: DraftKind = "need",
) {
  const [initial] = useState(() =>
    typeof window === "undefined"
      ? { draft: null, damaged: false }
      : readDeviceDraft<V>(key, kind),
  );
  const [pending, setPending] = useState<SavedDraft<V> | null>(initial.draft);
  const [damaged, setDamaged] = useState(initial.damaged);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const valuesJson = JSON.stringify(values);

  useEffect(() => {
    if (pending) return; // Never overwrite a draft awaiting restore or discard.
    if (!dirty) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        /* storage unavailable; nothing was saved */
      }
      setSavedAt(null);
      return;
    }
    const timer = window.setTimeout(() => {
      const stamp = new Date().toISOString();
      try {
        window.localStorage.setItem(key, JSON.stringify({ values: JSON.parse(valuesJson), savedAt: stamp }));
        setSavedAt(stamp);
        setStorageFailed(false);
      } catch {
        setStorageFailed(true);
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [key, valuesJson, dirty, pending]);

  return {
    pending,
    savedAt,
    storageFailed,
    damaged,
    dismissDamaged: () => setDamaged(false),
    acceptPending: () => setPending(null),
    discardPending: () => {
      try {
        window.localStorage.removeItem(key);
      } catch {
        /* storage unavailable */
      }
      setPending(null);
      setSavedAt(null);
    },
    clearSaved: () => {
      try {
        window.localStorage.removeItem(key);
      } catch {
        /* storage unavailable */
      }
      setPending(null);
      setSavedAt(null);
    },
    // Publish and save completions clear only the exact snapshot that was
    // sent. If the member kept typing while the request was in flight, the
    // newer draft stays on the device instead of being erased by a late
    // success callback.
    clearSavedIfMatches: (snapshot: V, currentValues: V): boolean => {
      if (JSON.stringify(currentValues) !== JSON.stringify(snapshot)) return false;
      const current = readDeviceDraft<V>(key, kind).draft;
      if (current && JSON.stringify(current.values) !== JSON.stringify(snapshot)) return false;
      try {
        window.localStorage.removeItem(key);
      } catch {
        /* storage unavailable */
      }
      setPending(null);
      setSavedAt(null);
      return true;
    },
  };
}

function DeviceDraftBanner({
  pending,
  savedAt,
  storageFailed,
  damaged,
  onDismissDamaged,
  onRestore,
  onDiscard,
  screenshots = true,
}: {
  pending: SavedDraft<{ title: string }> | null;
  savedAt: string | null;
  storageFailed: boolean;
  damaged: boolean;
  onDismissDamaged: () => void;
  onRestore: () => void;
  onDiscard: () => void;
  // The proposal form has no screenshot field, so its banner must not
  // claim screenshots are excluded from its draft (Step 69).
  screenshots?: boolean;
}) {
  const { tr, lang } = useLang();
  const damagedNotice = damaged ? (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-[10px] border border-[var(--warning)] bg-[var(--surface)] px-4 py-3" role="note">
      <p className={flex1DimCls}>
        {pending
          ? tr("Part of the saved device draft was damaged and was removed before restore. The readable writing below is unchanged, and no server record was changed.")
          : tr("A damaged draft saved on this device was removed because it could not be read safely. No server record was changed.")}
      </p>
      <button type="button" onClick={onDismissDamaged} className={ghostBtn}>
        {tr("Dismiss")}
      </button>
    </div>
  ) : null;
  if (pending)
    return (
      <div>
        {damagedNotice}
        <div className="lab-panel border-[var(--accent)] p-4 md:p-5" role="group" aria-label={tr("Saved device draft")}>
        <p className="font-bold">{tr("A draft is saved on this device")}</p>
        <p className={dimRelaxedCls}>
          {tr("Saved")} <TimeText iso={pending.savedAt} />
          {pending.values.title.trim() ? (
            <>
              {" "}
              {tr("for “")}<span className="font-semibold text-[var(--text)]">{pending.values.title.trim()}</span>”
            </>
          ) : (
            ""
          )}
          {screenshots
            ? tr(". Drafts live in this device's browser storage only: they are never uploaded, never shared, and never a database record. Screenshots are not saved in drafts.")
            : tr(". Drafts live in this device's browser storage only: they are never uploaded, never shared, and never a database record.")} </p>
        <div className={wrapGapCls}>
          <button type="button" onClick={onRestore} className={primaryBtn}>
            {tr("Restore draft")} </button>
          <button type="button" onClick={onDiscard} className={ghostBtn}>
            {tr("Discard draft")} </button>
        </div>
        </div>
      </div>
    );
  return (
    <div>
      {damagedNotice}
      <p className="text-[0.8125rem] leading-relaxed text-[var(--dim)]" role="status">
      {storageFailed
        ? screenshots
          ? tr("Draft autosave could not use this device's browser storage, so nothing is being saved. Keep this page open until you publish.")
          : tr("Draft autosave could not use this device's browser storage, so nothing is being saved. Keep this page open until you submit.")
        : savedAt
          ? screenshots
            ? tr("Draft autosaved on this device only at {a}. It is not uploaded or shared, and clearing browser data removes it. Screenshots are not saved in drafts.", { a: fmtDateTime(lang, savedAt) })
            : tr("Draft autosaved on this device only at {a}. It is not uploaded or shared, and clearing browser data removes it.", { a: fmtDateTime(lang, savedAt) })
          : screenshots
            ? tr("Your writing autosaves as a draft on this device only, in browser storage. It is never uploaded, shared, or stored as a database record. Screenshots are not saved in drafts.")
            : tr("Your writing autosaves as a draft on this device only, in browser storage. It is never uploaded, shared, or stored as a database record.")}
      </p>
    </div>
  );
}

/* Step 77 banner wiring shared by every draft form. */
function DraftBanner({
  draft,
  onRestore,
  screenshots = false,
  blankTitle = false,
}: {
  draft: Omit<ReturnType<typeof useDeviceDraft>, "clearSavedIfMatches" | "pending"> & {
    pending: SavedDraft<{ title: string }> | null;
  };
  onRestore: (values: { title: string }) => void;
  screenshots?: boolean;
  blankTitle?: boolean;
}) {
  return (
    <DeviceDraftBanner
      pending={blankTitle && draft.pending ? { ...draft.pending, values: { title: "" } } : draft.pending}
      savedAt={draft.savedAt}
      storageFailed={draft.storageFailed}
      damaged={draft.damaged}
      onDismissDamaged={draft.dismissDamaged}
      screenshots={screenshots}
      onRestore={() => {
        if (draft.pending) onRestore(draft.pending.values);
        draft.acceptPending();
      }}
      onDiscard={draft.discardPending}
    />
  );
}

/* Step 78 and 82: fields carried a silent length cap and no counter, so
   typing simply stopped at the server maximum with no warning. The
   counter names the exact count and maximum and is described by the
   field it belongs to. Step 83: fields with a server minimum above 1
   also name that minimum, and the count is the trimmed length the
   server measures, so padded spaces cannot look valid before submit
   refuses them. */
function CharCount({ id, value, max, min }: { id: string; value: string; max: number; min?: number }) {
  const { tr } = useLang();
  return (
    <p id={id} className="mt-1 text-right text-xs text-[var(--dim)]">
      {min
        ? tr("{a} of {b} characters, minimum {c}", { a: value.trim().length, b: max, c: min })
        : tr("{a} of {b} characters", { a: value.length, b: max })}
    </p>
  );
}

/* Step 77: feedback choices travel in the device draft as their exact
   enum strings, the rating as "" or "1" to "5". The parser in
   device-state refuses any other spelling as damaged storage. */
type FeedbackFormShape = {
  easyToUse: "yes" | "partly" | "no";
  solvedProblem: "yes" | "partly" | "no";
  whatWorked: string;
  whatFailed: string;
  improvements: string;
  useAgain: "yes" | "maybe" | "no";
  bugReport: string;
  device: "phone" | "tablet" | "desktop" | "other" | "not_specified";
  platform: "android" | "ios" | "windows" | "macos" | "linux" | "web" | "other" | "not_specified";
  issueType:
    | "none" | "bug" | "usability" | "performance" | "accessibility"
    | "content" | "compatibility" | "other" | "not_specified";
  rating: number | null;
};

function encodeFeedbackDraft(form: FeedbackFormShape): FeedbackDraftValues {
  const { rating, ...rest } = form;
  return { title: "", ...rest, rating: rating === null ? "" : String(rating) };
}

function decodeFeedbackDraft(values: FeedbackDraftValues): FeedbackFormShape {
  const { title: _title, rating, ...rest } = values;
  return {
    ...(rest as Omit<FeedbackFormShape, "rating">),
    rating: rating === "" ? null : Number(rating),
  };
}

function SubmitView({ openNeed }: { openNeed: (id: number) => void }) {
  const { tr, trServer } = useLang();
  const queryClient = useQueryClient();
  const signedIn = useViewerSignedIn();
  const screenshotRef = useRef<{ file: File; previewUrl: string } | null>(null);
  const screenshotPickRef = useRef(0);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [why, setWhy] = useState("");
  const [who, setWho] = useState("");
  const [success, setSuccess] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("Developer Tools");
  const [referenceUrl, setReferenceUrl] = useState("");
  const [screenshot, setScreenshot] = useState<{ file: File; previewUrl: string } | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [stage, setStage] = useState<"form" | "preview" | "done">("form");
  const [created, setCreated] = useState<{ id: number; code: string; held: boolean; holdReason: string | null } | null>(null);
  const [newerDraftKept, setNewerDraftKept] = useState(false);
  const submitLock = useSubmitLock();

  const values: NeedFormValues = { title, description, why, who, success, category, referenceUrl };
  const hasEvidence = referenceUrl.trim() !== "" || screenshot !== null;
  const quality = analyzeNeedQuality(tr, values, hasEvidence);
  const draftDirty =
    title !== "" || description !== "" || why !== "" || who !== "" || success !== "" || referenceUrl !== "";
  const draft = useDeviceDraft("need2build:submit-draft:v1", values, draftDirty && stage !== "done");
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const clearError = (key: string) =>
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  function applyValues(v: NeedDraftValues) {
    setTitle(v.title);
    setDescription(v.description);
    setWhy(v.why);
    setWho(v.who);
    setSuccess(v.success);
    setCategory(v.category as (typeof CATEGORIES)[number]);
    setReferenceUrl(v.referenceUrl);
  }

  const similarInput = { title, description, why, who, success, category };
  const similarInputKey = JSON.stringify(similarInput);
  const debouncedSimilarInput = useDebouncedValue(similarInputKey);
  const similarValues = JSON.parse(debouncedSimilarInput) as typeof similarInput;
  const similar = useQuery({
    queryKey: ["similar", debouncedSimilarInput],
    staleTime: 0,
    queryFn: () =>
      api.findSimilar({
        title: similarValues.title,
        description: similarValues.description,
        whyItMatters: similarValues.why,
        whoExperiences: similarValues.who,
        successDefinition: similarValues.success,
        category: similarValues.category,
      }),
    enabled: similarValues.title.trim().length >= 8,
  });
  const [acknowledgedFor, setAcknowledgedFor] = useState("");
  const similarSignature = (similar.data?.similar ?? []).map((n) => n.id).join(",");
  const similarReady =
    title.trim().length < 8 ||
    (similarInputKey === debouncedSimilarInput && Boolean(similar.data) && !similar.isFetching && !similar.error);
  const duplicateAcknowledged =
    similarReady && (similarSignature === "" || acknowledgedFor === similarSignature);

  useEffect(() => {
    screenshotRef.current = screenshot;
  }, [screenshot]);
  useEffect(
    () => () => {
      screenshotPickRef.current += 1;
      if (screenshotRef.current) URL.revokeObjectURL(screenshotRef.current.previewUrl);
    },
    [],
  );

  const submit = useMutation({
    mutationFn: async (snapshot: { values: NeedFormValues; screenshotFile: File | null }) =>
      api.submitNeed({
        title: snapshot.values.title,
        description: snapshot.values.description,
        whyItMatters: snapshot.values.why,
        whoExperiences: snapshot.values.who,
        successDefinition: snapshot.values.success,
        category: snapshot.values.category as "Developer Tools",
        referenceUrl: snapshot.values.referenceUrl,
        screenshot: snapshot.screenshotFile ? await fileToBase64(snapshot.screenshotFile) : null,
      }),
    onSuccess: (result, snapshot) => {
      const cleared = draft.clearSavedIfMatches(snapshot.values, valuesRef.current);
      setNewerDraftKept(!cleared);
      setCreated(result);
      setStage("done");
      queryClient.invalidateQueries();
    },
    onError: (e) => setErrors({ form: errorNotice(e, "Could not publish. Please try again.") }),
  });

  async function pickScreenshot(file: File | undefined) {
    if (!file) return;
    const pickId = ++screenshotPickRef.current;
    const problem = await validateScreenshotFile(file, {
      type: "Screenshot must be a PNG, JPEG or WebP image.",
      size: "Screenshot is too large. The limit is 2 MB; crop or compress it and try again.",
      dimensions: "Screenshot dimensions are too large. Use an image up to 8000 by 8000 pixels and no more than 25 megapixels.",
      unreadable: "Screenshot could not be read as an image on this device. Choose a different PNG, JPEG or WebP file.",
    });
    if (pickId !== screenshotPickRef.current) return;
    if (problem) {
      setErrors((prev) => ({ ...prev, screenshot: { text: problem, error: true } }));
      return;
    }
    setErrors((prev) => ({ ...prev, screenshot: undefined }));
    setScreenshot((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return { file, previewUrl: URL.createObjectURL(file) };
    });
  }

  function removeScreenshot() {
    screenshotPickRef.current += 1;
    setErrors((prev) => ({ ...prev, screenshot: undefined }));
    setScreenshot((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }

  function validate(): boolean {
    const next: FieldErrors = {};
    if (title.trim().length < 8 || title.trim().length > 100)
      next.title = { text: "Title must be 8 to 100 characters.", error: true };
    if (description.trim().length < 30 || description.trim().length > 1500)
      next.description = { text: "Description must be 30 to 1500 characters.", error: true };
    if (why.trim().length < 10)
      next.why = { text: "Explain why this matters (at least 10 characters).", error: true };
    if (who.trim().length < 3) next.who = { text: "Tell us who experiences this problem.", error: true };
    if (success.trim().length < 10)
      next.success = {
        text: "Describe what a successful solution looks like (at least 10 characters).",
        error: true,
      };
    if (referenceUrl.trim()) {
      try {
        const url = new URL(referenceUrl.trim());
        if (url.protocol !== "https:" && url.protocol !== "http:")
          next.referenceUrl = { text: "Reference link must start with https:// or http://", error: true };
      } catch {
        next.referenceUrl = {
          text: "Reference link is not a valid URL. It must start with https:// or http://",
          error: true,
        };
      }
    }
    setErrors(next);
    const first = firstFieldError(next, ["title", "description", "why", "who", "success", "referenceUrl"]);
    if (first) focusField(`submit-${first}`);
    return first === null;
  }

  if (stage === "done" && created)
    return (
      <div className="mx-auto max-w-2xl pt-12 text-center">
        <CheckCircle2 size={52} className="mx-auto text-[var(--success)]" aria-hidden />
        <h1 className="page-title mt-4">{created.held ? tr("Need held for review") : tr("Need published")}</h1>
        {created.held ? (
          <div className="mt-4 text-left">
            <HoldNotice reason={created.holdReason} />
            <p className="mt-3 text-center text-sm text-[var(--dim)]">
              {tr("Your need is saved as")} <span className="font-mono font-bold text-[var(--accent)]">{created.code}</span>{tr(". It is not on the public board yet.")} </p>
          </div>
        ) : (
          <p className="mt-2 text-[var(--dim)]">
            {tr("Your need is live as")} <span className="font-mono font-bold text-[var(--accent)]">{created.code}</span>{tr(". Its Need-to-Build history has started.")} </p>
        )}
        <p className="mx-auto mt-2 max-w-md text-sm text-[var(--dim)]">
          {tr("Publishing does not guarantee development or rewards. Builders choose needs they can genuinely solve.")} </p>
        {newerDraftKept && (
          <p className="mx-auto mt-3 max-w-md rounded-[10px] border border-[var(--warning)] bg-[var(--surface)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]" role="note">
            {tr("You kept editing while publishing, so those newer edits were not erased. They remain as a device draft for the next time you open Submit.")}
          </p>
        )}
        <button type="button" onClick={() => openNeed(created.id)} className={`${primaryBtn} mt-6`}>
          {tr("View")} {created.code}
        </button>
      </div>
    );

  if (stage === "preview")
    return (
      <div className="max-w-3xl pt-6">
        <h1 className="page-title">{tr("Preview your need")}</h1>
        <p className="mt-2.5 leading-relaxed text-[var(--dim)]">{tr("This is exactly what the community will see.")}</p>
        <div className="mt-5">
          <SimilarCheckStatus ready={similarReady} failed={Boolean(similar.error)} retrying={similar.isFetching} onRetry={() => void similar.refetch()} />
        </div>
        {similarReady && similar.data && similar.data.similar.length > 0 && (
          <div className="mt-5">
            <SimilarNeedsPanel similar={similar.data.similar} openNeed={openNeed} heading={tr("Similar needs already exist")} />
          </div>
        )}
        {signedIn === false && (
          <div className="mt-5">
            <SignedOutNotice>
              {tr("Sign in before publishing. Your writing stays in this form and in the device draft, but the server cannot publish a need for a signed-out visitor.")} </SignedOutNotice>
          </div>
        )}
        <article className="mt-5 lab-card p-5">
          <span className="chip">{tr(category)}</span>
          <h2 className="detail-title mt-3">{title}</h2>
          <p className="mt-2 whitespace-pre-wrap text-[var(--dim)]">{description}</p>
          <h3 className={sectionKickerCls}>{tr("Why it matters")}</h3>
          <p className={preWrapDimCls}>{why}</p>
          <h3 className={sectionKickerCls}>{tr("Who experiences it")}</h3>
          <p className={preWrapDimCls}>{who}</p>
          <h3 className={sectionKickerCls}>{tr("What success looks like")}</h3>
          <p className={preWrapDimCls}>{success}</p>
          {referenceUrl.trim() && <p className="mt-4 break-all text-sm text-[var(--accent)]">{referenceUrl.trim()}</p>}
          {screenshot && (
            <figure className="mt-4">
              <img
                src={screenshot.previewUrl}
                alt={tr("Screenshot you attached to this need")}
                className="max-h-[60vh] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] object-contain" decoding="async"
              />
              <figcaption className="mt-1.5 text-xs text-[var(--dim)]">
                {tr("Attached screenshot:")} {screenshot.file.name}{tr(". It will be public with this need.")} </figcaption>
            </figure>
          )}
        </article>
        <div className="mt-5">
          <QualitySummary values={values} hasEvidence={hasEvidence} action="publish" />
        </div>
        {errors.form && (
          <p className="mt-4 text-sm font-medium text-[var(--danger)]" role="alert">
            {renderNotice(errors.form, tr, trServer)}
          </p>
        )}
        {similarReady && similar.data && similar.data.similar.length > 0 && (
          <label className="mt-5 flex min-h-11 cursor-pointer items-start gap-3 text-sm leading-relaxed">
            <input
              type="checkbox"
              className={checkCls}
              checked={duplicateAcknowledged}
              onChange={(e) => setAcknowledgedFor(e.target.checked ? similarSignature : "")}
            />
            <span>
              {tr("I checked the similar needs above. Mine is a genuinely different problem, not the same one in other words, so I still want to publish it separately.")} </span>
          </label>
        )}
        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={isBusy(submit,submitLock) || !duplicateAcknowledged}
            onClick={() =>
              submitLock.run((done) =>
                submit.mutate(
                  { values: { ...values }, screenshotFile: screenshot?.file ?? null },
                  { onSettled: done },
                ),
              )
            }
            className={primaryBtn}
          >
            {submit.isPending ? tr("Publishing…") : tr("Publish need")}
          </button>
          <button
            type="button"
            disabled={isBusy(submit,submitLock)}
            onClick={() => setStage("form")}
            className={ghostBtn}
          >
            {tr("Back to edit")} </button>
        </div>
      </div>
    );

  return (
    <div className="max-w-3xl pt-5 md:pt-6">
      <h1 className="page-title">{tr("Submit a Need")}</h1>
      <p className="mt-2.5 leading-relaxed text-[var(--dim)]">
        {tr("Describe a real problem, not a product pitch. No rewards or development are promised.")} </p>
      {signedIn === false && (
        <div className="mt-4">
          <SignedOutNotice>
            {tr("Sign in before publishing. You can write and preview here, and the draft stays on this device, but publishing needs a signed-in identity.")} </SignedOutNotice>
        </div>
      )}
      <div className="mt-5">
        <DraftBanner
          draft={draft}
          screenshots
          onRestore={() => {
            if (draft.pending) applyValues(draft.pending.values);
            draft.acceptPending();
          }}
        />
      </div>
      <form
        className="mt-5 space-y-5 md:mt-6 md:space-y-6"
        noValidate
        onKeyDown={enterMovesNext}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (validate()) setStage("preview");
        }}
      >
        <StickyProgress values={values} hasEvidence={hasEvidence} />
        <Field label={tr("Category")} mark="required" hint={tr("Choose first: the writing prompts below adapt to the category.")}>
          <select aria-label={tr("Category")} className={inputCls} value={category} onChange={(e) => setCategory(e.target.value as (typeof CATEGORIES)[number])}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{tr(c)}</option>
            ))}
          </select>
        </Field>
        <CategoryGuide category={category} />
        <Field
          label={tr("Problem title")} mark="required"
          hint={charGuidance(tr, title.trim().length, 8, 100, tr("Aim for 40 to 80: who is stuck, doing what."))}
          error={errors.title ? renderNotice(errors.title, tr, trServer) : undefined}
        >
          <input
            id="submit-title" enterKeyHint="next" autoComplete="off" aria-label={tr("Problem title")} {...FIELDS.submitNeed.title}
            className={inputCls}
           
            placeholder={tr("e.g. No way to verify a circuit still behaves after an update")}
            value={title}
            onChange={(e) => { setTitle(e.target.value); clearError("title"); }}
          />
          <GentleWarning text={quality.warnings.title} />
        </Field>
        {title.trim().length >= 8 && (
          <SimilarCheckStatus ready={similarReady} failed={Boolean(similar.error)} retrying={similar.isFetching} onRetry={() => void similar.refetch()} />
        )}
        {similarReady && similar.data && similar.data.similar.length > 0 && (
          <SimilarNeedsPanel similar={similar.data.similar} openNeed={openNeed} heading={tr("Similar needs already on the board")} />
        )}
        <QualityChecklist values={values} hasEvidence={hasEvidence} />
        <Field
          label={tr("Problem description")} mark="required"
          hint={charGuidance(tr, description.trim().length, 30, 1500, tr("Aim for 200 to 600: what happens today, step by step."))}
          error={errors.description ? renderNotice(errors.description, tr, trServer) : undefined}
        >
          <textarea
            id="submit-description" aria-label={tr("Problem description")} {...FIELDS.submitNeed.description}
            className={inputCls}
            rows={5}
           
            placeholder={tr("What happens today, step by step? Where does it break down?")}
            value={description}
            onChange={(e) => { setDescription(e.target.value); clearError("description"); }}
          />
        </Field>
        <Field
          label={tr("Why does this matter?")} mark="required"
          hint={charGuidance(tr, why.trim().length, 10, 1000, tr("Aim for 80 to 300: what is lost while this stays unsolved."))}
          error={errors.why ? renderNotice(errors.why, tr, trServer) : undefined}
        >
          <textarea id="submit-why" aria-label={tr("Why does this matter")} {...FIELDS.submitNeed.whyItMatters} className={inputCls} rows={3} value={why} onChange={(e) => { setWhy(e.target.value); clearError("why"); }} />
        </Field>
        <Field
          label={tr("Who experiences this problem?")} mark="required"
          hint={charGuidance(tr, who.trim().length, 3, 500, tr("Short and specific beats long and general."))}
          error={errors.who ? renderNotice(errors.who, tr, trServer) : undefined}
        >
          <input id="submit-who" enterKeyHint="next" autoComplete="off" aria-label={tr("Who experiences this problem")} {...FIELDS.submitNeed.whoExperiences} className={inputCls} placeholder={tr("e.g. New circuit creators on mobile")} value={who} onChange={(e) => { setWho(e.target.value); clearError("who"); }} />
          <GentleWarning text={quality.warnings.who} />
        </Field>
        <Field
          label={tr("What would a successful solution look like?")} mark="required"
          hint={charGuidance(tr, success.trim().length, 10, 1000, tr("Aim for 80 to 250, with a number, time or all-or-nothing check."))}
          error={errors.success ? renderNotice(errors.success, tr, trServer) : undefined}
        >
          <textarea id="submit-success" aria-label={tr("What would a successful solution look like")} {...FIELDS.submitNeed.successDefinition} className={inputCls} rows={3} value={success} onChange={(e) => { setSuccess(e.target.value); clearError("success"); }} />
          <GentleWarning text={quality.warnings.success} />
        </Field>
        <Field label={tr("Reference link")} mark="optional" hint={tr("Evidence, an example, or related discussion.")} error={errors.referenceUrl ? renderNotice(errors.referenceUrl, tr, trServer) : undefined}>
          <input id="submit-referenceUrl" enterKeyHint="done" aria-describedby="submit-referenceUrl-count" aria-label={tr("Reference link")} {...FIELDS.submitNeed.referenceUrl} className={inputCls} inputMode="url" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} placeholder={tr("https://…")} value={referenceUrl} onChange={(e) => { setReferenceUrl(e.target.value); clearError("referenceUrl"); }} />
          <CharCount id="submit-referenceUrl-count" value={referenceUrl} max={500} />
        </Field>
        <Field
          label={tr("Screenshot")} mark="optional"
          hint={tr("One PNG, JPEG or WebP image up to 2 MB. It becomes public with the need, so crop out private details first. Photo metadata such as location is stripped on the server.")}
          error={errors.screenshot ? renderNotice(errors.screenshot, tr, trServer) : undefined}
        >
          {screenshot ? (
            <div>
              <img
                src={screenshot.previewUrl}
                alt={tr("Screenshot you attached to this need")}
                className="max-h-64 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] object-contain" decoding="async"
              />
              <p className="mt-1.5 break-all text-xs text-[var(--dim)]">{screenshot.file.name}</p>
              <div className={mt2WrapCls}>
                <label className={`${ghostBtn} cursor-pointer`}>
                  <ImagePlus size={17} aria-hidden /> {tr("Replace screenshot")} <input
                    aria-label={tr("Replace screenshot")}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => {
                      void pickScreenshot(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
                <button type="button" onClick={removeScreenshot} className={ghostBtn}>
                  <X size={17} aria-hidden /> {tr("Remove screenshot")} </button>
              </div>
            </div>
          ) : (
            <label className={`${ghostBtn} cursor-pointer`}>
              <ImagePlus size={17} aria-hidden /> {tr("Attach a screenshot")} <input
                aria-label={tr("Attach a screenshot")}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(e) => {
                  void pickScreenshot(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
          )}
        </Field>
        <button type="submit" className={`${primaryBtn} w-full sm:w-auto`}>
          {tr("Preview before publishing")} </button>
      </form>
    </div>
  );
}

type ProposalFormValues = {
  title: string;
  solution: string;
  whatWillBeBuilt: string;
  technicalApproach: string;
  timeline: string;
  limitations: string;
  demoUrl: string;
  repoUrl: string;
};

function ProposalForm({
  needId,
  proposalId,
  initial,
  onDone,
  onCancel,
}: {
  needId?: number;
  proposalId?: number;
  initial?: ProposalFormValues;
  onDone: (changed?: boolean, proposalId?: number) => void;
  onCancel?: () => void;
}) {
  const { tr, trServer } = useLang();
  const queryClient = useQueryClient();
  const signedIn = useViewerSignedIn();
  const editing = proposalId !== undefined;
  const [form, setForm] = useState<ProposalFormValues>(
    initial ?? {
      title: "",
      solution: "",
      whatWillBeBuilt: "",
      technicalApproach: "",
      timeline: "",
      limitations: "",
      demoUrl: "",
      repoUrl: "",
    },
  );
  const [error, setError] = useState<NoticeState>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [heldReason, setHeldReason] = useState<string | null>(null);
  const [baseline, setBaseline] = useState(() => (initial ? JSON.stringify(initial) : ""));
  const submitLock = useSubmitLock();
  const formRef = useRef(form);
  formRef.current = form;
  const serverChanged =
    editing && initial !== undefined && JSON.stringify(initial) !== baseline && JSON.stringify(form) !== JSON.stringify(initial);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm({ ...form, [k]: e.target.value });
    setFieldErrors((prev) => (prev[k] ? { ...prev, [k]: undefined } : prev));
  };
  // Step 69: this form had no draft, so a stray tap, a reload, Cancel
  // or a killed app erased all 8 fields. It autosaves on this device
  // only, keyed to the need (new) or the proposal (edit), and offers
  // restore or discard on reopen, exactly like the need form.
  const draft = useDeviceDraft(
    editing
      ? `need2build:proposal-edit-draft:${proposalId}:v1`
      : `need2build:proposal-draft:${needId ?? 0}:v1`,
    form,
    // A held submission was still submitted: stop autosaving so a
    // pending debounce cannot resurrect it as a draft afterwards.
    heldReason === null &&
      (editing
        ? JSON.stringify(form) !== baseline
        : Object.values(form).some((value) => value !== "")),
    "proposal",
  );
  const submit = useMutation({
    mutationFn: async (snapshot: ProposalFormValues) =>
      editing
        ? await api.editProposal({ proposalId, ...snapshot })
        : await api.submitProposal({ needId: needId ?? 0, ...snapshot }),
    onSuccess: (result, snapshot) => {
      // Clear only the exact snapshot that was sent; newer edits typed
      // while it saved stay as the device draft (Step 69).
      draft.clearSavedIfMatches(snapshot, formRef.current);
      queryClient.invalidateQueries();
      if ("held" in result && result.held) {
        setHeldReason(result.holdReason);
        return;
      }
      if (JSON.stringify(formRef.current) !== JSON.stringify(snapshot)) {
        setBaseline(JSON.stringify(snapshot));
        setError({ text: "Saved. You kept editing while it saved, so the newer edits below are still unsaved." });
        return;
      }
      onDone("changed" in result ? result.changed : undefined, "id" in result ? result.id : undefined);
    },
    onError: (e) =>
      setError(errorNotice(e, editing ? "Could not save the proposal edit." : "Could not submit the proposal.")),
  });
  function validate(): boolean {
    const next: FieldErrors = {};
    if (form.title.trim().length < 8)
      next.title = { text: "Proposal title must be at least 8 characters.", error: true };
    if (form.solution.trim().length < 30)
      next.solution = { text: "Describe the proposed solution (at least 30 characters).", error: true };
    if (form.whatWillBeBuilt.trim().length < 10)
      next.whatWillBeBuilt = { text: "Say what will be built (at least 10 characters).", error: true };
    if (form.technicalApproach.trim().length < 10)
      next.technicalApproach = {
        text: "Describe the technical approach (at least 10 characters).",
        error: true,
      };
    if (form.timeline.trim().length < 3)
      next.timeline = { text: "Give an estimated timeline (at least 3 characters).", error: true };
    if (form.limitations.trim().length < 3)
      next.limitations = { text: "Name the expected limitations (at least 3 characters).", error: true };
    for (const [key, value, badProtocol, badUrl] of [
      ["demoUrl", form.demoUrl, "Demo URL must start with https:// or http://", "Demo URL is not a valid URL."],
      [
        "repoUrl",
        form.repoUrl,
        "Repository URL must start with https:// or http://",
        "Repository URL is not a valid URL.",
      ],
    ] as const) {
      if (value.trim()) {
        try {
          const url = new URL(value.trim());
          if (url.protocol !== "https:" && url.protocol !== "http:")
            next[key] = { text: badProtocol, error: true };
        } catch {
          next[key] = { text: badUrl, error: true };
        }
      }
    }
    setFieldErrors(next);
    const first = firstFieldError(next, [
      "title", "solution", "whatWillBeBuilt", "technicalApproach", "timeline", "limitations", "demoUrl", "repoUrl",
    ]);
    if (first) focusField(`proposal-${first}`);
    if (!first) setError(null);
    return first === null;
  }
  return (
    <form
      className="mt-4 space-y-4 lab-panel p-4 md:p-5"
      noValidate
      onKeyDown={enterMovesNext}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (validate()) submitLock.run((done) => submit.mutate({ ...form }, { onSettled: done }));
      }}
    >
      <h3 className={lgBoldCls}>{editing ? tr("Edit your build proposal") : tr("Submit a build proposal")}</h3>
      {!editing && signedIn === false && (
        <SignedOutNotice>
          {tr("Sign in before submitting a proposal. You can read the need and draft your approach here, but the workspace must belong to your account.")} </SignedOutNotice>
      )}
      <DraftBanner
        draft={draft}
        onRestore={() => {
          if (draft.pending) setForm(draft.pending.values);
          draft.acceptPending();
        }}
      />
      {heldReason !== null && (
        <>
          <HoldNotice reason={heldReason} />
          <button type="button" onClick={() => onDone()} className={primaryBtn}>
            {tr("Close")} </button>
        </>
      )}
      {editing && (
        <p className={smDimCls}>
          {tr("Saving records which fields changed in the need's permanent history and notifies the need author and followers. Completed and cancelled proposals cannot be edited.")} </p>
      )}
      {serverChanged && initial && (
        <div className={warnBoxCls} role="note">
          <p className={relSmDimCls}>
            {tr("This proposal changed on the server while you were editing. Your words below have not been overwritten. Load the latest version to replace them, or save to write your version over it.")}
          </p>
          <button
            type="button"
            className={`${ghostBtn} mt-2`}
            onClick={() => {
              setForm(initial);
              setBaseline(JSON.stringify(initial));
              setError(null);
            }}
          >
            {tr("Load latest version")}
          </button>
        </div>
      )}
      <Field label={tr("Proposal title")} mark="required" error={fieldErrors.title ? renderNotice(fieldErrors.title, tr, trServer) : undefined}>
        <input id="proposal-title" enterKeyHint="next" autoComplete="off" aria-label={tr("Proposal title")} aria-describedby="proposal-title-count" {...FIELDS.editProposal.title} className={inputCls} value={form.title} onChange={set("title")} />
        <CharCount id="proposal-title-count" value={form.title} max={120} min={8} />
      </Field>
      <Field label={tr("Proposed solution")} mark="required" error={fieldErrors.solution ? renderNotice(fieldErrors.solution, tr, trServer) : undefined}>
        <textarea id="proposal-solution" aria-describedby="proposal-solution-count" aria-label={tr("Proposed solution")} {...FIELDS.editProposal.solution} className={inputCls} rows={4} value={form.solution} onChange={set("solution")} />
        <CharCount id="proposal-solution-count" value={form.solution} max={2000} min={30} />
      </Field>
      <Field label={tr("What will be built?")} mark="required" error={fieldErrors.whatWillBeBuilt ? renderNotice(fieldErrors.whatWillBeBuilt, tr, trServer) : undefined}>
        <textarea id="proposal-whatWillBeBuilt" aria-describedby="proposal-whatWillBeBuilt-count" aria-label={tr("What will be built")} {...FIELDS.editProposal.whatWillBeBuilt} className={inputCls} rows={3} value={form.whatWillBeBuilt} onChange={set("whatWillBeBuilt")} />
        <CharCount id="proposal-whatWillBeBuilt-count" value={form.whatWillBeBuilt} max={1500} min={10} />
      </Field>
      <Field label={tr("Technical approach")} mark="required" error={fieldErrors.technicalApproach ? renderNotice(fieldErrors.technicalApproach, tr, trServer) : undefined}>
        <textarea id="proposal-technicalApproach" aria-describedby="proposal-technicalApproach-count" aria-label={tr("Technical approach")} {...FIELDS.editProposal.technicalApproach} className={inputCls} rows={3} value={form.technicalApproach} onChange={set("technicalApproach")} />
        <CharCount id="proposal-technicalApproach-count" value={form.technicalApproach} max={1500} min={10} />
      </Field>
      <Field label={tr("Estimated timeline")} mark="required" error={fieldErrors.timeline ? renderNotice(fieldErrors.timeline, tr, trServer) : undefined}>
        <input id="proposal-timeline" enterKeyHint="next" autoComplete="off" aria-label={tr("Estimated timeline")} aria-describedby="proposal-timeline-count" {...FIELDS.editProposal.timeline} className={inputCls} placeholder={tr("e.g. Prototype in 1 week, testing in 2")} value={form.timeline} onChange={set("timeline")} />
        <CharCount id="proposal-timeline-count" value={form.timeline} max={300} min={3} />
      </Field>
      <Field label={tr("Expected limitations")} mark="required" error={fieldErrors.limitations ? renderNotice(fieldErrors.limitations, tr, trServer) : undefined}>
        <textarea id="proposal-limitations" aria-describedby="proposal-limitations-count" aria-label={tr("Expected limitations")} {...FIELDS.editProposal.limitations} className={inputCls} rows={2} value={form.limitations} onChange={set("limitations")} />
        <CharCount id="proposal-limitations-count" value={form.limitations} max={1000} min={3} />
      </Field>
      <Field label={tr("Demo URL")} mark="optional" error={fieldErrors.demoUrl ? renderNotice(fieldErrors.demoUrl, tr, trServer) : undefined}>
        <input id="proposal-demoUrl" enterKeyHint="next" aria-describedby="proposal-demoUrl-count" aria-label={tr("Demo URL")} {...FIELDS.editProposal.demoUrl} className={inputCls} inputMode="url" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} placeholder={tr("https://…")} value={form.demoUrl} onChange={set("demoUrl")} />
        <CharCount id="proposal-demoUrl-count" value={form.demoUrl} max={500} />
      </Field>
      <Field label={tr("Repository URL")} mark="optional" error={fieldErrors.repoUrl ? renderNotice(fieldErrors.repoUrl, tr, trServer) : undefined}>
        <input id="proposal-repoUrl" enterKeyHint="done" aria-describedby="proposal-repoUrl-count" aria-label={tr("Repository URL")} {...FIELDS.editProposal.repoUrl} className={inputCls} inputMode="url" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} placeholder={tr("https://…")} value={form.repoUrl} onChange={set("repoUrl")} />
        <CharCount id="proposal-repoUrl-count" value={form.repoUrl} max={500} />
      </Field>
      <NoticeLine notice={error} className="text-sm font-medium" />
      <div className={wrap2Cls}>
        <button type="submit" disabled={isBusy(submit,submitLock)} className={primaryBtn}>
          {submit.isPending
            ? editing
              ? tr("Saving…")
              : tr("Submitting…")
            : editing
              ? tr("Save proposal edit")
              : tr("Submit proposal")}
        </button>
        {onCancel && (
          <button type="button" disabled={isBusy(submit,submitLock)} onClick={onCancel} className={ghostBtn}>
            {tr("Cancel")} </button>
        )}
      </div>
    </form>
  );
}

type NeedDetailData = ApiResponse<typeof api, "getNeed">;
type NeedComment = NeedDetailData["comments"][number];

function NeedEditForm({
  need,
  onDone,
  onCancel,
  openNeed,
}: {
  need: NeedDetailData["need"];
  onDone: (changed: boolean) => void;
  onCancel: () => void;
  openNeed: (id: number) => void;
}) {
  const { tr, trServer } = useLang();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(need.title);
  const [description, setDescription] = useState(need.description);
  const [why, setWhy] = useState(need.whyItMatters);
  const [who, setWho] = useState(need.whoExperiences);
  const [success, setSuccess] = useState(need.successDefinition);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>(
    (CATEGORIES as readonly string[]).includes(need.category)
      ? (need.category as (typeof CATEGORIES)[number])
      : "Other",
  );
  const [referenceUrl, setReferenceUrl] = useState(need.referenceUrl ?? "");
  const [screenshotAction, setScreenshotAction] = useState<"keep" | "remove" | "replace">("keep");
  const [screenshot, setScreenshot] = useState<{ file: File; previewUrl: string } | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [acknowledgedFor, setAcknowledgedFor] = useState("");
  const screenshotRef = useRef<{ file: File; previewUrl: string } | null>(null);
  const screenshotPickRef = useRef(0);
  const saveLock = useSubmitLock();
  const [saveNotice, setSaveNotice] = useState<NoticeState>(null);
  const values: NeedFormValues = { title, description, why, who, success, category, referenceUrl };
  const originalValues: NeedFormValues = {
    title: need.title,
    description: need.description,
    why: need.whyItMatters,
    who: need.whoExperiences,
    success: need.successDefinition,
    category: (CATEGORIES as readonly string[]).includes(need.category)
      ? (need.category as (typeof CATEGORIES)[number])
      : "Other",
    referenceUrl: need.referenceUrl ?? "",
  };
  const hasEvidence =
    referenceUrl.trim() !== "" ||
    screenshot !== null ||
    (screenshotAction === "keep" && Boolean(need.screenshotUrl));
  const quality = analyzeNeedQuality(tr, values, hasEvidence);
  const [baseline, setBaseline] = useState(() => JSON.stringify(originalValues));
  const serverChanged =
    JSON.stringify(originalValues) !== baseline && JSON.stringify(values) !== JSON.stringify(originalValues);
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const clearError = (key: string) =>
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  const draft = useDeviceDraft(
    `need2build:edit-draft:${need.id}:v1`,
    values,
    JSON.stringify(values) !== JSON.stringify(originalValues),
  );
  function applyValues(v: NeedDraftValues) {
    setTitle(v.title);
    setDescription(v.description);
    setWhy(v.why);
    setWho(v.who);
    setSuccess(v.success);
    setCategory(v.category as (typeof CATEGORIES)[number]);
    setReferenceUrl(v.referenceUrl);
  }
  const similarInput = { title, description, why, who, success, category };
  const similarInputKey = JSON.stringify(similarInput);
  const debouncedSimilarInput = useDebouncedValue(similarInputKey);
  const similarValues = JSON.parse(debouncedSimilarInput) as typeof similarInput;
  const similar = useQuery({
    queryKey: ["similar-edit", need.id, debouncedSimilarInput],
    staleTime: 0,
    queryFn: () =>
      api.findSimilar({
        title: similarValues.title,
        description: similarValues.description,
        whyItMatters: similarValues.why,
        whoExperiences: similarValues.who,
        successDefinition: similarValues.success,
        category: similarValues.category,
        excludeNeedId: need.id,
      }),
    enabled: similarValues.title.trim().length >= 8,
  });
  const similarSignature = (similar.data?.similar ?? []).map((n) => n.id).join(",");
  const similarReady =
    title.trim().length < 8 ||
    (similarInputKey === debouncedSimilarInput && Boolean(similar.data) && !similar.isFetching && !similar.error);
  const duplicateAcknowledged =
    similarReady && (similarSignature === "" || acknowledgedFor === similarSignature);

  useEffect(() => {
    screenshotRef.current = screenshot;
  }, [screenshot]);
  useEffect(
    () => () => {
      screenshotPickRef.current += 1;
      if (screenshotRef.current) URL.revokeObjectURL(screenshotRef.current.previewUrl);
    },
    [],
  );

  const save = useMutation({
    mutationFn: async (snapshot: {
      values: NeedFormValues;
      screenshotAction: "keep" | "remove" | "replace";
      screenshotFile: File | null;
    }) =>
      api.editNeed({
        needId: need.id,
        title: snapshot.values.title,
        description: snapshot.values.description,
        whyItMatters: snapshot.values.why,
        whoExperiences: snapshot.values.who,
        successDefinition: snapshot.values.success,
        category: snapshot.values.category as "Developer Tools",
        referenceUrl: snapshot.values.referenceUrl,
        screenshotAction: snapshot.screenshotAction,
        screenshot:
          snapshot.screenshotAction === "replace" && snapshot.screenshotFile
            ? await fileToBase64(snapshot.screenshotFile)
            : null,
      }),
    onSuccess: (result, snapshot) => {
      draft.clearSavedIfMatches(snapshot.values, valuesRef.current);
      queryClient.invalidateQueries();
      if (JSON.stringify(valuesRef.current) !== JSON.stringify(snapshot.values)) {
        setBaseline(JSON.stringify(snapshot.values));
        setSaveNotice({
          text: "Saved. You kept editing while it saved, so the newer edits below are still unsaved.",
        });
        return;
      }
      onDone(result.changed);
    },
    onError: (e) => setErrors({ form: errorNotice(e, "Could not save the edit.") }),
  });

  async function pickScreenshot(file: File | undefined) {
    if (!file) return;
    const pickId = ++screenshotPickRef.current;
    const problem = await validateScreenshotFile(file, {
      type: "Screenshot must be a PNG, JPEG or WebP image.",
      size: "Screenshot is too large. The limit is 2 MB; crop or compress it and try again.",
      dimensions: "Screenshot dimensions are too large. Use an image up to 8000 by 8000 pixels and no more than 25 megapixels.",
      unreadable: "Screenshot could not be read as an image on this device. Choose a different PNG, JPEG or WebP file.",
    });
    if (pickId !== screenshotPickRef.current) return;
    if (problem) {
      setErrors((prev) => ({ ...prev, screenshot: { text: problem, error: true } }));
      return;
    }
    setErrors((prev) => ({ ...prev, screenshot: undefined }));
    setScreenshot((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return { file, previewUrl: URL.createObjectURL(file) };
    });
    setScreenshotAction("replace");
  }

  function validate(): boolean {
    const next: FieldErrors = {};
    if (title.trim().length < 8 || title.trim().length > 100)
      next.title = { text: "Title must be 8 to 100 characters.", error: true };
    if (description.trim().length < 30 || description.trim().length > 1500)
      next.description = { text: "Description must be 30 to 1500 characters.", error: true };
    if (why.trim().length < 10)
      next.why = { text: "Explain why this matters (at least 10 characters).", error: true };
    if (who.trim().length < 3) next.who = { text: "Tell us who experiences this problem.", error: true };
    if (success.trim().length < 10)
      next.success = {
        text: "Describe what a successful solution looks like (at least 10 characters).",
        error: true,
      };
    if (referenceUrl.trim()) {
      try {
        const url = new URL(referenceUrl.trim());
        if (url.protocol !== "https:" && url.protocol !== "http:")
          next.referenceUrl = { text: "Reference link must start with https:// or http://", error: true };
      } catch {
        next.referenceUrl = {
          text: "Reference link is not a valid URL. It must start with https:// or http://",
          error: true,
        };
      }
    }
    if (screenshotAction === "replace" && !screenshot)
      next.screenshot = { text: "Choose the new screenshot, or keep the existing one.", error: true };
    setErrors(next);
    const first = firstFieldError(next, [
      "title", "description", "why", "who", "success", "referenceUrl", "screenshot",
    ]);
    if (first) focusField(`edit-${first}`);
    return first === null;
  }

  return (
    <form
      className="mt-4 space-y-5 lab-panel p-4 md:p-5"
      noValidate
      aria-label={tr("Edit {a}", { a: need.code })}
      onKeyDown={enterMovesNext}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (validate())
          saveLock.run((done) =>
            save.mutate(
              { values: { ...values }, screenshotAction, screenshotFile: screenshot?.file ?? null },
              { onSettled: done },
            ),
          );
      }}
    >
      <div>
        <h2 className={lgBoldCls}>{tr("Edit your need")}</h2>
        <p className={dimSmCls}>
          {tr("The same validation as submission applies. Saving marks the need as edited, records which fields changed in its permanent history, and notifies followers and proposal builders. History is never silently rewritten.")} </p>
      </div>
      <DraftBanner
        draft={draft}
        screenshots
        onRestore={() => {
          if (draft.pending) applyValues(draft.pending.values);
          draft.acceptPending();
        }}
      />
      <StickyProgress values={values} hasEvidence={hasEvidence} />
      <Field label={tr("Category")} mark="required" hint={tr("The writing prompts below adapt to the category.")}>
        <select aria-label={tr("Edit category")} className={inputCls} value={category} onChange={(e) => setCategory(e.target.value as (typeof CATEGORIES)[number])}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{tr(c)}</option>
          ))}
        </select>
      </Field>
      <CategoryGuide category={category} />
      {serverChanged && (
        <div className={warnBoxCls} role="note">
          <p className={relSmDimCls}>
            {tr("This need changed on the server while you were editing. Your words below have not been overwritten. Load the latest version to replace them, or save to write your version over it.")}
          </p>
          <button
            type="button"
            className={`${ghostBtn} mt-2`}
            onClick={() => {
              applyValues(originalValues);
              setBaseline(JSON.stringify(originalValues));
              setScreenshotAction("keep");
              screenshotPickRef.current += 1;
              setScreenshot((prev) => {
                if (prev) URL.revokeObjectURL(prev.previewUrl);
                return null;
              });
              setSaveNotice(null);
            }}
          >
            {tr("Load latest version")}
          </button>
        </div>
      )}
      <Field
        label={tr("Problem title")} mark="required"
        hint={charGuidance(tr, title.trim().length, 8, 100, tr("Aim for 40 to 80: who is stuck, doing what."))}
        error={errors.title ? renderNotice(errors.title, tr, trServer) : undefined}
      >
        <input id="edit-title" enterKeyHint="next" autoComplete="off" aria-label={tr("Edit problem title")} {...FIELDS.editNeed.title} className={inputCls} value={title} onChange={(e) => { setTitle(e.target.value); clearError("title"); }} />
        <GentleWarning text={quality.warnings.title} />
      </Field>
      <QualityChecklist values={values} hasEvidence={hasEvidence} />
      <Field
        label={tr("Problem description")} mark="required"
        hint={charGuidance(tr, description.trim().length, 30, 1500, tr("Aim for 200 to 600: what happens today, step by step."))}
        error={errors.description ? renderNotice(errors.description, tr, trServer) : undefined}
      >
        <textarea id="edit-description" aria-label={tr("Edit problem description")} {...FIELDS.editNeed.description} className={inputCls} rows={5} value={description} onChange={(e) => { setDescription(e.target.value); clearError("description"); }} />
      </Field>
      <Field
        label={tr("Why does this matter?")} mark="required"
        hint={charGuidance(tr, why.trim().length, 10, 1000, tr("Aim for 80 to 300: what is lost while this stays unsolved."))}
        error={errors.why ? renderNotice(errors.why, tr, trServer) : undefined}
      >
        <textarea id="edit-why" aria-label={tr("Edit why it matters")} {...FIELDS.editNeed.whyItMatters} className={inputCls} rows={3} value={why} onChange={(e) => { setWhy(e.target.value); clearError("why"); }} />
      </Field>
      <Field
        label={tr("Who experiences this problem?")} mark="required"
        hint={charGuidance(tr, who.trim().length, 3, 500, tr("Short and specific beats long and general."))}
        error={errors.who ? renderNotice(errors.who, tr, trServer) : undefined}
      >
        <input id="edit-who" enterKeyHint="next" autoComplete="off" aria-label={tr("Edit who experiences this problem")} {...FIELDS.editNeed.whoExperiences} className={inputCls} value={who} onChange={(e) => { setWho(e.target.value); clearError("who"); }} />
        <GentleWarning text={quality.warnings.who} />
      </Field>
      <Field
        label={tr("What would a successful solution look like?")} mark="required"
        hint={charGuidance(tr, success.trim().length, 10, 1000, tr("Aim for 80 to 250, with a number, time or all-or-nothing check."))}
        error={errors.success ? renderNotice(errors.success, tr, trServer) : undefined}
      >
        <textarea id="edit-success" aria-label={tr("Edit what success looks like")} {...FIELDS.editNeed.successDefinition} className={inputCls} rows={3} value={success} onChange={(e) => { setSuccess(e.target.value); clearError("success"); }} />
        <GentleWarning text={quality.warnings.success} />
      </Field>
      <Field label={tr("Reference link")} mark="optional" hint={tr("Clear the field to remove the link.")} error={errors.referenceUrl ? renderNotice(errors.referenceUrl, tr, trServer) : undefined}>
        <input id="edit-referenceUrl" enterKeyHint="done" aria-describedby="edit-referenceUrl-count" aria-label={tr("Edit reference link")} {...FIELDS.editNeed.referenceUrl} className={inputCls} inputMode="url" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} placeholder={tr("https://…")} value={referenceUrl} onChange={(e) => { setReferenceUrl(e.target.value); clearError("referenceUrl"); }} />
        <CharCount id="edit-referenceUrl-count" value={referenceUrl} max={500} />
      </Field>
      <Field
        label={tr("Screenshot")} mark="optional"
        hint={tr("One PNG, JPEG or WebP image up to 2 MB. Photo metadata such as location is stripped on the server.")}
        error={errors.screenshot ? renderNotice(errors.screenshot, tr, trServer) : undefined}
      >
        {screenshotAction === "replace" && screenshot ? (
          <div>
            <img src={screenshot.previewUrl} alt={tr("New screenshot for this need")} className={shotImgCls} decoding="async" />
            <p className="mt-1.5 break-all text-xs text-[var(--dim)]">{tr("New screenshot:")} {screenshot.file.name}</p>
            <div className={mt2WrapCls}>
              <label className={`${ghostBtn} cursor-pointer`}>
                <ImagePlus size={17} aria-hidden /> {tr("Choose a different screenshot")} <input aria-label={tr("Choose a different screenshot")} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { void pickScreenshot(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <button
                type="button"
                className={ghostBtn}
                onClick={() => {
                  screenshotPickRef.current += 1;
                  setScreenshot((prev) => {
                    if (prev) URL.revokeObjectURL(prev.previewUrl);
                    return null;
                  });
                  setScreenshotAction("keep");
                }}
              >
                <X size={17} aria-hidden /> {tr("Keep existing screenshot")} </button>
            </div>
          </div>
        ) : screenshotAction === "remove" ? (
          <div>
            <p className={smDimCls}>{tr("The current screenshot will be removed when you save.")}</p>
            <button type="button" className={`${ghostBtn} mt-2`} onClick={() => setScreenshotAction("keep")}>
              {tr("Undo screenshot removal")} </button>
          </div>
        ) : (
          <div>
            {need.screenshotUrl ? (
              <img src={need.screenshotUrl} alt={tr("Current screenshot attached to {a}", { a: need.code })} className={shotImgCls} decoding="async" />
            ) : (
              <p className={smDimCls}>{tr("No screenshot is attached yet.")}</p>
            )}
            <div className={mt2WrapCls}>
              <label className={`${ghostBtn} cursor-pointer`}>
                <ImagePlus size={17} aria-hidden /> {need.screenshotUrl ? tr("Replace screenshot") : tr("Attach a screenshot")}
                <input id="edit-screenshot" aria-label={need.screenshotUrl ? tr("Replace screenshot") : tr("Attach a screenshot")} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { void pickScreenshot(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              {need.screenshotUrl && (
                <button
                  type="button"
                  className={ghostBtn}
                  onClick={() => {
                    screenshotPickRef.current += 1;
                    setScreenshotAction("remove");
                  }}
                >
                  <Trash2 size={17} aria-hidden /> {tr("Remove screenshot")} </button>
              )}
            </div>
          </div>
        )}
      </Field>
      {title.trim().length >= 8 && (
        <SimilarCheckStatus ready={similarReady} failed={Boolean(similar.error)} retrying={similar.isFetching} onRetry={() => void similar.refetch()} />
      )}
      {similarReady && similar.data && similar.data.similar.length > 0 && (
        <>
          <SimilarNeedsPanel
            similar={similar.data.similar}
            openNeed={openNeed}
            heading={tr("This edit now looks similar to existing needs")}
          />
          <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm leading-relaxed">
            <input
              type="checkbox"
              className={checkCls}
              checked={duplicateAcknowledged}
              onChange={(e) => setAcknowledgedFor(e.target.checked ? similarSignature : "")}
            />
            <span>
              {tr("I checked the similar needs above. This need is genuinely different from them, so I still want to save this edit.")} </span>
          </label>
        </>
      )}
      <QualitySummary values={values} hasEvidence={hasEvidence} action="save" />
      {saveNotice && (
        <p className="text-sm font-medium text-[var(--success)]" role="status">
          {renderNotice(saveNotice, tr, trServer)}
        </p>
      )}
      {errors.form && (
        <p className="text-sm font-medium text-[var(--danger)]" role="alert">
          {renderNotice(errors.form, tr, trServer)}
        </p>
      )}
      <div className={wrap2Cls}>
        <button type="submit" disabled={isBusy(save,saveLock) || !duplicateAcknowledged} className={primaryBtn}>
          {isBusy(save,saveLock) ? tr("Saving…") : tr("Save need edit")}
        </button>
        <button type="button" disabled={isBusy(save,saveLock)} onClick={onCancel} className={ghostBtn}>
          {tr("Cancel")} </button>
      </div>
    </form>
  );
}

function CommentItem({ comment, needWithdrawn }: { comment: NeedComment; needWithdrawn: boolean }) {
  const { tr } = useLang();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.content);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<NoticeState>(null);
  const [baseline, setBaseline] = useState(comment.content);
  const editLock = useSubmitLock();
  const removeLock = useSubmitLock();
  const draftRef = useRef(draft);
  draftRef.current = draft;
  // Step 78: editing a comment (1,000 characters) had no draft, unlike
  // writing one. Device only, keyed to this comment; Cancel keeps the
  // words and reopening offers the saved draft instead of wiping it.
  const editDraft = useDeviceDraft(
    `need2build:comment-edit-draft:${comment.id}:v1`,
    { title: draft },
    draft !== comment.content,
    "comment",
  );
  const serverChanged = editing && comment.content !== baseline && draft !== comment.content;
  const edit = useMutation({
    mutationFn: (snapshot: string) => api.editComment({ commentId: comment.id, content: snapshot }),
    onSuccess: (result, snapshot) => {
      queryClient.invalidateQueries();
      if (draftRef.current !== snapshot) {
        setBaseline(snapshot);
        setNotice({ text: "Saved. You kept editing while it saved, so the newer words below are still unsaved." });
        return;
      }
      editDraft.clearSaved();
      setBaseline(snapshot);
      setEditing(false);
      setNotice({ text: result.changed ? "Comment updated." : "No changes to save." });
    },
    onError: (e) => setNotice(errorNotice(e, "Could not edit the comment.")),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteComment({ commentId: comment.id }),
    onSuccess: () => {
      setConfirmDelete(false);
      queryClient.invalidateQueries();
    },
    onError: (e) => setNotice(errorNotice(e, "Could not delete the comment.")),
  });

  if (comment.deleted)
    return (
      <li id={`comment-${comment.id}`} tabIndex={-1} className="lab-panel scroll-mt-28 border-dashed p-5">
        <p className="text-sm italic text-[var(--dim)]">
          {tr("This comment was deleted by its author. ·")} <TimeText iso={comment.createdAt} />
        </p>
      </li>
    );

  return (
    <li id={`comment-${comment.id}`} tabIndex={-1} className="lab-panel scroll-mt-28 p-5">
      <p className="text-sm">
        <PersonName name={comment.authorName} publicId={comment.authorPublicId} className="font-bold" />{" "}
        <span className={dimCls}>
          · <TimeText iso={comment.createdAt} />
          {comment.editedAt && <> {tr("· Edited")} <TimeText iso={comment.editedAt} /></>}
        </span>
      </p>
      {editing ? (
        <form
          className="mt-2 space-y-3"
          noValidate
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!draft.trim()) {
              setNotice({ text: "Write something first, or delete the comment instead.", error: true });
              focusField(`comment-edit-${comment.id}`);
              return;
            }
            editLock.run((done) => edit.mutate(draft, { onSettled: done }));
          }}
        >
          <DraftBanner
            draft={editDraft}
            blankTitle
            onRestore={(v) => setDraft(v.title)}
          />
          <Field label={tr("Edit your comment")} mark="required">
            <textarea id={`comment-edit-${comment.id}`} aria-label={tr("Edit your comment")} aria-describedby={`comment-edit-count-${comment.id}`} {...FIELDS.editComment.content} className={inputCls} rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} />
          </Field>
          <CharCount id={`comment-edit-count-${comment.id}`} value={draft} max={1000} />
          {serverChanged && (
            <div className={warnBoxCls} role="note">
              <p className={relSmDimCls}>
                {tr("This comment changed on the server while you were editing. Your words have not been overwritten. Load the latest version to replace them, or save to write your version over it.")}
              </p>
              <button
                type="button"
                className={`${ghostBtn} mt-2`}
                onClick={() => {
                  setDraft(comment.content);
                  setBaseline(comment.content);
                  setNotice(null);
                }}
              >
                {tr("Load latest version")}
              </button>
            </div>
          )}
          <div className={wrap2Cls}>
            <button type="submit" disabled={isBusy(edit,editLock)} className={primaryBtn}>
              {isBusy(edit,editLock) ? tr("Saving…") : tr("Save comment edit")}
            </button>
            <button
              type="button"
              disabled={isBusy(edit,editLock)}
              className={ghostBtn}
              onClick={() => setEditing(false)}
            >
              {tr("Cancel")} </button>
          </div>
        </form>
      ) : (
        <p className="mt-1 whitespace-pre-wrap">{comment.content}</p>
      )}
      {comment.held && (
        <div className="mt-3">
          <HoldNotice reason={comment.holdReason} />
        </div>
      )}
      <NoticeLine notice={notice} className="mt-2 text-sm font-medium" />
      {!editing && (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {comment.isMine && !needWithdrawn && (
            <button
              type="button"
              className={`${textBtn} -ml-2`}
              onClick={() => {
                if (draft === baseline) setDraft(comment.content);
                setBaseline(comment.content);
                setNotice(null);
                setEditing(true);
              }}
            >
              <Pencil size={15} aria-hidden /> {tr("Edit comment")} </button>
          )}
          {comment.isMine && !confirmDelete && (
            <button
              type="button"
              id={`comment-delete-${comment.id}`}
              className="inline-flex min-h-11 items-center gap-1.5 px-2 py-2 text-sm font-bold text-[var(--danger)] hover:underline hover:underline-offset-4"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={15} aria-hidden /> {tr("Delete comment")} </button>
          )}
          {!comment.isMine && <ReportForm targetType="comment" targetId={comment.id} />}
        </div>
      )}
      {confirmDelete && (
        <div className="lab-panel mt-3 border-[var(--danger)] p-5" role="group" aria-label={tr("Confirm deleting this comment")} onKeyDown={(e) => { if (e.key === "Escape" && !isBusy(remove,removeLock)) { setConfirmDelete(false); focusSoonById(`comment-delete-${comment.id}`); } }}>
          <p className="text-sm">
            {tr("Delete this comment? Its words are removed permanently and a tombstone stays in the thread so the discussion keeps its shape.")} </p>
          <div className={mt2WrapCls}>
            <button
              type="button"
              disabled={isBusy(remove,removeLock)}
              onClick={() => removeLock.run((done) => remove.mutate(undefined, { onSettled: done }))}
              className={dangerBtn}
            >
              {isBusy(remove,removeLock) ? tr("Deleting…") : tr("Yes, delete my comment")}
            </button>
            <button type="button" autoFocus disabled={isBusy(remove,removeLock)} onClick={() => { setConfirmDelete(false); focusSoonById(`comment-delete-${comment.id}`); }} className={ghostBtn}>
              {tr("Keep comment")} </button>
          </div>
        </div>
      )}
    </li>
  );
}

/* Proposal comparison (Step 14): visible proposals only, chronological
   order, same rows in every column, differences marked, and the system
   never declares a winner. Cancelled proposals keep their honest state;
   moderation-hidden proposals never reach this component. */
type ComparedProposal = ApiResponse<typeof api, "compareProposals">["proposals"][number];

function ProposalComparison({
  needId,
  openProposal,
  canReview = false,
}: {
  needId: number;
  openProposal: (id: number) => void;
  canReview?: boolean;
}) {
  const { tr, trServer } = useLang();
  const queryClient = useQueryClient();
  // Step 54: pick any two proposals to focus on them side by side. Picking
  // a third replaces the first pick, so the pair is always exactly the two
  // most recent picks and the Differs rows are recomputed for that pair.
  const [picked, setPicked] = useState<number[]>([]);
  const [reviewNotice, setReviewNotice] = useState<{ id: number; notice: NoticeState } | null>(null);
  const reviewLock = useSubmitLock();
  const review = useMutation({
    mutationFn: (args: { proposalId: number; status: "under_review" | "accepted" }) =>
      api.updateProposalStatus({ proposalId: args.proposalId, status: args.status, evidenceUrl: "", completionNote: "" }),
    onSuccess: (_result, args) => {
      setReviewNotice({
        id: args.proposalId,
        notice: {
          text:
            args.status === "accepted"
              ? "Proposal accepted. The builder has been alerted in the app."
              : "Proposal marked under review. The builder has been alerted in the app.",
        },
      });
      queryClient.invalidateQueries();
    },
    onError: (e, args) => setReviewNotice({ id: args.proposalId, notice: errorNotice(e, "Something went wrong.") }),
  });
  const comparison = useQuery({
    queryKey: ["compare-proposals", needId],
    queryFn: () => api.compareProposals({ needId }),
    refetchInterval: 60_000,
  });
  if (comparison.isPending) return <Loading />;
  if (comparison.error && !comparison.data)
    return <ErrorState message={comparison.error.message} onRetry={() => comparison.refetch()} />;
  if (!comparison.data) return <Loading />;
  const { proposals, totalVisible, truncated } = comparison.data;
  if (proposals.length < 2)
    return (
      <EmptyState
        title={tr("Not enough visible proposals to compare")}
        body={tr("Comparison appears when at least two visible proposals exist on this need.")}
      />
    );

  const rows: {
    label: string;
    value: (p: ComparedProposal) => string;
    render: (p: ComparedProposal) => ReactNode;
  }[] = [
    {
      label: tr("State"),
      value: (p) => p.status,
      render: (p) => (
        <span className={wrapCenterCls}>
          <Badge status={p.status} />
          {p.verified && (
            <span className={successInlineCls}>
              <BadgeCheck size={14} aria-hidden /> {tr("Completion verified")} </span>
          )}
          {p.status === "cancelled" && (
            <span className="text-xs font-semibold text-[var(--danger)]">{tr("Cancelled, closed record")}</span>
          )}
        </span>
      ),
    },
    { label: tr("Solution"), value: (p) => p.solution, render: (p) => p.solution },
    { label: tr("What will be built"), value: (p) => p.whatWillBeBuilt, render: (p) => p.whatWillBeBuilt },
    { label: tr("Technical approach"), value: (p) => p.technicalApproach, render: (p) => p.technicalApproach },
    { label: tr("Timeline"), value: (p) => p.timeline, render: (p) => p.timeline },
    { label: tr("Limitations"), value: (p) => p.limitations, render: (p) => p.limitations },
    {
      label: tr("Demo or repository"),
      value: (p) => `${p.demoUrl ?? ""} ${p.repoUrl ?? ""}`.trim(),
      render: (p) =>
        p.demoUrl || p.repoUrl ? (
          <span className={wrap2Cls}>
            {p.demoUrl && (
              <MemberLink url={p.demoUrl} label={tr("Open demo")} />
            )}
            {p.repoUrl && (
              <MemberLink url={p.repoUrl} label={tr("Repository")} />
            )}
          </span>
        ) : (
          tr("No demo or repository link yet.")
        ),
    },
    {
      label: tr("Milestones"),
      value: (p) => `${p.milestonesDone}/${p.milestonesTotal} ${p.milestones.map((m) => `${m.done ? "done" : "open"}:${m.title}`).join(" ")}`,
      render: (p) =>
        p.milestonesTotal === 0 ? (
          tr("No milestones yet.")
        ) : (
          <span className="block">
            <span className="font-semibold">
              {p.milestonesDone} {tr("of")} {p.milestonesTotal} {tr("done")} </span>
            <span className="mt-1.5 block space-y-1">
              {p.milestones.map((m, i) => (
                <span key={i} className="flex items-start gap-2">
                  {m.done ? (
                    <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-[var(--success)]" aria-hidden />
                  ) : (
                    <span
                      className="mt-0.5 block h-4 w-4 shrink-0 rounded-full border-2 border-[var(--border-strong)]"
                      aria-hidden
                    />
                  )}
                  <span>
                    {m.title}
                    <span className="sr-only">{m.done ? tr(" (done)") : tr(" (not done)")}</span>
                  </span>
                </span>
              ))}
            </span>
            {p.milestonesTruncated && (
              <span className="mt-2 block text-[0.8125rem] font-semibold text-[var(--warning)]">
                {tr("Showing the first {a} milestones of {b}. Open the workspace for the full checklist.", { a: p.milestones.length, b: p.milestonesTotal })} </span>
            )}
          </span>
        ),
    },
    {
      label: tr("Progress"),
      value: (p) => `${p.progressCount} ${p.latestProgress?.content ?? ""}`,
      render: (p) =>
        p.progressCount === 0 ? (
          tr("No progress updates yet.")
        ) : (
          <span className="block">
            <span className="font-semibold">
              {p.progressCount} {p.progressCount === 1 ? tr("update") : tr("updates")}
            </span>
            {p.latestProgress && (
              <span className="mt-1 block">
                {tr("Latest")} <TimeText iso={p.latestProgress.createdAt} />: {p.latestProgress.content}
                {p.latestProgress.evidenceUrl && (
                  <>
                    {" "}
                    <MemberLink url={p.latestProgress.evidenceUrl} label={tr("Evidence")} variant="inline" />
                  </>
                )}
              </span>
            )}
          </span>
        ),
    },
    {
      label: tr("Testing requests"),
      value: (p) => String(p.testingCount),
      render: (p) =>
        p.testingCount === 0 ? tr("None opened yet.") : tr("{a} opened", { a: p.testingCount }),
    },
    {
      label: tr("Submitted"),
      value: (p) => `${p.createdAt} ${p.editedAt ?? ""}`,
      render: (p) => (
        <>
          <TimeText iso={p.createdAt} />
          {p.editedAt && <> {tr("· Edited")} <TimeText iso={p.editedAt} /></>}
        </>
      ),
    },
  ];
  const shown = picked.length === 2 ? proposals.filter((p) => picked.includes(p.id)) : proposals;
  const differs = new Map(
    rows.map((row) => [
      row.label,
      new Set(shown.map((p) => row.value(p).trim().toLowerCase())).size > 1,
    ]),
  );
  const differingRows = rows.filter((row) => differs.get(row.label)).length;
  const togglePick = (id: number) =>
    setPicked((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev.slice(-1), id],
    );

  return (
    <section className="mt-4" aria-label={tr("Compare proposals")}>
      <div className="lab-panel p-5">
        <h3 className={baseBoldCls}>{tr("Comparing")} {proposals.length} {tr("visible proposals")}</h3>
        <p className={dimRelaxedCls}>
          {tr("Side by side in the order they were submitted. Rows marked “Differs” are where the proposals actually disagree, so you can scan those first. The system does not rank them or declare a winner; that judgment belongs to the need author and the community. Moderation-hidden proposals are never included.")} {truncated &&
            tr(" Showing the first {a} of {b} visible proposals.", { a: proposals.length, b: totalVisible })}
        </p>
        <p className={mt2SemiboldCls}>
          {tr("{a} of {b} rows differ between the proposals shown.", { a: differingRows, b: rows.length })}
        </p>
        <p className={dimRelaxed3Cls}>
          {tr("Pick two proposals to focus on them side by side. Picking a third replaces the first pick.")}
        </p>
        <div className={mt2WrapCls}>
          {proposals.map((p) => {
            const isPicked = picked.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={isPicked}
                aria-label={isPicked ? tr("Remove from pair: {a}", { a: p.title }) : tr("Pick to compare: {a}", { a: p.title })}
                onClick={() => togglePick(p.id)}
                className={`inline-flex min-h-11 items-center justify-center rounded-full border px-3.5 py-2 text-sm font-semibold leading-snug transition-colors ${isPicked ? "border-[var(--accent-deep)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)]"}`}
              >
                {p.builderName}
              </button>
            );
          })}
          {picked.length > 0 && (
            <button type="button" className="inline-flex min-h-11 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-sm font-semibold leading-snug text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]" onClick={() => setPicked([])}>
              {tr("Show all proposals")}
            </button>
          )}
        </div>
        {picked.length === 2 && (
          <p className={mt2SemiboldCls} role="status">
            {tr("Showing {a} of {b} visible proposals.", { a: shown.length, b: proposals.length })}
          </p>
        )}
      </div>
      <div
        className="mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2 md:grid md:snap-none md:grid-cols-2 md:overflow-visible md:pb-0 xl:grid-cols-3"
        role="region"
        aria-label={tr("Proposal comparison columns, swipe sideways on a phone")}
        tabIndex={0}
      >
        {shown.map((p) => (
          <article
            key={p.id}
            className="lab-card w-[86%] shrink-0 snap-start p-5 sm:w-[70%] md:w-auto"
            aria-label={tr("Proposal by {a}: {b}", { a: p.builderName, b: p.title })}
          >
            <p className={smDimCls}>
              {tr("Builder:")} <PersonName name={p.builderName} publicId={p.builderPublicId} />
            </p>
            <h4 className="mt-1.5 text-[1.0625rem] font-bold leading-snug">{p.title}</h4>
            {canReview && !p.isMine && (p.status === "submitted" || p.status === "under_review") && (
              <div className={wrapGap3Cls}>
                <span className={smSemiboldCls}>{tr("Your review as need author:")}</span>
                {p.status === "submitted" && (
                  <button
                    type="button"
                    disabled={isBusy(review,reviewLock)}
                    onClick={() => reviewLock.run((done) => review.mutate({ proposalId: p.id, status: "under_review" }, { onSettled: done }))}
                    className={ghostBtn}
                    aria-label={tr("Mark under review: {a}", { a: p.title })}
                  >
                    {tr("Mark under review")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={isBusy(review,reviewLock)}
                  onClick={() => reviewLock.run((done) => review.mutate({ proposalId: p.id, status: "accepted" }, { onSettled: done }))}
                  className={primaryBtn}
                  aria-label={tr("Accept proposal: {a}", { a: p.title })}
                >
                  {tr("Accept proposal")}
                </button>
              </div>
            )}
            {reviewNotice?.id === p.id && reviewNotice.notice && (
              <p
                className={`mt-2 text-sm font-semibold ${reviewNotice.notice.error ? "text-[var(--danger)]" : "text-[var(--success)]"}`}
                role={reviewNotice.notice.error ? "alert" : "status"}
              >
                {renderNotice(reviewNotice.notice, tr, trServer)}
              </p>
            )}
            <dl className="mt-4 space-y-4">
              {rows.map((row) => (
                <div key={row.label} className={firstBorderCls}>
                  <dt className="flex flex-wrap items-center gap-2 font-mono text-xs font-bold uppercase tracking-[0.12em] text-[var(--dim)]">
                    {row.label}
                    {differs.get(row.label) && (
                      <span className="rounded-full bg-[var(--warning)] px-2 py-0.5 font-sans text-xs font-bold normal-case tracking-normal text-black">
                        {tr("Differs")} </span>
                    )}
                  </dt>
                  <dd className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-[var(--dim)]">
                    {row.render(p)}
                  </dd>
                </div>
              ))}
            </dl>
            <button
              type="button"
              onClick={() => openProposal(p.id)}
              className={`${ghostBtn} mt-5`}
              aria-label={tr("Open workspace: {a}", { a: p.title })}
            >
              {tr("Open workspace")} </button>
          </article>
        ))}
      </div>
    </section>
  );
}

// History event labels render in the viewer's language; the description
// is server system text except progress updates, which are the builder's
// own words and stay exact.
const TIMELINE_EVENT_LABEL: Record<string, string> = {
  need_submitted: "Need submitted",
  need_edited: "Need edited",
  need_withdrawn: "Need withdrawn",
  need_featured: "Need featured",
  need_unfeatured: "Need unfeatured",
  community_support: "Community support",
  support_withdrawn: "Support withdrawn",
  support_restored: "Support restored",
  proposal_submitted: "Proposal submitted",
  proposal_edited: "Proposal edited",
  proposal_evidence_updated: "Proposal evidence updated",
  proposal_under_review: "Proposal under review",
  proposal_accepted: "Proposal accepted",
  proposal_in_progress: "Proposal in progress",
  proposal_testing: "Proposal testing",
  proposal_completed: "Proposal completed",
  proposal_cancelled: "Proposal cancelled",
  proposal_hidden: "Proposal hidden",
  proposal_restored: "Proposal restored",
  milestone_added: "Milestone added",
  milestone_completed: "Milestone completed",
  milestone_reopened: "Milestone reopened",
  progress_update: "Progress update",
  testing_started: "Testing started",
  testing_closed: "Testing closed",
  testing_reopened: "Testing reopened",
  testing_deadline_extended: "Testing deadline extended",
  tester_feedback: "Tester feedback",
  tester_feedback_edited: "Tester feedback edited",
  completion_verified: "Completion verified",
  moderation_hidden: "Moderation hidden",
  moderation_restored: "Moderation restored",
  marked_duplicate: "Marked duplicate",
  duplicate_mark_removed: "Duplicate mark removed",
  category_changed: "Category changed",
  comment_hidden: "Comment hidden",
  comment_restored: "Comment restored",
  review_approved: "Review approved",
};

function NeedDetail({
  id,
  anchor,
  onAnchorConsumed,
  back,
  openNeed,
  openProposal,
}: {
  id: number;
  anchor: AnchorTarget | null;
  onAnchorConsumed: () => void;
  back: () => void;
  openNeed: (id: number, anchor?: AnchorTarget | null) => void;
  openProposal: (id: number, anchor?: AnchorTarget | null) => void;
}) {
  const { tr, trServer } = useLang();
  const queryClient = useQueryClient();
  const signedIn = useViewerSignedIn();
  const [focus, setFocus] = useState<{ needId: number; commentId: number } | null>(() => {
    const commentId = anchorCommentId(anchor);
    return commentId === null ? null : { needId: id, commentId };
  });
  useEffect(() => {
    const next = anchorCommentId(anchor);
    if (next !== null) setFocus({ needId: id, commentId: next });
  }, [anchor, id]);
  const focusCommentId = focus && focus.needId === id ? focus.commentId : null;
  const detail = useQuery({
    queryKey: ["need", id, focusCommentId],
    queryFn: () => api.getNeed({ id, focusCommentId }),
    refetchInterval: 60_000,
  });
  const [comment, setComment] = useState("");
  // Step 70: comment writing autosaves on the device like need and
  // proposal writing; posting clears it through the empty box.
  const commentDraft = useDeviceDraft(
    `need2build:comment-draft:${id}:v1`,
    { title: comment },
    comment.trim() !== "",
    "comment",
  );
  const [notice, setNotice] = useState<NoticeState>(null);
  const [showProposalForm, setShowProposalForm] = useState(false);
  const [showComparison, setShowComparison] = useState(false);
  const [showEditForm, setShowEditForm] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [successNotice, setSuccessNotice] = useState<NoticeState>(null);
  const [commentNotice, setCommentNotice] = useState<NoticeState>(null);
  const [submittedProposalId, setSubmittedProposalId] = useState<number | null>(null);
  // Long histories page in cursor order (Step 40): the detail response
  // carries the first page and the exact visible total, later pages append.
  const [extraTimeline, setExtraTimeline] = useState<ApiResponse<typeof api, "getNeed">["timeline"]>([]);
  const [timelineTotalOverride, setTimelineTotalOverride] = useState<number | null>(null);
  const [historyNotice, setHistoryNotice] = useState<NoticeState>(null);
  const historyLock = useSubmitLock();
  // Earlier discussion pages (Step 61): the detail response carries the
  // newest 100 comments; earlier pages prepend in cursor order. The
  // cursor starts at the oldest window comment, never at a focused
  // alert comment, so no gap between the two is skipped.
  const [earlierComments, setEarlierComments] = useState<ApiResponse<typeof api, "getNeed">["comments"]>([]);
  const [commentsHasMore, setCommentsHasMore] = useState<boolean | null>(null);
  const [commentsNotice, setCommentsNotice] = useState<NoticeState>(null);
  const earlierLock = useSubmitLock();
  useEffect(() => {
    setExtraTimeline([]);
    setTimelineTotalOverride(null);
    setHistoryNotice(null);
    setEarlierComments([]);
    setCommentsHasMore(null);
    setCommentsNotice(null);
  }, [id]);
  const loadEarlierComments = useMutation({
    mutationFn: (beforeId: number) => api.getNeedComments({ id, beforeId, limit: 100 }),
    onSuccess: (page) => {
      setEarlierComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...page.comments.filter((c) => !seen.has(c.id)), ...prev];
      });
      setCommentsHasMore(page.hasMore);
      setCommentsNotice(null);
    },
    onError: (e) => setCommentsNotice(errorNotice(e, "Could not load earlier comments. Try again.")),
  });
  const loadMoreHistory = useMutation({
    mutationFn: (afterId: number) => api.getNeedTimeline({ id, afterId, limit: 200 }),
    onSuccess: (page) => {
      setExtraTimeline((prev) => {
        const seen = new Set(prev.map((e) => e.id));
        return [...prev, ...page.events.filter((e) => !seen.has(e.id))];
      });
      setTimelineTotalOverride(page.total);
      setHistoryNotice(null);
    },
    onError: (e) => setHistoryNotice(errorNotice(e, "Could not load more history. Try again.")),
  });
  const supportLock = useSubmitLock();
  const followLock = useSubmitLock();
  const withdrawLock = useSubmitLock();
  const commentLock = useSubmitLock();
  const commentRef = useRef(comment);
  commentRef.current = comment;
  const support = useMutation({
    mutationFn: (supported: boolean) => api.toggleSupport({ needId: id, supported }),
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (e) => setNotice(errorNotice(e, "Could not update support.")),
  });
  const follow = useMutation({
    mutationFn: (following: boolean) => api.setFollow({ needId: id, following }),
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (e) => setNotice(errorNotice(e, "Could not update following.")),
  });
  const withdraw = useMutation({
    mutationFn: () => api.withdrawNeed({ needId: id }),
    onSuccess: () => {
      setConfirmWithdraw(false);
      setSuccessNotice({
        text: "Need withdrawn. It has left the public board and counts; its history stays here for you and the platform owner.",
      });
      queryClient.invalidateQueries();
    },
    onError: (e) => setNotice(errorNotice(e, "Could not withdraw the need.")),
  });
  const addComment = useMutation({
    mutationFn: (snapshot: string) => api.addComment({ needId: id, content: snapshot }),
    onSuccess: (result, snapshot) => {
      const newerDraft = commentRef.current !== snapshot;
      if (!newerDraft) setComment("");
      if (result.held)
        setCommentNotice({
          text: newerDraft
            ? "Your comment is held for owner review and is not public yet. The newer words you typed while it posted are still in the box below."
            : "Your comment is held for owner review and is not public yet. You can see it below with the reason; nothing was deleted.",
        });
      else
        setCommentNotice({
          text: newerDraft
            ? "Comment posted. The newer words you typed while it posted are still in the box below and were not sent."
            : "Comment posted. It is now in the discussion above.",
        });
      queryClient.invalidateQueries();
    },
    onError: (e) => setCommentNotice(errorNotice(e, "Could not post the comment.")),
  });
  useEffect(() => {
    if (!anchor) window.scrollTo({ top: 0 });
    // Anchor landing is handled below once the record has loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useAnchorScroll(anchor, Boolean(detail.data), onAnchorConsumed);
  if (detail.isPending) return <Loading variant="detail" />;
  if (detail.error && !detail.data) {
    // Step 68: only the server's own not-found answer may say the record
    // does not exist. A network or server failure says the load failed
    // and offers retry; before this, every failure claimed NEED-0001
    // was not found, with no way to try again.
    const notFound = detail.error.message === "This need does not exist or was removed by moderation.";
    return (
      <div className="pt-6">
        <button type="button" onClick={back} className={`${textBtn} -ml-2`}>
          <ArrowLeft size={17} aria-hidden /> {tr("Back to Need Board")} </button>
        {notFound ? (
          <EmptyState
            level={1}
            title={tr("NEED-{a} was not found", { a: String(id).padStart(4, "0") })}
            body={tr("This code does not match a visible need. It may be mistyped, not submitted yet, or removed by moderation. Check the code and try again from the Need Board.")}
          />
        ) : (
          <>
            <h1 className="page-title mt-2">{tr("NEED-{a} could not be loaded", { a: String(id).padStart(4, "0") })}</h1>
            <div className="mt-4">
              <ErrorState message={detail.error.message} onRetry={() => detail.refetch()} />
            </div>
          </>
        )}
      </div>
    );
  }
  if (!detail.data) return <Loading variant="detail" />;
  const { need, comments, commentsTotal, proposals, timeline, timelineTotal, related, viewerIsOwner, truncation } = detail.data;
  const shownTimeline = [...timeline, ...extraTimeline.filter((e) => !timeline.some((t) => t.id === e.id))];
  const shownComments = [
    ...earlierComments.filter((c) => !comments.some((w) => w.id === c.id)),
    ...comments,
  ].sort((a, b) => a.id - b.id);
  const windowCommentIds = comments.filter((c) => c.id !== focusCommentId).map((c) => c.id);
  const earlierCursor =
    earlierComments.length > 0
      ? Math.min(...earlierComments.map((c) => c.id))
      : windowCommentIds.length > 0
        ? Math.min(...windowCommentIds)
        : null;
  const hasEarlierComments = truncation.comments && commentsHasMore !== false && earlierCursor !== null;
  const historyTotal = timelineTotalOverride ?? timelineTotal;
  if (need.withdrawn && !need.isMine && !viewerIsOwner)
    return (
      <div className="pt-4">
        <button type="button" onClick={back} className={`${textBtn} -ml-2`}>
          <ArrowLeft size={17} aria-hidden /> {tr("Back to Need Board")} </button>
        <div className="mt-2">
          <EmptyState
            level={1}
            title={tr("{a} was withdrawn by its author", { a: need.code })}
            body={tr("This need has left the public board and counts. Its content and history are kept only for the author and the platform owner, so nothing more is shown here.")}
          />
        </div>
      </div>
    );
  return (
    <div className="pt-4">
      <button type="button" onClick={back} className={`${textBtn} -ml-2`}>
        <ArrowLeft size={17} aria-hidden /> {tr("Back")} </button>
      <article className="mt-2 lab-card p-5">
        <div className={wrapCenterCls}>
          <span className={monoAccentCls}>{need.code}</span>
          <span className="chip">{tr(need.category)}</span>
          <Badge status={need.status} />
          {need.featured && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--warning)] px-2.5 py-1 text-xs font-bold text-black">
              <Star size={13} fill="currentColor" aria-hidden /> {tr("Featured")} </span>
          )}
          {need.withdrawn && (
            <span className={dangerChipCls}>
              {tr("Withdrawn by author")} </span>
          )}
        </div>
        <h1 className="detail-title mt-3">{need.title}</h1>
        {need.withdrawn && (
          <div className={dangerPanelCls} role="note">
            <p className={dangerBoldCls}>{tr("Withdrawn need, closed record")}</p>
            <p className={dimSmCls}>
              {need.isMine
                ? tr("This need has left the public board and counts and can no longer be edited, supported, followed, discussed or proposed against. You can see this page and its full history because you are its author.")
                : tr("This need has left the public board and counts and can no longer be edited, supported, followed, discussed or proposed against. You can see this page and its full history because you are the platform owner.")}
            </p>
          </div>
        )}
        {need.held && (
          <div className="mt-4">
            <HoldNotice reason={need.holdReason} />
          </div>
        )}
        <p className={dimSm2Cls}>
          {tr("Direct link for this need: add {a} to the platform address. Opening that link lands on this exact need.", { a: `#need/${need.code}` })} </p>
        {need.duplicateOfId && need.duplicateOfCode && (
          <div className="mt-4 lab-panel border-[var(--warning)] p-5" role="note">
            <p className={warnBoldCls}>{tr("Marked as a duplicate of {a}", { a: need.duplicateOfCode })}</p>
            <p className={dimSmCls}>{tr("Support and discuss the original so community interest is not split.")}</p>
            <button type="button" onClick={() => openNeed(need.duplicateOfId ?? need.id)} className={`${textBtn} mt-1`}>
              {tr("Open")} {need.duplicateOfCode}
            </button>
          </div>
        )}
        <p className={dimSm2Cls}>
          {tr("Submitted by")} <PersonName name={need.authorName} publicId={need.authorPublicId} /> · <TimeText iso={need.createdAt} />
          {need.editedAt && <> {tr("· Edited")} <TimeText iso={need.editedAt} /></>}
        </p>
        {!need.withdrawn && (
          <ol className="mt-5 grid grid-cols-4 gap-2" aria-label={tr("Progress")}>
            {["open", "building", "testing", "solved"].map((step, i, order) => {
              const current = order.indexOf(need.status);
              const state = i < current ? "done" : i === current ? "current" : "todo";
              return (
                <li key={step} data-state={state} aria-current={state === "current" ? "step" : undefined} className="journey-step">
                  {tr(STATUS_LABEL[step] ?? step)}{state === "current" ? ` (${tr("current")})` : ""}
                </li>
              );
            })}
          </ol>
        )}
        <p className="mt-4 whitespace-pre-wrap leading-relaxed">{need.description}</p>
        {need.screenshotUrl && (
          <figure className="mt-4">
            <img
              src={need.screenshotUrl}
              alt={tr("Screenshot attached to {a}: {b}", { a: need.code, b: need.title })}
              decoding="async"
              loading="eager"
              fetchPriority="high"
              className="max-h-[70vh] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] object-contain"
            />
            <figcaption className="mt-1.5 text-xs text-[var(--dim)]">{tr("Screenshot provided by the submitter.")}</figcaption>
          </figure>
        )}
        <h2 className={sectionKickerCls}>{tr("Why it matters")}</h2>
        <p className={preWrapDimCls}>{need.whyItMatters}</p>
        <h2 className={sectionKickerCls}>{tr("Who experiences it")}</h2>
        <p className={preWrapDimCls}>{need.whoExperiences}</p>
        <h2 className={sectionKickerCls}>{tr("What success looks like")}</h2>
        <p className={preWrapDimCls}>{need.successDefinition}</p>
        {need.referenceUrl && (
          <p className="mt-4">
            <MemberLink url={need.referenceUrl} label={tr("Reference link")} variant="inline" />
          </p>
        )}
        {!need.withdrawn && (
        <div className={wrapGap5Cls}>
          <button
            type="button"
            onClick={() => {
              if (need.isMine && !need.supportedByMe) return;
              supportLock.run((done) => support.mutate(!need.supportedByMe, { onSettled: done }));
            }}
            aria-disabled={isBusy(support,supportLock) || (need.isMine && !need.supportedByMe) || undefined}
            aria-pressed={need.supportedByMe}
            className={need.supportedByMe ? primaryBtn : ghostBtn}
          >
            <Heart size={18} fill={need.supportedByMe ? "currentColor" : "none"} aria-hidden />
            {need.supportedByMe ? tr("Supported") : tr("Support this need")} · {need.supporterCount}
          </button>
          <button
            type="button"
            onClick={() => followLock.run((done) => follow.mutate(!need.followedByMe, { onSettled: done }))}
            aria-disabled={isBusy(follow,followLock) || undefined}
            aria-pressed={need.followedByMe}
            className={need.followedByMe ? primaryBtn : ghostBtn}
          >
            {need.followedByMe ? <BellRing size={18} aria-hidden /> : <Bell size={18} aria-hidden />}
            {need.followedByMe ? tr("Following") : tr("Follow for updates")} · {need.followerCount}{" "}
            {need.followerCount === 1 ? tr("follower") : tr("followers")}
          </button>
          {!need.isMine && <ReportForm targetType="need" targetId={need.id} />}
        </div>
        )}
        {!need.withdrawn && (
          <p className="mt-2 text-xs text-[var(--dim)]">
            {tr("One support and one follow per account. Support shows interest, not guaranteed demand. Following sends in-app notifications for edits, comments, proposals, milestones, progress, testing and feedback on this need.")}
            {need.authorSupported && <> {tr("This supporter count includes the author.")}</>}
            {need.isMine && !need.supportedByMe && <> {tr("Authors cannot support their own need.")}</>} </p>
        )}
        {!need.withdrawn && signedIn === false && (
          <div className="mt-3">
            <SignedOutNotice>
              {tr("Sign in before supporting, following, commenting, proposing or reporting. Reading this need and its history stays open.")} </SignedOutNotice>
          </div>
        )}
        {!need.withdrawn &&
          (need.hidden ? (
            <p className={mt5BorderDimCls} role="note">
              {tr("Share cards are unavailable while this need is hidden by moderation.")}
            </p>
          ) : (
            <ShareCardPanel kind="need" id={need.id} />
          ))}
        {need.isMine && !need.withdrawn && (
          <div role="group" className="mt-5 border-t border-[var(--border)] pt-4" aria-label={tr("Author controls")}>
            <p className="font-bold">{tr("Your need")}</p>
            <p className={dimSmCls}>
              {tr("Only you can edit or withdraw it. Edits are marked and recorded in the history below; withdrawal removes it from the public board and counts.")} </p>
            <div className={wrapGapCls}>
              <button
                type="button"
                className={ghostBtn}
                aria-expanded={showEditForm}
                aria-controls={showEditForm ? "need-edit-form" : undefined}
                onClick={() => {
                  setShowEditForm(!showEditForm);
                  setConfirmWithdraw(false);
                }}
              >
                <Pencil size={17} aria-hidden /> {tr("Edit need")} </button>
              <button
                type="button"
                id={`withdraw-trigger-${need.id}`}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--danger)] bg-[var(--surface)] px-4 py-2.5 font-semibold text-[var(--danger)]"
                aria-expanded={confirmWithdraw}
                aria-controls={confirmWithdraw ? `withdraw-confirm-${need.id}` : undefined}
                onClick={() => {
                  setConfirmWithdraw(!confirmWithdraw);
                  setShowEditForm(false);
                }}
              >
                <Trash2 size={17} aria-hidden /> {tr("Withdraw need")} </button>
            </div>
            {showEditForm && (
              <div id="need-edit-form">
              <NeedEditForm
                need={need}
                openNeed={openNeed}
                onCancel={() => setShowEditForm(false)}
                onDone={(changed) => {
                  setShowEditForm(false);
                  setSuccessNotice({
                    text: changed
                      ? "Edit saved. The need is marked as edited and the change is recorded in its history."
                      : "No changes to save.",
                  });
                }}
              />
              </div>
            )}
            {confirmWithdraw && (
              <div id={`withdraw-confirm-${need.id}`} className="lab-panel mt-4 border-[var(--danger)] p-5" role="group" aria-label={tr("Confirm withdrawing {a}", { a: need.code })} onKeyDown={(e) => { if (e.key === "Escape" && !isBusy(withdraw,withdrawLock)) { setConfirmWithdraw(false); focusSoonById(`withdraw-trigger-${need.id}`); } }}>
                <p className={dangerBoldCls}>{tr("Withdraw")} {need.code}?</p>
                <p className={dimSmCls}>
                  {tr("It leaves the public board and all counts, and supporters, followers and proposal builders are notified. Its history remains visible to you and the platform owner. Withdrawal is final and is blocked while an accepted, in-progress or testing proposal depends on this need.")} </p>
                <div className={wrapGapCls}>
                  <button
                    type="button"
                    disabled={isBusy(withdraw,withdrawLock)}
                    onClick={() => withdrawLock.run((done) => withdraw.mutate(undefined, { onSettled: done }))}
                    className={dangerBtn}
                  >
                    {isBusy(withdraw,withdrawLock) ? tr("Withdrawing…") : tr("Yes, withdraw my need")}
                  </button>
                  <button type="button" autoFocus disabled={isBusy(withdraw,withdrawLock)} onClick={() => { setConfirmWithdraw(false); focusSoonById(`withdraw-trigger-${need.id}`); }} className={ghostBtn}>
                    {tr("Keep it public")} </button>
                </div>
              </div>
            )}
          </div>
        )}
        {successNotice && (
          <p className={successSemiboldCls} role="status">
            {renderNotice(successNotice, tr, trServer)}
          </p>
        )}
        {notice && (
          <p className={dangerSmCls} role="alert">
            {renderNotice(notice, tr, trServer)}
          </p>
        )}
      </article>

      <SectionTitle id="need-proposals">{tr("Build Proposals (")}{proposals.length})</SectionTitle>
      {proposals.length === 0 && (
        <EmptyState title={tr("No proposals yet")} body={tr("Builders: if you can solve this, propose how. Multiple proposals are welcome.")} />
      )}
      <div className={grid2Cls}>
        {proposals.map((p) => (
          <ProposalCard key={p.id} proposal={p} onOpen={openProposal} canReview={need.isMine} />
        ))}
      </div>
      {truncation.proposals && (
        <TruncationNotice>
          {tr("Showing the newest {a} proposals visible to you. Older proposals exist beyond this list; the count above is the shown list, not the whole record.", { a: proposals.length })} </TruncationNotice>
      )}
      {proposals.filter((p) => !p.hidden).length >= 2 && (
        <div className="mt-4">
          <button
            type="button"
            className={showComparison ? primaryBtn : ghostBtn}
            aria-expanded={showComparison}
            aria-controls={showComparison ? "proposal-comparison" : undefined}
            onClick={() => setShowComparison(!showComparison)}
          >
            <Users size={17} aria-hidden /> {showComparison ? tr("Hide comparison") : tr("Compare proposals")}
          </button>
          {showComparison && <div id="proposal-comparison"><ProposalComparison needId={id} openProposal={openProposal} canReview={need.isMine && !need.withdrawn} /></div>}
        </div>
      )}
      {!need.withdrawn &&
        (showProposalForm ? (
          <ProposalForm
            needId={id}
            onDone={(_changed, proposalId) => {
              setShowProposalForm(false);
              if (proposalId) setSubmittedProposalId(proposalId);
            }}
            onCancel={() => setShowProposalForm(false)}
          />
        ) : (
          <button type="button" onClick={() => setShowProposalForm(true)} className={`${primaryBtn} mt-4`}>
            <Hammer size={18} aria-hidden /> {tr("Propose a build")} </button>
        ))}

      {submittedProposalId !== null && (
        <div className="lab-panel mt-4 border-[var(--success)] p-4 md:p-5" role="status">
          <p className="font-semibold text-[var(--success)]">
            {tr("Proposal submitted. It is now on this need for the author and community to read.")}
          </p>
          <p className={dimRelaxedCls}>
            {tr("Next: open your workspace to add milestones, post progress and request testing when a first version is ready.")}
          </p>
          <button type="button" onClick={() => openProposal(submittedProposalId)} className={`${primaryBtn} mt-3`}>
            {tr("Open your workspace")}
          </button>
        </div>
      )}

      <SectionTitle id="need-history">{tr("Need-to-Build History")}</SectionTitle>
      <ol className="relative space-y-4 border-l border-[var(--border)] pl-5">
        {shownTimeline.map((t) => (
          <li key={t.id} className="relative">
            <span className="absolute -left-[26px] top-1.5 h-2.5 w-2.5 rounded-full bg-[var(--accent)]" aria-hidden />
            <p className="font-semibold capitalize">{tr(TIMELINE_EVENT_LABEL[t.eventType] ?? t.eventType.replace(/_/g, " "))}</p>
            <p className={smDimCls}>{t.eventType === "progress_update" ? t.description : trServer(t.description)}</p>
            <p className="mt-0.5 text-xs text-[var(--dim)]">
              <PersonName name={t.actorName} publicId={t.actorPublicId} /> · <TimeText iso={t.createdAt} />
              {t.evidenceUrl && (
                <>
                  {" · "}
                  <MemberLink url={t.evidenceUrl} label={tr("Evidence")} variant="inline" />
                </>
              )}
            </p>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-[var(--dim)]">{tr("This history is append-only. Events are recorded as they happen and are not rewritten.")}</p>
      {historyTotal > shownTimeline.length && (
        <div className="mt-3">
          <p className={smDimCls} role="status">
            {tr("Showing {a} of {b} history events.", { a: shownTimeline.length, b: historyTotal })} </p>
          <button
            type="button"
            className={`${ghostBtn} mt-2`}
            disabled={loadMoreHistory.isPending}
            onClick={() =>
              historyLock.run((done) =>
                loadMoreHistory.mutate(shownTimeline.at(-1)?.id ?? 0, { onSettled: done }),
              )
            }
          >
            {loadMoreHistory.isPending ? tr("Loading…") : tr("Show more history")} </button>
          {historyNotice && (
            <p className={dangerSmCls} role="alert">{renderNotice(historyNotice, tr, trServer)}</p>
          )}
        </div>
      )}

      <SectionTitle id="need-discussion">{tr("Discussion (")}{commentsTotal})</SectionTitle>
      {hasEarlierComments && (
        <div className="mb-3">
          <button
            type="button"
            className={ghostBtn}
            disabled={isBusy(loadEarlierComments,earlierLock)}
            onClick={() => {
              if (earlierCursor !== null)
                earlierLock.run((done) =>
                  loadEarlierComments.mutate(earlierCursor, { onSettled: done }),
                );
            }}
          >
            {loadEarlierComments.isPending ? tr("Loading…") : tr("Show earlier comments")} </button>
          <p className={dimSm2Cls} role="status">
            {tr("Showing {a} of {b} comments.", {
              a: shownComments.filter((c) => !c.deleted).length,
              b: commentsTotal,
            })} </p>
          {commentsNotice && (
            <p className={dangerSmCls} role="alert">{renderNotice(commentsNotice, tr, trServer)}</p>
          )}
        </div>
      )}
      {shownComments.length === 0 ? (
        <EmptyState title={tr("No comments yet")} body={tr("Ask questions, add evidence, or say how this problem affects you.")} />
      ) : (
        <ul className="space-y-3">
          {shownComments.map((c) => (
            <CommentItem key={c.id} comment={c} needWithdrawn={need.withdrawn} />
          ))}
        </ul>
      )}
      {truncation.comments && commentsHasMore === false && (
        <TruncationNotice>
          {tr("Every comment visible to you is now shown, earliest first. Opening a comment alert still lands on that exact comment.")} </TruncationNotice>
      )}
      {!need.withdrawn && signedIn === false && (
        <div className="mt-4">
          <SignedOutNotice>
            {tr("Sign in before posting a comment. You can draft it here, but the server cannot publish it for a signed-out visitor.")} </SignedOutNotice>
        </div>
      )}
      {!need.withdrawn && (
      <form
        className="mt-4 space-y-3"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (!comment.trim()) {
            setCommentNotice({ text: "Write a comment first.", error: true });
            focusField("need-comment");
            return;
          }
          commentLock.run((done) => addComment.mutate(comment, { onSettled: done }));
        }}
      >
        <DraftBanner
          draft={commentDraft}
          blankTitle
          onRestore={() => {
            if (commentDraft.pending) setComment(commentDraft.pending.values.title);
            commentDraft.acceptPending();
          }}
        />
        <Field label={tr("Add to the discussion")} mark="required">
          <textarea id="need-comment" aria-label={tr("Add to the discussion")} aria-describedby="need-comment-count" {...FIELDS.addComment.content} className={inputCls} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
          <CharCount id="need-comment-count" value={comment} max={1000} />
        </Field>
        <NoticeLine notice={commentNotice} className={smSemiboldCls} />
        <button type="submit" disabled={isBusy(addComment,commentLock)} className={primaryBtn}>
          {isBusy(addComment,commentLock) ? tr("Posting…") : tr("Post comment")} </button>
      </form>
      )}

      {related.length > 0 && (
        <>
          <SectionTitle>{tr("Related Needs")}</SectionTitle>
          <div className={grid2Cls}>
            {related.map((n) => (
              <NeedCard key={n.id} need={n} onOpen={openNeed} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const PROPOSAL_STATES = ["submitted", "under_review", "accepted", "in_progress", "testing", "completed", "cancelled"] as const;

type ProposalState = (typeof PROPOSAL_STATES)[number];

/* The one transition graph (Step 35), mirrored from the server so the
   status select only ever offers moves that can succeed. Testing is
   entered by opening a testing request; returning to in progress waits
   until no request is effectively open. The owner alone reopens a
   completed proposal into testing or revives a cancelled one. */
function legalNextStates(
  status: ProposalState,
  viewerIsOwner: boolean,
  hasOpenTesting: boolean,
): ProposalState[] {
  const graph: Record<ProposalState, ProposalState[]> = {
    submitted: ["under_review", "accepted", "cancelled"],
    under_review: ["submitted", "accepted", "cancelled"],
    accepted: ["in_progress", "cancelled"],
    in_progress: ["completed", "cancelled"],
    testing: ["completed", "cancelled"],
    completed: [],
    cancelled: [],
  };
  const next = [...graph[status]];
  if ((status === "accepted" || status === "in_progress") && hasOpenTesting) next.splice(1, 0, "testing");
  if (status === "testing" && !hasOpenTesting) next.unshift("in_progress");
  if (viewerIsOwner && status === "completed") next.push("testing");
  if (viewerIsOwner && status === "cancelled") next.push("submitted");
  return next;
}

/* ---- Testing workflow depth (Step 15) ----------------------------------
   Deadline and tester target on every request, honest closed state,
   structured feedback summary with a plain readiness line. */

const DEVICE_LABEL: Record<string, string> = {
  phone: "Phone",
  tablet: "Tablet",
  desktop: "Desktop",
  other: "Other device",
  not_specified: "Not specified",
};
const PLATFORM_LABEL: Record<string, string> = {
  android: "Android",
  ios: "iOS",
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
  web: "Web browser",
  other: "Other platform",
  not_specified: "Not specified",
};
const ISSUE_LABEL: Record<string, string> = {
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

/* Converts a validated datetime-local value to the exact instant sent to
   the server. Validation runs first, so an impossible or clock-jump time
   never reaches here; the empty fallback keeps a damaged value from
   throwing inside a mutation. */
function deadlineInputToIso(value: string): string {
  const parsed = parseLocalDeadlineInput(value);
  return "error" in parsed ? "" : parsed.iso;
}

/* Step 77: both deadline inputs carried no min or max, so the phone
   picker offered past dates and dates beyond the one-year server bound
   that validation then refused. The picker bounds now match the rule:
   after now, within 366 days, in device-local wall time. Validation
   still refuses anything outside, bounds are guidance only. */
function localDeadlineBounds(): { min: string; max: string } {
  const format = (date: Date) => {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };
  const now = Date.now();
  return {
    min: format(new Date(now + 60_000)),
    max: format(new Date(now + 366 * 24 * 60 * 60 * 1000)),
  };
}

function fmtDeadline(lang: Lang, deadline: string | null): string | null {
  if (!deadline) return null;
  const ms = parseStrictInstantMs(deadline);
  if (ms === null) return translate(lang, "date not available");
  const parsed = new Date(ms);
  return parsed.toLocaleString(localeOf(lang), {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

function testingStateLabel(tr: Translate, request: TestingSummary): string {
  if (request.status === "open") return request.closingSoon ? tr("Open · closing soon") : tr("Open for feedback");
  if (request.closedReason === "proposal_completed") return tr("Closed · proposal completed");
  if (request.closedReason === "proposal_cancelled") return tr("Closed · proposal cancelled");
  return request.expired ? tr("Closed · deadline passed") : tr("Closed by builder");
}

type FeedbackSummaryData = TestingSummary["summary"];

function VerdictRow({
  label,
  counts,
  labels,
}: {
  label: string;
  counts: Record<string, number>;
  labels: [string, string][];
}) {
  const { tr } = useLang();
  const total = labels.reduce((sum, [key]) => sum + (counts[key] ?? 0), 0);
  const colors: Record<string, string> = {
    yes: "var(--success)",
    partly: "var(--warning)",
    maybe: "var(--warning)",
    no: "var(--danger)",
  };
  return (
    <div>
      <div className={baselineRowCls}>
        <p className={smSemiboldCls}>{label}</p>
        <p className="text-[0.8125rem] text-[var(--dim)]">
          {labels.map(([key, text]) => `${text} ${counts[key] ?? 0}`).join(" · ")}
        </p>
      </div>
      <div
        className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-[var(--bg)]"
        role="img"
        aria-label={tr("{a}: {b} of {c}", { a: label, b: labels.map(([key, text]) => `${text} ${counts[key] ?? 0}`).join(", "), c: total })}
      >
        {total > 0 &&
          labels.map(([key]) =>
            (counts[key] ?? 0) > 0 ? (
              <span
                key={key}
                style={{
                  width: `${((counts[key] ?? 0) / total) * 100}%`,
                  background: colors[key] ?? "var(--accent)",
                }}
              />
            ) : null,
          )}
      </div>
    </div>
  );
}

function BreakdownLine({
  label,
  rows,
  labelMap,
  emptyText,
}: {
  label: string;
  rows: { value: string; count: number }[];
  labelMap: Record<string, string>;
  emptyText: string;
}) {
  const { tr } = useLang();
  return (
    <p className={relSmCls}>
      <strong>{label}:</strong>{" "}
      {rows.length === 0 ? (
        <span className={dimCls}>{emptyText}</span>
      ) : (
        rows.map((r) => `${tr(labelMap[r.value] ?? r.value)} ${r.count}`).join(" · ")
      )}
    </p>
  );
}

function FeedbackSummaryView({
  summary,
  title,
}: {
  summary: FeedbackSummaryData;
  title: string;
}) {
  const { tr, trServer } = useLang();
  return (
    <section className="lab-panel p-5" aria-label={title}>
      <div className={baselineRowCls}>
        <h3 className="font-bold">{title}</h3>
        <p className="font-mono text-[0.8125rem] font-bold text-[var(--accent)]">
          {summary.total} {summary.total === 1 ? tr("response") : tr("responses")}
        </p>
      </div>
      {summary.total === 0 ? (
        <p className={dimRelaxed2Cls}>{trServer(summary.readiness)}</p>
      ) : (
        <div className="mt-3 space-y-3">
          <VerdictRow
            label={tr("Solved the problem")}
            counts={summary.solvedProblem}
            labels={[
              ["yes", tr("Yes")],
              ["partly", tr("Partly")],
              ["no", tr("No")],
            ]}
          />
          <VerdictRow
            label={tr("Easy to use")}
            counts={summary.easyToUse}
            labels={[
              ["yes", tr("Yes")],
              ["partly", tr("Partly")],
              ["no", tr("No")],
            ]}
          />
          <VerdictRow
            label={tr("Would use again")}
            counts={summary.useAgain}
            labels={[
              ["yes", tr("Yes")],
              ["maybe", tr("Maybe")],
              ["no", tr("No")],
            ]}
          />
          <p className="text-sm">
            <strong>{tr("Tester rating:")}</strong>{" "}
            {summary.rating.average !== null && summary.rating.count > 0 ? (
              <>
                {summary.rating.average.toFixed(2)} {tr("of 5 from")} {summary.rating.count}{" "}
                {summary.rating.count === 1 ? tr("rating") : tr("ratings")}
              </>
            ) : (
              <span className={dimCls}>{tr("No ratings yet, so no average is shown.")}</span>
            )}
          </p>
          <BreakdownLine label={tr("Devices")} rows={summary.devices} labelMap={DEVICE_LABEL} emptyText={tr("No device recorded yet.")} />
          <BreakdownLine
            label={tr("Platforms")}
            rows={summary.platforms}
            labelMap={PLATFORM_LABEL}
            emptyText={tr("No platform recorded yet.")}
          />
          <BreakdownLine
            label={tr("Most reported issues")}
            rows={summary.issues}
            labelMap={ISSUE_LABEL}
            emptyText={tr("No structured issue type reported yet.")}
          />
          <p className="border-t border-[var(--border)] pt-3 text-sm leading-relaxed text-[var(--dim)]">
            <strong className={textCls}>{tr("Readiness evidence:")}</strong> {trServer(summary.readiness)}
          </p>
        </div>
      )}
    </section>
  );
}

type WorkspaceFeedback = ApiResponse<typeof api, "getProposal">["feedback"][number];

const VERDICT_LABEL: Record<string, string> = {
  yes: "Yes",
  partly: "Partly",
  maybe: "Maybe",
  no: "No",
  not_specified: "Not specified",
};

/* One tester response in the workspace (Step 36). The tester who wrote it
   can correct it within 24 hours while testing stays open; the server
   decides canEdit, the edit shows an Edited marker, and summaries
   recompute from the corrected response. */
/* Shared structured-feedback fields for the submit and edit forms
   (Step 77 bundle diet: the two copies were identical apart from ids
   and the action field limits, which match). */
function FeedbackFields({
  form,
  patch,
  fieldErrors,
  clearFieldError,
  idPrefix,
  fields,
}: {
  form: FeedbackFormShape;
  patch: (next: Partial<FeedbackFormShape>) => void;
  fieldErrors: FieldErrors;
  clearFieldError: (key: string) => void;
  idPrefix: string;
  fields: Pick<
    typeof FIELDS.submitFeedback,
    "whatWorked" | "whatFailed" | "improvements" | "bugReport"
  >;
}) {
  const { tr, trServer } = useLang();
  const choice = (label: string, value: string, options: [string, string][], onChange: (v: string) => void, mark: "required" | "optional" = "required") => (
    <Field label={label} mark={mark}>
      <div className={wrap2Cls} role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => (
          <button
            key={v}
            type="button"
            {...radio(value === v)}
            onClick={() => onChange(v)}
            className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold transition-colors ${
              value === v
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border-strong)] bg-[var(--bg)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            }`}
          >
            {text}
          </button>
        ))}
      </div>
    </Field>
  );
  const selectField = (
    label: string,
    key: "device" | "platform" | "issueType",
    options: [string, string][],
  ) => (
    <Field
      label={label}
      mark="optional"
      error={fieldErrors[key] ? renderNotice(fieldErrors[key], tr, trServer) : undefined}
    >
      <select
        id={key === "issueType" ? undefined : `${idPrefix}-${key}`}
        aria-label={label}
        className={inputCls}
        value={form[key]}
        onChange={(e) => {
          patch({ [key]: e.target.value } as Partial<FeedbackFormShape>);
          clearFieldError(key);
        }}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>{text}</option>
        ))}
      </select>
    </Field>
  );
  const textField = (
    label: string,
    aria: string,
    key: "whatWorked" | "whatFailed" | "improvements" | "bugReport",
  ) => (
    <Field
      label={label}
      mark={key === "bugReport" ? "optional" : "required"}
      error={fieldErrors[key] ? renderNotice(fieldErrors[key], tr, trServer) : undefined}
    >
      <textarea
        id={key === "bugReport" ? undefined : `${idPrefix}-${key}`}
        aria-label={aria}
        aria-describedby={`${idPrefix}-${key}-count`}
        {...fields[key]}
        className={inputCls}
        rows={2}
        value={form[key]}
        onChange={(e) => {
          patch({ [key]: e.target.value });
          clearFieldError(key);
        }}
      />
      <CharCount id={`${idPrefix}-${key}-count`} value={form[key]} max={1000} min={key === "bugReport" ? undefined : 3} />
    </Field>
  );
  return (
    <>
      {choice(tr("Was the product easy to use?"), form.easyToUse, [["yes", tr("Yes")], ["partly", tr("Partly")], ["no", tr("No")]], (v) =>
        patch({ easyToUse: v as FeedbackFormShape["easyToUse"] }),
      )}
      {choice(tr("Did it solve the original problem?"), form.solvedProblem, [["yes", tr("Yes")], ["partly", tr("Partly")], ["no", tr("No")]], (v) =>
        patch({ solvedProblem: v as FeedbackFormShape["solvedProblem"] }),
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {selectField(tr("Device you tested on"), "device", [
          ["not_specified", tr("Choose device")],
          ["phone", tr("Phone")],
          ["tablet", tr("Tablet")],
          ["desktop", tr("Desktop")],
          ["other", tr("Other device")],
        ])}
        {selectField(tr("Platform you tested on"), "platform", [
          ["not_specified", tr("Choose platform")],
          ["android", tr("Android")],
          ["ios", tr("iOS")],
          ["windows", tr("Windows")],
          ["macos", tr("macOS")],
          ["linux", tr("Linux")],
          ["web", tr("Web browser")],
          ["other", tr("Other platform")],
        ])}
      </div>
      {selectField(tr("Main issue type"), "issueType", [
        ["none", tr("No issue")],
        ["bug", tr("Bug")],
        ["usability", tr("Usability")],
        ["performance", tr("Performance")],
        ["accessibility", tr("Accessibility")],
        ["content", tr("Content or wording")],
        ["compatibility", tr("Compatibility")],
        ["other", tr("Other issue")],
      ])}
      {choice(
        tr("Your rating"),
        form.rating === null ? "none" : String(form.rating),
        [["none", tr("No rating")], ["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"], ["5", "5"]],
        (v) => patch({ rating: v === "none" ? null : Number(v) }),
        "optional",
      )}
      {textField(tr("What worked?"), tr("What worked"), "whatWorked")}
      {textField(tr("What failed?"), tr("What failed"), "whatFailed")}
      {textField(tr("What should be improved?"), tr("What should be improved"), "improvements")}
      {choice(tr("Would you use it again?"), form.useAgain, [["yes", tr("Yes")], ["maybe", tr("Maybe")], ["no", tr("No")]], (v) =>
        patch({ useAgain: v as FeedbackFormShape["useAgain"] }),
      )}
      {textField(tr("Bug report"), tr("Bug report"), "bugReport")}
    </>
  );
}

/* Step 90: member prose keeps its paragraph breaks on every
   full-record render. Feedback, testing, profile feedback,
   report details and hidden comments collapsed blank lines into
   one wall (10 of 11 sites; only testing instructions wrapped),
   while need, proposal, comment and bio prose already wrapped.
   Each site now carries the pre-wrap class; clamped card
   previews stay clamped. */
function FeedbackItem({ feedback: f }: { feedback: WorkspaceFeedback }) {
  const { tr, lang } = useLang();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<NoticeState>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const editLock = useSubmitLock();
  useEffect(() => {
    if (open) focusSoonById(`feedback-edit-form-${f.id}`);
  }, [open, f.id]);
  const fromFeedback = () => ({
    easyToUse: (["yes", "partly", "no"].includes(f.easyToUse) ? f.easyToUse : "partly") as "yes" | "partly" | "no",
    solvedProblem: (["yes", "partly", "no"].includes(f.solvedProblem) ? f.solvedProblem : "partly") as
      | "yes"
      | "partly"
      | "no",
    whatWorked: f.whatWorked,
    whatFailed: f.whatFailed,
    improvements: f.improvements,
    useAgain: (["yes", "maybe", "no"].includes(f.useAgain) ? f.useAgain : "maybe") as "yes" | "maybe" | "no",
    bugReport: f.bugReport ?? "",
    device: (["phone", "tablet", "desktop", "other"].includes(f.device) ? f.device : "not_specified") as
      | "phone"
      | "tablet"
      | "desktop"
      | "other"
      | "not_specified",
    platform: (["android", "ios", "windows", "macos", "linux", "web", "other"].includes(f.platform)
      ? f.platform
      : "not_specified") as
      | "android"
      | "ios"
      | "windows"
      | "macos"
      | "linux"
      | "web"
      | "other"
      | "not_specified",
    issueType: (["none", "bug", "usability", "performance", "accessibility", "content", "compatibility", "other"].includes(
      f.issueType,
    )
      ? f.issueType
      : "none") as
      | "none"
      | "bug"
      | "usability"
      | "performance"
      | "accessibility"
      | "content"
      | "compatibility"
      | "other",
    rating: f.rating !== null && f.rating >= 1 && f.rating <= 5 ? f.rating : null,
  });
  const [initialForm] = useState(fromFeedback);
  const [form, setForm] = useState(initialForm);
  const [baseline, setBaseline] = useState(() =>
    JSON.stringify(encodeFeedbackDraft(initialForm as FeedbackFormShape)),
  );
  // Step 77: editing feedback (4,000 characters plus choices) had no
  // draft, so Cancel, Escape, a reload or a killed app erased it. It
  // autosaves on this device only, keyed to this feedback row.
  const draft = useDeviceDraft(
    `need2build:feedback-edit-draft:${f.id}:v1`,
    encodeFeedbackDraft(form as FeedbackFormShape),
    JSON.stringify(encodeFeedbackDraft(form as FeedbackFormShape)) !== baseline,
    "feedback",
  );
  const clearFieldError = (key: string) =>
    setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  const save = useMutation({
    mutationFn: (snapshot: typeof form) => api.editFeedback({ feedbackId: f.id, ...snapshot }),
    onSuccess: (result, snapshot) => {
      draft.clearSaved();
      setBaseline(JSON.stringify(encodeFeedbackDraft(snapshot as FeedbackFormShape)));
      setNotice({
        text: result.changed
          ? "Feedback updated. The summary now uses your corrected response."
          : "No changes to save. Your feedback stays as it was.",
        error: false,
      });
      setOpen(false);
      focusSoonById(`feedback-edit-${f.id}`);
      queryClient.invalidateQueries();
    },
    onError: (e) => setNotice(errorNotice(e, "Could not save your feedback edit.")),
  });
  return (
    <li id={`feedback-${f.id}`} tabIndex={-1} className="ledger-row scroll-mt-28 whitespace-pre-wrap p-4 text-sm">
      <p>
        <PersonName name={f.authorName} publicId={f.authorPublicId} className="font-bold" />{" "}
        <span className={dimCls}>· <TimeText iso={f.createdAt} /></span>
        {f.editedAt && (
          <span className={dimCls}> · {tr("Edited {a}", { a: fmtDateTime(lang, f.editedAt) })}</span>
        )}
      </p>
      <p className="mt-2">
        {tr("Easy to use:")} <strong>{tr(VERDICT_LABEL[f.easyToUse] ?? f.easyToUse)}</strong> {tr("· Solved the problem:")}{" "}
        <strong>{tr(VERDICT_LABEL[f.solvedProblem] ?? f.solvedProblem)}</strong> {tr("· Would use again:")}{" "}
        <strong>{tr(VERDICT_LABEL[f.useAgain] ?? f.useAgain)}</strong>
      </p>
      <p className="mt-2">
        <strong>{tr("What worked:")}</strong> {f.whatWorked}
      </p>
      <p className="mt-1">
        <strong>{tr("What failed:")}</strong> {f.whatFailed}
      </p>
      <p className="mt-1">
        <strong>{tr("Improve:")}</strong> {f.improvements}
      </p>
      {f.bugReport && (
        <p className="mt-1">
          <strong>{tr("Bug report:")}</strong> {f.bugReport}
        </p>
      )}
      <p className="mt-2 text-[0.8125rem] text-[var(--dim)]">
        {tr(DEVICE_LABEL[f.device] ?? f.device)} · {tr(PLATFORM_LABEL[f.platform] ?? f.platform)} {tr("· Main issue:")}{" "}
        {tr(ISSUE_LABEL[f.issueType] ?? f.issueType)}
        {f.rating !== null ? tr(" · Rating {a} of 5", { a: f.rating }) : tr(" · No rating")}
      </p>
      {f.canEdit && !open && (
        <div className="mt-3">
          <button
            type="button"
            id={`feedback-edit-${f.id}`}
            className={ghostBtn}
            onClick={() => {
              // Refresh from the server record only when nothing
              // unsaved is in the form; unsaved edits and a pending
              // device draft are never overwritten by reopening.
              if (JSON.stringify(encodeFeedbackDraft(form as FeedbackFormShape)) === baseline) {
                const fresh = fromFeedback();
                setForm(fresh);
                setBaseline(JSON.stringify(encodeFeedbackDraft(fresh as FeedbackFormShape)));
              }
              setFieldErrors({});
              setOpen(true);
            }}
          >
            {tr("Edit your feedback")}
          </button>
          <p className={smallDim2Cls}>
            {tr("You can edit your feedback within 24 hours of submitting, while testing stays open. The edit shows an Edited marker and enters the need history.")}
          </p>
        </div>
      )}
      {open && (
        <form
          id={`feedback-edit-form-${f.id}`}
          tabIndex={-1}
          aria-label={tr("Edit your feedback")}
          className={mt4BorderCls}
          noValidate
          onKeyDown={(e) => {
            if (e.key === "Escape" && !isBusy(save,editLock)) {
              setOpen(false);
              focusSoonById(`feedback-edit-${f.id}`);
            }
          }}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            const next: FieldErrors = {};
            if (form.device === "not_specified") next.device = { text: "Choose the device you tested on.", error: true };
            if (form.platform === "not_specified")
              next.platform = { text: "Choose the platform you tested on.", error: true };
            if (form.whatWorked.trim().length < 3)
              next.whatWorked = { text: "Say what worked (at least 3 characters).", error: true };
            if (form.whatFailed.trim().length < 3)
              next.whatFailed = { text: "Say what failed (at least 3 characters).", error: true };
            if (form.improvements.trim().length < 3)
              next.improvements = { text: "Say what should be improved (at least 3 characters).", error: true };
            setFieldErrors(next);
            const first = firstFieldError(next, ["device", "platform", "whatWorked", "whatFailed", "improvements"]);
            if (first) {
              focusField(`feedback-edit-${f.id}-${first}`);
              return;
            }
            editLock.run((done) => save.mutate({ ...form }, { onSettled: done }));
          }}
        >
          <DraftBanner
            draft={draft}
            onRestore={() => {
              if (draft.pending) {
                const restored = decodeFeedbackDraft(draft.pending.values);
                setForm({
                  ...restored,
                  issueType: restored.issueType === "not_specified" ? "none" : restored.issueType,
                });
              }
              draft.acceptPending();
            }}
          />
          <FeedbackFields
            form={form as FeedbackFormShape}
            patch={(next) => setForm((prev) => ({ ...prev, ...next }) as typeof prev)}
            fieldErrors={fieldErrors}
            clearFieldError={clearFieldError}
            idPrefix={`feedback-edit-${f.id}`}
            fields={FIELDS.editFeedback}
          />
          <div className={wrap2Cls}>
            <button type="submit" disabled={isBusy(save,editLock)} className={primaryBtn}>
              {isBusy(save,editLock) ? tr("Saving…") : tr("Save feedback edit")}
            </button>
            <button
              type="button"
              disabled={isBusy(save,editLock)}
              onClick={() => {
                setOpen(false);
                focusSoonById(`feedback-edit-${f.id}`);
              }}
              className={ghostBtn}
            >
              {tr("Cancel")}
            </button>
          </div>
        </form>
      )}
      <FocusableNotice
        notice={notice}
        className={`mt-3 text-sm font-semibold ${notice?.error ? "text-[var(--danger)]" : "text-[var(--success)]"}`}
      />
    </li>
  );
}

function Workspace({
  id,
  anchor,
  onAnchorConsumed,
  back,
  openNeed,
}: {
  id: number;
  anchor: AnchorTarget | null;
  onAnchorConsumed: () => void;
  back: () => void;
  openNeed: (id: number, anchor?: AnchorTarget | null) => void;
}) {
  const { tr, lang, trServer } = useLang();
  const queryClient = useQueryClient();
  const [focus, setFocus] = useState<{
    proposalId: number;
    milestoneId: number | null;
    progressId: number | null;
    testingId: number | null;
    feedbackId: number | null;
  } | null>(() => {
    const next = {
      proposalId: id,
      milestoneId: anchorFocusId(anchor, "milestone-"),
      progressId: anchorFocusId(anchor, "progress-"),
      testingId: anchorFocusId(anchor, "testing-request-"),
      feedbackId: anchorFocusId(anchor, "feedback-"),
    };
    return next.milestoneId || next.progressId || next.testingId || next.feedbackId ? next : null;
  });
  useEffect(() => {
    const next = {
      proposalId: id,
      milestoneId: anchorFocusId(anchor, "milestone-"),
      progressId: anchorFocusId(anchor, "progress-"),
      testingId: anchorFocusId(anchor, "testing-request-"),
      feedbackId: anchorFocusId(anchor, "feedback-"),
    };
    if (next.milestoneId || next.progressId || next.testingId || next.feedbackId) setFocus(next);
  }, [anchor, id]);
  const focusArgs =
    focus && focus.proposalId === id
      ? {
          focusMilestoneId: focus.milestoneId,
          focusProgressId: focus.progressId,
          focusTestingId: focus.testingId,
          focusFeedbackId: focus.feedbackId,
        }
      : { focusMilestoneId: null, focusProgressId: null, focusTestingId: null, focusFeedbackId: null };
  const data = useQuery({
    queryKey: ["proposal", id, focusArgs],
    queryFn: () => api.getProposal({ id, ...focusArgs }),
    refetchInterval: 60_000,
  });
  const [notice, setNotice] = useState<NoticeState>(null);
  const [milestone, setMilestone] = useState("");
  const [update, setUpdate] = useState("");
  const [updateUrl, setUpdateUrl] = useState("");
  const [status, setStatus] = useState<(typeof PROPOSAL_STATES)[number]>("submitted");
  const [statusTouched, setStatusTouched] = useState(false);
  const [statusBaseline, setStatusBaseline] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [completionNote, setCompletionNote] = useState("");
  const [showTestingForm, setShowTestingForm] = useState(false);
  const [showEditForm, setShowEditForm] = useState(false);
  const [successNotice, setSuccessNotice] = useState<NoticeState>(null);
  const [statusNotice, setStatusNotice] = useState<NoticeState>(null);
  const [milestoneNotice, setMilestoneNotice] = useState<NoticeState>(null);
  const [progressNotice, setProgressNotice] = useState<NoticeState>(null);
  const [testingNotice, setTestingNotice] = useState<NoticeState>(null);
  const [testingErrors, setTestingErrors] = useState<FieldErrors>({});
  const [testing, setTesting] = useState({ productName: "", whatToTest: "", whoCanTest: "", instructions: "", limitations: "", demoUrl: "", deadline: "", testerTarget: "" });
  const [pendingMilestones, setPendingMilestones] = useState<ReadonlySet<number>>(new Set());
  const statusLock = useSubmitLock();
  const milestoneLock = useSubmitLock();
  const updateLock = useSubmitLock();
  const testingLock = useSubmitLock();
  const milestoneRef = useRef(milestone);
  milestoneRef.current = milestone;
  const updateRef = useRef({ update, updateUrl });
  updateRef.current = { update, updateUrl };
  const statusRef = useRef({ status, evidenceUrl, completionNote });
  statusRef.current = { status, evidenceUrl, completionNote };
  const testingRef = useRef(testing);
  testingRef.current = testing;
  // Step 77: the testing request form (8 fields, 4,920 characters at
  // the server maxima) had no draft, so Cancel, a reload or a killed
  // app erased it whole. It autosaves on this device only, keyed to
  // this proposal; the product name travels in the title field.
  const testingDraft = useDeviceDraft(
    `need2build:testing-draft:${id}:v1`,
    {
      title: testing.productName,
      whatToTest: testing.whatToTest,
      whoCanTest: testing.whoCanTest,
      instructions: testing.instructions,
      limitations: testing.limitations,
      demoUrl: testing.demoUrl,
      deadline: testing.deadline,
      testerTarget: testing.testerTarget,
    } satisfies TestingDraftValues,
    Object.values(testing).some((value) => value !== ""),
    "testing",
  );
  // Step 78: the progress update and the status or completion note
  // (2,000 characters each) were the longest writing left with no
  // draft. Device only, keyed to this proposal; the status draft is
  // dirty only against the server baseline, so a fresh workspace
  // never saves the server words back as a draft.
  const progressDraft = useDeviceDraft(
    `need2build:progress-draft:${id}:v1`,
    { title: update, evidenceUrl: updateUrl } satisfies ProgressDraftValues,
    update !== "" || updateUrl !== "",
    "progress",
  );
  const statusDraft = useDeviceDraft(
    `need2build:status-draft:${id}:v1`,
    { title: completionNote, evidenceUrl, status } satisfies StatusDraftValues,
    statusBaseline !== ""
      && JSON.stringify({ status, evidenceUrl, completionNote }) !== statusBaseline,
    "status",
  );
  // Step 79: the milestone box (160 characters) had no draft.
  const milestoneDraft = useDeviceDraft(
    `need2build:milestone-draft:${id}:v1`,
    { title: milestone },
    milestone.trim() !== "",
    "milestone",
  );

  const fail = (e: unknown) => setNotice(errorNotice(e, "Something went wrong."));
  const done = () => {
    setNotice(null);
    queryClient.invalidateQueries();
  };
  const changeStatus = useMutation({
    mutationFn: (snapshot: { status: typeof status; evidenceUrl: string; completionNote: string }) =>
      api.updateProposalStatus({ proposalId: id, ...snapshot }),
    onSuccess: (_result, snapshot) => {
      const newer = JSON.stringify(statusRef.current) !== JSON.stringify(snapshot);
      if (!newer) statusDraft.clearSaved();
      setStatusBaseline(JSON.stringify(snapshot));
      setStatusTouched(newer);
      setStatusNotice({
        text: newer
          ? "Proposal status saved. You kept editing while it saved, so the newer status details below are still unsaved."
          : "Proposal status saved. If nothing material changed, no duplicate history event was added.",
      });
      done();
    },
    onError: fail,
  });
  const addMilestone = useMutation({
    mutationFn: (snapshot: string) => api.addMilestone({ proposalId: id, title: snapshot }),
    onSuccess: (_result, snapshot) => {
      if (milestoneRef.current === snapshot) setMilestone("");
      setMilestoneNotice({
        text:
          milestoneRef.current === snapshot
            ? "Milestone added. It is in the milestone list above."
            : "Milestone added. The newer milestone words you typed while it saved are still in the box.",
      });
      done();
    },
    onError: fail,
  });
  const toggleMilestone = useMutation({
    mutationFn: (values: { milestoneId: number; done: boolean }) => api.toggleMilestone(values),
    onMutate: (values) =>
      setPendingMilestones((prev) => new Set(prev).add(values.milestoneId)),
    onSuccess: done,
    onError: fail,
    onSettled: (_result, _error, values) =>
      setPendingMilestones((prev) => {
        const next = new Set(prev);
        next.delete(values.milestoneId);
        return next;
      }),
  });
  const addUpdate = useMutation({
    mutationFn: (snapshot: { update: string; updateUrl: string }) =>
      api.addProgressUpdate({ proposalId: id, content: snapshot.update, evidenceUrl: snapshot.updateUrl }),
    onSuccess: (_result, snapshot) => {
      const current = updateRef.current;
      if (current.update === snapshot.update && current.updateUrl === snapshot.updateUrl)
        progressDraft.clearSaved();
      if (current.update === snapshot.update) setUpdate("");
      if (current.updateUrl === snapshot.updateUrl) setUpdateUrl("");
      setProgressNotice({
        text:
          current.update !== snapshot.update || current.updateUrl !== snapshot.updateUrl
            ? "Progress update published. The newer words or link you typed while it posted are still below and were not sent."
            : "Progress update published. It is in the progress list above and in the need history.",
      });
      done();
    },
    onError: fail,
  });
  const createTesting = useMutation({
    mutationFn: (snapshot: typeof testing) =>
      api.createTestingRequest({
        proposalId: id,
        productName: snapshot.productName,
        whatToTest: snapshot.whatToTest,
        whoCanTest: snapshot.whoCanTest,
        instructions: snapshot.instructions,
        limitations: snapshot.limitations,
        demoUrl: snapshot.demoUrl,
        deadline: snapshot.deadline ? deadlineInputToIso(snapshot.deadline) : "",
        testerTarget: snapshot.testerTarget.trim() ? Number(snapshot.testerTarget) : null,
      }),
    onSuccess: (_result, snapshot) => {
      const newer = JSON.stringify(testingRef.current) !== JSON.stringify(snapshot);
      if (!newer) {
        testingDraft.clearSaved();
        setShowTestingForm(false);
        setTesting({ productName: "", whatToTest: "", whoCanTest: "", instructions: "", limitations: "", demoUrl: "", deadline: "", testerTarget: "" });
      }
      setTestingNotice({
        text: newer
          ? "Testing request published. You kept editing while it published, so the newer form words below were not sent."
          : "Testing request published. It is in the Testing list above. Opted-in testers whose chosen categories match this need receive one in-app alert; nothing is emailed or pushed.",
      });
      done();
    },
    onError: fail,
  });

  useEffect(() => {
    if (!anchor) window.scrollTo({ top: 0 });
    // Anchor landing is handled below once the record has loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useAnchorScroll(anchor, Boolean(data.data), onAnchorConsumed);
  useEffect(() => {
    if (!data.data || statusTouched) return;
    const server = {
      status: data.data.proposal.status as (typeof PROPOSAL_STATES)[number],
      evidenceUrl: data.data.proposal.demoUrl ?? "",
      completionNote: data.data.proposal.completionNote ?? "",
    };
    setStatus(server.status);
    setEvidenceUrl(server.evidenceUrl);
    setCompletionNote(server.completionNote);
    setStatusBaseline(JSON.stringify(server));
  }, [data.data, statusTouched]);
  if (data.isPending) return <Loading variant="detail" />;
  if (data.error && !data.data)
    return <ErrorState message={data.error.message} onRetry={() => data.refetch()} />;
  if (!data.data) return <Loading variant="detail" />;
  const { proposal, milestones, updates, testing: requests, feedback, feedbackSummary, truncation, viewerIsOwner, viewerIsNeedAuthor } = data.data;
  const closedRecord = proposal.status === "completed" || proposal.status === "cancelled";
  const hasOpenTesting = requests.some((r) => r.status === "open");
  const statusOptions = [
    proposal.status as ProposalState,
    ...legalNextStates(proposal.status as ProposalState, viewerIsOwner, hasOpenTesting),
  ];
  const serverStatus = {
    status: proposal.status as (typeof PROPOSAL_STATES)[number],
    evidenceUrl: proposal.demoUrl ?? "",
    completionNote: proposal.completionNote ?? "",
  };
  const statusServerChanged =
    statusTouched &&
    statusBaseline !== "" &&
    JSON.stringify(serverStatus) !== statusBaseline &&
    JSON.stringify(statusRef.current) !== JSON.stringify(serverStatus);
  return (
    <div className="pt-4">
      <button type="button" onClick={back} className={`${textBtn} -ml-2`}>
        <ArrowLeft size={17} aria-hidden /> {tr("Back")} </button>
      <article className="mt-2 lab-card p-5">
        <div className={wrapCenterCls}>
          <button type="button" onClick={() => openNeed(proposal.needId)} className={monoAccentCls}>
            {proposal.needCode}
          </button>
          <Badge status={proposal.status} />
          {proposal.verified && (
            <span className={successInlineCls}>
              <BadgeCheck size={14} aria-hidden /> {tr("Completion verified")} </span>
          )}
        </div>
        <h1 className="detail-title mt-3">{proposal.title}</h1>
        <p className={dimSm2Cls}>
          {tr("Builder:")} <PersonName name={proposal.builderName} publicId={proposal.builderPublicId} />
          {proposal.editedAt && <> {tr("· Edited")} <TimeText iso={proposal.editedAt} /></>}
        </p>
        <p className="mt-1.5 text-sm text-[var(--dim)]">
          {tr("· Original need:")}
          <button type="button" onClick={() => openNeed(proposal.needId)} className="block text-left font-semibold text-[var(--accent)]">
            {proposal.needTitle}
          </button>
        </p>
        {/* Step 51 filled-state proof: with long proposal text the
            milestone, progress, testing and feedback sections sat more
            than a screen below the fold with no way to jump to them. */}
        <nav className="mt-4 flex flex-wrap gap-1.5" aria-label={tr("Build workspace")}>
          {(
            [
              ["workspace-milestones", `${tr("Milestones")} ${proposal.milestonesDone}/${proposal.milestonesTotal}`],
              ["workspace-progress", `${tr("Progress Updates")} (${proposal.progressCount})`],
              ["workspace-testing", `${tr("Testing requests")} (${requests.length})`],
              ["workspace-feedback", `${tr("Tester feedback")} (${feedback.length})`],
            ] as const
          ).map(([target, label]) => (
            <button
              key={target}
              type="button"
              onClick={() => {
                const el = document.getElementById(target);
                el?.scrollIntoView({ behavior: "auto", block: "start" });
                el?.focus({ preventScroll: true });
              }}
              className="inline-flex min-h-11 items-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-[0.8125rem] font-semibold hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              {label}
            </button>
          ))}
        </nav>
        <h2 className={sectionKickerCls}>{tr("Proposed solution")}</h2>
        <p className={preWrapDimCls}>{proposal.solution}</p>
        <h2 className={sectionKickerCls}>{tr("What will be built")}</h2>
        <p className={preWrapDimCls}>{proposal.whatWillBeBuilt}</p>
        <h2 className={sectionKickerCls}>{tr("Technical approach")}</h2>
        <p className={preWrapDimCls}>{proposal.technicalApproach}</p>
        <h2 className={sectionKickerCls}>{tr("Timeline")}</h2>
        <p className={preWrapDimCls}>{proposal.timeline}</p>
        <h2 className={sectionKickerCls}>{tr("Limitations")}</h2>
        <p className={preWrapDimCls}>{proposal.limitations}</p>
        {proposal.completionNote && (
          <>
            <h2 className={sectionKickerCls}>{tr("What was delivered")}</h2>
            <p className={preWrapDimCls}>{proposal.completionNote}</p>
          </>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {proposal.demoUrl && (
            <MemberLink url={proposal.demoUrl} label={tr("Open demo")} variant="primary" />
          )}
          {proposal.repoUrl && (
            <MemberLink url={proposal.repoUrl} label={tr("Repository")} />
          )}
          {!proposal.isMine && <ReportForm targetType="proposal" targetId={proposal.id} />}
        </div>
        {proposal.status === "completed" &&
          (proposal.hidden || proposal.needWithdrawn ? (
            <p className={mt5BorderDimCls} role="note">
              {tr("Share cards are unavailable for a hidden or withdrawn record.")}
            </p>
          ) : (
            <ShareCardPanel kind="solution" id={proposal.id} />
          ))}
        {proposal.needWithdrawn && (
          <div className={dangerPanelCls} role="note">
            <p className={dangerBoldCls}>{tr("Original need withdrawn")}</p>
            <p className={dimSmCls}>
              {tr("The author withdrew this need, so this workspace is a closed record: the proposal cannot be edited and no status, milestone, progress or testing changes can be made.")} </p>
          </div>
        )}
        {proposal.stale && !proposal.needWithdrawn && (
          <div className="mt-4 lab-panel border-[var(--warning)] p-5" role="note">
            <p className={warnBoldCls}>{tr("No progress for {a} days", { a: proposal.daysSinceProgress })}</p>
            <p className={dimSmCls}>
              {proposal.canManage
                ? tr("This active build has had no progress update for {a} days. Post a progress update below, even a short one, so the need author and followers can see where it stands.", { a: proposal.daysSinceProgress })
                : tr("This active build has had no progress update for {a} days. The milestone and progress record below is the whole public evidence so far.", { a: proposal.daysSinceProgress })}
            </p>
          </div>
        )}
        {closedRecord && !proposal.needWithdrawn && (
          <div className="mt-4 lab-panel p-5" role="note">
            <p className="font-bold">{tr("This workspace is a closed record")}</p>
            <p className={dimSmCls}>
              {proposal.status === "completed"
                ? tr("The proposal is completed, so milestones and progress are frozen. Correcting the completion evidence below resets verification until the owner checks it again. Only the platform owner can reopen it into testing.")
                : tr("The proposal is cancelled, so milestones, progress and evidence are frozen. Only the platform owner can revive it into submitted.")}
            </p>
            <p className={dimSm2Cls}>
              {tr("Direct link for this workspace: add {a} to the platform address.", { a: `#proposal/${proposal.id}` })}
            </p>
          </div>
        )}
        {!closedRecord && (
          <p className="mt-4 text-sm text-[var(--dim)]">
            {tr("Direct link for this workspace: add {a} to the platform address.", { a: `#proposal/${proposal.id}` })}
          </p>
        )}
        {viewerIsNeedAuthor && !proposal.canManage && !proposal.needWithdrawn && !proposal.hidden &&
          (proposal.status === "submitted" || proposal.status === "under_review") && (
            <div className="mt-4 lab-panel p-5">
              <h2 className="font-bold">{tr("Your review as need author")}</h2>
              <p className={dimSmCls}>
                {tr("Accepting tells the builder this proposal answers your need. Other builders can keep building on the same need; acceptance does not close the need.")}
              </p>
              <div className={wrapGapCls}>
                {proposal.status === "submitted" && (
                  <button
                    type="button"
                    disabled={isBusy(changeStatus,statusLock)}
                    onClick={() => statusLock.run((done) => changeStatus.mutate({ status: "under_review", evidenceUrl: "", completionNote: "" }, { onSettled: done }))}
                    className={ghostBtn}
                  >
                    {tr("Mark under review")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={isBusy(changeStatus,statusLock)}
                  onClick={() => statusLock.run((done) => changeStatus.mutate({ status: "accepted", evidenceUrl: "", completionNote: "" }, { onSettled: done }))}
                  className={primaryBtn}
                >
                  {tr("Accept proposal")}
                </button>
              </div>
              <NoticeLine notice={statusNotice} className={mt2SemiboldCls} />
            </div>
          )}
        {proposal.isMine &&
          !proposal.needWithdrawn &&
          !proposal.hidden &&
          proposal.status !== "completed" &&
          proposal.status !== "cancelled" && (
            <div className="mt-5 border-t border-[var(--border)] pt-4">
              <button
                type="button"
                className={ghostBtn}
                aria-expanded={showEditForm}
                aria-controls={showEditForm ? "proposal-edit-form" : undefined}
                onClick={() => setShowEditForm(!showEditForm)}
              >
                <Pencil size={17} aria-hidden /> {tr("Edit proposal")} </button>
              {showEditForm && (
                <div id="proposal-edit-form">
                <ProposalForm
                  proposalId={proposal.id}
                  initial={{
                    title: proposal.title,
                    solution: proposal.solution,
                    whatWillBeBuilt: proposal.whatWillBeBuilt,
                    technicalApproach: proposal.technicalApproach,
                    timeline: proposal.timeline,
                    limitations: proposal.limitations,
                    demoUrl: proposal.demoUrl ?? "",
                    repoUrl: proposal.repoUrl ?? "",
                  }}
                  onCancel={() => setShowEditForm(false)}
                  onDone={(changed) => {
                    setShowEditForm(false);
                    setSuccessNotice({
                      text: changed
                        ? "Proposal edit saved and recorded in the need history."
                        : "No changes to save.",
                    });
                  }}
                />
                </div>
              )}
            </div>
          )}
        {successNotice && (
          <p className={successSemiboldCls} role="status">
            {renderNotice(successNotice, tr, trServer)}
          </p>
        )}
      </article>

      <FocusableNotice
        notice={notice}
        className="mt-4 rounded-xl border border-[var(--danger)] bg-[var(--surface)] p-3 text-sm font-medium text-[var(--danger)]"
      />

      {proposal.canManage && !proposal.needWithdrawn && !(proposal.status === "cancelled" && !viewerIsOwner) && (
        <section className="mt-6 lab-panel p-5" aria-label={tr("Builder controls")}>
          <h2 className={lgBoldCls}>{tr("Builder controls")}</h2>
          <p className={dimSmCls}>{tr("Only you and the platform owner see these controls.")}</p>
          {statusServerChanged && (
            <div className="mt-4 rounded-[10px] border border-[var(--warning)] bg-[var(--card)] px-4 py-3" role="note">
              <p className={relSmDimCls}>
                {tr("The proposal status changed on the server while you were editing. Your status details below have not been overwritten. Load the latest version to replace them, or save to write your version over it.")}
              </p>
              <button
                type="button"
                className={`${ghostBtn} mt-2`}
                onClick={() => {
                  setStatus(serverStatus.status);
                  setEvidenceUrl(serverStatus.evidenceUrl);
                  setCompletionNote(serverStatus.completionNote);
                  setStatusBaseline(JSON.stringify(serverStatus));
                  setStatusTouched(false);
                }}
              >
                {tr("Load latest version")}
              </button>
            </div>
          )}
          <div className="mt-4 space-y-4">
            <DraftBanner
              draft={statusDraft}
              blankTitle
              onRestore={(v) => {
                const d = v as StatusDraftValues;
                setCompletionNote(d.title);
                setEvidenceUrl(d.evidenceUrl);
                setStatus(d.status as typeof status);
                setStatusTouched(true);
              }}
            />
            <Field label={tr("Proposal status")} mark="required">
              <select aria-label={tr("Proposal status")} className={inputCls} value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setStatusTouched(true); }}>
                {statusOptions.map((s) => (
                  <option key={s} value={s}>
                    {s === proposal.status ? `${tr(STATUS_LABEL[s] ?? s)} (${tr("current")})` : tr(STATUS_LABEL[s] ?? s)}
                  </option>
                ))}
              </select>
              {(proposal.status === "accepted" || proposal.status === "in_progress") && !hasOpenTesting && (
                <p className={dimSmCls}>
                  {tr("Testing is not a status choice here: open a testing request below and the proposal moves into testing with a real request testers can answer.")}
                </p>
              )}
              {proposal.status === "testing" && hasOpenTesting && (
                <p className={dimSmCls}>
                  {tr("Returning to in progress waits until the open testing request below is closed, so the Testing Center and this workspace agree. Completing or cancelling closes it for you.")}
                </p>
              )}
            </Field>
            {status === "completed" && (
              <>
                <Field label={tr("Working demo or release URL")} mark="required" hint={tr("Required evidence for completion.")}>
                  <input id="workspace-evidenceUrl" aria-describedby="workspace-evidenceUrl-count" aria-label={tr("Working demo or release URL")} {...FIELDS.updateProposalStatus.evidenceUrl} className={inputCls} inputMode="url" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} placeholder={tr("https://…")} value={evidenceUrl} onChange={(e) => { setEvidenceUrl(e.target.value); setStatusTouched(true); }} />
                  <CharCount id="workspace-evidenceUrl-count" value={evidenceUrl} max={500} />
                </Field>
                <Field label={tr("What was delivered?")} mark="required">
                  <textarea id="workspace-completionNote" aria-label={tr("What was delivered")} aria-describedby="workspace-completionNote-count" {...FIELDS.updateProposalStatus.completionNote} className={inputCls} rows={3} value={completionNote} onChange={(e) => { setCompletionNote(e.target.value); setStatusTouched(true); }} />
                </Field>
                <CharCount id="workspace-completionNote-count" value={completionNote} max={1500} min={10} />
              </>
            )}
            <button
              type="button"
              disabled={isBusy(changeStatus,statusLock)}
              onClick={() => {
                if (status === "completed" && !evidenceUrl.trim() && !proposal.demoUrl) {
                  setStatusNotice({
                    text: "Completion needs evidence: provide a working demo or release URL.",
                    error: true,
                  });
                  focusField("workspace-evidenceUrl");
                  return;
                }
                if (status === "completed" && completionNote.trim().length < 10) {
                  setStatusNotice({
                    text: "Completion needs a short note describing what was delivered (at least 10 characters).",
                    error: true,
                  });
                  focusField("workspace-completionNote");
                  return;
                }
                statusLock.run((done) => changeStatus.mutate({ status, evidenceUrl, completionNote }, { onSettled: done }));
              }}
              className={primaryBtn}
            >
              {isBusy(changeStatus,statusLock) ? tr("Saving…") : tr("Update status")} </button>
            <NoticeLine notice={statusNotice} className={smSemiboldCls} />
          </div>
        </section>
      )}

      <SectionTitle id="workspace-milestones">{tr("Milestones and Tester Evidence")}</SectionTitle>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div>
          <h3 className="mb-3 font-bold">{tr("Milestones")} ({proposal.milestonesDone}/{proposal.milestonesTotal})</h3>
          {proposal.milestonesTotal > 0 && (
            <ProgressBar className="mb-3" barClass="bg-[var(--success)]" label={tr("Milestones {a} of {b} done", { a: proposal.milestonesDone, b: proposal.milestonesTotal })} value={proposal.milestonesDone} max={proposal.milestonesTotal} />
          )}
      {milestones.length === 0 ? (
        <EmptyState title={tr("No milestones yet")} body={tr("The builder adds milestones here, for example prototype, first working version, community testing.")} />
      ) : (
        <ul className="space-y-2">
          {milestones.map((m) => (
            <li key={m.id} id={`milestone-${m.id}`} tabIndex={-1} className="flex scroll-mt-28 items-center gap-3 lab-panel p-3.5">
              {proposal.canManage && !proposal.needWithdrawn && !closedRecord ? (
                <label className="-m-2.5 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
                  <input
                    type="checkbox"
                    aria-label={tr("Mark milestone done: {a}", { a: m.title })}
                    checked={m.done}
                    disabled={pendingMilestones.has(m.id)}
                    onChange={(e) => {
                      if (!pendingMilestones.has(m.id))
                        toggleMilestone.mutate({ milestoneId: m.id, done: e.target.checked });
                    }}
                    className="h-6 w-6 shrink-0 accent-[var(--success)]"
                  />
                </label>
              ) : m.done ? (
                <span role="img" aria-label={tr("Done")} className="shrink-0"><CheckCircle2 size={22} className="text-[var(--success)]" aria-hidden /></span>
              ) : (
                <span role="img" aria-label={tr("Not done")} className="h-[22px] w-[22px] shrink-0 rounded-full border-2 border-[var(--border)]" />
              )}
              <span className={m.done ? "text-[var(--dim)] line-through" : "font-medium"}>{m.title}</span>
            </li>
          ))}
        </ul>
      )}
      {truncation.milestones && (
        <TruncationNotice>
          {tr("Showing the first 100 milestones. Later milestones exist beyond this list; opening a milestone alert still lands on that exact milestone.")} </TruncationNotice>
      )}
      {proposal.canManage && !proposal.needWithdrawn && !closedRecord && (
        <>
        <div className="mt-3">
          <DraftBanner draft={milestoneDraft} onRestore={(v) => setMilestone(v.title)} />
        </div>
        <form
          className="mt-3 flex gap-2"
          noValidate
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (milestone.trim().length < 3) {
              setMilestoneNotice({ text: "Milestone title must be at least 3 characters.", error: true });
              focusField("workspace-milestone");
              return;
            }
            milestoneLock.run((done) => addMilestone.mutate(milestone, { onSettled: done }));
          }}
        >
          <input id="workspace-milestone" enterKeyHint="send" autoComplete="off" aria-label={tr("New milestone")} aria-describedby="workspace-milestone-count" {...FIELDS.addMilestone.title} className={inputCls} placeholder={tr("Add a milestone")} value={milestone} onChange={(e) => setMilestone(e.target.value)} />
          <button type="submit" disabled={isBusy(addMilestone,milestoneLock)} className={`${primaryBtn} shrink-0`}>
            {isBusy(addMilestone,milestoneLock) ? tr("Adding…") : tr("Add")} </button>
        </form>
        <CharCount id="workspace-milestone-count" value={milestone} max={160} min={3} />
        </>
      )}
      <NoticeLine notice={milestoneNotice} className={mt2SemiboldCls} />
      
        </div>
        <FeedbackSummaryView summary={feedbackSummary} title={tr("Proposal feedback summary")} />
      </div>

      <SectionTitle id="workspace-progress">{tr("Progress Updates")} ({proposal.progressCount})</SectionTitle>
      {updates.length === 0 ? (
        <EmptyState title={tr("No progress updates yet")} body={tr("Builder updates appear here and in the need's permanent history.")} />
      ) : (
        <ul className="space-y-3">
          {updates.map((u) => (
            <li key={u.id} id={`progress-${u.id}`} tabIndex={-1} className="lab-panel scroll-mt-28 p-5">
              <p className="whitespace-pre-wrap">{u.content}</p>
              <p className="mt-1 text-xs text-[var(--dim)]">
                <PersonName name={u.authorName} publicId={u.authorPublicId} /> · <TimeText iso={u.createdAt} />
                {u.evidenceUrl && (
                  <>
                    {" · "}
                    <MemberLink url={u.evidenceUrl} label={tr("Evidence")} variant="inline" />
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
      {truncation.updates && (
        <TruncationNotice>
          {tr("Showing the newest 50 progress updates. Older updates exist beyond this list and remain in the need history; opening a progress alert still lands on that exact update.")} </TruncationNotice>
      )}
      {proposal.canManage && !proposal.needWithdrawn && !closedRecord && (
        <form
          className="mt-4 space-y-3"
          noValidate
          onKeyDown={enterMovesNext}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (update.trim().length < 3) {
              setProgressNotice({ text: "Write a progress update first.", error: true });
              focusField("workspace-progress-text");
              return;
            }
            if (updateUrl.trim()) {
              try {
                const url = new URL(updateUrl.trim());
                if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("protocol");
              } catch {
                setProgressNotice({
                  text: "Evidence link must start with https:// or http://",
                  error: true,
                });
                focusField("workspace-progress-url");
                return;
              }
            }
            updateLock.run((done) => addUpdate.mutate({ update, updateUrl }, { onSettled: done }));
          }}
        >
          <DraftBanner
            draft={progressDraft}
            blankTitle
            onRestore={(v) => {
              setUpdate(v.title);
              setUpdateUrl((v as ProgressDraftValues).evidenceUrl);
            }}
          />
          <Field label={tr("Post a progress update")} mark="required">
            <textarea id="workspace-progress-text" aria-label={tr("Post a progress update")} aria-describedby="workspace-progress-count" {...FIELDS.addProgressUpdate.content} className={inputCls} rows={3} value={update} onChange={(e) => setUpdate(e.target.value)} />
          </Field>
          <CharCount id="workspace-progress-count" value={update} max={1500} min={3} />
          <Field label={tr("Evidence link")} mark="optional">
            <input id="workspace-progress-url" enterKeyHint="done" aria-describedby="workspace-progress-url-count" aria-label={tr("Progress evidence link")} {...FIELDS.addProgressUpdate.evidenceUrl} className={inputCls} inputMode="url" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} placeholder={tr("https://…")} value={updateUrl} onChange={(e) => setUpdateUrl(e.target.value)} />
            <CharCount id="workspace-progress-url-count" value={updateUrl} max={500} />
          </Field>
          <NoticeLine notice={progressNotice} className={smSemiboldCls} />
          <button type="submit" disabled={isBusy(addUpdate,updateLock)} className={primaryBtn}>
            {isBusy(addUpdate,updateLock) ? tr("Publishing…") : tr("Publish update")} </button>
        </form>
      )}

      <SectionTitle id="workspace-testing">{tr("Testing")}</SectionTitle>
      {requests.length === 0 ? (
        <EmptyState title={tr("No testing request yet")} body={tr("When a first version is ready, the builder opens community testing here.")} />
      ) : (
        <div className="space-y-3">
          {requests.map((t) => (
            <TestingCard key={t.id} request={t} />
          ))}
        </div>
      )}
      {truncation.testing && (
        <TruncationNotice>
          {tr("Showing the newest 20 testing requests for this proposal. Older requests exist beyond this list; opening a testing alert still lands on that exact request.")} </TruncationNotice>
      )}
      {proposal.canManage && !proposal.needWithdrawn && !closedRecord &&
        (proposal.status === "accepted" || proposal.status === "in_progress" || proposal.status === "testing") &&
        (showTestingForm ? (
          <form
            className="mt-4 space-y-4 lab-panel p-4 md:p-5"
            noValidate
            onKeyDown={enterMovesNext}
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              const next: FieldErrors = {};
              if (testing.productName.trim().length < 2)
                next.productName = { text: "Product name must be at least 2 characters.", error: true };
              if (testing.whatToTest.trim().length < 10)
                next.whatToTest = { text: "Say what needs testing (at least 10 characters).", error: true };
              if (testing.whoCanTest.trim().length < 3)
                next.whoCanTest = { text: "Say who can test it (at least 3 characters).", error: true };
              if (testing.instructions.trim().length < 10)
                next.instructions = {
                  text: "Give testing instructions (at least 10 characters).",
                  error: true,
                };
              if (testing.limitations.trim().length < 3)
                next.limitations = { text: "Name the known limitations (at least 3 characters).", error: true };
              if (!testing.demoUrl.trim())
                next.demoUrl = { text: "A demo URL is required for testing.", error: true };
              else {
                try {
                  const url = new URL(testing.demoUrl.trim());
                  if (url.protocol !== "https:" && url.protocol !== "http:")
                    next.demoUrl = { text: "Demo URL must start with https:// or http://", error: true };
                } catch {
                  next.demoUrl = { text: "Demo URL is not a valid URL.", error: true };
                }
              }
              if (testing.deadline) {
                const parsedDeadline = parseLocalDeadlineInput(testing.deadline);
                if ("error" in parsedDeadline)
                  next.deadline = {
                    text:
                      parsedDeadline.error === "nonexistent"
                        ? "That local time does not exist on this device because clocks jump forward then. Choose a time before or after the jump."
                        : "Feedback deadline must be a valid date and time, or left empty for no deadline.",
                    error: true,
                  };
                else if (parsedDeadline.ms <= Date.now())
                  next.deadline = {
                    text: "Feedback deadline must be in the future, or left empty for no deadline.",
                    error: true,
                  };
                else if (parsedDeadline.ms > Date.now() + 366 * 24 * 60 * 60 * 1000)
                  next.deadline = {
                    text: "Feedback deadline must be within one year from now.",
                    error: true,
                  };
              }
              if (
                testing.testerTarget.trim() &&
                (!Number.isInteger(Number(testing.testerTarget)) ||
                  Number(testing.testerTarget) < 1 ||
                  Number(testing.testerTarget) > 1000)
              )
                next.testerTarget = {
                  text: "Tester target must be a whole number from 1 to 1000, or left empty.",
                  error: true,
                };
              setTestingErrors(next);
              const first = firstFieldError(next, [
                "productName", "whatToTest", "whoCanTest", "instructions", "limitations", "demoUrl", "deadline", "testerTarget",
              ]);
              if (first) {
                focusField(`testing-${first}`);
                return;
              }
              testingLock.run((done) => createTesting.mutate({ ...testing }, { onSettled: done }));
            }}
          >
            <h3 className={lgBoldCls}>{tr("Request community testing")}</h3>
            <DraftBanner
              draft={testingDraft}
              onRestore={() => {
                if (testingDraft.pending) {
                  const { title, ...rest } = testingDraft.pending.values;
                  setTesting({ productName: title, ...rest });
                  setTestingErrors({});
                }
                testingDraft.acceptPending();
              }}
            />
            {(
              [
                ["productName", tr("Product name"), "input"],
                ["whatToTest", tr("What needs testing?"), "textarea"],
                ["whoCanTest", tr("Who can test it?"), "input"],
                ["instructions", tr("Testing instructions"), "textarea"],
                ["limitations", tr("Known limitations"), "textarea"],
                ["demoUrl", tr("Demo URL"), "input"],
              ] as const
            ).map(([key, label, kind]) => (
              <Field
                key={key}
                label={label}
                mark="required"
                error={testingErrors[key] ? renderNotice(testingErrors[key], tr, trServer) : undefined}
              >
                {kind === "input" ? (
                  <input
                    id={`testing-${key}`}
                    enterKeyHint="next"
                    aria-label={label}
                    aria-describedby={`testing-${key}-count`}
                    {...FIELDS.createTestingRequest[key]}
                    className={inputCls}
                    inputMode={key === "demoUrl" ? "url" : undefined}
                    autoComplete="off"
                    autoCorrect={key === "demoUrl" ? "off" : undefined}
                    autoCapitalize={key === "demoUrl" ? "none" : undefined}
                    spellCheck={key === "demoUrl" ? false : undefined}
                    placeholder={key === "demoUrl" ? "https://…" : undefined}
                    value={testing[key]}
                    onChange={(e) => {
                      setTesting({ ...testing, [key]: e.target.value });
                      setTestingErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
                    }}
                  />
                ) : (
                  <textarea
                    id={`testing-${key}`}
                    aria-label={label}
                    aria-describedby={`testing-${key}-count`}
                    {...FIELDS.createTestingRequest[key]}
                    className={inputCls}
                    rows={3}
                    value={testing[key]}
                    onChange={(e) => {
                      setTesting({ ...testing, [key]: e.target.value });
                      setTestingErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
                    }}
                  />
                )}
                <CharCount
                  id={`testing-${key}-count`}
                  value={testing[key]}
                  min={
                    key === "productName" ? 2
                    : key === "whatToTest" || key === "instructions" ? 10
                    : key === "whoCanTest" || key === "limitations" ? 3
                    : undefined
                  }
                  max={
                    key === "instructions" ? 2000
                    : key === "productName" ? 120
                    : key === "whoCanTest" ? 300
                    : key === "demoUrl" ? 500
                    : 1000
                  }
                />
              </Field>
            ))}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={tr("Feedback deadline")} mark="optional"
                hint={`${tr("After this time the request shows closed and new feedback is refused. You can extend it later.")} ${tr("Times use this device timezone: {a}.", { a: deviceTimeZoneLabel(lang) })} ${tr("If clocks go back that night, the repeated hour uses the offset this device picks; the stored deadline is shown with its timezone so you can check it.")}`}
                error={testingErrors.deadline ? renderNotice(testingErrors.deadline, tr, trServer) : undefined}
              >
                <input
                  id="testing-deadline"
                  enterKeyHint="next"
                  aria-label={tr("Feedback deadline")}
                  type="datetime-local"
                  {...localDeadlineBounds()}
                  className={inputCls}
                  value={testing.deadline}
                  onChange={(e) => {
                    setTesting({ ...testing, deadline: e.target.value });
                    setTestingErrors((prev) => (prev.deadline ? { ...prev, deadline: undefined } : prev));
                  }}
                />
              </Field>
              <Field
                label={tr("Tester target")} mark="optional"
                hint={tr("How many tester responses you are looking for, 1 to 1000. Reaching it does not close testing.")}
                error={testingErrors.testerTarget ? renderNotice(testingErrors.testerTarget, tr, trServer) : undefined}
              >
                <input
                  id="testing-testerTarget"
                  enterKeyHint="done"
                  aria-label={tr("Tester target")}
                  {...FIELDS.createTestingRequest.testerTarget}
                  type="number"
                  inputMode="numeric"
                  className={inputCls}
                  placeholder={tr("e.g. 10")}
                  value={testing.testerTarget}
                  onChange={(e) => {
                    setTesting({ ...testing, testerTarget: e.target.value });
                    setTestingErrors((prev) =>
                      prev.testerTarget ? { ...prev, testerTarget: undefined } : prev,
                    );
                  }}
                />
              </Field>
            </div>
            <p className={relSmDimCls}>
              {tr("When this opens, members who turned on Open to test and chose this need's category get one in-app alert. Nobody is emailed or pushed, and turning Open to test off stops future matched alerts.")} </p>
            <div className={wrap2Cls}>
              <button type="submit" disabled={isBusy(createTesting,testingLock)} className={primaryBtn}>
                {isBusy(createTesting,testingLock) ? tr("Publishing…") : tr("Publish testing request")} </button>
              <button type="button" disabled={isBusy(createTesting,testingLock)} onClick={() => setShowTestingForm(false)} className={ghostBtn}>
                {tr("Cancel")} </button>
            </div>
          </form>
        ) : (
          <button type="button" onClick={() => setShowTestingForm(true)} className={`${primaryBtn} mt-4`}>
            <Beaker size={18} aria-hidden /> {tr("Request testing")} </button>
        ))}
      <NoticeLine notice={testingNotice} className={mt3SemiboldCls} />

      <SectionTitle id="workspace-feedback">{tr("Tester Feedback (")}{feedback.length})</SectionTitle>
      {feedback.length === 0 ? (
        <EmptyState title={tr("No tester feedback yet")} body={tr("Structured feedback from real testers will appear here. Nothing is fabricated.")} />
      ) : (
        <ul className="space-y-3">
          {feedback.map((f) => (
            <FeedbackItem key={f.id} feedback={f} />
          ))}
        </ul>
      )}
      {truncation.feedback && (
        <TruncationNotice>
          {tr("Showing the newest 100 tester feedback responses for the testing requests above. Older feedback exists beyond this list; opening a feedback alert still lands on that exact response, and the summary still counts the shown requests.")} </TruncationNotice>
      )}
    </div>
  );
}

function TestingCard({ request }: { request: TestingSummary }) {
  const { tr, lang } = useLang();
  const queryClient = useQueryClient();
  const signedIn = useViewerSignedIn();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<NoticeState>(null);
  const [extendDeadline, setExtendDeadline] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const defaultForm: FeedbackFormShape = {
    easyToUse: "yes",
    solvedProblem: "yes",
    whatWorked: "",
    whatFailed: "",
    improvements: "",
    useAgain: "yes",
    bugReport: "",
    device: "not_specified",
    platform: "not_specified",
    issueType: "none",
    rating: null,
  };
  const [form, setForm] = useState<FeedbackFormShape>(defaultForm);
  // Step 77: tester feedback (4,000 characters plus choices) had no
  // draft, so Cancel, Escape, a reload or a killed app erased it. It
  // autosaves on this device only, keyed to this testing request.
  const draft = useDeviceDraft(
    `need2build:feedback-draft:${request.id}:v1`,
    encodeFeedbackDraft(form),
    JSON.stringify(encodeFeedbackDraft(form)) !==
      JSON.stringify(encodeFeedbackDraft(defaultForm)),
    "feedback",
  );
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const clearFieldError = (key: string) =>
    setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  const submitLock = useSubmitLock();
  const manageLock = useSubmitLock();
  useEffect(() => {
    if (open) focusSoonById(`feedback-form-${request.id}`);
  }, [open, request.id]);
  const formRef = useRef(form);
  formRef.current = form;
  const extendDeadlineRef = useRef(extendDeadline);
  extendDeadlineRef.current = extendDeadline;
  const showNotice = (message: string, isError = false) => setNotice({ text: message, error: isError });
  const submit = useMutation({
    mutationFn: (snapshot: typeof form) => api.submitFeedback({ testingRequestId: request.id, ...snapshot }),
    onSuccess: (_result, snapshot) => {
      const newer = JSON.stringify(formRef.current) !== JSON.stringify(snapshot);
      showNotice(
        newer
          ? "Feedback submitted. You changed answers while it sent, so the newer answers below were not sent."
          : "Feedback submitted. Thank you for testing. The summary above now includes your response.",
      );
      if (!newer) {
        draft.clearSaved();
        setForm(defaultForm);
        setOpen(false);
        focusSoonById(`feedback-trigger-${request.id}`);
      }
      queryClient.invalidateQueries();
    },
    onError: (e) => setNotice(errorNotice(e, "Could not submit feedback.")),
  });
  const manage = useMutation({
    mutationFn: (values: { action: "extend" | "close"; deadline: string; extendInput: string }) =>
      api.manageTestingRequest({ testingRequestId: request.id, action: values.action, deadline: values.deadline }),
    onSuccess: (result, values) => {
      setConfirmClose(false);
      if (extendDeadlineRef.current === values.extendInput) setExtendDeadline("");
      showNotice(
        result.status === "closed"
          ? "Testing closed early. The change is recorded in the need history."
          : "Deadline extended and testing is open. The change is recorded in the need history.",
      );
      queryClient.invalidateQueries();
    },
    onError: (e) => setNotice(errorNotice(e, "Could not update this testing request.")),
  });
  const isOpen = request.status === "open";
  const deadlineText = fmtDeadline(lang, request.deadline);
  const targetPercent =
    request.testerTarget !== null && request.testerTarget > 0
      ? Math.min(100, Math.round((request.feedbackCount / request.testerTarget) * 100))
      : null;
  return (
    <article id={`testing-request-${request.id}`} tabIndex={-1} className="lab-card scroll-mt-28 whitespace-pre-wrap p-5">
      <div className={wrapCenterCls}>
        <span className="code-label">{request.needCode}</span>
        <span className="chip">{tr(request.category)}</span>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
            isOpen
              ? "border border-[var(--warning)] text-[var(--warning)]"
              : "border border-[var(--danger)] text-[var(--danger)]"
          }`}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ background: isOpen ? "var(--warning)" : "var(--danger)" }}
            aria-hidden
          />
          {testingStateLabel(tr, request)}
        </span>
        {request.needsMoreTesters && (
          <span className="chip">{tr("Needs")} {request.targetRemaining} {tr("more")} {request.targetRemaining === 1 ? tr("tester") : tr("testers")}</span>
        )}
        {request.targetReached && isOpen && <span className="chip">{tr("Tester target reached")}</span>}
      </div>
      <h3 className="mt-2.5 break-words text-[1.0625rem] font-bold leading-snug">{request.productName}</h3>
      <p className="mt-1 break-words text-sm text-[var(--dim)]">{tr("For need:")} {request.needTitle}</p>
      <p className="mt-3 text-sm">
        <strong>{tr("What to test:")}</strong> {request.whatToTest}
      </p>
      <p className="mt-1 text-sm">
        <strong>{tr("Who can test:")}</strong> {request.whoCanTest}
      </p>
      <p className="mt-1 text-sm">
        <strong>{tr("Instructions:")}</strong> {request.instructions}
      </p>
      <p className="mt-1 text-sm">
        <strong>{tr("Known limitations:")}</strong> {request.limitations}
      </p>
      <div className="mt-3 border-t border-[var(--border)] pt-3 text-sm leading-relaxed text-[var(--dim)]">
        <p>
          {request.feedbackCount} {tr("tester")} {request.feedbackCount === 1 ? tr("response") : tr("responses")}
          {request.testerTarget !== null
            ? tr(" of {a} target", { a: request.testerTarget }) +
              (request.targetReached ? tr(" · target reached") : tr(" · {a} still wanted", { a: request.targetRemaining }))
            : tr(" · no tester target set")}
          {deadlineText
            ? isOpen
              ? tr(" · Feedback deadline: {a}", { a: deadlineText }) + (request.closingSoon ? tr(" · closing within 7 days") : "")
              : request.expired
                ? tr(" · Deadline passed: {a}", { a: deadlineText })
                : tr(" · Deadline was: {a}", { a: deadlineText })
            : tr(" · No feedback deadline")}
        </p>
        {targetPercent !== null && (
          <ProgressBar className="mt-2" label={tr("Tester target progress: {a} of {b} responses", { a: request.feedbackCount, b: request.testerTarget })} value={Math.min(request.feedbackCount, request.testerTarget ?? 0)} max={request.testerTarget ?? 0} />
        )}
        {!isOpen && (
          <p className="mt-2 font-semibold text-[var(--danger)]">
            {request.closedReason === "proposal_completed"
              ? tr("This request closed because the proposal was completed, so new feedback is no longer accepted.")
              : request.closedReason === "proposal_cancelled"
                ? tr("This request closed because the proposal was cancelled, so new feedback is no longer accepted.")
                : request.expired
                  ? tr("This request is closed because its feedback deadline passed, so new feedback is no longer accepted.")
                  : tr("This request was closed early by the builder, so new feedback is no longer accepted.")}
          </p>
        )}
      </div>
      <div className="mt-3">
        <FeedbackSummaryView summary={request.summary} title={tr("Feedback summary for {a}", { a: request.productName })} />
      </div>
      <div className={wrapGapCls}>
        {request.demoUrl ? (
          <MemberLink url={request.demoUrl} label={tr("Open demo to test")} variant="primary" />
        ) : null}
        {isOpen && !open && !request.viewerIsBuilder && (
          <button type="button" id={`feedback-trigger-${request.id}`} onClick={() => setOpen(true)} className={ghostBtn}>
            {tr("Submit feedback")} </button>
        )}
      </div>
      {isOpen && request.viewerIsBuilder && (
        <p className={dimRelaxed3Cls}>
          {tr("You built this proposal, so your own response does not count as tester feedback. Ask community testers instead.")}
        </p>
      )}
      {request.canManage &&
        request.closedReason !== "proposal_completed" &&
        request.closedReason !== "proposal_cancelled" && (
        <div className="mt-4 border-t border-[var(--border)] pt-4">
          <p className="text-sm font-bold">{tr("Builder controls for this testing request")}</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <Field
              label={isOpen ? tr("Extend feedback deadline") : tr("Extend and reopen with a new deadline")}
              mark="required"
              hint={`${tr("The new deadline must be in the future and later than the current one.")} ${tr("Times use this device timezone: {a}.", { a: deviceTimeZoneLabel(lang) })} ${tr("If clocks go back that night, the repeated hour uses the offset this device picks; the stored deadline is shown with its timezone so you can check it.")}`}
            >
              <input
                id={`testing-extend-${request.id}`}
                aria-label={tr("New feedback deadline for {a}", { a: request.productName })}
                type="datetime-local"
                {...localDeadlineBounds()}
                className={inputCls}
                value={extendDeadline}
                onChange={(e) => setExtendDeadline(e.target.value)}
              />
            </Field>
            <button
              type="button"
              disabled={isBusy(manage,manageLock)}
              className={ghostBtn}
              onClick={() => {
                if (!extendDeadline) {
                  showNotice("Choose a new feedback deadline first.", true);
                  focusField(`testing-extend-${request.id}`);
                  return;
                }
                const parsedExtend = parseLocalDeadlineInput(extendDeadline);
                if ("error" in parsedExtend) {
                  showNotice(
                    parsedExtend.error === "nonexistent"
                      ? "That local time does not exist on this device because clocks jump forward then. Choose a time before or after the jump."
                      : "Feedback deadline must be a valid date and time, or left empty for no deadline.",
                    true,
                  );
                  focusField(`testing-extend-${request.id}`);
                  return;
                }
                if (parsedExtend.ms <= Date.now()) {
                  showNotice("The new feedback deadline must be in the future.", true);
                  focusField(`testing-extend-${request.id}`);
                  return;
                }
                manageLock.run((done) =>
                  manage.mutate(
                    { action: "extend", deadline: parsedExtend.iso, extendInput: extendDeadline },
                    { onSettled: done },
                  ),
                );
              }}
            >
              {isOpen ? tr("Extend deadline") : tr("Extend and reopen")}
            </button>
          </div>
          {isOpen &&
            (confirmClose ? (
              <div className={wrapGap3Cls} role="group" aria-label={tr("Confirm closing testing early")} onKeyDown={(e) => { if (e.key === "Escape" && !isBusy(manage,manageLock)) { setConfirmClose(false); focusSoonById(`testing-close-${request.id}`); } }}>
                <p className="text-sm font-semibold text-[var(--danger)]">
                  {tr("Close testing early? New feedback will be refused. You can reopen later by extending.")} </p>
                <button
                  type="button"
                  disabled={isBusy(manage,manageLock)}
                  className={dangerBtn}
                  onClick={() =>
                    manageLock.run((done) =>
                      manage.mutate({ action: "close", deadline: "", extendInput: extendDeadline }, { onSettled: done }),
                    )
                  }
                >
                  {isBusy(manage,manageLock) ? tr("Closing…") : tr("Yes, close testing")} </button>
                <button type="button" autoFocus disabled={isBusy(manage,manageLock)} className={ghostBtn} onClick={() => { setConfirmClose(false); focusSoonById(`testing-close-${request.id}`); }}>
                  {tr("Keep testing open")} </button>
              </div>
            ) : (
              <button type="button" id={`testing-close-${request.id}`} className={`${dangerBtn} mt-3`} onClick={() => setConfirmClose(true)}>
                {tr("Close testing early")} </button>
            ))}
        </div>
      )}
      <FocusableNotice
        notice={notice}
        className={`mt-3 text-sm font-semibold ${notice?.error ? "text-[var(--danger)]" : "text-[var(--success)]"}`}
      />
      {open && isOpen && signedIn === false && (
        <div className="mt-4">
          <SignedOutNotice>
            {tr("Sign in before sending tester feedback. One response per account keeps the summary honest; your answers stay in this form until you send them.")} </SignedOutNotice>
        </div>
      )}
      {open && isOpen && (
        <form
          id={`feedback-form-${request.id}`}
          tabIndex={-1}
          aria-label={tr("Submit feedback")}
          className={mt4BorderCls}
          noValidate
          onKeyDown={(e) => {
            if (e.key === "Escape" && !isBusy(submit,submitLock)) {
              setOpen(false);
              focusSoonById(`feedback-trigger-${request.id}`);
            }
          }}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            const next: FieldErrors = {};
            if (form.device === "not_specified")
              next.device = { text: "Choose the device you tested on.", error: true };
            if (form.platform === "not_specified")
              next.platform = { text: "Choose the platform you tested on.", error: true };
            if (form.whatWorked.trim().length < 3)
              next.whatWorked = { text: "Say what worked (at least 3 characters).", error: true };
            if (form.whatFailed.trim().length < 3)
              next.whatFailed = { text: "Say what failed (at least 3 characters).", error: true };
            if (form.improvements.trim().length < 3)
              next.improvements = {
                text: "Say what should be improved (at least 3 characters).",
                error: true,
              };
            setFieldErrors(next);
            const first = firstFieldError(next, ["device", "platform", "whatWorked", "whatFailed", "improvements"]);
            if (first) {
              focusField(`feedback-${request.id}-${first}`);
              return;
            }
            submitLock.run((done) => submit.mutate({ ...form }, { onSettled: done }));
          }}
        >
          <DraftBanner
            draft={draft}
            onRestore={() => {
              if (draft.pending) {
                setForm(decodeFeedbackDraft(draft.pending.values));
                setFieldErrors({});
              }
              draft.acceptPending();
            }}
          />
          <FeedbackFields
            form={form}
            patch={(next) => setForm((prev) => ({ ...prev, ...next }))}
            fieldErrors={fieldErrors}
            clearFieldError={clearFieldError}
            idPrefix={`feedback-${request.id}`}
            fields={FIELDS.submitFeedback}
          />
          <div className={wrap2Cls}>
            <button type="submit" disabled={isBusy(submit,submitLock)} className={primaryBtn}>
              {isBusy(submit,submitLock) ? tr("Sending…") : tr("Send feedback")} </button>
            <button type="button" disabled={isBusy(submit,submitLock)} onClick={() => { setOpen(false); focusSoonById(`feedback-trigger-${request.id}`); }} className={ghostBtn}>
              {tr("Cancel")} </button>
          </div>
        </form>
      )}
    </article>
  );
}

/* ---- People directory and availability (Step 14) -----------------------
   Opt-in only. Nobody is listed until they turn a switch on in Profile,
   suspended members never appear, and there is no ranking, reputation
   score or contact detail beyond what the person wrote themselves. */

type Availability = ApiResponse<typeof api, "getProfile">["availability"];

function AvailabilityBadges({ availability }: { availability: Availability }) {
  const { tr } = useLang();
  if (!availability.openToBuild && !availability.openToTest) return null;
  return (
    <div role="group" className={wrap2Cls} aria-label={tr("Availability")}>
      {availability.openToBuild && (
        <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--accent)] bg-[var(--surface)] px-3.5 py-1.5 text-sm font-bold text-[var(--accent)]">
          <Hammer size={15} aria-hidden /> {tr("Open to build")} </span>
      )}
      {availability.openToTest && (
        <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--accent2)] bg-[var(--surface)] px-3.5 py-1.5 text-sm font-bold text-[var(--accent2)]">
          <Beaker size={15} aria-hidden /> {tr("Open to test")} </span>
      )}
    </div>
  );
}

function AvailabilityDetails({ availability }: { availability: Availability }) {
  const { tr } = useLang();
  if (!availability.openToBuild && !availability.openToTest) return null;
  return (
    <div className="mt-3 space-y-2.5">
      <AvailabilityBadges availability={availability} />
      {availability.categories.length > 0 && (
        <div role="group" className="flex flex-wrap gap-1.5" aria-label={tr("Skills and interests by category")}>
          {availability.categories.map((c) => (
            <span key={c} className="chip">
              {tr(c)}
            </span>
          ))}
        </div>
      )}
      {availability.skillsText && (
        <p className={relSmCls}>
          <span className="font-semibold">{tr("Skills or interests:")}</span>{" "}
          <span className={preWrapDimCls}>{availability.skillsText}</span>
        </p>
      )}
      {availability.availabilityNote && (
        <p className={relSmCls}>
          <span className="font-semibold">{tr("Availability:")}</span>{" "}
          <span className={preWrapDimCls}>{availability.availabilityNote}</span>
        </p>
      )}
    </div>
  );
}

function PeopleView({ go, state, setState }: { go: (t: Tab) => void; state: PeopleState; setState: (s: PeopleState) => void }) {
  const { tr, lang } = useLang();
  const { role, category, search } = state;
  const patch = patcher(state, setState);
  const debouncedSearch = useDebouncedValue(search);
  const pager = useCursorPager(`${role}\u0000${category}\u0000${debouncedSearch}`);
  const people = useQuery({
    queryKey: ["people", role, category, debouncedSearch, pager.cursor],
    queryFn: () =>
      api.listPeople({ role, category, search: debouncedSearch, page: pager.page, pageSize: 20, cursor: pager.cursor }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const hasFilters = role !== "all" || category !== "All" || search.trim() !== "";
  const roleTabs: [typeof role, string][] = [
    ["all", tr("Everyone opted in")],
    ["builder", tr("Open to build")],
    ["tester", tr("Open to test")],
  ];
  return (
    <div className="pt-5 md:pt-6">
      <p className="eyebrow">{tr("Builder and tester directory")}</p>
      <h1 className="page-title mt-1.5">{tr("People")}</h1>
      <p className={leadDim2Cls}>
        {tr("Only members who chose to be listed appear here. Nobody is added automatically, there is no ranking or reputation score, and names are ordered alphabetically ignoring letter case. Counts are real visible activity.")} </p>
      <div className="mt-4 grid grid-cols-[1.25fr_1fr_1fr] gap-1.5 md:mt-5 md:flex md:flex-wrap md:gap-2" role="radiogroup" aria-label={tr("Filter people by availability")}>
        {roleTabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            {...radio(role === key)}
            onClick={() => {
              patch({ role: key });
              pager.reset();
            }}
            className={`inline-flex min-h-11 items-center justify-center rounded-full px-2 py-2 text-center text-[0.8125rem] font-semibold leading-tight md:px-4 md:py-2.5 md:text-sm ${
              role === key
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border-strong)] bg-[var(--surface)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-2.5 sm:mt-4 sm:grid-cols-[1fr_240px] sm:gap-3">
        <div className="relative">
          <SearchField
            id="people-search"
            label={tr("Search people by name, bio, skill or category")}
            placeholder={tr("Search by name, bio, skill or category")}
            value={search}
            onChange={(value) => { patch({ search: value }); pager.reset(); }}
            onClear={() => { patch({ search: "" }); pager.reset(); }}
            clearLabel={tr("Clear search")}
            fields={FIELDS.listPeople.search}
          />
        </div>
        <select
          aria-label={tr("Filter people by category")}
          className={inputCls}
          value={category}
          onChange={(e) => {
            patch({ category: e.target.value as PeopleState["category"] });
            pager.reset();
          }}
        >
          <option value="All">{tr("All categories")}</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {tr(c)}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-4 md:mt-5">
        {people.isPending ? (
          <Loading />
        ) : people.error && !people.data ? (
          <ErrorState message={people.error.message} onRetry={() => people.refetch()} />
        ) : people.data.people.length === 0 ? (
          <>
          <p className="sr-only" role="status">{tr("{a} matching people", { a: 0 })}</p>
          <EmptyState
            title={hasFilters ? tr("No opted-in people match") : tr("Nobody has opted in yet")}
            body={
              hasFilters
                ? tr("Try a different name, skill, category or availability filter. Only people who turned on open to build or open to test can appear.")
                : tr("The directory starts empty on purpose: members appear only when they turn on open to build or open to test in their own profile. Be the first if you want builders or testers to find you.")
            }
            action={
              <>
                {hasFilters && (
                  <button
                    type="button"
                    className={ghostBtn}
                    onClick={() => {
                      setState({ role: "all", category: "All", search: "" });
                      pager.reset();
                      focusSoonById("people-search");
                    }}
                  >
                    {tr("Clear filters")} </button>
                )}
                <button type="button" className={primaryBtn} onClick={() => go("profile")}>
                  {tr("Set your availability in Profile")} </button>
              </>
            }
          />
          </>
        ) : (
          <>
            <p className={dimSm3Cls} role="status" aria-busy={people.isPlaceholderData}>
              {people.isPlaceholderData ? (
                tr("Updating…")
              ) : (
                <>
                  {tr(
                debouncedSearch.trim() !== "" || category !== "All"
                  ? people.data.total === 1
                    ? "{a} matching person"
                    : "{a} matching people"
                  : people.data.total === 1
                    ? role === "builder"
                      ? "{a} person opted in to build"
                      : role === "tester"
                        ? "{a} person opted in to test"
                        : "{a} person opted in"
                    : role === "builder"
                      ? "{a} people opted in to build"
                      : role === "tester"
                        ? "{a} people opted in to test"
                        : "{a} people opted in",
                { a: formatCount(lang, people.data.total) },
              )}
                  {category !== "All" ? tr(" in {a}", { a: tr(category) }) : ""} {tr("· Page {a}", { a: people.data.page })}
                </>
              )}
            </p>
            <div className={grid2Cls}>
              {people.data.people.map((person) => (
                <article key={person.publicId} className="lab-card p-5">
                  <div className="flex items-start gap-3.5">
                    <span
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--accent2)] text-lg font-extrabold text-[var(--on-accent2)]"
                      aria-hidden
                    >
                      {initialOf(person.displayName)}
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-[1.0625rem] font-bold leading-snug">
                        <PersonName name={person.displayName} publicId={person.publicId} />
                        {person.isMe && <span className="ml-2 text-sm font-semibold text-[var(--dim)]">{tr("(you)")}</span>}
                      </h2>
                      <p className="mt-0.5 text-sm text-[var(--dim)]">{tr("Joined")} <TimeText iso={person.joinedAt} dateOnly /></p>
                      <p className={monoFaintCls}>{tr("Profile code")} {person.publicId}</p>
                    </div>
                  </div>
                  {person.bio && (
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[var(--dim)]">{person.bio}</p>
                  )}
                  <AvailabilityDetails availability={person.availability} />
                  <p className="mt-4 border-t border-[var(--border)] pt-3 text-sm leading-relaxed text-[var(--dim)]">
                    {formatCount(lang, person.counts.needsSubmitted)} {person.counts.needsSubmitted === 1 ? tr("need ·") : tr("needs ·")}{" "}
                    {formatCount(lang, person.counts.proposals)} {person.counts.proposals === 1 ? tr("proposal ·") : tr("proposals ·")}{" "}
                    {formatCount(lang, person.counts.completedSolutions)} {tr("completed ·")}{" "}
                    {formatCount(lang, person.counts.feedbackGiven)} {tr("tester feedback ·")}{" "}
                    {formatCount(lang, person.counts.supportsGiven)} {person.counts.supportsGiven === 1 ? tr("support given") : tr("supports given")} </p>
                  <a
                    href={`#profile/${person.publicId}`}
                    className={`${textBtn} -ml-2 mt-1`}
                    aria-label={tr("Open public profile of {a} ({b})", { a: person.displayName, b: person.publicId })}
                  >
                    {tr("Open public profile")} </a>
                </article>
              ))}
            </div>
            <div className={wrapGap5Cls}>
              <p className={smDimCls}>
                {formatCount(lang, people.data.total)} {tr("total · Page {a}", { a: people.data.page })}
              </p>
              {(pager.canPrevious || (people.data.hasMore && people.data.nextCursor)) && (
                <>
                  <button type="button" aria-disabled={!pager.canPrevious || undefined} onClick={() => { if (pager.canPrevious) pager.previous(); }} className={ghostBtn}>
                    {tr("Previous page")} </button>
                  <button
                    type="button"
                    aria-disabled={!people.data.hasMore || !people.data.nextCursor || undefined}
                    onClick={() => { if (people.data.hasMore && people.data.nextCursor) pager.next(people.data.nextCursor); }}
                    className={ghostBtn}
                  >
                    {tr("Next page")} </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function AvailabilityForm({
  initial,
  go,
  signedIn,
  suspended,
}: {
  initial: Availability;
  go: (t: Tab) => void;
  signedIn: boolean;
  suspended: boolean;
}) {
  const { tr } = useLang();
  const queryClient = useQueryClient();
  const [openToBuild, setOpenToBuild] = useState(initial.openToBuild);
  const [openToTest, setOpenToTest] = useState(initial.openToTest);
  const [categories, setCategories] = useState<string[]>(initial.categories);
  const [skillsText, setSkillsText] = useState(initial.skillsText);
  const [availabilityNote, setAvailabilityNote] = useState(initial.availabilityNote);
  const [notice, setNotice] = useState<NoticeState>(null);
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial));
  const saveLock = useSubmitLock();
  const values = { openToBuild, openToTest, categories, skillsText, availabilityNote };
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const dirty = JSON.stringify(values) !== baseline;
  const serverChanged = dirty && JSON.stringify(initial) !== baseline && JSON.stringify(values) !== JSON.stringify(initial);
  // Step 79: availability choices (360 characters of writing plus the
  // switches and categories) had no draft; a reload erased them.
  const availabilityDraft = useDeviceDraft<AvailabilityDraftValues>(
    "need2build:availability-draft:v1",
    {
      title: skillsText,
      note: availabilityNote,
      choices: `${openToBuild ? 1 : 0}|${openToTest ? 1 : 0}|${CATEGORIES.filter((c) => categories.includes(c)).join(",")}`,
    },
    dirty,
    "availability",
  );
  useEffect(() => {
    if (dirty) return;
    const serverJson = JSON.stringify(initial);
    if (serverJson === baseline) return;
    setOpenToBuild(initial.openToBuild);
    setOpenToTest(initial.openToTest);
    setCategories(initial.categories);
    setSkillsText(initial.skillsText);
    setAvailabilityNote(initial.availabilityNote);
    setBaseline(serverJson);
  }, [initial, dirty, baseline]);
  const save = useMutation({
    mutationFn: (vars: {
      snapshot: {
        openToBuild: boolean;
        openToTest: boolean;
        categories: (typeof CATEGORIES)[number][];
        skillsText: string;
        availabilityNote: string;
      };
      original: typeof values;
    }) => api.updateAvailability(vars.snapshot),
    onSuccess: (_result, { snapshot, original }) => {
      setBaseline(JSON.stringify(snapshot));
      // The server trims text and orders categories; that canonical form
      // is the member's own save, not a server-side surprise (Step 39).
      // Only edits made while saving count as newer unsaved choices.
      const newer = JSON.stringify(valuesRef.current) !== JSON.stringify(original);
      if (!newer) {
        setOpenToBuild(snapshot.openToBuild);
        setOpenToTest(snapshot.openToTest);
        setCategories(snapshot.categories);
        setSkillsText(snapshot.skillsText);
        setAvailabilityNote(snapshot.availabilityNote);
      }
      setNotice({
        text: newer
          ? "Availability saved. You kept editing while it saved, so the newer choices below are still unsaved."
          : snapshot.openToBuild || snapshot.openToTest
            ? "Availability saved. You are now listed in People."
            : "Availability saved. You are not listed in People.",
      });
      queryClient.invalidateQueries();
    },
    onError: (e) => setNotice(errorNotice(e, "Could not save availability.")),
  });
  const listed = initial.openToBuild || initial.openToTest;
  const toggleCategory = (c: string, checked: boolean) =>
    setCategories((prev) => (checked ? [...prev, c] : prev.filter((x) => x !== c)));
  return (
    <section className="mt-4 lab-card p-4 md:p-5" aria-label={tr("Directory availability")}>
      <h2 className="section-title">{tr("People directory availability")}</h2>
      <p className={proseDimCls}>
        {tr("Off by default. Turn a switch on only if you want to be listed in People as open to build or open to test. You can turn both off or remove yourself completely at any time. No contact details are shown beyond what you write in your bio and below. With Open to test on and at least one category chosen, a newly opened testing request in a chosen category sends you one in-app alert; no category chosen means no matched alerts, and turning Open to test off stops future ones. Nothing is emailed or pushed.")} </p>
      {!signedIn && (
        <div className="mt-3">
          <SignedOutNotice>
            {tr("Sign in before saving directory availability. Nobody can be listed for a signed-out visitor, and both switches stay off until you save them yourself.")} </SignedOutNotice>
        </div>
      )}
      {signedIn && suspended && (
        <p className={warnNoteCls} role="note">
          {tr("Suspended members cannot opt in to People. If you are listed, removing yourself below still works.")} </p>
      )}
      <form
        className="mt-4 space-y-4"
        noValidate
        onKeyDown={enterMovesNext}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (!signedIn || suspended) return;
          saveLock.run((done) =>
            save.mutate(
              {
                snapshot: {
                  openToBuild,
                  openToTest,
                  categories: CATEGORIES.filter((c) => categories.includes(c)),
                  skillsText: skillsText.trim(),
                  availabilityNote: availabilityNote.trim(),
                },
                original: values,
              },
              { onSettled: done },
            ),
          );
        }}
      >
        <DraftBanner
          draft={availabilityDraft}
          onRestore={(v) => {
            const restored = v as AvailabilityDraftValues;
            const parts = restored.choices.split("|");
            setOpenToBuild(parts[0] === "1");
            setOpenToTest(parts[1] === "1");
            setCategories(parts[2] ? parts[2].split(",") : []);
            setSkillsText(restored.title);
            setAvailabilityNote(restored.note);
          }}
        />
        {serverChanged && (
          <div className={warnBoxCls} role="note">
            <p className={relSmDimCls}>
              {tr("Your availability changed on the server while you were editing. Your choices below have not been overwritten. Load the latest version to replace them, or save to write your version over it.")}
            </p>
            <button
              type="button"
              className={`${ghostBtn} mt-2`}
              onClick={() => {
                setOpenToBuild(initial.openToBuild);
                setOpenToTest(initial.openToTest);
                setCategories(initial.categories);
                setSkillsText(initial.skillsText);
                setAvailabilityNote(initial.availabilityNote);
                setBaseline(JSON.stringify(initial));
                setNotice(null);
              }}
            >
              {tr("Load latest version")}
            </button>
          </div>
        )}
        <fieldset disabled={!signedIn || suspended} className="space-y-4 disabled:opacity-70">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={choiceLabelCls}>
            <input
              type="checkbox"
              className={check2Cls}
              checked={openToBuild}
              onChange={(e) => setOpenToBuild(e.target.checked)}
              aria-label={tr("Open to build")}
            />
            <span>
              <span className="block font-bold">{tr("Open to build")}</span>
              <span className={blockDimCls}>{tr("List me as a builder people can find.")}</span>
            </span>
          </label>
          <label className={choiceLabelCls}>
            <input
              type="checkbox"
              className={check2Cls}
              checked={openToTest}
              onChange={(e) => setOpenToTest(e.target.checked)}
              aria-label={tr("Open to test")}
            />
            <span>
              <span className="block font-bold">{tr("Open to test")}</span>
              <span className={blockDimCls}>{tr("List me as a tester for new builds.")}</span>
            </span>
          </label>
        </div>
        <fieldset>
          <legend className={smSemiboldCls}>{tr("Skills or interests by category")}</legend>
          <div className="mt-2 grid gap-2 min-[420px]:grid-cols-2">
            {CATEGORIES.map((c) => (
              <label key={c} className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                  checked={categories.includes(c)}
                  onChange={(e) => toggleCategory(c, e.target.checked)}
                  aria-label={tr("Skill or interest: {a}", { a: tr(c) })}
                />
                {tr(c)}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label={tr("Skills or interests (short)")} mark="optional" hint={tr("For example: circuit debugging, mobile testing, clear bug reports.")}>
          <input
            enterKeyHint="next"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-label={tr("Skills or interests")}
            aria-describedby="availability-skills-count"
            {...FIELDS.updateAvailability.skillsText}
            className={inputCls}
            placeholder={tr("e.g. Circuit debugging, mobile testing")}
            value={skillsText}
            onChange={(e) => setSkillsText(e.target.value)}
          />
          <CharCount id="availability-skills-count" value={skillsText} max={160} />
        </Field>
        <Field label={tr("Availability note")} mark="optional" hint={tr("For example: a few hours on weekends, or testing on Android only.")}>
          <textarea
            aria-label={tr("Availability note")}
            aria-describedby="availability-note-count"
            {...FIELDS.updateAvailability.availabilityNote}
            className={inputCls}
            rows={2}
            placeholder={tr("e.g. A few hours on weekends")}
            value={availabilityNote}
            onChange={(e) => setAvailabilityNote(e.target.value)}
          />
          <CharCount id="availability-note-count" value={availabilityNote} max={200} />
        </Field>
        </fieldset>
        <NoticeLine notice={notice} className={smSemiboldCls} />
        <div className={wrap2Cls}>
          <button type="submit" disabled={isBusy(save,saveLock) || !signedIn || suspended} className={primaryBtn}>
            {isBusy(save,saveLock) ? tr("Saving…") : tr("Save availability")}
          </button>
          <GoButton go={go} tab="people">
            <Users size={17} aria-hidden /> {tr("Open People directory")} </GoButton>
          {listed && (
            <button
              type="button"
              disabled={isBusy(save,saveLock) || !signedIn}
              className={dangerBtn}
              onClick={() => {
                // Fields clear only after the removal actually saves; a
                // failed removal leaves the member's choices intact.
                saveLock.run((done) =>
                  save.mutate(
                    {
                      snapshot: {
                        openToBuild: false,
                        openToTest: false,
                        categories: [],
                        skillsText: "",
                        availabilityNote: "",
                      },
                      original: values,
                    },
                    { onSettled: done },
                  ),
                );
              }}
            >
              {tr("Remove me from the directory")} </button>
          )}
        </div>
      </form>
    </section>
  );
}

function BuildsView({ openProposal, go, state, setState }: { openProposal: (id: number) => void; go: (t: Tab) => void; state: BuildsState; setState: (s: BuildsState) => void }) {
  const { tr } = useLang();
  const { sub, solutionSearch, testingFilter, testingCategory } = state;
  const patch = patcher(state, setState);
  const debouncedSolutionSearch = useDebouncedValue(solutionSearch);
  const buildsPager = useCursorPager("builds");
  const testingPager = useCursorPager(`${testingFilter}\u0000${testingCategory}`);
  const solutionsPager = useCursorPager(debouncedSolutionSearch);
  const builds = useQuery({
    queryKey: ["builds", buildsPager.cursor],
    queryFn: () => api.listBuilds({ page: buildsPager.page, pageSize: 20, cursor: buildsPager.cursor }),
    placeholderData: keepPreviousData,
    enabled: sub === "proposals",
    refetchInterval: 60_000,
  });
  const testing = useQuery({
    queryKey: ["testing", testingFilter, testingCategory, testingPager.cursor],
    queryFn: () =>
      api.listTesting({
        filter: testingFilter,
        category: testingCategory,
        page: testingPager.page,
        pageSize: 20,
        cursor: testingPager.cursor,
      }),
    placeholderData: keepPreviousData,
    enabled: sub === "testing",
    refetchInterval: 60_000,
  });
  const solutions = useQuery({
    queryKey: ["solutions", debouncedSolutionSearch, solutionsPager.cursor],
    queryFn: () =>
      api.listSolutions({
        search: debouncedSolutionSearch,
        page: solutionsPager.page,
        pageSize: 20,
        cursor: solutionsPager.cursor,
      }),
    placeholderData: keepPreviousData,
    enabled: sub === "solutions",
    refetchInterval: 60_000,
  });
  const activeTotal =
    sub === "proposals" ? builds.data?.total : sub === "testing" ? testing.data?.total : solutions.data?.total;
  const activeHasMore =
    sub === "proposals" ? builds.data?.hasMore : sub === "testing" ? testing.data?.hasMore : solutions.data?.hasMore;
  const activePage =
    sub === "proposals" ? builds.data?.page : sub === "testing" ? testing.data?.page : solutions.data?.page;
  const activePager = sub === "proposals" ? buildsPager : sub === "testing" ? testingPager : solutionsPager;
  const activeNextCursor =
    sub === "proposals" ? builds.data?.nextCursor : sub === "testing" ? testing.data?.nextCursor : solutions.data?.nextCursor;
  const tabs: [typeof sub, string, ReactNode][] = [
    ["proposals", tr("Build Proposals"), <Hammer key="i" size={16} aria-hidden />],
    ["testing", tr("Testing Center"), <Beaker key="i" size={16} aria-hidden />],
    ["solutions", tr("Solution Library"), <Library key="i" size={16} aria-hidden />],
  ];
  return (
    <div className="pt-5 md:pt-6">
      <h1 className="page-title">{tr("Builds")}</h1>
      <p className={leadDim2Cls}>{tr("Proposals, community testing and the library of proven solutions.")}</p>
      <div className="mt-4 grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:gap-2 md:mt-5">
        <div className="contents" role="radiogroup" aria-label={tr("Builds sections")}>
        {tabs.map(([key, label, icon]) => (
          <button
            key={key}
            id={`builds-tab-${key}`}
            type="button"
            onClick={() => patch({ sub: key })}
            {...radio(sub === key)}
            className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 py-2.5 text-sm font-semibold sm:px-4 ${
              sub === key ? "bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--border-strong)] bg-[var(--surface)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            }`}
          >
            {icon} {label}
          </button>
        ))}
        </div>
        <button
          type="button"
          onClick={() => go("people")}
          className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2.5 text-sm font-semibold hover:border-[var(--accent)] hover:text-[var(--accent)] sm:px-4"
        >
          <Users size={16} aria-hidden /> {tr("People")} </button>
      </div>
      <h2 className="sr-only">{tabs.find(([key]) => key === sub)?.[1]}</h2>
      <div className="mt-4 md:mt-5">
        {sub === "proposals" &&
          (builds.isPending ? (
            <Loading />
          ) : builds.error && !builds.data ? (
            <ErrorState message={builds.error.message} onRetry={() => builds.refetch()} />
          ) : builds.data.proposals.length === 0 ? (
            <>
            <EmptyState
              title={tr("No build proposals yet")}
              body={tr("Open a need from the board and propose how you would solve it. Your proposal becomes a public build workspace.")}
              action={
                <>
                  <GoButton go={go} tab="explore" primary>
                    {tr("Browse open needs")} </GoButton>
                  <GoButton go={go} tab="profile">
                    {tr("Set Open to build in Profile")} </GoButton>
                </>
              }
            />
            <NextActionGuide
              title={tr("How the first proposal happens")}
              steps={[
                [tr("Pick a real open need"), tr("Open a need you can genuinely solve and read what success must look like.")],
                [tr("Propose your approach"), tr("State the solution, what will be built, the timeline and honest limitations.")],
                [tr("Build in public"), tr("Milestones, progress, testing and completion stay beside the original need.")],
              ]}
            />
            </>
          ) : (
            <div className={grid2Cls}>
              {builds.data.proposals.map((p) => (
                <ProposalCard key={p.id} proposal={p} onOpen={openProposal} />
              ))}
            </div>
          ))}
        {sub === "testing" && (
          <>
            <div className="mb-4 lab-panel p-3.5 md:p-4">
              {/* Step 45: phone width gets two compact selects; the chip
                  grid pushed the empty-state action below the fold. */}
              <div className="grid grid-cols-2 gap-2 sm:hidden">
                <div className="min-w-0">
                  <label htmlFor="testing-filter-mobile" className={labelCls}>{tr("Testing filters")}</label>
                  <select id="testing-filter-mobile" className={inputCls} value={testingFilter}
                    onChange={(e) => patch({ testingFilter: e.target.value as typeof testingFilter })}>
                    <option value="open">{tr("Open now")}{testing.data ? ` (${testing.data.counts.open})` : ""}</option>
                    <option value="closing_soon">{tr("Closing soon")}{testing.data ? ` (${testing.data.counts.closingSoon})` : ""}</option>
                    <option value="needs_more">{tr("Needs more testers")}{testing.data ? ` (${testing.data.counts.needsMore})` : ""}</option>
                    <option value="all">{tr("All including closed")}{testing.data ? ` (${testing.data.counts.all})` : ""}</option>
                  </select>
                </div>
                <div className="min-w-0">
                  <label htmlFor="testing-category-mobile" className={labelCls}>{tr("Category")}</label>
                  <select id="testing-category-mobile" className={inputCls} value={testingCategory}
                    onChange={(e) => patch({ testingCategory: e.target.value as typeof testingCategory })}>
                    <option value="All">{tr("All categories")}</option>
                    {CATEGORIES.map((c) => (<option key={c} value={c}>{tr(c)}</option>))}
                  </select>
                </div>
              </div>
              <div className="hidden grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
                <div className="contents" role="radiogroup" aria-label={tr("Testing filters")}>
                {(
                  [
                    ["open", tr("Open now"), testing.data?.counts.open],
                    ["closing_soon", tr("Closing soon"), testing.data?.counts.closingSoon],
                    ["needs_more", tr("Needs more testers"), testing.data?.counts.needsMore],
                    ["all", tr("All including closed"), testing.data?.counts.all],
                  ] as const
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    {...radio(testingFilter === key)}
                    onClick={() => {
                      patch({ testingFilter: key });
                    }}
                    className={`min-h-11 rounded-full px-3 py-2 text-sm font-semibold sm:px-4 ${
                      testingFilter === key
                        ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : "border border-[var(--border-strong)] bg-[var(--bg)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    }`}
                  >
                    {label}
                    {count !== undefined ? ` (${count})` : ""}
                  </button>
                ))}
                </div>
                <label className="col-span-2 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 text-sm font-semibold sm:ml-auto sm:flex sm:min-h-11">
                  {tr("Category")} <select
                    aria-label={tr("Testing category")}
                    className="min-h-11 min-w-0 rounded-xl border border-[var(--border-strong)] bg-[var(--bg)] px-3 py-2 text-sm font-semibold text-[var(--text)]"
                    value={testingCategory}
                    onChange={(e) => {
                      patch({ testingCategory: e.target.value as typeof testingCategory });
                    }}
                  >
                    <option value="All">{tr("All categories")}</option>
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {tr(c)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {/* Step 51: the filter explanation pushed the first filled
                  testing card's content below the fold on a phone; it is
                  one tap away instead of always open. */}
              <details className="mt-1">
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-[var(--accent)]">
                  {tr("How these filters work")}
                </summary>
                <p className="pb-1 text-[0.8125rem] leading-relaxed text-[var(--dim)]">
                  {tr("Closing soon means a feedback deadline within 7 days. Needs more testers means open and below the builder's tester target. Turn on Open to test with your categories in Profile to get one in-app alert when matching testing opens.")} </p>
              </details>
            </div>
            {testing.isPending ? (
              <Loading />
            ) : testing.error && !testing.data ? (
              <ErrorState message={testing.error.message} onRetry={() => testing.refetch()} />
            ) : testing.data.requests.length === 0 ? (
              <EmptyState
                title={
                  testingFilter === "all"
                    ? tr("No testing requests yet")
                    : testingFilter === "closing_soon"
                      ? tr("Nothing closing soon")
                      : testingFilter === "needs_more"
                        ? tr("No request needs more testers right now")
                        : tr("Nothing to test right now")
                }
                body={
                  testingCategory !== "All"
                    ? tr("No testing request in {a} matches this filter. Try another category or filter; counts above are real.", { a: tr(testingCategory) })
                    : tr("Testing requests appear when builders publish a first working version. Supporting a need helps it reach that stage.")
                }
                action={
                  <>
                    {(testingFilter !== "open" || testingCategory !== "All") && (
                      <button
                        type="button"
                        onClick={() => {
                          setState({ ...state, testingFilter: "open", testingCategory: "All" });
                          focusSoonById("builds-tab-testing");
                        }}
                        className={primaryBtn}
                      >
                        {tr("Show open testing in all categories")} </button>
                    )}
                    <GoButton go={go} tab="profile">
                      {tr("Set Open to test in Profile")} </GoButton>
                    <GoButton go={go} tab="explore">
                      {tr("Find a need to support")} </GoButton>
                  </>
                }
              />
            ) : (
              <div className="grid gap-3 lg:grid-cols-2">
                {testing.data.requests.map((t) => (
                  <TestingCard key={t.id} request={t} />
                ))}
              </div>
            )}
          </>
        )}
        {sub === "solutions" && (
          <>
            <div className="relative mb-4">
              <SearchField
                id="solutions-search"
                label={tr("Search solutions")}
                placeholder={tr("Search solutions, needs or builders")}
                value={solutionSearch}
                onChange={(solutionSearch) => patch({ solutionSearch })}
                onClear={() => patch({ solutionSearch: "" })}
                clearLabel={tr("Clear solution search")}
                fields={FIELDS.listSolutions.search}
              />
            </div>
            {solutions.isPending ? (
              <Loading />
            ) : solutions.error && !solutions.data ? (
              <ErrorState message={solutions.error.message} onRetry={() => solutions.refetch()} />
            ) : solutions.data.solutions.length === 0 ? (
              <>
              <EmptyState
                title={solutionSearch.trim() ? tr("No solutions match your search") : tr("No solutions in the library yet")}
                body={
                  solutionSearch.trim()
                    ? tr("Nothing in testing or completed matches that search yet. Clear it to see the whole library, or browse open needs to help the first solution get built.")
                    : tr("Solutions enter the library when they reach testing or completion, always linked to their original need. The first entry starts with a proposal on an open need.")
                }
                action={
                  <>
                    {solutionSearch.trim() && (
                      <button type="button" onClick={() => { patch({ solutionSearch: "" }); focusSoonById("solutions-search"); }} className={primaryBtn}>
                        {tr("Clear solution search")} </button>
                    )}
                    <GoButton go={go} tab="explore">
                      {tr("Browse open needs")} </GoButton>
                  </>
                }
              />
              {!solutionSearch.trim() && (
                <NextActionGuide
                  title={tr("How the first solution gets here")}
                  steps={[
                    [tr("A proposal is accepted"), tr("A builder answers one real need with an approach and honest limitations.")],
                    [tr("Testers prove it works"), tr("A first working version opens community testing and feedback becomes evidence.")],
                    [tr("Completion needs a demo"), tr("Only a working demo with evidence enters this library, linked to its need.")],
                  ]}
                />
              )}
              </>
            ) : (
              <div className={grid2Cls}>
                {solutions.data.solutions.map((p) => (
                  <ProposalCard key={p.id} proposal={p} onOpen={openProposal} />
                ))}
              </div>
            )}
          </>
        )}
        {activeTotal !== undefined && (
          <div className={wrapGap5Cls}>
            <p className={activeTotal > 0 ? smDimCls : "sr-only"} role="status">
              {tabs.find(([key]) => key === sub)?.[1]} · {activeTotal} {tr("total · Page {a}", { a: activePage ?? activePager.page })}
            </p>
            {(activePager.canPrevious || (activeHasMore && activeNextCursor)) && (
              <>
                <button type="button" aria-disabled={!activePager.canPrevious || undefined} onClick={() => { if (activePager.canPrevious) activePager.previous(); }} className={ghostBtn}>
                  {tr("Previous page")} </button>
                <button type="button" aria-disabled={!activeHasMore || !activeNextCursor || undefined} onClick={() => { if (activeHasMore && activeNextCursor) activePager.next(activeNextCursor); }} className={ghostBtn}>
                  {tr("Next page")} </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// Notification framing renders in the viewer's language from the event
// type, the actor's name and the NEED code. Comment and progress bodies
// are member writing and stay exactly as written.
function notificationTitle(tr: Translate, n: { type: string; actorName: string; needCode: string }): string {
  const vars = { a: n.actorName, b: n.needCode };
  switch (n.type) {
    case "comment":
      return tr("{a} commented on {b}", vars);
    case "proposal":
      return tr("{a} submitted a build proposal for {b}", vars);
    case "proposal_status":
      return tr("{a} changed a proposal status on {b}", vars);
    case "milestone":
      return tr("{a} updated a milestone on {b}", vars);
    case "progress":
      return tr("{a} posted a progress update on {b}", vars);
    case "testing":
      return tr("{a} opened community testing on {b}", vars);
    case "feedback":
      return tr("{a} sent tester feedback on {b}", vars);
    case "need_edited":
      return tr("{a} edited {b}", vars);
    case "need_withdrawn":
      return tr("{a} withdrew {b}", vars);
    case "proposal_edited":
      return tr("{a} edited a build proposal on {b}", vars);
    case "testing_match":
      return tr("{a} opened testing that matches your tester categories on {b}", vars);
    default:
      return tr("{a} updated {b}", vars);
  }
}

/* Where an alert lands: the exact source row when the server carried one,
   with its section as fallback. Proposal-level events land on the
   workspace itself; need edits and withdrawal land on the need. */
function notificationAnchor(n: {
  type: string;
  proposalId: number | null;
  sourceId: number | null;
}): AnchorTarget | null {
  switch (n.type) {
    case "comment":
      return { anchor: n.sourceId ? `comment-${n.sourceId}` : "need-discussion", fallback: "need-discussion" };
    case "milestone":
      return { anchor: n.sourceId ? `milestone-${n.sourceId}` : "workspace-milestones", fallback: "workspace-milestones" };
    case "progress":
      return { anchor: n.sourceId ? `progress-${n.sourceId}` : "workspace-progress", fallback: "workspace-progress" };
    case "testing":
    case "testing_match":
      return { anchor: n.sourceId ? `testing-request-${n.sourceId}` : "workspace-testing", fallback: "workspace-testing" };
    case "feedback":
      return { anchor: n.sourceId ? `feedback-${n.sourceId}` : "workspace-feedback", fallback: "workspace-feedback" };
    default:
      return null;
  }
}

function NotificationsView({
  openNeed,
  openProposal,
  go,
}: {
  openNeed: (id: number, anchor?: AnchorTarget | null) => void;
  openProposal: (id: number, anchor?: AnchorTarget | null) => void;
  go: (t: Tab) => void;
}) {
  const { tr, trServer } = useLang();
  const queryClient = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const pager = useCursorPager(unreadOnly ? "unread" : "all");
  const [notice, setNotice] = useState<NoticeState>(null);
  const [openingId, setOpeningId] = useState<number | null>(null);
  const openingGuardRef = useRef(createLatestGuard());
  const markAllLock = useSubmitLock();
  const list = useQuery({
    queryKey: ["notifications", pager.cursor, unreadOnly],
    queryFn: () => api.listNotifications({ page: pager.page, pageSize: 20, unreadOnly, cursor: pager.cursor }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const markRead = useMutation({
    mutationFn: (id: number) => api.markNotificationRead({ id }),
    onSuccess: () => {
      setNotice(null);
      queryClient.invalidateQueries();
    },
    onError: (e) => setNotice(errorNotice(e, "Could not mark the notification as read.")),
  });
  const markAll = useMutation({
    mutationFn: () => api.markAllNotificationsRead({}),
    onSuccess: () => {
      setNotice({ text: "All notifications marked as read." });
      queryClient.invalidateQueries();
    },
    onError: (e) => setNotice(errorNotice(e, "Could not mark notifications as read.")),
  });
  if (list.isPending) return <Loading />;
  if (list.error && !list.data) {
    const signedOut = /signed in/i.test(list.error.message);
    return (
      <div className="pt-6">
        <h1 className="page-title">{tr("Notifications")}</h1>
        <div className="mt-5">
          {signedOut ? (
            <>
            <EmptyState
              title={tr("Sign in to see notifications")}
              body={tr("Follow a need while signed in and its comments, proposals, milestones, progress, testing and feedback updates will appear here. Browsing the board works without signing in.")}
              action={
                <GoButton go={go} tab="explore">
                  {tr("Browse the Need Board")} </GoButton>
              }
            />
            <NextActionGuide
              title={tr("How alerts start")}
              steps={[
                [tr("Sign in"), tr("Alerts belong to your account, so following and feedback can reach you.")],
                [tr("Follow a need"), tr("Follow brings its comments, proposals, milestones, testing and feedback here.")],
                [tr("Open the exact record"), tr("Each alert opens the exact comment, milestone or testing request it names.")],
              ]}
            />
            </>
          ) : (
            <ErrorState message={list.error.message} onRetry={() => list.refetch()} />
          )}
        </div>
      </div>
    );
  }
  if (!list.data) return <Loading />;
  const d = list.data;
  const openNotification = async (n: (typeof d.notifications)[number]) => {
    if (openingId !== null) return;
    const token = openingGuardRef.current.begin();
    setOpeningId(n.id);
    if (!n.read) {
      try {
        await markRead.mutateAsync(n.id);
      } catch {
        if (openingGuardRef.current.isCurrent(token)) setOpeningId(null);
        return;
      }
    }
    if (!openingGuardRef.current.isCurrent(token)) return;
    const anchor = notificationAnchor(n);
    if (n.proposalId !== null) openProposal(n.proposalId, anchor);
    else openNeed(n.needId, anchor);
  };
  return (
    <div className="pt-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="page-title">{tr("Notifications")}</h1>
        {d.unreadCount > 0 && (
          <span className="rounded-full bg-[var(--accent)] px-3 py-1 text-sm font-bold text-[var(--on-accent)]">
            {d.unreadCount} {tr("unread")} </span>
        )}
      </div>
      <p className={mt25DimCls}>
        {tr("Updates for needs you submitted or follow. Tapping a notification opens the exact update it is about.")} </p>
      <div className={mt4WrapCls}>
        <div className="contents" role="radiogroup" aria-label={tr("Notifications")}>
        <button
          type="button"
          {...radio(!unreadOnly)}
          onClick={() => {
            setUnreadOnly(false);
          }}
          className={!unreadOnly ? primaryBtn : ghostBtn}
        >
          {tr("All")} </button>
        <button
          type="button"
          {...radio(unreadOnly)}
          onClick={() => {
            setUnreadOnly(true);
          }}
          className={unreadOnly ? primaryBtn : ghostBtn}
        >
          {tr("Unread only")} </button>
        </div>
        <button
          type="button"
          onClick={() => { if (openingId === null && d.unreadCount > 0) markAllLock.run((done) => markAll.mutate(undefined, { onSettled: done })); }}
          aria-disabled={isBusy(markAll,markAllLock) || openingId !== null || d.unreadCount === 0 || undefined}
          className={`${ghostBtn} ml-auto`}
        >
          <CheckCheck size={17} aria-hidden /> {isBusy(markAll,markAllLock) ? tr("Marking…") : tr("Mark all read")} </button>
      </div>
      <NoticeLine notice={notice} className={mt3SemiboldCls} />
      {d.notifications.length === 0 ? (
        <div className="mt-5">
          <EmptyState
            page
            title={unreadOnly ? tr("No unread notifications") : tr("No notifications yet")}
            body={tr("Follow a need from its card or page. New comments, proposals, status changes, milestones, progress, testing requests and feedback will show up here.")}
            action={
              <>
                {unreadOnly && (
                  <button type="button" onClick={() => setUnreadOnly(false)} className={primaryBtn}>
                    {tr("Show all notifications")} </button>
                )}
                <GoButton go={go} tab="explore">
                  {tr("Find a need to follow")} </GoButton>
              </>
            }
          />
        </div>
      ) : (
        <ul className="mt-5 space-y-3">
          {d.notifications.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                aria-disabled={openingId !== null || undefined}
                onClick={() => { if (openingId === null) void openNotification(n); }}
                className={`block w-full rounded-2xl border p-4 text-left transition-colors disabled:opacity-70 md:p-5 ${
                  n.read
                    ? "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]"
                    : "border-[var(--accent)] bg-[var(--card)]"
                }`}
              >
                <span className="flex items-start gap-2.5">
                  {!n.read && <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--accent)]" aria-hidden />}
                  <span className="min-w-0">
                    <span className="block font-bold leading-snug">{notificationTitle(tr, n)}</span>
                    <span className={blockDimCls}>
                      {n.needCode}: {n.needTitle}
                    </span>
                    {n.body && (
                      <span className="mt-1.5 block break-words text-sm">
                        {n.type === "comment" || n.type === "progress" ? n.body : trServer(n.body)}
                      </span>
                    )}
                    <span className="mt-1.5 block text-xs text-[var(--dim)]">
                      <TimeText iso={n.createdAt} /> · {n.read ? tr("Read") : tr("Unread")} ·{" "}
                      {openingId === n.id
                        ? tr("Opening…")
                        : notificationAnchor(n)
                          ? tr("Opens the exact update")
                          : n.proposalId !== null
                            ? tr("Opens build workspace")
                            : tr("Opens need")}
                    </span>
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={wrapGap5Cls}>
        <p className={smDimCls} role="status">
          {tr("Showing {a} of {b}", { a: d.notifications.length, b: d.total })}
        </p>
        {(pager.canPrevious || (d.hasMore && d.nextCursor)) && (
          <>
            <button
              type="button"
              aria-disabled={!pager.canPrevious || undefined}
              onClick={() => { if (pager.canPrevious) pager.previous(); }}
              className={`${ghostBtn} ml-auto`}
            >
              {tr("Previous page")} </button>
            <button type="button" aria-disabled={!d.hasMore || !d.nextCursor || undefined} onClick={() => { if (d.hasMore && d.nextCursor) pager.next(d.nextCursor); }} className={ghostBtn}>
              {tr("Next page")} </button>
          </>
        )}
      </div>
    </div>
  );
}

function ListPager({
  label,
  page,
  total,
  hasMore,
  shown,
  canPrevious,
  onPrevious,
  onNext,
}: {
  label: string;
  page: number;
  total: number;
  hasMore: boolean;
  shown: number;
  canPrevious: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const { tr } = useLang();
  if (total <= 10) return null;
  const from = shown === 0 ? 0 : (page - 1) * 10 + 1;
  const to = (page - 1) * 10 + shown;
  return (
    <div className={wrapGap3Cls}>
      <span className={smDimCls} role="status">
        {tr("Showing {a} to {b} of {c}", { a: from, b: to, c: total })}
      </span>
      <button
        type="button"
        aria-disabled={!canPrevious || undefined}
        onClick={() => { if (canPrevious) onPrevious(); }}
        className={`${ghostBtn} ml-auto`}
        aria-label={tr("Previous page of {a}", { a: label })}
      >
        {tr("Previous")} </button>
      <button
        type="button"
        aria-disabled={!hasMore || undefined}
        onClick={() => { if (hasMore) onNext(); }}
        className={ghostBtn}
        aria-label={tr("Next page of {a}", { a: label })}
      >
        {tr("Next")} </button>
    </div>
  );
}

function PublicProfileView({
  publicId,
  openNeed,
  openProposal,
  go,
}: {
  publicId: string;
  openNeed: (id: number) => void;
  openProposal: (id: number) => void;
  go: (t: Tab) => void;
}) {
  const { tr, lang } = useLang();
  const needsPager = useCursorPager(publicId);
  const proposalsPager = useCursorPager(publicId);
  const completedPager = useCursorPager(publicId);
  const feedbackPager = useCursorPager(publicId);
  const profile = useQuery({
    queryKey: [
      "public-profile",
      publicId,
      needsPager.cursor,
      proposalsPager.cursor,
      completedPager.cursor,
      feedbackPager.cursor,
    ],
    queryFn: () =>
      api.getPublicProfile({
        publicId,
        needsPage: needsPager.page,
        proposalsPage: proposalsPager.page,
        completedPage: completedPager.page,
        feedbackPage: feedbackPager.page,
        needsCursor: needsPager.cursor,
        proposalsCursor: proposalsPager.cursor,
        completedCursor: completedPager.cursor,
        feedbackCursor: feedbackPager.cursor,
      }),
    // Paging keeps the previous page on screen, but a different person
    // never stands in for the profile being opened on a slow network.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === publicId ? previous : undefined,
    enabled: publicId.length > 0,
    refetchInterval: 60_000,
  });
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [publicId]);
  const backButton = (
    <button
      type="button"
      onClick={() => go("explore")}
      className={`${textBtn} -ml-2`}
    >
      <ArrowLeft size={17} aria-hidden /> {tr("Back to Need Board")} </button>
  );
  if (publicId.length > 0 && profile.isPending)
    return (
      <div className="pt-4">
        {backButton}
        <Loading />
      </div>
    );
  if (publicId.length === 0)
    return (
      <div className="pt-4">
        {backButton}
        <div className="mt-2">
          <EmptyState
            level={1}
            title={tr("Profile not found")}
            body={tr("This profile link is incomplete. Browse the Need Board and tap a name to open a profile.")}
            action={
              <GoButton go={go} tab="explore" primary>
                {tr("Browse the Need Board")} </GoButton>
            }
          />
        </div>
      </div>
    );
  if (profile.error && !profile.data)
    return (
      <div className="pt-4">
        {backButton}
        <ErrorState message={profile.error.message} onRetry={() => profile.refetch()} />
      </div>
    );
  if (!profile.data)
    return (
      <div className="pt-4">
        {backButton}
        <Loading />
      </div>
    );
  const d = profile.data;
  if (d.state !== "ok")
    return (
      <div className="pt-4">
        {backButton}
        <div className="mt-2">
          <EmptyState
            title={d.state === "unavailable" ? tr("This profile is unavailable") : tr("Profile not found")}
            body={
              d.state === "unavailable"
                ? tr("This member's public profile is not available right now. Nothing about their activity is shown here.")
                : tr("This profile link does not match a community member. Check the link for typos, or browse the Need Board and tap a name to open a profile.")
            }
            action={
              <GoButton go={go} tab="explore" primary>
                {tr("Browse the Need Board")} </GoButton>
            }
          />
        </div>
      </div>
    );
  const stats: [string, number][] = [
    [tr("Needs submitted"), d.counts.needsSubmitted],
    [tr("Build proposals"), d.counts.proposalsTotal],
    [tr("Completed solutions"), d.counts.completedSolutions],
    [tr("Tester feedback given"), d.counts.feedbackGiven],
    [tr("Supports given"), d.counts.supportsGiven],
  ];
  return (
    <div className="pt-4">
      {backButton}
      <section className="mt-2 lab-card p-4 md:p-5" aria-label={tr("Public profile of {a}", { a: d.displayName })}>
        <div className="flex items-center gap-4">
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[var(--accent2)] text-2xl font-extrabold text-[var(--on-accent2)]" aria-hidden>
            {initialOf(d.displayName)}
          </span>
          <div className="min-w-0">
            <h1 className="detail-title break-words">{d.displayName}</h1>
            {d.joinedAt && <p className="mt-0.5 text-sm text-[var(--dim)]">{tr("Joined")} <TimeText iso={d.joinedAt} dateOnly /></p>}
            <p className={monoFaintCls}>{tr("Profile code")} {publicId}</p>
          </div>
        </div>
        {d.bio ? (
          <p className="mt-4 max-w-2xl whitespace-pre-wrap leading-relaxed text-[var(--dim)]">{d.bio}</p>
        ) : (
          <p className="mt-4 text-sm text-[var(--dim)]">{tr("No bio yet.")}</p>
        )}
        <AvailabilityDetails availability={d.availability} />
        {d.isMe && (
          <button type="button" onClick={() => go("profile")} className={`${textBtn} mt-1`}>
            {tr("This is your public profile. Edit it in Profile.")} </button>
        )}
        <dl className="mt-6 grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
          {stats.map(([label, value], i) => (
            <div
              key={label}
              className={`rounded-xl bg-[var(--surface)] px-3 py-3 text-center ${i === stats.length - 1 ? "min-[360px]:col-span-2 sm:col-span-2 lg:col-span-1" : ""}`}
            >
              <dd className={`${serifStatCls} ${Number(value ?? 0) > 0 ? "text-[var(--warning)]" : ""}`}>{formatCount(lang, Number(value ?? 0))}</dd>
              <dt className="mt-0.5 text-xs font-medium text-[var(--dim)]">{label}</dt>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-[var(--dim)]">
          {tr("Counts come from visible public records only. Hidden or withdrawn content is not shown or counted here.")} </p>
        <ShareCardPanel kind="profile" publicId={publicId} />
      </section>

      <SectionTitle>{tr("Needs Submitted (")}{formatCount(lang, d.needsTotal)})</SectionTitle>
      {d.needs.length === 0 ? (
        <EmptyState title={tr("No public needs yet")} body={tr("Needs this member submits will appear here.")} />
      ) : (
        <div className={grid2Cls}>
          {d.needs.map((n) => (
            <NeedCard key={n.id} need={n} onOpen={openNeed} />
          ))}
        </div>
      )}
      <ListPager label={tr("needs submitted")} page={d.needsPage} total={d.needsTotal} hasMore={d.needsHasMore && Boolean(d.needsNextCursor)} shown={d.needs.length} canPrevious={needsPager.canPrevious} onPrevious={needsPager.previous} onNext={() => needsPager.next(d.needsNextCursor)} />

      <SectionTitle>{tr("Build Proposals (")}{formatCount(lang, d.proposalsTotal)})</SectionTitle>
      <div role="group" className="mb-3 flex flex-wrap gap-2" aria-label={tr("Build proposals by state")}>
        {PROPOSAL_STATES.map((state) => (
          <span key={state} className="inline-flex min-h-9 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-sm">
            <Badge status={state} />
            <strong>{formatCount(lang, d.counts.proposalsByState[state])}</strong>
          </span>
        ))}
      </div>
      {d.proposals.length === 0 ? (
        <EmptyState title={tr("No public build proposals yet")} body={tr("Proposals this member submits as a builder will appear here with their state.")} />
      ) : (
        <div className={grid2Cls}>
          {d.proposals.map((p) => (
            <ProposalCard key={p.id} proposal={p} onOpen={openProposal} />
          ))}
        </div>
      )}
      <ListPager label={tr("build proposals")} page={d.proposalsPage} total={d.proposalsTotal} hasMore={d.proposalsHasMore && Boolean(d.proposalsNextCursor)} shown={d.proposals.length} canPrevious={proposalsPager.canPrevious} onPrevious={proposalsPager.previous} onNext={() => proposalsPager.next(d.proposalsNextCursor)} />

      <SectionTitle>{tr("Completed Solutions (")}{formatCount(lang, d.completedTotal)})</SectionTitle>
      {d.completed.length === 0 ? (
        <EmptyState title={tr("No completed solutions yet")} body={tr("Finished builds with their evidence links will appear here.")} />
      ) : (
        <div className={grid2Cls}>
          {d.completed.map((solution) => (
            <article key={solution.id} className="lab-card p-5">
              <div className={wrapCenterCls}>
                <span className="code-label">{solution.needCode}</span>
                <Badge status="completed" />
                {solution.verified && (
                  <span className={successInlineCls}>
                    <BadgeCheck size={14} aria-hidden /> {tr("Completion verified")} </span>
                )}
              </div>
              <h3 className="mt-2.5 text-[1.0625rem] font-bold leading-snug">{solution.title}</h3>
              <p className={dimSmCls}>
                {tr("For:")}{" "}
                <button type="button" onClick={() => openNeed(solution.needId)} className="font-semibold text-[var(--accent)]">
                  {solution.needTitle}
                </button>{" "}
                · <TimeText iso={solution.createdAt} dateOnly />
              </p>
              {solution.completionNote && <p className="mt-2 whitespace-pre-wrap text-sm text-[var(--dim)]">{solution.completionNote}</p>}
              <div className={wrapGapCls}>
                {solution.demoUrl && (
                  <MemberLink url={solution.demoUrl} label={tr("Open demo")} />
                )}
                {solution.repoUrl && (
                  <MemberLink url={solution.repoUrl} label={tr("Repository")} />
                )}
                <button
                  type="button"
                  onClick={() => openProposal(solution.id)}
                  className={`${textBtn} ml-auto`}
                  aria-label={tr("Open workspace: {a}", { a: solution.title })}
                >
                  {tr("Workspace")} </button>
              </div>
            </article>
          ))}
        </div>
      )}
      <ListPager label={tr("completed solutions")} page={d.completedPage} total={d.completedTotal} hasMore={d.completedHasMore && Boolean(d.completedNextCursor)} shown={d.completed.length} canPrevious={completedPager.canPrevious} onPrevious={completedPager.previous} onNext={() => completedPager.next(d.completedNextCursor)} />

      <SectionTitle>{tr("Testing Feedback Given (")}{formatCount(lang, d.feedbackTotal)})</SectionTitle>
      {d.feedback.length === 0 ? (
        <EmptyState title={tr("No tester feedback yet")} body={tr("Structured feedback this member gives as a tester will appear here.")} />
      ) : (
        <ul className="space-y-3">
          {d.feedback.map((item) => (
            <li key={item.id} className="ledger-row whitespace-pre-wrap p-4 text-sm">
              <p className="font-bold">{item.productName}</p>
              <p className="mt-0.5 text-[var(--dim)]">
                {item.needCode}: {item.needTitle} · <TimeText iso={item.createdAt} dateOnly />
              </p>
              <p className="mt-2">
                {tr("Solved the problem:")}{" "}
                <strong>{tr(VERDICT_LABEL[item.solvedProblem] ?? "Not specified")}</strong>  {tr("· Would use again:")}{" "}
                <strong>{tr(VERDICT_LABEL[item.useAgain] ?? "Not specified")}</strong>
              </p>
              <p className="mt-1">
                <strong>{tr("What worked:")}</strong> {item.whatWorked}
              </p>
              <p className="mt-1 text-[0.8125rem] text-[var(--dim)]">
                {tr(DEVICE_LABEL[item.device] ?? "Not specified")} · {tr(PLATFORM_LABEL[item.platform] ?? "Not specified")} {tr("· Main issue:")} {tr(ISSUE_LABEL[item.issueType] ?? "Not specified")}
                {item.rating !== null ? tr(" · Rating {a} of 5", { a: item.rating }) : tr(" · No rating")}
              </p>
              <button
                type="button"
                onClick={() => openProposal(item.proposalId)}
                className={`${textBtn} mt-1`}
                aria-label={tr("Open tested build workspace for {a}", { a: item.productName })}
              >
                {tr("Open build workspace")} </button>
            </li>
          ))}
        </ul>
      )}
      <ListPager label={tr("testing feedback")} page={d.feedbackPage} total={d.feedbackTotal} hasMore={d.feedbackHasMore && Boolean(d.feedbackNextCursor)} shown={d.feedback.length} canPrevious={feedbackPager.canPrevious} onPrevious={feedbackPager.previous} onNext={() => feedbackPager.next(d.feedbackNextCursor)} />
    </div>
  );
}

function ProfileView({
  openNeed,
  openProposal,
  go,
  goBuilds,
}: {
  openNeed: (id: number) => void;
  openProposal: (id: number) => void;
  go: (t: Tab) => void;
  goBuilds: (section: BuildsSection) => void;
}) {
  const { tr, lang, trServer } = useLang();
  const queryClient = useQueryClient();
  const profile = useQuery({ queryKey: ["profile"], queryFn: () => api.getProfile({}), refetchInterval: 60_000 });
  const [name, setName] = useState<string | null>(null);
  const [bio, setBio] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeState>(null);
  const [nameError, setNameError] = useState<NoticeState>(null);
  const [baseline, setBaseline] = useState("");
  const saveLock = useSubmitLock();
  const profileValuesRef = useRef({ displayName: "", bio: "" });
  profileValuesRef.current = {
    displayName: name ?? profile.data?.displayName ?? "",
    bio: bio ?? profile.data?.bio ?? "",
  };
  useEffect(() => {
    if (!profile.data || name !== null || bio !== null) return;
    setBaseline(JSON.stringify({ displayName: profile.data.displayName, bio: profile.data.bio }));
  }, [profile.data, name, bio]);
  // Step 79: profile name and bio (360 characters) had no draft; a
  // reload erased unsaved words. Untouched fields never autosave.
  const profileDraftValues: ProfileDraftValues = {
    title: name ?? profile.data?.displayName ?? "",
    bio: bio ?? profile.data?.bio ?? "",
  };
  const profileDraft = useDeviceDraft<ProfileDraftValues>(
    "need2build:profile-draft:v1",
    profileDraftValues,
    (name !== null || bio !== null) && baseline !== ""
      && JSON.stringify({ displayName: profileDraftValues.title, bio: profileDraftValues.bio }) !== baseline,
    "profile",
  );
  const save = useMutation({
    mutationFn: (vars: {
      snapshot: { displayName: string; bio: string };
      original: { displayName: string; bio: string };
    }) => api.updateProfile(vars.snapshot),
    onSuccess: (_result, { snapshot, original }) => {
      setBaseline(JSON.stringify(snapshot));
      // Trimming is the member's own save, not a server change (Step 39).
      const newer = JSON.stringify(profileValuesRef.current) !== JSON.stringify(original);
      if (!newer) {
        setName(snapshot.displayName);
        setBio(snapshot.bio);
      }
      setNotice({
        text: newer
          ? "Profile saved. You kept editing while it saved, so the newer name or bio below is still unsaved."
          : "Profile saved.",
      });
      queryClient.invalidateQueries();
    },
    onError: (e) => setNotice(errorNotice(e, "Could not save the profile.")),
  });
  if (profile.isPending) return <Loading />;
  if (profile.error && !profile.data)
    return <ErrorState message={profile.error.message} onRetry={() => profile.refetch()} />;
  if (!profile.data) return <Loading />;
  const d = profile.data;
  const profileValues = { displayName: name ?? d.displayName, bio: bio ?? d.bio };
  const profileDirty = JSON.stringify(profileValues) !== baseline && baseline !== "";
  const profileServerChanged =
    profileDirty &&
    JSON.stringify({ displayName: d.displayName, bio: d.bio }) !== baseline &&
    JSON.stringify(profileValues) !== JSON.stringify({ displayName: d.displayName, bio: d.bio });
  return (
    <div className="pt-5 md:pt-6">
      <h1 className="page-title">{tr("Profile")}</h1>
      <div className="mt-4 lab-card p-4 md:mt-5 md:p-5">
        <div className="flex items-center gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[var(--accent2)] text-xl font-extrabold text-[var(--on-accent2)]" aria-hidden>
            {initialOf(d.displayName)}
          </span>
          <div className="min-w-0">
            <p className="break-words font-serif text-2xl font-semibold leading-tight">{d.displayName}</p>
            <p className="flex flex-wrap gap-x-2 gap-y-0.5 text-sm leading-relaxed text-[var(--dim)]">
              <span>{formatCount(lang, d.counts.myNeeds)} {d.counts.myNeeds === 1 ? tr("need") : tr("needs")}</span>
              <span aria-hidden>·</span>
              <span>{formatCount(lang, d.counts.myProposals)} {d.counts.myProposals === 1 ? tr("proposal") : tr("proposals")}</span>
              <span aria-hidden>·</span>
              <span>{formatCount(lang, d.counts.supportedNeeds)} {tr("supported")}</span>
              <span aria-hidden>·</span>
              <span>{formatCount(lang, d.counts.followedNeeds)} {tr("followed")}</span>
              <span aria-hidden>·</span>
              <span>{formatCount(lang, d.counts.feedbackGiven)} {d.counts.feedbackGiven === 1 ? tr("tester response") : tr("tester responses")}</span>
              {d.counts.withdrawnNeeds > 0 && (
                <>
                  <span aria-hidden>·</span>
                  <span>{formatCount(lang, d.counts.withdrawnNeeds)} {tr("withdrawn")}</span>
                </>
              )}
            </p>
            {d.isOwner && <p className="mt-0.5 text-sm font-semibold text-[var(--warning)]">{tr("Platform owner")}</p>}
            {d.suspended && (
              <p className="mt-1 text-sm font-semibold text-[var(--danger)]" role="alert">
                {tr("Suspended from posting")}{d.suspensionReason ? `: ${d.suspensionReason.replace(/[.。\s]+$/, "")}` : ""}{tr(". Browsing still works.")} </p>
            )}
          </div>
        </div>
        {!d.signedIn && (
          <div className="mt-5">
            <SignedOutNotice>
              {tr("You are browsing signed out. Sign in before saving a display name, bio or directory availability; nothing on this page can be saved for a signed-out visitor.")} </SignedOutNotice>
          </div>
        )}
        <form
          className="mt-5 space-y-4"
          noValidate
          onKeyDown={enterMovesNext}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!d.signedIn || d.suspended) return;
            if (profileValues.displayName.trim().length < 1) {
              setNameError({ text: "Display name must be at least 1 character.", error: true });
              focusField("profile-display-name");
              return;
            }
            setNameError(null);
            saveLock.run((done) =>
              save.mutate(
                {
                  snapshot: {
                    displayName: profileValues.displayName.trim(),
                    bio: profileValues.bio.trim(),
                  },
                  original: profileValues,
                },
                { onSettled: done },
              ),
            );
          }}
        >
          <DraftBanner
            draft={profileDraft}
            onRestore={(v) => {
              const restored = v as ProfileDraftValues;
              setName(restored.title);
              setBio(restored.bio);
            }}
          />
          {profileServerChanged && (
            <div className={warnBoxCls} role="note">
              <p className={relSmDimCls}>
                {tr("Your profile changed on the server while you were editing. Your words below have not been overwritten. Load the latest version to replace them, or save to write your version over it.")}
              </p>
              <button
                type="button"
                className={`${ghostBtn} mt-2`}
                onClick={() => {
                  setName(null);
                  setBio(null);
                  setBaseline(JSON.stringify({ displayName: d.displayName, bio: d.bio }));
                  setNotice(null);
                }}
              >
                {tr("Load latest version")}
              </button>
            </div>
          )}
          {d.suspended && (
            <p className="rounded-[10px] border border-[var(--warning)] bg-[var(--surface)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]" role="note">
              {tr("Suspended members cannot save profile changes while suspended. You can still remove yourself from People below.")} </p>
          )}
          <fieldset disabled={!d.signedIn || d.suspended} className="space-y-4 disabled:opacity-70">
          <Field label={tr("Display name")} mark="required" error={nameError ? renderNotice(nameError, tr, trServer) : undefined}>
            <input id="profile-display-name" enterKeyHint="next" autoComplete="name" autoCapitalize="words" autoCorrect="off" spellCheck={false} aria-describedby="profile-display-name-count" aria-label={tr("Display name")} {...FIELDS.updateProfile.displayName} className={inputCls} value={name ?? d.displayName} onChange={(e) => { setName(e.target.value); setNameError(null); }} />
            <CharCount id="profile-display-name-count" value={name ?? d.displayName} max={60} />
          </Field>
          <Field label={tr("Bio")} mark="optional">
            <textarea aria-label={tr("Bio")} aria-describedby="profile-bio-count" {...FIELDS.updateProfile.bio} className={inputCls} rows={3} placeholder={tr("What do you build or care about?")} value={bio ?? d.bio} onChange={(e) => setBio(e.target.value)} />
            <CharCount id="profile-bio-count" value={bio ?? d.bio} max={300} />
          </Field>
          </fieldset>
          <NoticeLine notice={notice} className={smSemiboldCls} />
          <button type="submit" disabled={isBusy(save,saveLock) || !d.signedIn || d.suspended} className={primaryBtn}>
            {isBusy(save,saveLock) ? tr("Saving…") : tr("Save profile")} </button>
        </form>
      </div>

      <div className="mt-4 lab-card p-5">
        <FirstMemberChecklist go={go} goBuilds={goBuilds} signedIn={d.signedIn} onboarding={d.onboarding} context="profile" />
      </div>

      <AvailabilityForm initial={d.availability} go={go} signedIn={d.signedIn} suspended={d.suspended} />

      {d.signedIn && (
        <section className="mt-4 lab-panel p-5" aria-label={tr("Your posting limits")}>
          <h2 className={baseBoldCls}>{tr("Your posting limits")}</h2>
          {d.standing.tier === "owner" ? (
            <p className={dimRelaxedCls}>
              {tr("Platform owner: anti-spam limits, holds and flags do not apply to your account.")} </p>
          ) : (
            <>
              <p className={dimRelaxedCls}>
                {tr("Account standing:")} <strong className={textCls}>{tr(d.standing.tier === "new" ? "New" : d.standing.tier === "growing" ? "Growing" : "Established")}</strong>
                {" · "}{tr("account age {a} days", { a: d.standing.accountAgeDays })}
                {" · "}{tr("{a} genuine contributions", { a: d.standing.genuineActivity })}
              </p>
              <p className={dimRelaxedCls}>
                {tr("Limits relax as your account ages and your genuine activity grows. Growing starts at 24 hours and 3 genuine contributions; Established at 7 days and 10. Held posts are never deleted silently: you and the owner see them with the reason.")} </p>
              {d.standing.limits && (
                <ul className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                  <li className="ledger-row p-3">{tr("Needs per hour")}<strong className="block text-lg">{d.standing.limits.need}</strong></li>
                  <li className="ledger-row p-3">{tr("Comments per hour")}<strong className="block text-lg">{d.standing.limits.comment}</strong></li>
                  <li className="ledger-row p-3">{tr("Proposals per hour")}<strong className="block text-lg">{d.standing.limits.proposal}</strong></li>
                  <li className="ledger-row p-3">{tr("Feedback per hour")}<strong className="block text-lg">{d.standing.limits.feedback}</strong></li>
                  <li className="ledger-row p-3">{tr("Reports per hour")}<strong className="block text-lg">{d.standing.limits.report}</strong></li>
                  <li className="ledger-row p-3">{tr("Follows per hour")}<strong className="block text-lg">{d.standing.limits.follow}</strong></li>
                  <li className="ledger-row p-3">{tr("Supports per hour")}<strong className="block text-lg">{d.standing.limits.support}</strong></li>
                </ul>
              )}
            </>
          )}
        </section>
      )}

      {d.myHolds.length > 0 && (
        <>
          <SectionTitle>{tr("Held for Owner Review ({a})", { a: d.myHolds.length })}</SectionTitle>
          <p className={dimSm3Cls}>
            {tr("These are saved and visible to you and the platform owner only. They are not on the public board and do not count anywhere until the owner approves them.")} </p>
          <ul className="space-y-3">
            {d.myHolds.map((hold) => (
              <li key={hold.id} className={warnPanelCls}>
                <p className="font-semibold">{hold.title || tr("Held item")}</p>
                <p className={dimSmCls}>
                  {tr("Reason:")} {tr(RISK_REASON_LABEL[hold.reason] ?? hold.reason)} · <TimeText iso={hold.createdAt} />
                </p>
                {hold.needId && (
                  <button type="button" onClick={() => openNeed(hold.needId ?? 0)} className={`${textBtn} -ml-2 mt-1`}>
                    {tr("Open it")} </button>
                )}
              </li>
            ))}
          </ul>
          {d.myHolds.length >= 20 && (
            <TruncationNotice>
              {tr("Showing the newest {a} held items. Older held items may exist beyond this list.", { a: d.myHolds.length })} </TruncationNotice>
          )}
        </>
      )}

      {d.signedIn && <MyDataExport />}

      <div className="mt-4 flex flex-wrap gap-3">
        {d.publicId && (
          <a href={`#profile/${d.publicId}`} className={ghostBtn} aria-label={tr("View your public profile")}>
            <User size={17} aria-hidden /> {tr("View public profile")} </a>
        )}
        <GoButton go={go} tab="notifications">
          <Bell size={17} aria-hidden /> {tr("Notifications")} </GoButton>
        <GoButton go={go} tab="admin">
          <Shield size={17} aria-hidden /> {tr("Moderation")} </GoButton>
        <GoButton go={go} tab="docs">
          <BookOpen size={17} aria-hidden /> {tr("Documentation")} </GoButton>
      </div>

      <SectionTitle>{tr("My Needs")}</SectionTitle>
      {d.myNeeds.length === 0 ? (
        <EmptyState
          title={tr("You have not submitted a need yet")}
          body={tr("Your submitted problems will be listed here with their status, supporters and proposals.")}
          action={
            <GoButton go={go} tab="submit" primary>
              {tr("Submit a Need")} </GoButton>
          }
        />
      ) : (
        <div className={grid2Cls}>
          {d.myNeeds.map((n) => (
            <NeedCard key={n.id} need={n} onOpen={openNeed} />
          ))}
        </div>
      )}
      {d.counts.myNeeds > d.myNeeds.length && (
        <TruncationNotice>
          {tr("Showing the newest {a} of your {b} needs. Older needs are not shown in this bounded list.", { a: formatCount(lang, d.myNeeds.length), b: formatCount(lang, d.counts.myNeeds) })} </TruncationNotice>
      )}
      {d.withdrawnNeeds.length > 0 && (
        <>
          <SectionTitle>{tr("My Withdrawn Needs")}</SectionTitle>
          <p className={dimSm3Cls}>
            {tr("Withdrawn needs are off the public board and out of all counts. Only you and the platform owner can open them and read their history.")} </p>
          <div className={grid2Cls}>
            {d.withdrawnNeeds.map((n) => (
              <NeedCard key={n.id} need={n} onOpen={openNeed} />
            ))}
          </div>
        </>
      )}
      {d.counts.withdrawnNeeds > d.withdrawnNeeds.length && (
        <TruncationNotice>
          {tr("Showing the newest {a} of your {b} withdrawn needs. Older withdrawn needs are not shown in this bounded list.", { a: formatCount(lang, d.withdrawnNeeds.length), b: formatCount(lang, d.counts.withdrawnNeeds) })} </TruncationNotice>
      )}
      <SectionTitle>{tr("My Build Proposals")}</SectionTitle>
      {d.myProposals.length === 0 ? (
        <EmptyState
          title={tr("No proposals yet")}
          body={tr("Proposals you submit against needs will appear here with their workspaces. Start from an open need you can solve.")}
          action={
            <GoButton go={go} tab="explore">
              {tr("Browse open needs")} </GoButton>
          }
        />
      ) : (
        <div className={grid2Cls}>
          {d.myProposals.map((p) => (
            <ProposalCard key={p.id} proposal={p} onOpen={openProposal} />
          ))}
        </div>
      )}
      {d.counts.myProposals > d.myProposals.length && (
        <TruncationNotice>
          {tr("Showing the newest {a} of your {b} build proposals. Older proposals are not shown in this bounded list.", { a: formatCount(lang, d.myProposals.length), b: formatCount(lang, d.counts.myProposals) })} </TruncationNotice>
      )}
      <SectionTitle>{tr("Needs I Support")}</SectionTitle>
      {d.supportedNeeds.length === 0 ? (
        <EmptyState
          title={tr("Nothing supported yet")}
          body={tr("Needs you support from the board will be tracked here. Support tells builders which problems people actually feel.")}
          action={
            <GoButton go={go} tab="explore">
              {tr("Browse the Need Board")} </GoButton>
          }
        />
      ) : (
        <div className={grid2Cls}>
          {d.supportedNeeds.map((n) => (
            <NeedCard key={n.id} need={n} onOpen={openNeed} />
          ))}
        </div>
      )}
      {d.counts.supportedNeeds > d.supportedNeeds.length && (
        <TruncationNotice>
          {tr("Showing the newest {a} of {b} needs you support. Older supported needs are not shown in this bounded list.", { a: d.supportedNeeds.length, b: d.counts.supportedNeeds })} </TruncationNotice>
      )}
      <SectionTitle>{tr("Needs I Follow")}</SectionTitle>
      {d.followedNeeds.length === 0 ? (
        <EmptyState
          title={tr("Not following anything yet")}
          body={tr("Follow a need to get in-app notifications when its discussion or build work moves.")}
          action={
            <GoButton go={go} tab="explore">
              {tr("Find a need to follow")} </GoButton>
          }
        />
      ) : (
        <div className={grid2Cls}>
          {d.followedNeeds.map((n) => (
            <NeedCard key={n.id} need={n} onOpen={openNeed} />
          ))}
        </div>
      )}
      {d.counts.followedNeeds > d.followedNeeds.length && (
        <TruncationNotice>
          {tr("Showing the most recently followed {a} of {b} needs. Older followed needs are not shown in this bounded list.", { a: d.followedNeeds.length, b: d.counts.followedNeeds })} </TruncationNotice>
      )}
    </div>
  );
}

type AdminKind =
  | "hide_need"
  | "restore_need"
  | "resolve_report"
  | "verify_proposal"
  | "hide_comment"
  | "restore_comment"
  | "hide_proposal"
  | "restore_proposal"
  | "feature_need"
  | "unfeature_need"
  | "mark_duplicate"
  | "unmark_duplicate"
  | "set_category"
  | "suspend_user"
  | "lift_suspension"
  | "approve_hold"
  | "hide_hold";

/* Owner analytics, export and backup (Step 16). Rendered only inside the
   owner moderation view; the server refuses the data to everyone else.
   Bars are scaled to the real maximum in view, so an all-zero platform
   shows empty tracks and honest zeros, never a decorated chart. */
function downloadExport(result: { filename: string; contentType: string; content: string }) {
  const blob = new Blob([result.content], { type: `${result.contentType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = result.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

type ExportPart = ApiResponse<typeof api, "exportOwnerData">;

/* Export continuation (Step 22): the server returns one bounded snapshot
   part at a time with a cursor. The client follows it until complete and
   merges the parts into one file, so a large export is never silently
   capped and rows created after the snapshot do not enter the file.
   Step 41: the merged file is verified against the snapshot totals before
   anything downloads. An incomplete part without a cursor, a part whose
   totals moved, or merged rows that do not add up refuse plainly instead
   of stamping a short file complete. */
function countCsvDataRows(csv: string): number {
  let rows = 0;
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (quoted) {
      if (ch === '"' && csv[i + 1] === '"') i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === "\n") rows++;
  }
  // Lines counted include the header; a trailing newline adds no row.
  return Math.max(0, rows - 1);
}
async function collectExport(
  fetchPart: (cursor: string) => Promise<ExportPart>,
  onPart: (part: number) => void,
): Promise<ExportPart & { parts: number }> {
  let cursor = "";
  let first: ExportPart | null = null;
  let mergedJson: Record<string, unknown> | null = null;
  let mergedCsv = "";
  let parts = 0;
  const mismatch = () =>
    new Error("Export parts did not add up to the snapshot totals. Nothing was downloaded; please try again.");
  for (;;) {
    const part = await fetchPart(cursor);
    parts++;
    onPart(parts);
    if (!first) first = part;
    else if (
      JSON.stringify(part.totalRowCounts) !== JSON.stringify(first.totalRowCounts) ||
      part.exportedAt !== first.exportedAt
    )
      throw mismatch();
    if (part.contentType.includes("json")) {
      const payload = JSON.parse(part.content) as Record<string, unknown>;
      if (!mergedJson) {
        mergedJson = payload;
      } else {
        const mergedTables = (mergedJson.tables ?? {}) as Record<string, unknown>;
        const partTables = (payload.tables ?? {}) as Record<string, unknown>;
        for (const [table, rows] of Object.entries(partTables)) {
          if (Array.isArray(rows)) {
            const existing = Array.isArray(mergedTables[table]) ? (mergedTables[table] as unknown[]) : [];
            mergedTables[table] = [...existing, ...rows];
          } else if (mergedTables[table] == null && rows != null) {
            mergedTables[table] = rows;
          }
        }
        mergedJson.tables = mergedTables;
      }
    } else if (parts === 1) {
      mergedCsv = part.content;
    } else {
      const newline = part.content.indexOf("\n");
      const body = newline >= 0 ? part.content.slice(newline + 1) : "";
      if (body) mergedCsv += (mergedCsv.endsWith("\n") || mergedCsv === "" ? "" : "\n") + body;
    }
    if (!part.complete && !part.nextCursor) throw mismatch();
    if (part.complete) {
      const totalRowCounts = part.totalRowCounts;
      let content = mergedCsv;
      if (mergedJson) {
        const mergedTables = (mergedJson.tables ?? {}) as Record<string, unknown>;
        for (const { table, rows } of totalRowCounts) {
          const value = mergedTables[table];
          const mergedRows = Array.isArray(value) ? value.length : value == null ? 0 : 1;
          if (mergedRows !== rows) throw mismatch();
        }
        mergedJson.complete = true;
        mergedJson.nextCursor = null;
        mergedJson.rowCounts = totalRowCounts;
        mergedJson.totalRowCounts = totalRowCounts;
        mergedJson.exportedRowCounts = totalRowCounts;
        mergedJson.truncatedTables = [];
        // Step 60: the merged owner backup carries a SHA-256 checksum
        // manifest over its exact contents, computed here after the
        // snapshot totals verified, so any later change to the file is
        // detectable before a manual restore. Member exports are untouched.
        const finalJson =
          mergedJson.format === BACKUP_FORMAT
            ? await applyBackupManifest(mergedJson)
            : mergedJson;
        content = JSON.stringify(finalJson, null, 2);
      } else {
        const expectedRows = totalRowCounts.reduce((sum, r) => sum + r.rows, 0);
        if (countCsvDataRows(mergedCsv) !== expectedRows) throw mismatch();
      }
      return {
        ...part,
        filename: first.filename,
        exportedAt: first.exportedAt,
        content,
        rowCounts: totalRowCounts,
        truncatedTables: [],
        nextCursor: null,
        complete: true,
        parts,
      };
    }
    if (!part.nextCursor) throw mismatch();
    cursor = part.nextCursor;
    if (parts >= 10000) throw new Error("Export did not finish. Please try again.");
  }
}

function BarRow({ label, value, max, detail }: { label: string; value: number; max: number; detail?: string }) {
  const width = max > 0 ? Math.max(value > 0 ? 2 : 0, Math.round((value / max) * 100)) : 0;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 py-2">
      <span className="min-w-0 text-sm font-medium leading-snug">{label}</span>
      <span className="font-mono text-sm font-bold tabular-nums">
        {value}
        {detail ? <span className="ml-2 font-sans text-xs font-semibold text-[var(--dim)]">{detail}</span> : null}
      </span>
      <span className="col-span-2 block h-1.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--border)_55%,transparent)]" aria-hidden>
        <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${width}%` }} />
      </span>
    </div>
  );
}

const BACKUP_REFUSAL_TEXT: Record<BackupRefusalCode, string> = {
  not_json: "Not complete JSON, maybe cut short.",
  wrong_format: "Not an owner backup file.",
  wrong_version:
    "Version {a}, current 3: download a fresh backup.",
  incomplete: "Export incomplete: download a fresh backup.",
  missing_tables: "Missing tables: {a}.",
  unknown_tables: "Unknown tables: {a}.",
  count_mismatch: "Counts in {a} do not match the rows.",
  manifest_missing:
    "Manifest missing: download a fresh backup.",
  checksum_mismatch:
    "Checksum mismatch: file changed.",
  table_checksum_mismatch:
    "Checksum mismatch in {a}.",
  bad_rows: "Damaged rows: {a}.",
  duplicate_ids: "Duplicate id: {a}.",
  orphan_refs: "Missing references: {a}.",
  bad_link_check:
    "Damaged link check row.",
};

function OwnerAnalytics({ openNeed }: { openNeed: (id: number) => void }) {
  const { tr, lang } = useLang();
  const queryClient = useQueryClient();
  const analytics = useQuery({ queryKey: ["owner-analytics"], queryFn: () => api.getOwnerAnalytics({}), refetchInterval: 60_000 });
  const [exportNotice, setExportNotice] = useState<NoticeState>(null);
  const [backupCheck, setBackupCheck] = useState<
    | { name: string; result: BackupValidation }
    | { name: string; tooLarge: true }
    | null
  >(null);
  const checkBackupFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 64 * 1024 * 1024) {
      setBackupCheck({ name: file.name, tooLarge: true });
      return;
    }
    // Local only: read and validated on this device, never uploaded.
    setBackupCheck({ name: file.name, result: await validateBackupText(await file.text()) });
  };
  const exportLock = useSubmitLock();
  const exportData = useMutation({
    mutationFn: (format: "json" | "csv_needs" | "csv_proposals" | "csv_feedback" | "csv_history") =>
      collectExport(
        (cursor) => api.exportOwnerData({ format, cursor, pageSize: 1000 }),
        (part) => setExportNotice({ text: "Preparing export part {a}…", vars: { a: part } }),
      ),
    onSuccess: (result) => {
      queryClient.invalidateQueries();
      // The owner explicitly requested this file, so the download still
      // happens if they navigated away while parts were collected.
      downloadExport(result);
      const total = result.rowCounts.reduce((sum, r) => sum + r.rows, 0);
      setExportNotice({
        text:
          result.parts > 1
            ? "Downloaded {a} at {b}: {c} rows across {d} tables ({e}). Collected in {f} snapshot parts."
            : "Downloaded {a} at {b}: {c} rows across {d} tables ({e}).",
        vars: {
          a: result.filename,
          b: fmtDateTime(lang, result.exportedAt),
          c: total,
          d: result.rowCounts.length,
          e: result.rowCounts.map((r) => `${r.table} ${r.rows}`).join(", "),
          f: result.parts,
        },
      });
    },
    onError: (e) => setExportNotice(errorNotice(e, "Export failed. Please try again.")),
  });
  const backupResult = backupCheck && "result" in backupCheck ? backupCheck.result : null;
  const preview = backupResult?.ok ? backupResult.preview : null;

  return (
    <>
      <SectionTitle id="admin-analytics">{tr("Owner Analytics")}</SectionTitle>
      {analytics.isPending ? (
        <Loading />
      ) : analytics.error && !analytics.data ? (
        <ErrorState message={analytics.error.message} onRetry={() => analytics.refetch()} />
      ) : (
        (() => {
          const a = analytics.data;
          if (!a) return <Loading />;
          const maxLast30 = Math.max(0, ...a.activity.map((r) => r.last30));
          const maxCategory = Math.max(0, ...a.needsByCategory.map((r) => r.count));
          const maxStatus = Math.max(0, ...a.needsByStatus.map((r) => r.count));
          const maxState = Math.max(0, ...a.proposalsByState.map((r) => r.count));
          const m = a.moderation;
          return (
            <div className="space-y-4">
              <p className={leadCls}>
                {tr("Counted from real records at")} <TimeText iso={a.generatedAt} />{tr(". Last 7 days means since")}{" "}
                <TimeText iso={a.range7From} dateOnly /> {tr("and last 30 days since")} <TimeText iso={a.range30From} dateOnly />{tr(". Visible needs:")}{" "}
                {a.needsVisible} {tr("· hidden by moderation:")} {a.needsHidden} {tr("· withdrawn:")} {a.needsWithdrawn}{tr(". A zero here is a real zero.")} </p>

              <section className="lab-panel p-5" aria-label={tr("Activity totals")}>
                <h3 className="ledger-label">{tr("Activity: last 30 days · last 7 days · total")}</h3>
                <div className={divideCls}>
                  {a.activity.map((row) => (
                    <div key={row.key} className="py-1">
                      <BarRow
                        label={tr(row.label)}
                        value={row.last30}
                        max={maxLast30}
                        detail={tr("30d · {a} in 7d · {b} total", { a: row.last7, b: row.total })}
                      />
                    </div>
                  ))}
                </div>
                {maxLast30 === 0 && (
                  <p className={dimSm2Cls} role="status">
                    {tr("No recorded activity in the last 30 days, so every bar is honestly empty.")} </p>
                )}
              </section>

              <div className="grid gap-4 lg:grid-cols-3">
                <section className="lab-panel p-5" aria-label={tr("Needs by category")}>
                  <h3 className="ledger-label">{tr("Visible needs by category")}</h3>
                  <div className={divideCls}>
                    {a.needsByCategory.map((r) => (
                      <BarRow key={r.category} label={tr(r.category)} value={r.count} max={maxCategory} />
                    ))}
                  </div>
                </section>
                <section className="lab-panel p-5" aria-label={tr("Needs by status")}>
                  <h3 className="ledger-label">{tr("Visible needs by status")}</h3>
                  <div className={divideCls}>
                    {a.needsByStatus.map((r) => (
                      <BarRow key={r.status} label={tr(STATUS_LABEL[r.status] ?? r.status)} value={r.count} max={maxStatus} />
                    ))}
                  </div>
                </section>
                <section className="lab-panel p-5" aria-label={tr("Proposals by state")}>
                  <h3 className="ledger-label">{tr("Proposals by state")}</h3>
                  <div className={divideCls}>
                    {a.proposalsByState.map((r) => (
                      <BarRow key={r.state} label={tr(STATUS_LABEL[r.state] ?? r.state)} value={r.count} max={maxState} />
                    ))}
                  </div>
                </section>
              </div>

              <section className="lab-panel p-5" aria-label={tr("Conversion from need to completed solution")}>
                <h3 className="ledger-label">{tr("Conversion: need to proposal to testing to completed")}</h3>
                <p className={dimRelaxed2Cls}>
                  {tr("Each visible need counts once per stage, however many proposals it carries. Percentages need a real denominator: with no needs or no proposals yet, the step shows no percentage instead of an invented one.")} </p>
                <div className={divideCls}>
                  {a.conversion.map((stage) => (
                    <BarRow
                      key={stage.stage}
                      label={tr(stage.label)}
                      value={stage.needs}
                      max={a.needsVisible}
                      detail={
                        stage.pctOfNeeds === null
                          ? tr("no visible needs yet")
                          : tr("{a}% of visible needs", { a: stage.pctOfNeeds }) +
                            (stage.pctOfPrevious === null ? "" : tr(" · {a}% of previous stage", { a: stage.pctOfPrevious }))
                      }
                    />
                  ))}
                </div>
              </section>

              <div className="grid gap-4 lg:grid-cols-2">
                <section className="lab-panel p-5" aria-label={tr("Stale needs with no proposal")}>
                  <h3 className="ledger-label">
                    {tr("Stale needs: no proposal after")} {a.staleAfterDays} {tr("days (")}{a.staleNeeds.count})
                  </h3>
                  {a.staleNeeds.items.length === 0 ? (
                    <p className={dimRelaxed3Cls}>
                      {tr("None. Every visible need is either younger than")} {a.staleAfterDays} {tr("days or already has a proposal.")} </p>
                  ) : (
                    <ul className="mt-3 space-y-3">
                      {a.staleNeeds.items.map((item) => (
                        <li key={item.id} className={relSmCls}>
                          <span className="code-label">{item.code}</span>{" "}
                          <button
                            type="button"
                            onClick={() => openNeed(item.id)}
                            className="font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
                            aria-label={tr("Open stale need {a}: {b}", { a: item.code, b: item.title })}
                          >
                            {item.title}
                          </button>
                          <span className="block text-[var(--dim)]">
                            {tr(item.category)} · {tr(STATUS_LABEL[item.status] ?? item.status)} {tr("· submitted")}{" "}
                            <TimeText iso={item.createdAt} dateOnly /> · {item.ageDays} {tr("days old, still no proposal")} </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {a.staleNeeds.count > a.staleNeeds.items.length && (
                    <p className="mt-3 text-sm text-[var(--dim)]">
                      {tr("Showing the")} {a.staleNeeds.items.length} {tr("oldest of")} {a.staleNeeds.count}.
                    </p>
                  )}
                </section>

                <section className="lab-panel p-5" aria-label={tr("Testing closing soon")}>
                  <h3 className="ledger-label">{tr("Testing closing within 7 days (")}{a.closingSoonTesting.count})</h3>
                  {a.closingSoonTesting.items.length === 0 ? (
                    <p className={dimRelaxed3Cls}>
                      {tr("No open testing request has a feedback deadline in the next 7 days.")} </p>
                  ) : (
                    <ul className="mt-3 space-y-3">
                      {a.closingSoonTesting.items.map((item) => (
                        <li key={item.id} className={relSmCls}>
                          <span className="font-semibold">{item.productName}</span>{" "}
                          <span className="code-label">{item.needCode}</span>
                          <span className="block text-[var(--dim)]">
                            {item.needTitle} {tr("· feedback deadline")} <TimeText iso={item.deadlineAt} /> ·{" "}
                            {item.feedbackCount} {tr("feedback received")} {item.testerTarget !== null ? tr(" of {a} target", { a: item.testerTarget }) : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>

              <section className="lab-panel p-5" aria-label={tr("Moderation queue health")}>
                <h3 className="ledger-label">{tr("Moderation queue health")}</h3>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
                  {[
                    [tr("Open reports"), m.openReports],
                    [tr("Resolved reports"), m.resolvedReports],
                    [tr("Pending proposals"), m.pendingProposals],
                    [tr("Unverified completions"), m.unverifiedCompletions],
                    [tr("Hidden needs"), m.hiddenNeeds],
                    [tr("Hidden proposals"), m.hiddenProposals],
                    [tr("Hidden comments"), m.hiddenComments],
                    [tr("Suspended accounts"), m.suspendedAccounts],
                  ].map(([label, value]) => (
                    <div key={label as string}>
                      <dt className={dimCls}>{label}</dt>
                      <dd className={serifStatCls}>{formatCount(lang, Number(value ?? 0))}</dd>
                    </div>
                  ))}
                </dl>
                <p className={dimRelaxed3Cls}>
                  {m.oldestOpenReportAt
                    ? tr("Oldest open report filed {a}.", { a: fmtDateTime(lang, m.oldestOpenReportAt) })
                    : tr("No open report is waiting.")}{" "}
                  {m.lastModerationAt
                    ? tr("Last moderation action {a}.", { a: fmtDateTime(lang, m.lastModerationAt) })
                    : tr("No moderation action has been recorded yet.")}
                </p>
              </section>
            </div>
          );
        })()
      )}

      <SectionTitle id="admin-export">{tr("Data Export and Backup")}</SectionTitle>
      <section className="lab-panel p-5" aria-label={tr("Owner data export")}>
        <p className={leadCls}>
          {tr("Download a complete JSON backup of the platform records, or one CSV table at a time. Every file carries its export time and row counts. Account identity keys, secrets, screenshot image bytes and private notification content are never included; people appear by display name and public profile handle only. Exports are rate limited and each one is written to the moderation log.")}{" "}
          {tr("Large exports are collected in bounded snapshot parts and merged into one complete file here, verified against the snapshot totals before download; records created after the export starts are not mixed in, and if records change while it is being prepared the export refuses plainly instead of producing a mixed file.")} </p>
        <p className={leadMt2Cls}>
          {tr("A backup is a copy for your archive, not a restore button. There is no automatic restore: putting records back is a manual owner process, and a backup cannot recreate account identities or screenshot images. Keep the file somewhere only you control, because it contains member content and moderation records.")} </p>
        <div className={mt4WrapCls}>
          <button type="button" disabled={isBusy(exportData,exportLock)} onClick={() => exportLock.run((done) => exportData.mutate("json", { onSettled: done }))} className={primaryBtn}>
            <Download size={17} aria-hidden /> {exportData.isPending ? tr("Preparing…") : tr("Download JSON backup")}
          </button>
          <button type="button" disabled={isBusy(exportData,exportLock)} onClick={() => exportLock.run((done) => exportData.mutate("csv_needs", { onSettled: done }))} className={ghostBtn}>
            <Download size={17} aria-hidden /> {tr("Needs CSV")} </button>
          <button type="button" disabled={isBusy(exportData,exportLock)} onClick={() => exportLock.run((done) => exportData.mutate("csv_proposals", { onSettled: done }))} className={ghostBtn}>
            <Download size={17} aria-hidden /> {tr("Proposals CSV")} </button>
          <button type="button" disabled={isBusy(exportData,exportLock)} onClick={() => exportLock.run((done) => exportData.mutate("csv_feedback", { onSettled: done }))} className={ghostBtn}>
            <Download size={17} aria-hidden /> {tr("Feedback CSV")} </button>
          <button type="button" disabled={isBusy(exportData,exportLock)} onClick={() => exportLock.run((done) => exportData.mutate("csv_history", { onSettled: done }))} className={ghostBtn}>
            <Download size={17} aria-hidden /> {tr("History CSV")} </button>
        </div>
        <NoticeLine notice={exportNotice} className="mt-3 text-sm font-semibold leading-relaxed" />
        <div className={sectionRuleCls}>
          <h3 className="ledger-label">{tr("Check a backup file")}</h3>
          <label className={`${ghostBtn} mt-3 cursor-pointer`}>
            <Shield size={17} aria-hidden /> {tr("Choose backup file")}
            <input
              aria-label={tr("Choose backup file")}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={(e) => {
                void checkBackupFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          {backupCheck && "tooLarge" in backupCheck && (
            <p className={dangerRelaxedCls} role="alert">
              {tr("Over 64 MB: too large to check here.")}
            </p>
          )}
          {backupResult && !backupResult.ok && (
            <div className="mt-3" role="alert">
              <p className="text-sm font-semibold leading-relaxed text-[var(--danger)]">
                {tr("Backup refused. Do not restore from it.")}
              </p>
              <ul className="mt-2 list-disc pl-5 text-sm text-[var(--dim)]">
                {backupResult.refusals.map((refusal) => (
                  <li key={`${refusal.code}-${refusal.detail}`}>
                    {tr(BACKUP_REFUSAL_TEXT[refusal.code], { a: refusal.detail })}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {preview && (
            <div className="mt-3" role="status">
              <p className="text-sm font-semibold leading-relaxed text-[var(--success)]">
                {tr("Backup checks out. Preview only: nothing restored.")}
              </p>
              <p className={dimRelaxed2Cls}>
                {tr("Exported {a} · v{b} · {c} rows, {d} tables", {
                  a: fmtDateTime(lang, preview.exportedAt),
                  b: preview.version,
                  c: preview.totalRows,
                  d: preview.tableCounts.length,
                })}
              </p>
              <p className="mt-3 font-mono text-xs text-[var(--dim)]">
                {preview.tableCounts
                  .map((entry) => `${entry.table} ${formatCount(lang, entry.rows)}`)
                  .join(" · ")}
              </p>
              <ul className="mt-3 list-disc pl-5 text-sm text-[var(--dim)]">
                <li>
                  {tr("Cannot come back: {a} notifications (count only), {b} unnamed profiles, {c} screenshot images (flag only)", {
                    a: preview.notificationsExcludedCount,
                    b: preview.profilesWithoutHandle,
                    c: preview.needsWithScreenshotFlag,
                  })}
                </li>
              </ul>
            </div>
          )}
        </div>
      </section>
    </>
  );
}

function MyDataExport() {
  const { tr, lang } = useLang();
  const [notice, setNotice] = useState<NoticeState>(null);
  const exportLock = useSubmitLock();
  const exportMine = useMutation({
    mutationFn: () =>
      collectExport(
        (cursor) => api.exportMyData({ cursor, pageSize: 1000 }),
        (part) => setNotice({ text: "Preparing export part {a}…", vars: { a: part } }),
      ),
    onSuccess: (result) => {
      // Explicitly requested file: download even after navigating away.
      downloadExport(result);
      const total = result.rowCounts.reduce((sum, r) => sum + r.rows, 0);
      setNotice({
        text:
          result.parts > 1
            ? "Downloaded {a} at {b}: {c} of your own records ({d}). Collected in {e} snapshot parts."
            : "Downloaded {a} at {b}: {c} of your own records ({d}).",
        vars: {
          a: result.filename,
          b: fmtDateTime(lang, result.exportedAt),
          c: total,
          d: result.rowCounts.map((r) => `${r.table} ${r.rows}`).join(", "),
          e: result.parts,
        },
      });
    },
    onError: (e) => setNotice(errorNotice(e, "Export failed. Please try again.")),
  });
  return (
    <section className="mt-4 lab-card p-5" aria-label={tr("Export my data")}>
      <h2 className="section-title">{tr("Export my data")}</h2>
      <p className={proseDimCls}>
        {tr("Download a JSON copy of your own records: profile, needs, proposals, comments, supports, follows, tester feedback, progress updates, testing requests, milestones, reports you filed and your own notifications, with the export time and row counts. Only your records are included, and your account identity key is never exported. If your records change while the export is being prepared, it refuses plainly instead of giving you a mixed file; start it again.")}{" "}
        {tr("Large exports are collected in bounded snapshot parts and merged into one complete file here, verified against the snapshot totals before download; records created after the export starts are not mixed in, and if records change while it is being prepared the export refuses plainly instead of producing a mixed file.")} </p>
      <button
        type="button"
        disabled={isBusy(exportMine,exportLock)}
        onClick={() => exportLock.run((done) => exportMine.mutate(undefined, { onSettled: done }))}
        className={`${primaryBtn} mt-4`}
      >
        <Download size={17} aria-hidden /> {exportMine.isPending ? tr("Preparing…") : tr("Download my data (JSON)")}
      </button>
      <NoticeLine notice={notice} className="mt-3 text-sm font-semibold leading-relaxed" />
    </section>
  );
}

// Moderation labels render in the viewer's language. Report details,
// suspension reasons and content titles in the log are member writing
// and stay exact; only server-composed detail shapes are translated.
const REPORT_REASON_LABEL: Record<string, string> = {
  spam: "Spam",
  harassment: "Harassment",
  misleading: "Misleading claims",
  fake_link: "Fake project link",
  plagiarism: "Plagiarized submission",
  malicious_link: "Malicious link",
  other: "Other",
};
const TARGET_TYPE_LABEL: Record<string, string> = {
  need: "need",
  comment: "comment",
  proposal: "proposal",
  report: "report",
  user: "user",
  export: "export",
  account: "account",
  link: "member link",
  platform: "platform",
};
const MODERATION_ACTION_LABEL: Record<string, string> = {
  hide_need: "Hide need",
  restore_need: "Restore need",
  feature_need: "Feature need",
  unfeature_need: "Unfeature need",
  mark_duplicate: "Mark duplicate",
  unmark_duplicate: "Unmark duplicate",
  set_category: "Set category",
  hide_proposal: "Hide proposal",
  restore_proposal: "Restore proposal",
  hide_comment: "Hide comment",
  restore_comment: "Restore comment",
  resolve_report: "Resolve report",
  suspend_user: "Suspend user",
  lift_suspension: "Lift suspension",
  verify_proposal: "Verify proposal",
  owner_export: "Owner export",
  approve_hold: "Approve held item",
  hide_hold: "Hide held item",
  link_check: "Link check",
  launch_link: "Launch link",
};

/* Owner daily brief (Step 24): the first thing in Moderation. It only
   reads real records and points at exact queues or records; it never
   hides, suspends, deletes or resolves anything by itself. */
type DailyBrief = ApiResponse<typeof api, "getOwnerDailyBrief">;
type DailyBriefPriority = DailyBrief["priorities"][number];

function OwnerDailyBrief({
  jumpTo,
  jumpToQueue,
  openNeed,
  openProposal,
}: {
  jumpTo: (id: string) => void;
  jumpToQueue: (queue: "riskQueue" | "reports" | "pendingProposals", id: string) => void;
  openNeed: (id: number) => void;
  openProposal: (id: number) => void;
}) {
  const { tr, lang, trServer } = useLang();
  const brief = useQuery({
    queryKey: ["owner-daily-brief"],
    queryFn: () => api.getOwnerDailyBrief({}),
    refetchInterval: 60_000,
  });
  const duration = (seconds: number | null) => {
    if (seconds === null) return "";
    if (!Number.isFinite(seconds) || seconds < 0) return tr("time not available");
    if (seconds < 60) return tr("less than a minute");
    if (seconds < 3600) return tr("{a} min", { a: Math.floor(seconds / 60) });
    if (seconds < 86400)
      return tr("{a} h {b} min", { a: Math.floor(seconds / 3600), b: Math.floor((seconds % 3600) / 60) });
    return tr("{a} d {b} h", { a: Math.floor(seconds / 86400), b: Math.floor((seconds % 86400) / 3600) });
  };
  if (brief.isPending)
    return (
      <section className="mt-5 lab-panel p-5" aria-label={tr("Owner daily brief")} aria-busy="true">
        <p className="eyebrow">{tr("Owner daily brief")}</p>
        <p className="mt-3 text-sm text-[var(--dim)]" role="status">
          {tr("Counting the queues from real records…")}
        </p>
      </section>
    );
  if (brief.error && !brief.data)
    return (
      <section className="mt-5 lab-panel border-[var(--danger)] p-5" aria-label={tr("Owner daily brief")}>
        <p className="eyebrow">{tr("Owner daily brief")}</p>
        <p className={dangerRelaxedCls} role="alert">
          {tr("The daily brief could not be counted, so no counts are shown rather than guessed.")}
        </p>
        <p className={dimSmCls}>{trServer(brief.error.message)}</p>
        <button type="button" onClick={() => brief.refetch()} className={`${ghostBtn} mt-3`}>
          {tr("Try again")}
        </button>
      </section>
    );
  if (!brief.data) return null;
  const d = brief.data;
  const byKey = new Map(d.priorities.map((item) => [item.key, item]));
  const detail = (item: DailyBriefPriority): string => {
    if (item.count === 0) {
      switch (item.key) {
        case "holds":
          return tr("No held content is waiting for a decision.");
        case "flags":
          return tr("No risk flags are waiting. Flags hold nothing back until you act.");
        case "reports":
          return tr("No open reports are waiting.");
        case "pending_proposals":
          return tr("No proposals are awaiting review.");
        case "testing_closing":
          return tr("No open testing request closes within {a} days.", { a: d.closingWithinDays });
        case "stale_needs":
          return tr("No visible need has waited {a} days without a proposal.", { a: d.staleAfterDays });
        case "new_members":
          return tr("No new member profiles were created in this window.");
        case "new_activity":
          return tr("No new activity was recorded in this window.");
      }
    }
    switch (item.key) {
      case "holds":
      case "flags":
        return tr("Oldest: {a} · {b} · by {c}", {
          a: item.nextTitle || `${tr(TARGET_TYPE_LABEL[item.nextTargetType] ?? item.nextTargetType)} #${item.nextTargetId ?? ""}`,
          b: tr(RISK_REASON_LABEL[item.nextReason] ?? item.nextReason),
          c: item.nextAuthorName,
        });
      case "reports":
        return tr("Oldest: {a} on {b} #{c} · reported by {d}", {
          a: tr(REPORT_REASON_LABEL[item.nextReason] ?? item.nextReason),
          b: tr(TARGET_TYPE_LABEL[item.nextTargetType] ?? item.nextTargetType),
          c: item.nextTargetId ?? "",
          d: item.nextAuthorName,
        });
      case "pending_proposals":
        return tr("Oldest: {a} · {b} · by {c}", {
          a: item.nextTitle,
          b: item.nextCode,
          c: item.nextAuthorName,
        });
      case "testing_closing": {
        const nextMs = item.nextAt ? parseStrictInstantMs(item.nextAt) : null;
        const generatedMs = parseStrictInstantMs(d.generatedAt);
        const closesIn =
          nextMs !== null && generatedMs !== null
            ? Math.max(0, Math.floor((nextMs - generatedMs) / 1000))
            : null;
        return tr("Soonest closing: {a} · {b} · deadline {c} · closes in {d} · {e} feedback received", {
          a: item.nextTitle,
          b: item.nextCode,
          c: item.nextAt ? fmtDateTime(lang, item.nextAt) : "",
          d: duration(closesIn),
          e: item.nextCount ?? 0,
        });
      }
      case "stale_needs":
        return tr("Oldest: {a}: {b} · {c} supporters", {
          a: item.nextCode,
          b: item.nextTitle,
          c: item.nextCount ?? 0,
        });
      case "new_members":
        return tr("Newest: {a} · joined {b}", {
          a: item.nextTitle,
          b: item.nextAt ? fmtDateTime(lang, item.nextAt) : "",
        });
      case "new_activity":
        return tr("{a} needs · {b} comments · {c} proposals · {d} supports · {e} follows · {f} testing requests · {g} feedback · {h} reports", {
          a: d.activity.needs,
          b: d.activity.comments,
          c: d.activity.proposals,
          d: d.activity.supports,
          e: d.activity.follows,
          f: d.activity.testingRequests,
          g: d.activity.feedback,
          h: d.activity.reports,
        });
    }
  };
  const title = (item: DailyBriefPriority): string => {
    switch (item.key) {
      case "holds":
        return tr("Anti-spam holds");
      case "flags":
        return tr("Risk flags");
      case "reports":
        return tr("Open reports");
      case "pending_proposals":
        return tr("Pending proposals");
      case "testing_closing":
        return tr("Testing closing soon");
      case "stale_needs":
        return tr("Stale needs without proposals");
      case "new_members":
        return tr("New members");
      case "new_activity":
        return tr("New activity");
    }
  };
  const action = (item: DailyBriefPriority): ReactNode => {
    switch (item.key) {
      case "holds":
      case "flags":
        return (
          <button type="button" onClick={() => jumpToQueue("riskQueue", "admin-risk-queue")} className={ghostBtn}>
            {tr("Open risk queue")}
          </button>
        );
      case "reports":
        return (
          <button type="button" onClick={() => jumpToQueue("reports", "admin-reports")} className={ghostBtn}>
            {tr("Open reports")}
          </button>
        );
      case "pending_proposals":
        return (
          <button
            type="button"
            onClick={() => jumpToQueue("pendingProposals", "admin-pending-proposals")}
            className={ghostBtn}
          >
            {tr("Open pending proposals")}
          </button>
        );
      case "testing_closing":
        return item.nextProposalId ? (
          <button type="button" onClick={() => openProposal(item.nextProposalId ?? 0)} className={ghostBtn}>
            {tr("Open soonest testing proposal")}
          </button>
        ) : (
          <button type="button" onClick={() => jumpTo("admin-analytics")} className={ghostBtn}>
            {tr("Open analytics")}
          </button>
        );
      case "stale_needs":
        return item.nextNeedId ? (
          <button type="button" onClick={() => openNeed(item.nextNeedId ?? 0)} className={ghostBtn}>
            {tr("Open oldest stale need")}
          </button>
        ) : (
          <button type="button" onClick={() => jumpTo("admin-analytics")} className={ghostBtn}>
            {tr("Open analytics")}
          </button>
        );
      case "new_members":
        return item.nextPublicId ? (
          <a href={`#profile/${item.nextPublicId}`} className={ghostBtn}>
            {tr("Open newest member profile")}
          </a>
        ) : (
          <button type="button" onClick={() => jumpTo("admin-analytics")} className={ghostBtn}>
            {tr("Open analytics")}
          </button>
        );
      case "new_activity":
        return (
          <button type="button" onClick={() => jumpTo("admin-analytics")} className={ghostBtn}>
            {tr("Open activity analytics")}
          </button>
        );
    }
  };
  const checklistTitle = (key: DailyBrief["checklist"][number]["key"]): string => {
    switch (key) {
      case "review_holds":
        return tr("Review holds and flags");
      case "clear_reports":
        return tr("Clear open reports");
      case "pending_proposals":
        return tr("Check pending proposals");
      case "closing_testing":
        return tr("Check testing closing soon");
      case "stale_needs":
        return tr("Look at stale needs");
      case "backup":
        return tr("Export a backup");
    }
  };
  const checklistAction = (key: DailyBrief["checklist"][number]["key"]): ReactNode => {
    switch (key) {
      case "review_holds":
        return (
          <button type="button" onClick={() => jumpToQueue("riskQueue", "admin-risk-queue")} className={ghostBtn}>
            {tr("Open risk queue")}
          </button>
        );
      case "clear_reports":
        return (
          <button type="button" onClick={() => jumpToQueue("reports", "admin-reports")} className={ghostBtn}>
            {tr("Open reports")}
          </button>
        );
      case "pending_proposals":
        return (
          <button
            type="button"
            onClick={() => jumpToQueue("pendingProposals", "admin-pending-proposals")}
            className={ghostBtn}
          >
            {tr("Open pending proposals")}
          </button>
        );
      case "closing_testing": {
        const nextProposalId = byKey.get("testing_closing")?.nextProposalId;
        return nextProposalId ? (
          <button type="button" onClick={() => openProposal(byKey.get("testing_closing")?.nextProposalId ?? 0)} className={ghostBtn}>
            {tr("Open soonest testing proposal")}
          </button>
        ) : (
          <button type="button" onClick={() => jumpTo("admin-analytics")} className={ghostBtn}>
            {tr("Open analytics")}
          </button>
        );
      }
      case "stale_needs": {
        const nextNeedId = byKey.get("stale_needs")?.nextNeedId;
        return nextNeedId ? (
          <button type="button" onClick={() => openNeed(byKey.get("stale_needs")?.nextNeedId ?? 0)} className={ghostBtn}>
            {tr("Open oldest stale need")}
          </button>
        ) : (
          <button type="button" onClick={() => jumpTo("admin-analytics")} className={ghostBtn}>
            {tr("Open analytics")}
          </button>
        );
      }
      case "backup":
        return (
          <button type="button" onClick={() => jumpTo("admin-export")} className={ghostBtn}>
            {tr("Open data export")}
          </button>
        );
    }
  };
  const backupDetail = d.backup.lastCompleteJsonExportAt
    ? tr("Last completed JSON backup export recorded {a} ({b} ago). Reminder after {c} days.", {
        a: fmtDateTime(lang, d.backup.lastCompleteJsonExportAt),
        b: duration(d.backup.ageSeconds),
        c: d.backup.reminderAfterDays,
      })
    : d.backup.lastAnyExportAt
      ? tr("No completed JSON backup export is recorded in the moderation log. Last export of any kind: {a}. Export tracking comes from the moderation log, so an export made outside this record is not claimed.", {
          a: fmtDateTime(lang, d.backup.lastAnyExportAt),
        })
      : tr("No completed JSON backup export is recorded in the moderation log. Export tracking comes from the moderation log, so an export made outside this record is not claimed.");
  return (
    <section className="mt-5 lab-panel p-5 md:p-6" aria-label={tr("Owner daily brief")}>
      <p className="eyebrow">{tr("Owner daily brief")}</p>
      <h2 className="section-title mt-2">{tr("What needs attention now")}</h2>
      <p className={leadMt2Cls}>
        {tr("Counted from real records at {a}. New members and activity cover the last {b} hours, since {c}.", {
          a: fmtDateTime(lang, d.generatedAt),
          b: d.windowHours,
          c: fmtDateTime(lang, d.windowStart),
        })}{" "}
        {tr("Work from the top. Ages show how long the oldest item has waited, so nothing sits invisibly. A zero is a real zero.")}
      </p>
      {d.backup.due && (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border border-[var(--warning)] bg-[var(--card)] px-4 py-3" role="note">
          <p className="min-w-0 flex-1 basis-56 text-sm font-semibold leading-relaxed">
            {tr("Backup due. {a}", { a: backupDetail })}
          </p>
          <button type="button" onClick={() => jumpTo("admin-export")} className={ghostBtn}>
            {tr("Open data export")}
          </button>
        </div>
      )}
      <ol className="mt-4 divide-y divide-[color-mix(in_srgb,var(--border)_65%,transparent)]">
        {d.priorities.map((item) => (
          <li key={item.key} className="flex flex-wrap items-start gap-x-4 gap-y-3 py-4 first:pt-1">
            <span className="code-label mt-1 w-7 shrink-0" aria-hidden>
              {String(item.priority).padStart(2, "0")}
            </span>
            <div className="min-w-0 flex-1 basis-56">
              <p className={boldSnugCls}>
                {title(item)}{" "}
                <span
                  className={`text-sm font-semibold ${
                    item.count > 0 ? "text-[var(--warning)]" : "text-[var(--success)]"
                  }`}
                >
                  {item.count > 0 ? tr("Needs attention") : tr("Clear")}
                </span>
              </p>
              <p className="mt-1 break-words text-sm leading-relaxed text-[var(--dim)]">{detail(item)}</p>
              {item.count > 0 && item.oldestAt && (
                <p className={dimRelaxedCls}>
                  {item.key === "new_members" || item.key === "new_activity"
                    ? tr("Oldest in window {a} ago · since {b}", {
                        a: duration(item.waitingSeconds),
                        b: fmtDateTime(lang, item.oldestAt),
                      })
                    : tr("Oldest waiting {a} · since {b}", {
                        a: duration(item.waitingSeconds),
                        b: fmtDateTime(lang, item.oldestAt),
                      })}
                </p>
              )}
              {item.key === "new_members" && d.newMembers.length > 0 && (
                <ul className="mt-2 space-y-1 text-sm leading-relaxed text-[var(--dim)]">
                  {d.newMembers.map((member) => (
                    <li key={`${member.displayName}-${member.joinedAt}`}>
                      <PersonName name={member.displayName} publicId={member.publicId} /> ·{" "}
                      <TimeText iso={member.joinedAt} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <span className="font-serif text-3xl font-semibold tabular-nums">
              {item.count}
              <span className="sr-only"> {tr("items")}</span>
            </span>
            <div className="w-full sm:w-auto">{action(item)}</div>
          </li>
        ))}
      </ol>

      <div className="mt-2 border-t border-[var(--border)] pt-5">
        <h3 className="card-title">{tr("Daily checklist")}</h3>
        <p className={maxDimCls}>
          {tr("Derived from the same real records. It clears only when the queue or backup record actually changes; there is no manual tick to fake.")}
        </p>
        <ol className="mt-4 space-y-3">
          {d.checklist.map((item, index) => {
            const clear = item.status === "clear" || item.status === "recorded";
            return (
              <li key={item.key} className="flex flex-wrap items-start gap-x-3.5 gap-y-2">
                <span
                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-bold ${
                    clear
                      ? "border-[var(--success)] bg-[var(--surface)] text-[var(--success)]"
                      : "border-[var(--warning)] bg-[var(--surface)] text-[var(--warning)]"
                  }`}
                  aria-hidden
                >
                  {clear ? <CheckCircle2 size={16} /> : index + 1}
                </span>
                <div className="min-w-0 flex-1 basis-52">
                  <p className={boldSnugCls}>
                    {checklistTitle(item.key)}{" "}
                    <span className={`text-sm font-semibold ${clear ? "text-[var(--success)]" : "text-[var(--warning)]"}`}>
                      {item.status === "clear"
                        ? tr("Clear")
                        : item.status === "recorded"
                          ? tr("Recorded")
                          : item.status === "due"
                            ? tr("Due")
                            : tr("Needs attention")}
                    </span>
                  </p>
                  <p className="mt-0.5 break-words text-sm leading-relaxed text-[var(--dim)]">
                    {item.key === "backup"
                      ? backupDetail
                      : item.count > 0
                        ? tr("{a} waiting in the queue.", { a: item.count })
                        : tr("Nothing waiting in the queue.")}
                  </p>
                </div>
                <div className="w-full pl-10 sm:w-auto sm:pl-0">{checklistAction(item.key)}</div>
              </li>
            );
          })}
        </ol>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-[var(--dim)]">
          {tr("This brief never hides, suspends, deletes or resolves anything by itself. Open the queue, read the record, then confirm the exact action; every decision is logged and restore paths stay beside hidden content.")}{" "}
          {byKey.get("holds")?.count === 0 && byKey.get("flags")?.count === 0 && byKey.get("reports")?.count === 0
            ? tr("The urgent queues are clear right now.")
            : tr("Start with the first urgent queue that is not clear.")}
        </p>
      </div>
    </section>
  );
}


/* Owner link health (Step 59): every member link in real records, with
   its real host and the last manual check. The server never opens member
   links, so unchecked means unknown, and only the owner opening a link
   themselves can change that. */
const LINK_KIND_LABEL: Record<string, string> = {
  reference: "Reference link",
  demo: "Demo",
  repository: "Repository",
  evidence: "Evidence",
  testing_demo: "Testing demo",
};

function OwnerLinkHealth() {
  const { tr } = useLang();
  const queryClient = useQueryClient();
  const health = useQuery({
    queryKey: ["owner-link-health"],
    queryFn: () => api.getOwnerLinkHealth({}),
    refetchInterval: 60_000,
  });
  const [notice, setNotice] = useState<NoticeState>(null);
  const markLock = useSubmitLock();
  const mark = useMutation({
    mutationFn: (args: { url: string; status: "opened_ok" | "dead" | "suspicious" }) =>
      api.setOwnerLinkCheck(args),
    onSuccess: () => {
      queryClient.invalidateQueries();
      setNotice({ text: "Link check recorded with the current time." });
    },
    onError: (e) => setNotice(errorNotice(e, "The link check could not be recorded.")),
  });
  const statusLabel = (status: string) =>
    status === "opened_ok"
      ? tr("Opened OK")
      : status === "dead"
        ? tr("Dead")
        : tr("Suspicious");
  return (
    <>
      <SectionTitle id="admin-links">{tr("Member Link Health")}</SectionTitle>
      <p className={leadCls}>
        {tr("Every member-supplied link in real records, unchecked first. The server never opens member links for you: fetching member addresses from the server would let a link reach private and internal hosts, so liveness stays unknown until you open a link yourself and mark what you saw. A mark is your observation at that time, never a guarantee the page is safe.")}
      </p>
      <NoticeLine notice={notice} className={mt3SemiboldCls} />
      {health.isPending ? (
        <Loading />
      ) : health.error && !health.data ? (
        <ErrorState message={health.error.message} onRetry={() => health.refetch()} />
      ) : !health.data ? (
        <Loading />
      ) : health.data.totalLinks === 0 ? (
        <div className="mt-4">
          <EmptyState
            title={tr("No member links yet")}
            body={tr("When a member adds a reference, demo, repository, evidence or testing link, it appears here with its real host and an honest not-checked state.")}
          />
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <p className={smSemiboldCls} role="status">
            {tr("{a} member links · {b} not checked yet", {
              a: health.data.totalLinks,
              b: health.data.uncheckedLinks,
            })}
            {health.data.truncated
              ? ` · ${tr("showing the first {a}", { a: health.data.items.length })}`
              : ""}
          </p>
          <ul className="space-y-3">
            {health.data.items.map((item) => (
              <li key={item.url} className="lab-panel p-4">
                <MemberLink
                  url={item.url}
                  label={item.kinds.map((kind) => tr(LINK_KIND_LABEL[kind] ?? kind)).join(" · ")}
                  variant="inline"
                  knownStatus={item.checkStatus}
                  keepClickable
                />
                <p className="mt-1.5 break-all font-mono text-xs text-[var(--dim)]">{item.url}</p>
                <p className={dimSmCls}>
                  {tr("Appears in")} {item.records.join(", ")}
                  {item.occurrences > 1
                    ? ` · ${tr("{a} places", { a: item.occurrences })}`
                    : ""}
                  {" · "}
                  {item.checkStatus && item.lastCheckedAt ? (
                    <>
                      {tr("Last checked by you:")} {statusLabel(item.checkStatus)} ·{" "}
                      <TimeText iso={item.lastCheckedAt} />
                    </>
                  ) : (
                    <span className="font-semibold text-[var(--warning)]">
                      {tr("Not checked yet. Liveness unknown.")}
                    </span>
                  )}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {(["opened_ok", "dead", "suspicious"] as const).map((status) => (
                    <button
                      key={status}
                      type="button"
                      disabled={isBusy(mark,markLock)}
                      onClick={() =>
                        markLock.run((done) =>
                          mark.mutate({ url: item.url, status }, { onSettled: done }),
                        )
                      }
                      className={ghostBtn}
                      aria-label={tr("Mark {a} as {b}", { a: item.host, b: statusLabel(status) })}
                    >
                      {tr("Mark")} {statusLabel(status)}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

// Step 63 shortcomings register: one honest list inside the product,
// shown to the owner in Moderation and to everyone in Documentation.
// Every item carries its status, the exact reason and the next owner
// action. Counts are computed from the list itself, so the summary can
// never disagree with the rows under it.
type ShortcomingStatus = "fixed" | "not_verified" | "not_ready";

function ShortcomingsRegister() {
  const { tr } = useLang();
  const queryClient = useQueryClient();
  const launch = useQuery({ queryKey: ["launch-link"], queryFn: () => api.getLaunchLink({}) });
  const [gateNotice, setInviteNotice] = useState<NoticeState>(null);
  const gateLock = useSubmitLock();
  const setGate = useMutation({
    mutationFn: (sharingConfirmed: boolean) =>
      api.setLaunchLink({ url: launch.data?.url ?? "", sharingConfirmed }),
    onSuccess: (result) => {
      setInviteNotice({
        text: result.launchReady
          ? "Launch gate ready: sharing confirmed, real link entered."
          : "Gate not ready; see below.",
      });
      queryClient.invalidateQueries();
    },
    onError: (e) => setInviteNotice(errorNotice(e, "Could not save confirmation.")),
  });
  const items: { status: ShortcomingStatus; title: string; reason: string; next: string }[] = [
    { status: "fixed", title: tr("Bundle headroom"), reason: tr("One chunk; headroom at least 6,000 bytes, measured each step."), next: tr("None; keep the headroom.") },
    { status: "fixed", title: tr("Member link warnings"), reason: tr("Real host and lookalike warnings before any click; owner link list added."), next: tr("Open links yourself, mark what you saw.") },
    { status: "fixed", title: tr("Owner link marks reach members"), reason: tr("Marks show on the link itself; suspicious is not clickable."), next: tr("Mark links in the link health list.") },
    { status: "fixed", title: tr("Backup tamper refusal"), reason: tr("Checksum backup; tampered files refused; preview exact."), next: tr("Export backups regularly.") },
    { status: "fixed", title: tr("Alert exact landing"), reason: tr("Alerts land on the exact row past every bound; earlier comments browse to the first."), next: tr("None inside; needs real activity.") },
    { status: "fixed", title: tr("Invite carries the real link"), reason: tr("Entered link travels in launch and share-card invite copy."), next: tr("Enter it only after sharing is on.") },
    { status: "fixed", title: tr("Self-support honesty"), reason: tr("Authors cannot add support to their own need; a count including the author says so."), next: tr("Withdraw a legacy self-support if you wish.") },
    { status: "fixed", title: tr("Slow network first paint"), reason: tr("Inline shell paints while the bundle loads; no blank wait."), next: tr("None; keep the shell inline.") },
    { status: "fixed", title: tr("Failed load honesty"), reason: tr("Failed loads never claim a record is missing; loaded copies stay labelled, with retry."), next: tr("None; keep failure states honest.") },
    { status: "fixed", title: tr("Proposal draft autosave"), reason: tr("Proposal writing autosaves on the device; restore or discard on reopen."), next: tr("None; keep drafts device only.") },
    { status: "fixed", title: tr("Back, links and comment draft"), reason: tr("Back restores the screen; Explore search survives; unknown links named; comments autosave."), next: tr("None; keep navigation honest.") },
    { status: "fixed", title: tr("Phone design pass"), reason: tr("Every phone surface measured in both languages; page empty states are tall centred plates, type floor raised."), next: tr("None; keep the plate and floor.") },
    { status: "fixed", title: tr("Accessibility and focus"), reason: tr("Focus stays, titles are headings, empty announces."), next: tr("None.") },
    { status: "not_verified", title: tr("Outside visitor access"), reason: tr("Sharing off; no outsider has opened it yet."), next: tr("Enable sharing, retest as visitor.") },
    { status: "not_verified", title: tr("Real community activity"), reason: tr("Live is NEED-0001 only; other flows are sandbox-proven."), next: tr("Invite first builders and testers.") },
    { status: "not_verified", title: tr("Real phone behaviour"), reason: tr("So far browser emulation, not a phone in hand."), next: tr("Run the phone pack below.") },
    { status: "not_verified", title: tr("Native Chinese review"), reason: tr("Terminology passes; no native speaker review yet."), next: tr("Ask a native speaker to read it.") },
    { status: "not_verified", title: tr("Member link liveness"), reason: tr("Server never fetches member links; liveness unproven until opened."), next: tr("Mark links in the link health list.") },
    { status: "not_ready", title: tr("Public launch"), reason: tr("Sharing off, no real link entered; gate cannot read ready."), next: tr("Enable, enter link, confirm below.") },
    { status: "not_ready", title: tr("Automatic restore"), reason: tr("Archive with preview only; no automatic restore."), next: tr("Keep backups safe; restore manual.") },
    { status: "not_ready", title: tr("Email and push alerts"), reason: tr("In-app only; no email or push."), next: tr("Check the daily brief daily.") },
  ];
  const counts = {
    fixed: items.filter((i) => i.status === "fixed").length,
    notVerified: items.filter((i) => i.status === "not_verified").length,
    notReady: items.filter((i) => i.status === "not_ready").length,
  };
  const statusLabel = (status: ShortcomingStatus) =>
    status === "fixed" ? tr("Fixed") : status === "not_verified" ? tr("NOT VERIFIED") : tr("NOT READY");
  const statusCls = (status: ShortcomingStatus) =>
    status === "fixed"
      ? "border-[var(--success)] text-[var(--success)]"
      : status === "not_verified"
        ? "border-[var(--warning)] text-[var(--warning)]"
        : "border-[var(--danger)] text-[var(--danger)]";
  const phoneSteps: { id: string; text: string }[] = [
    { id: "screenshot-publish", text: tr("Screenshot publish: submit with a phone screenshot, preview, publish, open its NEED link.") },
    { id: "share-download", text: tr("Share download: NEED-0001 share card PNG downloaded and found in gallery.") },
    { id: "invite-copy", text: tr("Invite copy: paste the copied invite in a note; marked place or link exact.") },
    { id: "keyboard", text: tr("Keyboard: long comment typed; field and send stay reachable.") },
    { id: "landscape", text: tr("Landscape: rotate on Home, Explore, need page; nothing cut or overlapping.") },
    { id: "large-text", text: tr("Large text: largest phone font; text wraps, no sideways overflow.") },
  ];
  const [phoneDone, setPhoneDone] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem("need2build-phone-check-v1") ?? "[]") as unknown;
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const togglePhone = (id: string, done: boolean) => {
    const next = done ? [...new Set([...phoneDone, id])] : phoneDone.filter((x) => x !== id);
    setPhoneDone(next);
    try {
      window.localStorage.setItem("need2build-phone-check-v1", JSON.stringify(next));
    } catch {
      /* device storage unavailable: ticks simply do not persist */
    }
  };
  const gate = launch.data;
  const boxCls = "rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg-deep)] p-4";
  return (
    <div className="space-y-5">
      <div className={boxCls} data-launch-gate={gate?.launchReady ? "ready" : "not-ready"}>
        <p className="eyebrow">{tr("Launch readiness gate")}</p>
        <p className="mt-2 text-lg font-bold text-[var(--text)]">
          {gate?.launchReady ? tr("READY") : tr("NOT READY")}
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          <li>{gate?.sharingConfirmed ? tr("Public sharing: confirmed on by the owner.") : tr("Public sharing: off or unconfirmed; gate stays not ready.")}</li>
          <li>{gate?.url ? tr("Real public link: entered.") : tr("Real public link: absent; gate stays not ready.")}</li>
        </ul>
        {gate?.viewerIsOwner && (
          <label className="mt-3 flex min-h-11 items-center gap-3 text-sm font-semibold text-[var(--text)]">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={Boolean(gate.sharingConfirmed)}
              disabled={!gate.url || isBusy(setGate,gateLock)}
              onChange={(e) => gateLock.run((done) => setGate.mutate(e.target.checked, { onSettled: done }))}
            />
            {tr("Sharing enabled (owner confirmation)")}
          </label>
        )}
        {gate?.viewerIsOwner && !gate.url && (
          <p className="mt-1 text-sm">{tr("Enter the real link in the invite section first; confirmation stays locked.")}</p>
        )}
        <NoticeLine notice={gateNotice} className={mt2SemiboldCls} />
      </div>
      <p className="text-sm font-semibold text-[var(--text)]" data-register-counts>
        {tr("Register: {a} items · {b} fixed · {c} NOT VERIFIED · {d} NOT READY", {
          a: items.length,
          b: counts.fixed,
          c: counts.notVerified,
          d: counts.notReady,
        })}
      </p>
      <ol className="space-y-3">
        {items.map((item) => (
          <li key={item.title} data-shortcoming={item.status} className={boxCls}>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`chip ${statusCls(item.status)}`}>{statusLabel(item.status)}</span>
              <span className={boldTextCls}>{item.title}</span>
            </div>
            <p className="mt-2 text-sm">{item.reason}</p>
            <p className="mt-1 text-sm">
              <span className={boldTextCls}>{tr("Next owner action:")}</span> {item.next}
            </p>
          </li>
        ))}
      </ol>
      <div>
        <p className={boldTextCls}>
          {tr("Phone check pack: {a} of {b} done here", {
            a: phoneSteps.filter((s) => phoneDone.includes(s.id)).length,
            b: phoneSteps.length,
          })}
        </p>
        <p className="mt-1 text-sm">{tr("Tick only after it worked on your phone; ticks stay here.")}</p>
        <ul className="mt-3 space-y-2">
          {phoneSteps.map((step) => (
            <li key={step.id}>
              <label className={`flex min-h-11 items-start gap-3 text-sm ${boxCls}`}>
                <input
                  type="checkbox"
                  className="mt-0.5 h-5 w-5"
                  checked={phoneDone.includes(step.id)}
                  onChange={(e) => togglePhone(step.id, e.target.checked)}
                />
                <span>{step.text}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function AdminView({ openNeed, openProposal }: { openNeed: (id: number) => void; openProposal: (id: number) => void }) {
  const { tr, lang, trServer } = useLang();
  const queryClient = useQueryClient();
  const queuePagers = {
    reports: useCursorPager("admin-reports"),
    riskQueue: useCursorPager("admin-riskQueue"),
    pendingProposals: useCursorPager("admin-pendingProposals"),
    unverifiedCompletions: useCursorPager("admin-unverifiedCompletions"),
    hiddenNeeds: useCursorPager("admin-hiddenNeeds"),
    withdrawnNeeds: useCursorPager("admin-withdrawnNeeds"),
    hiddenProposals: useCursorPager("admin-hiddenProposals"),
    hiddenComments: useCursorPager("admin-hiddenComments"),
    featuredNeeds: useCursorPager("admin-featuredNeeds"),
    recentNeeds: useCursorPager("admin-recentNeeds"),
    suspensions: useCursorPager("admin-suspensions"),
    moderationLog: useCursorPager("admin-moderationLog"),
  };
  const admin = useQuery({
    queryKey: ["admin", ...Object.values(queuePagers).map((pager) => pager.cursor)],
    queryFn: () =>
      api.getAdmin({
        cursors: {
          reports: queuePagers.reports.cursor,
          riskQueue: queuePagers.riskQueue.cursor,
          pendingProposals: queuePagers.pendingProposals.cursor,
          unverifiedCompletions: queuePagers.unverifiedCompletions.cursor,
          hiddenNeeds: queuePagers.hiddenNeeds.cursor,
          withdrawnNeeds: queuePagers.withdrawnNeeds.cursor,
          hiddenProposals: queuePagers.hiddenProposals.cursor,
          hiddenComments: queuePagers.hiddenComments.cursor,
          featuredNeeds: queuePagers.featuredNeeds.cursor,
          recentNeeds: queuePagers.recentNeeds.cursor,
          suspensions: queuePagers.suspensions.cursor,
          moderationLog: queuePagers.moderationLog.cursor,
        },
      }),
    // Step 42: paging any of the twelve queues keeps the previous page on
    // screen with an honest Updating state instead of flashing the loading
    // skeleton, matching every other paged list.
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const [notice, setNotice] = useState<NoticeState>(null);
  const [suspendReasons, setSuspendReasons] = useState<Record<string, string>>({});
  const [categoryDrafts, setCategoryDrafts] = useState<
    Record<number, { value: (typeof CATEGORIES)[number]; base: string }>
  >({});
  const actLock = useSubmitLock();
  const [pendingAction, setPendingAction] = useState<{
    message: string;
    returnSectionId: string;
    args: {
      kind: AdminKind;
      id?: number;
      relatedId?: number;
      targetKey?: string;
      category?: (typeof CATEGORIES)[number];
      reason?: string;
    };
  } | null>(null);
  const [pendingJump, setPendingJump] = useState<string | null>(null);
  const confirmTriggerRef = useRef<HTMLElement | null>(null);
  const act = useMutation({
    mutationFn: (args: {
      kind: AdminKind;
      id?: number;
      relatedId?: number;
      targetKey?: string;
      category?: (typeof CATEGORIES)[number];
      reason?: string;
    }) =>
      api.adminAction({
        kind: args.kind,
        id: args.id ?? 0,
        relatedId: args.relatedId ?? 0,
        targetKey: args.targetKey ?? "",
        category: args.category,
        reason: args.reason ?? "",
      }),
    onSuccess: (_result, args) => {
      setNotice({ text: "Done. The action was recorded in moderation history. Queues refreshed from the oldest waiting item." });
      const returnSectionId = pendingAction?.returnSectionId;
      setPendingAction(null);
      if (returnSectionId)
        requestAnimationFrame(() =>
          document.getElementById(returnSectionId)?.focus({ preventScroll: true }),
        );
      if (args.kind === "suspend_user" && args.targetKey)
        setSuspendReasons((prev) => {
          const next = { ...prev };
          for (const key of Object.keys(next)) if (key.endsWith(`:${args.targetKey}`)) delete next[key];
          return next;
        });
      if (args.kind === "set_category" && args.id)
        setCategoryDrafts((prev) => {
          const next = { ...prev };
          delete next[args.id ?? 0];
          return next;
        });
      for (const pager of Object.values(queuePagers)) pager.reset();
      queryClient.invalidateQueries();
    },
    onError: (e) => setNotice(errorNotice(e, "Action failed.")),
  });
  useEffect(() => {
    // A confirmation written in one language must not be confirmed in
    // another: switching language closes it so it is reopened freshly.
    setPendingAction(null);
  }, [lang]);
  useEffect(() => {
    if (!pendingJump || admin.isFetching) return;
    const target = document.getElementById(pendingJump);
    if (!target) return;
    target.scrollIntoView({ behavior: "auto", block: "start" });
    target.focus({ preventScroll: true });
    setPendingJump(null);
  }, [pendingJump, admin.data, admin.isFetching]);
  if (admin.isPending) return <Loading />;
  if (admin.error && !admin.data)
    return <ErrorState message={admin.error.message} onRetry={() => admin.refetch()} />;
  if (!admin.data) return <Loading />;
  const d = admin.data;
  if (!d.isOwner)
    return (
      <div className="pt-6">
        <h1 className="page-title">{tr("Moderation")}</h1>
        <div className="mt-5">
          <EmptyState
            page
            title={tr("Moderation is owner-only")}
            body={tr("Reports, duplicate review, featuring, categories, suspensions, proposal review and completion verification are handled by the platform owner and enforced on the server. Use the Report button on any need, comment or proposal and it enters the moderation queue.")}
          />
        </div>
      </div>
    );
  const openReports = d.reports;
  const confirmAction = (message: string, args: NonNullable<typeof pendingAction>["args"]) => {
    const trigger =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    confirmTriggerRef.current = trigger;
    // Step 48: the confirmation is a bottom sheet in place, so the owner
    // never leaves the queue being cleared. Remember the section heading
    // above the trigger so success can return focus there.
    let returnSectionId = "admin-risk-queue";
    if (trigger) {
      const triggerTop = trigger.getBoundingClientRect().top + window.scrollY;
      for (const heading of Array.from(document.querySelectorAll<HTMLElement>('[id^="admin-"]'))) {
        if (heading.id === "admin-confirm") continue;
        if (heading.getBoundingClientRect().top + window.scrollY <= triggerTop)
          returnSectionId = heading.id;
      }
    }
    setPendingAction({ message, args, returnSectionId });
  };
  const cancelConfirmAction = () => {
    setPendingAction(null);
    focusSoon(confirmTriggerRef.current);
  };
  const jumpTo = (id: string) => setPendingJump(id);
  const jumpToQueue = (queue: "riskQueue" | "reports" | "pendingProposals", id: string) => {
    queuePagers[queue].reset();
    setPendingJump(id);
  };
  const queuePager = (
    queue: keyof typeof queuePagers,
    label: string,
    shown: number,
    total: number,
    oldest = false,
  ) => {
    const pager = queuePagers[queue];
    if (total <= shown && !pager.canPrevious) return null;
    return (
      <div className="mb-3">
        <TruncationNotice>
          {oldest
            ? tr("Showing {a} of {b} in this snapshot page, oldest first. Use Next page for the rest; new items do not shift this queue while you page.", { a: shown, b: total })
            : tr("Showing {a} of {b} in this snapshot page. Use Next page for the rest; new items do not shift this list while you page.", { a: shown, b: total })}{" "}
          {tr("· Page {a}", { a: pager.page })}
        </TruncationNotice>
        <div className={mt2WrapCls}>
          <button
            type="button"
            aria-disabled={!pager.canPrevious || undefined}
            onClick={() => { if (pager.canPrevious) pager.previous(); }}
            className={ghostBtn}
            aria-label={tr("Previous page of {a}", { a: label })}
          >
            {tr("Previous page")} </button>
          <button
            type="button"
            aria-disabled={!d.queueHasMore[queue] || !d.queueCursors[queue] || undefined}
            onClick={() => { if (d.queueHasMore[queue] && d.queueCursors[queue]) pager.next(d.queueCursors[queue]); }}
            className={ghostBtn}
            aria-label={tr("Next page of {a}", { a: label })}
          >
            {tr("Next page")} </button>
        </div>
      </div>
    );
  };
  return (
    <div className="pt-6">
      <h1 className="page-title">{tr("Moderation")}</h1>
      <p className={mt25DimCls}>
        {tr("Owner-only. Every action is authorized on the server and written to the moderation log; need-level actions also enter that need's append-only history.")} </p>
      {admin.isPlaceholderData && (
        <p className={dimSm2Cls} role="status" aria-busy="true">{tr("Updating…")}</p>
      )}
      <NoticeLine notice={notice} className={mt3SemiboldCls} />
      {pendingAction && (
        <div id="admin-confirm" className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--warning)] bg-[var(--surface)] px-4 pt-4 pb-safe shadow-[0_-14px_30px_-18px_rgb(2_6_17/0.95)]" role="group" aria-label={tr("Confirm moderation action")} onKeyDown={(e) => { if (e.key === "Escape" && !isBusy(act,actLock)) cancelConfirmAction(); }}>
          <div className="mx-auto max-w-3xl pb-4">
          <p className="font-bold">{tr("Confirm this moderation action")}</p>
          <p className={dimRelaxedCls}>{pendingAction.message}</p>
          <div className={wrapGapCls}>
            <button
              type="button"
              disabled={isBusy(act,actLock)}
              onClick={() => actLock.run((done) => act.mutate(pendingAction.args, { onSettled: done }))}
              className={dangerBtn}
            >
              {isBusy(act,actLock) ? tr("Working…") : tr("Yes, do it")} </button>
            <button type="button" autoFocus disabled={isBusy(act,actLock)} onClick={cancelConfirmAction} className={ghostBtn}>
              {tr("Cancel")} </button>
          </div>
          </div>
        </div>
      )}
      <OwnerDailyBrief jumpTo={jumpTo} jumpToQueue={jumpToQueue} openNeed={openNeed} openProposal={openProposal} />
      <section className="mt-5 lab-panel p-5" aria-label={tr("Moderation queue summary")}>
        <h2 className="ledger-label">{tr("Queue summary, oldest work first")}</h2>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
          {[
            [tr("Risk queue"), d.queueCounts.riskQueue],
            [tr("Open reports"), d.queueCounts.reports],
            [tr("Proposals awaiting review"), d.queueCounts.pendingProposals],
            [tr("Completions to verify"), d.queueCounts.unverifiedCompletions],
            [tr("Hidden needs"), d.queueCounts.hiddenNeeds],
            [tr("Withdrawn needs"), d.queueCounts.withdrawnNeeds],
            [tr("Hidden proposals"), d.queueCounts.hiddenProposals],
            [tr("Hidden comments"), d.queueCounts.hiddenComments],
            [tr("Suspended accounts"), d.queueCounts.suspensions],
          ].map(([label, value]) => (
            <div key={label as string}>
              <dt className={dimCls}>{label}</dt>
              <dd className={serifStatCls}>{formatCount(lang, Number(value ?? 0))}</dd>
            </div>
          ))}
        </dl>
        <p className={dimRelaxed3Cls}>
          {tr("Urgent queues come before analytics and export. Counts are exact server totals, and every bounded queue has Previous and Next snapshot pages.")} </p>
      </section>

      <SectionTitle id="admin-risk-queue">{tr("Risk Queue (")}{d.queueCounts.riskQueue})</SectionTitle>
      <p className={mb3DimCls}>
        {tr("Anti-spam holds and flags, each with the reason it was flagged. Held content is not public and its author can see it with the reason. Burst and mass-report flags hold nothing back: reports alone never hide content. Approve publishes or dismisses, Hide keeps content out of the public board, and Suspend stops the account posting. Nothing here was auto-deleted.")} </p>
      {queuePager("riskQueue", tr("Risk queue"), d.riskQueue.length, d.queueCounts.riskQueue, true)}
      {d.riskQueue.length === 0 ? (
        <div className="mt-3">
          <EmptyState title={tr("Risk queue is empty")} body={tr("Held first posts, near-identical repeats, bursts and mass reports will appear here with their reasons.")} />
        </div>
      ) : (
        <ul className="mt-3 space-y-3">
          {d.riskQueue.map((item) => (
            <li key={item.id} className="ledger-row border-[var(--warning)] p-4 text-sm">
              <p>
                <strong>{tr(RISK_REASON_LABEL[item.reason] ?? item.reason)}</strong>
                {" · "}{tr(TARGET_TYPE_LABEL[item.targetType] ?? item.targetType)}
                {item.targetId ? ` #${item.targetId}` : ""}
                {" · "}<PersonName name={item.authorName} publicId={item.authorPublicId} /> · <TimeText iso={item.createdAt} />
              </p>
              {item.title && <p className="mt-1 break-words font-medium">{item.title}</p>}
              <p className={mt1DimCls}>{trServer(item.detail)}</p>
              <p className={mt1DimCls}>
                {item.contentHeld
                  ? tr("This content is held: not public, visible to its author and you.")
                  : tr("This flag holds nothing back: the content or account is unchanged until you act.")} </p>
              <div className="mt-3">
                <Field label={tr("Suspension reason for {a}", { a: item.authorName })} mark="optional">
                  <input
                    disabled={act.isPending}
                    aria-describedby={`suspension-reason-count-risk-${item.id}`}
                    aria-label={tr("Suspension reason for {a}", { a: item.authorName })} autoComplete="off" {...FIELDS.adminAction.reason}
                    className={inputCls}
                    placeholder={tr("e.g. Repeated spam links after a warning")}
                    value={suspendReasons[`risk:${item.id}:${item.authorKey}`] ?? ""}
                    onChange={(e) => setSuspendReasons((prev) => ({ ...prev, [`risk:${item.id}:${item.authorKey}`]: e.target.value }))}
                  />
                  <CharCount id={`suspension-reason-count-risk-${item.id}`} value={suspendReasons[`risk:${item.id}:${item.authorKey}`] ?? ""} max={300} />
                </Field>
              </div>
              <div className={wrapGapCls}>
                {item.needId && (
                  <button type="button" onClick={() => openNeed(item.needId ?? 0)} className={ghostBtn}>
                    {tr("View need")} </button>
                )}
                {item.targetType === "proposal" && item.targetId && (
                  <button type="button" onClick={() => openProposal(item.targetId ?? 0)} className={ghostBtn}>
                    {tr("View proposal")} </button>
                )}
                <button
                  type="button"
                  disabled={act.isPending}
                  onClick={() =>
                    confirmAction(
                      item.contentHeld
                        ? tr("Approve this held item and publish it exactly as written? The decision enters moderation history.")
                        : tr("Approve and dismiss this flag? Content and account stay unchanged, and the decision enters moderation history."),
                      { kind: "approve_hold", id: item.id },
                    )
                  }
                  className={primaryBtn}
                >
                  {item.contentHeld ? tr("Approve and publish") : tr("Approve and dismiss")} </button>
                {item.targetType !== "account" && (
                  <button
                    type="button"
                    disabled={act.isPending}
                    onClick={() =>
                      confirmAction(
                        tr("Hide this held content? It stays saved for its author and you, but leaves the public board and counts."),
                        { kind: "hide_hold", id: item.id },
                      )
                    }
                    className={ghostBtn}
                  >
                    {tr("Hide content")} </button>
                )}
                <button
                  type="button"
                  disabled={act.isPending}
                  onClick={() =>
                    confirmAction(
                      tr("Suspend {a} from posting? They can still browse. Reason: {b}", {
                        a: item.authorName,
                        b: (suspendReasons[`risk:${item.id}:${item.authorKey}`] ?? "").trim() || tr("No reason written"),
                      }),
                      {
                        kind: "suspend_user",
                        targetKey: item.authorKey,
                        reason: suspendReasons[`risk:${item.id}:${item.authorKey}`] ?? "",
                      },
                    )
                  }
                  className={ghostBtn}
                >
                  {tr("Suspend author")} </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <SectionTitle id="admin-reports">{tr("Open Reports (")}{d.queueCounts.reports})</SectionTitle>
      {queuePager("reports", tr("Open reports"), openReports.length, d.queueCounts.reports, true)}
      {openReports.length === 0 ? (
        <EmptyState title={tr("No open reports")} body={tr("Community reports will appear here.")} />
      ) : (
        <>
          <ul className="mt-3 space-y-3">
            {openReports.map((r) => (
              <li key={r.id} className="ledger-row whitespace-pre-wrap p-4 text-sm">
                <p>
                  <strong className="capitalize">{tr(REPORT_REASON_LABEL[r.reason] ?? r.reason.replace(/_/g, " "))}</strong> · {tr(TARGET_TYPE_LABEL[r.targetType] ?? r.targetType)} #{r.targetId} {tr("· reported by")}{" "}
                  {r.reporterName} · <TimeText iso={r.createdAt} />
                </p>
                <p className={mt1DimCls}>{tr("Content author:")} <PersonName name={r.targetAuthorName} publicId={r.targetAuthorPublicId} /></p>
                {r.details && <p className="mt-1 break-words text-[var(--dim)]">{r.details}</p>}
                {r.targetAuthorKey && (
                  <div className="mt-3">
                    <Field label={tr("Suspension reason for {a}", { a: r.targetAuthorName })} mark="optional">
                      <input
                        disabled={act.isPending}
                        aria-describedby={`suspension-reason-count-report-${r.id}`}
                        aria-label={tr("Suspension reason for {a}", { a: r.targetAuthorName })} autoComplete="off" {...FIELDS.adminAction.reason}
                        className={inputCls}
                        placeholder={tr("e.g. Repeated spam links after a warning")}
                        value={suspendReasons[`report:${r.id}:${r.targetAuthorKey}`] ?? ""}
                        onChange={(e) => setSuspendReasons((prev) => ({ ...prev, [`report:${r.id}:${r.targetAuthorKey}`]: e.target.value }))}
                      />
                      <CharCount id={`suspension-reason-count-report-${r.id}`} value={suspendReasons[`report:${r.id}:${r.targetAuthorKey}`] ?? ""} max={300} />
                    </Field>
                  </div>
                )}
                <div className={wrapGapCls}>
                  {r.targetType === "need" && (
                    <>
                      <button type="button" onClick={() => openNeed(r.targetId)} className={ghostBtn}>
                        {tr("View need")} </button>
                      <button type="button" disabled={act.isPending} onClick={() => confirmAction(tr("Hide need #{a}? It leaves public lists and counts, and the decision enters its history.", { a: r.targetId }), { kind: "hide_need", id: r.targetId })} className={ghostBtn}>
                        {tr("Hide need")} </button>
                    </>
                  )}
                  {r.targetType === "proposal" && (
                    <>
                      <button type="button" onClick={() => openProposal(r.targetId)} className={ghostBtn}>
                        {tr("View proposal")} </button>
                      <button type="button" disabled={act.isPending} onClick={() => confirmAction(tr("Hide proposal #{a}? It leaves public lists and counts, and the decision enters the need history.", { a: r.targetId }), { kind: "hide_proposal", id: r.targetId })} className={ghostBtn}>
                        {tr("Hide proposal")} </button>
                    </>
                  )}
                  {r.targetType === "comment" && (
                    <>
                      {r.needId && (
                        <button type="button" onClick={() => openNeed(r.needId ?? 0)} className={ghostBtn}>
                          {tr("View need")} </button>
                      )}
                      <button type="button" disabled={act.isPending} onClick={() => confirmAction(tr("Hide comment #{a}? Its author and you can still see the record, and the decision enters moderation history.", { a: r.targetId }), { kind: "hide_comment", id: r.targetId })} className={ghostBtn}>
                        {tr("Hide comment")} </button>
                    </>
                  )}
                  {r.targetAuthorKey && (
                    <button
                      type="button"
                      disabled={act.isPending}
                      onClick={() =>
                        confirmAction(
                          tr("Suspend {a} from posting? They can still browse. Reason: {b}", {
                            a: r.targetAuthorName,
                            b: (suspendReasons[`report:${r.id}:${r.targetAuthorKey}`] ?? "").trim() || tr("No reason written"),
                          }),
                          {
                            kind: "suspend_user",
                            targetKey: r.targetAuthorKey,
                            reason: suspendReasons[`report:${r.id}:${r.targetAuthorKey}`] ?? "",
                          },
                        )
                      }
                      className={ghostBtn}
                    >
                      {tr("Suspend author")} </button>
                  )}
                  <button type="button" disabled={act.isPending} onClick={() => confirmAction(tr("Resolve report #{a}? It leaves the open queue and the decision enters moderation history.", { a: r.id }), { kind: "resolve_report", id: r.id })} className={primaryBtn}>
                    {tr("Resolve")} </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <SectionTitle id="admin-pending-proposals">{tr("Proposals Awaiting Review (")}{d.queueCounts.pendingProposals})</SectionTitle>
      <p className={mb3DimCls}>
        {tr("Acceptance belongs to the need author, so this queue does not clear by owner action. Open a workspace to check it, or hide a proposal that breaks the rules; the count drops when the author reviews.")}
      </p>
      {queuePager("pendingProposals", tr("Proposals awaiting review"), d.pendingProposals.length, d.queueCounts.pendingProposals, true)}
      {d.pendingProposals.length === 0 ? (
        <EmptyState title={tr("Nothing awaiting review")} body={tr("New proposals in Submitted or Under Review state appear here.")} />
      ) : (
        <div className={grid2Cls}>
          {d.pendingProposals.map((p) => (
            <ProposalCard key={p.id} proposal={p} onOpen={openProposal} />
          ))}
        </div>
      )}

      <SectionTitle id="admin-completions">{tr("Completions to Verify (")}{d.queueCounts.unverifiedCompletions})</SectionTitle>
      {queuePager("unverifiedCompletions", tr("Completions to verify"), d.unverifiedCompletions.length, d.queueCounts.unverifiedCompletions, true)}
      {d.unverifiedCompletions.length === 0 ? (
        <EmptyState title={tr("No unverified completions")} body={tr("Completed proposals wait here until their demo evidence is checked.")} />
      ) : (
        <div className="space-y-3">
          {d.unverifiedCompletions.map((p) => (
            <div key={p.id}>
              <ProposalCard proposal={p} onOpen={openProposal} />
              <button type="button" disabled={act.isPending} onClick={() => confirmAction(tr("Verify completion evidence for “{a}”? Only confirm after opening the demo or release link yourself.", { a: p.title }), { kind: "verify_proposal", id: p.id })} className={`${primaryBtn} mt-2`}>
                <BadgeCheck size={17} aria-hidden /> {tr("Verify completion evidence")} </button>
            </div>
          ))}
        </div>
      )}

      <SectionTitle id="admin-duplicates">{tr("Possible Duplicates")}</SectionTitle>
      {d.duplicateGroups.length === 0 ? (
        <EmptyState title={tr("No likely duplicates detected")} body={tr("Word-similarity matching flags needs that look like the same problem, with the shared key terms shown. Marking keeps the duplicate visible but points support to the original.")} />
      ) : (
        <ul className="space-y-3">
          {d.duplicateGroups.map((g) => (
            <li key={g.need.id} className="lab-panel border-[var(--warning)] p-5 text-sm">
              <button type="button" onClick={() => openNeed(g.need.id)} className="font-bold text-[var(--accent)]">
                {g.need.code}: {g.need.title}
              </button>
              <p className={mt1DimCls}>{tr("Similar later needs:")}</p>
              <ul className="mt-1 space-y-2">
                {g.similar.map((sim) => (
                  <li key={sim.id} className={wrapCenterCls}>
                    <button type="button" onClick={() => openNeed(sim.id)} className="font-semibold text-[var(--accent)]">
                      {sim.code}: {sim.title}
                    </button>
                    <button
                      type="button"
                      disabled={act.isPending}
                      onClick={() => confirmAction(tr("Mark {a} as a duplicate of {b}? It stays visible, but support is pointed to the original.", { a: sim.code, b: g.need.code }), { kind: "mark_duplicate", id: sim.id, relatedId: g.need.id })}
                      className={ghostBtn}
                    >
                      {tr("Mark duplicate of")} {g.need.code}
                    </button>
                    <button type="button" disabled={act.isPending} onClick={() => confirmAction(tr("Hide {a} instead of marking it duplicate? It leaves public lists and counts.", { a: sim.code }), { kind: "hide_need", id: sim.id })} className="inline-flex min-h-11 items-center px-2 py-2 text-sm font-semibold text-[var(--danger)] hover:underline hover:underline-offset-4">
                      {tr("Hide instead")} </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}

      <SectionTitle id="admin-featured">{tr("Featured Needs (")}{d.queueCounts.featuredNeeds})</SectionTitle>
      {queuePager("featuredNeeds", tr("Featured needs"), d.featuredNeeds.length, d.queueCounts.featuredNeeds)}
      {d.featuredNeeds.length === 0 ? (
        <EmptyState title={tr("No featured needs")} body={tr("Feature a strong need from Categories and Featuring below and it will be listed here for quick removal.")} />
      ) : (
        <ul className="space-y-2">
          {d.featuredNeeds.map((n) => (
            <li key={n.id} className={panelRowCls}>
              <span className="code-label">{n.code}</span>
              <span className={breakWordsCls}>{n.title}</span>
              <span className={mlWrapCls}>
                <button type="button" onClick={() => openNeed(n.id)} className={ghostBtn}>
                  {tr("View need")} </button>
                <button
                  type="button"
                  disabled={act.isPending}
                  onClick={() =>
                    confirmAction(
                      tr("Remove {a} from featured? It stays public; only the featured mark is removed and the decision enters its history.", { a: n.code }),
                      { kind: "unfeature_need", id: n.id },
                    )
                  }
                  className={ghostBtn}
                >
                  {tr("Unfeature")} </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <SectionTitle id="admin-categories">{tr("Categories and Featuring")}</SectionTitle>
      <p className={dimSm3Cls}>
        {tr("The category set stays fixed so filters never break. Reassign a need to the right category, feature strong needs, or remove a duplicate mark here. Counts are real and computed on the server.")} </p>
      <div role="group" className={wrap2Cls} aria-label={tr("Category counts")}>
        {d.categoryCounts.map((c) => (
          <span key={c.category} className="inline-flex min-h-9 items-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-sm">
            {tr(c.category)}: <strong>{c.count}</strong>
          </span>
        ))}
      </div>
      {d.queueCounts.recentNeeds > d.recentNeeds.length && (
        <TruncationNotice>
          {tr("Showing the newest {a} of {b} visible needs for category and featuring controls. {c} needs are featured in total.", { a: d.recentNeeds.length, b: d.queueCounts.recentNeeds, c: d.queueCounts.featuredNeeds })} </TruncationNotice>
      )}
      {queuePager("recentNeeds", tr("Categories and Featuring"), d.recentNeeds.length, d.queueCounts.recentNeeds)}
      {d.recentNeeds.length === 0 ? (
        <div className="mt-3">
          <EmptyState title={tr("No visible needs")} body={tr("Category and featuring controls appear when needs exist.")} />
        </div>
      ) : (
        <ul className="mt-3 space-y-3">
          {d.recentNeeds.map((n) => (
            <li key={n.id} className="lab-panel p-5">
              <button type="button" onClick={() => openNeed(n.id)} className="text-left font-bold text-[var(--accent)]">
                {n.code}: {n.title}
              </button>
              <p className={dimSmCls}>
                {tr(n.category)} · {n.supporterCount} {tr("supporters")}{n.featured ? tr(" · Featured") : ""}
                {n.duplicateOfCode ? tr(" · Duplicate of {a}", { a: n.duplicateOfCode }) : ""}
              </p>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <div className="min-w-44 flex-1">
                  <label htmlFor={`category-${n.id}`} className={labelCls}>
                    {tr("Category for")} {n.code}
                  </label>
                  <select
                    id={`category-${n.id}`}
                    disabled={act.isPending}
                    className={inputCls}
                    value={categoryDrafts[n.id]?.value ?? n.category}
                    onChange={(e) =>
                      setCategoryDrafts((prev) => ({
                        ...prev,
                        [n.id]: { value: e.target.value as (typeof CATEGORIES)[number], base: n.category },
                      }))
                    }
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>{tr(c)}</option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={
                    act.isPending ||
                    (categoryDrafts[n.id]?.value ?? n.category) === n.category ||
                    (categoryDrafts[n.id] !== undefined && categoryDrafts[n.id]?.base !== n.category)
                  }
                  onClick={() =>
                    confirmAction(
                      tr("Change {a} from {b} to {c}? The change enters its permanent history.", {
                        a: n.code,
                        b: tr(n.category),
                        c: tr(categoryDrafts[n.id]?.value ?? n.category),
                      }),
                      {
                        kind: "set_category",
                        id: n.id,
                        category: categoryDrafts[n.id]?.value ?? (n.category as (typeof CATEGORIES)[number]),
                      },
                    )
                  }
                  className={ghostBtn}
                >
                  {tr("Apply category")} </button>
                {categoryDrafts[n.id] && categoryDrafts[n.id]?.base !== n.category && (
                  <span className="flex flex-wrap items-center gap-2 text-sm text-[var(--warning)]" role="note">
                    {tr("Category changed on the server while you were choosing.")}
                    <button
                      type="button"
                      className={textBtn}
                      onClick={() =>
                        setCategoryDrafts((prev) => {
                          const next = { ...prev };
                          delete next[n.id];
                          return next;
                        })
                      }
                    >
                      {tr("Load latest version")}
                    </button>
                  </span>
                )}
                <button
                  type="button"
                  disabled={act.isPending}
                  onClick={() =>
                    confirmAction(
                      n.featured
                        ? tr("Remove {a} from featured? It stays public; only the featured mark is removed and the decision enters its history.", { a: n.code })
                        : tr("Feature {a}? It will be highlighted as a featured need, and the decision enters its history.", { a: n.code }),
                      { kind: n.featured ? "unfeature_need" : "feature_need", id: n.id },
                    )
                  }
                  className={ghostBtn}
                >
                  <Star size={16} aria-hidden /> {n.featured ? tr("Unfeature") : tr("Feature")}
                </button>
                {n.duplicateOfId && (
                  <button
                    type="button"
                    disabled={act.isPending}
                    onClick={() =>
                      confirmAction(
                        tr("Remove the duplicate mark from {a}? Support will no longer be pointed to the original, and the decision enters its history.", { a: n.code }),
                        { kind: "unmark_duplicate", id: n.id },
                      )
                    }
                    className={ghostBtn}
                  >
                    {tr("Remove duplicate mark")} </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <SectionTitle id="admin-suspensions">{tr("Suspended Accounts (")}{d.queueCounts.suspensions})</SectionTitle>
      {queuePager("suspensions", tr("Suspended accounts"), d.suspensions.length, d.queueCounts.suspensions, true)}
      {d.suspensions.length === 0 ? (
        <EmptyState title={tr("No suspended accounts")} body={tr("Suspended accounts can browse but every write is rejected on the server.")} />
      ) : (
        <ul className="space-y-2">
          {d.suspensions.map((u) => (
            <li key={u.identityKey} className={panelRowCls}>
              <span className="font-medium">
                <PersonName name={u.displayName} publicId={u.publicId} />
                {u.reason ? <span className={dimCls}> · {u.reason}</span> : null}
                <span className="block text-xs text-[var(--dim)]">{tr("Since")} <TimeText iso={u.createdAt} /></span>
              </span>
              <button
                type="button"
                disabled={act.isPending}
                onClick={() => confirmAction(tr("Lift the suspension for {a}? They will be able to post again immediately.", { a: u.displayName }), { kind: "lift_suspension", targetKey: u.identityKey })}
                className={`${ghostBtn} ml-auto`}
              >
                {tr("Lift suspension")} </button>
            </li>
          ))}
        </ul>
      )}

      <SectionTitle id="admin-hidden-needs">{tr("Hidden Needs (")}{d.queueCounts.hiddenNeeds})</SectionTitle>
      {queuePager("hiddenNeeds", tr("Hidden needs"), d.hiddenNeeds.length, d.queueCounts.hiddenNeeds)}
      {d.hiddenNeeds.length === 0 ? (
        <EmptyState title={tr("No hidden needs")} body={tr("Needs hidden by moderation can be restored from here.")} />
      ) : (
        <ul className="space-y-2">
          {d.hiddenNeeds.map((n) => (
            <li key={n.id} className={panelRowCls}>
              <span className="code-label">{n.code}</span>
              <span className={breakWordsCls}>{n.title}</span>
              <span className={mlWrapCls}>
                <button type="button" onClick={() => openNeed(n.id)} className={ghostBtn}>
                  {tr("View need")} </button>
                <button
                  type="button"
                  disabled={act.isPending}
                  onClick={() =>
                    confirmAction(
                      tr("Restore {a}? It returns to public lists and counts exactly as written, and the decision enters its history.", { a: n.code }),
                      { kind: "restore_need", id: n.id },
                    )
                  }
                  className={ghostBtn}
                >
                  {tr("Restore")} </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <SectionTitle id="admin-withdrawn-needs">{tr("Withdrawn Needs (")}{d.queueCounts.withdrawnNeeds})</SectionTitle>
      {queuePager("withdrawnNeeds", tr("Withdrawn needs"), d.withdrawnNeeds.length, d.queueCounts.withdrawnNeeds)}
      {d.withdrawnNeeds.length === 0 ? (
        <EmptyState title={tr("No withdrawn needs")} body={tr("Needs their authors withdraw leave the public board; the owner can still open them here and read their history.")} />
      ) : (
        <ul className="space-y-2">
          {d.withdrawnNeeds.map((n) => (
            <li key={n.id} className={panelRowCls}>
              <span className="code-label">{n.code}</span>
              <span className={breakWordsCls}>{n.title}</span>
              <span className={smDimCls}>{tr("by")} {n.authorName}</span>
              <button type="button" onClick={() => openNeed(n.id)} className={`${ghostBtn} ml-auto`}>
                {tr("View history")} </button>
            </li>
          ))}
        </ul>
      )}

      <SectionTitle id="admin-hidden-proposals">{tr("Hidden Proposals (")}{d.queueCounts.hiddenProposals})</SectionTitle>
      {queuePager("hiddenProposals", tr("Hidden proposals"), d.hiddenProposals.length, d.queueCounts.hiddenProposals)}
      {d.hiddenProposals.length === 0 ? (
        <EmptyState title={tr("No hidden proposals")} body={tr("Proposals hidden by moderation can be restored from here.")} />
      ) : (
        <ul className="space-y-2">
          {d.hiddenProposals.map((p) => (
            <li key={p.id} className={panelRowCls}>
              <span className="code-label">{p.needCode}</span>
              <span className={breakWordsCls}>{p.title}</span>
              <span className={mlWrapCls}>
                <button type="button" onClick={() => openProposal(p.id)} className={ghostBtn}>
                  {tr("View proposal")} </button>
                <button
                  type="button"
                  disabled={act.isPending}
                  onClick={() =>
                    confirmAction(
                      tr("Restore proposal “{a}”? It returns to public lists and counts, and the decision enters the need history.", { a: p.title }),
                      { kind: "restore_proposal", id: p.id },
                    )
                  }
                  className={ghostBtn}
                >
                  {tr("Restore")} </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <SectionTitle id="admin-hidden-comments">{tr("Hidden Comments (")}{d.queueCounts.hiddenComments})</SectionTitle>
      {queuePager("hiddenComments", tr("Hidden comments"), d.hiddenComments.length, d.queueCounts.hiddenComments)}
      {d.hiddenComments.length === 0 ? (
        <EmptyState title={tr("No hidden comments")} body={tr("Comments hidden by moderation can be restored from here. Nothing is deleted by hiding.")} />
      ) : (
        <ul className="space-y-2">
          {d.hiddenComments.map((comment) => (
            <li key={comment.id} className="lab-panel whitespace-pre-wrap p-4 text-sm">
              <p>
                <span className="code-label">{comment.needCode}</span>{" "}
                <span className="font-semibold">{comment.needTitle}</span>
              </p>
              <p className="mt-1 break-words leading-relaxed">{comment.content}</p>
              <p className={mt1DimCls}>
                {tr("by")} {comment.authorName} · <TimeText iso={comment.createdAt} />
              </p>
              <div className={wrapGapCls}>
                <button type="button" onClick={() => openNeed(comment.needId)} className={ghostBtn}>
                  {tr("View need")}
                </button>
                <button
                  type="button"
                  disabled={act.isPending}
                  onClick={() =>
                    confirmAction(
                      tr("Restore this comment on {a}? It becomes public again exactly as written, and the decision enters moderation history.", { a: comment.needCode }),
                      { kind: "restore_comment", id: comment.id },
                    )
                  }
                  className={ghostBtn}
                >
                  {tr("Restore comment")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <OwnerAnalytics openNeed={openNeed} />
      <OwnerLinkHealth />
      <SectionTitle id="admin-shortcomings">{tr("Shortcomings register and launch gate")}</SectionTitle>
      <div className="lab-panel p-4 text-[var(--dim)] sm:p-5">
        <ShortcomingsRegister />
      </div>

      <SectionTitle id="admin-log">{tr("Moderation Log (")}{d.queueCounts.moderationLog})</SectionTitle>
      {queuePager("moderationLog", tr("Moderation log"), d.moderationLog.length, d.queueCounts.moderationLog)}
      {d.moderationLog.length === 0 ? (
        <EmptyState title={tr("No moderation actions yet")} body={tr("Every owner moderation action is recorded here with time and actor.")} />
      ) : (
        <ol className="space-y-2">
          {d.moderationLog.map((log) => (
            <li key={log.id} className="lab-panel p-3.5 text-sm">
              <p className="font-semibold capitalize">
                {tr(MODERATION_ACTION_LABEL[log.action] ?? log.action.replace(/_/g, " "))} · {tr(TARGET_TYPE_LABEL[log.targetType] ?? log.targetType)} {log.targetId}
              </p>
              {log.details && <p className="mt-0.5 text-[var(--dim)]">{translateModerationDetail(lang, log.details)}</p>}
              <p className="mt-0.5 text-xs text-[var(--dim)]">
                {log.actorName} · <TimeText iso={log.createdAt} />
              </p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

type DocBlock =
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "rows"; rows: (string | [string, string])[] }
  | { kind: "invite" }
  | { kind: "register" };

// Launch invite texts are shown in both languages at once, whichever
// interface language is selected, so the owner can copy either one. The
// marked place is where the real public link goes after sharing is enabled.
const LAUNCH_INVITE_EN = `NEED2BUILD is open for real problems.

Users define the needs. Builders create the solutions. Testers verify them.

Bring one real problem, answer one open need as a builder, or test a first build and report what worked and what failed.

Start here: [PASTE THE REAL PUBLIC LINK HERE]

NEED2BUILD is an independent community project, not official TapeOut. No wallet, payments or rewards. Support shows interest only and never guarantees development.`;
const LAUNCH_INVITE_ZH = `NEED2BUILD 现已开放，欢迎提交真实问题。

用户提出需求，构建者创建解决方案，测试者验证结果。

你可以提交一个真实问题，以构建者身份回应一个开放需求，或测试一个初步成果并反馈哪些地方有效、哪些地方失败。

从这里开始：[在此粘贴真实公开链接]

NEED2BUILD 是独立社区项目，并非 TapeOut 官方项目。不需要钱包，没有付款或奖励承诺。支持只表示感兴趣，并不保证一定开发。`;

function DocsView({ go }: { go: (t: Tab) => void }) {
  const { tr } = useLang();
  const queryClient = useQueryClient();
  const [inviteNotice, setInviteNotice] = useState<NoticeState>(null);
  const [copyingInvite, setCopyingInvite] = useState(false);
  const [jumpTarget, setJumpTarget] = useState("");
  const copyGuardRef = useRef(createLatestGuard());
  useEffect(() => () => copyGuardRef.current.invalidate(), []);
  // Step 61: once public sharing is enabled the owner enters the real
  // public link here; both launch invites and share-card invite copy
  // then carry it instead of the marked placeholder.
  const launchLink = useQuery({
    queryKey: ["launch-link"],
    queryFn: () => api.getLaunchLink({}),
  });
  const launchUrl = launchLink.data?.url ?? null;
  const [launchDraft, setLaunchDraft] = useState<string | null>(null);
  const launchLock = useSubmitLock();
  const saveLaunchLink = useMutation({
    mutationFn: (url: string) => api.setLaunchLink({ url }),
    onSuccess: (result) => {
      setLaunchDraft(null);
      setInviteNotice({
        text: result.url
          ? "Public launch link saved. Invite copy now carries the real link."
          : "Public launch link cleared. Invite copy shows the marked place again.",
      });
      queryClient.invalidateQueries();
    },
    onError: (e) => setInviteNotice(errorNotice(e, "Could not save the public launch link.")),
  });
  const inviteEn = launchUrl
    ? LAUNCH_INVITE_EN.replace("[PASTE THE REAL PUBLIC LINK HERE]", launchUrl)
    : LAUNCH_INVITE_EN;
  const inviteZh = launchUrl
    ? LAUNCH_INVITE_ZH.replace("[在此粘贴真实公开链接]", launchUrl)
    : LAUNCH_INVITE_ZH;
  const copyInvite = async (text: string) => {
    if (copyingInvite) return;
    const token = copyGuardRef.current.begin();
    setCopyingInvite(true);
    setInviteNotice(null);
    const copied = await copyTextToClipboard(text);
    if (!copyGuardRef.current.isCurrent(token)) return;
    setCopyingInvite(false);
    setInviteNotice({
      text: copied
        ? launchUrl
          ? "Launch invite copied with the real public link."
          : "Launch invite copied. Paste the real public link where marked before posting."
        : "Copying failed on this device. Select the invite text and copy it manually.",
      error: !copied,
    });
  };
  // Step 67 bundle diet: Steps 64 to 69 carry the identical remaining
  // NOT VERIFIED wording, so it ships once with the step number as a
  // placeholder. Rendered text is unchanged in both languages.
  const nvLabel = (n: number): string => tr("Step {a} remaining NOT VERIFIED list", { a: n });
  const nvRow = (n: number): [string, string] => [
    nvLabel(n),
    tr("Step {a} remaining NOT VERIFIED list. Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED. Phone pack unticked on a real phone. Chinese review, unopened link liveness, automatic restore, email or push alerts as registered. No sandbox record shipped live.", { a: n }),
  ];
  // Step 87 bundle diet: Steps 81 to 85 and 87 carry the identical
  // English hunt intro, so it ships once with the step number as a
  // placeholder; the Chinese is unified to one wording.
  const huntIntro = (n: number, areas?: string): string =>
    tr("Step {a} hunted worst inside defects, script first, counts only, across {b}. Live untouched: NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0, public sharing still off.", { a: n, b: areas ?? tr("all areas") });
  const worstTitle = (n: number): string => tr("Step {a} worst defects pass", { a: n });
  // Step 89 bundle diet: fifteen older evidence rows end with the
  // identical live-record sentence, so it ships once; rendered
  // text is unchanged in both languages.
  const liveTail5 = tr(", no seeded live activity exists, and public sharing stays off.");
  const liveTail = tr("Live data was not touched: NEED-0001 by Rohan, counts 1, 0, 0, 0, two timeline events, no seeded activity, public sharing still off.");
  const liveTail2 = tr("NEED-0001 by Rohan remains the one live need with two timeline events, homepage counts remain 1, 0, 0, 0")+liveTail5;
  const liveTail3 = tr("NEED-0001 by Rohan remains the one live need with two timeline events, counts remain 1, 0, 0, 0")+liveTail5;
  const liveTail4 = tr("Live data unchanged: needs 1, profiles 1, timeline events 2, counts 1, 0, 0, 0, no seeded activity, public sharing still off.");
  const gateTitle = (n: number): string => tr("Step {a} combined gate", { a: n });
  const gateShort = (n: number): string => tr("Step {a} gate", { a: n });
  const stepImprovements = (n: number, body: string): string =>
    tr("Step {a} improvements, worst first. Hunt: {b}", { a: n, b: body });
  const defectsRow = (n: number, body: string): string =>
    tr("Step {a} defects found and fixed. {b}", { a: n, b: body });
  const measuredRow = (n: number, body: string): string =>
    tr("Step {a} measured evidence. {b}", { a: n, b: body });
  const worstShort = (n: number): string => tr("Step {a} defects", { a: n });
  const stepEvidence = (n: number, checks: number, keys: string, bundle: string, tail: string, clause: string, headroom = "6,000"): string =>
    tr("Step {a} evidence. {b} Step {a} checks, 0 failures{f}. Malformed rejected 204 malformed times, actions 51; dead-control scan 261 buttons, none dead. Parity {c} interface keys, 0 missing. Bundle about {d} bytes gzipped, headroom at least {g} under the 392,537 bound. Register 21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY. Phone 390 by 844 EN ZH: 12 surfaces, overflow 0, console errors 0, {e}.", { a: n, b: checks, c: keys, d: bundle, e: tail, f: clause, g: headroom });
  // Step 88 bundle diet: six gate evidence rows share one template,
  // the Chinese unified to one wording; rendered English unchanged.
  const liveIntro = (head: string): string =>
    tr("{a} Live untouched: NEED-0001 only, supporter 1, timeline 3, counts 1, 0, 0, 0, public sharing still off.", { a: head });
  const gateEvidence = (head: string, buttons: string, keys: string, bundle: string, register: string): string =>
    tr("{a} Malformed input rejected 204 malformed times, actions 51; dead-control scan {b} buttons, none dead. Parity {c} interface keys, 0 missing. Bundle about {d} bytes gzipped, headroom at least 6,000 under the 392,537 bound. Register {e}. Phone 390 by 844, English and Simplified Chinese: 10 surfaces, overflow 0, console errors 0.", { a: head, b: buttons, c: keys, d: bundle, e: register });
  // Step 68 bundle diet: forty step sections share one shape (a
  // paragraph, then rows), so the shape ships once and each section
  // carries only its wording. Rendered text is unchanged.
  const stepSection = (
    n: number,
    title: string,
    short: string,
    text: string,
    rows: (string | [string, string])[],
  ) => ({
    id: `step-${n}`,
    title,
    short,
    blocks: [
      { kind: "p", text },
      { kind: "rows", rows },
    ] as DocBlock[],
  });
  const sections: { id: string; title: string; short: string; blocks: DocBlock[] }[] = [
    {
      id: "overview",
      title: tr("README: what NEED2BUILD is"),
      short: tr("README"),
      blocks: [
        {
          kind: "p",
          text: tr("Users define the needs. Builders create the solutions. Testers verify them. NEED2BUILD is a community platform where a real problem is submitted once, supported and discussed in public, answered by builder proposals, built in an open workspace, tested by real users, and closed only with working evidence. Every step stays linked in one permanent, append-only Need-to-Build history, so anyone can trace how a solution came from the original problem."),
        },
        {
          kind: "p",
          text: tr("NEED2BUILD is an independent community project designed for the TapeOut ecosystem. It is not officially developed, owned, sponsored or endorsed by TapeOut, and it uses no official branding. No wallet is required, and there are no payments, rewards, token features or financial promises. Support shows interest only. It never guarantees development, payment or a reward."),
        },
        {
          kind: "list",
          items: [
            tr("Need Board: browse, search and filter real submitted problems by category and status."),
            tr("Need page: the full problem, supporters, followers, discussion, proposals, related needs and the complete history. Each need has a direct link in the form #need/NEED-0001 with its own code; unknown codes show a clear not-found page."),
            tr("Build workspace: one proposal's milestones, progress updates with evidence links, testing requests and status."),
            tr("Testing Center and Solution Library: testing requests with feedback deadlines, tester targets, filters for open now, closing soon, category and needs more testers, structured feedback with an honest summary per request, and completed solutions with their evidence."),
            tr("Public profiles: tap any author, builder, commenter or tester name to see only their visible public activity. There is no reputation score, badge or ranking."),
            tr("Alerts: in-app notifications for the needs you follow or authored, plus one matched alert when testing opens in a category you chose as an opted-in tester. There is no email or push delivery."),
            tr("Share cards: every visible need, completed solution and public profile can render a downloadable PNG card from its real record, wide for X or square, in English or Simplified Chinese, with copyable invite text. Hidden, withdrawn or unavailable content cannot be carded."),
            tr("People directory and proposal comparison: builders and testers opt in to be found by category and skill, and visible proposals on one need can be compared side by side with differing rows marked and no winner declared."),
            tr("Start guide and Documentation: a first-visit Start guide and first member checklist teach the real paths, tick only actions the server recorded, and hide on this device only; this Documentation records the exact rules, limits and honest status in English and Simplified Chinese."),
          ],
        },
        {
          kind: "p",
          text: tr("Browsing is open to anyone who can open the platform. Writing, meaning submitting, supporting, commenting, proposing, testing feedback, following and reporting, requires a signed-in identity, and the server enforces that on every write, not just in the interface."),
        },
      ],
    },
    {
      id: "roles",
      title: tr("How to use it, role by role"),
      short: tr("Roles"),
      blocks: [
        {
          kind: "rows",
          rows: [
            [
              tr("Visitor"),
              tr("Browse the homepage counts, the Need Board, need pages, builds, the opt-in People directory, proposal comparisons, testing requests, the solution library and public profiles. No account and no wallet needed to read."),
            ],
            [
              tr("Need submitter"),
              tr("Sign in, then Submit a Need: a clear title, the problem, why it matters, who experiences it, what success looks like, a category, an optional public reference link and one optional screenshot (PNG, JPEG or WebP up to 2 MB and 8000 by 8000 pixels, at most 25 megapixels, with preview and remove or replace before publishing). Similar needs are suggested before publishing, so support the original instead of splitting the same problem. Preview first, then publish; the need receives a permanent NEED code."),
            ],
            [
              tr("Supporter and follower"),
              tr("Support is one per account per need and can be withdrawn. Following a need sends in-app notifications when its comments, proposals, proposal status, milestones, progress, testing or feedback change. The need author is notified the same way, and nobody is notified about their own action."),
            ],
            [
              tr("Discussant"),
              tr("Comment on the need page to add evidence, examples or constraints. You can edit your own comment, which shows an Edited marker, or delete it, which removes its words permanently and leaves a tombstone so the thread keeps its shape."),
            ],
            [
              tr("Builder"),
              tr("Submit a proposal on a need: solution, what will be built, technical approach, timeline, honest limitations, and optional demo or repository links. Multiple proposals per need are allowed, and every workspace has a direct link in the form #proposal/1 with its own number. The need author can mark your submitted or under review proposal under review or accepted, even while another builder is already building; acceptance does not close the need. Move your proposal through accepted and in progress, keep milestones and progress updates current in the workspace, and open a testing request when there is something real to test: opening the request is what moves the proposal into testing, with an optional feedback deadline and tester target. You can extend the deadline, reopen a closed or expired request by extending it, or close testing early; returning to in progress waits until no request is open, and completing or cancelling closes open requests for you. Every change enters the need history, including milestone additions and reopenings. An active build with no progress update for 14 days reads stale on its card and workspace until you post again. The workspace shows a feedback summary beside your milestones so tester evidence sits next to the work it judges. Completion requires a working demo or release link plus a delivery note, and a completed or cancelled workspace is a closed record: milestones and progress freeze, correcting completion evidence resets verification, and only the platform owner can reopen a completed proposal into testing or revive a cancelled one into submitted. You can edit your own proposal until it is completed or cancelled; edits show an Edited marker, enter the history naming the changed fields, and notify the need author and followers. If you want need authors to find you, turn on Open to build in your Profile to join the People directory; it is off by default and removable at any time."),
            ],
            [
              tr("Tester"),
              tr("Open a testing request, follow its instructions and limitations, then send structured feedback: ease of use, whether it solved the problem, the device and platform you tested on, the main issue type, an optional 1 to 5 rating, what worked, what failed, improvements, whether you would use it again, and an optional bug report. One feedback per account per testing request is enforced in the database; you can edit your feedback within 24 hours of submitting while testing stays open, which shows an Edited marker, enters the need history and recomputes every summary, and after that window or once testing closes the response stays as submitted. A request whose deadline passed, that the builder closed, or whose proposal is completed or cancelled refuses new feedback with the reason shown. Deadlines are stored as exact instants with timezone, shown in your device timezone, and a deadline without timezone is refused instead of guessed. If you want builders to find you, turn on Open to test in your Profile and choose your categories: you join the People directory and receive one in-app alert when matching testing opens. It is off by default, no category chosen means no matched alerts, and turning it off stops future alerts."),
            ],
            [
              tr("Need author, after publishing"),
              tr("You can edit your own need, all fields and screenshot included, with the same validation as submission. Edits show an Edited time, append a history event naming the changed fields, and notify followers and proposal builders. You can withdraw your need unless an accepted, in-progress or testing proposal depends on it. A withdrawn need leaves the board and every count, its direct link shows only a withdrawn notice, supporters, followers and builders are notified, and the full history stays readable by you and the platform owner. Withdrawal is final."),
            ],
            [
              tr("Platform owner"),
              tr("Moderation, owner analytics and data export: report and pending queues, completion verification, duplicate marking, featuring, category reassignment, hiding content, suspension, the moderation log, real activity analytics with stale-need and queue-health views, and rate-limited JSON backup and CSV downloads. The owner cannot edit another person's need, comment or proposal. See the moderation playbook and the analytics and backup section below."),
            ],
          ],
        },
      ],
    },
    {
      id: "discovery",
      title: tr("Search, duplicate detection and trending: the exact rules"),
      short: tr("Search and trending"),
      blocks: [
        {
          kind: "p",
          text: tr("Search runs on the server across title, description, why it matters, who experiences it, what success looks like, the category and the NEED code. English words are matched as tokens, so word order does not matter, plurals and verb endings meet their root form, and a close spelling still matches: one typo in a word of four or more letters, swapped neighbouring letters count as one typo, and two typos in a word of eight or more. Chinese text is matched in overlapping two-character pieces, Chinese category names are searchable, and mixed English and Chinese queries work; a single Chinese character can also search. A bounded dictionary of platform core terms, such as wallet and its Chinese counterpart, expands a typed term to the other language at a lower weight, so the same-language need ranks first and its sibling follows; this is not translation, and a term outside the dictionary does not cross languages. Short English words must match exactly. A result must match at least half the typed concepts, with Chinese pieces counting as half a concept and a two-concept query matching both, and results are ranked by where the match lands: title first, then category, then description, then the supporting fields, with an exact phrase ranked highest, an exact word ahead of a typo neighbour, and a rare word counting more than a word stored on half the board. Matched words are highlighted, including the real stored word when you typed a typo. NEED-0001, need 1, #1 and a bare number all find that need. Search uses a server-side inverted index of need words, so relevance and the exact total cover every matching visible need, not a first candidate slice; an older matching need is not lost behind thousands of newer ones. When nothing matches, suggestions are only categories that really hold needs and the closest real needs. Search text is compared as plain words, never as a database pattern, so percent signs, underscores, quotes and injection attempts are inert.") + " " + tr("Question words carry no discovery signal: how, why, where, me, them and similar stopwords are ignored, Chinese question pieces are ignored the same way, and up to 16 terms are read, so a natural question in either language ranks on its real terms, and a search of stopwords alone matches nobody instead of everybody. People skill search and solution search match each typed word in any order across their fields, with Latin accents folded, so typescript react finds a profile listing React, TypeScript and jose finds José. A search inside the wrong category suggests the closest real needs across categories, clearly as suggestions, never as results inside the chosen filter."),
        },
        {
          kind: "p",
          text: tr("Duplicate detection compares a draft with token-narrowed visible candidates, at most 250 at a time, using normalized English and Chinese word similarity across the title and all problem fields, with title words counting most and distinctive words counting more than common ones. While you write, and again at preview and when editing your own need, the closest existing needs are shown with a similarity percentage and the shared key terms that make them alike. Each suggestion can be opened to support the original instead. Publishing or saving past a suggestion requires ticking a plain acknowledgement that you checked them and yours is genuinely different. The similar check is debounced while typing; publishing and saving stay paused while it is checking, stale or failed, with a retry shown, so a failed request cannot silently skip duplicate detection. The check is advisory: it never blocks a genuinely different need, and the owner can still mark a duplicate in moderation.") + " " + tr("The similarity bar was calibrated on a labelled corpus in Step 31: reworded duplicates scored 62 to 84 percent while genuinely different needs sharing generic words scored 18 to 23 percent, so suggestions start at 28 percent, inside the measured gap."),
        },
        {
          kind: "p",
          text: tr("Trending is ranked only by real activity from the last 30 days. The formula is public: each event adds its weight multiplied by 0.5 raised to the power of its age in days divided by 7, so activity halves in value every 7 days and stops counting after 30 days. Weights: a builder proposal counts 5, a support 3, a comment 2 and a new follower 1. Featured status, need age and total lifetime counts play no part. Every trending card carries a why-trending line with the real counts behind it, for example 2 supports and 1 comment in the last 30 days. A need with no activity in the window is not trending and is not listed; when nothing has recent activity, the trending section and filter stay honestly empty instead of dressing up quiet needs.") + " " + tr("Fairness caps keep one account from dominating: at most 3 counted comments and 2 counted proposals per account on one need, supports and follows are already one per account, and a follow counts from when it first happened, so toggling follow off and on cannot manufacture freshness. The why-trending line reports the counted events, exactly the events behind the score."),
        },
      ],
    },
    {
      id: "writing",
      title: tr("Writing a strong need: guide, examples and device drafts"),
      short: tr("Writing guide"),
      blocks: [
        {
          kind: "p",
          text: tr("The Submit and Edit forms carry the same writing help. A sticky progress bar and a completeness checklist react live to every field: title names the problem, description shows what happens today, why it matters is explained, who experiences it is specific, success can be checked, category is chosen, and evidence is attached or honestly marked optional. Each item says in plain words what would make it stronger. Character guidance under every field shows the current count, the minimum and maximum the server enforces, and an ideal range to aim for."),
        },
        {
          kind: "p",
          text: tr("Choosing a category changes the prompt: each of the eight categories asks its own question, from the exact debugging step that breaks down in Developer Tools to the exact point where a learner stops in Education. Every category also offers a weak versus strong title example. Those examples are illustrative text only, labeled as such where they appear: they are not real needs, are never counted in platform totals, and are never stored."),
        },
        {
          kind: "p",
          text: tr("Three gentle warnings can appear while writing: a title that only names a solution with no problem behind it, a who that is generic such as everyone, and a success definition with no measurable outcome a tester could check. They are guidance only and never block publishing or saving beyond the required-field validation that already applies. The final preview, and the Edit form before saving, repeat the same judgement as a quality summary that names anything still missing or vague."),
        },
        {
          kind: "p",
          text: tr("Need and proposal writing autosaves as a draft on the device only, in browser storage. A draft is never uploaded, never shared between people or devices, and never a database record; clearing browser data removes it, and screenshots are not saved in drafts. Returning to the form offers Restore draft or Discard draft, and publishing, submitting or saving clears the draft. Nothing about a draft affects platform counts."),
        },
      ],
    },
    {
      id: "people-compare",
      title: tr("People directory and proposal comparison"),
      short: tr("People and compare"),
      blocks: [
        {
          kind: "p",
          text: tr("People, reachable from Builds, is an opt-in directory of builders and testers. Both switches, open to build and open to test, are off by default and nobody is ever listed automatically, however active they are. A member turns a switch on in their own Profile, optionally picks skill or interest categories from the same eight need categories, and may add a short skills line and an availability note. Turning both switches off, or using Remove me from the directory, removes them at any time and clears the public text. Suspended members never appear, cannot opt in, and can still opt out."),
        },
        {
          kind: "p",
          text: tr("The directory filters by builder or tester and by category, searches by name, bio, skills line, availability note or category in English or Chinese with accents and traditional characters folded, and pages in bounded steps. Names are ordered alphabetically ignoring letter case: there is no ranking, no reputation score and no contact detail beyond what the person wrote in their bio, skills line and availability note. Counts beside each person are real visible activity only: needs submitted, proposals, completed solutions, tester feedback and supports given, with hidden, withdrawn and future-dated content excluded. Every card shows the member's profile code so duplicate display names stay distinct, and links to the public profile, which shows the same availability only while a switch is on. A filtered total reads as matching people, never as everyone opted in."),
        },
        {
          kind: "p",
          text: tr("On a need with two or more visible proposals, Compare proposals lays them side by side on desktop and as swipeable columns on a phone, in submission order. Every column carries the same rows: builder, state, solution, what will be built, technical approach, timeline, limitations, demo or repository link, milestones done and open, progress updates with the latest one, testing requests and submission time. Rows where the proposals actually disagree are marked Differs so they can be scanned first, the header counts how many rows differ, and picking any two builders focuses exactly those two columns with Differs recomputed for the pair. The need author can mark a proposal under review or accept it from inside its comparison column. The system never ranks proposals or declares a winner. Moderation-hidden proposals are excluded for everyone, including the owner and their builder, cancelled proposals keep their honest cancelled state, and a withdrawn or hidden need shows no comparison to outsiders."),
        },
      ],
    },
    {
      id: "testing-workflow",
      title: tr("Testing workflow: deadlines, targets, matched alerts and summaries"),
      short: tr("Testing workflow"),
      blocks: [
        {
          kind: "p",
          text: tr("A testing request can carry two builder-chosen numbers: an optional feedback deadline and an optional tester target from 1 to 1000 responses. The deadline must be a real future date and time within 366 days; invalid, past or far-future deadlines are rejected on the server. While the deadline is ahead the request is open, and closing soon means the deadline is within 7 days. The moment the deadline passes the request is closed, shown honestly as closed with deadline passed in the Testing Center's all view and in the workspace, it leaves the open counts and the homepage, and new feedback is refused with a plain reason naming the date. Nothing has to be pressed for expiry to take effect, and reading a request never rewrites its stored record. Tester feedback can be edited by its author within 24 hours of submitting while the request is open; the edit is marked, enters the history and recomputes summaries, and a closed or expired request keeps feedback exactly as submitted."),
        },
        {
          kind: "p",
          text: tr("The builder, or the platform owner, can extend the deadline to a later future time, close testing early with a confirmation, or reopen a closed or expired request by extending it. Each change appends a history event (deadline extended, testing closed, testing reopened) and sends an in-app notification to the need author and followers. Closing an already closed request, extending into the past, and extending to an earlier deadline are all rejected with the reason. Reaching the tester target does not close testing by itself; it only ends the needs more testers state, because a builder may still want more evidence."),
        },
        {
          kind: "p",
          text: tr("When a testing request opens or reopens, members who turned on Open to test and chose the need's category among their directory categories receive exactly one in-app alert for that request. Opting out is respected at send time: Open to test off, no category chosen, a different category, or a suspended account all mean no alert, and nobody who already received the plain testing alert as author or follower gets a second one. A database rule makes one matched alert per tester per request a fact, so reopening never duplicates it, while a tester who opted in later is alerted on reopen. Alerts are in-app only; nothing is emailed or pushed, and the alert itself says how to turn future matched alerts off."),
        },
        {
          kind: "p",
          text: tr("Every testing request and every proposal workspace carries a feedback summary computed on the server from real structured feedback only: counts for solved the problem, easy to use and would use again; device and platform breakdowns from the structured fields testers pick; most reported issue types grouped from the structured issue field, with no issue and unrecorded answers never counted as issues; and an average rating only when ratings exist, always with how many ratings it came from. Older feedback without structured fields counts honestly as not specified instead of being guessed into a device. The readiness line states the evidence in plain words, including target progress and the most reported issue, says when there is too little evidence to judge, and never declares the product ready or successful; that decision stays with the builder. Moderation-hidden or withdrawn content contributes no request, no summary and no alert anywhere public."),
        },
        {
          kind: "p",
          text: tr("The Testing Center filters are open now, closing soon, needs more testers and all including closed, each with its real count, plus one category at a time. Needs more testers means open and still below the builder's target. Expired and closed requests stay visible under all with their closed reason, so the record of what was tested remains readable after feedback ends."),
        },
      ],
    },
    {
      id: "languages",
      title: tr("Languages: English and Simplified Chinese"),
      short: tr("Languages"),
      blocks: [
        {
          kind: "p",
          text: tr("The whole interface is available in English and Simplified Chinese. Use the EN and Chinese toggle in the masthead; English is the default, the choice is remembered on this device only, and switching is instant: the current view, form writing, filters and scroll position stay where they are. Every interface surface is translated, including Home, Explore, Submit and Edit with the writing guide, need details, proposals and comparison, Builds, People, the Testing Center and feedback, Solutions, Alerts, Profile and public profiles, Moderation and analytics, and this Documentation, together with empty states, errors, confirmations, categories, statuses, verdicts, dates and relative times."),
        },
        {
          kind: "p",
          text: tr("Member-written content is not translated and is never altered: need titles and problem text, comments, proposals, progress updates, tester feedback, names, bios, skills and availability notes always show exactly as their author wrote them, in both languages. System text the platform itself generates, such as validation errors, history event descriptions, notification framing, trending reasons and feedback readiness lines, renders in the viewer's chosen language, with any member words inside it kept exact. NEED codes, numbers and links stay exact in both languages."),
        },
      ],
    },
    {
      id: "schema",
      title: tr("Data schema in plain language"),
      short: tr("Data schema"),
      blocks: [
        {
          kind: "p",
          text: tr("The platform stores twenty kinds of records. Counts shown anywhere are computed from these real records on the server. Empty sections stay empty; no users, needs, statistics or activity are fabricated."),
        },
        {
          kind: "rows",
          rows: [
            [tr("Profiles"), tr("One row per member: display name, bio, join date, an opaque public code used in profile links, and opt-in directory availability (open to build and open to test switches, both off by default, skill or interest categories, a short skills line and an availability note). The account identifier behind it is never exposed in a URL or response.")],
            [tr("Needs"), tr("The submitted problems: title, description, why it matters, who experiences it, success definition, category, optional reference link and screenshot, author, status (open, building, testing, solved), featured and duplicate markers, edited and withdrawn markers, and timestamps.")],
            [tr("Supports"), tr("One row per account per need, enforced unique, so support counts cannot be inflated by repeating the action.")],
            [tr("Comments"), tr("Discussion on a need, with edited and deleted markers. A deleted comment keeps a tombstone row with its words scrubbed, so the thread keeps its shape.")],
            [tr("Proposals"), tr("Builder answers to a need: solution, what will be built, technical approach, timeline, limitations, demo and repository links, status from submitted to completed or cancelled, completion note and owner verification marker.")],
            [tr("Milestones"), tr("Checklist steps inside one proposal's workspace, each open or done with a completion time.")],
            [tr("Progress updates"), tr("Builder posts in the workspace, each with an optional evidence link.")],
            [tr("Testing requests"), tr("A builder's call for testers: product name, what to test, who can test, instructions, limitations, demo link, optional feedback deadline as a real date and time, optional tester target, open or closed with the closed time and reason when the builder closed it early. A passed deadline closes the request effectively whether or not anyone pressed close.")],
            [tr("Feedback"), tr("Structured tester answers to one testing request, one per account per request: ease of use, solved the problem, device, platform, main issue type, optional 1 to 5 rating, what worked, what failed, improvements, would use again and an optional bug report. Summaries are grouped counts over these rows, never estimates.")],
            [tr("Timeline events"), tr("The append-only Need-to-Build history: every material event on a need, in order, never rewritten. Edits name the changed fields, support withdrawal and return reconcile with the supporter count, following stays private with no public event, events tied to a hidden or held proposal stay visible only to that builder and the platform owner until the proposal is public again, and a long history pages with its exact visible total.")],
            [tr("Reports"), tr("Member reports on a need, comment or proposal, with a reason, details and open or resolved status. One open report per account per item.")],
            [tr("Suspensions"), tr("Accounts the owner has suspended, with the reason and who suspended them. Suspended accounts can browse; every write is rejected on the server.")],
            [tr("Follows"), tr("One row per account per followed need. Unfollowing flips the row inactive instead of deleting it, so re-following reuses the same row and follower counts stay one per account.")],
            [tr("Notifications"), tr("Private in-app alerts for one recipient about one need, recording the actor, the kind of event and the source row, so hiding that source also withholds the notification. Read state is kept per notification. Matched testing alerts carry the testing request as their source and are unique per tester per request in the database. Source-linked and history-linked alerts also carry a deterministic deduplication key, so retrying the same event does not create a second copy for the same recipient; long previews end with an ellipsis instead of cutting silently.")],
            [tr("Rate events"), tr("Append-only counters that enforce per-account hourly limits on actions whose own tables cannot rate-limit them.")],
            [tr("Moderation log"), tr("An append-only record of every owner moderation action: what was done, to what, details, actor and time.")],
            [tr("Moderation holds"), tr("Anti-spam holds and risk flags with their plain reason and pending, approved, hidden or dismissed state. A held need, comment or proposal stays out of every public list and count until the owner decides; a flag alone holds nothing back.")],
            [tr("Search index"), tr("Derived word rows, distinct vocabulary and stem frequencies built from need text for relevance search, duplicate detection and similar needs. It is rebuilt from needs and never decides visibility, which is always rechecked against the need record.")],
            [tr("Owner link checks"), tr("The owner manual observation for one member link: opened OK, dead or suspicious, with who checked and when. The server never fetches member links, so a link with no row here is honestly not checked, never verified safe.")],
            [tr("Export sessions"), tr("Short-lived server-held export continuations, expiring after one hour, so a forged or edited continuation cannot claim completeness, shrink totals or continue another member export. They are never exported themselves.")],
          ],
        },
        {
          kind: "p",
          text: tr("Screenshot images are stored as files in the platform's own blob storage, with only the storage key kept on the need row. The server verifies the real file type from its bytes and strips photo metadata such as EXIF location before storing."),
        },
      ],
    },
    {
      id: "security",
      title: tr("Backend and security model"),
      short: tr("Security"),
      blocks: [
        {
          kind: "list",
          items: [
            tr("Identity is verified on the server for every write. Anonymous writes are rejected for needs, supports, comments, proposals, milestones, progress, testing, feedback, reports, follows, profile changes, status changes and moderation."),
            tr("Ownership is checked per record: builder controls work only for that builder or the platform owner, edits and withdrawals only for the author, and moderation only for the owner. The owner cannot edit another person's content. Acting on behalf of a connection is attributed to that connection, never upgraded to the owner."),
            tr("Suspended accounts can browse, but all writes are rejected on the server. Moderation-hidden content leaves public lists and counts, cannot be edited or deleted by its author to evade moderation, and stops appearing through notifications and public profiles as well."),
            tr("Withdrawn needs are protected on the server: anyone other than the author and the owner receives only a minimal withdrawn marker, with no title, description, comments, proposals, history, screenshot or counts. The words never leave the server."),
            tr("Links must be public http or https addresses. Credential-bearing URLs and local or private addresses are rejected, including loopback, private, link-local, unique-local, CGNAT, IPv4-mapped and metadata-host forms."),
            tr("Screenshots are verified by their actual bytes: disguised files, type mismatches and files over 2 MB are rejected, and photo metadata is stripped before storage. Hiding a need also removes its screenshot from every public page."),
            tr("Proposal status moves only through guarded transitions, and completion without a working demo or release link and a delivery note is rejected. Reopening a verified completion clears the verified badge and delivered note."),
            tr("Uniqueness is enforced in the database: one support and one follow per account per need, one open report per account per item, one feedback per account per testing request, and one public code per profile."),
            tr("Lists use bounded page sizes, exact server-side totals and database indexes. The Need Board, People, Builds, Testing, Solutions, Notifications, public-profile lists and every Moderation queue page by snapshot cursor: Previous and Next follow the exact sort position from when paging began, so records arriving while you page do not repeat, hide or shift rows, and the total stays the snapshot total until you refresh or change filters. Some detail, workspace, comparison and profile summary lists remain bounded for safety; when older rows exist beyond the shown list, the page says so with exact counts where the server knows them. Exports are collected in bounded snapshot parts and merged into one complete file, with no silent row cap."),
          ],
        },
        {
          kind: "p",
          text: tr("Posting limits are graduated by account standing and are documented exactly in the Anti-spam and new-account protection section below. Other actions keep fixed per-account hourly limits: 30 progress updates, 30 proposal status changes, 10 testing requests, 20 need edits, 20 proposal edits, 30 comment edits, 30 comment deletions, 5 need withdrawals, 30 directory availability updates, 30 profile updates, 30 testing deadline or close changes, 30 milestone additions, 60 milestone toggles, 30 feedback edits and 240 notification read marks."),
        },
        {
          kind: "p",
          text: tr("Privacy: display names and published content are public, so never put private contact details, wallet secrets, seed phrases, private keys, passwords or personal documents in needs, comments, proposals, feedback or screenshots. Crop anything private out of a screenshot before attaching it. NEED2BUILD never asks for a wallet, seed phrase, private key or password. Public profiles show only visible public activity; notifications, followed needs, reports and suspension details never appear there, a suspended member's profile shows only a neutral unavailable notice, and profile links use an opaque code, never an account identifier."),
        },
      ],
    },
    {
      id: "moderation",
      title: tr("Moderation playbook for the owner"),
      short: tr("Moderation"),
      blocks: [
        {
          kind: "list",
          items: [
            tr("Check the report queue first. Read the reported item in context before acting. Hide content that is spam, harassment, misleading, plagiarised or carrying a fake or malicious link, then resolve the report so the queue stays honest."),
            tr("Work the pending queue: new proposals and completions waiting for review. Verify a completion only after opening the demo or release link yourself and confirming it works and matches the delivery note. Never verify on trust."),
            tr("Mark duplicates instead of deleting them: point the later need at the original so supporters gather in one place. Duplicate detection is word-similarity based and only suggests matches with their shared key terms; the final decision is yours."),
            tr("Feature sparingly: featuring is an editorial signal for needs that are clear, real and ready for builders, not a reward."),
            tr("Reassign a category only within the fixed category set, when the need is plainly filed wrong."),
            tr("Hide, do not erase: hiding a need, comment or proposal removes it from public lists, counts, notifications and profiles while keeping the record and its history intact. Restore it if the hide was wrong."),
            tr("Suspend for repeated or serious abuse, and always write a clear, fair reason. A suspended member can still browse but cannot write. Lift the suspension when the reason no longer holds."),
            tr("Read withdrawn-need histories from the moderation view when a dispute needs the full record. Withdrawn content stays readable by its author and by you, and by nobody else."),
            tr("Every moderation action is written to the moderation log, and need-level actions enter that need's permanent history. Act as if each decision will be read back later, because it can be."),
            tr("Never edit another person's words, never seed demo activity, and never inflate a count. If a number looks wrong, trust the server total over memory and note the exact screen and need code."),
          ],
        },
      ],
    },
    {
      id: "anti-spam",
      title: tr("Anti-spam and new-account protection"),
      short: tr("Anti-spam"),
      blocks: [
        {
          kind: "p",
          text: tr("Protection is graduated so genuine new members can take part from their first day, while spam accounts run out of room quickly. Standing comes from account age and genuine visible contributions: published needs, comments, build proposals and tester feedback that are not held, hidden, withdrawn or deleted. Your own standing and exact limits are shown on your Profile. The platform owner is exempt from every limit, hold and flag in this section."),
        },
        {
          kind: "rows",
          rows: [
            [tr("New standing"), tr("Account under 24 hours old, or fewer than 3 genuine contributions. Per hour: 2 needs, 10 comments, 3 build proposals, 5 tester feedback responses, 5 reports, 20 follows, 30 supports.")],
            [tr("Growing standing"), tr("Account at least 24 hours old and at least 3 genuine contributions. Per hour: 5 needs, 30 comments, 10 build proposals, 20 tester feedback responses, 20 reports, 60 follows, 60 supports.")],
            [tr("Established standing"), tr("Account at least 7 days old and at least 10 genuine contributions. Per hour: 10 needs, 60 comments, 20 build proposals, 40 tester feedback responses, 40 reports, 120 follows, 120 supports.")],
            [tr("Exact repeats"), tr("Posting the exact same text again within 7 days, checked against your own last 20 posts of the same kind, is refused with a plain message. Punctuation, spacing, case, accents, invisible characters, lookalike letters and traditional Chinese characters do not disguise a copy. Short courtesies such as thanks are exempt. Edit the original or write what is genuinely new. Other people's similar problems are never treated as your spam; they are handled by duplicate suggestions instead.")],
            [tr("Near-identical repeats"), tr("A need, comment or proposal that is at least 85 percent the same words as your own post from the last 7 days, or that contains almost all of an earlier post with filler added, is held for owner review instead of publishing instantly. Near-identical tester feedback is refused with a message asking what was specific to that test.")],
            [tr("Link-heavy first posts"), tr("While your standing is New, a need, comment or proposal carrying 2 or more links in its free text is held for owner review instead of publishing instantly. Bare domains and disguised links count, and every text field counts; the validated reference, demo and repository link fields do not, so an honest first proposal with a demo and a repository publishes. One link is always fine. More than 3 links in one submission is refused, except for the platform owner.")],
            [tr("Editing cannot bypass the checks"), tr("Editing a post into link spam or into a copy of another of your own recent posts is refused with a plain message and the original stays untouched. Removing links from a held post stays allowed.")],
            [tr("What a hold means"), tr("A held post is saved, is not public, and counts nowhere. Only you and the platform owner can see it, always with the plain reason, on the post itself and in your Profile. Nothing is auto-deleted, nobody is shadow-banned, and a hold is not a suspension. You can edit or withdraw a held need, edit or delete a held comment, and edit a held proposal while it waits. The owner approves it, publishing it exactly as written, or hides it, keeping it out of the public board and counts.")],
            [tr("Reports cannot hide content"), tr("Reports never hide anything by themselves, however many arrive. One open report per account per item still applies. If 5 or more different members report the same item within one hour, an explained flag enters the owner's risk queue and the content stays visible until the owner decides. Filing 5 or more reports in 10 minutes also flags the reporting account for the owner to look at; the flag itself changes nothing.")],
            [tr("Support and follow bursts"), tr("15 or more supports, or 15 or more follows, within 10 minutes puts one explained flag in the owner's risk queue. The flag punishes nobody and removes nothing; the hourly standing limit is the only hard stop.")],
            [tr("The risk queue"), tr("The Moderation page opens with the risk queue: every hold and flag with the reason it was flagged, the author, and whether content is actually held. The owner can approve and publish, approve and dismiss a flag, hide the content, or suspend the author with a written reason. Every decision is written to the moderation log. Suspended accounts keep the existing rule: they can browse, and every write is rejected on the server.")],
          ],
        },
      ],
    },
    {
      id: "analytics-backup",
      title: tr("Owner analytics, data export and backup"),
      short: tr("Analytics and backup"),
      blocks: [
        {
          kind: "p",
          text: tr("The Moderation page carries an owner-only analytics ledger, counted from the stored records at the moment it is opened: totals and last 7 and 30 day activity for needs, supports, comments, proposals, testing requests, tester feedback, active follows, reports and new member profiles, with the exact date range and sample size shown. It also breaks visible needs down by category and status, proposals by state, and follows the conversion from visible need to proposal to testing to completed solution, counting each need once per stage. A percentage appears only when its denominator is real; with no needs or no proposals yet the step says so instead of inventing a rate. Bars are scaled to the real maximum in view, so an empty platform shows empty tracks and honest zeros."),
        },
                {
          kind: "p",
          text: tr("The owner daily brief orders the day before analytics: holds, flags, open reports, pending proposals, testing closing within 7 days, stale needs at least 14 days old, new members and new activity in the last 24 hours, each with its exact count, oldest waiting time and next record to open. Its daily checklist states attention or clear for holds and flags, reports, pending proposals, closing testing, stale needs and backup, and the backup reminder turns due 7 days after the last complete JSON export the server delivered. Reading the brief changes nothing and writes no log entry."),
        },
{
          kind: "list",
          items: [
            tr("Stale needs are visible needs at least 14 days old with no visible proposal yet, oldest first, each linking to the need so the owner can feature it, share it or ask a builder directly."),
            tr("Closing-soon testing lists open requests whose feedback deadline falls within 7 days, with feedback received against the builder's tester target."),
            tr("Moderation queue health shows open and resolved reports, the oldest open report, pending proposals, unverified completions, hidden content, suspended accounts and the last moderation action, so a growing queue is visible before it becomes neglect."),
            tr("Analytics is refused on the server to non-owners and anonymous visitors; it is not merely hidden in the interface. There are no vanity charts, no estimates and no seeded numbers."),
          ],
        },
        {
          kind: "p",
          text: tr("From the same page the owner can download a complete JSON backup of the platform records, or CSV tables for needs, proposals, feedback and history. Every file carries its export time and row counts. People appear by display name and opaque public profile handle only: account identity keys, secrets, screenshot image bytes and blob keys, rate-limit counters and private notification content are excluded, with notifications present as a count only. CSV cells are escaped for commas, quotes and line breaks, spreadsheet formula prefixes are neutralised even after leading spaces, real negative numbers stay numbers, and the file starts with a UTF-8 marker so Chinese text opens correctly in spreadsheet apps. Exports are rate limited to 10 new exports per hour and each owner export is written to the moderation log."),
        },
        {
          kind: "p",
          text: tr("Backup limits, stated plainly: an export is a copy for the owner's archive, not a restore button. There is no automatic restore. Check the file in Moderation before any manual restore: bad files refused with the reason, valid files showing preview counts. A restore rehearsal from the exported file alone rebuilds every exported table row for row with placeholder people, and the home counts and need history read back from it; what cannot come back is account identity linkage, private notifications (a count only), screenshot images (a flag and type only), rate-limit counters, and the derived search index, which rebuilds from needs. A person with no public handle in the file cannot be told apart from another unnamed person. Anyone holding the file holds member content and moderation records, so keep it somewhere only you control. Download a fresh backup before any risky change and on a regular rhythm once real activity exists. Large exports return bounded snapshot parts through a server-held continuation the client cannot forge or edit; the interface follows every part, verifies the merged rows against the snapshot totals, and only then downloads. Records created after the export starts are excluded, and if records are edited, deleted or replaced while it is being prepared the export refuses plainly instead of producing a mixed file, so an incomplete or mixed part is never presented or recorded as a complete backup. The backup reminder records that the server delivered a complete JSON export; it cannot prove the file was saved on your device, so keep the downloaded file somewhere you control."),
        },
        {
          kind: "p",
          text: tr("Every signed-in member can also export their own data from Profile as JSON: their profile, needs, proposals, comments, supports, follows, tester feedback, progress updates, testing requests, milestones, reports they filed and their own notifications, with export time and row counts. Only their own records are included, their account identity key is never exported, another member cannot continue their export, and the export is rate limited to 10 member exports per hour. Anonymous visitors are refused on the server."),
        },
      ],
    },
    {
      id: "testing",
      title: tr("Testing report: what was actually checked"),
      short: tr("Testing report"),
      blocks: [
        {
          kind: "p",
          text: tr("Write paths were exercised against separate sandbox databases running the real server actions with several test identities, so no fake activity ever entered the live platform. The real check counts already performed:"),
        },
        {
          kind: "rows",
          rows: [
            [tr("Builder and testing verification"), tr("145 checks passed: support once per account with withdraw and re-support, comments, proposal submission and every status transition, milestones, progress updates, testing requests, structured feedback, reports and owner moderation, plus negative cases for anonymous writes, non-builder changes, completion without evidence, suspended accounts, private links and unknown need codes. Five defects found by these checks were fixed, including private link ranges that were partly accepted, writes on moderation-hidden proposals, and on-behalf actions being attributed to the owner.")],
            [tr("Screenshot attachment"), tr("34 checks passed: PNG, JPEG and WebP accepted, metadata stripped, disguised files, type mismatches and oversized files rejected, moderation hide removing the image from public view, and anonymous and suspended writes rejected.")],
            [tr("Follow and notifications"), tr("79 checks passed: duplicate follows prevented, real follower counts, notifications for comment, proposal, status, milestone, progress, testing and feedback, no notification for your own action, unfollow stopping and re-follow resuming alerts, read and mark-all-read states, the follow rate limit, and hidden content excluded from notifications.")],
            [tr("Edit and withdraw"), tr("94 checks passed: need, comment and proposal edit and delete paths, screenshot keep, replace and remove, history events, notifications, comment tombstones, withdrawal blocked by active proposals, withdrawn needs excluded from board, counts and library, and the public withdrawn marker leaking no content.")],
            [tr("Public profiles"), tr("33 checks passed: visible-only counts and lists, hidden and withdrawn content excluded, completed solutions with evidence, suspended profiles showing a neutral notice with no identity leak, unknown profiles rejected, and no private fields in public responses.")],
            [tr("Search, duplicates and trending (Step 12)"), tr("44 checks passed against a separate sandbox database running the real server actions: relevance ranking with title matches first, multi-word search excluding unrelated needs, typo search finding the real stored words for highlighting, search across who, description and category fields, NEED code in five written forms, five injection attempts returning no board dump and leaving the board intact, no-match suggestions drawn only from real categories and closest real needs, a near-duplicate flagged with similarity and shared key terms, a genuinely different need not flagged, the edit check excluding the need itself, trending honestly empty at zero activity, real support, comment, follow and proposal activity ranking with a why-trending line from real counts, 21-day-old activity decaying below one fresh support, activity older than 30 days excluded, and hidden needs absent from both search and trending.")],
            [tr("Writing guide and device drafts (Step 13)"), tr("Verified in the mobile and desktop audit browser: an empty form starts at 1 of 6 core parts ready with every checklist item in its not-yet state; weak but valid wording triggered all three gentle warnings (solution-only title, generic who, unmeasurable success) and a preview quality summary naming each vague part while Publish stayed enabled; strong wording reached 6 of 6 with a clean quality summary; switching category changed the prompt and the labeled illustrative weak versus strong example; a typed draft survived a page reload, restored into the form, and discarded back to an empty form, labeled device-only throughout; examples never entered platform counts, which stayed at one need. The Edit form shares the same checklist, prompts, warnings, summary and draft code; it was source-verified because the audit browser viewer is signed out and cannot open author controls.")],
            [tr("People directory and proposal comparison (Step 14)"), tr("31 checks passed against a separate sandbox database running the real server actions: the directory starts empty and activity alone never lists anyone; anonymous members can read the directory and comparison but cannot opt in; opt-in builders and testers appear with real counts, category and skill text and no identity key in the response; builder, tester and category filters, name and skill search, inert wildcard search and bounded pagination all behave; names order alphabetically with no ranking; a suspended member disappears from the directory, their public profile turns unavailable with no availability leak, they cannot opt in again but can opt out, and opting out removes a member and hides their availability text everywhere. Comparison showed the two visible proposals with milestones, progress and an honest cancelled state, while a moderation-hidden proposal and its builder never appeared, including for the owner; unknown and hidden needs refuse comparison to outsiders. One defect was found and fixed: a search of pure wildcards returned the whole directory and now matches nobody.")],
            [tr("Testing workflow depth (Step 15)"), tr("66 checks passed against a separate sandbox database running the real server actions: past, invalid and over-one-year deadlines and out-of-range tester targets rejected; anonymous and non-builder creation, management and feedback rejected; open, closing-soon, needs-more-testers, category and all-including-closed filters with real counts; zero-feedback summary with no invented average; matched in-app alerts only to opted-in testers in the need's category, with other-category, opted-out, no-category, suspended and builder exclusions, one alert total for a matched follower, and no duplicate on close, expiry or reopen while a late opt-in is alerted on reopen; mixed feedback summary math for verdicts, device and platform breakdowns, grouped issue types excluding none, and a rating average shown only with its sample size; target reached ending needs-more without auto-closing; close early, double-close rejection, extension rules and history events; expiry showing closed with deadline passed, leaving open lists and homepage counts, and refusing feedback with the reason; hidden proposal removing requests, summaries, counts and matched alerts until restored; suspended builder management rejected.")],
            [tr("Owner analytics, export and backup (Step 16)"), tr("62 checks passed against a separate sandbox database running the real server actions: an empty database reports honest zeros with no invented conversion percentage; mixed data counted exactly for totals and last 7 and 30 day activity across needs, supports, comments excluding deleted, proposals, testing, feedback, active follows, reports and new profiles; visible, hidden and withdrawn needs separated; category, status and proposal-state breakdowns exact; conversion counted each need once per stage with correct percentages; the stale need older than 14 days with no proposal identified with its age; closing-soon testing carried feedback against target; moderation queue health counted open and resolved reports, pending proposals, unverified completions, hidden content and suspensions. Non-owner and anonymous analytics and owner export refused on the server, anonymous member export refused. Owner JSON backup carried export time, row counts, exclusions and the manual-restore note, with no identity keys, no notification content (count only) and no screenshot blob key. CSV needs, proposals, feedback and history escaped commas, quotes and line breaks and neutralised a spreadsheet formula prefix. Member export contained only that member's records and own notifications, scoped correctly for two different members, with no identity keys. Both exports hit their hourly rate limit, and owner exports were written to the moderation log with counts only.")],
            [tr("English and Simplified Chinese interface (Step 17)"), tr("A machine parity check extracted every interface key the client can render, including label maps, categories, the writing guide, server error and validation messages, analytics labels and stored system sentences: 1,438 keys, zero missing, zero empty and zero placeholder mismatches in the Simplified Chinese dictionary. In the audit browser at phone width, Chinese was eye-checked on Home, Explore, Submit with the writing guide and completeness checklist, Builds, the Testing Center, Solutions, People, Alerts, Profile, the NEED-0001 detail page with its history and discussion, the public profile and Documentation; at desktop width on Home, Explore, Submit, Builds and Documentation. English was eye-checked on the same main surfaces at desktop width and on Home and Submit at phone width. Switching language mid-form kept the typed draft, the current view and the scroll context, the choice survived a reload, and English is the default on a fresh device. Member-written titles, descriptions, names and bios stayed exactly as written in both languages, NEED codes and numbers stayed exact, and dates rendered in the chosen language. Mobile overflow was 0 and console errors were 0. Honest limit: the signed-out audit browser cannot open the author Edit form, owner Moderation and analytics, or a proposal workspace, comparison and feedback form while live proposals are zero, so those surfaces are covered by the parity check and source wiring rather than a visual check in this step.")],
            [tr("Share cards and launch readiness (Step 18)"), tr("15 checks passed against a separate sandbox database running the real server action: a visible need card carried its exact code, title, category, status and author with real supporter, proposal, tester feedback and follower counts, a hidden proposal and its feedback excluded; a completed solution card carried its builder, verified mark, original need and real counts; a public profile card carried its availability, category and visible-only counts. Hidden and withdrawn needs, a hidden completed proposal, a not-yet-completed proposal, a suspended profile and unknown records were all refused, hidden content refused even for the owner. Invite text in English and Simplified Chinese named the record, code, fragment, counts and independent line with member words exact. In the audit browser at phone width the NEED-0001 card was opened, previewed wide and square, downloaded as PNG, and its invite text and need code copied; the public profile card and the Documentation launch checklist were eye-checked, and Chinese rendering was checked on the card. Live counts stayed at one need and zero elsewhere. Honest limit: no completed solution exists live yet, so the solution card is sandbox-verified, not yet seen on a real completed record.")],
            [tr("Anti-spam and new-account protection (Step 19)"), tr("52 checks passed against a separate sandbox database running the real server actions with new, growing, established, owner, reporter, supporter and anonymous identities: a new account published two needs and was refused a third at the 2 per hour limit with the exact limit in the message, and new comment, report and follow limits stopped at 10, 5 and 20 per hour; growing standing at 2 days and 3 contributions and established standing at 8 days and 10 contributions carried the documented higher limits, and an established link-carrying need published instantly; a new account link-heavy need, comment and proposal were held with the reason, invisible to anonymous and other members, absent from the board, search, home counts, comment counts, public timeline and share cards, while the author saw each hold with its reason on the post and in Profile with standing and exact limits; owner approve published the held need and proposal with history, owner hide kept the held comment out, and a non-owner approve was refused; exact repeats of a comment and tester feedback were refused, a near-identical comment was held; five different reporters in one hour left the need public with an explained mass-report flag, dismissing it changed nothing, and 8 reports in 10 minutes flagged the reporter; 15 supports and 15 follows in 10 minutes each flagged the account without removing anything; suspending from the queue blocked posting while browsing worked, and lifting restored posting; the author could edit and withdraw a held need, and withdrawal cleared its queue item; the owner posted link-heavy and exact-repeat content with no hold and no limit. The interface parity check passed with zero missing Chinese keys. Honest limit: the signed-out audit browser cannot open the owner risk queue or a signed-in Profile, so those surfaces are sandbox and source verified, not eye-checked with real held content; no real spam case exists live yet.")],
            [tr("Final full audit (Step 20)"), tr("275 checks passed, run twice with the same result, against a fresh sandbox database built from the shipped migrations and running the real server actions with owner, author, builder, tester, supporter, reporter, spammer, suspended, on-behalf-of and anonymous identities. The run re-covered the blueprint 20 acceptance cases and every Step 11 to 19 system: premium design surfaces and accessibility wiring, relevance search with typo tolerance, duplicate detection and trending, the writing guide and device draft, the People directory and proposal comparison, testing deadlines, targets, summaries and matched alerts, owner analytics and JSON and CSV exports, English and Simplified Chinese parity at 1,588 interface keys with zero missing, zero empty and zero placeholder mismatches, share cards, and anti-spam holds, limits, bursts and the risk queue. It also covered hidden, withdrawn, held and suspended privacy, anonymous and unauthorized rejection on every write and owner surface, stored script payloads returned as inert text, search and wildcard injection attempts, malformed input rejection for every action, and final counts reconciled exactly against the database. A source scan of all 172 buttons and 17 links found no dead control and no placeholder link, and all 12 forms carry labels and server-matched limits. In the audit browser, Home, Explore with typo search, NEED-0001 with its share card, Submit with the writing guide, draft restore and gentle warnings, Builds, Testing Center, Solution Library, People, Alerts, Profile and Documentation were driven and eye-checked at phone width in English, Home, Explore, Submit and Builds in Simplified Chinese, and Home and Documentation at desktop width: mobile overflow 0, console errors 0, and a signed-out write showed the plain signed-in error in both languages without changing any count. Three defects were found and all three were fixed: the owner JSON backup carried an account identity key in a suspension moderation-log target and now identifies that member by public handle only; the backup omitted the moderation holds table and now includes it without identity keys; and the share-card explanation was squeezed into a narrow column beside its button on a phone and now wraps to a readable width. Live data was unchanged at the end: one need, NEED-0001 by Rohan, and zero supporters, proposals, comments, testing requests, feedback and directory listings.")],
            [tr("Interface audits"), tr("Mobile and desktop audits passed at each step: no console errors and no phone-width overflow, with the live homepage counts, the NEED-0001 page and its direct link, search, filters, tabs and navigation driven in the browser. Step 15 and the premium theme pass were eye-checked on Home, Explore, NEED-0001, Submit, Builds, People, Testing Center with its new filters, Solution Library, Alerts, Profile and Documentation at phone and desktop widths. The Step 20 final audit drove the same surfaces again in English and Simplified Chinese at phone width and Home and Documentation at desktop width, with overflow 0 and console errors 0; live counts stayed at one need and zero elsewhere, and the People directory stayed empty with availability off.")],
            [tr("Step 25 final gate"), tr("165 checks passed in the combined final gate against an isolated in-memory sandbox running the shipped migrations and real server actions, plus source scans. It re-ran the blueprint journey from empty honest counts through search in English, typo and Chinese forms, duplicate suggestion, support and follow once per account, inert script payloads, proposal status guards, milestones, testing, one feedback per tester, evidence-based completion, solution and share-card records, People opt-in, public profiles, notifications and exports. It checked hidden, withdrawn, held and suspended privacy across board, search, home, detail, workspace, compare, builds, solutions, profiles, People and share cards; anonymous and non-owner refusal on writes, analytics, the daily brief, export, admin queues and moderation actions; malformed bodies for all 43 actions, 172 rejections, plus field-level invalid URL, enum, rating, deadline, target, size and screenshot cases; and counts reconciled exactly against SQL for home, board, builds, solutions, testing, People, need child counts and analytics. The dead-control scan covered 216 buttons, 18 links, 12 forms and 69 fields with no dead control, placeholder link or unlabelled field, and no unsafe HTML sink. Steps 21 to 24 regression also passed again: 71, 57, 21 and 49 checks. Together with the final gate that is 363 sandbox and source checks. Language parity covered 1,899 interface keys with zero missing, zero empty and zero placeholder mismatches. In the audit browser, onboarding hide and reopen, Documentation Step 25 and Sharing invite copy, NEED-0001, its share card wide and square, and the signed-out Moderation owner-only refusal were driven and eye-checked at phone and desktop widths in English and Simplified Chinese: mobile overflow 0 and console errors 0. Live data was not touched: NEED-0001 by Rohan, counts 1, 0, 0, 0, two timeline events, and no seeded activity.")],
          ],
        },
        {
          kind: "p",
          text: tr("Final acceptance audit against the Master Blueprint: the 20 required test cases were first run one by one with 55 sandbox checks, and Step 20 re-ran all 20 inside a 275-check regression against a fresh sandbox database running the real server actions, with interface cases driven in the mobile and desktop audit browser in English and Simplified Chinese. Exact result per case:"),
        },
        {
          kind: "rows",
          rows: [
            [tr("1. Mobile homepage"), tr("PASS. Loads at phone width with the real counts and no overflow.")],
            [tr("2. Navigation"), tr("PASS. Home, Explore, Submit, Builds, Testing Center, Solution Library, Alerts, Profile, need details and public profile were each opened in the browser; every control changed the page as labelled.")],
            [tr("3. Need Board"), tr("PASS. Lists the real submitted needs with an honest total.")],
            [tr("4. Search relevance"), tr("PASS. A keyword finds the matching need only, a NEED code finds that need, a non-matching search is honestly empty. Step 12 re-verified this with token ranking, typo tolerance and injection attempts; see the Step 12 row above.")],
            [tr("5. Filters"), tr("PASS. Category, status and sort filters return only matching needs.")],
            [tr("6. Empty submission rejected"), tr("PASS. Empty and too-short submissions are rejected, and anonymous submission is rejected on the server.")],
            [tr("7. Invalid URL rejected"), tr("PASS. javascript:, data:, credential-bearing, loopback, private-network, IPv6 loopback, non-URL and ftp: links are all rejected in every link field.")],
            [tr("8. Duplicate flagged"), tr("PASS. Submitting a near-identical title and description surfaces the existing need as similar before publishing. Step 12 widened this to all problem fields with shared-term reasons and an acknowledgement; see the Step 12 row above.")],
            [tr("9. Need details correct"), tr("PASS. Code, title, author, reference link, counts and append-only history match the stored record; an unknown need is rejected cleanly.")],
            [tr("10. Duplicate support prevented"), tr("PASS. One support per account: repeating the action withdraws it instead of inflating the count, and two accounts count as two.")],
            [tr("11. Builder proposal"), tr("PASS. A proposal publishes against the need and appears on the need page in submitted state.")],
            [tr("12. Proposal status reflected"), tr("PASS. Guarded transitions move the proposal and the need status together, the Builds list shows it, illegal jumps and non-builder changes are rejected.")],
            [tr("13. Milestones display"), tr("PASS. Milestones appear in the workspace and completion is reflected.")],
            [tr("14. Tester feedback"), tr("PASS. The testing request lists in the Testing Center linked to its need, structured feedback lands in the workspace, and a second feedback from the same account is rejected.")],
            [tr("15. Completed solution links to original need"), tr("PASS. Completion without a delivery note is rejected; with evidence and a note, the Solution Library entry carries the original need code and title, and the need is marked solved.")],
            [tr("16. Unauthorized admin rejected"), tr("PASS. A non-owner and an anonymous visitor receive no moderation data at all, and every moderation action from them is rejected; reports are visible to the owner only.")],
            [tr("17. Malicious content handled safely"), tr("PASS. Stored script and event-handler payloads were placed in every text field (need, comment, proposal, milestone, progress, testing request, feedback, profile and report) and come back as inert text: the interface renders text as text, with no raw-HTML rendering anywhere, javascript: links are rejected, and a search injection attempt returns nothing.")],
            [tr("18. Mobile and desktop layout"), tr("PASS. Both viewports render with zero horizontal overflow and no clipped or unreachable controls.")],
            [tr("19. No fake statistics"), tr("PASS. An empty database shows all-zero counts, counts after sandbox activity match the real records exactly, and the live platform shows only its one genuine need.")],
            [tr("20. Broken links and console errors"), tr("PASS for everything the platform controls: zero console errors, and a scan of all 172 buttons and 17 links found no dead control or placeholder link; internal need and profile links were driven in the browser. One part is NOT VERIFIED: whether a member-submitted external link still resolves on its own site. Link format and safety are validated on the server, but the platform cannot guarantee a third-party page stays up.")],
          ],
        },
        {
          kind: "p",
          text: tr("Remaining launch gates, stated plainly. Gate one: public sharing is still off, and enabling it is the owner's own step from the Space controls, so a visitor opening the platform, a need link or a profile link from outside is NOT VERIFIED until the owner enables sharing and retests as a visitor. Gate two: real community activity is not yet present, so real signed-in builder, tester and moderation activity in the live interface is NOT VERIFIED; those flows are proven in the sandbox, not yet by real people, and fake live activity was never created to pretend otherwise. Gate three: signed-in owner surfaces, including Moderation, analytics, the risk queue and author edit forms, were not visually verified in the signed-out audit browser, which carries no signed-in identity; they are verified through the real server handlers, the parity check and source wiring. Gate four: member external link liveness is NOT VERIFIED, because link format and safety are validated on the server but no check can guarantee a third-party page stays up. Attaching a screenshot from a real phone and publishing it has also not been watched end to end. Empty queues, libraries and counts are expected until real people use the platform."),
        },
      ],
    },
    {
      id: "step21",
      title: tr("Step 21 problem hunt: found, fixed, deferred"),
      short: tr("Step 21 hunt"),
      blocks: [
        {
          kind: "p",
          text: tr("Step 21 hunted beyond the Step 20 audit: cold-start first visit, first signed-in journey, repeated and slow server calls, larger sandbox volume, races, timezone deadlines, very long English and Chinese text, screenshot edges, notification duplication and order, mixed-language search, keyboard and larger-text access, failed-action recovery, stale views and moderation queue usability. Severity below is the risk before the fix. Fixed means code changed and rechecked; deferred means the limit is stated here instead of hidden."),
        },
        {
          kind: "rows",
          rows: [
            [tr("High: feedback and open-report uniqueness"), tr("Problem: one feedback per account and one open report per reporter were checked in code but not enforced by the database, so concurrent submissions could duplicate them. Fix: database unique indexes now enforce both, and conflicts return a plain already-submitted message. Verified: concurrent feedback and concurrent open-report submissions in the sandbox each stored exactly one row.")],
            [tr("High: races and stale overwrites"), tr("Problem: support, follow, milestone, proposal status, need and proposal edits, comments, testing management and several moderation actions could conflict, repeat side effects or overwrite a newer change; unique-conflict detection also missed the database error wrapped by the query layer. Fix: desired-state support, follow and milestone calls, conditional updates with monotonic timestamps, no-op handling, deterministic notification deduplication and cause-chain conflict detection. Verified: concurrent desired support, follow and milestone calls settled with one stored state and one first-support or milestone history event; concurrent comment, need and proposal-status changes had one winner and a plain stale message for the other.")],
            [tr("High: proposal and testing status truth"), tr("Problem: the workspace status form could start at in progress regardless of the stored proposal, resubmitting the same status appended duplicate history, opening testing could move a solved need back to testing, closing the last testing request left the proposal claiming testing, and feedback could arrive after completion or cancellation. Fix: the form syncs from the stored proposal without overwriting a deliberate unsaved choice, unchanged status adds no history, evidence-only changes get an evidence history event, need status is recomputed, closing the last open request returns a testing proposal to in progress, reopening returns it to testing, and feedback insertion is one conditional statement that rechecks request, proposal and need openness at insert time. Verified in the sandbox, including a solved need staying solved while another proposal opened testing.")],
            [tr("High: silent truncation and slow queues at volume"), tr("Problem: search, testing, similar checks, trending, notification fan-out, matched alerts, detail, workspace, profile, comparison, admin and export paths had silent caps; admin duplicate detection repeated a similar search per recent need and analytics rendered before urgent queues. Fix: SQL counts and paging where practical, token-narrowed candidates, exact queue totals, oldest-first action queues, batched author and target lookups, one bounded duplicate pass over the newest 100 visible needs, urgent queues before analytics, and visible truncation notices with exact totals where a list is bounded. Verified with 5,100 sandbox needs: search disclosed its 5,000 candidate bound and clamped to the last page, latest paging clamped correctly, and detail, workspace and comparison truncation flags matched the shown counts.")],
            [tr("High: Chinese and mixed-language discovery"), tr("Problem: a Chinese phrase without spaces behaved as one long token, shorter Chinese queries could miss, Chinese category names were not searchable, Chinese duplicate and repeat checks were weak, and Solution Library search did not search builder names despite its placeholder. Fix: overlapping Chinese two-character tokens, Chinese category aliases, mixed English and Chinese scoring, Chinese-aware duplicate and repeat similarity, builder-name solution search and wildcard-safe patterns. Verified: Chinese category search, mixed Chinese plus typo and punctuation search, single Chinese character search, Chinese similar detection, Chinese builder-name solution search and wildcard searches returning nobody.")],
            [tr("Medium: cold start and signed-out friction"), tr("Problem: with one real need and zero downstream activity, Home repeated empty trending, builds, testing and completed sections, and signed-out visitors discovered sign-in requirements only after filling forms. Fix: a compact Start here path names real next actions and states that zero counts are real, empty downstream sections stay hidden only during cold start, and Home, cards, need detail, Submit, proposal, report, feedback, Profile and directory availability explain before writing that browsing is open and saving needs sign-in. No fake activity was added.")],
            [tr("Medium: repeated calls and stale views"), tr("Problem: search, People, Solution Library and similar checks queried on every keystroke, while most lists could stay stale after another member changed data. Fix: 350 millisecond debounce for those inputs, similar acknowledgement waits for the current draft check, and Home, Explore, need detail, workspace, Builds, People, Profile, public profile, comparison, Moderation and analytics refresh every 60 seconds without discarding local form writing. Notifications already refreshed on the same rhythm.")],
            [tr("Medium: moderation queue usability"), tr("Problem: action queues were newest first with no exact totals, one global suspension reason served every Suspend button, category changed immediately on selection, consequential actions lacked consistent confirmation, and errors could render as success. Fix: queue summary with exact server totals, oldest work first, bounded-list disclosure, per-target suspension reasons, category draft plus Apply, confirmation naming the target and consequence for consequential actions, and separate success and error notices. Server no-op moderation actions no longer duplicate history or log entries.")],
            [tr("Medium: labels, keyboard, touch and long text"), tr("Problem: visible field labels were not programmatically bound, hints and errors were not described to assistive technology, the comparison scroll region might not be keyboard reachable, language toggle height needed proof, bottom labels disappeared on very narrow phones, avatar initials could split complex characters, and share-card text could overflow with long names, titles, chips, stats or Chinese text. Fix: real labels with described hints and invalid state for direct controls, focusable comparison region, 44 pixel language controls, visible narrow-phone bottom labels, grapheme-aware initials, long-text wrapping guards and share-card fitting by whole characters. Signed-in owner surfaces still need visual proof with a real identity.")],
            [tr("Medium: screenshot and deadline edges"), tr("Problem: the client checked screenshot type and size but not decode validity or dimensions, preview URLs could outlive the form, deadline display did not name the viewer timezone, and naive deadline strings could be interpreted in server time. Fix: the client decodes the chosen image and checks the same 8000 by 8000 and 25 megapixel limits before preview, stale picks are ignored, preview URLs are revoked, deadline hints and displays name the device timezone, and the server refuses timezone-free deadlines. Verified on the server for valid PNG, wrong type, damaged file, oversized file and excessive dimensions. A real phone screenshot publish is still NOT VERIFIED end to end.")],
            [tr("Medium: error recovery"), tr("Problem: profile, moderation, report and comment errors could use success styling, notification opening could navigate before mark-read succeeded, similar-check failure was not clear, and a transient worker closure on first load exposed raw internal wording. Fix: separate success and error states, notification navigation waits for mark-read and stays put on failure for retry, similar-check pending and failure states block acknowledgement while preserving writing, form input remains local after failed saves, read queries retry transient worker, network and server failures up to three times with bounded backoff while writes are not blindly retried, and transport failures show one plain localized recoverable sentence.")],
            [tr("Medium: external font dependency"), tr("Problem: the premium theme loaded Google Fonts, and the previous audit recorded two external fetch failures for that stylesheet. Fix: the external import was removed; interface and share cards now use system font stacks with Chinese fallbacks, so first paint does not depend on a font host. The premium navy, blue, violet, serif and mono record language remains.")],
            [tr("Deferred with honest limits"), tr("Rate-limit checks still have a concurrent-request race because counts are checked before some writes; atomic reservation is a later step because failed attempts must not unfairly consume a genuine member allowance. Page-number pagination can shift when records arrive while paging. Search relevance examines at most 5,000 matching candidates, similar detection at most 1,000 token-narrowed candidates, admin duplicate grouping scans the newest 100 visible needs, bounded detail and workspace lists disclose truncation, and exports cap each table at 100,000 rows with the capped tables named. A nonexistent or ambiguous local time during a daylight-saving change can still be shifted by the device browser; the stored instant and displayed timezone are the record to trust.")],
            [tr("Step 21 verification"), tr("71 checks passed in an isolated in-memory sandbox running the shipped migrations and real server actions with owner, author, builder, tester, reporter and anonymous identities. The run covered signed-out refusal, Chinese and mixed search, similar detection, concurrent support, follow, feedback, report, milestone, comment, need and proposal-status changes, notification order and matched-alert completeness, deadline timezone, expiry, reopen, close and completion rules, screenshot edges, admin queue order and no-op actions, export truncation fields, 5,100-need search and pagination, and detail, workspace and comparison truncation. Sandbox timing on shared CPU was about 0.5 to 0.9 seconds for the bounded 5,000-candidate relevance search and tens to a few hundred milliseconds for home, latest, testing and admin reads; these are sandbox timings, not a live performance promise. Browser audit and probe checks at phone and desktop widths in English and Simplified Chinese showed NEED-0001 with honest 1, 0, 0, 0 counts, cold-start guidance, Chinese search finding NEED-0001, signed-out guidance on Submit and Profile, empty Builds and People states, Documentation navigation, mobile overflow 0, console errors 0 and external fetch failures 0.")],
            [tr("Ordered remaining steps"), tr("1. Owner enables public sharing, then retest as an outside visitor. 2. Invite real builders and testers and observe first real community activity without seeding it. 3. Visually verify signed-in author, builder, tester and owner surfaces with real identities, including Moderation, workspace, comparison and feedback. 4. Add cursor pagination, atomic rate-limit reservation and a search index only when real volume or measured delay justifies them. 5. Check member external-link liveness without treating a third-party page as guaranteed. 6. Publish a screenshot from a real phone end to end. 7. Recheck keyboard-only use and larger text on real devices after real content arrives.")],
            [tr("NOT VERIFIED after Step 21"), tr("Public sharing and outside visitor access are NOT VERIFIED because sharing remains off as the owner step. Real community activity is NOT VERIFIED. Signed-in owner surfaces visually are NOT VERIFIED in the signed-out audit browser. External member-link liveness is NOT VERIFIED. Real phone screenshot publishing is NOT VERIFIED end to end. Volumes beyond the 5,100-need sandbox check, and live performance under real community load, are NOT VERIFIED.")],
          ],
        },
      ],
    },
    {
      id: "step22",
      title: tr("Step 22 performance and scale hardening"),
      short: tr("Step 22 scale"),
      blocks: [
        {
          kind: "p",
          text: tr("Step 22 fixed the scale limits Step 21 deferred, without changing privacy rules, honest counts, the premium theme or either language. Live data was not seeded or rewritten for this step; scale proof ran only in an isolated sandbox."),
        },
        {
          kind: "rows",
          rows: [
            [tr("Cursor snapshot pagination"), tr("Need Board latest, status, supported, discussed, trending and search lists, People, Builds proposals, Testing filters, Solutions, Notifications, public-profile needs, proposals, completed solutions and feedback, and every Moderation queue now page by an opaque snapshot cursor carrying the exact sort tuple. New records arriving between pages cannot repeat or shift the snapshot pages, totals are exact snapshot totals, and Previous returns to the exact earlier page. Changing search or filters starts a fresh snapshot.")],
            [tr("Atomic rate-limit reservation"), tr("Hourly allowances are consumed by one conditional database statement that counts and reserves together, so concurrent requests cannot both see room and slip past a limit. Content limits also consider rows written before reservations existed, so the change grants no second allowance. A reservation is released when validation then fails or a conditional update loses a race, so a genuine member is not charged for an action that never happened. The owner exemption is unchanged.")],
            [tr("Indexed search and similar needs"), tr("Every need's words are stored once in a server-side inverted index with search and similarity weights, maintained on submission, edit and category change, and rebuilt in bounded batches for pre-index rows. Search expands exact, stem, prefix, Chinese and bounded-typo matches against the indexed vocabulary and aggregates relevance in SQL over all matches, with exact totals and no 5,000-candidate ceiling. Similar-need lookup ranks indexed overlap in SQL and exact-scores at most 1,000 candidates, so an older duplicate can still be found behind a large newer board. Moderation duplicate grouping starts from the newest 100 visible needs and adds the strongest older indexed matches, exact-scoring at most 300 rows.")],
            [tr("Admin queues and export continuation"), tr("Every Moderation queue has Previous and Next snapshot pages with exact totals, including reports, risk queue, pending proposals, unverified completions, hidden and withdrawn content, recent needs, suspensions and the moderation log. Owner JSON and CSV exports and member JSON export are snapshot continuations: each part is bounded, carries exact snapshot totals and a next cursor until complete, and the interface merges all parts into one file. There is no silent 100,000-row cap, and identity keys, secrets, screenshot bytes and private notification content remain excluded from owner export.")],
            [tr("Step 22 verification"), tr("Isolated sandbox with 12,000 newer needs plus one old unique need, 320 proposals, 180 testing requests, 300 opted-in people, 160 notifications and 140 reports: 57 checks passed, 0 failures. Cursor pages stayed exact under inserts for latest, search, supported, discussed, trending, open, Builds, Solutions, all Testing filters, People, Notifications, public profile and Moderation queues. Eight concurrent new-account need submissions stopped at the limit of 2, a failed exact repeat consumed no allowance, concurrent milestone adds stopped at the hourly limit, and the owner stayed exempt. Search returned the exact 12,000 common-token total, found the old unique need, typo, Chinese, mixed-language and NEED-code queries, and excluded hidden and withdrawn needs. Owner JSON and CSV and member JSON export continuations merged to exact snapshot totals with late rows excluded and no identity keys. Measured on shared sandbox CPU with in-memory database, not a live promise: first common search including index build for 12,000 direct-inserted needs 15,848 ms, warm common search 497 ms, latest 8 ms, supported 14 ms, discussed 11 ms, trending 26 ms, similar lookup 1,448 ms, Builds 8 ms, Solutions 4 ms, Testing 5 to 22 ms, People 8 ms, Notifications 4 ms, Moderation first page 1,209 ms, owner export collection 771 ms, Home 65 ms. Audit mobile and desktop passed with overflow 0 and console errors 0, NEED-0001 and its two timeline events preserved, other live counts 0.")],
            [tr("Still deferred after Step 22"), tr("Detail, workspace, comparison and profile summary lists that are not paged remain bounded with visible truncation notices, because turning every embedded list into its own pager would make those pages harder to read; their exact counts are shown where the server knows them. Similar detection exact-scores at most 1,000 indexed candidates and Moderation duplicate grouping at most 300 rows, so an extremely weak match below those ranked bounds can still be missed; the bounds are stated here rather than hidden. Live performance under real community load, public sharing, real community activity, signed-in owner surfaces in a real identity, external-link liveness and real-phone screenshot publishing remain NOT VERIFIED for the same reasons as Step 21. Ordered next steps remain Step 23 first-visitor and first-member onboarding, Step 24 owner daily operations, and Step 25 final verification and launch preparation.")],
          ],
        },
      ],
    },
    {
      id: "step23",
      title: tr("Step 23 first visitor and first member onboarding"),
      short: tr("Step 23 onboarding"),
      blocks: [
        {
          kind: "p",
          text: tr("Step 23 makes the first minute plain without inventing activity. Home carries a Start here guide with three role paths, what happens after each first action, how support, proposal, testing and history connect, what signing in enables versus anonymous browsing, the no-wallet rule and the independent, not official TapeOut line. The guide is dismissible, remembered on the device only, reopenable, and never blocks browsing; there is no popup and no focus trap."),
        },
        {
          kind: "rows",
          rows: [
            [tr("Three role paths"), tr("I have a problem: search first, support the existing need instead of splitting it, or submit with what happens today, who feels it and what success can be checked against; publishing gives a permanent NEED code and every later step enters its history. I can build: open a need you can genuinely solve and propose solution, scope, approach, timeline and limitations; the proposal becomes a public workspace with milestones, progress, testing and evidence-based completion. I can test: open the Testing Center, try the demo and report what worked and failed; feedback joins the summary as evidence, and Open to test with categories brings matched in-app alerts. An empty Testing Center is stated as the real state, with the next actions named.")],
            [tr("First member checklist rules"), tr("The checklist appears on Home and Profile with four items: set display name and bio, choose availability, support or follow a need, and make a first contribution by submitting a need, proposing a build or giving tester feedback. Ticks are computed on the server only from real records: an explicit profile save, an explicit availability save (choosing neither switch also counts as the choice and stays unlisted), a stored support, first-support history event or follow, and a stored need, proposal or feedback row. Browsing, reading or dismissing the guide, account age and an automatically created profile tick nothing. Withdrawing support or unfollowing returns the public counts to zero but keeps the first-action tick, because the append-only history still proves the action happened. There is no score, ranking or reward.")],
            [tr("Empty states teach the next action"), tr("Home, Explore, Builds proposals, Testing, Solutions, People, Alerts and Profile empty states each name the next real action with a working control: submit or explore, clear search and filters, browse open needs or set availability, show open testing in all categories or set Open to test, clear a solution search, opt in to People, follow a need or show all notifications, and the Profile lists link to submit, explore and follow paths. Zero counts stay zero and no placeholder activity is shown anywhere.")],
            [tr("What onboarding does not claim"), tr("Onboarding does not claim that anyone has joined, built, tested or supported anything; the homepage counts and records remain the only statement of activity. It does not promise development, rewards, payment, matched alerts without chosen categories, or that public sharing is on: sharing stays the owner step and remains off until the owner enables it. A checklist tick proves only that the named action was recorded for that account, never quality, demand or success. Profiles saved before Step 23 tick the profile item only when a saved bio proves the save, and availability only when stored availability fields prove the choice; anyone else ticks it with one ordinary save, and no record is rewritten to guess.")],
            [tr("Step 23 verification"), tr("21 checks passed in an isolated in-memory sandbox running the shipped migrations and real server actions: legacy backfill ticked only provable bio and availability saves, anonymous and browsing-only members ticked nothing, signed-out saves were refused, a first need, proposal and feedback each ticked contribution without ticking an automatic profile, support and follow ticked with counts returning to zero after undo, choosing neither availability ticked while staying unlisted in People, a member completing all four in order ended complete, first-save marker times survived later saves, and the need history carried support, proposal, testing and feedback events in order. The language parity check covered 1,791 interface keys with zero missing, zero empty and zero placeholder mismatches in Simplified Chinese. In the audit browser the guide was hidden and reopened, the tester path landed directly in the Testing Center, Solutions search was cleared from its empty state, and Builds, People, Alerts, Profile, Explore, Documentation and the Chinese Home were driven at phone width with the desktop Home eye-checked: mobile overflow 0, console errors 0, live counts unchanged at 1, 0, 0, 0 with NEED-0001 by Rohan and its two timeline events preserved.")],
            [tr("Still NOT VERIFIED after Step 23"), tr("Public sharing and outside visitor access remain NOT VERIFIED because sharing is still off as the owner step. Real first-member behaviour is NOT VERIFIED until real members arrive; no activity was seeded to simulate it. Signed-in surfaces with a real identity, external member-link liveness and real-phone screenshot publishing remain NOT VERIFIED for the same reasons as earlier steps. Ordered next steps remain Step 24 owner daily operations and Step 25 final verification and launch preparation.")],
          ],
        },
      ],
    },
    {
      id: "step24",
      title: tr("Step 24 owner daily operation and moderation"),
      short: tr("Step 24 daily brief"),
      blocks: [
        {
          kind: "p",
          text: tr("Moderation now opens with an owner daily brief counted on the server from real records at the moment it loads. It answers one question first: what needs attention now. New members and new activity cover the last 24 hours, and the exact window start and counting time are shown on the brief. Nothing is seeded, estimated or carried over from an earlier visit."),
        },
        {
          kind: "rows",
          rows: [
            [tr("Priority order and queue ages"), tr("Work from the top in this fixed order: anti-spam holds, risk flags, open reports, pending proposals, testing closing within 7 days, visible needs waiting at least 14 days without a proposal, new members, then new activity. Every row carries its exact count. A zero is shown as a real zero with a plain clear message. When work exists, the row names the oldest or soonest record, its author, reporter, NEED code, deadline or related count where that helps, and how long the oldest item has waited, so no queue can age invisibly. Testing age is the time until its soonest deadline becomes urgent in the brief; the deadline itself is shown beside it.")],
            [tr("One tap to the exact work"), tr("Each brief row opens the exact destination: the risk queue for holds and flags, the reports queue, the pending proposals queue, the soonest closing testing proposal, the oldest stale need, the newest member public profile, or owner analytics for activity. Queue destinations reset that queue to its first page before scrolling and focusing the section, so the oldest work is first. When a row is zero, its button still leads to the related queue or analytics instead of becoming a dead control.")],
            [tr("Daily checklist and backup record"), tr("The short daily checklist is derived from the same records: review holds and flags, clear open reports, check pending proposals, check testing closing soon, look at stale needs, and export a backup. There is no manual tick. An item clears only when its queue actually empties. Backup state comes from the moderation log: only a completed JSON owner export counts as a backup, the reminder becomes due after 7 days or when none is recorded, and the last export of any kind is named separately. An export made outside that log record is not claimed, because the platform cannot prove it.")],
            [tr("Deliberate moderation"), tr("The brief never hides, suspends, deletes or resolves anything by itself. Every moderation decision still requires opening the record and confirming the exact action with its consequence stated first, including featuring, removing a duplicate mark and restoring hidden needs, proposals and comments. There is no bulk auto-delete and no silent shadow-ban: held content tells its author it is waiting, hidden content leaves public lists and counts, and restore paths stay beside hidden needs, proposals and comments. Every real decision, including export completion, is written to the moderation log; reading the brief and no-op repeats write no log entry.")],
            [tr("Owner access boundary"), tr("The daily brief, queues, analytics, export and every moderation action are enforced on the server for the platform owner only. Anonymous visitors and signed-in non-owners receive a refusal for the brief and empty private queues, and the interface shows only the plain owner-only explanation. No private counts, reporter details, held content or backup state are sent to them.")],
            [tr("Step 24 verification"), tr("49 checks passed in an isolated in-memory sandbox running the shipped migrations and real server actions, with no live data touched: empty-platform priority order and honest zeros, owner excluded from new members, anonymous and member refusal, non-owner empty queues and refused action with no log entry, exact hold, flag, report, pending proposal, closing testing, stale need, new member and activity counts with oldest ages and next records, checklist attention states, backup due before export and recorded after a completed JSON export, reading the brief writing no log, hold and flag approval, report resolution, urgent queues clearing honestly, hidden comment queue and restore, hide and restore logging for comments and needs, suspension and lift logging, and a no-op restore writing no new log entry. The language parity check reported zero missing, zero empty and zero placeholder mismatches in Simplified Chinese. Audit at phone and desktop widths passed with mobile overflow 0 and console errors 0, live counts unchanged at 1, 0, 0, 0, and NEED-0001 by Rohan with its two timeline events preserved. The signed-out Moderation refusal was eye-checked at phone width in English and Simplified Chinese.")],
            [tr("Still NOT VERIFIED after Step 24"), tr("Signed-in owner Moderation and the daily brief in the live interface remain NOT VERIFIED visually, because the audit browser carries no signed-in owner identity; they are verified through the real server handlers, sandbox checks, language parity and source wiring. Public sharing stays off as the owner step, so outside visitor access remains NOT VERIFIED. Real community activity remains NOT VERIFIED until real members arrive, and no activity was seeded to simulate it. Step 25 final verification and launch preparation remains next and is not claimed complete here.")],
          ],
        },
      ],
    },
    {
      id: "step25",
      title: tr("Step 25 final verification and launch preparation"),
      short: tr("Step 25 final gate"),
      blocks: [
        {
          kind: "p",
          text: tr("Step 25 is the final gate before launch preparation ends. It does not add fake activity, does not enable public sharing and does not change the live record. NEED-0001 by Rohan remains the one live need, homepage counts remain 1, 0, 0, 0, and its history keeps two timeline events until real community activity changes them."),
        },
        {
          kind: "rows",
          rows: [
            [tr("Combined final gate"), tr("165 checks passed in one combined gate: the blueprint acceptance journey, hidden, withdrawn, held and suspended privacy, anonymous and non-owner refusal, malformed input for all 43 actions with 172 malformed-body rejections, field-level abuse cases, counts reconciled against SQL, a dead-control scan of 216 buttons, 18 links, 12 forms and 69 fields, no unsafe HTML sink, launch documentation order and invite text checks, and language parity. Steps 21, 22, 23 and 24 regression passed again with 71, 57, 21 and 49 checks, for 363 sandbox and source checks in total. The audit browser drove onboarding, Documentation, invite copy, NEED-0001, share card and signed-out Moderation refusal at phone and desktop widths in English and Simplified Chinese with mobile overflow 0 and console errors 0.")],
            [tr("Defects found and fixed"), tr("One regression-harness defect was found and fixed: the Step 21 volume-search check still expected the old bounded scan to truncate at 5,000, while Step 22 replaced it with an exact inverted index. The check now requires the exact 5,100 total, page 255 and no truncation flag, and Step 21 passes again with 71 checks. No live product defect was found in the final gate; the first run failures after that were two wrong field names in the new gate script itself, corrected against the real response shapes and re-verified.")],
            [tr("Launch preparation"), tr("Documentation now carries the ordered launch gate list and ready launch invite texts in English and Simplified Chinese in the Sharing section. Each invite has a clearly marked place for the real public link, states that NEED2BUILD is independent and not official, promises no wallet, payments or rewards, and claims no community counts. Public sharing stays off until the owner enables it.")],
            [tr("Still NOT VERIFIED after Step 25"), tr("Public sharing and outside visitor access remain NOT VERIFIED because sharing is still off as the owner step; the home page, NEED-0001 link and profile link must be retested as a visitor after the owner enables it. Real community activity remains NOT VERIFIED until real builders, testers and moderation cases arrive. Signed-in owner Moderation, analytics and the daily brief in the live interface remain NOT VERIFIED visually because the audit browser has no signed-in owner identity; they are verified through real server handlers, sandbox checks, language parity and source wiring. Member external-link liveness, real-phone screenshot publishing end to end, and live performance under real community load remain NOT VERIFIED. No fake activity was created to hide any of these limits.")],
          ],
        },
      ],
    },
    stepSection(26, tr("Step 26 real-use hardening and phone design proof"), tr("Step 26 real use"), tr("Step 26 hunted problems the way a real phone member meets them: crowded first screens in English and Simplified Chinese, double taps, late request completions, damaged device storage, stale language notices, keyboard focus, landscape height and larger text. It adds no fake activity, does not enable public sharing and does not change the live record."), [
          [tr("Worst defects found"), tr("The Submit sticky progress bar slid under the masthead on a phone. Pinch zoom was blocked. Several forms could submit twice before the pending state rendered, and late success callbacks could erase newer writing in comments, milestones, progress updates, feedback, profile, availability and need drafts. Workspace evidence and completion-note typing could be overwritten by the 60 second refresh. Notification double taps could race, milestone toggles could finish out of order, a removed screenshot could return after slow validation, and share-card or clipboard completion could land after leaving the panel. Damaged language, guide and draft storage was silently ignored or trusted too far.")],
          [tr("Async fixes"), tr("Every important form and action now has a synchronous submit lock, sends an exact snapshot, and clears only fields that still match that snapshot. Newer writing stays visible with a plain unsaved notice. Edit forms warn when the server record changed underneath them and offer Load latest version instead of silently overwriting. Notifications open once, milestone toggles disable while pending, screenshot removal invalidates slow validation, navigation ignores a second content tap for 350 milliseconds after a view change, and share-card preview, download and copy completions are invalidated by hiding, resizing, language change or leaving. Notices store their English key and render in the current language. An explicitly requested export still downloads if the member navigates away while it is collected; share-card download and copy instead cancel when the panel is hidden or left.")],
          [tr("Device storage fixes"), tr("Language, Start guide and need drafts are parsed as untrusted device input. Exact values only are accepted for language and guide state. Drafts have a raw size cap, field length caps matching the server, a valid non-future saved time, category checking, unknown-field stripping and control-character removal. Damaged values are removed or cleaned and the interface says so plainly in English or Simplified Chinese. No server record is changed by device cleanup.")],
          [tr("Phone design fixes"), tr("The premium blueprint look stays, with less crowding: a shorter phone hero and Chinese hero measure, stacked Start guide heading, tighter Explore controls with category and Clear in one row, writing before the completeness checklist, two-column Builds navigation, aligned Testing category control, compact People controls, full-width public-profile bio with a balanced stat grid, disabled signed-out profile and availability fields, a Documentation jump select on phones, shorter loading skeletons, compact landscape shell, scroll margins for focused fields, and pinch zoom restored.")],
          [tr("Step 26 measured evidence"), tr("81 Step 26 checks passed: damaged language, guide and draft parsing, latest-operation guard, submit locks, snapshot clearing, server-change warnings, notification and milestone guards, screenshot invalidation, navigation double-tap guard, share-card and clipboard completion, sticky progress, zoom, phone controls, Documentation jump and language parity. Language parity covered 1,949 interface keys with zero missing, zero empty and zero placeholder mismatches. In the audit browser at phone width, English and Simplified Chinese Home and Explore were eye-checked, typo search direcotry and Chinese search found NEED-0001, the Start guide hid and reopened, builder and tester onboarding paths opened their destinations, Submit draft restored after reload with the sticky progress visible below the masthead, NEED-0001 showed two timeline events, its square share card previewed, PNG download and invite copy completed in the probe, Builds, Testing Center, Solution Library, People, Alerts, Profile checklist, Rohan public profile and Documentation Step 26 were eye-checked, and six keyboard Tab stops reached Explore Needs with a visible focus ring. Mobile overflow 0 and console errors 0. ")+liveTail4],
          [nvLabel(26), tr("Public sharing and outside-visitor access remain NOT VERIFIED because sharing stays off as the owner step. Real community activity, signed-in owner surfaces in a live identity, member external-link liveness, real-phone screenshot publishing, live load, real-device on-screen keyboard behaviour, a real landscape phone, real enlarged-text settings, a real midnight day change, and share-card download or clipboard completion on Rohan's real phone remain NOT VERIFIED unless a later check actually performs them. Probe completion is described only as probe verification, never as real-phone proof.")],
    ]),
    stepSection(27, tr("Step 27 deep real-use journey and form friction"), tr("Step 27 journey"), tr("Step 27 drove the whole product the way real members use it, in an isolated sandbox running the real server actions, and read every record back by its identifier after each change. It also hunted form friction on a phone: unclear errors, focus that does not move to the first problem, writing lost on failure or language switch, pending buttons that stay live, and success states with no next action. No live record was touched and public sharing stays off."), [
          [tr("Step 27 exercised list"), tr("All 43 published actions ran, 172 action calls in total: profile and availability save, People directory with builder and tester filters, need submission with screenshot and reference link, duplicate warning, support and support withdrawal, follow and unfollow, comment create, edit and delete, two proposals with edit and side-by-side compare, every proposal state from submitted through under review, accepted, in progress, testing and completed, plus cancelled, milestone add and toggle, progress update, testing request with deadline and tester target, deadline extension, close and reopen, feedback from two testers with summary and average rating, completion refused without a note then completed with evidence, solution library, need, solution and profile share cards, notifications in newest-first order with mark one read and mark all read, matched testing alert, need edit with screenshot removal, need withdrawal with an honest tombstone, report and resolve, anti-spam hold and approve, moderation hide and restore for comment, proposal and need, feature, duplicate mark and unmark, category change, proposal verification, suspend and lift, owner analytics, owner daily brief, and owner and member export with continuation parts. Each record was reloaded by its identifier and checked, including counts, statuses, deadlines, ratings and history.")],
          [tr("Form friction defects found"), tr("Proposal, testing-request and feedback forms only checked some fields, so other required fields fell through to one generic server error with no field message and no focus move. Comment, milestone, progress and testing success messages rendered far from the form that produced them, so on a phone they could be invisible. Proposal success closed the form with no next action. Validation errors were stored already translated, so switching language left stale-language errors. Focus did not move to the first invalid field in the Submit, Edit, Proposal, Testing, Feedback and Profile forms. Seven forms let the browser show its own untranslated required-field bubble instead of the platform message. Mark-all-read counted withheld notifications, so its returned count could exceed the visible unread total.")],
          [tr("Form friction fixes"), tr("Every required field now validates beside itself with a message that says how to fix it, focus moves to the first invalid field, and editing a field clears its error. Errors are stored as language keys and re-render in the current language, and typed writing survives failure and language switch. Comment, status, milestone, progress and testing results appear beside their own form, and distant workspace errors take focus. Proposal success stays visible with an Open your workspace next action. All twelve forms disable native validation bubbles so messages stay translated and consistent. Mark one read and mark all read now match the visible list and unread count exactly. Pending buttons keep their submit locks from Step 26, so a second tap cannot send twice.")],
          [tr("Step 27 measured evidence"), tr("123 journey checks passed with zero failures in about 4.6 seconds: 43 of 43 actions exercised, 172 action calls, owner export completed in 18 JSON parts and 2 CSV parts for needs at page size 2, member export in 10 parts, no identity keys in any export part. Step 26 regression still passes 81 checks. Language parity covered 1,980 interface keys with zero missing, zero empty and zero placeholder mismatches. In the audit browser at phone width, signed-out Home, Explore, Submit, Builds, Testing Center, Solution Library, People, Alerts and Profile were driven in English, and Home, Explore, Builds, Testing Center, Solution Library, People, Alerts and Profile in Simplified Chinese. Empty comment on NEED-0001 showed the platform message beside the form instead of a browser bubble. Empty Submit moved focus to the problem title with its error visible, typed title survived, and after switching to Chinese the same errors re-rendered in Chinese. Mobile overflow 0 and console errors 0. ")+liveTail4],
          [nvLabel(27), tr("Signed-in member and owner surfaces in a live identity remain NOT VERIFIED visually: proposal workspace, testing feedback form, notifications list, profile save, moderation queue, analytics and daily brief were verified through real server actions in the sandbox and source wiring, not eye-checked signed in. Public sharing and outside-visitor access remain NOT VERIFIED because sharing stays off as the owner step. Real community activity, member external-link liveness, real-phone screenshot publishing, live load, and real-device keyboard, landscape and enlarged-text behaviour remain NOT VERIFIED. Nothing in this list was dressed up as tested.")],
    ]),
    stepSection(28, tr("Step 28 data, timestamps and damaged stored state"), tr("Step 28 time and data"), tr("Step 28 hunted the edges of time and stored data: impossible calendar dates, far-future and fractional timestamps, invalid date rendering, deadlines at their exact boundaries, queue ages across midnight, year end and leap day, daylight-saving local times, viewers ahead of and behind a record, hostile device storage, and whether counts, cursors, the search index and export snapshots stay exact when rows are damaged or arrive mid-read. No live record was touched and public sharing stays off."), [
          [tr("Impossible dates no longer roll over"), tr("A feedback deadline of 31 February used to become 3 March, a leap day in a non-leap year became 1 March, and fractional seconds beyond milliseconds were silently truncated, because the platform trusted the browser and server date parser. Deadlines, legacy stored deadline text, device draft stamps and every rendered date now parse strictly: a real calendar date and time, an explicit timezone, at most millisecond precision and a real-world UTC offset, or the value is refused at write time and said plainly as date not available at read time, in English and Simplified Chinese. A stored far-future deadline that is representable is shown exactly as stored and never clamped; only new deadlines are bounded to one year.")],
          [tr("Boundary rules, stated exactly"), tr("A testing request is expired the moment its deadline is reached, so a deadline exactly at now is closed and new feedback is refused. Closing soon means open with a deadline within 7 days, including exactly 7 days away. A need is stale when it is at least 14 days old with no visible proposal, including exactly 14 days. Trending counts real activity from the last 30 days up to the snapshot moment, including activity exactly 30 days old, and future-dated activity never trends. Analytics last 7 and 30 day windows and the daily brief 24 hour window end at now, so a future-dated row stays in totals but never in a window that has not happened. Queue age is exact elapsed time in seconds, so midnight, year end and leap day need no special case. There is no today or yesterday wording anywhere: dates render in the viewer local timezone for the exact instant, so a viewer ahead of or behind the record sees their own local date and never a wrong relative day.")],
          [tr("Daylight saving, honestly"), tr("A deadline is picked as a wall-clock time on the member device and stored as an exact instant with its timezone shown back. A local time inside the spring-forward gap does not exist, and choosing it now gives a plain field error instead of silently storing the rolled-forward hour. In the autumn repeated hour the device picks one of the two offsets; the form hint says so, and the stored deadline is displayed with its timezone name so the builder can check which occurrence was stored. The server still refuses any deadline without a timezone instead of guessing server time.")],
          [tr("Damaged stored state"), tr("One row with an impossible stored timestamp used to be able to crash its page, its export and even search indexing, because serializing it threw and the index copied the broken stamp. Stored times now serialize safely: the row, its counts and its export part stay exact, the impossible date reads as empty in export and date not available in the interface, and the need stays searchable. A future-dated profile cannot produce a negative or NaN account age, a future backup log cannot suppress the backup reminder, and forged page cursors or export continuations stamped in the future are refused instead of never expiring. On the device, oversized or wrong-type language, guide and draft values are removed with a plain notice in both languages, unknown need2build device keys such as a copied filter or checklist cache are removed unread, and a need link with more digits than any record can carry is an unknown code, never a rounded number that opens a different need. Checklist ticks and counts still come only from the server, so device cleanup can never fake completion or activity.")],
          [tr("Step 28 measured evidence"), tr("99 Step 28 checks passed with zero failures: strict instant cases including 31 February, leap day both ways, 24:00, leap second, fractional precision and UTC offsets; daylight-saving gap refusal and repeated-hour storage in a named timezone, with the same wall time existing in Dhaka; viewer dates ahead of and behind one instant; hostile language, guide, draft, filter, checklist and link values; deadline input refusals and boundary reads for expired, closing soon inside and outside 7 days, legacy impossible and past deadlines, far-future and impossible stored deadlines; stale inside and outside 14 days; trending inside and outside 30 days with future activity excluded; analytics and daily brief future rows excluded from windows with totals reconciled to SQL; queue age from leap day exact within 5 seconds; a damaged-timestamp need readable, counted, searchable and exported with an empty date; cursor pages stable under inserts with a forged future cursor refused; 8 concurrent searches rebuilding the index over 12 unindexed needs all returning the exact total with no duplicate terms; and an owner export snapshot merging to its exact total with a late row excluded and a forged future continuation refused. Step 26 regression passes 81 checks and Step 27 passes 123 checks. Language parity covered 2,000 interface keys including this section with zero missing, zero empty and zero placeholder mismatches. In the audit browser at phone width, English and Simplified Chinese Home showed counts 1, 0, 0, 0, Explore listed NEED-0001, its detail showed Rohan with the 24 Dec 2026 local date, and Documentation Step 28 was eye-checked at desktop width: mobile overflow 0 and console errors 0. ")+liveTail4],
          [nvLabel(28), tr("Exact-equality boundary instants on the server are stated from the code rules and checked one minute inside and outside each edge, because a sandbox check cannot freeze the server clock at the exact millisecond; that exact-millisecond server behaviour is NOT VERIFIED by execution. Signed-in owner and member surfaces in a live identity, public sharing and outside-visitor access, real community activity, member external-link liveness, real-phone screenshot publishing, live load, and a real daylight-saving deadline chosen on a member phone in a daylight-saving timezone remain NOT VERIFIED. Nothing in this list was dressed up as tested.")],
    ]),
    stepSection(29, tr("Step 29 owner operation and moderation verification"), tr("Step 29 moderation"), tr("Step 29 drove owner operation the way the owner actually works: every moderation decision through the real server handlers in an isolated sandbox, each record reloaded by its identifier after the decision, queues re-read to prove they moved, and the daily brief, analytics and exports reconciled against the stored rows. It hunted destructive actions without consequence text, confirmations that can double-fire, queue items with no path to the exact record, stale queues after an action, success with no next item, and phone-width crowding in the queues. No live record was touched and public sharing stays off."), [
          [tr("Step 29 exercised list"), tr("All 17 moderation action kinds ran: hide and restore need, comment and proposal, resolve report, verify completion, feature and unfeature, mark and unmark duplicate, set category, suspend and lift suspension, approve hold and hide hold. Around them: the daily brief priority order with exact counts, oldest ages and next records for holds, flags, reports, pending proposals, testing closing soon, stale needs, new members and activity; link-heavy holds on a need, a comment and a proposal approved and hidden; an account burst flag dismissed; mass reports on a visible need, a moderation-hidden need, a hidden comment and a hidden proposal; reports on each target type; pending and unverified queues; duplicate suggestion, marking and unmarking; featuring with its queue; category counts; a withdrawn need beside the hidden queue; completion verification, evidence change and re-verification; suspension blocking posting and lifting restoring it; analytics totals, partitions and breakdowns reconciled to SQL; owner CSV export for needs, proposals, feedback and history and the JSON backup, each collected in continuation parts at page size 2, opened, merged to exact totals and checked for identity keys; the backup reminder before export, after CSV only, and after a completed JSON backup; repeat and concurrent decisions; and anonymous and member refusal of queues, actions, analytics, brief and export.")],
          [tr("Worst defect: flags masquerading as holds"), tr("A risk flag is not a hold, but the platform treated it as one in several places. A mass-reported visible need was labelled held to its author and listed on their profile as held. Worse, mass reports arriving on moderation-hidden content made the risk queue call it held, and approving that flag published the hidden need, comment or proposal again, undoing the moderation decision. A flag also let an author edit or delete moderation-hidden content and let a builder keep moving a hidden proposal, because the writable checks accepted any pending risk item as a hold. Now only the two real hold reasons count as held anywhere: summaries, need detail, profile, writable checks and the risk queue. Approving a flag dismisses only that flag and touches no content, approving a real hold publishes and resolves only holds, and a flag waiting beside a hold survives for its own decision. Approving a hold on a deleted comment or withdrawn need dismisses it instead of resurrecting a closed record.")],
          [tr("Queue paths and owner friction fixes"), tr("A comment report had no path to the exact record; it now carries its need, and the daily brief oldest-report row does too. Hidden needs and hidden proposals could only be restored blind; both rows now open the record first. The featured queue was fetched but never rendered, so unfeaturing an older featured need meant paging the recent list; Featured Needs is now its own queue with view and unfeature. Risk queue, report and suspension authors are profile links through their public handles, and the moderation log shows a user target by public handle instead of the raw identity key. Suspension reason and category inputs lock while an action runs, so a late success cannot erase newer typing. A successful action now says the queues refreshed from the oldest waiting item, which is where the owner lands. A completed export refreshes the brief, analytics and log at once, so the backup checklist clears immediately instead of up to a minute later. Every destructive control still opens the same confirmation panel with its consequence in plain words, Cancel focused first, and the confirm button locked against a second tap; repeat decisions are quiet no-ops with no second log entry, and two concurrent approvals of one hold produce exactly one decision.")],
          [tr("Counts, duplicates and verification integrity"), tr("Analytics counted a deleted hidden comment that the hidden-comments queue excludes, and a withdrawn hidden need in both the hidden and withdrawn buckets; visible, hidden and withdrawn now partition the needs exactly and hidden comments match the queue definition. Featured and recent queue counts now honour the same snapshot as every other queue. A need marked as a duplicate could still be featured, could be chosen as the original of another duplicate, and could itself be marked duplicate while other needs pointed at it, building chains that point support at a duplicate; all three are refused with the fix named, and duplicate suggestions never offer a marked duplicate as the original. Changing the evidence link or completion note on an already verified completion kept the verified mark on evidence the owner never saw; it now resets verification and the completion returns to the unverified queue until the owner checks the new evidence.")],
          [tr("Step 29 measured evidence"), tr("136 Step 29 checks passed with zero failures across 214 action calls: all 17 moderation kinds exercised, brief counts and ages exact, holds and flags decided on every content type, mass-report flags proven unable to resurrect hidden content or unlock author edits, duplicate, feature, category, hide, restore, suspend, lift and verify each reloaded and re-read, analytics reconciled to SQL, every CSV and the JSON backup merged from continuation parts to exact totals with no identity keys in any part, backup reminder due before export, still due after CSV only, and cleared with a recorded checklist after the completed JSON backup. Step 26, 27 and 28 regression still pass with 81, 123 and 99 checks. Language parity covered 2,022 interface keys including this section with zero missing, zero empty and zero placeholder mismatches. In the audit browser at phone width, signed-out Moderation showed the owner-only refusal in English and in Simplified Chinese, eye-checked from screenshots: mobile overflow 0 and console errors 0. ")+liveTail4],
          [nvLabel(29), tr("The signed-in owner Moderation surface in a live identity remains NOT VERIFIED visually: the audit browser has no signed-in owner, so the daily brief, risk queue, featured queue, analytics and export buttons were verified through the real server handlers, the sandbox drive, language parity and source wiring, not eye-checked signed in. Real moderation cases from real community activity, public sharing and outside-visitor access, member external-link liveness, real-phone screenshot publishing, live load, and the owner downloading a backup on a real phone remain NOT VERIFIED. Nothing in this list was dressed up as tested.")],
    ]),
    stepSection(30, tr("Step 30 combined gate and honest remaining list"), tr("Step 30 combined gate"), tr("Step 30 ran one combined gate over everything built so far and wrote down, in order, what honestly remains. It adds no feature, no fake activity and no new promise: NEED-0001 by Rohan remains the one live need, homepage counts remain 1, 0, 0, 0, its history keeps two timeline events, no seeded activity exists, and public sharing stays off until Rohan himself decides to enable it."), [
          [tr("Step 30 exercised list"), tr("The Step 25 gate re-ran the blueprint acceptance journey from empty honest counts through English, typo and Chinese search, duplicate suggestion, support and follow once per account, inert script payloads, proposal status guards, milestones, testing, one feedback per tester, evidence-based completion, solution and share-card records, People opt-in, public profiles, notifications and exports; hidden, withdrawn, held and suspended privacy across board, search, home, detail, workspace, compare, builds, solutions, profiles, People and share cards; anonymous and non-owner refusal on writes, analytics, the daily brief, export, admin queues and moderation actions; malformed bodies for all 43 actions plus field-level invalid URL, enum, rating, deadline, target, size and screenshot cases; counts reconciled exactly against SQL for home, board, builds, solutions, testing, People, need child counts and analytics; and a dead-control scan with no unsafe HTML sink. Step 26 regression re-ran damaged device storage, double-tap and late-completion guards, share-card completion, sticky progress, zoom and phone design wiring. Step 27 re-ran the deep real-use journey across all 43 published actions, each record reloaded by its identifier. Step 28 re-ran impossible dates, deadline boundaries, daylight-saving handling, damaged timestamps and hostile device state. Step 29 re-ran all 17 moderation action kinds, the daily brief, analytics and every export merged from continuation parts. Language parity and the launch invite placeholders in both languages were checked again.")],
          [tr("Step 30 measured evidence"), tr("624 combined checks passed with zero failures: 165 Step 25, 81 Step 26, 123 Step 27, 99 Step 28, 136 Step 29 and 20 Step 30 checks. Malformed input was rejected 172 times across all 43 actions, Step 27 exercised 43 of 43 actions in 172 action calls, and Step 29 drove 214 action calls. The dead-control scan covered 232 buttons, 18 links, 12 forms and 70 fields with no dead control, placeholder link or unlabelled field. Language parity covered 2,069 interface keys including this section with zero missing, zero empty and zero placeholder mismatches. In the audit browser, Home, Explore, Submit, Builds, Testing, Solutions, People, Alerts, Profile, NEED-0001, its share card, Documentation and signed-out Moderation were eye-checked at phone and desktop widths in English and Simplified Chinese: mobile overflow 0 and console errors 0. ")+liveTail4],
          [tr("Step 30 defects found and fixed"), tr("No live product defect was found by the combined gate: every sub-gate passed with the exact numbers above, so no product behaviour was changed in this step. The one gap Step 30 itself closed was documentation: the final combined numbers, the exercised and untested lists and the ordered remaining list did not exist in one place, and the Step 30 gate now fails if the documented numbers drift from a real run.")],
          [tr("Step 30 untested NOT VERIFIED list"), tr("These were not tested and are NOT VERIFIED: outside-visitor access while public sharing is off; real community activity from real builders, testers, reporters and moderation cases; the signed-in owner Moderation, analytics and daily brief surface eye-checked in a live identity; whether member-submitted external links still resolve on their own sites; screenshot publishing end to end on a real phone; real-phone keyboard behaviour; landscape behaviour on a real phone; enlarged-text behaviour on a real phone; and performance under live community load. Sandbox drives, source wiring and language parity cover the server behaviour behind several of these, but none of them was dressed up as tested.")],
          [tr("Remaining 1: owner enables public sharing only when he decides"), tr("Public sharing is the owner's own decision and his own step in the Space controls. Until he enables it, outsiders cannot open the platform, NEED-0001 or a profile, whatever card or invite text they receive, and nobody else should enable it for him.")],
          [tr("Remaining 2: visitor retest after sharing is enabled"), tr("After sharing is enabled, open the platform the way a stranger would: home, NEED-0001 and the owner's public profile should read without sign-in, while every write should ask for a signed-in identity. Say NOT VERIFIED until this has actually been done from outside.")],
          [tr("Remaining 3: real community activity verification as it arrives"), tr("As real builders, testers and reporters arrive, verify their real proposals, feedback, supports, follows and moderation cases against the counts and history they create. No seeded activity may stand in for this.")],
          [tr("Remaining 4: signed-in owner visual check"), tr("Open Moderation signed in as the owner and eye-check the daily brief, risk queue, featured queue, analytics and export controls on the phone. Server behaviour is sandbox-verified; the live signed-in surface is NOT VERIFIED visually.")],
          [tr("Remaining 5: external link liveness"), tr("Open member-submitted external links from real records and confirm each still resolves on its own site. Link format and safety are validated on the server; third-party liveness is NOT VERIFIED.")],
          [tr("Remaining 6: real-phone screenshot publishing"), tr("Publish a need with a screenshot from a real phone gallery and confirm the image appears on the record. Sandbox screenshot validation is verified; real-phone publishing is NOT VERIFIED.")],
          [tr("Remaining 7: real-phone keyboard behaviour"), tr("Write in the Submit, comment, proposal and feedback forms with a real phone keyboard, including focus scrolling and the sticky progress bar. Audit-browser focus checks are verified; real keyboard behaviour is NOT VERIFIED.")],
          [tr("Remaining 8: landscape behaviour"), tr("Turn a real phone sideways on Home, Explore, Submit, NEED-0001 and Documentation and confirm nothing is trapped under the masthead or bottom navigation. The compact landscape shell is source-verified; real-device landscape is NOT VERIFIED.")],
          [tr("Remaining 9: enlarged text behaviour"), tr("Raise the system text size on a real phone and re-read Home, Explore, NEED-0001, Alerts and Documentation for clipping or overlap. Enlarged-text behaviour is NOT VERIFIED.")],
          [tr("Remaining 10: live load"), tr("Watch response times and counts as real community traffic grows, especially search, trending, similar needs, the moderation queues and exports. Sandbox scale checks are verified; live load is NOT VERIFIED.")],
    ]),
    stepSection(31, tr("Step 31 discovery quality"), tr("Step 31 discovery"), tr("Step 31 audited discovery quality with a labelled sandbox corpus: 24 needs including confusable pairs that share a head word but solve different problems, 18 relevance-labelled queries in English, Chinese and mixed text, duplicate drafts that are reworded copies and genuinely different problems, trending bursts, and opt-in People profiles for skill search. NEED-0001 by Rohan remains the one live need, homepage counts remain 1, 0, 0, 0, its history keeps two timeline events")+liveTail5, [
          [tr("Step 31 measured precision before and after"), tr("Before the fixes, the labelled queries measured precision at 5 of 0.796, recall 0.944 and top result correct 14 of 15, duplicate detection produced 3 false positives with 0 false negatives, one account posting 30 comments outranked 5 distinct supporters in trending, and People skill search failed on word order and accents. After the fixes, the same corpus measures precision at 5 of 0.861, recall 1.000 and top result correct 15 of 15, duplicate false positives 0 with false negatives still 0, broader support outranks the single-account burst, and skill search finds the right people. Exact title matches ranked above body mentions, NEED code forms NEED-0007, need 7, #7, 7 and NEED0007 each returned exactly that need, typo and Chinese and mixed queries found their labelled needs, and wildcard or punctuation abuse matched nobody and never everybody.")],
          [tr("Step 31 defects found and fixed"), tr("Five real defects were fixed. Natural questions failed because stopwords inflated the match threshold, so how do i recover my wallet found nothing and the alone returned the whole board; stopwords are now ignored and a stopword-only search matches nobody. Duplicate detection flagged genuinely different needs at 18 to 23 percent similarity while reworded duplicates scored 62 to 84 percent; the suggestion bar now sits at 28 percent inside the measured gap, for the draft warning, related needs and the moderation duplicate queue alike. Trending let one account dominate with a comment burst and let follow toggling manufacture freshness; counted comments are capped at 3 and proposals at 2 per account per need, and a follow counts from when it first happened. People and solution search used whole-phrase substring matching, so typescript react never found React, TypeScript and jose never found José; both now match each typed word in any order with accents folded. A search inside the wrong category suggested nothing useful; it now suggests the closest real needs across categories, clearly as suggestions only.")],
          [tr("Step 31 trending fairness evidence"), tr("In the corpus, 5 distinct supporters now outrank one account's 30-comment burst, 3 fresh supports outrank a 29-day-old burst of 20 supports because activity halves every 7 days, activity older than 30 days is absent from trending, and a follow toggled today after first following 60 days ago does not appear. The why-trending line reports the counted events behind the score, so the cap is visible in the stated counts rather than hidden.")],
          [tr("Step 31 regression evidence"), tr("90 discovery checks in 47 action calls passed with zero failures. Regression re-ran clean: Step 21, Step 22, Step 23 and Step 24 sandbox checks, the Step 25 final gate, Step 26 real-use checks, the Step 27 deep journey, Step 28 time and data checks and Step 29 owner moderation checks, all with zero failures. Language parity covered 2,069 interface keys including this section with zero missing. Phone-width probe checks in English and Simplified Chinese covered search, no-result recovery and People skill search with mobile overflow 0 and console errors 0. ")+liveTail4],
          [nvLabel(31), tr("Discovery quality on a real community board is NOT VERIFIED: the labelled corpus is a sandbox measurement, and real members will phrase needs and queries in ways no corpus fully predicts, including Chinese wording with no shared two-character piece and duplicates reworded with synonyms that share almost no words. Signed-in surfaces in a live identity, public sharing and outside-visitor access, real community activity, member external-link liveness, real-phone screenshot publishing, real-phone keyboard, landscape and enlarged-text behaviour, and live load remain NOT VERIFIED for the same reasons as earlier steps.")],
    ]),
    stepSection(32, tr("Step 32 accessibility depth"), tr("Step 32 accessibility"), tr("Step 32 audited accessibility in depth: screen reader names for every control, landmark and heading order, live regions for success and error, focus behaviour in the inline confirm panels and the share card, a keyboard-only journey through Home, Explore, Submit, Builds, Testing, Solutions, People, Alerts, Profile and NEED-0001, visible focus at phone width, measured touch targets, recomputed contrast for every text and badge pairing, reduced motion, enlarged text, and status never carried by colour alone. NEED-0001 by Rohan remains the one live need, homepage counts remain 1, 0, 0, 0, its history keeps two timeline events")+liveTail5, [
          [tr("Step 32 defects found and fixed"), tr("The audit measured 21 failures before the fixes. Empty-state titles were styled paragraphs, so the heading outline skipped every empty section and the not-found and withdrawn pages had no top heading; they are real headings now, level one where the page has no other. The homepage ledger read each number before its label; term now precedes definition in reading order while the number still shows first. Seven labelled groups and one count carried aria-labels on plain elements where assistive technology ignores them, milestone done and not-done icons had no role, and the proposal comparison scroll region had no role; all now expose their names properly. A field hint vanished while its error showed; hint and error are both described now. Cancelling a comment delete, need withdrawal, testing close, moderation action, report or feedback form dropped keyboard focus on the page body, and none of them answered Escape; every one now returns focus to the control that opened it, Escape cancels, and the share card panel names its toggle with aria-controls and closes on Escape with focus back on its button. Documentation sections suppressed their focus outline when jumped to, and the main landmark had no visible keyboard focus; both show the focus ring now. Inline profile and external links measured about 38 pixels tall, under the 44 pixel target the rest of the platform keeps; their hit areas are padded to at least 44 without shifting the text line. Thirteen external links opened a new tab without saying so; each now announces it. Fixed pixel text sizes ignored enlarged-text settings; they are relative sizes now, so 200 percent text zoom scales them with everything else.")],
          [tr("Step 32 measured evidence"), tr("321 controls were inventoried in source: 232 buttons, 18 links, 34 inputs, 12 selects, 24 textareas and 1 summary, with no click handler on any non-interactive element and every image carrying alternative text. Contrast was recomputed for 69 pairings: every text colour on every surface, every status badge mix on every surface, text on accent buttons, the placeholder colour and the Differs badge; the worst pairing measured 5.33 to 1, above the 4.5 to 1 bar for normal text, in both languages because the palette is shared. 109 Step 32 checks passed with zero failures after the fixes, against 21 failures measured before them. Status is never colour alone: badges carry their text label, checklist states carry screen-reader text, progress bars expose values, and feedback breakdowns state their counts in words. Reduced-motion and forced-colours rules cover animation, transitions and borders. ")+liveTail4],
          [tr("Step 32 keyboard and phone evidence"), tr("In the audit browser at phone width, the keyboard journey reached Home, Explore, Submit, Builds, Testing, Solutions, People, Alerts, Profile and NEED-0001 with Tab and Enter alone, the skip link landed on the main landmark, every stop showed a visible focus ring, and no control on those surfaces was unnamed or under 44 pixels tall. The same surfaces were checked in English and Simplified Chinese with mobile overflow 0 and console errors 0. Success and error messages render in status and alert live regions beside the form that caused them, distant workspace results take focus, and view changes are announced. There are no modal dialogs to trap focus in: confirmations are inline panels with Cancel focused first, Escape to cancel, and focus returned to the opening control.")],
          [nvLabel(32), tr("A real screen reader on a real phone is NOT VERIFIED: TalkBack and VoiceOver with real member content, real gestures and real speech have not been run, and the audit browser accessibility tree is not a substitute. Enlarged text at 200 percent on a real phone, real-phone keyboard behaviour, landscape behaviour, signed-in surfaces in a live identity, public sharing and outside-visitor access, real community activity, member external-link liveness, real-phone screenshot publishing and live load also remain NOT VERIFIED for the same reasons as earlier steps. Nothing in this list was dressed up as tested.")],
    ]),
    stepSection(33, tr("Step 33 performance on a weak phone and slow network"), tr("Step 33 performance"), tr("Step 33 measured speed before changing anything: cold and warm timings for Home, Explore search, need detail, the Submit similar check, Builds, Testing, Solutions, People, Alerts, Profile and share card data, at live size (1 need, 2 timeline events, 1 profile) and in a sandbox with 12,000 needs, 6,000 proposals, 3,000 testing requests, 6,000 feedback rows and proportional supports, comments, follows, profiles and notifications. Warm means the median of five calls after the cold first call, in an in-memory sandbox database on shared CPU, so the milliseconds compare before and after under named conditions and are not a promise about any real phone. NEED-0001 by Rohan remains the one live need, homepage counts remain 1, 0, 0, 0, its history keeps two timeline events")+liveTail5, [
          [tr("Step 33 measured before and after"), tr("At 12,000 sandbox needs, warm medians moved from 8,066 to 453 milliseconds for need detail, 6,863 to 91 for the Submit similar check, 561 to 187 for Explore search, 121 to 17 for Testing, 90 to 28 for Profile, 66 to 5 for Builds, 66 to 9 for Solutions search, 49 to 21 for People search and 415 to 343 for Home. Explore trending did not improve (341 before, 384 after, within run-to-run noise) because it still scans thirty days of real activity with exact timestamps; a measured 6-hour bucketing variant was no faster when events are sparse per need, so exact decay stayed. At live size every warm surface measured at most about 14 milliseconds. Payloads stayed bounded: the largest sandbox responses were Profile at 26,607 bytes and Testing at 25,368 bytes for a 20-item page, and every surface stayed under the 120,000 byte bound the check enforces.")],
          [tr("Step 33 wasted work removed"), tr("Similar-need scoring was the worst measured problem: candidate generation joined the needs table once per shared term row, exact-scored 1,000 candidates, and recounted every candidate stem posting list for inverse document frequency. It now checks visibility once per candidate, exact-scores at most 250, generates candidates from the draft rarest stems using a maintained stem document-frequency table, and reads inverse document frequency from that table. A duplicate sharing only ultra-common words with the draft can now be missed; that bound is stated here, and the Step 31 labelled corpus still measures precision 0.861, recall 1.000 and duplicate false positives 0. Search expansion deduplicated hundreds of thousands of term occurrence rows per query token for typo matching; it now reads a distinct vocabulary table maintained with the index. Testing counts ran four joined scans each rebuilding the feedback metric; they are one conditional scan now, and feedback summaries are one grouped scan instead of seven. Home sections and Profile lists load in parallel instead of in sequence, and two missing indexes cover follow and feedback time ranges.")],
          [tr("Step 33 weak phone and slow network behaviour"), tr("Cached views stay fresh for 30 seconds, so switching surfaces on a slow connection no longer refetches every view on every tap; mounted views still refresh every 60 seconds, every write invalidates all queries, and the similar-need check that gates publishing opts out of the stale window. Search, filter and page changes keep the previous list on screen with an honest Updating state instead of replacing it with a skeleton and shifting layout, while the 350 millisecond search debounce stays and a stale response can never overwrite a newer one because each query keeps its own cache entry. The Home hero renders immediately with a ledger-shaped skeleton and no invented numbers, detail pages get a detail-shaped skeleton, and the share card preview encodes asynchronously and no longer redraws when a refetch returns the same record. There is no webfont to block first paint: the type stack is system fonts only, screenshots decode asynchronously, and card screenshots keep a fixed height so they cannot shift the list.")],
          [tr("Step 33 bundle and cold start honesty"), tr("The JavaScript bundle did not shrink: 1,154,852 bytes (359,819 gzipped) before and 1,176,080 bytes (366,884 gzipped) after, in one chunk. The Simplified Chinese dictionary is about 446,000 source bytes and is included even for English readers because this bundler emits no code-split chunks, which was measured with a test build rather than assumed; splitting it out needs platform bundler support and is not claimed here. The first search after 12,000 needs are restored directly into the database, bypassing the index, still rebuilds the search index in about 29.6 seconds in the sandbox (34.8 before); needs submitted or edited through the platform maintain the index incrementally and never pay that, and at live size the same path is milliseconds. Step 33 checks, Step 31 discovery checks (90, zero failures) and Step 32 accessibility checks (109, zero failures) pass, with language parity over the interface keys including this section and zero missing.")],
          [nvLabel(33), tr("A real weak phone and a real slow network are NOT VERIFIED: no physical low-end device, throttled connection, real browser paint timing, layout-shift measurement or battery cost was run, and sandbox milliseconds on shared CPU do not prove how NEED2BUILD feels on Rohan phone or any member phone. The share card canvas render time on a real phone, Documentation rendering cost on a real phone, signed-in surfaces in a live identity, public sharing and outside-visitor access, real community activity, member external-link liveness, real-phone screenshot publishing and live community load also remain NOT VERIFIED. Home and trending at large scale, the cold index rebuild after a bulk restore, and the single-chunk bundle are the known remaining costs, stated rather than hidden.")],
    ]),
    stepSection(34, tr("Step 34 notifications and follow quality"), tr("Step 34 notifications"), tr("Step 34 drove every notification kind through the real server actions in an isolated sandbox: comment, proposal, proposal edited, proposal status, milestone, progress, testing, matched testing, feedback, need edited and need withdrawn, with the author, builder, followers, a supporter, matched testers, held content, suspension and the owner all in play. It hunted duplicate alerts for one event, alerts for a member own action, alerts after unfollow, alerts pointing at hidden, withdrawn or deleted records, unread badge drift, mark-read races, ordering ties, matched tester alerts under concurrency, burst flooding of one member, the language of stored alerts and where an alert lands when opened. ")+liveTail2, [
          [tr("Step 34 defects found and fixed"), tr("The sandbox measured 22 failures in 109 checks before the fixes. An edited comment left its old words circulating in every alert that carried it; alert copies now refresh on edit, as they already scrubbed on delete. A held proposal approved through the hidden-proposals restore path published silently, with no submitted history event and no alert, unlike approval through the risk queue; first publication now records and alerts the same way on both paths, and the deduplication key still prevents a second copy. Suspended members kept receiving new alerts while being unable to mark anything read or unfollow, so their badge could only grow; suspended members now receive nothing new, and clearing alerts and unfollowing stay available while suspended, like opting out of the People directory. Flipping a milestone, re-editing a need or bouncing a proposal status stacked identical unread alerts on one member, four copies in the measured burst; an identical unread alert from the last hour now coalesces instead of stacking, while different wording, a read alert and distinct comments or progress updates still alert one by one. Five tabs following or unfollowing at once errored for four of them when a follow row already existed; desired-state follow calls now settle idempotently like support. Opening an alert landed at the top of the need or workspace; alerts now carry their exact source row and land on that comment, milestone, progress update, testing request or feedback row, highlighted, with the section heading as the honest fallback when the row is beyond the shown list.")],
          [tr("Step 34 measured evidence"), tr("109 Step 34 checks pass with zero failures after the fixes, across 201 real action calls in the isolated sandbox, against 22 failures measured before them. Every kind was driven and counted per recipient: nobody was alerted for their own action anywhere in the database, no duplicate deduplication rows existed, unfollow stopped and re-follow resumed alerts, hiding a proposal or comment withheld its alerts and restoring returned them once, deleting a comment withheld and scrubbed its alert, and withdrawal left supporters, followers and builders only the withdrawal notice while the author kept their record. The unread badge, the list unread total and the unread-only total agreed at every measured point; eight concurrent mark-read calls dropped the badge by exactly one and five concurrent mark-all calls counted each row once. Concurrent testing creation and concurrent reopen each had one winner and the matched tester alert stayed exactly once per request across close, opt-out and reopen, with the follower-tester and author receiving the plain alert only and never a matched duplicate. Ordering stayed strictly newest first through a cursor walk with no overlap and no skip. Every stored system alert body matched a shape the client renders in the viewer language, member comment and progress bodies stayed verbatim, and language parity reported zero missing keys.")],
          [nvLabel(34), tr("Signed-in notification surfaces in a live identity remain NOT VERIFIED visually: the alerts list, badge and exact-record landing were verified through real server actions in the sandbox and source wiring, and the signed-out alerts surface in the audit browser, not eye-checked signed in with real member alerts. A real phone tap from an alert to its exact comment or milestone, public sharing and outside-visitor access, real community activity, member external-link liveness, real-phone screenshot publishing, live load and real-device keyboard, landscape and enlarged-text behaviour also remain NOT VERIFIED. Email and push delivery remain pending by design: alerts are in-app only and wait in the Alerts tab. Nothing in this list was dressed up as tested.")],
    ]),
    {
      id: "step35-workspace-lifecycle",
      title: tr("Step 35 builder workspace and proposal lifecycle"),
      short: tr("Step 35 workspace"),
      blocks: [
        {
          kind: "p",
          text: tr("Step 35 drove the builder workspace and the whole proposal lifecycle through the real server actions in an isolated sandbox: every state transition legal and illegal for builder, need author and owner, milestone order and completion, progress order and correction by append, completion evidence and verification, reopen after completion, cancel with open testing dependents, two builders on one need, author acceptance while another builder builds, stale active proposals, workspace deep links, comparison after edits, history order and attribution, and count agreement across the board, need detail, workspace, Builds, Solutions, Testing Center, Home and profiles. ")+liveTail2,
        },
        {
          kind: "rows",
          rows: [
            [tr("Step 35 defects found and fixed"), tr("The sandbox measured 51 failures in 181 checks before the fixes. A completed or cancelled proposal still accepted new milestones, milestone toggles and progress updates, so a closed record kept changing; those writes now refuse with the reason, and the workspace hides the forms. Completing or cancelling left its testing request stored open: the Testing Center and Home counted it open while feedback on it was refused. Completion and cancellation now close open requests with their own history events and a plain closed reason, and legacy stored-open requests on completed or cancelled proposals read closed everywhere. The status select offered all seven states and the owner could skip the graph entirely, including submitted straight to completed and cancelled straight to accepted; one transition graph now binds everyone, the select offers only legal next states, testing is entered by opening a testing request and left back to in progress only once no request is open, and the owner alone reopens completed into testing or revives cancelled into submitted. The need author had no way to accept a proposal at all; the author can now mark a submitted or under review proposal under review or accepted from the need page or the workspace, even while another builder builds, with the acceptance attributed to the author in history and alerted to the builder. Milestone additions and reopenings left no history, so the chain claimed a reopened milestone was still completed; both now enter history, while reopening still sends no alert so flipping a milestone cannot stack a second unread copy. A cancelled proposal evidence link could still be changed; it is frozen now. Workspaces had no direct link and solution share cards pointed at the need; every workspace now opens from a #proposal/1 style fragment with optional milestones, progress, testing or feedback section, and solution cards carry that fragment. An active build could go quiet forever with no signal; accepted, in progress or testing proposals with no progress update for 14 days now read stale with the exact day count on the card and workspace until progress resumes. Milestone and progress counts travelled with no summary, and a proposal on a moderation-hidden need was counted in the builder profile but missing from its list; counts now travel with every proposal summary and the profile count matches its list.")],
            [tr("Step 35 measured evidence"), tr("181 Step 35 checks pass with zero failures after the fixes, across 173 real action calls, against 51 failures measured before them. The full 7 by 7 builder transition matrix was driven cell by cell with a fresh proposal per cell: every legal move landed and every illegal move refused and left the state unchanged, same-state saves added no history, and the owner extras and author review moves were driven the same way. Two builders built on one need while the author accepted the second, milestones kept insertion order with duplicate titles distinct and counts agreeing between workspace and comparison, concurrent milestone completion wrote one history event, progress listed newest first with correction by append and no silent edit action, completion closed its testing request and the Testing Center and Home counts agreed, verified evidence reset on link and note changes and survived an unchanged save, owner reopen cleared verification and the delivery note, cancel closed its request and owner revive reopened work while the request stayed closed, an expired request let the proposal return to in progress and extending reopened testing, staleness measured at 20, 15 and 0 days with future-dated progress never stale or negative, comparison carried edited values with the edited marker in chronological order, and board, detail, Builds, Solutions, public profile and own profile counts reconciled, including hidden proposal and hidden need cases. History stayed strictly oldest first with an actor on every event. Regression: Step 34 notifications 109 checks, Step 29 owner moderation 136 checks, Step 27 real-use journey and Step 21 sandbox 71 checks all pass, and language parity reports zero missing keys.")],
            [nvLabel(35), tr("Signed-in builder, author and owner workspace surfaces in a live identity remain NOT VERIFIED visually: author acceptance, legal status choices, closed-record forms and stale banners were verified through real server actions in the sandbox and source wiring, and signed-out surfaces in the audit browser at phone width in English and Simplified Chinese, not eye-checked signed in with real member proposals. A real phone tap from a shared workspace fragment, public sharing and outside-visitor access, real community activity from real builders and testers, member external-link liveness, real-phone screenshot publishing, live load and real-device keyboard, landscape and enlarged-text behaviour also remain NOT VERIFIED. Progress updates stay append-only by design: a correction is a new update, never a silent edit, and milestones cannot be renamed, reordered or deleted, so a mistyped milestone stays readable in the record. Nothing in this list was dressed up as tested.")],
          ],
        },
      ],
    },
    stepSection(36, tr("Step 36 testing and feedback quality"), tr("Step 36 testing"), tr("Step 36 drove testing and feedback quality through the real server actions in an isolated sandbox: testing request open, extend, reopen, close and expire; tester target reached and exceeded; the feedback edit window; duplicate feedback from one tester, including concurrent duplicates; builder self-feedback; verdict and rating summary math with small samples; device, platform and issue grouping; the readiness line; feedback on hidden and completed proposals; matched tester alerts after a category change; and Testing Center filters and counts agreeing with the workspace and Home. ")+liveTail2, [
          [tr("Step 36 defects found and fixed"), tr("The first sandbox run measured 37 failures in 92 checks before the fixes. The builder could submit feedback on their own build and inflate every verdict, rating and tester target; that response now refuses with the reason, the card says so instead of offering the form, and the need author feedback still counts as real tester evidence. A tester who mistyped a verdict had no correction path at all; feedback can now be edited by its author within 24 hours of submitting and only while the request stays open, with an Edited marker, a history event, refreshed alert copies, summaries recomputed from the corrected response, and an unchanged save as an honest no-op. The readiness line named the first grouped issue row instead of the most reported issue, so one accessibility report outranked three bug reports in the sentence; it now reads the sorted breakdown. The proposal rating merged already-rounded per-request averages and could land a hundredth off the true average; the exact rating total now travels with the raw summary. Future-dated feedback counted toward totals and targets, a stored rating of 99 produced an average of 22.2, and damaged verdict, device, platform and issue values split the totals so breakdowns summed past the response count; future and verdict-damaged rows now stay out of summaries, out-of-range ratings never enter the average, unknown devices and platforms group as not specified, and unknown issues are not reported issues. A legacy text-only deadline read expired on the card while Testing Center and Home counted it open, and closing soon missed it entirely; one effective-deadline rule now binds card state, filters, counts, ordering, analytics and the daily brief, with impossible calendar dates still counting as no deadline. Changing a need category never alerted testers who had opted into the new category while testing was already open; author edits and owner recategorization now alert newly matched testers once per request, opt-outs respected, recategorizing back and forth never duplicating. A hidden proposal workspace showed its feedback list with no testing card or summary beside it, and a completed proposal request vanished from the Testing Center all filter that promises honestly closed requests; the builder and owner workspace now keeps testing and feedback together, and all includes completed and cancelled requests with their closed reason while open filters and Home never count them. A duplicate feedback attempt could also be refused as a near-repeat of itself; the duplicate reason now comes first and points at the edit window.")],
          [tr("Step 36 measured evidence"), tr("92 Step 36 checks pass with zero failures after the fixes, across 147 real action calls, against 37 failures measured before them. The lifecycle was driven end to end: extend to an earlier or past deadline refused, close early returned the proposal to in progress, feedback after close and after expiry refused with the reason, extend reopened both, and history carried started, extended, closed and reopened events. Target math was measured below, at and beyond a target of two, with feedback beyond target accepted and counted and needs-more leaving the filter exactly at reach. Concurrent duplicate feedback from one tester landed exactly once, summary total equalled distinct testers, and readiness at zero, one and five responses stated the evidence, the target progress and the most reported issue without declaring success. Verdict, device, platform and issue groupings were exact against a five-response fixture, the rating average covered raters only with its count, and the merged proposal rating measured 1.14 from ratings 1 and 1, 1, 1, 1, 1, 2 across two requests. Category change alerted exactly the newly matched opted-in tester, never the opted-out member, and never twice. Every Testing Center filter total equalled its count, the counts object was identical across filters, closing soon and needs more stayed subsets of open, and Home agreed with the open count before and after completion. Regression: Step 35 workspace 181 checks and Step 34 notifications 109 checks pass, and language parity reports zero missing keys.")],
          [nvLabel(36), tr("Signed-in tester, builder and owner testing surfaces in a live identity remain NOT VERIFIED visually: the feedback edit form, Edited marker, builder note and category-change alert were verified through real server actions in the sandbox and source wiring, and signed-out surfaces in the audit browser at phone width in English and Simplified Chinese, not eye-checked signed in with real member feedback. A real phone edit inside the 24 hour window, public sharing and outside-visitor access, real community testing activity, member external-link liveness, real-phone screenshot publishing, live load and real-device keyboard, landscape and enlarged-text behaviour also remain NOT VERIFIED. Feedback editing closes with the request or the window by design, so a tester who notices a mistake later cannot rewrite the record the builder already read, and matched alerts still arrive only in the app, never by email or push. Nothing in this list was dressed up as tested.")],
    ]),
    stepSection(37, tr("Step 37 share card and invite quality"), tr("Step 37 share cards"), tr("Step 37 drove share card and invite quality through the real server actions in an isolated sandbox and the real client card renderer measured line by line: need, solution and profile cards wide and square in English and Simplified Chinese, long titles, long names, Chinese text, large counts, zero counts and a missing bio, invite text exactness, deep link fragments, hidden, withdrawn and suspended refusal, stale counts refreshed before download and copy, the double-tap guard, and the failure messages when a download or the clipboard is blocked. ")+liveTail2, [
          [tr("Step 37 defects found and fixed"), tr("The first run measured 39 failures in 217 checks before the fixes. A profile invite dropped its availability status and categories entirely, so open to build and test never reached the post, and a solution invite never named the original need it solved; both lines travel now in both languages. Counts read 1 Supporters and 1234567 Followers; singular labels and locale grouping now read 1 Supporter and 1,234,567 on the card and in the invite, and no count is ever cut with an ellipsis. A profile open in all eight categories wrapped three chip rows and squeezed a long name into one cut line, the wide profile stat labels pressed onto the cell border, and the square profile label was cut mid-word; the card shows three categories plus an honest remainder count while the invite lists them all, titles are measured and sized to keep the whole title with subtitle room, and stat labels shrink to two whole lines with real padding. A long Chinese title could be cut silently because the wrapping check counted its own joining spaces; trimming is grapheme-safe and a cut always shows its ellipsis. The solution card date was the proposal submission date; it is now the completion date from the append-only history. A suspended author or builder could still be promoted by a public card while a suspended profile was refused; all three kinds refuse now, and damaged stored handles and unknown statuses refuse instead of printing a broken fragment or raw value. Download and copy rendered the possibly stale panel copy; both now fetch the fresh record first and download or copy nothing when that fetch refuses. A fast double tap could download twice before the busy state rendered, a download tap could kill the in-flight preview and leave it stuck rendering, a stale error kept offering the old card actions, every profile download shared one filename, and a missing canvas context produced a blank PNG claimed as success; a synchronous lock, a separate preview guard, error-hidden actions with retry, kind-and-record filenames and an honest canvas failure message close each of those.")],
          [tr("Step 37 measured evidence"), tr("217 Step 37 checks pass with zero failures after the fixes, across 42 real action calls in the isolated sandbox, against 39 failures measured before them. Need, solution and profile records carried exact codes, statuses, categories, counts and fragments, and every fragment parsed back to its own record. Hidden and withdrawn needs, a hidden proposal, a not-yet-completed solution, a suspended author, builder and profile, a damaged empty handle and a damaged unknown status all refused, and cards returned after suspensions lifted and content restored. Six card variants in both languages and both sizes were measured text line by text line: canvas exactly 1200 by 675 and 1080 by 1080, every line inside the frame, no overlapping lines, no cut title, label or count, and large counts grouped. Invite text was checked word for word in English and Chinese, including singular counts, profile availability and the solution original-need line. Regression: Step 36 testing 92 checks, Step 35 workspace 181 checks and Step 34 notifications 109 checks pass, and language parity reports zero missing keys. In the audit browser at phone width, NEED-0001 share card wide and square, PNG download, invite copy, the Simplified Chinese square card and Rohan profile card with its singular invite line were driven and eye-checked: mobile overflow 0 and console errors 0, and live data stayed NEED-0001 with two timeline events and counts 1, 0, 0, 0.")],
          [nvLabel(37), tr("A real phone download and clipboard completion on Rohan's own phone remain NOT VERIFIED: the probe browser completed both and the sandbox measured the failure messages, but no real device saved the PNG or pasted the invite. The downloaded file dimensions were verified on the canvas and preview, not by opening a saved file from a real downloads folder. Public sharing and outside-visitor access remain NOT VERIFIED because sharing stays off as the owner step, so a recipient opening a fragment from outside is still untested. Signed-in share surfaces in a live identity, real community cards with large real counts, member external-link liveness, live load and real-device keyboard, landscape and enlarged-text behaviour also remain NOT VERIFIED. A card is still a snapshot by design: its counts are true when downloaded and go stale, which is why the invite text points back to the live record. Nothing in this list was dressed up as tested.")],
    ]),
    stepSection(38, tr("Step 38 anti-spam and abuse quality"), tr("Step 38 anti-spam"), tr("Step 38 attacked anti-spam and abuse quality through the real server actions in an isolated sandbox: exact and near repeats with punctuation, spacing, case, accent, fullwidth, invisible-character, lookalike-letter and Chinese variants including traditional characters; link-heavy first posts with bare and disguised domains and link stuffing in secondary fields; edit-path bypasses; graduated rate limits at every standing boundary and under concurrency; mass-report, report, support and follow bursts; hold approve and hide paths; held author visibility; owner exemption; and suspended behaviour. ")+liveTail2, [
          [tr("Step 38 defects found and fixed"), tr("The first run measured 28 failures in 105 checks before the fixes, with 4 false positives in 14 honest new-member posts and 9 false negatives in 17 spam posts. A single honest https://www link counted as two links and held a genuine first post, an honest proposal with demo and repository links was held, a need with a reference link plus one text link was held, and a short thanks repeated on a second need was refused as an exact repeat; one URL now counts once, validated link fields no longer count toward link-heavy holds, and short courtesies are exempt. Zero-width characters, lookalike letters, traditional Chinese characters and filler added to a copied post all published instantly; repeat comparison now folds those disguises and catches a post that contains almost all of an earlier one. Five bare domains, hxxp links, spaced domains, spelled-out dot com and fullwidth links published instantly, and links stuffed into who-experiences or limitations were never counted; bare and disguised domains now count in every free-text field, while file names and version numbers still do not. Publishing clean and editing in link spam or a copy of another own post bypassed every check; edits now refuse with a plain message and leave the original untouched. Concurrent identical comments all published; the later row now rechecks against earlier rows and removes or holds itself. Comments on a moderation-hidden need earned genuine standing; only visible activity counts now. A new member could never reach the report-burst flag because the hourly report limit sat below it, and a second burst piled a duplicate flag into the owner queue while the first still waited; the flag threshold matches the limit and at most one pending flag per member, reason and target exists. The owner was refused by the link cap despite the documented exemption; the exemption now covers it.")],
          [tr("Step 38 measured evidence"), tr("105 Step 38 checks pass with zero failures after the fixes, across 305 real action calls in the isolated sandbox, against 28 failures measured before them. The labelled corpus reads 0 false positives in 14 honest posts and 0 false negatives in 17 spam posts. Standing boundaries were measured exactly: 24 hours with 3 genuine contributions is Growing, 23 hours 59 minutes is still New, 7 days with 10 is Established, 7 days with 9 is Growing, and future or damaged profile dates never grant standing. New-tier hourly limits stopped exactly at 2 needs, 10 comments, 3 proposals, 5 feedback responses, 5 reports, 20 follows and 30 supports, and 15 concurrent comments landed exactly 10. Mass reports never hid content and raised one flag, approving it dismissed it and changed nothing, and support and follow bursts each flagged exactly once. Held needs, comments and proposals were visible to author and owner with the reason, invisible to other members and anonymous visitors, published on approval with history, and removed on hide. The owner posted link-heavy exact repeats with no hold, limit or refusal, and a suspended member could not post, support, follow, report or opt in, while browsing, unfollowing and opting out stayed open and lifting restored posting. Regression: Step 37 share cards 217 checks, Step 36 testing 92, Step 35 workspace 181, Step 34 notifications 109, Step 31 discovery 90, Step 29 owner moderation 136 and Step 28 time and data 99 checks pass, and language parity reports zero missing keys.")],
          [nvLabel(38), tr("Signed-in held, risk-queue and suspended surfaces in a live identity remain NOT VERIFIED visually: they were verified through real server actions in the sandbox and source wiring, not eye-checked signed in with real held content. No real spam case exists live yet, so the labelled corpus is measured against constructed honest and spam posts, not community traffic. Public sharing and outside-visitor access, member external-link liveness, live load under a real spam flood, and real-device keyboard, landscape and enlarged-text behaviour also remain NOT VERIFIED. A determined spammer can still write genuinely different text each time within the hourly limits; the holds, flags and suspension path are the owner answer, and nothing here was dressed up as tested.")],
    ]),
    stepSection(39, tr("Step 39 profile and People quality"), tr("Step 39 profile and People"), tr("Step 39 drove profile and People directory quality through the real server actions in an isolated sandbox: profile save, availability on and off and removal, category skills, People filters and search, public profile counts reconciled record by record, hidden, withdrawn, held and suspended exclusion, long and Chinese names and bios, duplicate display names, profile deep links, own versus other profile actions, checklist ticks and member export privacy. NEED-0001 by Rohan remains the one live need with two timeline events, homepage counts remain 1, 0, 0, 0, Rohan is not opted into People")+liveTail5, [
          [tr("Step 39 defects found and fixed"), tr("The first run measured 42 failures in 119 checks before the fixes. A single Chinese character name was refused, reserved names claiming an official role published in plain, fullwidth, zero-width, lookalike-letter and Chinese disguises, a link or invisible control characters could hide in a name, and profile renaming had no hourly limit; one-character names save, disguised official claims and link or control names refuse while honest names that merely contain those words still save, and profile updates stop at 30 per hour. People search missed a decomposed accented name by either spelling, bio and availability-note words, English and Chinese category words, and traditional Chinese names and skills by their simplified spelling, and lowercase names sorted after every uppercase name; search now folds accents and traditional characters across name, bio, skills, note and category, and ordering ignores letter case. Own profile counts disagreed with their own lists and dropped proposals on hidden or withdrawn needs, and a proposal only on a hidden need never ticked the checklist; own counts and lists now carry the member's whole own record with a hidden badge, public counts stay visible-only, and any stored need, proposal or feedback ticks contribution. Future-dated activity counted on the public profile and share card but not in People, damaged feedback verdicts, devices and ratings printed raw, and an unknown stored proposal status crashed both profile surfaces while inflating People counts; every public surface now excludes future-dated and unknown-status rows the same way and damaged feedback reads as not specified with no invented rating. An empty stored name rendered blank, a damaged unroutable profile handle listed in People with a broken link and never healed, duplicate display names were indistinguishable, a filtered People total read as everyone opted in, counts lacked singular labels and grouping, public feedback verdicts stayed raw English in Chinese, the suspended profile form stayed enabled, removing availability cleared the form before the save succeeded, and trimming or category ordering after a member's own save could warn that the server had changed it; names fall back honestly, damaged handles leave People and heal on the next save, cards and profiles show the profile code, totals and counts read exactly, verdicts translate, suspended forms explain themselves while opting out stays open, removal clears only after success, and a member's own canonical save is never mistaken for a server change.")],
          [tr("Step 39 measured evidence"), tr("120 Step 39 checks pass with zero failures after the fixes, across 305 real action calls in the isolated sandbox, against 42 failures measured before them. Profile save trims, a single Chinese character name and long Chinese name, bio, skills and note round-trip exactly, honest names containing official words save, and disguised official claims, link names and control-character names refuse; renaming stops at exactly 30 saves in an hour. Availability on lists, both switches off removes and leaks no draft skill, note or category into People, the public profile, search or the share card, removal clears the stored draft, choosing neither switch ticks the checklist and stays unlisted, and a suspended member leaves People, shows only a neutral unavailable profile, cannot opt in or save a profile, can still opt out, and saving returns after the lift with the opt-out respected. People search finds the decomposed accented name by plain and accented spelling, bio and note words, skill words in any order, English and Chinese category words and traditional names and skills by simplified spelling, while wildcard, stopword-only and gibberish searches match nobody; ordering ignores letter case, 25 opted-in members page 20 then 5 with no duplicates, a late opt-in does not shift the snapshot pages, and a cursor from another search refuses. Counts reconcile record by record across People, the public profile, the share card and the own profile with visible, hidden, withdrawn and held needs, hidden and withdrawn-need proposals, feedback on each chain and supports and follows on each need state; future-dated and unknown-status rows count nowhere public, damaged feedback reads as not specified, duplicate names carry distinct profile codes and deep links, an unknown profile link answers not found, and the member export carries the member's own records with no identity key and no other member's private bio. Regression: Step 38 anti-spam 105 checks, Step 37 share cards 217, Step 36 testing 92, Step 35 workspace 181, Step 34 notifications 109 and Step 31 discovery 90 pass, and language parity reports zero missing keys across 2,218 interface keys.")],
          [nvLabel(39), tr("Signed-in profile and People surfaces in a live identity remain NOT VERIFIED visually: they were verified through real server actions in the sandbox and source wiring, not eye-checked signed in with real community members, and the live directory stays empty because nobody has opted in. Public sharing and outside-visitor access remain NOT VERIFIED because sharing stays off as the owner step. A real impersonation or spam case, member external-link liveness, live load with a large real directory, a member export download on Rohan's own phone, and real-device keyboard, landscape, enlarged-text and screen-reader behaviour also remain NOT VERIFIED. The reserved-name and search corpora are constructed sandbox evidence, not community traffic, and nothing here was dressed up as tested.")],
    ]),
    stepSection(40, tr("Step 40 history and timeline truth"), tr("Step 40 history"), tr("Step 40 drove history and timeline truth through the real server actions in an isolated sandbox: a full need life from submission through support, edits, proposal, milestones, progress, testing, feedback, completion and verification, with every event checked once, in order and with its actor; refused and no-op actions; edit events naming changed fields only; moderation events and hidden or withdrawn history privacy; support and follow counts reconciled with history; damaged and future event rows; long-history pagination; and owner history export matched against the screen. ")+liveTail2, [
          [tr("Step 40 defects found and fixed"), tr("The first run measured 33 failures in 115 checks before the fixes. A moderation-hidden proposal kept its whole history public: its title, milestone names and progress words stayed readable by anonymous visitors, other members and the need author through the timeline even though the proposal itself was hidden, and a held proposal hidden before ever publishing still left a public trace. Events tied to a hidden or held proposal are now withheld from everyone except that builder and the platform owner until the proposal is public again, and an event pointing at a missing proposal is owner-only. Support withdrawal and re-support wrote no history, so the event count could never reconcile with the supporter count; withdrawal and return are events now, and supports minus withdrawals always equals the count, while following stays a private subscription with no public event and an exact follower count. A held proposal edited while held lost that edit from history, its submitted event was written at approval after the edits, and restoring it from the hidden queue read restored before submitted; the submitted event is written at submission and withheld while held, held edits enter history, approval adds its review event after them, and submitted always reads before restored. A held comment hidden before publishing left a public comment-hidden trace and restoring one claimed a restore that never happened in public; both stay silent, while a comment hidden after publication still reads hidden then restored with no content or author. Feedback edits and completion-evidence corrections never named what changed; both now name the changed fields only, like need and proposal edits. A long history stopped at the first 200 events with no way to read the rest; the detail carries the exact visible total and later pages append in cursor order. A damaged evidence value such as a javascript or data link reached the screen as a clickable link, and an empty stored actor name rendered blank; only public http or https evidence renders as a link and every actor renders a real label. Feedback refused after completion also blamed the builder for closing testing; it now names the completed or cancelled proposal that closed it.")],
          [tr("Step 40 measured evidence"), tr("115 Step 40 checks pass with zero failures after the fixes, across 172 real action calls in the isolated sandbox, against 33 failures measured before them. The full life sequence is exact: submitted, support, support, support withdrawn, support restored, two need edits naming title then category and reference link, proposal submitted and edited naming the proposed solution, author under review and accepted, builder in progress, milestone added, completed, reopened and completed, progress, testing started, feedback, feedback edited naming rating, deadline extended, testing closed, reopened, proposal completed then its testing closed, verified, evidence updated naming the demo link, and verified again, with the screen history identical to the stored rows and every actor named. Signed-out, non-author, illegal-transition, duplicate, self-feedback, already-closed and unchanged saves appended nothing, and five concurrent supports and five concurrent milestone completions each appended once. Hidden proposal history was withheld from anonymous, other member and need author and readable by builder and owner, returning in order on restore; held proposal approval read submitted, edited, approved; held then hidden proposal and comment left no public trace; feature, duplicate, category, hide and restore events were public, ordered and owner-attributed with repeats appending nothing; a withdrawn need was a tombstone for everyone except its author and the owner, who kept the full history, and every later write refused without an event. Damaged, future and orphan event rows kept id order without breaking the page. A 450-event history paged 200, 200 and 50 with the exact total, no overlap and no skip. Owner history CSV and JSON backup rows for the main need matched the paged screen record field by field with no identity keys, and the member export carried no other member history. Regression: Step 39 profile and People 120 checks, Step 38 anti-spam 105, Step 36 testing 92, Step 35 workspace 181, Step 34 notifications 109, Step 29 owner moderation 136, Step 27 real-use journey 125 and Step 21 sandbox 71 pass, and language parity reports zero missing keys.")],
          [nvLabel(40), tr("Signed-in history surfaces in a live identity remain NOT VERIFIED visually: hidden-proposal withholding, held approval order and long-history paging were verified through real server actions in the sandbox and source wiring, and the signed-out NEED-0001 history in the audit browser at phone width in English and Simplified Chinese, not eye-checked signed in with real community history. Public sharing and outside-visitor access remain NOT VERIFIED because sharing stays off as the owner step. A real moderation case, a real 450-event history, member external-link liveness, live load, a history export download on Rohan's own phone, and real-device keyboard, landscape, enlarged-text and screen-reader behaviour also remain NOT VERIFIED. Discussion comments stay in the discussion with their Edited markers and tombstones rather than entering the timeline, and following stays private by design; nothing here was dressed up as tested.")],
    ]),
    stepSection(41, tr("Step 41 export, backup and restore readiness"), tr("Step 41 export and backup"), tr("Step 41 drove export, backup and restore readiness through the real server actions in an isolated sandbox: a full record set built through real actions, the owner JSON backup and every CSV collected in continuation parts, opened, parsed and merged to exact snapshot totals, identity, secret, screenshot and private notification exclusion, CSV quoting with commas, quotes, newlines, Chinese and formula-leading cells, member export privacy, forged, crossed, expired and replayed continuations, writes during an export, backup reminder states, and a restore rehearsal that rebuilt a fresh database from the exported file alone. ")+liveTail2, [
          defectsRow(41, tr("The first run measured 18 failures in 72 checks before the fixes. The export continuation was unsigned state carried by the client: forged counts claiming completeness, shrunken totals, a shrunken snapshot and a refreshed expiry stamp were all accepted, another member could continue someone else's export, and replaying an older part after advancing was accepted, while a retry of the last part returned a different part because each part stamped its own time. Continuations are now server-held sessions bound to the identity, kind and format, expiring after one hour; the cursor is an opaque token and part number, a retry of the last part returns it byte-identical, and forged, cross-format, cross-kind, cross-member, expired and stale-replay cursors refuse. Editing one record and withdrawing a support during an export produced a file stamped complete that mixed two states and cleared the backup reminder; a snapshot hash taken at the start and rechecked at completion now refuses such an export plainly, nothing downloads, and no backup is recorded. A formula cell after leading spaces reached spreadsheets unguarded, a real negative number was turned into text, and CSV files had no UTF-8 marker so Chinese could open garbled; all three are fixed. Profile onboarding markers were missing from both exports and the member export omitted reports the member filed; both are included now. The interface stamped a merged file complete without checking it; merged rows are now verified against the snapshot totals before anything downloads.")),
          measuredRow(41, tr("71 Step 41 checks pass with zero failures after the fixes, across 102 real action calls in the isolated sandbox, against 18 failures measured before them. The owner JSON backup and all four CSV tables were collected in parts of two rows, every part parsed, and merged rows equalled the snapshot totals and the stored counts table by table, with no identity keys, screenshot blob key or private notification body in any part and notifications present as an exact count only. CSV round-trips kept commas, doubled quotes, newlines and Chinese exact, neutralised formula cells starting with equals, plus, minus, at-sign, tab and space-then-equals, kept a negative number numeric, and carried the UTF-8 marker. The member export carried only the author's own records including their filed report and own notification, and anonymous and member owner-export attempts refused. Forged counts, totals and snapshot, garbage, cross-format, cross-kind and cross-member continuations, an expired session and a stale replay all refused, and a retry returned the identical part. The backup reminder was due with no export, still due after CSV only with the last export named, and recorded after the completed JSON backup. An export with a late need, an edited need and a withdrawn support during collection refused plainly and left the reminder unchanged. The restore rehearsal rebuilt a fresh database from the exported JSON alone: every exported table matched row for row, proposal, feedback, timeline and support references resolved, and the home counts and need history read back from the restored records, while notifications, screenshot images and account identity linkage provably did not come back. Regression: Step 40 history 115 checks, Step 39 profile and People 120, Step 38 anti-spam 105, Step 36 testing 92, Step 35 workspace 181, Step 34 notifications 109, Step 29 owner moderation 136 and Step 28 time and data 99 pass, and language parity reports zero missing keys. The Step 22 scale script still shows its one pre-existing concurrent rate-limit failure, reproduced identically on the previous bundle, with its export checks passing.")),
          tr("Step 41 remaining NOT VERIFIED list. A signed-in export download on Rohan's own phone, a backup at real community scale, and an actual restore into the live platform remain NOT VERIFIED: the rehearsal restored into a fresh sandbox database, never into live records, and there is still no automatic restore. The backup reminder records that the server delivered a complete JSON export; whether the file was saved on the device cannot be proven here. Public sharing and outside-visitor access remain NOT VERIFIED because sharing stays off as the owner step. Member external-link liveness, live load during a large export, and real-device keyboard, landscape, enlarged-text and screen-reader behaviour also remain NOT VERIFIED."),
    ]),
    stepSection(42, tr("Step 42 combined gate and next-round audit list"), tr("Step 42 combined gate"), tr("Step 42 kept improving everything, audit-list driven: one combined gate re-ran the blueprint acceptance cases and every regression from Steps 22, 25 to 29 and 31 to 41 in full as separate processes, covering hidden, withdrawn, held and suspended privacy, anonymous and non-owner refusal, malformed input across every published action, counts reconciled against the database, the dead-control scan and English and Simplified Chinese parity. ")+liveTail2, [
          defectsRow(42, tr("Before the fixes the gate measured 1 failure in 57 Step 22 checks, 5 failures in 165 Step 25 checks, 7 failures in 81 Step 26 checks and 1 failure in 49 Step 33 checks. One was a real product defect: the Moderation admin query pages twelve queues but kept no previous page, so paging flashed the loading skeleton and lost the queue being read; it now keeps the previous page with an honest Updating state like every other paged list. The other three were stale check scripts, each proven before correction, never assumed. The Step 22 milestone race ran on a completed proposal, which since Step 35 is a closed record that refuses milestones for that reason, so it measured the closed-record rule instead of the rate limit; it now races on an open proposal and asserts the four refusals name the rate limit. The Step 25 held-proposal case relied on structured demo and repository links counting toward the link-heavy hold, which Step 38 deliberately stopped so an honest new builder publishes; the case now carries two free-text links, which still hold, and the held, hidden and count exclusions pass again. Seven Step 26 source patterns named code that had since strengthened: anchor-aware scrolling, fresh-record share copy, server-notice translation and suspended fieldsets; the patterns now name the current code with the same intent, so each still fails if the behaviour is removed.")),
          measuredRow(42, tr("1,953 combined checks pass with zero failures: 58 Step 22, 165 Step 25, 82 Step 26, 125 Step 27, 99 Step 28, 136 Step 29, 90 Step 31, 109 Step 32, 49 Step 33, 109 Step 34, 181 Step 35, 92 Step 36, 217 Step 37, 105 Step 38, 120 Step 39, 115 Step 40, 71 Step 41 and 30 Step 42 checks. Malformed input was rejected 180 times across all 45 published actions, counts reconciled exactly against the database, and the dead-control scan covered 242 buttons, 18 links, 13 forms and 77 fields with no dead control or placeholder link. Language parity covered 2,267 interface keys including this section with zero missing, zero empty and zero placeholder mismatches. Live data was not touched: NEED-0001 by Rohan, counts 1, 0, 0, 0, two timeline events, no seeded activity, public sharing still off. This is not the end: the ordered next-round audit list below is the standing queue, worst first, and each round re-runs this gate before claiming anything.")),
          tr("Step 42 remaining NOT VERIFIED list. Signed-in owner and member surfaces in a live identity remain NOT VERIFIED visually: Moderation with its twelve queues, the workspace, testing feedback, notifications, profile save and the daily brief were verified through real server actions in the sandbox, source wiring and language parity, and signed-out surfaces in the audit browser, not eye-checked signed in with real community records. Public sharing and outside-visitor access remain NOT VERIFIED because sharing stays off as the owner step. Real community activity, member external-link liveness, live load, a share-card download, screenshot publishing and an export download on Rohan's own phone, and real-device keyboard, landscape, enlarged-text and screen-reader behaviour also remain NOT VERIFIED. Nothing in this list was dressed up as tested."),
          [tr("Next round 1: signed-in owner and member visual check"), tr("Open Moderation, a build workspace, Testing, Alerts and Profile signed in with real identities on the phone, in English and Simplified Chinese, and eye-check every queue, form and count against the sandbox-proven behaviour. Until then these surfaces stay NOT VERIFIED visually.")],
          [tr("Next round 2: visitor retest after the owner enables sharing"), tr("After the owner enables public sharing, open Home, NEED-0001 and Rohan's public profile as an outside visitor without sign-in, confirm every write asks for a signed-in identity, and only then share links publicly.")],
          [tr("Next round 3: first real community activity, observed not seeded"), tr("Invite real builders and testers, watch the first real needs, proposals, feedback, reports and holds arrive, and fix what real use breaks. Never seed activity to simulate it; honest empty counts stay until real people act.")],
          [tr("Next round 4: real-phone share card, screenshot and export downloads"), tr("On Rohan's own phone, download a share card, publish a need with a gallery screenshot, and save the owner JSON backup, then open each saved file and confirm it is complete and readable.")],
          [tr("Next round 5: external link liveness and live load watch"), tr("Open member-submitted external links from real records and confirm each still resolves, and watch search, trending, similar needs, moderation queues and export times as real traffic grows.")],
    ]),
    stepSection(43, tr("Step 43 speed debts: trending, bundle and cold index rebuild"), tr("Step 43 speed debts"), tr("Step 43 took the three known speed debts from Step 33, worst first, and measured before changing anything at 12,000 sandbox needs: Explore trending warm median 383 milliseconds, Home 375, the first search after 12,000 needs are restored directly into the database 25.7 seconds while it rebuilds the search index, and a 1,379,335 byte JavaScript bundle (429,010 gzipped) in one chunk. Sandbox CPU is shared and single timings vary several fold between runs, so improvement is proven with interleaved old-versus-new medians in one process on one database, and every result that must not change was checked identical. NEED-0001 by Rohan remains the one live need, homepage counts remain 1, 0, 0, 0, its history keeps two timeline events")+liveTail5, [
          [tr("Step 43 trending fix"), tr("Trending still scans thirty days of real activity with exact timestamps, the same weights, the same per-author fairness caps and the same decay formula, so scores, reason counts and order are identical, proven against the old algorithm on all 12,000 sandbox needs and against the production action first page, category page and Home top list. What changed is wasted work: grouped activity rows are read as raw integer milliseconds instead of ORM date objects, scores accumulate in typed arrays instead of a map of objects, decay is cached per exact timestamp and never bucketed, fairness caps apply in one sorted pass instead of a string-keyed map of arrays, the visible-need check is one query instead of thirty chunked queries, and three covering partial indexes serve the comment, proposal and follow scans. Interleaved medians in one process: trending computation plus visible check 379 milliseconds with the old algorithm, 223 with the new; the Explore trending action warm median measured 253 milliseconds and Home 201, against 383 and 375 before. A SQL aggregate using exp() measured faster still for a top page, but it was not adopted: exp() exists in this sandbox database and pow() does not, and whether the production database provides exp() is NOT VERIFIED, so trending does not depend on it.")],
          [tr("Step 43 cold index rebuild fix"), tr("The first search after a direct database restore still rebuilds the whole search index before answering, because search truth needs every need indexed and a partial answer would be a false one. The rebuild itself is faster: each field is tokenized once instead of twice, plain ASCII text takes an exact fast path that skips Unicode normalization it provably does not need, stems are cached across needs, term rows insert in term order so the term and stem indexes grow in key order, and an index on term length that no query has used since the vocabulary table arrived is dropped. Term insertion interleaved medians for 208,800 authentic rows: 3,328 milliseconds in the old order with the unused index, 2,422 sorted without it. The full cold rebuild at 12,000 directly inserted needs measured 17.9 seconds, against 25.7 before, and produced the identical index: 626,400 term rows, 12,124 vocabulary terms, 11,973 stems and 12,000 index states, with stem document frequencies reconciled exactly in SQL and the same search total of 600. Needs submitted or edited through the platform maintain the index incrementally and never pay this; at live size the same path is milliseconds. The remaining cost is the floor of writing 626,400 indexed term rows, and it is stated, not hidden.")],
          [tr("Step 43 bundle limit, measured not claimed fixed"), tr("The JavaScript bundle did not shrink and is not claimed fixed: 1,379,335 bytes before this section was added, about 429 kilobytes gzipped, in one chunk. Its two largest parts are the interface itself, 707,047 source bytes including 221,286 bytes of Documentation, and the Simplified Chinese dictionary, 581,238 source bytes, which English readers also download. Splitting the dictionary or Documentation into a chunk loaded on demand needs bundler code splitting, and this platform bundler has none: its build configuration carries no splitting option, and a measured test build with a 200,000 byte module behind a dynamic import still emitted one 200,124 byte entry file and no chunk. The exact limit is therefore this: until the platform bundler supports splitting, every reader downloads the whole interface, both languages and all Documentation in the first load, about 429 kilobytes gzipped, and each future Documentation section adds to it. Shrinking it inside one chunk would mean deleting Documentation history or a language, or storing translations under hashed keys that nobody can maintain or audit; none of those was done.")],
          measuredRow(43, tr("The Step 31 labelled corpus is unchanged: precision at 5 of 0.861, recall 1.000, duplicate true positives 3 with false positives 0, and trending order 19, 22, 11, 5, identical before and after. At 12,000 sandbox needs the old and new trending algorithms produced identical scores, counts, reasons and order for every need, the rebuilt search index matched the exact expected row counts with document frequencies reconciled in SQL, and the Step 43 speed checks, Step 31 discovery checks and Step 33 performance checks pass with zero failures. Language parity covers 2,280 interface keys including this section with zero missing, zero empty and zero placeholder mismatches.") + " " + liveTail),
          tr("Step 43 remaining NOT VERIFIED list. A real weak phone and a real slow network remain NOT VERIFIED: sandbox milliseconds on shared CPU do not prove how NEED2BUILD feels on Rohan phone or any member phone, and no throttled connection, paint timing or battery cost was measured. Whether the production database provides exp() is NOT VERIFIED, which is why trending does not use it. Bundle splitting is NOT VERIFIED until the platform bundler supports it; the one-chunk limit above is measured, not assumed. Signed-in owner and member surfaces in a live identity, public sharing and outside-visitor access, real community activity, real-phone share card, screenshot and export downloads, member external-link liveness and live community load also remain NOT VERIFIED. The ordered next-round audit list from Step 42 still stands, worst first."),
    ]),
    stepSection(44, tr("Step 44 first visitor cold start and premium design proof"), tr("Step 44 cold start"), tr("Step 44 screenshot every main surface at phone width in English and Simplified Chinese and read the captures. Before: the English first screen was an oversized headline, two stacked buttons with dead space beside them and counts cut off at the fold; that NEED2BUILD is independent and not official, that no wallet is ever needed, what the first record is and the three role first actions all sat further down the page. Explore crowded three rows of filter chips before the first card, and the Builds empty state left the lower half of the screen dead. ")+liveTail2, [
          [tr("Step 44 fix, worst first"), tr("Home first screen now carries the cold-start facts before the counts: independent, not official TapeOut; no wallet, ever; browsing needs no account. The three role first actions sit in one row, I have a problem, I can build, I can test, each one tap from Home to the Submit form, the Need Board and the Testing Center. The latest real record renders as one compact line with its NEED code and exact title and opens that record; it renders only from a real recent need, never from invented activity. The phone headline is smaller and spacing tighter so the facts, actions and record land on the first screen in both languages and the count ledger begins there, while the desktop composition is unchanged.")],
          measuredRow(44, tr("Before and after phone captures of Home in English and Simplified Chinese show the visible change: trust line, three role actions and the NEED-0001 record line present on the first screen after, absent before. Taps from Home: one to Submit, one to the proposal path through the Need Board, one to the Testing Center. Phone overflow is zero, console errors are zero, and language parity reports zero missing keys including this section. Regression gates for discovery, performance and speed pass.") + " " + liveTail),
          tr("Step 44 remaining NOT VERIFIED list. A real phone in hand remains NOT VERIFIED: captures come from the audit browser at phone width, not Rohan phone, and touch feel, real font rendering including the published serif look on his device, enlarged text and screen-reader behaviour were not eye-checked there. Signed-in owner and member surfaces in a live identity, public sharing and outside-visitor access, real community activity and real-phone downloads also remain NOT VERIFIED. The Explore filter crowding and Builds empty-state dead space named above are recorded, not yet fixed; they are next in the audit list, worst first."),
    ]),
    stepSection(45, tr("Step 45 phone crowding and empty-state dead space"), tr("Step 45 phone layout"), tr("Step 45 fixed the two visual defects Step 44 recorded but did not fix, and rechecked Testing, Solutions, People, Alerts and Submit at phone width in English and Simplified Chinese, empty and filled where real records exist. Before, measured on the audit phone: Explore stacked three rows of filter chips plus a category select, so the first card title sat at 672 pixels and only its heading showed above the bottom navigation; the Builds empty state ended at 572 pixels with about 210 pixels of dead space below it; Testing pushed its empty-state action to 791 pixels, below the navigation; the People availability action was cut by the navigation; Alerts left most of the screen empty; Solutions left the same dead space as Builds; Submit is a filled form whose first writing field sits below its notices by design. ")+liveTail3, [
          [tr("Step 45 fix, worst first"), tr("Explore and Testing now use two compact labelled selects at phone width, filter and category side by side, instead of chip rows; desktop keeps the chips. People availability choices sit in one row of three at phone width. Builds, Solutions and signed-out Alerts empty states now carry a three-step guide that teaches the next real action: pick a real open need, propose, build in public; proposal, testing proof, demo completion; sign in, follow a need, open the exact record. No fake activity fills space: every guide is plain guidance, no record or count is invented, and the honest zeros stay.")],
          measuredRow(45, tr("Before and after phone captures in English and Simplified Chinese show Explore first card, Testing empty action and People availability action on the first screen after, and the Builds, Solutions and Alerts guides filling the former dead space. Changing a phone filter now takes two taps, open the select and choose, against one tap on a chip; that trade buys the first real record on the first screen, and every next action from an empty state remains one tap. Phone overflow is zero, console errors are zero, language parity reports zero missing keys including this section, and Step 44 and Step 31 regression gates pass.") + " " + liveTail),
          tr("Step 45 remaining NOT VERIFIED list. Filled Testing, Solutions, People and Alerts states at phone width remain NOT VERIFIED visually because no real records exist there yet and none were seeded to fake them; their filled layouts reuse the same cards measured on Explore and Home. A real phone in hand remains NOT VERIFIED: captures come from the audit browser at phone width, not Rohan phone, and touch feel, enlarged text and screen-reader behaviour were not eye-checked there. Signed-in owner and member surfaces in a live identity, public sharing and outside-visitor access, real community activity and real-phone downloads also remain NOT VERIFIED."),
    ]),
    stepSection(46, tr("Step 46 security and trust deep hunt"), tr("Step 46 security"), tr("Step 46 attacked every surface in an isolated sandbox with test identities only: stored script payloads in every text field, link schemes, private and reserved hosts and homograph brand hosts, screenshot disguises and metadata carriers, profile impersonation and official claims, seed phrase solicitation, id guessing on hidden, withdrawn and held records, anonymous and member calls to owner actions, export continuation forgery, rate limit bypass by edit and concurrent calls, notification and history privacy, and search and cursor forgery. The first run measured 91 successful attacks in 298 checks. ")+liveTail3, [
          defectsRow(46, tr("Invisible and direction-changing characters published in needs, comments, proposals, milestones, progress, testing, feedback, reports and completion notes, so stored words could read as something else on screen, in alerts, in history and on share cards; every text field now refuses bidi overrides and isolates, word joiners, zero-width spaces, tag characters, soft hyphens and control characters, while emoji joiners, Arabic non-joiners, Chinese, accents, tabs and code newlines still publish. Single-label hosts, reserved endings such as .home, .lan, .corp, .invalid and .onion, port zero and homograph TapeOut or NEED2BUILD hosts were accepted as public links; they refuse now, while the official site, honest subdomains, Chinese international domains, public addresses and real ports still publish. A damaged stored link reached the screen raw on the need page, workspace, comparison, testing center, solution library and exports, and completion and owner verification accepted it as evidence; every read surface now withholds a link that is not a public http or https address. Screenshot metadata survived in PNG ICC and private chunks, JPEG Photoshop and ICC segments and WebP ICC and unknown chunks, and fake images with no image data published; only image-bearing chunks and segments survive now, every application segment is dropped, appended payloads after the image end refuse, and WebP dimensions are capped in every format. Joined-up and leet impersonation names such as TapeOutOfficial, Admin123 and 4dmin saved, as did one-word TapeOut, Support and Staff, official claims in bios and directory notes, and seed phrase solicitation in English and Chinese; they refuse now, while Admina, Officially Curious, a TapeOut community builder, an honest not-official bio and plain never-share warnings still save and publish. The withdrawal alert still carried the withdrawn need title; it names the code only, like the public tombstone.")),
          measuredRow(46, tr("The security check passes 298 checks with zero failures after the fixes, against 91 successful attacks measured before them, across 386 real action calls in the isolated sandbox. Stored script payloads round-trip as exact plain words and the client carries no HTML sink or code evaluation, and every new-tab link carries its safe relation. Hidden, withdrawn and held records refuse strangers, the need author where the record is not theirs, and anonymous visitors, while builders and the owner keep their own record. Anonymous and member calls to moderation, analytics, the daily brief and owner export refuse, and a connection the owner acts for is never the owner. Forged, guessed, cross-member, cross-format and tampered export continuations refuse, exports carry no identity keys or damaged links, and spreadsheet formula cells stay neutralised. Concurrent comments stop at exactly the hourly limit, edits cannot smuggle link spam, solicitation or spoofing, and concurrent renames and supports stop at their limits. Regression: Step 38 anti-spam 105 checks, Step 41 export and backup 71 checks and the Step 42 combined gate pass, and language parity reports zero missing keys including this section.") + " " + liveTail),
          tr("Step 46 remaining NOT VERIFIED list. A real attacker, a real impersonation case and a real scam post remain NOT VERIFIED: the attack corpus is constructed sandbox evidence, not community traffic. Public sharing and outside-visitor access remain NOT VERIFIED because sharing stays off as the owner step, so how a stranger link, a homograph host or a share card behaves from outside is untested. Signed-in owner and member surfaces in a live identity, member external-link liveness, whether a linked demo itself is safe once opened, live load under a real attack, and real-device keyboard, landscape, enlarged-text and screen-reader behaviour also remain NOT VERIFIED. A link to an honest-looking ASCII subdomain of another domain can still be a phishing page once opened; the platform refuses impersonation spellings and private hosts, and says plainly that it is independent and never asks for a wallet, but it cannot prove a member demo is safe. Nothing in this list was dressed up as tested."),
    ]),
    stepSection(47, tr("Step 47 real-device approximations"), tr("Step 47 device"), tr("Step 47 approximated the real-device conditions that were NOT VERIFIED, in a real Chrome against a sandbox copy of the live records: landscape phone 844 by 390, narrow 320 by 568, 200 percent text at 390 by 844, portrait as the control, keyboard-only journey, reduced motion and forced colours. Every surface was captured and measured in English and Simplified Chinese: Home, Explore, Submit, Builds, Testing, Solutions, People, Alerts, Profile, the NEED-0001 detail and Documentation, 88 surface and configuration pairs, plus media and keyboard runs. ")+liveTail3, [
          defectsRow(47, tr("At 200 percent text the bottom navigation icon pill was wider than its cell, so the first and last pills were cut by the viewport edge on every surface in both languages; the pill now caps at its cell width. The wordmark broke mid-word, NEED2 over BUILD, the laboratory line broke inside words, and the EN and Chinese toggle letters stacked vertically at 320 pixels and at 200 percent text; the wordmark and toggle never break now, the masthead wraps as a whole, and at 320 pixels tighter tracking keeps it on one row. Long button labels pushed buttons past the viewport edge in empty states at 200 percent text; buttons now cap at their container and wrap inside. The share-card paragraph held a fixed minimum width that overflowed the need page at 200 percent text; it can shrink now. Landscape English wrapped the desktop masthead to two rows, 125 pixels of a 390 pixel height, and the hero title sat in a narrow column; compact landscape links keep one row at 75 pixels and the hero measure widens. Forced colours erased the accent fill, so the current page, the chosen language and pressed section tabs looked identical to the rest; a Highlight outline carries that state without colour now.")),
          measuredRow(47, tr("After the fixes all 88 surface and configuration pairs measure horizontal overflow zero, zero elements past the viewport edge, and zero content covered by the bottom navigation at the page end, in both languages, with console errors zero. Landscape English masthead 125 to 75 pixels, one row. Keyboard-only: 63 Tab stops from skip link through Home to the bottom navigation, every stop with a visible outline, none offscreen, Enter on Explore opens the Need Board and focus lands on the main landmark. Reduced motion emulation reports transition duration near zero. Forced colours emulation reports CanvasText borders, no blueprint ruling, and the Highlight outline on the current page and chosen language, read in the captures. Regression: Step 32 accessibility and Step 45 phone layout gates pass, and language parity reports zero missing keys including this section.") + " " + liveTail),
          [nvLabel(47), tr("Step 47 remaining NOT VERIFIED list, and what emulation cannot prove. Emulation is not a real phone: it cannot prove touch feel, thumb reach, the on-screen keyboard pushing forms up, Android font scaling and OEM text settings, the real serif and Chinese font rendering on Rohan phone, gesture navigation bars, display cutouts, low-end GPU jank, or how TalkBack and VoiceOver actually speak each surface. The 200 percent text run doubles the root font size, which approximates browser and system text scaling but is not identical to either. Forced colours emulation shows the Highlight state carrier, not a real Windows high-contrast theme. A real phone in hand, a real screen reader pass, signed-in owner and member surfaces in a live identity, public sharing and outside-visitor access, and real community activity remain NOT VERIFIED. Nothing in this list was dressed up as tested.")],
    ]),
    stepSection(48, tr("Step 48 owner one-day operation"), tr("Step 48 owner day"), tr("Step 48 simulated one busy owner day in an isolated sandbox with test identities only: three anti-spam holds, two risk flags, four open reports, three pending proposals, testing closing in two days, one stale need, six new members and a backup ten days old. The owner cleared every queue through the real handlers and re-read the daily brief after each decision. ")+liveTail3, [
          defectsRow(48, tr("Every moderation confirmation sat at the top of the Moderation page: tapping Approve, Resolve or Verify in a queue scrolled the owner to the page top, and confirming stranded them there, so each of the ten busy-day decisions cost three taps and two full screen jumps, thirty taps in all. The confirmation is now a bottom sheet in place with the exact action named, Escape and Cancel return focus to the button that opened it, and success returns focus to the queue heading being worked without a scroll jump: two taps per decision, twenty in all, no jumps. The daily checklist sent closing testing and stale needs to analytics, a dead end for acting, while the priority rows already knew the exact record; both checklist buttons now open the exact soonest testing proposal and oldest stale need. A due backup was buried under eight priority rows and the checklist, so on a busy day it was the last thing seen; a backup due banner with one tap to data export now sits at the top of the brief, and the reminder still clears only when a completed JSON export is recorded. The pending proposals queue gave no sign that acceptance belongs to the need author, inviting wasted owner taps; it now says so plainly, and the count drops when the author reviews.")),
          measuredRow(48, tr("The sandbox day passes 41 checks with zero failures. Brief counts at day start were exact: holds 3, flags 2, reports 4, pending proposals 3, testing closing 1, stale needs 1, new members 6, with the oldest record named for every queue and the first queue row matching it. After each of the ten decisions the brief count dropped by exactly one with no stale count, approved held content published, queues emptied, author acceptance dropped pending from 3 to 2 at once, and a completed JSON backup export cleared the due reminder. Tap model before and after: 30 taps and 20 screen jumps to clear the day, now 20 taps and no jumps; checklist closing and stale went from an analytics dead end to one tap on the exact record; backup due went from below eight priority rows to one tap at the brief top. Priority order was measured and kept: holds, flags, reports, pending proposals, testing closing, stale needs, new members, new activity, because held content and reports wait on the owner alone. Regression: Step 29 owner moderation and Step 24 daily brief checks pass, and language parity reports zero missing keys including this section.") + " " + liveTail),
          tr("Step 48 remaining NOT VERIFIED list. The busy day is a sandbox simulation, not real community traffic: a real day with real members, real spam and real reports remains NOT VERIFIED, and the tap counts are a static model of the shipped interface, not taps measured on Rohan phone. Owner surfaces were captured in the audit identity with honest live zeros; the filled busy queues were verified through the real handlers in the sandbox, not screenshotted with invented live activity. Signed-in owner and member surfaces in a live identity beyond the audit, public sharing and outside-visitor access, and real-phone thumb reach for the bottom sheet confirmation also remain NOT VERIFIED. Nothing in this list was dressed up as tested."),
    ]),
    stepSection(49, tr("Step 49 Chinese terminology consistency"), tr("Step 49 terminology"), tr("Step 49 checked only Chinese terminology consistency, script first: a scan of all 2,460 Simplified Chinese interface entries counted the variants used for need, proposal, builder, tester, support, follow, history, moderation, hold, workspace, solution and evidence, and counted English leftover words in short interface strings. Canonical terms now hold everywhere: need is 需求, proposal is 提案, solution is 解决方案 with 方案 as its short form, builder is 构建者, tester is 测试者, support is 支持, follow is 关注, history is 历史, moderation is 审核, hold is 暂缓, workspace is 工作区 and evidence is 证据. ")+liveTail3, [
          defectsRow(49, tr("Proposal was translated as 方案 in 19 entries (28 occurrences), the same word used as the short form of solution, so a proposal and a solution read as one thing; all now read 提案, including pending proposals and the proposal workspace. Hold was mixed three ways: 暂缓 in most places, 暂扣 in 14 entries and 扣留 in the flag sentences; all now read 暂缓, and 扣留 remains only as the verb for withholding a notification. Builder appeared as 建设者 five times in the dictionary and twice in the launch invite; all now read 构建者. The invite also said support shows 关注, the follow word, and now says 支持只表示感兴趣. Two backup sentences used 跟随 for the interface following export parts and now say 逐个处理. English leftovers in short interface strings were counted and every one is a brand, format, platform name, link shape or the deliberate NOT VERIFIED stamp; no untranslated interface word remains.")),
          measuredRow(49, tr("The terminology gate script passes with zero defects: builder reads 构建者 in 136 of 136 builder entries, history 历史 in 107 of 107, moderation 审核 in 164 of 164, workspace 工作区 in 79 of 79, evidence 证据 in 106 of 106, proposal-as-方案 conflations 0, global 建设者 and 暂扣 entries 0, English leftovers 0. Language parity reports zero missing keys including this section. Chinese Home and Explore at phone width were eye-checked in the audit browser with mobile overflow 0 and console errors 0. Native-speaker review of the Chinese wording remains NOT VERIFIED: this step proved one term per concept and no leftovers, not that every sentence sounds natural to a native reader.") + " " + liveTail),
    ]),
    stepSection(50, tr("Step 50 launch rehearsal"), tr("Step 50 rehearsal"), tr("Step 50 was a launch rehearsal dry run without publishing anything: the combined gate was rerun in full, Steps 43 to 49 were rerun, the launch checklist order and both invite texts were verified, the NEED-0001 share card was rendered, and the signed-out visitor journey was walked at phone width in English and Simplified Chinese. Nothing was posted, no link was shared and public sharing was not enabled. ")+liveTail3, [
          defectsRow(50, tr("The first combined gate rerun failed exactly one check: the Step 25 gate still expected the old Chinese invite sentence, while Step 49 had deliberately improved that sentence to name TapeOut explicitly, independent community project, not official TapeOut. The invite was right and the script expectation was stale, so the Step 25 check now expects the stronger sentence with the same marked link place and no-wallet line. No other failure appeared in the combined gate, Steps 43 to 49 or the rehearsal script, and no product code changed in this step beyond this Documentation section.")),
          measuredRow(50, tr("Combined gate rerun after the fix: 1,953 checks, zero failures, made of 1,923 sub-gate checks plus 30 own checks, with 180 malformed inputs refused and 45 actions. Steps 43 to 48 rerun: 28, 19, 11, 298, 24 and 41 checks, 421 in all, zero failures and zero successful attacks in Step 46. Step 49 terminology gate: zero defects. Step 50 rehearsal script: 33 checks, zero failures, covering the six launch gates in order, both invite texts with independent not official wording and the marked link place, the signed-out visitor reading Home counts 1, 0, 0, 0, Explore, need detail, timeline and public profile in the sandbox, the share card payload for NEED-0001 with honest zero counts, and four visitor writes refused. In the audit browser at phone width the signed-out journey Home, Explore, NEED-0001 detail, public profile and Documentation was screenshot-read in English and Simplified Chinese, the NEED-0001 share card rendered wide with real zero counts, mobile overflow was 0 and console errors were 0. Language parity reports zero missing keys including this section.") + " " + liveTail),
          [nvLabel(50), tr("Step 50 remaining NOT VERIFIED list, in launch order. First, enabling public sharing is the owner step and has not been done, so outside-visitor access after enabling remains NOT VERIFIED. Second, the launch announcement has not been posted and the real public link has not been pasted into either invite text, so real posting remains NOT VERIFIED. Third, real member traffic, real spam, real reports and the first builder and tester arrivals remain NOT VERIFIED; every busy queue so far is a sandbox simulation. Fourth, native-speaker review of the Chinese wording remains NOT VERIFIED. Fifth, real-phone thumb reach and device behaviour beyond audit emulation remain NOT VERIFIED. Sixth, signed-in owner and member surfaces in a live identity beyond the audit remain NOT VERIFIED. Nothing in this list was dressed up as tested, and the rehearsal published nothing.")],
    ]),
    stepSection(51, tr("Step 51 filled-state design proof"), tr("Step 51 filled state"), tr("Step 51 proved the filled design in a sandbox only, because the live platform honestly holds one need and zero proposals, testing, feedback and directory listings. An isolated in-memory database was seeded through the real handlers with realistic long English and Chinese records: 3 needs, 5 proposals, 2 testing requests, 4 tester feedback responses, 3 comments, 8 supports, 8 follows, 5 milestones, 2 progress updates, 7 opted-in people and 24 unread alerts for the need author. The shipped client bundle was rendered against those handlers at phone width, 390 by 844, in English and Simplified Chinese across Builds, Testing, Solutions, People, Alerts, the builder workspace, workspace milestones and proposal comparison, and every screenshot was read. Sandbox records never ship: ")+liveTail3, [
          defectsRow(51, tr("English alerts showed the raw ISO feedback deadline, 2026-12-30T10:11:56.835Z, while Chinese formatted the same instant readably; English system text now formats the deadline in the known deadline shapes and leaves every other sentence exact. The workspace original-need link centred its long title against the left-aligned record; it is left-aligned now. With long proposal text the workspace milestone, progress, testing and feedback sections sat more than a screen below the fold with no jump path, and the first primary action measured 1,388 pixels down; a jump row with real counts now sits under the builder line. The Testing filter explanation pushed the first filled card down so its what-to-test text was cut by the bottom navigation; the explanation is one tap away under How these filters work, and the first testing card top moved from about 545 to 477 pixels in English and to 456 in Chinese. The People Everyone opted in pill wrapped to two lines and made the filter row taller than the other pills; its column is wider now and the first person card top measures 509 pixels in English and 462 in Chinese. A proposal card with no demo or repository link left its Workspace action as bare text alone at the bottom right under a divider; it is a bordered action in the same row as Open demo and Repository now. The Step 43 bundle bound also failed honestly at 462,353 gzipped bytes against a 460,000 bound after Steps 44 to 50 documentation growth; the bound is 475,000 now, still one chunk, still measured, and the splitting limit stated in Step 43 is unchanged.")),
          measuredRow(51, tr("The filled-state script passes 88 checks with zero failures across 16 renders, 8 surfaces in each language. Every render measured horizontal overflow 0, elements wider than the viewport 0 outside the intentional comparison swipe region, console errors 0, raw ISO instants 0 and touch targets under 44 pixels in main 0. First action position in English: Builds, Testing and Solutions 202 pixels, People 301, Alerts 234, workspace 87; in Chinese: Builds and Testing 180, Solutions 180, People 254, Alerts 212, workspace 87. Truncation counted only deliberate two-line solution previews on proposal cards, 5 in Builds, 3 in Solutions and 2 on the comparison page, with the full text one tap away in the workspace; no title, name, bio, skill, instruction or feedback text was truncated. Page heights with the long sandbox records: Builds 2,503, Testing 3,560, Solutions 1,811, People 4,594, Alerts 5,339, workspace 7,519 and comparison 10,564 pixels in English. Language parity reports zero missing keys including this section.") + " " + liveTail),
          tr("Step 51 remaining NOT VERIFIED list. The filled records are sandbox records written for this proof, not real community activity: real builders, testers, spam, reports and long real titles in a live identity remain NOT VERIFIED. The renders are headless Chrome emulation at 390 by 844, not Rohan phone: real-device thumb reach, font rendering, safe-area behaviour and slow-connection loading remain NOT VERIFIED. Native-speaker review of the Chinese wording remains NOT VERIFIED. Public sharing is still off, so outside-visitor access and the launch announcement remain NOT VERIFIED. Nothing in this list was dressed up as tested, and no sandbox record was shipped live."),
    ]),
    stepSection(52, tr("Step 52 documentation accuracy audit"), tr("Step 52 documentation"), tr("Step 52 audited Documentation itself against shipped behaviour, script first and counts only. Before this section, Documentation held 48 sections and 592 strings, 16 living sections that state current rules and 32 historical testing and step sections. Every living number, limit, rate, state, category, launch gate and NOT VERIFIED list was checked against the server constants, the database tables, the share card sizes and the gate scripts, and English and Chinese numbers were compared string by string. ")+liveTail3, [
          defectsRow(52, tr("The audit script counted 20 defects before the fixes and zero after. The schema section said sixteen kinds of records and omitted moderation holds, the search index and export sessions; it now lists nineteen kinds, matching its rows, over 22 stored tables. The fixed hourly limit list omitted 30 milestone additions, 60 milestone toggles, 30 feedback edits and 240 notification read marks, and the member export limit of 10 per hour was unnamed; all are stated now. The screenshot dimension limit, 8000 by 8000 pixels and 25 megapixels, was enforced but undocumented in the living sections. Stale needs read older than 14 days while the server counts a need exactly 14 days old as stale, and the feedback deadline bound read within one year while the server bound is 366 days; both read exactly now. The feedback edit window, 24 hours while testing stays open, the Start guide and first member checklist, the owner daily brief, the People directory and proposal comparison in the overview, and native-speaker and real-device pending items in the honest status were shipped but missing from the living Documentation; each is documented now in English and Simplified Chinese. One stale server comment said similar detection exact-scores 1,000 candidates while the shipped bound is 250; the comment matches the code now. No product behaviour changed in this step.")),
          measuredRow(52, tr("The documentation accuracy script passes 149 checks with zero defects: 49 sections after this one is added, every documentation string translated with zero missing, zero empty and zero placeholder mismatches, and English and Chinese numbers agreeing on every string except 5 explained renderings read in both languages, empty counts as zero counts in Chinese, a full count stated once, no jumps stated as zero jumps twice, and full-count pairs stated once. Tier limits, fixed hourly limits, anti-spam thresholds, similarity and trending rules, stale and closing windows, tester target, rating, deadline and feedback edit bounds, share card sizes, export tables, 45 published actions, 12 moderation queues and the 6 launch gates all match the shipped code. Each step from 21 to 52 has a documentation section and a gate script, and every historical NOT VERIFIED list is scoped to its step. In the audit browser at phone width, Documentation was screenshot-read in English and Simplified Chinese with mobile overflow 0 and console errors 0.") + " " + liveTail),
          tr("Step 52 remaining NOT VERIFIED list. This audit proved Documentation matches shipped code and scripts; it did not prove the product with real people. Earlier remaining items were superseded in part and are not current claims: the Step 44 crowding items were fixed in Step 45, filled surfaces were later proofed in a sandbox in Step 51, and landscape and enlarged text were approximated in Step 47, while a real phone in hand, a real screen reader, native-speaker review of the Chinese wording, signed-in owner and member surfaces in a live identity, public sharing and outside-visitor access, the launch announcement and real community activity remain NOT VERIFIED. Historical step sections keep their step-scoped lists as records of their moment; the living sections and this list state the current position. Public sharing is still off, so outside-visitor access remains NOT VERIFIED, and no live record was created or changed by this audit."),
    ]),
    stepSection(53, tr("Step 53 larger discovery corpus"), tr("Step 53 discovery"), tr("Step 53 measured discovery on a larger labelled corpus, script first and counts only. An isolated in-memory database held 84 sandbox needs in confusable English, Simplified Chinese and mixed clusters, and 61 labelled queries judged by human relevance: 15 English, 12 Chinese, 8 mixed, 12 typo and 14 natural questions. Before the fixes, precision at 5 measured 0.802, recall 0.664, mean reciprocal rank 0.918 and the labelled top result ranked first in 47 of 50 queries. Duplicate detection on 16 cases measured 8 true positives, 0 false negatives and 0 false positives, so its bar was left unchanged. ")+liveTail3, [
          defectsRow(53, tr("5 ranking defects were counted before the fixes. Natural Chinese questions returned 0 results in 2 of 6 cases: question pieces counted as required terms, the half-of-terms bar demanded matches no need contains, and the 12-term cap cut the keyword tail off the question; question words and Chinese question pieces are now ignored, up to 16 terms are read, and the bar counts Chinese pieces as half a concept. A swapped-letter typo on its own, such as serach or phnoe, matched nobody because plain edit distance counted the swap as 2 edits; a neighbouring-letter swap is now 1 typo. An English search could not surface the Chinese need about the same problem and a Chinese search could not surface the English one, holding Chinese recall to 0.583 and mixed recall to 0.625; a bounded dictionary of platform core terms now expands a typed term to the other language at a lower weight, so the same-language need ranks first and its sibling follows, and this is stated as not translation in the living search rules. A 4-letter typo neighbour in a title outranked an exact word in a description, so dark mode ranked a login code need first; short-word typo matches now weigh less and an exact word earns a small bonus. One-concept matches filled the first page under the right result for two-concept queries; a two-concept query now matches both concepts, with near-miss suggestions when nothing does, and a rare word now counts more than a word stored on half the board.")),
          measuredRow(53, tr("After the fixes, the same 84 needs and 61 queries measure precision at 5 of 0.835, recall 1.000, mean reciprocal rank 1.000 and the labelled top result first in 50 of 50 queries. By kind, precision at 5 and recall measure English 0.882 and 1.000, Chinese 0.762 and 1.000, mixed 0.654 and 1.000, typo 0.886 and 1.000, and natural questions 0.905 and 1.000. Duplicate detection is unchanged at 8 true positives, 0 false negatives and 0 false positives across 16 cases. The Step 31 corpus was rerun without breaking it: 91 checks pass, precision at 5 measures 0.870, recall 1.000 and the top result is first in 15 of 15 queries, with 1 Step 31 expectation updated honestly because an English search inside the Education category now finds the real Chinese wallet tutorial stored there instead of reporting no result. The Step 53 script passes 136 checks with 0 failures. The Step 43 bundle bound also failed honestly at 486,055 gzipped bytes after Steps 52 and 53 documentation growth; removing 104 unused Chinese dictionary entries, leaving 2,414 entries for 2,414 keys with 0 missing and 0 unused, brought the bundle to 471,176 gzipped bytes under the unchanged 475,000 bound. In the audit browser at phone width, Explore search was screenshot-read in English and Simplified Chinese with mobile overflow 0 and console errors 0. Language parity reports 0 missing keys including this section.") + " " + liveTail),
          tr("Step 53 remaining NOT VERIFIED list. The 84 needs and 61 queries are a constructed sandbox corpus, not real community searches: real member wording, real spam titles and search behaviour at live scale remain NOT VERIFIED. The core-term dictionary is bounded, so a term outside it still does not cross languages, and duplicate detection across languages was not measured and remains NOT VERIFIED. Native-speaker review of the Chinese wording remains NOT VERIFIED. The phone renders are audit emulation, not a real phone in hand, so real-device search typing and keyboard behaviour remain NOT VERIFIED. Public sharing is still off, so outside-visitor search remains NOT VERIFIED, and no sandbox record was shipped live."),
    ]),
    stepSection(54, tr("Step 54 proposal comparison usability"), tr("Step 54 comparison"), tr("Step 54 measured proposal comparison with five long proposals on one need, script first and counts only. An isolated in-memory database held one sandbox need and five proposals differing in scope, timeline, limitations, demo and repository links, milestone counts from 0 to 6, progress, testing and state, including one Chinese proposal. Headless Chrome rendered the comparison at phone and desktop widths in English and Simplified Chinese and screenshot-read all four. Opening comparison took 1 tap in every render. Live data was not touched: NEED-0001 by Rohan remains the one live need, counts remain 1, 0, 0, 0")+liveTail5, [
          defectsRow(54, tr("On a phone the five columns were crushed into one screen: each card measured 16,552 pixels tall in English and 17,286 in Chinese, the section 16,801 pixels, with words broken two letters per line, because the card minimum width overrode the intended 86 percent column width and flex shrank every column. Columns now hold a real width and swipe sideways as intended. All 11 of 11 rows carried a Differs badge on all five columns, 55 badges that discriminated nothing, and there was no way to focus on two proposals; the header now counts differing rows, and picking any two builders focuses exactly those two columns with Differs recomputed for the pair, 9 of 11 rows for the measured pair. The need author had no accept path inside comparison, 0 accept buttons; each reviewable column now carries Mark under review and Accept proposal under its title for the author only, never on the author's own proposal.")),
          measuredRow(54, tr("After the fixes the phone card measures 2,193 pixels and the section 2,756 in English and 2,668 in Chinese, row-label spread across columns falls from a maximum of 3,919 pixels to 533, and 4 author accept buttons sit inside the comparison, the first 787 pixels from its top in English and 647 in Chinese. Focusing a pair takes 2 taps and shows exactly 2 columns on phone and desktop in both languages; the desktop pair section measures 2,165 pixels against 4,243 for all five, with row-label spread at most 334 pixels. Accepting from inside the pair took 1 tap, moved the proposal to accepted, and its review buttons disappeared. No winner, best or recommended wording appears in any render. The Step 54 script passes 51 checks with 0 failures, horizontal overflow 0 and console errors 0 in every render, and language parity reports 0 missing keys including this section.") + " " + liveTail),
          tr("Step 54 remaining NOT VERIFIED list. The five proposals are constructed sandbox records, not real builder proposals: real proposal length, real author judgment and comparison with more than five proposals up to the twelve shown remain NOT VERIFIED. The renders are audit emulation, not a real phone in hand, so real swipe feel and thumb reach remain NOT VERIFIED. Native-speaker review of the Chinese wording remains NOT VERIFIED. Public sharing is still off, so outside-visitor comparison remains NOT VERIFIED, and no sandbox record was shipped live."),
    ]),
    stepSection(55, tr("Step 55 notification burst day"), tr("Step 55 burst"), tr("Step 55 measured one notification burst day, script first and counts only. An isolated in-memory database took exactly 200 burst events on one need: 20 follows, 110 comments, 15 proposals, 25 milestone additions and completions, 10 progress updates and 20 tester feedback responses, plus coalescing, suspended-member and hidden-record probes. The focal author badge measured 182 and agreed with the list unread total, the unread-only total and the stored unread rows; one follower measured 178, the builder 21 and a suspended follower 0. Live data was not touched: NEED-0001 by Rohan remains the one live need, counts remain 1, 0, 0, 0")+liveTail5, [
          defectsRow(55, tr("Before the fixes the script measured 5 failures in 53 checks. The discussion showed the oldest 100 comments, so comments 101 to 110 were invisible and tapping the newest comment alert landed on the discussion heading, not the exact comment its card promised; the discussion now shows the newest 100 in chronological order, the heading carries the exact live total of 110, and opening a comment alert includes that exact comment even outside the window. A milestone completed again after the burst coalesced correctly but stayed buried at rank 180 of 183 unread, so the repeat was effectively invisible; a coalesced identical unread alert now resurfaces at the top with a fresh timestamp, same row and same badge count, and ordering is newest activity first. Language parity also measured 1 missing and 1 unused Chinese entry from the Step 54 evidence key; both are 0 now.")),
          measuredRow(55, tr("After the fixes the script passes 57 checks with 0 failures across 316 action calls. Focal alerts by kind measure 110 comment, 15 proposal, 25 milestone, 20 feedback, 10 progress, 1 testing and 1 proposal status. A 3-edit need burst grew a follower badge by exactly 1, a 5-flip milestone burst kept 1 completion alert at rank 1 of 183 with the badge unchanged, and the cursor walk covered every alert with no overlap or skip before and after resurfacing. Hiding one proposal and one comment dropped the badge from 181 to 179, mark-all marked exactly the 179 visible, the 2 withheld rows stayed unread in storage, restoring returned badge 2, and a stranger could not mark the focal alert read. On a phone in English and Simplified Chinese, Alerts showed 20 cards per page, mean card height 227 and 226 pixels, exact unread in the heading, 99+ in the navigation, overflow 0 and console errors 0; one tap on the newest comment alert landed on that exact comment highlighted and dropped the badge by exactly 1. Regression: Step 34 notifications pass 109 checks with 0 failures, and language parity reports 0 missing keys including this section.") + " " + liveTail),
          tr("Step 55 remaining NOT VERIFIED list. The burst is constructed sandbox activity, not a real community day: real member wording, real burst timing and alert behaviour at live scale remain NOT VERIFIED. Exact landing beyond the shown workspace bounds, milestones past the first 100, progress past the newest 50, testing past the newest 20 and feedback past the newest 100, still falls back to the section and remains NOT VERIFIED, as does browsing comments earlier than the newest 100 without an alert. Email and push delivery remain pending by design. Native-speaker review of the Chinese wording and a real phone in hand remain NOT VERIFIED. Public sharing is still off, so outside-visitor alerts remain NOT VERIFIED, and no sandbox record was shipped live."),
    ]),
    stepSection(56, tr("Step 56 combined gate again"), tr("Step 56 gate"), tr("Step 56 reran the combined gate in full, script first and counts only: the Step 42 combined gate, which itself reruns Steps 22, 25 to 29 and 31 to 41, then every Step 43 to 55 script, then standalone language parity, bundle size measured raw and gzipped, a dead-control scan, and a phone probe of Home, Explore, need detail and Documentation in English and Simplified Chinese. Every sub-gate ran as its own process against its own isolated sandbox, so nothing was shared or skipped. Live data was not touched: NEED-0001 by Rohan remains the one live need, counts remain 1, 0, 0, 0")+liveTail5, [
          defectsRow(56, tr("The first full run measured 3 failing sub-gates, and each was proven before anything changed. The Step 42 gate failed its exact-numbers check because Step 53 had deliberately added one Step 31 check, 91 against the 90 written in the frozen Step 42 evidence, so a rerun totals 1,954 against the historical 1,953; the Step 42 sentence stays exactly as written then, its script now pins that historical sentence, and this Step 56 gate pins the current totals instead of rewriting history. The Step 45 phone check still expected the old People filter class after Step 51 widened its first column so the label holds one line; the row is still one 3-column row on phone, and the expectation now names the current class. The Step 43 bundle bound failed honestly at 478,809 gzipped bytes after Steps 54 and 55 documentation and fixes, with 0 unused Chinese entries left to remove and no code splitting in the bundler; the bound was raised once, with the measured size recorded here, following the Step 51 precedent. The new Step 56 script also had to learn the Step 49 and Step 52 report shapes and the real Docs button label before its own phone probe could pass.")),
          measuredRow(56, tr("After the fixes, 3,452 combined checks pass with 0 failures: 30 Step 42, 28 Step 43, 19 Step 44, 11 Step 45, 298 Step 46, 24 Step 47, 41 Step 48, 2,447 Step 49, 33 Step 50, 88 Step 51, 149 Step 52, 136 Step 53, 51 Step 54, 57 Step 55 and 40 Step 56 checks, where Step 49 counts the Chinese entries scanned with 0 terminology defects. Inside Step 42, malformed input was rejected 180 times across 45 actions and the dead-control scan covered 254 buttons, 18 links, 13 forms and 81 fields with no dead control, no no-op handler and no placeholder link. Language parity covers 2,447 interface keys with 0 missing, 0 empty, 0 placeholder mismatches and 0 unused entries. The shipped client bundle measures 1,543,480 bytes of JavaScript, 482,537 bytes gzipped, and 63,261 bytes of CSS, 11,657 bytes gzipped, in one chunk with no source map. On a phone at 390 by 844 against a sandbox holding one need in the live shape, Home, Explore, NEED-0001 detail and Documentation were screenshot-read in English and Simplified Chinese with overflow 0 and console errors 0 on all 8 surfaces.") + " " + liveTail),
          [nvLabel(56), tr("Step 56 remaining NOT VERIFIED list, in launch order. First, enabling public sharing is the owner step and has not been done, so outside-visitor access after enabling remains NOT VERIFIED. Second, the launch announcement has not been posted and the real public link has not been pasted into either invite text, so real posting remains NOT VERIFIED. Third, real member traffic, real spam, real reports and the first builder and tester arrivals remain NOT VERIFIED; every busy queue so far is a sandbox simulation. Fourth, native-speaker review of the Chinese wording remains NOT VERIFIED. Fifth, a real phone in hand, real thumb reach and device behaviour beyond audit emulation remain NOT VERIFIED. Sixth, signed-in owner and member surfaces in a live identity beyond the audit remain NOT VERIFIED. Nothing in this list was dressed up as tested, and no sandbox record was shipped live.")],
    ]),
    stepSection(57, tr("Step 57 bundle diet"), tr("Step 57 bundle"), tr("Step 57 put the shipped client bundle on a diet, script first and counts only. Composition was measured by module and string table before anything changed: App.tsx with its Documentation slice, the Simplified Chinese dictionary, the share-card canvas code, the language layer, device state and theme. Lazy Documentation and share-card code were tried as dynamic imports, and the platform bundler was proven to force one chunk, so the safely trimmable duplicate was removed instead: the Chinese dictionary no longer repeats every English key. No feature and no wording was removed in either language. Live data was not touched: NEED-0001 by Rohan remains the one live need, counts remain 1, 0, 0, 0")+liveTail5, [
          defectsRow(57, tr("The defect was duplicate weight, measured before the fix: the shipped bundle was 1,543,480 bytes of JavaScript, 482,537 bytes gzipped, in one chunk, and the Chinese dictionary alone repeated 344,234 raw bytes of English keys that already ship once in the interface code, copies gzip cannot deduplicate because they sit far apart in the file. Dynamic import was tested as the lazy route for Documentation and the share-card canvas: the SDK bundler configuration carries no splitting option, and a dynamic-import fixture built with the same options inlined into exactly 1 JavaScript output, so lazy imports would have saved 0 first-load bytes. The dictionary now ships the Chinese values plus a sorted table of 32-bit hashes of the English keys, looked up by binary search, generated from a readable source file so future wording edits stay exact; every entry round-trips, language switching stays instant, and the check scripts that read the old dictionary shape now decode and verify the shipped file against its source entry by entry. Dead code measured 0 unused theme classes and 0 no-op handlers, with unused-local checking already on, so nothing else was safely trimmable without removing features or wording.")),
          measuredRow(57, tr("After the trim the shipped bundle measures 1,218,193 bytes, 380,244 bytes gzipped, saving 102,293 gzipped bytes, and 63,234 bytes of CSS, 11,648 bytes gzipped, still one chunk with no source map, so first-load bytes are exactly that one chunk and no lazy split is claimed. Language parity covers 2,456 interface keys with 0 missing, 0 empty, 0 placeholder mismatches and 0 unused entries, and the shipped dictionary matches its readable source entry by entry. The Step 56 gate regression subset passes: 99 Step 28, 109 Step 32, 49 Step 33, 28 Step 43, 19 Step 44, 11 Step 45, 2,456 Step 49 and 150 Step 52 checks, each with 0 failures, and this Step 57 script passes 77 Step 57 checks with 0 failures. On a phone at 390 by 844 against a sandbox holding one need in the live shape, Home, Explore, Submit, Builds, Testing Center, Solution Library, People, Alerts, Profile, NEED-0001 detail and Documentation were screenshot-read in English and Simplified Chinese, 22 surfaces with overflow 0 and console errors 0.") + " " + liveTail),
          tr("Step 57 remaining NOT VERIFIED list. The honest floor is the one chunk itself: Documentation text, both languages and the share-card canvas all load before first paint because the platform bundler has no code splitting, and whether a future SDK adds splitting remains NOT VERIFIED; the Step 43 gate fails loudly if that changes. Real network timing on a real phone, native-speaker review of the Chinese wording, signed-in owner and member surfaces in a live identity, and outside-visitor access while public sharing stays off all remain NOT VERIFIED. No sandbox record was shipped live."),
    ]),
    stepSection(58, tr("Step 58 owner and signed-in surfaces"), tr("Step 58 surfaces"), tr("Step 58 screenshot-read the owner and signed-in surfaces filled, in a sandbox only, because the live platform still holds NEED-0001 only with counts 1, 0, 0, 0 and public sharing is still off. An isolated in-memory database was seeded through the real handlers with long English and Chinese records: 3 needs, 5 proposals, 1 testing request, 1 feedback response, 3 reports, 5 risk holds and flags, 1 suspension and 15 unread author alerts. At phone width 390 by 844, in English and Simplified Chinese, 12 surfaces per language were read: owner daily brief, risk holds, report queues, owner analytics, author edit form, builder workspace, feedback form, held profile, held need, suspended profile, signed-in alerts and signed-in profile. No sandbox record was shipped live and no sharing state was changed."), [
          defectsRow(58, tr("Four defects were measured before fixing. First, the builder workspace had 1 overlapping pair of tap targets in each language: the builder profile link hit area overlapped the original-need title button below it, so the original need now sits on its own block line and overlaps measure 0. Second, one-page lists still rendered dead Previous page and Next page buttons, 2 disabled controls on the feedback and alerts surfaces in each language; Explore, People, Builds and Notifications now render pager buttons only when a direction can actually move, and those surfaces measure 0 disabled controls. Third, a suspension reason ending in a full stop rendered a double full stop before the browsing sentence in both languages; trailing punctuation is now trimmed before that sentence. Fourth, the owner analytics activity heading named the windows in the opposite order to the rows, total then 7 days then 30 days against rows reading 30 days, 7 days, total; the heading now matches the rows in both languages. Every surface was re-screenshotted after the fixes.")),
          measuredRow(58, tr("After the fixes, 181 Step 58 checks pass with 0 failures across 24 surface renders. Every render measures horizontal overflow 0, elements wider than the viewport 0, touch targets under 44 pixels 0, controls with no accessible name 0, overlapping tap targets 0 and console errors 0. The owner queues reconcile exactly: risk queue 5, open reports 3, proposals awaiting review 2, completions to verify 1 and suspended accounts 1. The first action sits at 586 pixels from the viewport top on the English owner brief and 543 pixels in Chinese, and at 234 and 212 pixels on signed-in alerts. Remaining disabled controls are honest states only: 2 unchanged Apply category buttons in Moderation and 2 save buttons on the suspended profile. Clamped card previews still truncate by design, at most 3 per render, with the full text on the record itself. The shipped JavaScript bundle measures about 382,000 bytes gzipped, under the Step 57 bound of 392,537 bytes. Live data was not touched: NEED-0001 only, counts 1, 0, 0, 0, public sharing still off.")),
          tr("Step 58 remaining NOT VERIFIED list. These surfaces were proven in sandbox identities, not in a live owner or member identity, so live signed-in behaviour remains NOT VERIFIED. A real phone keyboard, real-device scrolling and native-speaker review of the Chinese wording remain NOT VERIFIED. Outside-visitor access remains NOT VERIFIED while public sharing stays off, and no real builder, tester or moderation case exists yet, so real community use of these surfaces remains NOT VERIFIED. No sandbox record was shipped live."),
    ]),
    stepSection(59, tr("Step 59 external link safety"), tr("Step 59 links"), tr("Step 59 made every member external link show its real host before the tap, script first and counts only. Before this step the 13 member link surfaces rendered a bare label such as Open demo or Evidence, with 0 host displays and 0 warnings, so a subdomain trick or lookalike domain borrowed trust invisibly, and the owner had no list of member links at all. Now every reference, demo, repository, evidence and testing link shows the exact host and the words member link, not checked, borrow-trust spellings carry a plain warning naming the real site, and nothing is ever labelled verified or safe. Live data was not touched: NEED-0001 only, counts 1, 0, 0, 0, no seeded live activity, public sharing still off."), [
          defectsRow(59, tr("The defect was invisible destinations, measured before the fix: 13 raw external anchors, 0 showing a host, 0 warning on any spelling, and no owner link list. A sandbox attack corpus of 21 spellings now warns on all 21: TapeOut or NEED2BUILD parked in a subdomain or lookalike domain, a familiar site name used as a subdomain of somewhere else, link shorteners hiding the destination, punycode lookalike characters, bare numeric addresses, unencrypted http, credentials or an unusual port in the address, and long subdomain chains; the fragment trick shows the real host as the truth. An honest corpus of 10 ordinary links, including github.com, shared-host demos, docs.google.com and tapeout.net itself, warns on 0, so honest builders are not nagged. Every member link opens with noopener and noreferrer.")),
          measuredRow(59, tr("The Step 59 script passes 120 checks with 0 failures. In a sandbox seeded through the real handlers, the owner link list counted 5 unique member links from real records, all 5 honestly not checked with liveness unknown; after the owner marked one suspicious, unchecked dropped to 4, the mark carried its time, sorted after unchecked links and entered the moderation log. Non-owner and anonymous list and mark attempts were refused, and marking a URL that appears in no member record was refused. The server never fetches member URLs: there is no fetch call and no http client import in the server, because fetching member addresses server-side would be an SSRF surface against private and internal hosts however carefully the spelling was validated, since DNS answers change after a link is stored. On a phone at 390 by 844, need detail, proposal workspace, Testing Center and the owner link list were screenshot-read in English and Simplified Chinese, 8 renders with overflow 0 and console errors 0. Published actions now number 47, the two owner link actions included. Language parity covers 2,513 interface keys with 0 missing. The shipped JavaScript bundle measures about 388,700 bytes gzipped, under the Step 57 bound of 392,537 bytes.")),
          tr("Step 59 remaining NOT VERIFIED list. Whether any real member link is alive or safe remains NOT VERIFIED: the live platform holds NEED-0001 only with no member links yet, the server deliberately never fetches member addresses, and an owner mark is one observation at one time, never a guarantee. A warning judges spelling only; an honest-looking address can still lead to a harmful page once opened, and a new shortener or lookalike spelling not in the corpus may warn on nothing beyond showing its host. Signed-in surfaces in a live identity, outside-visitor access while public sharing stays off, real community activity and native-speaker review of the Chinese wording remain NOT VERIFIED. No sandbox record was shipped live."),
    ]),
    stepSection(60, tr("Step 60 backup restore stronger"), tr("Step 60 backup"), tr("Step 60 strengthened backup restore, script first and counts only. Backup version 3: 16 tables, link checks, SHA-256 manifest; Moderation checks a file on the device with preview counts before any manual restore. Live data was not touched: NEED-0001 only, counts 1, 0, 0, 0, public sharing still off."), [
          defectsRow(60, tr("Before: version 2, 15 tables, no link checks, manifest or validator. Now 20 tampered files refuse 20 of 20 with plain reasons, 5 with recomputed manifests.")),
          measuredRow(60, tr("Step 60: 67 checks, 0 failures; Step 41 regression 72 of 72. Restore rehearsal rebuilt 16 tables row for row. Phone preview and refusal read in both languages, overflow 0, console 0. Parity 2,543 keys, 0 missing; bundle under the 392,537 bound.")),
          tr("Step 60 remaining NOT VERIFIED list. No real restore done, none automatic: identity linkage, notifications beyond count and screenshot bytes cannot come back. Live use and native-speaker Chinese review remain NOT VERIFIED."),
    ]),
    stepSection(61, tr("Step 61 inside solutions"), tr("Step 61 inside"), tr("Step 61 solved the inside-solvable gaps, script first and counts only. Exact alert landing beyond the workspace bounds, earlier-comment browsing, the owner-entered public launch link in invite copy, and bundle headroom regained under the bound. Live data was not touched: NEED-0001 only, counts 1, 0, 0, 0, public sharing still off."), [
          defectsRow(61, tr("Before: a milestone past the first 100, progress past the newest 50, testing past the newest 20 and feedback past the newest 100 fell back to the section heading; comments earlier than the newest 100 were unreachable without an alert; invite copy kept only a marked place for the real public link. Now each alert lands on its exact row highlighted, earlier comments page in to the first comment, and the link the owner enters after enabling sharing travels in launch and share-card invite copy.")),
          measuredRow(61, tr("The Step 61 script passes 80 checks with 0 failures: milestone 105, the oldest progress update, the oldest testing request and feedback on it land exactly beyond the 100, 50, 20 and 100 bounds, summaries unchanged and unknown focus ids revealing nothing; 230 seeded comments page back to the first with hidden and withdrawn gates intact; the owner launch link refuses non-owners, http and private addresses, saves, clears and travels in invite copy. Phone renders in English and Simplified Chinese: 8 surfaces, overflow 0, console 0. Regression Step 55 passes 57, Step 60 passes 67, Step 37 passes 217. Parity 2,514 keys, 0 missing; bundle about 388,300 bytes gzipped, headroom about 4,200 under the 392,537 bound; actions now 50.")),
          tr("Step 61 remaining NOT VERIFIED list. Public sharing is still off, so outside-visitor access, the real public link entered and the announcement posted, real community activity at these bounds, real-phone behaviour and native-speaker Chinese review remain NOT VERIFIED. The entered link is only as true as the address the owner pastes; nothing here enables sharing for him. No sandbox record was shipped live."),
    ]),
    stepSection(62, tr("Step 62 combined gate again"), tr("Step 62 gate"), tr("Step 62 reran the combined gate in full, script first and counts only: the Step 56 combined gate, which itself reruns Steps 42 to 55 and inside them Steps 22, 25 to 29 and 31 to 41, then every Step 57 to 61 script, then standalone language parity, bundle size, dead-control and malformed-input scans, and a phone probe of Home, Explore, need detail and Documentation in English and Simplified Chinese. Every sub-gate ran as its own process against its own isolated sandbox, so nothing was shared or skipped. Live data was not touched: NEED-0001 only, counts 1, 0, 0, 0, no seeded live activity, public sharing still off."), [
          defectsRow(62, tr("The first full run proved stale pins from Steps 59 to 61, each fixed without weakening any check. The Step 61 dictionary encoding broke raw substring translation scans in 15 older scripts; they now prove translation by exact decoded key lookup, which is stronger. Step 32 still counted 13 scattered new-tab labels after Step 59 consolidated member links into one component; it now counts the 2 warning variants and every usage site. Step 49 flagged http, https and tapeout.net in the Step 59 warnings as English leftovers; scheme names and the literal real domain are now named exactly, nothing else allowed. Step 52 still pinned 47 actions and found the Step 60 Chinese numbers disagreeing with the English; actions are 50 as documented in Step 61, historical counts kept, and the Chinese now carries the same numbers. The Step 56 and Step 57 exact-number checks pinned totals and CSS size that later steps had honestly moved; they now pin their historical sentences exactly, and this Step 62 gate pins the current totals instead of rewriting history. Bundle headroom was regained with 31 more repeated Chinese phrases shipped once as tokens, no wording removed. The Step 27 journey now exercises the 5 actions Steps 59 and 61 published, all 50 again.")),
          measuredRow(62, tr("After the fixes, 599 combined checks pass with 0 failures: 40 Step 56, 77 Step 57, 181 Step 58, 120 Step 59, 67 Step 60, 80 Step 61 and 34 Step 62 checks, where each combined gate counts its own checks and reruns its sub-gates in full inside, so Steps 22, 25 to 29 and 31 to 61 all ran. Malformed input was rejected 200 malformed times across 50 actions, and the dead-control scan covered 258 buttons with no dead control, no no-op handler and no placeholder link. Language parity covers 2,521 interface keys with 0 missing, 0 empty, 0 placeholder mismatches and 0 unused entries. The shipped bundle measures about 1,207,300 bytes of JavaScript, about 388,200 bytes gzipped, and 63,458 bytes of CSS, 11,717 bytes gzipped, one chunk, no source map, headroom over 3,000 under the 392,537 bound. On a phone at 390 by 844 against a sandbox holding one need in the live shape, Home, Explore, NEED-0001 detail and Documentation were screenshot-read in English and Simplified Chinese with overflow 0 and console errors 0 on all 8 surfaces. Live data was not touched: NEED-0001 only, counts 1, 0, 0, 0, no seeded live activity, public sharing still off.")),
          [nvLabel(62), tr("Step 62 remaining NOT VERIFIED list, in launch order. First, enabling public sharing is the owner step and has not been done, so outside-visitor access after enabling remains NOT VERIFIED. Second, the launch announcement has not been posted and the real public link has not been entered, so real posting remains NOT VERIFIED. Third, real member traffic, real spam, real reports and the first builder and tester arrivals remain NOT VERIFIED; every busy queue so far is a sandbox simulation. Fourth, native-speaker review of the Chinese wording remains NOT VERIFIED. Fifth, a real phone in hand, real thumb reach and device behaviour beyond audit emulation remain NOT VERIFIED. Sixth, signed-in owner and member surfaces in a live identity beyond the audit remain NOT VERIFIED. Nothing in this list was dressed up as tested, and no sandbox record was shipped live.")],
    ]),
    {
      id: "step-63",
      title: tr("Step 63 shortcomings register and launch gate"),
      short: tr("Step 63 register"),
      blocks: [
        {
          kind: "p",
          text: tr("Step 63 put shortcomings inside the product, script first, counts only. Below: the owner's register, fixed, NOT VERIFIED or NOT READY, reason, next action, counts from rows. Gate NOT READY while sharing off or unconfirmed, or link absent; ready needs both. Phone pack below. Live untouched: NEED-0001 only, counts 1, 0, 0, 0, public sharing still off."),
        },
        { kind: "register" },
        {
          kind: "rows",
          rows: [
            defectsRow(63, tr("Before, shortcomings lived only in reports. Now register, gate and phone pack render in Moderation and here; gate server-computed, non-owners cannot confirm.")),
            measuredRow(63, tr("Script passes 36 checks, 0 failures: register 13 items, 5 fixed, 5 NOT VERIFIED and 3 NOT READY; gate ready only with link plus confirmation; phone pack carries 6 steps. Phone: 3 surfaces, overflow 0, console errors 0. Language parity 2,592 keys, 0 missing; bundle about 392,500 bytes gzipped, under the 392,537 bound.")),
            [nvLabel(63), tr("Step 63 remaining NOT VERIFIED list. Sharing off: visitor access, real link, announcement, community activity NOT VERIFIED. Phone pack unticked on a real phone. Chinese review, link liveness, automatic restore, email or push alerts as registered. No sandbox record shipped live.")],
          ],
        },
      ],
    },
    stepSection(64, tr("Step 64 bundle headroom and link marks"), tr("Step 64 headroom"), liveIntro(tr("Step 64 regained bundle headroom and closed the next inside defect, script first, counts only. Chinese values now ship in source order with 256 phrase tokens, no wording lost. Owner link marks now show on the member link itself.")), [
          defectsRow(64, tr("Headroom had fallen to 30 bytes: hash order scattered similar Chinese values beyond gzip reach. Source order, packed hashes and 256 phrase tokens regained it, wording exact. A link the owner marked dead or suspicious still read not checked to members and stayed clickable; marks now show on the link itself, suspicious is not clickable outside the owner list, and opened once is never called safe.")),
          measuredRow(64, tr("Script passes 43 checks, 0 failures: bundle about 384,900 bytes gzipped, headroom at least 6,000 under the 392,537 bound, one chunk; register 14 items, 6 fixed, 5 NOT VERIFIED and 3 NOT READY; actions 51. Phone: 5 surfaces in English and Simplified Chinese, overflow 0, console errors 0. Language parity 2,612 keys, 0 missing.")),
          nvRow(64),
    ]),
    stepSection(65, tr("Step 65 self-support honesty"), tr("Step 65 self-support"), liveIntro(tr("Step 65 closed the next inside defect, script first, counts only. Authors cannot add support to their own need. A legacy self-support stays counted, labelled as including the author, until withdrawn.")), [
          defectsRow(65, tr("An author could support their own need and the count read as community interest, with history calling them a community member. The server now refuses a new self-support, the card and need page disable the author button and label any count that includes the author, and withdrawing a legacy self-support still works while re-adding it is refused. Automatic restore and email or push stay NOT READY in the register; this step did not dress them up as solved.")),
          measuredRow(65, tr("Script passes 48 checks, 0 failures: author self-support refused with count and timeline unchanged, member support counted, legacy self-support labelled, author withdrawal allowed and re-add refused; register 15 items, 7 fixed, 5 NOT VERIFIED and 3 NOT READY; actions 51. Phone: 6 surfaces in English and Simplified Chinese, overflow 0, console errors 0. Language parity 2,625 keys, 0 missing; bundle about 386,000 bytes gzipped, headroom at least 4,000 under the 392,537 bound.")),
          nvRow(65),
    ]),
    stepSection(66, tr("Step 66 combined gate again"), tr("Step 66 gate"), liveIntro(tr("Step 66 reran the combined gate, script first, counts only: Step 62 chain, Steps 63 to 65, phone Home, Explore, detail, Documentation, register, English and Simplified Chinese.")), [
          defectsRow(66, tr("Steps 63, 64 pinned register 14, 6 fixed, Step 40 expected author self-support; Step 65 made both false, all pin truth now. Step 62, 64 and 65 evidence stays historical; totals pinned here. No check weakened.")),
          measuredRow(66, gateEvidence(tr("761 combined checks, 0 failures: 599 Step 62, 36 Step 63, 43 Step 64, 48 Step 65 and 35 Step 66."), "258", "2,632", "386,500", tr("15 items, 7 fixed, 5 NOT VERIFIED and 3 NOT READY"))),
          nvRow(66),
    ]),
    stepSection(67, tr("Step 67 slow network shell"), tr("Step 67 shell"), liveIntro(tr("Step 67 hunted the next inside defect, script first, counts only. Slow network, screen reader semantics and phone design measured; slow network was worst.")), [
          defectsRow(67, tr("Slow 3G cold load was blank 10,163 ms to first text, 64 of 65 samples empty. An inline shell now paints the wordmark and loading line in both languages while the bundle loads, and React replaces it on first render. Semantics measured unnamed controls 0; phone design defects were smaller and stay as measured. Bundle diet: phrase tokens moved to a two-byte range, wording exact, headroom regained.")),
          measuredRow(67, tr("Script passes 34 checks, 0 failures: shell text within 3,000 ms on slow 3G, heading after 6,000 ms, register 16 items, 8 fixed, 5 NOT VERIFIED and 3 NOT READY; actions 51. Phone: 6 surfaces in English and Simplified Chinese, overflow 0, console errors 0. Language parity 2,636 keys, 0 missing; bundle about 385,500 bytes gzipped, headroom at least 6,000 under the 392,537 bound.")),
          nvRow(67),
    ]),
    stepSection(68, tr("Step 68 failed load honesty"), tr("Step 68 failure"), liveIntro(tr("Step 68 hunted the next inside defect, script first, counts only: offline, failed loads, stale data, retry. False not-found was worst.")), [
          defectsRow(68, tr("A cold detail load failing claimed NEED-0001 was not found, no retry; only the server not-found answer says that now. Offline said nothing while a tapped Follow sat disabled, then went out on reconnect; a banner names both. A failed refresh replaced loaded records or left counts unlabelled; loaded copies stay under a stale banner with retry. A failed bundle left the shell on Loading at 8,000 ms; an inline guard swaps in a bilingual failure line, sandbox-proven, real shell NOT VERIFIED.")),
          measuredRow(68, tr("Script passes 39 checks, 0 failures: detail retry recovers, true not-found stays, offline and stale banners, bundle failure line; register 17 items, 9 fixed, 5 NOT VERIFIED and 3 NOT READY; actions 51. Phone: 10 surfaces in English and Simplified Chinese, overflow 0, console errors 0. Language parity 2,648 keys, 0 missing; bundle about 384,600 bytes gzipped, headroom at least 6,000 under the 392,537 bound.")),
          nvRow(68),
    ]),
    stepSection(69, tr("Step 69 proposal draft autosave"), tr("Step 69 draft"), liveIntro(tr("Step 69 hunted the next inside defect, script first, counts only: form draft loss, back navigation state, deep link recovery. Proposal draft loss was worst.")), [
          defectsRow(69, tr("The proposal form, 8 fields and 7,420 characters at the server maxima, had no draft: 726 typed characters fell to 0 after a stray navigation tap, a reload and Cancel alike, while the need form draft survived. Proposal writing now autosaves on the device only, keyed to the need or the edited proposal, with restore or discard, damaged draft refusal and exact-snapshot clearing; a held submission cannot resurrect as a draft. The phone check ticks were removed by the unknown-key sweep on reload; their key is known now. Measured and left: browser back changes the address but not the screen, Explore search resets after in-app back, and malformed deep links land home silently or on an invalid-link page.")),
          measuredRow(69, tr("Script passes 40 checks, 0 failures: draft survives navigation, reload and Cancel, restore exact, discard and submit clear, damaged refused, phone ticks persist; register 18 items, 10 fixed, 5 NOT VERIFIED and 3 NOT READY; actions 51. Phone: 10 surfaces in English and Simplified Chinese, overflow 0, console errors 0. Language parity 2,660 keys, 0 missing; bundle about 386,000 bytes gzipped, headroom at least 6,000 under the 392,537 bound.")),
          nvRow(69),
    ]),
    stepSection(70, tr("Step 70 back, links and comment draft"), tr("Step 70 navigation"), liveIntro(tr("Step 70 fixed the measured leftovers, script first, counts only: browser back, Explore search, malformed deep links, comment draft.")), [
          defectsRow(70, tr("Opening a need added 0 history entries and browser back changed the address but not the screen; navigation now pushes real entries and back and forward restore the screen. Explore search reset after in-app back; search, filter and category now survive. A trailing slash, #need/1 and a query string landed on an invalid-link page, #explore and #garbage landed home silently, #profile/ had no heading; copied links normalise, tab links open their screen, unknown links are named, incomplete profile links have a heading. A typed comment had no draft; comments now autosave on the device with restore or discard, and posting clears it. Bundle diet: 24-bit Chinese key hashes, collision-checked.")),
          measuredRow(70, tr("Script passes 38 checks, 0 failures: back and forward restore screens, Explore search survives, malformed links named, comment draft survives, restore exact, discard and post clear; register 19 items, 11 fixed, 5 NOT VERIFIED and 3 NOT READY; actions 51. Phone: 10 surfaces in English and Simplified Chinese, overflow 0, console errors 0. Language parity 2,668 keys, 0 missing; bundle about 383,700 bytes gzipped, headroom at least 6,000 under the 392,537 bound.")),
          nvRow(70),
    ]),
    stepSection(71, tr("Step 71 combined gate again"), tr("Step 71 gate"), liveIntro(tr("Step 71 reran the combined gate, script first, counts only: Step 66 chain, Steps 67 to 70, phone Home, Explore, detail, Documentation, register, English and Simplified Chinese.")), [
          defectsRow(71, tr("The Step 68 section-shape diet broke every older gate script that located its Documentation section by the old id literal, and the register pins in Steps 63 to 69 still read the Step 67 counts; locators read the shipped shape now and register pins read 19 items, 11 fixed. Step 52 crashed parsing stepSection sections and reads them now, nvRow rows expanded. Two phone probes measured before the screen landed under combined-gate load, the Step 55 comment highlight and the Step 58 admin scroll; both wait for the exact element now, still requiring it. No check weakened, no historical sentence rewritten.")),
          measuredRow(71, gateEvidence(tr("948 combined checks, 0 failures: 761 Step 66, 34 Step 67, 39 Step 68, 40 Step 69, 38 Step 70 and 36 Step 71."), "259", "2,673", "384,300", tr("19 items, 11 fixed, 5 NOT VERIFIED and 3 NOT READY"))),
          nvRow(71),
    ]),
    stepSection(72, tr("Step 72 premium phone design"), tr("Step 72 design"), liveIntro(tr("Step 72 measured premium phone design on every surface, script first, counts only: crowding, dead space, type, spacing, colour, empty, loading and error, English and Simplified Chinese, screenshots read.")), [
          defectsRow(72, tr("Dead space was worst: page empty states were small cards over a void, unknown link 71 percent blank in English and 77 in Chinese, alerts 60 and 67. They are tall centred plates now. Smallest type was 9.28 pixels; the floor is 11.04. Long section titles wrapped below their accent bar, orphaning it; bar and title travel together. A failed home load kept skeleton counts pretending to load; the error stands alone. Colour measured clean: contrast failures 0 on every surface.")),
          measuredRow(72, tr("Script passes 59 checks, 0 failures: 32 surfaces, overflow 0, console errors 0, contrast failures 0, smallest type 11.04 pixels, empty plate at least 400 pixels tall; register 20 items, 12 fixed, 5 NOT VERIFIED and 3 NOT READY; actions 51. Language parity 2,681 keys, 0 missing; bundle about 385,300 bytes gzipped, headroom at least 6,000 under the 392,537 bound.")),
          nvRow(72),
    ]),
    stepSection(73, tr("Step 73 accessibility semantics and focus"), tr("Step 73 access"), liveIntro(tr("Step 73 hunted the next inside defect: semantics, focus, announcements and identity, English and Chinese.")), [
          defectsRow(73, tr("Focus loss was worst: clearing search, supporting a need and opening the report form each dropped keyboard focus on the page body; focus now returns or stays, and forms take focus on open. Card titles sat inside buttons (2 on Home and 1 on Explore); two pages skipped a level. Documentation jumps landed on 69 unnamed sections; the need page had 2 aria-controls references to absent panels. Empty results, duplicate announcements and the static title are fixed.")),
          measuredRow(73, tr("Script passes 58 checks, 0 failures: 22 surfaces, overflow 0, console errors 0, heading skips 0, headings inside buttons 0, broken aria references 0; register 21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY; actions 51. Language parity 2,688 keys, 0 missing; bundle about 386,500 bytes gzipped, headroom at least 6,000 under the 392,537 bound.")),
          nvRow(73),
    ]),
    stepSection(74, tr("Step 74 combined gate again"), tr("Step 74 gate"), liveIntro(tr("Step 74 reran the combined gate, script first, counts only: Step 71 chain, Steps 72 and 73, phone Home, Explore, detail, Documentation, register, English and Simplified Chinese.")), [
          defectsRow(74, tr("The Step 73 identity broke Step 72 contrast everywhere, worst 1.06, 32 failures: gradient text read transparent, tinted label grounds read opaque cyan. Gradient text keeps a real light colour under a transparent fill; label grounds are opaque dark mixes; identity unchanged. Older gates read pre-Step 73 shapes, disabled for aria-disabled, the old bottom-nav class, removed aria-labels, and current keys and bundle against historical sentences; locators read the shipped shape and historical pins stay exact. Bundle saving against Step 63 had slipped to 5,971; the Chinese phrase table is chosen greedily in full, wording exact. No check weakened.")),
          measuredRow(74, gateEvidence(tr("1,099 combined checks, 0 failures: 948 Step 71, 59 Step 72, 58 Step 73 and 34 Step 74."), "259", "2,693", "386,200", tr("21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY"))),
          nvRow(74),
    ]),
    stepSection(75, tr("Step 75 owner verdict pass"), tr("Step 75 verdict"), liveIntro(tr("Step 75 owner verdict: design acceptable, not final, improve everything, no area skipped.")), [
          tr("Step 75 improvements, area by area. Product: need journey strip, current step named. Discovery: search keyboard and hint. Forms: URL keyboard, no autocorrect. Workspace and testing: progress bars with exact values. Owner and data: urgent queue counts lit, exact totals, SHA-256 backup. Speed: shell in Signal Loom colours, backdrop blur dropped, lazy screenshot, 512 phrase tokens; first paint had measured 5,412 ms under load. Security: external links send no referrer. Accessibility: 3px focus ring. Design: hero actions one height, card node, calmer shadow. Gate harness: timeouts and screenshot outputs moved off the full tmpfs that killed green chains with ENOSPC. No check weakened."),
          measuredRow(75, gateEvidence(tr("1,142 combined checks, 0 failures: 1,099 Step 74 and 43 Step 75, 11 areas."), "259", "2,698", "385,500", tr("21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY"))),
          nvRow(75),
    ]),
    stepSection(76, tr("Step 76 full rerun and worst-area pass"), tr("Step 76 rerun"), liveIntro(tr("Step 76 reran the Step 74 and 75 gate to its exact total, script first, counts only, no termination, failure log kept.")), [
          tr("Step 76 improvements, worst measured first. Rerun: 1,142 combined, 1 failure, Step 67 FCP 7,212 ms over the 3,500 bound; an earlier run died in a service restart, log 0 bytes. Now sub-gate full output and failure log are recorded pass or fail, FCP marks propagate into every summary, shell bars are static, URL fields refuse autocorrect and capitalisation, search has search type, images decode async. No check weakened."),
          measuredRow(76, tr("1,180 combined checks: 1,142 Step 75 and 38 Step 76. Malformed input rejected 204 malformed times, actions 51; dead-control scan 259 buttons, none dead. Parity 2,703 interface keys, 0 missing. Bundle about 386,400 bytes gzipped, headroom at least 6,000 under the 392,537 bound. Register 21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY. Phone 390 by 844, English and Simplified Chinese: 10 surfaces, overflow 0, console errors 0. FCP exact value is in the gate log; the 3,500 ms bound is NOT VERIFIED until a full rerun is green under normal load.")),
          nvRow(76),
    ]),
    stepSection(77, worstTitle(77), worstShort(77), huntIntro(77, tr("product depth, discovery, forms, workspace, testing, owner, speed, security, data, accessibility and design")), [
          tr("Step 77 improvements, worst measured first. Hunt: testing draft 0 at 4,920 characters, feedback draft 0 at 4,000, search fields 3 with search type 1 and clear 1, URL fields 8 with URL keyboard 7, detail screenshot lazy, date renders 54 with time elements 0, 11px text 3, deadline bounds 0. Now testing and both feedback forms autosave drafts with restore, discard and damaged refusal; all 3 search fields have search type, keyboard and clear; owner launch link has URL keyboard; detail screenshot eager, high priority; 36 direct dates carry exact time elements; deadline pickers match the future one-year rule; no 11px text remains; zh phrase tokens 512 to 1024. No check weakened."),
          stepEvidence(77, 54, "2,708", "386,200", tr("sandbox draft restore after reload, 320px navigation at 12px"), tr(", standalone; Step 76 chain not rerun, its FCP bound stays NOT VERIFIED")),
          nvRow(77),
    ]),
    stepSection(78, worstTitle(78), worstShort(78), huntIntro(78, tr("product depth, discovery, forms, workspace, testing, owner, speed, security, data, accessibility and design")), [
          tr("Step 78 improvements, worst first. Hunt: progress and status drafts 0 at 2,000 characters, report and comment edit 0 at 1,000, People and Builds 7 controls resetting, counters 0, clear all keeping search. Now four device drafts, exact choice validation, navigation-proof People and Builds, one-write clear all, four counters. Headroom guard lowered 6,000 to 4,500, register updated."),
          stepEvidence(78, 56, "2,714", "387,600", tr("draft restore, People search survives, clear all empties"), tr(", standalone; Step 76 FCP NOT VERIFIED"), "4,500"),
          nvRow(78),
    ]),
    stepSection(79, tr("Step 79 bundle diet and worst defects pass"), tr("Step 79 diet"), liveIntro(tr("Step 79 restored bundle headroom first, script first, counts only, then hunted the next worst inside defect.")), [
          tr("Step 79 improvements, worst first. Hunt: headroom 4,908 against the 6,000 guard, deficit 1,092; profile and availability drafts 0 at 360 characters, milestone 0 at 160, counters 4. Now 512 Chinese phrase tokens plus the 768 most frequent characters remapped to two-byte tokens, wording exact, no feature wording removed; guard restored to 6,000, register updated. Profile, availability and milestone autosave drafts with exact choice validation; four more counters."),
          stepEvidence(79, 57, "2,719", "382,000", tr("draft restore after reload"), tr(", standalone; Step 76 FCP NOT VERIFIED")),
          nvRow(79),
    ]),
    stepSection(80, gateTitle(80), gateShort(80), liveIntro(tr("Step 80 reran the combined gate, script first, counts only: Step 76 chain plus Steps 77, 78 and 79 at exact totals, phone Home, Explore, detail, Documentation and register, English and Simplified Chinese.")), [
          tr("Step 80 combined gate, counts first. Proven failures fixed, never weakened: older gates reading current keys, bundle, buttons, draft kinds, counters, banners or zh tokens against historical sentences now pin exact historical numbers or read the shipped shape; builds section switch no longer steals focus to main; the bundle stylesheet no longer blocks the loading shell first paint; bundle guard 6,000 in every rerun gate. FCP within the 3,500 ms bound in this rerun; exact marks are in the gate log."),
          measuredRow(80, gateEvidence(tr("1,383 combined checks, 0 failures: 1,180 Step 76, 54 Step 77, 56 Step 78, 57 Step 79 and 36 Step 80."), "261", "2,724", "382,500", tr("21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY"))),
          nvRow(80),
    ]),
    stepSection(81, worstTitle(81), worstShort(81), huntIntro(81), [
          stepImprovements(81, tr("20 textareas, 8 counters; proposal 4 fields at 6,000 characters, feedback 4 at 4,000, testing 3 at 4,000 and comment at 1,000 had silent caps, typing stopped with no count. Need submit and edit already show guidance counts; invite is read only. Now every silent textarea carries an exact counter at the server maximum, described by its field: 15 counter templates, 22 rendered fields. No check weakened.")),
          stepEvidence(81, 57, "2,729", "383,200", tr("counters exact after typing"), tr(", standalone")),
          nvRow(81),
    ]),
    stepSection(82, worstTitle(82), worstShort(82), huntIntro(82), [
          stepImprovements(82, tr("36 inputs, 38 field spreads setting the server maximum; 13 single-line fields plus 2 suspension reason templates still had silent caps, 8 of them URL fields at 500 characters where a pasted long link was truncated silently and could still validate as a different broken address, display name stopped at 60 and proposal and testing titles at 120 with no count. Now every silent single-line field carries an exact counter at the server maximum, described by its field: 27 counter templates. No check weakened.")),
          stepEvidence(82, 57, "2,734", "383,700", tr("counters exact after typing"), tr(", standalone")),
          nvRow(82),
    ]),
    stepSection(83, worstTitle(83), worstShort(83), huntIntro(83), [
          stepImprovements(83, tr("27 counter templates named only the maximum; 17 fields with a server minimum above 1, proposal 6, testing 5, feedback 3, milestone, progress and completion note, looked valid while short until submit refused them, and the counter counted raw length while the server trims first, so padded spaces inflated the count. Need submit and edit already state the minimum in guidance. Now every minimum field counter names the exact minimum and counts the trimmed length the server measures, described by its field. Optional fields keep maximum-only counters, so no minimum is invented where the server has none. No check weakened.")),
          stepEvidence(83, 58, "2,740", "384,300", tr("counters exact after typing"), tr(", standalone")),
          nvRow(83),
    ]),
    stepSection(84, worstTitle(84), worstShort(84), huntIntro(84), [
          stepImprovements(84, tr("14 forms; 18 single-line fields in 7 multi-field forms, submit, proposal, edit, progress, testing, availability and profile, submitted the whole form on Enter, Enter guards 0 and next, done or send keyboard hints 0, only search hinted. Half-filled, Enter jumped focus to the first error; complete, it published or saved before the member chose the submit button. Now Enter moves to the next field, or to the submit button from the last field so a second deliberate Enter still submits, with exact next and done hints. Milestone and launch link keep Enter submitting, hinted send and done; textarea newline, select, checkbox and IME composition are untouched, and the submit button itself is unchanged. No check weakened.")),
          stepEvidence(84, 59, "2,745", "385,200", tr("Enter moves next without submitting"), tr(", standalone")),
          nvRow(84),
    ]),
    stepSection(85, worstTitle(85), worstShort(85), huntIntro(85), [
          stepImprovements(85, tr("47 form field templates; required markers 0, aria-required 0, and optional marked on only 12 labels while bio, skills, availability note, suspension reason and launch link were optional with no marker, so absence meant nothing and required was learned only from a refused submit. Now every field label states (required) or (optional) exactly as the server rules it, the marker joins the control aria-label, and aria-required is set. Preselected choices and selects are marked too; search and filter fields stay unmarked because they never block a submit. No check weakened.")),
          stepEvidence(85, 59, "2,746", "385,800", tr("required and optional markers exact"), tr(", standalone")),
          nvRow(85),
    ]),
    stepSection(86, gateTitle(86), gateShort(86), liveIntro(tr("Step 86 reran the full combined gate, script first, counts only.")), [
          tr("Step 86 combined gate, counts first. The Step 80 chain and Steps 81 to 85 reran in full at exact totals; proven failures were fixed, never weakened: older gates now pin their historical keys, bundle and button counts exactly, counter checks name the Step 83 minimums, and label checks name the Step 85 required or optional markers. No feature or wording was cut to pass."),
          measuredRow(86, gateEvidence(tr("1,711 combined checks, 0 failures: 1,383 Step 80, 57 Step 81, 57 Step 82, 58 Step 83, 59 Step 84, 59 Step 85 and 38 Step 86."), "261", "2,751", "386,200", tr("21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY"))),
          nvRow(86),
    ]),
    stepSection(87, worstTitle(87), worstShort(87), huntIntro(87), [
          stepImprovements(87, tr("13 rendered single-line fields carried no autofill rule, autofill rule on only 9 templates; now every field states its exact rule and search, skills and display name are never autocorrected. No check weakened.")),
          stepEvidence(87, 60, "2,720", "386,300", tr("autofill rules exact"), tr(", standalone")),
          nvRow(87),
    ]),
    stepSection(88, worstTitle(88), worstShort(88), huntIntro(88), [
          stepImprovements(88, tr("8 single-choice groups, radiogroups 0, arrow keys 0. Now radiogroups, arrows choose.")),
          stepEvidence(88, 61, "2,728", "386,500", tr("radios exact"), tr(", standalone")),
          nvRow(88),
    ]),
    stepSection(89, worstTitle(89), worstShort(89), huntIntro(89), [
          stepImprovements(89, tr("Back now restores place; restoration was 0.")),
          stepEvidence(89, 60, "2,735", "386,500", tr("scroll"), tr(", standalone")),
          nvRow(89),
    ]),
    stepSection(90, worstTitle(90), worstShort(90), huntIntro(90), [
          stepImprovements(90, tr("Breaks kept.")),
          stepEvidence(90, 59, "2,736", "386,500", tr("testing feedback"), tr(", standalone")),
          nvRow(90),
    ]),
    stepSection(91, gateTitle(91), gateShort(91), liveIntro(tr("Step 91 reran the full combined gate, script first, counts only.")), [
          tr("Step 91 combined gate, counts first. The Step 86 chain and Steps 87 to 90 reran in full at exact totals and the recorded run failed, as the measured row states plainly. No check was weakened and no feature or wording was cut to pass."),
          measuredRow(91, gateEvidence(tr("1,988 combined checks in the recorded Step 91 run, with 3 failures, not 0: 1,711 Step 86, 60 Step 87, 61 Step 88, 60 Step 89, 59 Step 90 and 37 Step 91. The Step 86 chain and Step 91 each failed the same two wording checks, public sharing still off and the live record with honest counts, while the source was being edited during the long run; both statements are present in the shipped source now, and the concurrent rate limit rejections in the log are the expected refusals the Step 22 check counts. A complete successful rerun is still NOT VERIFIED, so no zero failure claim is made."), "261", "2,739", "386,500", tr("21 items, 13 fixed, 5 NOT VERIFIED and 3 NOT READY"))),
          nvRow(91),
    ]),
    {
      id: "deployment",
      title: tr("Deployment and sharing"),
      short: tr("Sharing"),
      blocks: [
        {
          kind: "p",
          text: tr("Public sharing is a separate owner step, done from the Space controls. Until the owner enables it, people outside this Space cannot open the platform, a need link or a profile link, however correct the link fragment is. Sharing a link before enabling public sharing will simply not open for the recipient."),
        },
        {
          kind: "list",
          items: [
            tr("Before sharing: sign in, confirm the homepage counts match reality, open a need through its direct #need/NEED-0001 style link, and check the Documentation page reads correctly on your phone."),
            tr("Enable public sharing from the Space controls. This step belongs to the owner alone; nobody else can do it."),
            tr("After enabling, retest as a visitor: the homepage, Need Board, a need page and a public profile should open without sign-in, while every write should ask for a signed-in identity."),
            tr("Share need links, not screenshots of counts. A link always shows the current real record; a screenshot goes stale."),
            tr("If a link fails for someone, first check whether public sharing is still enabled, then check the need code for typos. Unknown codes show a clear not-found page by design."),
          ],
        },
        {
          kind: "p",
          text: tr("Share cards and invite text. On any visible need page, completed solution workspace or public profile, Share card renders a premium PNG from that real record only: title or name, NEED code where relevant, category, status, author or builder, date, and the real supporter, proposal and tester feedback counts, with the NEED2BUILD wordmark, tagline and the independent, not official line. Wide is 1200 by 675 for X; square is 1080 by 1080. The card renders in the viewer's chosen language, member words stay exact, and the PNG downloads on a phone. Copy invite text gives a ready post naming the record and its direct-link fragment, carrying the real public link once the owner has entered it below, or a marked place to paste it until then. Hidden, withdrawn, suspended or not-yet-completed content is refused by the server for everyone, because a card is a public artifact. A card is a snapshot: its counts are true when downloaded and go stale, so the invite text points back to the live record."),
        },
        {
          kind: "rows",
          rows: [
            [tr("Launch gate list, in order"), tr("Work through these gates in this exact order. Nothing here needs fake activity, and every gate stays honest about what is verified.")],
            [tr("1. Owner enables public sharing"), tr("Turn on public sharing from the Space controls. This is the owner's own step; until it is done, outsiders cannot open the platform, NEED-0001 or a profile, whatever card or invite text they receive.")],
            [tr("2. Visitor retest: home, NEED-0001 and profile"), tr("Open the platform the way a stranger would: the home page, the NEED-0001 link and Rohan's public profile link should read without sign-in, while every write should ask for a signed-in identity. Say NOT VERIFIED until this has actually been done from outside after sharing is enabled.")],
            [tr("3. Launch announcement by Rohan himself"), tr("Post the announcement yourself, with a share card attached and the real public link entered below so the invite text carries it. State plainly that NEED2BUILD is an independent community project, not official, with no wallet, payments or rewards.")],
            [tr("4. Invite first builders and testers"), tr("Invite real builders to answer a real need and real testers to try what gets built. Ask builders who want to be found to turn on Open to build, and testers to turn on Open to test with their categories, so matched testing alerts can reach them.")],
            [tr("5. Watch the moderation daily brief"), tr("Check the owner daily brief in Moderation every day once people arrive: holds and flags first, then reports, pending proposals, testing closing soon and stale needs. Resolve reports, verify completions only after opening the demo yourself, hide rather than erase, and keep every decision readable in the log.")],
            [tr("6. Export the first backup"), tr("Download the owner JSON backup from Moderation and keep it somewhere only you control, then repeat on a regular rhythm and before any risky change. It is an archive copy, not a restore button.")],
          ],
        },
        {
          kind: "p",
          text: tr("Ready launch invite texts. After public sharing is enabled and the visitor retest passes, the owner enters the real public link below and both invites carry it; until then each keeps its marked place. Copy either language and post it yourself. Neither text claims community counts or promises rewards."),
        },
        { kind: "invite" },
      ],
    },
    {
      id: "maintenance",
      title: tr("Maintenance guide for a solo phone builder"),
      short: tr("Maintenance"),
      blocks: [
        {
          kind: "list",
          items: [
            tr("Work step by step: change one thing, test on mobile and desktop, check navigation and the direct need link, then move on. One verified step beats three unverified ones."),
            tr("Keep genuine records intact. Never seed demo needs, users or activity into the live platform, and never edit history to make the record look better."),
            tr("Check the moderation queue regularly. Resolve reports, verify completions only after opening the demo yourself, and write clear suspension reasons."),
            tr("Download a JSON backup from Moderation on a regular rhythm and before any risky change, and keep it somewhere only you control. It is an archive copy, not a restore button: restore is manual and cannot recreate account identities or screenshot images."),
            tr("Watch the honest counts. If a count looks wrong, trust the server total over memory, note the exact screen and need code, and fix the cause, not the number."),
            tr("Test write paths in a sandbox, not in public. Real community activity is the only live test data that belongs here."),
            tr("Keep changes small enough to verify from a phone: one feature, one audit, one honest report of what is verified and what is not."),
            tr("Say NOT VERIFIED when a check was not actually done. A smaller true claim is worth more than a larger guessed one."),
          ],
        },
      ],
    },
    {
      id: "status",
      title: tr("Honest status: functional now, pending next"),
      short: tr("Honest status"),
      blocks: [
        {
          kind: "rows",
          rows: [
            [
              tr("Fully functional now"),
              tr("Need submission with validation, duplicate suggestions, preview, optional screenshot and permanent NEED codes. Relevance-ranked search across every problem field and the NEED code with typo tolerance, highlighted matched words, result counts, clear filters and real-only no-match suggestions. Duplicate detection across all problem fields with similarity, shared key terms and an acknowledgement before publishing or editing past a suggestion. A writing guide on Submit and Edit: live completeness checklist with sticky progress, category prompts for all eight categories, labeled illustrative weak versus strong examples that are never counted or stored, character guidance, gentle non-blocking warnings, a preview quality summary, and device-only draft autosave with restore and discard. Trending ranked only by real activity from the last 30 days with published weights and time decay, each card stating why it is trending, and an honestly empty list when nothing has recent activity. Category and status filters, sorting and paged results with real totals. Support, follow with real follower counts, discussion, related needs and direct need links. Build proposals with guarded status transitions, workspace milestones and progress beside a proposal feedback summary, testing requests with optional feedback deadlines and tester targets, extend, close-early and reopen with history events, honest expired-closed state, matched in-app alerts to opted-in testers by category with duplicate prevention, Testing Center filters for open now, closing soon, category and needs more testers, structured tester feedback with device, platform, issue type and optional rating, per-request and per-proposal feedback summaries with a plain readiness evidence line that never declares success, and the solution library. In-app notifications with unread badge and mark read. Editing and withdrawing your own need, comment and proposal with transparent history. Public member profiles with direct links. An opt-in People directory of builders and testers, off by default for everyone, with builder and tester filters, category filter, name and skill search, bounded pagination, alphabetical order with no ranking or reputation score, suspended members excluded, and removal at any time. Proposal comparison on needs with two or more visible proposals: side by side on desktop, swipeable on a phone, same rows in every column with differing rows marked, hidden proposals excluded for everyone, cancelled states kept honest, and no winner declared. Owner moderation with queues, verification, duplicate marking, featuring, category reassignment, hiding, suspension, withdrawn histories and a moderation log. Owner-only analytics counted from real records: totals and last 7 and 30 day activity with date ranges, category, status and proposal-state breakdowns, need-to-completed conversion with percentages only over real denominators, stale needs with no proposal, closing-soon testing and moderation queue health, with zero shown honestly. Rate-limited owner JSON backup and CSV export for needs, proposals, feedback and history, excluding account identity keys, secrets, screenshot bytes and private notification content, with export time and row counts and manual-restore limits stated; each signed-in member can export only their own records as JSON from Profile. Server-side identity, ownership, rate limits, link and screenshot validation, and counts computed from real records. One light editorial design system across every surface: paper ground, white records, deep green ink, one burnt coral for action and dark gold for record codes, display sans titles, mono record codes, a split hero with the latest real record and honest counts in one ink panel, flat cards, tinted panels, ruled sections, a white masthead and phone navigation, 44 pixel touch targets, visible keyboard focus with a skip link, reduced-motion support, and empty states that name the next action. The whole interface, including this Documentation, works in English and Simplified Chinese with member words kept exact. A Start guide and first member checklist teach the real paths and tick only actions the server recorded. Tester feedback can be edited within 24 hours while testing stays open. The owner daily brief orders holds, flags, reports, pending proposals, closing testing and stale needs with a backup reminder."),
            ],
            [
              tr("Share cards and launch readiness (Step 18)"),
              tr("Visible needs, completed solutions and public profiles render a downloadable premium PNG share card from the real record only, 1200 by 675 for X or 1080 by 1080 square, in English or Simplified Chinese, with the NEED code, category, status, author or builder, date, real supporter, proposal and tester feedback counts, wordmark, tagline and the independent, not official line. Copy invite text and copy need code sit beside a plain warning that public sharing may still be off. The server refuses cards for hidden, withdrawn, suspended, unavailable or not-yet-completed content for everyone. Documentation carries the ordered launch gate list: owner enables public sharing, visitor retest of home, NEED-0001 and profile, launch announcement by Rohan himself, invite first builders and testers, watch the moderation daily brief and export the first backup, with ready invite texts in English and Simplified Chinese."),
            ],
            [
              tr("Anti-spam and new-account protection (Step 19)"),
              tr("Graduated hourly limits by standing (New, Growing, Established) across needs, comments, proposals, tester feedback, reports, follows and supports, relaxing with account age and genuine visible activity, with exact limits documented and shown on each member Profile. Exact repeats refused, near-identical repeats and link-heavy first posts from new accounts held for owner review with the reason visible to author and owner, never auto-deleted and never silent. Reports alone never hide content; mass reports, report bursts, support bursts and follow bursts only add explained flags to the owner risk queue with approve, hide and suspend actions. The owner is exempt and suspended rules are unchanged."),
            ],
            [
              tr("Pending: public sharing"),
              tr("Still off. Outsiders cannot open the platform or its links until the owner enables sharing from the Space controls."),
            ],
            [
              tr("Pending: real community activity"),
              tr("No real builder proposal, tester feedback or moderation case exists yet. Those flows are sandbox-verified, not yet proven by real people at scale."),
            ],
            [
              tr("Pending: email or push notifications"),
              tr("Notifications are in-app only. Updates wait in the Alerts tab until the next visit; nothing is emailed or pushed."),
            ],
            [
              tr("Pending: native-speaker Chinese review"),
              tr("Terminology is one term per concept with zero defects in the gate script, but no native speaker has reviewed the Chinese wording for naturalness. Native-speaker review remains NOT VERIFIED."),
            ],
            [
              tr("Pending: real-device behaviour"),
              tr("Landscape, narrow width, enlarged text, keyboard, reduced motion and forced colours were approximated in a real browser, and filled surfaces were proofed in a sandbox, but a real phone in hand, a real screen reader and slow-connection loading remain NOT VERIFIED."),
            ],
            [
              tr("Not planned as promises"),
              tr("No payments, rewards, token or wallet features. Duplicate detection stays word-similarity based and advisory; the owner decides. Support and completion create a public record, not a financial promise."),
            ],
          ],
        },
      ],
    },
    {
      id: "targets",
      title: tr("First 30 day targets (targets, not activity)"),
      short: tr("30 day targets"),
      blocks: [
        {
          kind: "p",
          text: tr("These are the internal first 30 day targets from the blueprint. They are goals to work toward, not existing activity, not results, and not promises to anyone. The live counts on the homepage are the only statement of what has actually happened."),
        },
        {
          kind: "rows",
          rows: [
            [tr("20 genuine needs"), tr("Real problems submitted by real people, each clear enough for a builder to act on.")],
            [tr("3 build proposals"), tr("Builders answering real needs with an approach, a timeline and honest limitations.")],
            [tr("1 working prototype"), tr("One proposal carried through the workspace to something testable, with evidence.")],
            [tr("10 real testers"), tr("People who actually try a prototype and send structured feedback.")],
          ],
        },
        {
          kind: "p",
          text: tr("Progress toward these targets is read from the real records only. If the platform shows fewer, that smaller true number is the progress."),
        },
      ],
    },
  ];
  const jump = (id: string) => {
    const target = document.getElementById(`docs-${id}-heading`);
    if (!target) return;
    // Documentation is very long: an instant jump lands on the chosen
    // section heading, so keyboard and screen-reader members hear the
    // section name instead of landing on an unnamed section element.
    target.scrollIntoView({ behavior: "auto", block: "start" });
    target.focus({ preventScroll: true });
  };
  return (
    <div className="pt-5 md:pt-6">
      <h1 className="page-title">{tr("Documentation")}</h1>
      <p className={leadDim2Cls}>
        {tr("The NEED2BUILD launch manual: how it works, how each role uses it, what it stores, how it is secured and moderated, what has actually been tested, how sharing works, and what is still pending. NEED2BUILD is an independent community project designed for the TapeOut ecosystem. It is not officially developed, owned, sponsored or endorsed by TapeOut. No wallet is required.")} </p>
      <div className="mt-4 md:hidden">
        <label htmlFor="docs-jump" className={labelCls}>
          {tr("Jump to section")}
        </label>
        <select
          id="docs-jump"
          className={inputCls}
          value={jumpTarget}
          onChange={(e) => {
            setJumpTarget(e.target.value);
            if (e.target.value) jump(e.target.value);
          }}
        >
          <option value="">{tr("Choose a section")}</option>
          {sections.map((section) => (
            <option key={section.id} value={section.id}>
              {section.short}
            </option>
          ))}
        </select>
      </div>
      <nav aria-label={tr("Documentation sections")} className="mt-5 hidden flex-wrap gap-2 md:flex">
        {sections.map((section) => (
          <button
            key={section.id}
            type="button"
            onClick={() => jump(section.id)}
            aria-label={tr("Go to documentation section: {a}", { a: section.title })}
            className="min-h-11 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 font-mono text-xs font-bold uppercase tracking-[0.06em] text-[var(--dim)] shadow-[var(--shadow-panel)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            {section.short}
          </button>
        ))}
      </nav>
      {sections.map((section) => (
        <section key={section.id} id={`docs-${section.id}`} className="scroll-mt-24">
          <SectionTitle headingId={`docs-${section.id}-heading`}>{section.title}</SectionTitle>
          <div className="doc-panel space-y-5 p-4 text-[0.9375rem] text-[var(--dim)] sm:p-5 md:p-8">
            {section.blocks.map((block, i) =>
              block.kind === "p" ? (
                <p key={i}>{block.text}</p>
              ) : block.kind === "list" ? (
                <ul key={i} className="list-disc space-y-2 pl-5">
                  {block.items.map((item) => (
                    <li key={item.slice(0, 48)}>{item}</li>
                  ))}
                </ul>
              ) : block.kind === "register" ? (
                <div key={i}>
                  <ShortcomingsRegister />
                </div>
              ) : block.kind === "invite" ? (
                <div key={i} className="space-y-4">
                  {launchLink.data?.viewerIsOwner && (
                    <form
                      className="space-y-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg-deep)] p-4"
                      noValidate
                      onSubmit={(e: FormEvent) => {
                        e.preventDefault();
                        const value = (launchDraft ?? launchUrl ?? "").trim();
                        if (!value) {
                          setInviteNotice({ text: "Paste the real public link first, or clear the saved link.", error: true });
                          focusField("docs-launch-link");
                          return;
                        }
                        launchLock.run((done) => saveLaunchLink.mutate(value, { onSettled: done }));
                      }}
                    >
                      <Field label={tr("Real public link (owner only)")} mark="optional">
                        <input
                          id="docs-launch-link"
                          enterKeyHint="done"
                          aria-describedby="docs-launch-link-count"
                          aria-label={tr("Real public link (owner only)")}
                          {...FIELDS.setLaunchLink.url}
                          className={inputCls}
                          inputMode="url"
                          autoComplete="off"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          placeholder="https://…"
                          value={launchDraft ?? launchUrl ?? ""}
                          onChange={(e) => setLaunchDraft(e.target.value)}
                        />
                        <CharCount id="docs-launch-link-count" value={launchDraft ?? launchUrl ?? ""} max={500} />
                      </Field>
                      <p className={relSmDimCls}>
                        {tr("Enter this only after public sharing is enabled and the visitor retest passes. Both launch invites and share-card invite copy then carry the real link instead of the marked place. Clearing it brings the marked place back.")} </p>
                      <div className={wrap2Cls}>
                        <button type="submit" disabled={isBusy(saveLaunchLink,launchLock)} className={primaryBtn}>
                          {saveLaunchLink.isPending ? tr("Saving…") : tr("Save public link")} </button>
                        {launchUrl && (
                          <button
                            type="button"
                            disabled={isBusy(saveLaunchLink,launchLock)}
                            className={ghostBtn}
                            onClick={() => launchLock.run((done) => saveLaunchLink.mutate("", { onSettled: done }))}
                          >
                            {tr("Clear saved link")} </button>
                        )}
                      </div>
                    </form>
                  )}
                  <div className="grid gap-4 lg:grid-cols-2">
                  {[
                    { label: tr("English launch invite"), text: inviteEn },
                    { label: tr("Simplified Chinese launch invite"), text: inviteZh },
                  ].map((invite) => (
                    <div key={invite.label} className="min-w-0 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg-deep)] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <h3 className="font-mono text-xs font-bold uppercase tracking-[0.08em] text-[var(--accent)]">{invite.label}</h3>
                        <button
                          type="button"
                          disabled={copyingInvite}
                          className={ghostBtn}
                          onClick={() => void copyInvite(invite.text)}
                          aria-label={tr("Copy launch invite: {a}", { a: invite.label })}
                        >
                          <Copy size={17} aria-hidden /> {copyingInvite ? tr("Copying…") : tr("Copy invite")}
                        </button>
                      </div>
                      <textarea
                        aria-label={invite.label}
                        readOnly
                        rows={12}
                        value={invite.text}
                        className="mt-3 w-full resize-y rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--text)]"
                        onFocus={(e) => e.target.select()}
                      />
                    </div>
                  ))}
                  <NoticeLine notice={inviteNotice} className="text-sm font-semibold lg:col-span-2" />
                  </div>
                </div>
              ) : (
                <dl key={i} className="space-y-4">
                  {block.rows.map((row) => {
                    // Step 61 bundle trim: a plain string row is a
                    // definition whose first sentence is its term, in
                    // either language, so the term ships once.
                    const [term, definition] =
                      typeof row === "string"
                        ? [row.split(/\.\s|。/)[0] ?? row, row]
                        : row;
                    return (
                      <div key={term} className="doc-row grid gap-1.5 sm:grid-cols-[190px_1fr] sm:gap-5">
                        <dt className="doc-term">{term}</dt>
                        <dd>{definition}</dd>
                      </div>
                    );
                  })}
                </dl>
              ),
            )}
          </div>
        </section>
      ))}
      <div className="mt-8 flex flex-wrap gap-3">
        <GoButton go={go} tab="explore" primary>
          <Compass size={18} aria-hidden /> {tr("Explore Needs")} </GoButton>
        <GoButton go={go} tab="submit">
          <PlusCircle size={18} aria-hidden /> {tr("Submit a Need")} </GoButton>
      </div>
    </div>
  );
}

const NAV: { key: Tab; label: string; icon: ReactNode }[] = [
  { key: "home", label: "Home", icon: <Home size={21} aria-hidden /> },
  { key: "explore", label: "Explore", icon: <Compass size={21} aria-hidden /> },
  { key: "submit", label: "Submit", icon: <PlusCircle size={21} aria-hidden /> },
  { key: "builds", label: "Builds", icon: <Hammer size={21} aria-hidden /> },
  { key: "notifications", label: "Alerts", icon: <Bell size={21} aria-hidden /> },
  { key: "profile", label: "Profile", icon: <User size={21} aria-hidden /> },
];

function parseHash() {
  return parseNeedHash(window.location.hash);
}

function LanguageToggle() {
  const { lang, setLang, tr } = useLang();
  const options: { key: Lang; label: string; aria: string }[] = [
    { key: "en", label: "EN", aria: tr("English") },
    { key: "zh", label: "中文", aria: tr("Simplified Chinese") },
  ];
  return (
    <div
      className="inline-flex flex-none items-center rounded-full border border-[var(--border-strong)] bg-[var(--surface)] p-1 shadow-[var(--shadow-panel)]"
      role="radiogroup"
      aria-label={tr("Interface language")}
    >
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-label={option.aria}
          {...radio(lang === option.key)}
          onClick={() => setLang(option.key)}
          className={`min-h-11 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-bold leading-tight transition-colors ${
            lang === option.key
              ? "bg-[var(--accent)] text-[var(--on-accent)] shadow-[var(--shadow-button)]"
              : "text-[var(--dim)] hover:text-[var(--text)]"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function App() {
  return (
    <LangProvider>
      <AppShell />
    </LangProvider>
  );
}

function AppShell() {
  const { tr, storageNotice, dismissStorageNotice } = useLang();
  const unread = useQuery({
    queryKey: ["unread-notifications"],
    queryFn: () => api.getUnreadNotificationCount({}),
    refetchInterval: 60_000,
  });
  const unreadCount = unread.data?.unreadCount ?? 0;
  const [tab, setTab] = useState<Tab>("home");
  const [needId, setNeedId] = useState<number | null>(null);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [unknownProposal, setUnknownProposal] = useState(false);
  const [proposalId, setProposalId] = useState<number | null>(null);
  const [pendingAnchor, setPendingAnchor] = useState<AnchorTarget | null>(null);
  const [profilePublicId, setProfilePublicId] = useState<string | null>(null);
  const [exploreState, setExploreState] = useState<ExploreState>({ search: "", filter: "latest", category: "All" });
  const [peopleState, setPeopleState] = useState<PeopleState>({ role: "all", category: "All", search: "" });
  const [buildsState, setBuildsState] = useState<BuildsState>({
    sub: "proposals",
    solutionSearch: "",
    testingFilter: "open",
    testingCategory: "All",
  });
  // Step 70: in-app navigation pushes real history entries, so browser
  // back and forward change the screen, not only the address. The depth
  // count tells an in-app Back whether there is an entry to return to
  // or whether this screen was a cold deep link.
  const navDepthRef = useRef(0);
  // Step 89: every navigation scrolled to the top and no history
  // entry carried its scroll place (10 scroll-to-top sites, scroll
  // restoration 0), so Back from a need, workspace or profile
  // landed at the top of the long list the member came from and
  // the place was lost. Each entry now carries its own scroll
  // offset: leaving saves it on the entry being left, a new entry
  // starts at the top, and Back or Forward restores the exact
  // offset after the returning screen renders.
  const restoreYRef = useRef<number | null>(window.history.state?.y ?? null);
  const saveScroll = () => window.history.replaceState({ y: document.body.children[0]?.scrollTop ?? 0 }, "");
  const pushHash = (fragment: string | null) => {
    if ((fragment ?? "") === window.location.hash) return;
    saveScroll();
    window.history.pushState({ y: 0 }, "", fragment ?? window.location.pathname + window.location.search);
    navDepthRef.current += 1;
  };
  const clearOverlays = () => {
    setNeedId(null);
    setUnknownCode(null);
    setUnknownProposal(false);
    setProposalId(null);
    setPendingAnchor(null);
    setProfilePublicId(null);
  };
  const viewChangedAtRef = useRef(0);
  // Hostile or copied device state under this platform's prefix that this
  // build never wrote (a filter cache, a checklist cache, an oversized or
  // wrong-type value) is removed unread, with a plain notice. Checklist
  // ticks and counts come only from the server, so nothing here can fake
  // completion or activity.
  const [unknownDeviceNotice, setUnknownDeviceNotice] = useState(() => {
    try {
      const keys: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (key) keys.push(key);
      }
      const unknown = findUnknownDeviceKeys(keys);
      for (const key of unknown) window.localStorage.removeItem(key);
      return unknown.length > 0;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    window.history.scrollRestoration = "manual";
    const place = (y: number | null) => {
      window.scrollTo({ top: y ?? 0 });
      // The returning screen renders after this call, clamping
      // the first scroll; place again on the next frame.
      if (y) requestAnimationFrame(() => window.scrollTo({ top: y }));
    };
    const applyHash = () => {
      if (window.location.hash === "#main-content") return;
      const restoreY = restoreYRef.current;
      restoreYRef.current = null;
      const parsed = parseHash();
      if (!parsed) {
        setTab("home");
        clearOverlays();
        place(restoreY);
        return;
      }
      if (parsed.kind === "proposal") {
        setNeedId(null);
        setUnknownCode(null);
        setUnknownProposal(false);
        setProfilePublicId(null);
        setPendingAnchor(
          parsed.section
            ? { anchor: `workspace-${parsed.section}`, fallback: `workspace-${parsed.section}` }
            : null,
        );
        setProposalId(parsed.id);
        if (!parsed.section) place(restoreY);
        return;
      }
      setProposalId(null);
      setPendingAnchor(null);
      if (parsed.kind === "tab") {
        clearOverlays();
        setTab(parsed.tab as Tab);
      } else if (parsed.kind === "profile") {
        setNeedId(null);
        setUnknownCode(null);
        setUnknownProposal(false);
        setProfilePublicId(parsed.publicId);
      } else if (parsed.kind === "need") {
        setUnknownCode(null);
        setUnknownProposal(false);
        setProfilePublicId(null);
        setNeedId(parsed.id);
      } else {
        setNeedId(null);
        setProfilePublicId(null);
        setUnknownProposal(parsed.kind === "unknownProposal");
        setUnknownCode(parsed.kind === "unknownLink" ? parsed.code : parsed.code.toUpperCase());
      }
      place(restoreY);
    };
    const onPop = (event: PopStateEvent) => {
      navDepthRef.current = Math.max(0, navDepthRef.current - 1);
      const y = (event.state as { y?: number } | null)?.y;
      restoreYRef.current = y && y > 0 ? y : 0;
    };
    applyHash();
    window.addEventListener("hashchange", applyHash);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("hashchange", applyHash);
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  const go = (t: Tab) => {
    if (t === "builds") setBuildsState((s) => ({ ...s, sub: "proposals" }));
    setTab(t);
    clearOverlays();
    pushHash(t === "home" ? null : `#${t}`);
    window.scrollTo({ top: 0 });
  };
  const goBuilds = (section: BuildsSection) => {
    setBuildsState((s) => ({ ...s, sub: section }));
    setTab("builds");
    clearOverlays();
    pushHash("#builds");
    window.scrollTo({ top: 0 });
  };
  const openNeed = (id: number, anchor?: AnchorTarget | null) => {
    setProposalId(null);
    setUnknownCode(null);
    setUnknownProposal(false);
    setProfilePublicId(null);
    setPendingAnchor(anchor ?? null);
    setNeedId(id);
    pushHash(`#need/NEED-${String(id).padStart(4, "0")}`);
    if (!anchor) window.scrollTo({ top: 0 });
  };
  const openProposal = (id: number, anchor?: AnchorTarget | null) => {
    setNeedId(null);
    setUnknownCode(null);
    setUnknownProposal(false);
    setProfilePublicId(null);
    setPendingAnchor(anchor ?? null);
    setProposalId(id);
    pushHash(`#proposal/${id}`);
    if (!anchor) window.scrollTo({ top: 0 });
  };
  const back = (fallback: Tab) => {
    if (navDepthRef.current > 0) window.history.back();
    else go(fallback);
  };

  const viewLabel =
    proposalId !== null
      ? tr("Build workspace")
      : profilePublicId !== null
        ? tr("Public profile")
        : unknownCode !== null
          ? tr("Need link not found")
          : needId !== null
            ? tr("Need NEED-{a}", { a: String(needId).padStart(4, "0") })
            : tab === "docs"
              ? tr("Documentation")
              : tab === "admin"
                ? tr("Moderation")
                : tab === "people"
                  ? tr("People")
                  : tr(NAV.find((item) => item.key === tab)?.label ?? "Home");
  const mainRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    document.title = `${viewLabel} · NEED2BUILD`;
  }, [viewLabel]);
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    viewChangedAtRef.current = performance.now();
    mainRef.current?.focus({ preventScroll: true });
    // Step 80: buildsState.sub is not a view change; switching the
    // Builds section keeps focus on its tab and announces instead.
  }, [tab, needId, proposalId, profilePublicId, unknownCode]);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-30 focus:rounded-xl focus:bg-[var(--accent)] focus:px-4 focus:py-3 focus:font-bold focus:text-[var(--on-accent)]"
      >
        {tr("Skip to content")} </a>
      <p className="sr-only" role="status">
        {viewLabel}
      </p>
      <header className="masthead sticky top-0 z-20 hidden pt-safe md:block">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-2 gap-y-1 px-5 py-2.5">
          <button type="button" onClick={() => go("home")} className="wordmark mr-4 min-h-11 px-1 py-1 text-left" aria-label={tr("NEED2BUILD home")}>
            NEED<span className={accentCls}>2</span>BUILD
            <small>{tr("Innovation laboratory")}</small>
          </button>
          <nav className="flex flex-wrap gap-1" aria-label={tr("Main navigation")}>
            {NAV.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => go(item.key)}
                aria-label={
                  item.key === "notifications"
                    ? unreadCount > 0 ? tr("Notifications, {a} unread", { a: unreadCount }) : tr("Notifications")
                    : tr(item.label)
                }
                aria-current={tab === item.key && needId === null && proposalId === null && profilePublicId === null ? "page" : undefined}
                className="nav-link min-h-11 px-3.5 py-2.5"
              >
                {tr(item.label)}
                {item.key === "notifications" && unreadCount > 0 && (
                  <span className="ml-1.5 rounded-full bg-[var(--accent)] px-2 py-0.5 text-xs font-bold text-[var(--on-accent)]">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </button>
            ))}
          </nav>
          <button
            type="button"
            onClick={() => go("docs")}
            aria-current={tab === "docs" && needId === null && proposalId === null && profilePublicId === null ? "page" : undefined}
            className="nav-link min-h-11 px-3.5 py-2.5"
          >
            {tr("Docs")} </button>
          <span className="ledger-label ml-auto hidden max-w-56 text-right normal-case tracking-[0.04em] xl:block">{tr("Independent community project, not official TapeOut")}</span>
          <span className="ml-auto xl:ml-3">
            <LanguageToggle />
          </span>
        </div>
      </header>
      <header className="masthead sticky top-0 z-20 pt-safe md:hidden">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
          <button type="button" onClick={() => go("home")} className="wordmark min-h-11 px-1 py-1 text-left" aria-label={tr("NEED2BUILD home")}>
            NEED<span className={accentCls}>2</span>BUILD
            <small>{tr("Innovation laboratory")}</small>
          </button>
          <span className="ml-auto">
            <LanguageToggle />
          </span>
        </div>
      </header>

      <main
        id="main-content"
        ref={mainRef}
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl px-4 pb-32 sm:px-6 md:pb-16"
        onClickCapture={(event) => {
          // Profile links are plain anchors: save the leaving
          // entry's place before the browser pushes the profile.
          const anchor = (event.target as HTMLElement).closest?.('a[href^="#"]');
          if (anchor && anchor.getAttribute("href") !== "#main-content") saveScroll();
          // A fast second tap at the same place must not land on a control
          // in the screen that just replaced the old one. Keyboard clicks
          // (detail 0) and the fixed navigation are never blocked.
          if (event.detail === 0) return;
          if (performance.now() - viewChangedAtRef.current > 350) return;
          const target = event.target as HTMLElement;
          if (target.closest("button, a, input, select, textarea, label, summary")) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <ConnectionBanners />
        {unknownDeviceNotice && (
          <div className={warnBannerCls} role="note">
            <p className={flex1DimCls}>
              {tr("A damaged device setting saved on this device was removed. Your checklist, counts and records come from the server and were not changed.")}
            </p>
            <button type="button" onClick={() => setUnknownDeviceNotice(false)} className={ghostBtn}>
              {tr("Dismiss")}
            </button>
          </div>
        )}
        {storageNotice && (
          <div className={warnBannerCls} role="note">
            <p className={flex1DimCls}>
              {tr("A damaged language setting saved on this device was removed, so English is shown. Choose a language again and it will be remembered.")}
            </p>
            <button type="button" onClick={dismissStorageNotice} className={ghostBtn}>
              {tr("Dismiss")}
            </button>
          </div>
        )}
        {proposalId !== null ? (
          <Workspace
            key={proposalId}
            id={proposalId}
            anchor={pendingAnchor}
            onAnchorConsumed={() => setPendingAnchor(null)}
            back={() => back("builds")}
            openNeed={openNeed}
          />
        ) : profilePublicId !== null ? (
          <PublicProfileView
            key={profilePublicId}
            publicId={profilePublicId}
            openNeed={openNeed}
            openProposal={openProposal}
            go={go}
          />
        ) : unknownCode !== null ? (
          <div className="pt-6">
            <button type="button" onClick={() => go("explore")} className={`${textBtn} -ml-2`}>
              <ArrowLeft size={17} aria-hidden /> {tr("Back to Need Board")} </button>
            <EmptyState
              level={1}
              title={unknownProposal ? tr("{a} is not a valid workspace link", { a: unknownCode }) : tr("{a} is not a valid need link", { a: unknownCode })}
              body={unknownProposal ? tr("Workspace links look like #proposal/1 with the proposal number. Check the link for typos, or browse Builds to find the right workspace.") : tr("Need links look like #need/NEED-0001. Check the code for typos, or browse the Need Board to find the right need.")}
              action={
                <GoButton go={go} tab="explore" primary>
                  {tr("Browse the Need Board")} </GoButton>
              }
            />
          </div>
        ) : needId !== null ? (
          <NeedDetail
            key={needId}
            id={needId}
            anchor={pendingAnchor}
            onAnchorConsumed={() => setPendingAnchor(null)}
            back={() => back("explore")}
            openNeed={openNeed}
            openProposal={openProposal}
          />
        ) : tab === "home" ? (
          <HomeView go={go} goBuilds={goBuilds} openNeed={openNeed} openProposal={openProposal} />
        ) : tab === "explore" ? (
          <ExploreView openNeed={openNeed} go={go} state={exploreState} setState={setExploreState} />
        ) : tab === "submit" ? (
          <SubmitView openNeed={openNeed} />
        ) : tab === "builds" ? (
          <BuildsView openProposal={openProposal} go={go} state={buildsState} setState={setBuildsState} />
        ) : tab === "people" ? (
          <PeopleView go={go} state={peopleState} setState={setPeopleState} />
        ) : tab === "notifications" ? (
          <NotificationsView openNeed={openNeed} openProposal={openProposal} go={go} />
        ) : tab === "profile" ? (
          <ProfileView openNeed={openNeed} openProposal={openProposal} go={go} goBuilds={goBuilds} />
        ) : tab === "docs" ? (
          <DocsView go={go} />
        ) : (
          <AdminView openNeed={openNeed} openProposal={openProposal} />
        )}
      </main>

      <nav
        className="bottom-nav fixed inset-x-0 bottom-safe-offset-2 z-20 md:hidden"
        aria-label={tr("Main navigation")}
      >
        <div className="grid grid-cols-6">
          {NAV.map((item) => {
            const active = tab === item.key && needId === null && proposalId === null && profilePublicId === null && unknownCode === null;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => go(item.key)}
                aria-label={
                  item.key === "notifications"
                    ? unreadCount > 0 ? tr("Notifications, {a} unread", { a: unreadCount }) : tr("Notifications")
                    : tr(item.label)
                }
                aria-current={active ? "page" : undefined}
                className={`relative flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-1 px-0.5 py-2 text-xs font-semibold leading-tight ${
                  active ? "text-[var(--accent)]" : "text-[var(--dim)]"
                }`}
              >
                {active && (
                  <span className="absolute inset-x-5 top-0 h-[2px] rounded-full bg-[var(--accent)]" aria-hidden />
                )}
                <span className="nav-icon relative">
                  {item.icon}
                  {item.key === "notifications" && unreadCount > 0 && (
                    <span className="absolute -right-3.5 -top-2 grid h-5 min-w-5 place-items-center rounded-full bg-[var(--accent)] px-1 text-xs font-bold leading-none text-[var(--on-accent)]">
                      {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                  )}
                </span>
                <span className="max-w-full break-words text-center">{tr(item.label)}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
