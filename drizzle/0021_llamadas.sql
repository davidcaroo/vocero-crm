CREATE TABLE "wa_call" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"user_id" text,
	"user_name" text,
	"wa_call_id" text,
	"direction" text NOT NULL,
	"status" text DEFAULT 'dialing' NOT NULL,
	"outcome" text,
	"sdp_answer" text,
	"error" text,
	"duration_sec" integer,
	"accepted_at" timestamp,
	"ended_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "wa_call_wa_call_id_unique" UNIQUE("wa_call_id")
);
--> statement-breakpoint
ALTER TABLE "wa_call" ADD CONSTRAINT "wa_call_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wa_call" ADD CONSTRAINT "wa_call_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wa_call_org_conv_idx" ON "wa_call" USING btree ("organization_id","conversation_id","created_at");