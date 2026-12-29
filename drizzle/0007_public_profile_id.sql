ALTER TABLE profiles ADD COLUMN public_id TEXT;
--> statement-breakpoint
UPDATE profiles SET public_id = 'u' || lower(hex(randomblob(9))) WHERE public_id IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX profiles_public_id_unique ON profiles (public_id);
