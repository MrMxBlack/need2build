ALTER TABLE profiles ADD COLUMN open_to_build INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE profiles ADD COLUMN open_to_test INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE profiles ADD COLUMN directory_categories TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE profiles ADD COLUMN skills_text TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE profiles ADD COLUMN availability_note TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE INDEX profiles_directory_idx ON profiles (open_to_build, open_to_test, display_name);
