CREATE TABLE follows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  need_id INTEGER NOT NULL,
  user_key TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX follows_need_user_unique ON follows (need_id, user_key);
--> statement-breakpoint
CREATE INDEX follows_need_active_idx ON follows (need_id, active);
--> statement-breakpoint
CREATE INDEX follows_user_active_idx ON follows (user_key, active, id);
--> statement-breakpoint
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_key TEXT NOT NULL,
  actor_key TEXT NOT NULL,
  need_id INTEGER NOT NULL,
  proposal_id INTEGER,
  type TEXT NOT NULL,
  source_id INTEGER,
  body TEXT NOT NULL DEFAULT '',
  read_at INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX notifications_recipient_idx ON notifications (recipient_key, id);
--> statement-breakpoint
CREATE INDEX notifications_recipient_unread_idx ON notifications (recipient_key, read_at, id);
--> statement-breakpoint
CREATE INDEX notifications_need_idx ON notifications (need_id, id);
--> statement-breakpoint
CREATE TABLE rate_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX rate_events_user_kind_created_idx ON rate_events (user_key, kind, created_at);
