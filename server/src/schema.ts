import { sql } from "drizzle-orm";
import { integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const ts = (name: string) =>
  integer(name, { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date());

export const profiles = sqliteTable(
  "profiles",
  {
    identityKey: text("identity_key").primaryKey(),
    // Opaque public handle for profile deep links. The identity key itself
    // (which embeds account ids) is never exposed in a URL or response.
    publicId: text("public_id"),
    displayName: text("display_name").notNull(),
    bio: text("bio").notNull().default(""),
    // Directory availability is opt-in only: both flags default off, nobody
    // is listed until they turn one on, and turning both off removes them.
    openToBuild: integer("open_to_build").notNull().default(0),
    openToTest: integer("open_to_test").notNull().default(0),
    // JSON array of category names from the fixed category set.
    directoryCategories: text("directory_categories").notNull().default("[]"),
    skillsText: text("skills_text").notNull().default(""),
    availabilityNote: text("availability_note").notNull().default(""),
    // Step 23 onboarding markers: set only by the member's own explicit
    // profile save / availability save (including choosing both switches
    // off). Auto-created profile rows leave both null, so the checklist
    // never claims an action the member did not take.
    profileSetAt: integer("profile_set_at", { mode: "timestamp_ms" }),
    availabilityChosenAt: integer("availability_chosen_at", { mode: "timestamp_ms" }),
    createdAt: ts("created_at"),
    updatedAt: ts("updated_at"),
  },
  (t) => [uniqueIndex("profiles_public_id_unique").on(t.publicId)],
);

export const needs = sqliteTable("needs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  description: text("description").notNull(),
  whyItMatters: text("why_it_matters").notNull(),
  whoExperiences: text("who_experiences").notNull(),
  successDefinition: text("success_definition").notNull(),
  category: text("category", {
    enum: [
      "Developer Tools",
      "User Experience",
      "Circuit Ecosystem",
      "Data and Analytics",
      "Community",
      "Security and Reliability",
      "Education",
      "Other",
    ],
  }).notNull(),
  referenceUrl: text("reference_url"),
  screenshotBlobKey: text("screenshot_blob_key"),
  screenshotContentType: text("screenshot_content_type"),
  authorKey: text("author_key").notNull(),
  status: text("status", { enum: ["open", "building", "testing", "solved"] })
    .notNull()
    .default("open"),
  hidden: integer("hidden").notNull().default(0),
  featured: integer("featured").notNull().default(0),
  duplicateOfId: integer("duplicate_of_id"),
  // Set on the author's first material edit; every edit also appends a
  // timeline event, so the marker never replaces the visible history.
  editedAt: integer("edited_at", { mode: "timestamp_ms" }),
  // Withdrawal is terminal and distinct from moderation hiding: the need
  // leaves every public list and count, while its row and append-only
  // history remain readable by the author and the platform owner.
  withdrawnAt: integer("withdrawn_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

export const supports = sqliteTable(
  "supports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    needId: integer("need_id").notNull(),
    userKey: text("user_key").notNull(),
    createdAt: ts("created_at"),
  },
  (t) => [uniqueIndex("supports_need_user_unique").on(t.needId, t.userKey)],
);

export const comments = sqliteTable("comments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  needId: integer("need_id").notNull(),
  authorKey: text("author_key").notNull(),
  content: text("content").notNull(),
  hidden: integer("hidden").notNull().default(0),
  editedAt: integer("edited_at", { mode: "timestamp_ms" }),
  // Author deletion scrubs content to "" and leaves a tombstone row, so the
  // discussion thread keeps its shape without keeping the deleted words.
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
});

export const proposals = sqliteTable("proposals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  needId: integer("need_id").notNull(),
  builderKey: text("builder_key").notNull(),
  title: text("title").notNull(),
  solution: text("solution").notNull(),
  whatWillBeBuilt: text("what_will_be_built").notNull(),
  technicalApproach: text("technical_approach").notNull(),
  timeline: text("timeline").notNull(),
  limitations: text("limitations").notNull(),
  demoUrl: text("demo_url"),
  repoUrl: text("repo_url"),
  status: text("status", {
    enum: ["submitted", "under_review", "accepted", "in_progress", "testing", "completed", "cancelled"],
  })
    .notNull()
    .default("submitted"),
  completionNote: text("completion_note"),
  verified: integer("verified").notNull().default(0),
  hidden: integer("hidden").notNull().default(0),
  editedAt: integer("edited_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at"),
});

export const milestones = sqliteTable("milestones", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  proposalId: integer("proposal_id").notNull(),
  title: text("title").notNull(),
  done: integer("done").notNull().default(0),
  createdAt: ts("created_at"),
  completedAt: integer("completed_at", { mode: "timestamp_ms" }),
});

