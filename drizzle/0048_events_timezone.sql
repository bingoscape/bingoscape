-- events.timezone was added to the schema (41c72df) without a migration. Existing
-- databases got it outside the migrations, so a database built only from the
-- migrations (staging, any new one) lacks it and every Event query fails with
-- "column events.timezone does not exist" (#270).
-- Idempotent: a no-op where the column already exists (production). Expand
-- only, compatible with the previous app version.
ALTER TABLE "bingoscape-next_events" ADD COLUMN IF NOT EXISTS "timezone" varchar(100) DEFAULT 'UTC' NOT NULL;
