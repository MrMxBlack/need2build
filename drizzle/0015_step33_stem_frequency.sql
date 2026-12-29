CREATE TABLE IF NOT EXISTS need_search_stem_df (
  stem TEXT PRIMARY KEY,
  doc_count INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
INSERT OR IGNORE INTO need_search_stem_df (stem, doc_count)
SELECT stem, count(DISTINCT need_id) FROM need_search_terms WHERE similar_weight > 0 GROUP BY stem;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS follows_created_need_idx ON follows (created_at, need_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS feedback_created_request_idx ON feedback (created_at, testing_request_id);
