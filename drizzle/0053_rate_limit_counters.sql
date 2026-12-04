CREATE TABLE "bingoscape-next_rate_limit_counters" (
	"key" varchar(255) PRIMARY KEY NOT NULL,
	"window_start" bigint NOT NULL,
	"count" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