export const progressUpdates = sqliteTable("progress_updates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  proposalId: integer("proposal_id").notNull(),
  authorKey: text("author_key").notNull(),
  content: text("content").notNull(),
  evidenceUrl: text("evidence_url"),
  createdAt: ts("created_at"),
});

export const testingRequests = sqliteTable("testing_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  proposalId: integer("proposal_id").notNull(),
  productName: text("product_name").notNull(),
  whatToTest: text("what_to_test").notNull(),
  whoCanTest: text("who_can_test").notNull(),
  instructions: text("instructions").notNull(),
  limitations: text("limitations").notNull(),
  demoUrl: text("demo_url").notNull(),
  // Legacy free-text deadline, kept in sync as an ISO string for new rows.
  // deadlineAt is the authoritative instant: once it passes the request is
  // effectively closed even though the stored status still says open, and
  // reads never rewrite the row to pretend otherwise.
  deadline: text("deadline"),
  deadlineAt: integer("deadline_at", { mode: "timestamp_ms" }),
  // Optional builder-chosen number of tester responses wanted. Reaching it
  // does not auto-close the request; it only ends "needs more testers".
  testerTarget: integer("tester_target"),
  status: text("status", { enum: ["open", "closed"] }).notNull().default("open"),
  closedAt: integer("closed_at", { mode: "timestamp_ms" }),
  closedReason: text("closed_reason", { enum: ["manual", "proposal_completed", "proposal_cancelled"] }),
  createdAt: ts("created_at"),
});

export const feedback = sqliteTable(
  "feedback",
  {
  id: integer("id").primaryKey({ autoIncrement: true }),
  testingRequestId: integer("testing_request_id").notNull(),
  authorKey: text("author_key").notNull(),
  easyToUse: text("easy_to_use", { enum: ["yes", "partly", "no"] }).notNull(),
  solvedProblem: text("solved_problem", { enum: ["yes", "partly", "no"] }).notNull(),
  whatWorked: text("what_worked").notNull(),
  whatFailed: text("what_failed").notNull(),
  improvements: text("improvements").notNull(),
  useAgain: text("use_again", { enum: ["yes", "maybe", "no"] }).notNull(),
  bugReport: text("bug_report"),
  // Structured summary dimensions. Older rows keep not_specified and are
  // counted honestly under that label, never guessed into a real device.
  device: text("device", {
    enum: ["phone", "tablet", "desktop", "other", "not_specified"],
  })
    .notNull()
    .default("not_specified"),
  platform: text("platform", {
    enum: ["android", "ios", "windows", "macos", "linux", "web", "other", "not_specified"],
  })
    .notNull()
    .default("not_specified"),
  issueType: text("issue_type", {
    enum: [
      "none",
      "bug",
      "usability",
      "performance",
      "accessibility",
      "content",
      "compatibility",
      "other",
      "not_specified",
    ],
  })
    .notNull()
    .default("not_specified"),
  // Optional 1 to 5 tester rating; null means no rating was given and the
  // average is computed only over rows that carry one.
    rating: integer("rating"),
    // Set when the tester edits their own feedback inside the edit window
    // (Step 36); the edit also appends a timeline event.
    editedAt: integer("edited_at", { mode: "timestamp_ms" }),
    createdAt: ts("created_at"),
  },
  (t) => [uniqueIndex("feedback_request_author_unique").on(t.testingRequestId, t.authorKey)],
);

export const timelineEvents = sqliteTable(
  "timeline_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    needId: integer("need_id").notNull(),
    proposalId: integer("proposal_id"),
    eventType: text("event_type").notNull(),
    description: text("description").notNull(),
    actorKey: text("actor_key").notNull(),
    evidenceUrl: text("evidence_url"),
    createdAt: ts("created_at"),
  },
  (t) => [
    uniqueIndex("timeline_community_support_once_unique")
      .on(t.needId, t.actorKey)
      .where(sql`${t.eventType} = 'community_support'`),
  ],
);

