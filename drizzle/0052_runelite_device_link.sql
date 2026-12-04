CREATE TABLE "bingoscape-next_device_authorizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_code_hash" varchar(64) NOT NULL,
	"user_code" varchar(16) NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"interval_seconds" integer DEFAULT 5 NOT NULL,
	"last_polled_at" timestamp with time zone,
	"device_name" varchar(100),
	"requested_rsn" varchar(12),
	"requested_account_hash" varchar(32),
	"plugin_version" varchar(32),
	"user_id" uuid,
	"device_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bingoscape-next_device_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" uuid NOT NULL,
	"kind" varchar(16) NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bingoscape-next_plugin_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"rsn" varchar(12),
	"account_hash" varchar(32),
	"scopes" text[] DEFAULT ARRAY['read','submit']::text[] NOT NULL,
	"last_plugin_version" varchar(32),
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" varchar(32)
);
--> statement-breakpoint
ALTER TABLE "bingoscape-next_device_authorizations" ADD CONSTRAINT "bingoscape-next_device_authorizations_user_id_bingoscape-next_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."bingoscape-next_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bingoscape-next_device_authorizations" ADD CONSTRAINT "bingoscape-next_device_authorizations_device_id_bingoscape-next_plugin_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."bingoscape-next_plugin_devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bingoscape-next_device_tokens" ADD CONSTRAINT "bingoscape-next_device_tokens_device_id_bingoscape-next_plugin_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."bingoscape-next_plugin_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bingoscape-next_plugin_devices" ADD CONSTRAINT "bingoscape-next_plugin_devices_user_id_bingoscape-next_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."bingoscape-next_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "device_authorizations_device_code_unique" ON "bingoscape-next_device_authorizations" USING btree ("device_code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "device_authorizations_user_code_unique" ON "bingoscape-next_device_authorizations" USING btree ("user_code");--> statement-breakpoint
CREATE UNIQUE INDEX "device_tokens_token_hash_unique" ON "bingoscape-next_device_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "device_tokens_device_idx" ON "bingoscape-next_device_tokens" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "plugin_devices_user_idx" ON "bingoscape-next_plugin_devices" USING btree ("user_id");