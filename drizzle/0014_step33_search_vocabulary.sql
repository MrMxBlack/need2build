CREATE TABLE need_search_vocab (
  term TEXT PRIMARY KEY,
  stem TEXT NOT NULL,
  term_length INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX need_search_vocab_stem_idx ON need_search_vocab (stem, term);
--> statement-breakpoint
CREATE INDEX need_search_vocab_length_idx ON need_search_vocab (term_length, term);
--> statement-breakpoint
INSERT OR IGNORE INTO need_search_vocab (term, stem, term_length)
SELECT DISTINCT term, stem, term_length FROM need_search_terms;
--> statement-breakpoint
CREATE INDEX follows_created_need_idx ON follows (created_at, need_id);
--> statement-breakpoint
CREATE INDEX feedback_created_request_idx ON feedback (created_at, testing_request_id);
--> statement-breakpoint
CREATE TABLE need_search_stem_df (
  stem TEXT PRIMARY KEY,
  doc_count INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
INSERT OR IGNORE INTO need_search_stem_df (stem, doc_count)
SELECT stem, count(DISTINCT need_id) FROM need_search_terms WHERE similar_weight > 0 GROUP BY stem;
