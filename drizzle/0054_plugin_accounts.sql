CREATE TABLE "bingoscape-next_plugin_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"account_hash" varchar(32) NOT NULL,
	"last_rsn" varchar(12),
	"linked_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bingoscape-next_submissions" ADD COLUMN "account_link_status" varchar(16);--> statement-breakpoint
ALTER TABLE "bingoscape-next_plugin_accounts" ADD CONSTRAINT "bingoscape-next_plugin_accounts_user_id_bingoscape-next_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."bingoscape-next_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_accounts_user_hash_unique" ON "bingoscape-next_plugin_accounts" USING btree ("user_id","account_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_accounts_linked_hash_unique" ON "bingoscape-next_plugin_accounts" USING btree ("account_hash") WHERE "bingoscape-next_plugin_accounts"."linked_at" is not null;