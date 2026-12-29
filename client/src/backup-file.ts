// Owner backup file integrity (Step 60). A downloaded owner JSON backup
// carries a SHA-256 checksum manifest over its exact merged contents, so a
// tampered, truncated or wrong-version file is refused with a plain reason
// before any manual restore. Validation is local: the file never leaves
// the owner's device and there is still no automatic restore. A checksum
// is not a signature, so structural checks (counts, duplicate ids, orphan
// references, known statuses) also run and refuse files whose manifest was
// recomputed over damaged rows.

export const BACKUP_FORMAT = "need2build-owner-backup";
export const BACKUP_VERSION = 3;
export const BACKUP_TABLES = [
  "profiles", "needs", "supports", "comments", "proposals", "milestones",
  "progressUpdates", "testingRequests", "feedback", "timelineEvents",
  "reports", "follows", "suspensions", "moderationLog", "moderationHolds",
  "linkChecks",
] as const;
export type BackupTable = (typeof BACKUP_TABLES)[number];
export type BackupRefusalCode =
  | "not_json" | "wrong_format" | "wrong_version" | "incomplete"
  | "missing_tables" | "unknown_tables" | "count_mismatch"
  | "manifest_missing" | "checksum_mismatch" | "table_checksum_mismatch"
  | "bad_rows" | "duplicate_ids" | "orphan_refs" | "bad_link_check";
export type BackupRefusal = { code: BackupRefusalCode; detail: string };
export type BackupPreview = {
  exportedAt: string;
  version: number;
  totalRows: number;
  tableCounts: { table: BackupTable; rows: number }[];
  notificationsExcludedCount: number;
  profilesWithoutHandle: number;
  needsWithScreenshotFlag: number;
  linkChecksByStatus: { opened_ok: number; dead: number; suspicious: number };
};
export type BackupValidation =
  | { ok: true; preview: BackupPreview }
  | { ok: false; refusals: BackupRefusal[] };

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Stable serialization: keys sorted at every depth, so the same records
 *  always hash identically regardless of key order in the file. */
