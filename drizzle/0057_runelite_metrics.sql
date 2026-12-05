CREATE TABLE "bingoscape-next_runelite_usage_hourly" (
	"hour" timestamp with time zone NOT NULL,
	"user_id" uuid NOT NULL,
	"credential_kind" varchar(16) NOT NULL,
	"plugin_version" varchar(32) DEFAULT '' NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "runelite_usage_hourly_pk" PRIMARY KEY("hour","user_id","credential_kind","plugin_version")
);
--> statement-breakpoint
ALTER TABLE "bingoscape-next_submissions" ADD COLUMN "auto_approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bingoscape-next_runelite_usage_hourly" ADD CONSTRAINT "bingoscape-next_runelite_usage_hourly_user_id_bingoscape-next_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."bingoscape-next_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "runelite_usage_hourly_user_idx" ON "bingoscape-next_runelite_usage_hourly" USING btree ("user_id");