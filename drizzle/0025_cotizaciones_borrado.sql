ALTER TABLE "quote" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN IF NOT EXISTS "deleted_by" text;