export const reports = sqliteTable(
  "reports",
  {
  id: integer("id").primaryKey({ autoIncrement: true }),
  targetType: text("target_type", { enum: ["need", "comment", "proposal"] }).notNull(),
  targetId: integer("target_id").notNull(),
  reporterKey: text("reporter_key").notNull(),
  reason: text("reason", {
    enum: ["spam", "harassment", "misleading", "fake_link", "plagiarism", "malicious_link", "other"],
  }).notNull(),
    details: text("details").notNull().default(""),
    status: text("status", { enum: ["open", "resolved"] }).notNull().default("open"),
    createdAt: ts("created_at"),
  },
  (t) => [
    uniqueIndex("reports_open_reporter_target_unique")
      .on(t.targetType, t.targetId, t.reporterKey)
      .where(sql`${t.status} = 'open'`),
  ],
);

export const suspensions = sqliteTable("suspensions", {
  identityKey: text("identity_key").primaryKey(),
  reason: text("reason").notNull().default(""),
  suspendedBy: text("suspended_by").notNull(),
  createdAt: ts("created_at"),
});

export const follows = sqliteTable(
  "follows",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    needId: integer("need_id").notNull(),
    userKey: text("user_key").notNull(),
    // Unfollow flips active to 0 instead of deleting the row, so re-following
    // reuses the same unique row and follower counts stay one per account.
    active: integer("active").notNull().default(1),
    createdAt: ts("created_at"),
    updatedAt: ts("updated_at"),
  },
  (t) => [uniqueIndex("follows_need_user_unique").on(t.needId, t.userKey)],
);

export const notifications = sqliteTable(
  "notifications",
  {
  id: integer("id").primaryKey({ autoIncrement: true }),
  recipientKey: text("recipient_key").notNull(),
  actorKey: text("actor_key").notNull(),
  needId: integer("need_id").notNull(),
  proposalId: integer("proposal_id"),
  type: text("type", {
    enum: [
      "comment",
      "proposal",
      "proposal_status",
      "milestone",
      "progress",
      "testing",
      "feedback",
      "need_edited",
      "need_withdrawn",
      "proposal_edited",
      // In-app only alert to opted-in testers whose chosen categories match
      // a newly opened testing request; one per tester per request.
      "testing_match",
    ],
  }).notNull(),
  // Id of the row that caused the notification (comment, milestone, ...), so
  // moderation hiding that row can also withhold the notification.
    sourceId: integer("source_id"),
    // Deterministic event key for notifications that must be created once
    // per recipient even when the originating action is retried.
    dedupeKey: text("dedupe_key"),
    body: text("body").notNull().default(""),
    readAt: integer("read_at", { mode: "timestamp_ms" }),
    createdAt: ts("created_at"),
  },
  (t) => [
    uniqueIndex("notifications_recipient_dedupe_unique")
      .on(t.recipientKey, t.dedupeKey)
      .where(sql`${t.dedupeKey} IS NOT NULL`),
  ],
);

// Append-only counters for actions whose own tables cannot rate-limit them
// (follow toggles delete nothing, status changes overwrite, and so on).
export const rateEvents = sqliteTable("rate_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userKey: text("user_key").notNull(),
  kind: text("kind").notNull(),
  createdAt: ts("created_at"),
});

export const moderationLog = sqliteTable("moderation_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  action: text("action").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  details: text("details").notNull().default(""),
  actorKey: text("actor_key").notNull(),
  createdAt: ts("created_at"),
});