export function canonicalBackupText(value: unknown): string {
  return (
    JSON.stringify(value, (_key, v: unknown) =>
      isRow(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
        : v,
    ) ?? "null"
  );
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const tablesOf = (payload: Row): Record<string, unknown> =>
  isRow(payload.tables) ? payload.tables : {};
const rowCountsOf = (tables: Record<string, unknown>) =>
  BACKUP_TABLES.map((table) => ({
    table,
    rows: Array.isArray(tables[table]) ? (tables[table] as unknown[]).length : 0,
  }));

/** The manifest covers format, version, export time, excluded notification
 *  count, per-table counts and a checksum per table, so a refusal can name
 *  the damaged table. */
export async function buildBackupManifest(payload: Row): Promise<Row> {
  const tables = tablesOf(payload);
  const tableChecksums = Object.fromEntries(
    await Promise.all(
      BACKUP_TABLES.map(async (t) => [t, await sha256Hex(canonicalBackupText(tables[t] ?? []))]),
    ),
  );
  const core = {
    format: payload.format,
    version: payload.version,
    exportedAt: payload.exportedAt,
    notificationsExcludedCount: payload.notificationsExcludedCount,
    rowCounts: rowCountsOf(tables),
    tableChecksums,
  };
  return {
    algorithm: "sha256",
    ...core,
    checksum: await sha256Hex(canonicalBackupText(core)),
  };
}

export async function applyBackupManifest<T extends Row>(payload: T): Promise<T> {
  return { ...payload, manifest: await buildBackupManifest(payload) };
}

function countsMatch(declared: unknown, actual: { table: string; rows: number }[]): boolean {
  if (!Array.isArray(declared)) return false;
  const byTable = new Map(
    declared.map((e) => [isRow(e) ? e.table : "", isRow(e) ? e.rows : -1]),
  );
  return actual.every(({ table, rows }) => byTable.get(table) === rows);
}

/** Validate one backup file's text. A valid file yields restore preview
 *  counts; nothing is written anywhere. */
export async function validateBackupText(text: string): Promise<BackupValidation> {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return { ok: false, refusals: [{ code: "not_json", detail: "" }] };
  }
  if (!isRow(payload) || payload.format !== BACKUP_FORMAT)
    return { ok: false, refusals: [{ code: "wrong_format", detail: "" }] };
  if (payload.version !== BACKUP_VERSION)
    return { ok: false, refusals: [{ code: "wrong_version", detail: String(payload.version ?? "none") }] };
  if (payload.complete !== true)
    return { ok: false, refusals: [{ code: "incomplete", detail: "" }] };

  const refusals: BackupRefusal[] = [];
  const refuse = (code: BackupRefusalCode, detail = "") => refusals.push({ code, detail });
  const tables = tablesOf(payload);
  const missing = BACKUP_TABLES.filter((t) => !Array.isArray(tables[t]));
  if (missing.length) refuse("missing_tables", missing.join(", "));
  const unknown = Object.keys(tables).filter(
    (t) => !(BACKUP_TABLES as readonly string[]).includes(t),
  );
  if (unknown.length) refuse("unknown_tables", unknown.join(", "));
  if (refusals.length) return { ok: false, refusals };

  const rows = (table: BackupTable): Row[] => (tables[table] as unknown[]).filter(isRow);
  for (const table of BACKUP_TABLES)
    if (rows(table).length !== (tables[table] as unknown[]).length) refuse("bad_rows", table);

  const actualCounts = rowCountsOf(tables);
  for (const field of ["rowCounts", "totalRowCounts", "exportedRowCounts"] as const)
    if (!countsMatch(payload[field], actualCounts)) refuse("count_mismatch", field);

  const manifest = isRow(payload.manifest) ? payload.manifest : null;
  if (!manifest || manifest.algorithm !== "sha256" || typeof manifest.checksum !== "string") {
    refuse("manifest_missing");
  } else {
    if (!countsMatch(manifest.rowCounts, actualCounts)) refuse("count_mismatch", "manifest");
    const rebuilt = await buildBackupManifest(payload);
    const declared = isRow(manifest.tableChecksums) ? manifest.tableChecksums : {};
    const rebuiltSums = rebuilt.tableChecksums as Record<string, string>;
    for (const table of BACKUP_TABLES)
      if (declared[table] !== rebuiltSums[table]) refuse("table_checksum_mismatch", table);
    if (manifest.checksum !== rebuilt.checksum) refuse("checksum_mismatch");
  }

  // Structural checks run even when checksums match.
  const ids = new Map<BackupTable, Set<number>>();
  for (const table of BACKUP_TABLES) {
    if (table === "profiles" || table === "suspensions" || table === "linkChecks") continue;
    const seen = new Set<number>();
    for (const row of rows(table)) {
      if (typeof row.id !== "number" || !Number.isInteger(row.id) || row.id < 1)
        refuse("bad_rows", table);
      else if (seen.has(row.id)) refuse("duplicate_ids", table);
      else seen.add(row.id);
    }
    ids.set(table, seen);
  }
  const refTargets: Record<string, BackupTable> = {
    needId: "needs",
    proposalId: "proposals",
    testingRequestId: "testingRequests",
  };
  for (const table of BACKUP_TABLES)
    for (const [field, target] of Object.entries(refTargets)) {
      const targetIds = ids.get(target) ?? new Set<number>();
      const bad = rows(table).some((row) => {
        if (!(field in row)) return false;
        const value = row[field];
        if (value === null && table === "timelineEvents") return false;
        return typeof value !== "number" || !targetIds.has(value);
      });
      if (bad) refuse("orphan_refs", `${table}.${field}`);
    }
  const statusBad = (table: BackupTable, allowed: string[]) =>
    rows(table).some((r) => typeof r.status !== "string" || !allowed.includes(r.status));
  if (statusBad("needs", ["open", "building", "testing", "solved"]))
    refuse("bad_rows", "needs.status");
  if (statusBad("proposals", ["submitted", "under_review", "accepted", "in_progress", "testing", "completed", "cancelled"]))
    refuse("bad_rows", "proposals.status");
  const linkUrls = new Set<string>();
  for (const check of rows("linkChecks")) {
    if (
      typeof check.url !== "string" || !check.url || linkUrls.has(check.url) ||
      !["opened_ok", "dead", "suspicious"].includes(String(check.status)) ||
      typeof check.checkedAt !== "string" || Number.isNaN(Date.parse(check.checkedAt))
    ) {
      refuse("bad_link_check");
      break;
    }
    linkUrls.add(check.url);
  }

  const unique = refusals.filter(
    (r, i) => refusals.findIndex((x) => x.code === r.code && x.detail === r.detail) === i,
  );
  if (unique.length) return { ok: false, refusals: unique };

  const linkChecksByStatus = { opened_ok: 0, dead: 0, suspicious: 0 };
  for (const check of rows("linkChecks"))
    linkChecksByStatus[check.status as keyof typeof linkChecksByStatus]++;
  return {
    ok: true,
    preview: {
      exportedAt: typeof payload.exportedAt === "string" ? payload.exportedAt : "",
      version: BACKUP_VERSION,
      totalRows: actualCounts.reduce((sum, e) => sum + e.rows, 0),
      tableCounts: actualCounts as BackupPreview["tableCounts"],
      notificationsExcludedCount:
        typeof payload.notificationsExcludedCount === "number"
          ? payload.notificationsExcludedCount
          : 0,
      profilesWithoutHandle: rows("profiles").filter((p) => !p.publicId).length,
      needsWithScreenshotFlag: rows("needs").filter((n) => n.hasScreenshot === true).length,
      linkChecksByStatus,
    },
  };
}
