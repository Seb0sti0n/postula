CREATE TABLE "processes" (
	"id" text PRIMARY KEY NOT NULL,
	"portfolio_id" text,
	"content_key" text NOT NULL,
	"entity" text NOT NULL,
	"department" text,
	"city" text,
	"reference" text,
	"description" text NOT NULL,
	"modality" text NOT NULL,
	"base_price_cop" bigint,
	"offer_deadline" timestamp with time zone NOT NULL,
	"secop_url" text,
	"unspsc_code" text,
	"is_open" boolean DEFAULT true NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"embedding" vector(1024),
	"embedded_hash" text
);
--> statement-breakpoint
CREATE INDEX "processes_content_key_idx" ON "processes" USING btree ("content_key");