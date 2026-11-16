CREATE TABLE "documents" (
	"id" text PRIMARY KEY NOT NULL,
	"portfolio_id" text NOT NULL,
	"name" text NOT NULL,
	"extension" text NOT NULL,
	"size_bytes" bigint,
	"uploaded_at" timestamp with time zone,
	"url" text,
	"source" text NOT NULL,
	"client_id" text,
	"status" text DEFAULT 'listed' NOT NULL,
	"pages" integer,
	"error" text,
	"listed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "documents_portfolio_idx" ON "documents" USING btree ("portfolio_id");