CREATE TABLE moderation_holds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL,
  target_id INTEGER,
  author_key TEXT NOT NULL,
  reason TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_by TEXT
);
--> statement-breakpoint
CREATE INDEX moderation_holds_status_idx ON moderation_holds (status, created_at);
--> statement-breakpoint
CREATE INDEX moderation_holds_author_idx ON moderation_holds (author_key, status);
--> statement-breakpoint
CREATE INDEX moderation_holds_target_idx ON moderation_holds (target_type, target_id, status);
