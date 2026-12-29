CREATE TABLE export_sessions (
  token TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  format TEXT NOT NULL,
  identity_key TEXT NOT NULL,
  state TEXT NOT NULL,
  last_state TEXT,
  part INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX export_sessions_expires_idx ON export_sessions (expires_at);
