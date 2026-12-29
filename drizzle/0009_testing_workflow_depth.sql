ALTER TABLE testing_requests ADD COLUMN deadline_at INTEGER;
--> statement-breakpoint
ALTER TABLE testing_requests ADD COLUMN tester_target INTEGER;
--> statement-breakpoint
ALTER TABLE testing_requests ADD COLUMN closed_at INTEGER;
--> statement-breakpoint
ALTER TABLE testing_requests ADD COLUMN closed_reason TEXT;
--> statement-breakpoint
ALTER TABLE feedback ADD COLUMN device TEXT NOT NULL DEFAULT 'not_specified';
--> statement-breakpoint
ALTER TABLE feedback ADD COLUMN platform TEXT NOT NULL DEFAULT 'not_specified';
--> statement-breakpoint
ALTER TABLE feedback ADD COLUMN issue_type TEXT NOT NULL DEFAULT 'not_specified';
--> statement-breakpoint
ALTER TABLE feedback ADD COLUMN rating INTEGER;
--> statement-breakpoint
UPDATE testing_requests SET deadline_at = CAST(strftime('%s', deadline) AS INTEGER) * 1000 WHERE deadline_at IS NULL AND deadline IS NOT NULL AND strftime('%s', deadline) IS NOT NULL;
--> statement-breakpoint
CREATE INDEX testing_requests_status_deadline_idx ON testing_requests (status, deadline_at, id);
--> statement-breakpoint
CREATE INDEX feedback_testing_request_idx ON feedback (testing_request_id, id);
--> statement-breakpoint
CREATE UNIQUE INDEX notifications_testing_match_unique ON notifications (recipient_key, source_id) WHERE type = 'testing_match' AND source_id IS NOT NULL;
