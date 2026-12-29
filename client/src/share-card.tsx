import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Download, ImageDown } from "lucide-react";
import { api, type ApiResponse } from "./api";
import { copyTextToClipboard, createLatestGuard, parseStrictInstantMs } from "./device-state";
import { localeOf, useLang, type Lang, type Translate } from "./i18n";

// Share cards (Step 18): a premium downloadable PNG rendered on this
// device from the server-verified visible record only. The server action
// refuses hidden, withdrawn, suspended and not-yet-completed content for
// everyone, so a card can never carry content that has left the public
// board. Member-written titles, names and bios stay exact; interface
// labels render in the viewer's chosen language. The card carries the
// direct-link fragment, never a guessed platform address: public sharing
// is the owner's own step and may still be off.

export type ShareCardData = ApiResponse<typeof api, "getShareCard">;
export type ShareCardKind = ShareCardData["kind"];
export type ShareCardSize = "wide" | "square";

export const SHARE_CARD_SIZES: Record<ShareCardSize, { width: number; height: number }> = {
  wide: { width: 1200, height: 675 },
  square: { width: 1080, height: 1080 },
};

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
  member: "Community member",
  open_to_build: "Open to build",
  open_to_test: "Open to test",
  open_to_build_and_test: "Open to build and test",
};

const STAT_LABEL: Record<string, string> = {
  supporters: "Supporters",
  proposals: "Build proposals",
  testerFeedback: "Tester feedback",
  followers: "Followers",
  needs: "Needs submitted",
  completed: "Completed solutions",
  feedbackGiven: "Tester feedback given",
  supportsGiven: "Supports given",
};

// Singular forms so a count of one never reads "1 Supporters" on the
// card or in the invite text. Chinese labels do not change with number;
// their dictionary entries carry the same wording.
const STAT_LABEL_SINGULAR: Record<string, string> = {
  supporters: "Supporter",
  proposals: "Build proposal",
  testerFeedback: "Tester feedback",
  followers: "Follower",
  needs: "Need submitted",
  completed: "Completed solution",
  feedbackGiven: "Tester feedback given",
  supportsGiven: "Support given",
};

function statLabel(tr: Translate, key: string, value: number): string {
  return tr(value === 1 ? (STAT_LABEL_SINGULAR[key] ?? key) : (STAT_LABEL[key] ?? key));
}

/** Exact count with locale grouping: 1234567 reads 1,234,567 on the
 *  card and in the invite, never a cut or rounded number. */
export function formatShareCount(lang: Lang, value: number): string {
  return value.toLocaleString(localeOf(lang));
}

function kindLabel(tr: Translate, kind: ShareCardKind): string {
  if (kind === "need") return tr("Real need");
  if (kind === "solution") return tr("Completed solution");
  return tr("Community profile");
}

function personLine(tr: Translate, lang: Lang, data: ShareCardData): string {
  const dateMs = data.date ? parseStrictInstantMs(data.date) : null;
  const date =
    dateMs === null
      ? tr("date not available")
      : new Date(dateMs).toLocaleDateString(localeOf(lang), {
          day: "numeric",
          month: "short",
          year: "numeric",
        });
  if (data.personRole === "author") return tr("Submitted by {a} · {b}", { a: data.personName, b: date });
  if (data.personRole === "builder") return tr("Built by {a} · {b}", { a: data.personName, b: date });
  return tr("Joined {a}", { a: date });
}

/** Invite text a member can paste anywhere. It names the record and the
 *  direct-link fragment. When the owner has entered the real public
 *  launch link (Step 61) the invite carries that address plus the
 *  fragment; until then it leaves a clear marked place instead of
 *  inventing an address. */
