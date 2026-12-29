CREATE INDEX notifications_recipient_created_idx ON notifications (recipient_key, created_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX notifications_recipient_unread_created_idx ON notifications (recipient_key, read_at, created_at DESC, id DESC);
