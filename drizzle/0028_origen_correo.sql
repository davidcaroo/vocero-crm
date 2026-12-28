CREATE TABLE "email_touch" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"campaign" text NOT NULL,
	"first_contact" boolean NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "email_touch" ADD CONSTRAINT "email_touch_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_touch" ADD CONSTRAINT "email_touch_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "email_touch_org_contact_campaign_uq" ON "email_touch" USING btree ("organization_id","contact_id","campaign");--> statement-breakpoint
-- 906: los chats que ya existían, con la misma regla que `campanaDeCorreo`
-- (src/server/attribution/correo.ts). Sin códigos «Ref:»: aún no se usaban.
INSERT INTO "email_touch" ("id", "organization_id", "contact_id", "campaign", "first_contact", "created_at")
SELECT 'eml_' || substr(md5(t."message_id"), 1, 20), t."organization_id", t."contact_id", t."campaign",
  NOT EXISTS (
    SELECT 1 FROM "message" previo
    WHERE previo."organization_id" = t."organization_id"
      AND previo."conversation_id" = t."conversation_id"
      AND previo."direction" = 'in'
      AND coalesce(previo."wa_timestamp", previo."created_at") < t."at"
  ),
  t."at"
FROM (
  SELECT m."id" AS "message_id", m."organization_id", c."contact_id", m."conversation_id",
    coalesce(m."wa_timestamp", m."created_at") AS "at",
    CASE substring(translate(lower(m."text"), 'áéíóú', 'aeiou') from '\mvi su correo desde ([a-z]+)\M')
      WHEN 'barranquilla' THEN 'Barranquilla'
      WHEN 'bogota' THEN 'Bogotá'
      WHEN 'cali' THEN 'Cali'
      WHEN 'medellin' THEN 'Medellín'
      ELSE 'General'
    END AS "campaign"
  FROM "message" m
  JOIN "conversation" c ON c."id" = m."conversation_id" AND c."organization_id" = m."organization_id"
  WHERE m."direction" = 'in' AND c."is_test" = false AND lower(m."text") ~ '\mvi su correo\M'
) t
ORDER BY t."at", t."message_id"
ON CONFLICT ("organization_id", "contact_id", "campaign") DO NOTHING;
