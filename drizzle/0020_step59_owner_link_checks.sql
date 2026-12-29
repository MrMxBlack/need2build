CREATE TABLE link_checks (
  url TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  checked_by TEXT NOT NULL,
  checked_at INTEGER NOT NULL
);
