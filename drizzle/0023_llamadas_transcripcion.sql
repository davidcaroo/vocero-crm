ALTER TABLE "wa_call" ADD COLUMN IF NOT EXISTS "recording_path" text;--> statement-breakpoint
ALTER TABLE "wa_call" ADD COLUMN IF NOT EXISTS "recording_mime" text;--> statement-breakpoint
ALTER TABLE "wa_call" ADD COLUMN IF NOT EXISTS "recording_deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "wa_call" ADD COLUMN IF NOT EXISTS "transcript_status" text;--> statement-breakpoint
ALTER TABLE "wa_call" ADD COLUMN IF NOT EXISTS "transcript" text;--> statement-breakpoint
ALTER TABLE "wa_call" ADD COLUMN IF NOT EXISTS "summary" jsonb;--> statement-breakpoint
ALTER TABLE "wa_call" ADD COLUMN IF NOT EXISTS "summary_message_id" text;