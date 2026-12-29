ALTER TABLE needs ADD COLUMN edited_at INTEGER;
--> statement-breakpoint
ALTER TABLE needs ADD COLUMN withdrawn_at INTEGER;
--> statement-breakpoint
ALTER TABLE comments ADD COLUMN edited_at INTEGER;
--> statement-breakpoint
ALTER TABLE comments ADD COLUMN deleted_at INTEGER;
--> statement-breakpoint
ALTER TABLE proposals ADD COLUMN edited_at INTEGER;
--> statement-breakpoint
CREATE INDEX needs_withdrawn_idx ON needs (withdrawn_at, hidden, id);
