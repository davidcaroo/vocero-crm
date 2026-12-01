CREATE TABLE "ad_spend_daily" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"day" text NOT NULL,
	"campaign_id" text NOT NULL,
	"campaign_name" text,
	"objective" text,
	"ad_id" text NOT NULL,
	"ad_name" text,
	"spend_cents" integer NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"currency" text,
	"synced_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "capi_settings" ADD COLUMN "ad_account_id" text;--> statement-breakpoint
ALTER TABLE "capi_settings" ADD COLUMN "spend_synced_at" timestamp;--> statement-breakpoint
ALTER TABLE "capi_settings" ADD COLUMN "spend_error" text;--> statement-breakpoint
ALTER TABLE "ad_spend_daily" ADD CONSTRAINT "ad_spend_daily_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ad_spend_org_day_ad_uq" ON "ad_spend_daily" USING btree ("organization_id","day","ad_id");--> statement-breakpoint
CREATE INDEX "ad_spend_org_day_idx" ON "ad_spend_daily" USING btree ("organization_id","day");