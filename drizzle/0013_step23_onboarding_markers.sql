ALTER TABLE profiles ADD COLUMN profile_set_at INTEGER;
--> statement-breakpoint
ALTER TABLE profiles ADD COLUMN availability_chosen_at INTEGER;
--> statement-breakpoint
UPDATE profiles SET profile_set_at = created_at WHERE bio <> '';
--> statement-breakpoint
UPDATE profiles SET availability_chosen_at = updated_at WHERE open_to_build = 1 OR open_to_test = 1 OR directory_categories <> '[]' OR skills_text <> '' OR availability_note <> '';
