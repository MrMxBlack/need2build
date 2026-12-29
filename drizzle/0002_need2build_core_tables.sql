DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE profiles (
  identity_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE needs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  why_it_matters TEXT NOT NULL,
  who_experiences TEXT NOT NULL,
  success_definition TEXT NOT NULL,
  category TEXT NOT NULL,
  reference_url TEXT,
  author_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE supports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  need_id INTEGER NOT NULL,
  user_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX supports_need_user_unique ON supports (need_id, user_key);
--> statement-breakpoint
CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  need_id INTEGER NOT NULL,
  author_key TEXT NOT NULL,
  content TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  need_id INTEGER NOT NULL,
  builder_key TEXT NOT NULL,
  title TEXT NOT NULL,
  solution TEXT NOT NULL,
  what_will_be_built TEXT NOT NULL,
  technical_approach TEXT NOT NULL,
  timeline TEXT NOT NULL,
  limitations TEXT NOT NULL,
  demo_url TEXT,
  repo_url TEXT,
  status TEXT NOT NULL DEFAULT 'submitted',
  completion_note TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proposal_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);
--> statement-breakpoint
CREATE TABLE progress_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proposal_id INTEGER NOT NULL,
  author_key TEXT NOT NULL,
  content TEXT NOT NULL,
  evidence_url TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE testing_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proposal_id INTEGER NOT NULL,
  product_name TEXT NOT NULL,
  what_to_test TEXT NOT NULL,
  who_can_test TEXT NOT NULL,
  instructions TEXT NOT NULL,
  limitations TEXT NOT NULL,
  demo_url TEXT NOT NULL,
  deadline TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  testing_request_id INTEGER NOT NULL,
  author_key TEXT NOT NULL,
  easy_to_use TEXT NOT NULL,
  solved_problem TEXT NOT NULL,
  what_worked TEXT NOT NULL,
  what_failed TEXT NOT NULL,
  improvements TEXT NOT NULL,
  use_again TEXT NOT NULL,
  bug_report TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE timeline_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  need_id INTEGER NOT NULL,
  proposal_id INTEGER,
  event_type TEXT NOT NULL,
  description TEXT NOT NULL,
  actor_key TEXT NOT NULL,
  evidence_url TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  reporter_key TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);
