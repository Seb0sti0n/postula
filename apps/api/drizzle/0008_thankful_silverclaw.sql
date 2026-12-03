CREATE TABLE "entity_histories" (
	"entity_code" text PRIMARY KEY NOT NULL,
	"summary" jsonb,
	"fetched_at" timestamp with time zone,
	"failed_at" timestamp with time zone
);
