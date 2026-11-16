CREATE TABLE "document_listings" (
	"portfolio_id" text PRIMARY KEY NOT NULL,
	"listed_at" timestamp with time zone,
	"failed_at" timestamp with time zone
);
