ALTER TABLE "bingoscape-next_submissions" ADD COLUMN "plugin_account_hash" varchar(32);--> statement-breakpoint
ALTER TABLE "bingoscape-next_submissions" ADD COLUMN "client_event_id" varchar(64);--> statement-breakpoint
ALTER TABLE "bingoscape-next_submissions" ADD COLUMN "auto_match_reason" varchar(32);--> statement-breakpoint
CREATE UNIQUE INDEX "submission_client_event_unique" ON "bingoscape-next_submissions" USING btree ("submitted_by","client_event_id");