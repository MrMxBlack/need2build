CREATE INDEX comments_trending_idx ON comments (created_at, need_id, author_key) WHERE hidden = 0 AND deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX proposals_trending_idx ON proposals (created_at, need_id, builder_key) WHERE hidden = 0;
--> statement-breakpoint
CREATE INDEX follows_trending_idx ON follows (created_at, need_id) WHERE active = 1;
--> statement-breakpoint
DROP INDEX need_search_terms_length_idx;