export function buildInviteText(
  tr: Translate,
  lang: Lang,
  data: ShareCardData,
  launchUrl?: string | null,
): string {
  const counts = data.stats
    .map((s) => `${formatShareCount(lang, s.value)} ${statLabel(tr, s.key, s.value)}`)
    .join(lang === "zh" ? "、" : " · ");
  const heading =
    data.kind === "need"
      ? tr("A real need on NEED2BUILD: {a}", { a: data.title })
      : data.kind === "solution"
        ? tr("A completed solution on NEED2BUILD: {a}", { a: data.title })
        : tr("A NEED2BUILD community profile: {a}", { a: data.title });
  // Every kind names its status and categories: a profile invite used to
  // drop its availability entirely, so "open to build and test" never
  // reached the post the invite was written for. A solution also names
  // the original need it solved.
  const recordLine = data.code
    ? `${data.code} · ${data.categories.map((c) => tr(c)).join(", ")} · ${tr(STATUS_LABEL[data.status] ?? data.status)}`
    : [tr(STATUS_LABEL[data.status] ?? data.status), ...data.categories.map((c) => tr(c))].join(
        lang === "zh" ? "、" : " · ",
      );
  const lines = [
    heading,
    recordLine,
    ...(data.kind === "solution" && data.subtitle.trim()
      ? [tr("For the need: {a}", { a: data.subtitle.trim() })]
      : []),
    personLine(tr, lang, data),
    counts,
    tr("Users define the needs. Builders create the solutions."),
    launchUrl
      ? tr("Open this record on NEED2BUILD: {a}", { a: `${launchUrl}${data.fragment}` })
      : tr("Open NEED2BUILD and add {a} to the platform address: [paste the platform link here]", {
          a: data.fragment,
        }),
    tr("An independent community project designed for the TapeOut ecosystem. Not officially developed, owned, sponsored or endorsed by TapeOut."),
  ];
  return lines.join("\n");
}

// Split by grapheme where the platform supports it, so trimming a long
// name never cuts an emoji sequence or a combining mark in half.
function graphemes(text: string): string[] {
  const segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (segmenter) {
    return [...new segmenter(undefined, { granularity: "grapheme" }).segment(text)].map(
      (part) => part.segment,
    );
  }
  return Array.from(text);
}

// Canvas text wrapping that also breaks long unspaced runs (Chinese
// titles, long words) grapheme by grapheme instead of overflowing.
function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const lines: string[] = [];
  let line = "";
  const push = () => {
    if (line) lines.push(line);
    line = "";
  };
  for (const word of clean.split(" ")) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) push();
    if (ctx.measureText(word).width <= maxWidth) {
      line = word;
      continue;
    }
    for (const ch of graphemes(word)) {
      if (ctx.measureText(line + ch).width > maxWidth && line) push();
      line += ch;
      if (lines.length >= maxLines) break;
    }
    if (lines.length >= maxLines) break;
  }
  if (lines.length < maxLines) push();
  if (lines.length > maxLines) lines.length = maxLines;
  // Compare without the joining spaces: a Chinese title wrapped over
  // several lines gains a space per line, which used to mask a silent
  // cut of a few characters with no ellipsis to show for it.
  const kept = lines.join("").replace(/ /g, "").length;
  const total = clean.replace(/ /g, "").length;
  if (kept < total && lines.length > 0) {
    let last = lines[lines.length - 1] ?? "";
    while (last && ctx.measureText(`${last}…`).width > maxWidth)
      last = graphemes(last).slice(0, -1).join("");
    lines[lines.length - 1] = `${last}…`;
  }
  return lines;
}

function fitOneLine(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  let fitted = clean;
  while (fitted && ctx.measureText(`${fitted}…`).width > maxWidth)
    fitted = graphemes(fitted).slice(0, -1).join("");
  return fitted ? `${fitted}…` : "…";
}

/** True when wrapText kept every character (no ellipsis was needed). */
function wrappedWhole(lines: string[]): boolean {
  return lines.every((line) => !line.endsWith("…"));
}

/** Draws one line, shrinking the font toward minSize before any
 *  ellipsis is allowed, so long names and labels stay whole. */
function drawFittedLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  baseSize: number,
  minSize: number,
  font: (size: number) => string,
): void {
  let size = baseSize;
  ctx.font = font(size);
  while (size > minSize && ctx.measureText(text).width > maxWidth) {
    size -= 1;
    ctx.font = font(size);
  }
  ctx.fillText(fitOneLine(ctx, text, maxWidth), x, y);
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const INK = "#0a0f1e";
const INK_DEEP = "#070b16";
const SURFACE = "#10182c";
const CARD = "#16213b";
const TEXT = "#f4f7fd";
const DIM = "#aebbd2";
const FAINT = "#8fa0bd";
const BORDER = "#2e4066";
const BORDER_STRONG = "#4a639b";
const ACCENT = "#5ea9ff";
const ACCENT2 = "#9a8cff";
const SUCCESS = "#3ecf9b";
const SERIF = `"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Times New Roman", "Songti SC", "STSong", "Noto Serif SC", "Noto Serif", serif`;
const SANS = `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", "Noto Sans", sans-serif`;
const MONO = `ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace`;

/** Draws the card at its exact export size. Same premium blueprint
 *  language as the platform: deep ink navy, one blue, violet sparingly,
 *  serif display, mono record labels, ruled ledger stats, no glow.
 *  Returns false when no 2D context exists, so a blank PNG is never
 *  claimed as a successful download. */
export function drawShareCard(
  canvas: HTMLCanvasElement,
  data: ShareCardData,
  lang: Lang,
  tr: Translate,
  size: ShareCardSize,
): boolean {
  const { width: W, height: H } = SHARE_CARD_SIZES[size];
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  const square = size === "square";
  const pad = square ? 84 : 72;
  const contentW = W - pad * 2;

  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, W, H);
  // Faint blueprint ruling.
  ctx.strokeStyle = "rgba(46, 64, 102, 0.35)";
  ctx.lineWidth = 1;
  for (let x = 56; x < W; x += 56) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
    ctx.stroke();
  }
  for (let y = 56; y < H; y += 56) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
    ctx.stroke();
  }
  // Double-ruled frame, like a plate in the journal.
  ctx.strokeStyle = BORDER_STRONG;
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, W - 56, H - 56);
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 1;
  ctx.strokeRect(38, 38, W - 76, H - 76);

  let y = square ? 118 : 82;
  // Masthead: wordmark left, kind right, fitted so the two never meet.
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = TEXT;
  ctx.font = `800 34px ${MONO}`;
  try {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "6px";
  } catch {
    // Older canvas implementations simply render without tracking.
  }
  ctx.fillText("NEED2BUILD", pad, y);
  const wordmarkEnd = pad + ctx.measureText("NEED2BUILD").width;
  try {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "0px";
  } catch {
    // See above.
  }
  ctx.fillStyle = ACCENT;
  const kind = kindLabel(tr, data.kind).toUpperCase();
  {
    let kindSize = 21;
    ctx.font = `700 ${kindSize}px ${MONO}`;
    while (kindSize > 14 && ctx.measureText(kind).width > W - pad - wordmarkEnd - 32) {
      kindSize -= 1;
      ctx.font = `700 ${kindSize}px ${MONO}`;
    }
    const kindText = fitOneLine(ctx, kind, W - pad - wordmarkEnd - 32);
    ctx.fillText(kindText, W - pad - ctx.measureText(kindText).width, y);
  }
  y += square ? 32 : 26;
  ctx.fillStyle = DIM;
  drawFittedLine(
    ctx,
    tr("Users define the needs. Builders create the solutions."),
    pad,
    y,
    contentW,
    square ? 24 : 22,
    16,
    (s) => `500 ${s}px ${SANS}`,
  );
  y += square ? 28 : 20;
  ctx.strokeStyle = BORDER_STRONG;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, y);
  ctx.lineTo(W - pad, y);
  ctx.stroke();
  y += square ? 64 : 44;

  // Record line: code, categories, status, verified. A profile open in
  // every category used to wrap three chip rows and squeeze the name
  // into one cut line; the card shows three categories plus an honest
  // remainder count, and the invite text lists them all.
  const chips: { text: string; color: string; mono: boolean }[] = [];
  if (data.code) chips.push({ text: data.code, color: ACCENT, mono: true });
  const shownCategories = data.categories.slice(0, 3);
  for (const c of shownCategories) chips.push({ text: tr(c), color: DIM, mono: false });
  if (data.categories.length > shownCategories.length)
    chips.push({
      text: tr("+{a} more", { a: data.categories.length - shownCategories.length }),
      color: DIM,
      mono: false,
    });
  chips.push({
    text: tr(STATUS_LABEL[data.status] ?? data.status),
    color: data.status === "completed" || data.status === "solved" ? SUCCESS : ACCENT2,
    mono: false,
  });
  if (data.verified) chips.push({ text: tr("Completion verified"), color: SUCCESS, mono: false });
  let chipX = pad;
  const chipH = 42;
  for (const chip of chips) {
    let chipSize = chip.mono ? 23 : 22;
    ctx.font = chip.mono ? `700 ${chipSize}px ${MONO}` : `600 ${chipSize}px ${SANS}`;
    while (chipSize > 16 && ctx.measureText(chip.text).width > contentW - 34) {
      chipSize -= 1;
      ctx.font = chip.mono ? `700 ${chipSize}px ${MONO}` : `600 ${chipSize}px ${SANS}`;
    }
    const chipText = fitOneLine(ctx, chip.text, contentW - 34);
    const w = ctx.measureText(chipText).width + 34;
    if (chipX + w > W - pad && chipX > pad) {
      chipX = pad;
      y += chipH + 12;
    }
    ctx.fillStyle = SURFACE;
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = 1;
    roundRect(ctx, chipX, y - 30, w, chipH, 21);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = chip.color;
    ctx.fillText(chipText, chipX + 17, y);
    chipX += w + 12;
  }
  y += square ? 80 : 54;

  const statsTop = square ? 780 : 432;
  const personBaseline = statsTop - (square ? 34 : 24);
  const subSize = square ? 30 : 24;
  const subLineH = square ? 42 : 31;
  const noBio = data.kind === "profile" && !data.subtitle.trim();
  const subtitleText =
    data.kind === "solution" && data.subtitle.trim()
      ? tr("For the need: {a}", { a: data.subtitle.trim() })
      : noBio
        ? tr("No bio yet.")
        : data.subtitle.trim();
  const subtitleLinesAt = (fromY: number): number =>
    subtitleText
      ? Math.max(0, Math.min(square ? 5 : 3, Math.floor((personBaseline - 42 - fromY) / subLineH) + 1))
      : 0;

  // Title, measured rather than guessed from character count: a long
  // Chinese title and a long English title occupy very different room.
  // The largest size that keeps the whole title and still leaves the
  // subtitle two lines wins; failing that, the largest size that keeps
  // the whole title; only a title that fits at no size is ellipsized.
  const preferred =
    data.title.length > 70 ? (square ? 56 : 44) : data.title.length > 48 ? (square ? 66 : 52) : square ? 80 : 62;
  const minTitle = square ? 40 : 34;
  const maxTitleLines = square ? 4 : 3;
  let titleSize = minTitle;
  let titleLines: string[] = [];
  let largestWhole: { size: number; lines: string[] } | null = null;
  for (let candidate = preferred; candidate >= minTitle; candidate -= 2) {
    ctx.font = `600 ${candidate}px ${SERIF}`;
    const room = Math.max(
      1,
      Math.min(maxTitleLines, Math.floor((personBaseline - 56 - y) / (candidate * 1.14)) + 1),
    );
    const lines = wrapText(ctx, data.title, contentW, room);
    if (candidate === minTitle) {
      titleSize = candidate;
      titleLines = lines;
    }
    if (!wrappedWhole(lines)) continue;
    if (!largestWhole) largestWhole = { size: candidate, lines };
    const afterTitle = y + lines.length * candidate * 1.14 + (square ? 16 : 6);
    if (!subtitleText || subtitleLinesAt(afterTitle) >= (noBio ? 1 : 2)) {
      titleSize = candidate;
      titleLines = lines;
      largestWhole = null;
      break;
    }
  }
  if (largestWhole) {
    titleSize = largestWhole.size;
    titleLines = largestWhole.lines;
  }
  ctx.fillStyle = TEXT;
  ctx.font = `600 ${titleSize}px ${SERIF}`;
  for (const line of titleLines) {
    ctx.fillText(line, pad, y);
    y += titleSize * 1.14;
  }
  y += square ? 16 : 6;

  // Subtitle: the original need for a solution, the problem or bio else.
  // Only as many lines as fit above the person line, so nothing overlaps.
  // A profile without a bio says so plainly instead of leaving a gap.
  if (noBio) {
    if (subtitleLinesAt(y) >= 1) {
      ctx.fillStyle = FAINT;
      ctx.font = `italic 400 ${subSize}px ${SERIF}`;
      ctx.fillText(subtitleText, pad, y);
    }
  } else if (subtitleText) {
    const maxSubLines = subtitleLinesAt(y);
    ctx.fillStyle = DIM;
    ctx.font = `400 ${subSize}px ${SANS}`;
    const subLines = maxSubLines > 0 ? wrapText(ctx, subtitleText, contentW, maxSubLines) : [];
    for (const line of subLines) {
      ctx.fillText(line, pad, y);
      y += subLineH;
    }
  }

  ctx.fillStyle = DIM;
  drawFittedLine(
    ctx,
    personLine(tr, lang, data),
    pad,
    personBaseline,
    contentW,
    square ? 27 : 24,
    17,
    (s) => `600 ${s}px ${SANS}`,
  );
  y = statsTop;

  // Ledger stats: real counts only, grouped and never cut, ruled like
  // the homepage ledger. Labels shrink until they fit two whole lines
  // and always clear the cell bottom edge with real padding; the wide
  // profile card used to press its second label line onto the border.
  const stats = data.stats;
  const gap = 16;
  const cellW = (contentW - gap * (stats.length - 1)) / stats.length;
  const cellH = square ? 124 : 84;
  stats.forEach((stat, i) => {
    const x = pad + i * (cellW + gap);
    ctx.fillStyle = CARD;
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = 1;
    roundRect(ctx, x, y, cellW, cellH, 14);
    ctx.fill();
    ctx.stroke();
    const valueText = formatShareCount(lang, stat.value);
    ctx.fillStyle = TEXT;
    let valueSize = square ? 52 : 40;
    ctx.font = `600 ${valueSize}px ${SERIF}`;
    while (valueSize > 16 && ctx.measureText(valueText).width > cellW - 36) {
      valueSize -= 2;
      ctx.font = `600 ${valueSize}px ${SERIF}`;
    }
    ctx.fillText(fitOneLine(ctx, valueText, cellW - 36), x + 18, y + (square ? 58 : 40));
    ctx.fillStyle = FAINT;
    const label = statLabel(tr, stat.key, stat.value).toUpperCase();
    let labelSize = square ? 18 : stats.length >= 5 ? 13 : 15;
    let labelLines: string[] = [];
    for (; labelSize >= 11; labelSize -= 1) {
      ctx.font = `700 ${labelSize}px ${MONO}`;
      labelLines = wrapText(ctx, label, cellW - 36, 2);
      if (wrappedWhole(labelLines)) break;
    }
    ctx.font = `700 ${labelSize}px ${MONO}`;
    const labelLineH = square ? 21 : 16;
    const lastBaseline = y + cellH - (square ? 14 : 10);
    labelLines.forEach((line, li) => {
      ctx.fillText(line, x + 18, lastBaseline - (labelLines.length - 1 - li) * labelLineH);
    });
  });
  y += cellH;

  // Footer: fragment and the independent, not official line.
  const footY = y + (square ? 58 : 50);
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, footY - 34);
  ctx.lineTo(W - pad, footY - 34);
  ctx.stroke();
  ctx.fillStyle = ACCENT;
  drawFittedLine(ctx, data.fragment, pad, footY, contentW, 23, 15, (s) => `700 ${s}px ${MONO}`);
  ctx.fillStyle = FAINT;
  ctx.font = `400 20px ${SANS}`;
  const independent = tr(
    "An independent community project designed for the TapeOut ecosystem. Not officially developed, owned, sponsored or endorsed by TapeOut.",
  );
  const indLines = wrapText(ctx, independent, contentW, 2);
  indLines.forEach((line, i) => {
    ctx.fillText(line, pad, footY + 34 + i * 27);
  });
  void INK_DEEP;
  return true;
}

const primaryBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] border border-[var(--accent-deep)] bg-[var(--accent)] px-5 py-3 font-bold leading-snug text-[var(--on-accent)] shadow-[var(--shadow-button)] transition-[filter,transform] hover:brightness-108 active:translate-y-px disabled:opacity-50";
const ghostBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2.5 font-semibold leading-snug text-[var(--text)] shadow-[var(--shadow-panel)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--card)] hover:text-[var(--accent)] disabled:opacity-50";

export function ShareCardPanel({
  kind,
  id,
  publicId,
}: {
  kind: ShareCardKind;
  id?: number;
  publicId?: string;
}) {
  const { tr, lang, trServer } = useLang();
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState<ShareCardSize>("wide");
  const [notice, setNotice] = useState<{ text: string; error?: boolean; server?: boolean } | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [busy, setBusy] = useState<"download" | "copy" | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const panelId = `share-card-panel-${kind}-${id ?? publicId ?? "profile"}`;
  const queryClient = useQueryClient();
  const operationGuardRef = useRef(createLatestGuard());
  // Preview rendering has its own guard: a download or copy tap used to
  // invalidate the in-flight preview encode and leave the panel stuck
  // on "Rendering preview…" with no later trigger to recover.
  const previewGuardRef = useRef(createLatestGuard());
  // Synchronous busy lock: React state has not rendered yet when a fast
  // second tap lands in the same frame, so the state check alone let a
  // double tap download or copy twice.
  const busyRef = useRef<"download" | "copy" | null>(null);
  const card = useQuery({
    queryKey: ["share-card", kind, id ?? 0, publicId ?? ""],
    queryFn: () => api.getShareCard({ kind, id: id ?? 0, publicId: publicId ?? "" }),
    enabled: open,
    // A card is a public snapshot, so reopening always refetches instead
    // of serving the platform-wide 30 second stale window.
    staleTime: 0,
    refetchInterval: open ? 60_000 : false,
  });
  const data = card.data;
  const launchLink = useQuery({
    queryKey: ["launch-link"],
    queryFn: () => api.getLaunchLink({}),
    enabled: open,
  });
  const launchUrl = launchLink.data?.url ?? null;

  useEffect(
    () => () => {
      operationGuardRef.current.invalidate();
      previewGuardRef.current.invalidate();
      busyRef.current = null;
    },
    [],
  );

  // Step 33: the preview re-renders only when the record content,
  // language or size actually changes. A 60-second refetch returning
  // the same record used to redraw the canvas and synchronously encode
  // a full-size PNG to a base64 string on the phone's main thread;
  // now the encode is the async toBlob path and the preview is an
  // object URL that is revoked when replaced.
  const previewObjectUrlRef = useRef("");
  const dataRef = useRef(data);
  dataRef.current = data;
  const renderKey = data ? JSON.stringify(data) : "";
  useEffect(() => {
    const replacePreview = (url: string) => {
      if (previewObjectUrlRef.current) URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = url.startsWith("blob:") ? url : "";
      setPreviewUrl(url);
    };
    if (!open || !renderKey) {
      replacePreview("");
      return;
    }
    const token = previewGuardRef.current.begin();
    const render = () => {
      const current = dataRef.current;
      if (!current || !previewGuardRef.current.isCurrent(token)) return;
      const canvas = canvasRef.current ?? document.createElement("canvas");
      canvasRef.current = canvas;
      if (drawShareCard(canvas, current, lang, tr, size) === false) return;
      if (canvas.toBlob) {
        canvas.toBlob((blob) => {
          if (!previewGuardRef.current.isCurrent(token)) return;
          try {
            replacePreview(blob ? URL.createObjectURL(blob) : canvas.toDataURL("image/png"));
          } catch {
            replacePreview("");
          }
        }, "image/png");
      } else if (previewGuardRef.current.isCurrent(token)) {
        try {
          replacePreview(canvas.toDataURL("image/png"));
        } catch {
          replacePreview("");
        }
      }
    };
    if (document.fonts?.ready) {
      void document.fonts.ready.then(render);
    } else {
      render();
    }
    return () => {
      if (previewGuardRef.current.isCurrent(token)) previewGuardRef.current.invalidate();
    };
    // renderKey stands in for the record content; data identity changes
    // on every refetch even when nothing in the record changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, renderKey, lang, tr, size]);
  useEffect(
    () => () => {
      if (previewObjectUrlRef.current) URL.revokeObjectURL(previewObjectUrlRef.current);
    },
    [],
  );

  const toggleOpen = () => {
    operationGuardRef.current.invalidate();
    busyRef.current = null;
    setBusy(null);
    setNotice(null);
    setPreviewUrl("");
    setOpen(!open);
  };

  const chooseSize = (next: ShareCardSize) => {
    if (next === size || busyRef.current) return;
    operationGuardRef.current.invalidate();
    busyRef.current = null;
    setBusy(null);
    setNotice(null);
    setPreviewUrl("");
    setSize(next);
  };

  // Download and copy always fetch the fresh record first. Counts that
  // changed, or a record hidden, withdrawn or suspended since the panel
  // opened, must never leave on a card rendered from the stale copy;
  // a failed fresh fetch downloads and copies nothing.
  const fetchFresh = async (): Promise<ShareCardData> => {
    const fresh = await api.getShareCard({ kind, id: id ?? 0, publicId: publicId ?? "" });
    queryClient.setQueryData(["share-card", kind, id ?? 0, publicId ?? ""], fresh);
    return fresh;
  };

  const shareFilename = (record: ShareCardData, recordSize: ShareCardSize): string => {
    const { width, height } = SHARE_CARD_SIZES[recordSize];
    const slug = record.fragment.replace(/^#/, "").replace(/[^A-Za-z0-9]+/g, "-");
    return `need2build-${record.kind}-${slug}-${width}x${height}.png`;
  };

  const download = async () => {
    if (!data || busyRef.current) return;
    busyRef.current = "download";
    const token = operationGuardRef.current.begin();
    const snapshot = { size, lang, tr };
    setBusy("download");
    setNotice(null);
    const finish = (ok: boolean, message?: string) => {
      if (!operationGuardRef.current.isCurrent(token)) return;
      busyRef.current = null;
      setBusy(null);
      setNotice({
        text:
          message ??
          (ok
            ? "PNG downloaded. Check your downloads, then attach it to your post."
            : "The PNG could not be created. Long-press the preview to save it instead."),
        error: !ok,
        server: message !== undefined,
      });
    };
    let fresh: ShareCardData;
    try {
      fresh = await fetchFresh();
    } catch (error) {
      finish(false, error instanceof Error ? error.message : undefined);
      return;
    }
    if (!operationGuardRef.current.isCurrent(token)) return;
    const canvas = canvasRef.current ?? document.createElement("canvas");
    canvasRef.current = canvas;
    if (drawShareCard(canvas, fresh, snapshot.lang, snapshot.tr, snapshot.size) === false) {
      finish(false);
      return;
    }
    const filename = shareFilename(fresh, snapshot.size);
    const save = (href: string) => {
      const a = document.createElement("a");
      a.href = href;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    };
    try {
      if (canvas.toBlob) {
        canvas.toBlob((blob) => {
          if (!operationGuardRef.current.isCurrent(token)) return;
          if (!blob) {
            finish(false);
            return;
          }
          try {
            const url = URL.createObjectURL(blob);
            save(url);
            window.setTimeout(() => URL.revokeObjectURL(url), 4000);
            finish(true);
          } catch {
            finish(false);
          }
        }, "image/png");
      } else {
        save(canvas.toDataURL("image/png"));
        finish(true);
      }
    } catch {
      finish(false);
    }
  };

  const copyText = async (
    makeText: (fresh: ShareCardData) => string,
    doneMessage: string,
  ) => {
    if (busyRef.current) return;
    busyRef.current = "copy";
    const token = operationGuardRef.current.begin();
    setBusy("copy");
    setNotice(null);
    let fresh: ShareCardData;
    try {
      fresh = await fetchFresh();
    } catch (error) {
      if (!operationGuardRef.current.isCurrent(token)) return;
      busyRef.current = null;
      setBusy(null);
      setNotice({
        text: error instanceof Error ? error.message : "Copying failed on this device. Select the invite text below and copy it manually.",
        error: true,
        server: error instanceof Error,
      });
      return;
    }
    if (!operationGuardRef.current.isCurrent(token)) return;
    const copied = await copyTextToClipboard(makeText(fresh));
    if (!operationGuardRef.current.isCurrent(token)) return;
    busyRef.current = null;
    setBusy(null);
    setNotice({
      text: copied
        ? doneMessage
        : "Copying failed on this device. Select the invite text below and copy it manually.",
      error: !copied,
    });
  };

  return (
    <section
      className="mt-5 border-t border-[var(--border)] pt-4"
      aria-label={tr("Share card")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          toggleOpen();
          requestAnimationFrame(() => toggleRef.current?.focus());
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          ref={toggleRef}
          className={open ? primaryBtn : ghostBtn}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={toggleOpen}
        >
          <ImageDown size={18} aria-hidden /> {open ? tr("Hide share card") : tr("Share card")}
        </button>
        <p className="min-w-0 flex-1 basis-48 text-sm leading-relaxed text-[var(--dim)]">
          {tr("A downloadable PNG from this real record, with its code, status and counts. No invented numbers.")}
        </p>
      </div>
      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={tr("Share card")}
          className="mt-4 space-y-4"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              toggleOpen();
              requestAnimationFrame(() => toggleRef.current?.focus());
            }
          }}
        >
          {card.isPending && (
            <p className="text-sm text-[var(--dim)]" role="status">
              {tr("Loading the real record for this card…")}
            </p>
          )}
          {card.error && (
            <div className="space-y-3">
              <p className="text-sm font-semibold text-[var(--danger)]" role="alert">
                {trServer(card.error.message)}
              </p>
              <button type="button" className={ghostBtn} onClick={() => void card.refetch()}>
                {tr("Try again")}
              </button>
            </div>
          )}
          {data && !card.error && (
            <>
              <div className="flex flex-wrap gap-2" role="group" aria-label={tr("Share card size")}>
                <button
                  type="button"
                  disabled={busy !== null}
                  className={size === "wide" ? primaryBtn : ghostBtn}
                  aria-pressed={size === "wide"}
                  onClick={() => chooseSize("wide")}
                >
                  {tr("Wide for X · 1200 × 675")}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  className={size === "square" ? primaryBtn : ghostBtn}
                  aria-pressed={size === "square"}
                  onClick={() => chooseSize("square")}
                >
                  {tr("Square · 1080 × 1080")}
                </button>
              </div>
              {card.isFetching && (
                <p className="text-sm text-[var(--dim)]" role="status">
                  {tr("Refreshing counts…")}
                </p>
              )}
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt={tr("Share card preview: {a}", { a: data.title })}
                  width={SHARE_CARD_SIZES[size].width}
                  height={SHARE_CARD_SIZES[size].height}
                  decoding="async"
                  className={`w-full rounded-[var(--radius)] border border-[var(--border-strong)] shadow-[var(--shadow-card)] ${
                    size === "wide" ? "aspect-[1200/675]" : "aspect-square"
                  }`}
                />
              ) : (
                <div
                  className={`grid w-full place-items-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] text-sm text-[var(--dim)] ${
                    size === "wide" ? "aspect-[1200/675]" : "aspect-square"
                  }`}
                  role="status"
                >
                  {tr("Rendering preview…")}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy !== null} className={primaryBtn} onClick={() => void download()}>
                  <Download size={18} aria-hidden /> {busy === "download" ? tr("Preparing PNG…") : tr("Download PNG")}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  className={ghostBtn}
                  onClick={() =>
                    void copyText((fresh) => buildInviteText(tr, lang, fresh, launchUrl), "Invite text copied.")
                  }
                >
                  <Copy size={17} aria-hidden /> {busy === "copy" ? tr("Copying…") : tr("Copy invite text")}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  className={ghostBtn}
                  onClick={() =>
                    void copyText(
                      (fresh) => (fresh.kind === "need" ? (fresh.code ?? fresh.fragment) : fresh.fragment),
                      data.kind === "need"
                        ? "Need code copied."
                        : data.kind === "solution"
                          ? "Solution fragment copied."
                          : "Profile link fragment copied.",
                    )
                  }
                >
                  <Check size={17} aria-hidden />{" "}
                  {data.kind === "need"
                    ? tr("Copy need code")
                    : data.kind === "solution"
                      ? tr("Copy solution fragment")
                      : tr("Copy profile fragment")}
                </button>
              </div>
              {notice && (
                <p
                  className={`text-sm font-semibold ${notice.error ? "text-[var(--danger)]" : "text-[var(--success)]"}`}
                  role={notice.error ? "alert" : "status"}
                >
                  {notice.server ? trServer(notice.text) : tr(notice.text)}
                </p>
              )}
              <div>
                <p className="mb-1.5 text-[0.8125rem] font-bold">{tr("Invite text")}</p>
                <textarea
                  aria-label={tr("Invite text")}
                  readOnly
                  rows={7}
                  value={buildInviteText(tr, lang, data, launchUrl)}
                  className="w-full rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-deep)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--text)]"
                  onFocus={(e) => e.target.select()}
                />
              </div>
              <p className="rounded-[10px] border border-[var(--warning)] bg-[var(--surface)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]" role="note">
                {launchUrl
                  ? tr("The invite text carries the public link the owner entered. If public sharing is turned off again, people outside may not be able to open the platform or this record, even with the correct link.")
                  : tr("Public sharing may still be off. Until the owner enables it from the Space controls, people outside may not be able to open the platform or this record, even with the correct fragment. The PNG and invite text are ready either way; paste the platform link into the invite text where it is marked.")}
              </p>
            </>
          )}
          {!data && notice && (
            <p
              className={`text-sm font-semibold ${notice.error ? "text-[var(--danger)]" : "text-[var(--success)]"}`}
              role={notice.error ? "alert" : "status"}
            >
              {notice.server ? trServer(notice.text) : tr(notice.text)}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
