CREATE UNIQUE INDEX feedback_request_author_unique ON feedback (testing_request_id, author_key);
--> statement-breakpoint
CREATE UNIQUE INDEX reports_open_reporter_target_unique ON reports (target_type, target_id, reporter_key) WHERE status = 'open';
--> statement-breakpoint
CREATE UNIQUE INDEX timeline_community_support_once_unique ON timeline_events (need_id, actor_key) WHERE event_type = 'community_support';
--> statement-breakpoint
ALTER TABLE notifications ADD COLUMN dedupe_key TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX notifications_recipient_dedupe_unique ON notifications (recipient_key, dedupe_key) WHERE dedupe_key IS NOT NULL;
--> statement-breakpoint
CREATE INDEX needs_visible_id_idx ON needs (hidden, withdrawn_at, id);
--> statement-breakpoint
CREATE INDEX supports_created_need_idx ON supports (created_at, need_id);
--> statement-breakpoint
CREATE INDEX comments_created_need_idx ON comments (created_at, need_id);
--> statement-breakpoint
CREATE INDEX proposals_created_need_idx ON proposals (created_at, need_id);
--> statement-breakpoint
CREATE INDEX follows_updated_need_idx ON follows (updated_at, need_id);
--> statement-breakpoint
CREATE INDEX reports_open_created_idx ON reports (status, created_at, id);
--> statement-breakpoint
CREATE INDEX moderation_holds_pending_created_idx ON moderation_holds (status, created_at, id);
