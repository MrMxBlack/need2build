CREATE TABLE need_search_terms (
  need_id INTEGER NOT NULL,
  term TEXT NOT NULL,
  stem TEXT NOT NULL,
  term_length INTEGER NOT NULL,
  search_weight INTEGER NOT NULL,
  similar_weight REAL NOT NULL,
  PRIMARY KEY (need_id, term)
);
--> statement-breakpoint
CREATE INDEX need_search_terms_stem_idx ON need_search_terms (stem, need_id);
--> statement-breakpoint
CREATE INDEX need_search_terms_term_idx ON need_search_terms (term, need_id);
--> statement-breakpoint
CREATE INDEX need_search_terms_length_idx ON need_search_terms (term_length, term);
--> statement-breakpoint
CREATE TABLE need_search_index_state (
  need_id INTEGER PRIMARY KEY,
  indexed_updated_at INTEGER NOT NULL,
  similar_norm_sq REAL NOT NULL
);
--> statement-breakpoint
CREATE INDEX proposals_visible_id_idx ON proposals (hidden, id);
--> statement-breakpoint
CREATE INDEX feedback_author_created_idx ON feedback (author_key, created_at);
--> statement-breakpoint
CREATE INDEX reports_reporter_created_idx ON reports (reporter_key, created_at);
--> statement-breakpoint
CREATE INDEX supports_user_created_idx ON supports (user_key, created_at);
--> statement-breakpoint
CREATE INDEX profiles_directory_cursor_idx ON profiles (open_to_build, open_to_test, display_name, public_id);
--> statement-breakpoint
CREATE INDEX suspensions_created_key_idx ON suspensions (created_at, identity_key);
--> statement-breakpoint
CREATE INDEX needs_hidden_id_idx ON needs (hidden, id);
--> statement-breakpoint
CREATE INDEX proposals_hidden_id_idx ON proposals (hidden, id);