// Anti-spam review holds and risk flags (Step 19). A held need, comment or
// proposal also carries hidden = 1, so every public list and count excludes
// it through the existing rules, while the pending hold row is what makes it
// visible to its author and the owner with the plain reason. Account and
// mass-report flags hold nothing back: they only ask the owner to look.
// Nothing is ever auto-deleted and no hold is silent.
export const moderationHolds = sqliteTable("moderation_holds", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  targetType: text("target_type", { enum: ["need", "comment", "proposal", "account"] }).notNull(),
  targetId: integer("target_id"),
  authorKey: text("author_key").notNull(),
  reason: text("reason", {
    enum: [
      "link_heavy_first_post",
      "near_identical_repeat",
      "support_burst",
      "follow_burst",
      "report_burst",
      "mass_reports",
    ],
  }).notNull(),
  detail: text("detail").notNull().default(""),
  status: text("status", { enum: ["pending", "approved", "hidden", "dismissed"] })
    .notNull()
    .default("pending"),
  createdAt: ts("created_at"),
  resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
  resolvedBy: text("resolved_by"),
});

// Derived inverted index for relevance search and duplicate detection
// (Step 22). It contains only tokens from need text and category aliases;
// visibility is always rechecked against the needs table at query time.
export const needSearchTerms = sqliteTable(
  "need_search_terms",
  {
    needId: integer("need_id").notNull(),
    term: text("term").notNull(),
    stem: text("stem").notNull(),
    termLength: integer("term_length").notNull(),
    searchWeight: integer("search_weight").notNull(),
    similarWeight: real("similar_weight").notNull(),
  },
  (t) => [primaryKey({ columns: [t.needId, t.term] })],
);

// Distinct indexed vocabulary (Step 33). Search expansion (stem, prefix,
// typo band, single CJK character) reads this small table instead of
// scanning every term occurrence row to deduplicate it. A term whose last
// need was edited away may linger here; it expands to a term with no
// postings and scores nobody, so it can never invent a result.
export const needSearchVocab = sqliteTable("need_search_vocab", {
  term: text("term").primaryKey(),
  stem: text("stem").notNull(),
  termLength: integer("term_length").notNull(),
});

// Document frequency per similarity stem (Step 33): how many indexed
// needs carry the stem. Similar-need scoring reads inverse document
// frequency from here instead of recounting posting lists per request,
// and candidate generation skips ultra-common stems. Maintained by the
// index writers as a diff; counts include hidden and withdrawn needs,
// which only shifts the advisory similarity weight slightly.
export const needSearchStemDf = sqliteTable("need_search_stem_df", {
  stem: text("stem").primaryKey(),
  docCount: integer("doc_count").notNull().default(0),
});

export const needSearchIndexState = sqliteTable("need_search_index_state", {
  needId: integer("need_id").primaryKey(),
  indexedUpdatedAt: integer("indexed_updated_at", { mode: "timestamp_ms" }).notNull(),
  similarNormSq: real("similar_norm_sq").notNull(),
});

// Server-side export continuation sessions (Step 41). The client cursor is
// an opaque token plus part number; the snapshot state itself never leaves
// the server, so a forged or edited continuation cannot claim completeness,
// shrink totals, refresh its own expiry or continue another member's
// export. last_state makes a retry of the most recent part return the
// identical part instead of skipping rows. Rows expire after one hour and
// are cleaned up when a new export starts; they are never exported.
export const exportSessions = sqliteTable("export_sessions", {
  token: text("token").primaryKey(),
  kind: text("kind", { enum: ["owner", "member"] }).notNull(),
  format: text("format").notNull(),
  identityKey: text("identity_key").notNull(),
  state: text("state").notNull(),
  lastState: text("last_state"),
  part: integer("part").notNull().default(0),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: ts("created_at"),
});

// Owner manual link checks (Step 59). The server never fetches a member
// URL: fetching arbitrary member addresses from the server would be an
// SSRF surface against private and metadata hosts, however carefully the
// spelling was validated first. Liveness is therefore recorded only when
// the owner opens a link themselves and marks what they saw. A member
// link with no row here is honestly "not checked", never "verified".
export const linkChecks = sqliteTable("link_checks", {
  url: text("url").primaryKey(),
  status: text("status", { enum: ["opened_ok", "dead", "suspicious"] }).notNull(),
  checkedBy: text("checked_by").notNull(),
  checkedAt: integer("checked_at", { mode: "timestamp_ms" }).notNull(),
});

// Owner platform settings (Step 61). One row per setting key. The only
// setting today is the real public launch link the owner enters after
// enabling public sharing, so invite copy carries the true address
// instead of a marked placeholder. No identity key is stored here.
export const platformSettings = sqliteTable("platform_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
