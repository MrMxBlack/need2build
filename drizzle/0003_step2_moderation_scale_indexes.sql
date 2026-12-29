ALTER TABLE needs ADD COLUMN featured INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE needs ADD COLUMN duplicate_of_id INTEGER;
--> statement-breakpoint
ALTER TABLE proposals ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE suspensions (
  identity_key TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  suspended_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE moderation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  actor_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX needs_visible_status_idx ON needs (hidden, status, id);
--> statement-breakpoint
CREATE INDEX needs_visible_category_idx ON needs (hidden, category, id);
--> statement-breakpoint
CREATE INDEX needs_author_created_idx ON needs (author_key, created_at);
--> statement-breakpoint
CREATE INDEX needs_featured_idx ON needs (hidden, featured, id);
--> statement-breakpoint
CREATE INDEX supports_need_idx ON supports (need_id);
--> statement-breakpoint
CREATE INDEX supports_user_idx ON supports (user_key, need_id);
--> statement-breakpoint
CREATE INDEX comments_need_visible_idx ON comments (need_id, hidden, id);
--> statement-breakpoint
CREATE INDEX comments_author_created_idx ON comments (author_key, created_at);
--> statement-breakpoint
CREATE INDEX proposals_need_status_idx ON proposals (need_id, hidden, status, id);
--> statement-breakpoint
CREATE INDEX proposals_builder_created_idx ON proposals (builder_key, created_at);
--> statement-breakpoint
CREATE INDEX proposals_status_idx ON proposals (hidden, status, id);
--> statement-breakpoint
CREATE INDEX milestones_proposal_idx ON milestones (proposal_id, id);
--> statement-breakpoint
CREATE INDEX progress_proposal_idx ON progress_updates (proposal_id, id);
--> statement-breakpoint
CREATE INDEX testing_proposal_status_idx ON testing_requests (proposal_id, status, id);
--> statement-breakpoint
CREATE INDEX testing_status_idx ON testing_requests (status, id);
--> statement-breakpoint
CREATE INDEX feedback_testing_idx ON feedback (testing_request_id, id);
--> statement-breakpoint
CREATE INDEX feedback_author_idx ON feedback (author_key, testing_request_id);
--> statement-breakpoint
CREATE INDEX timeline_need_idx ON timeline_events (need_id, id);
--> statement-breakpoint
CREATE INDEX reports_status_idx ON reports (status, id);
--> statement-breakpoint
CREATE INDEX reports_target_idx ON reports (target_type, target_id, status);
--> statement-breakpoint
CREATE INDEX moderation_log_created_idx ON moderation_log (id);
