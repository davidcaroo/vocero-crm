CREATE TABLE "audit_event" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"seq" integer NOT NULL,
	"occurred_at" timestamp NOT NULL,
	"actor_type" text NOT NULL,
	"actor_user_id" text,
	"actor_label" text NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"entity_label" text,
	"contact_id" text,
	"before" jsonb,
	"after" jsonb,
	"reason" text,
	"origin" text NOT NULL,
	"ip" text,
	"user_agent" text,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "audit_org_seq_uq" ON "audit_event" USING btree ("organization_id","seq");--> statement-breakpoint
CREATE INDEX "audit_org_time_idx" ON "audit_event" USING btree ("organization_id","occurred_at");--> statement-breakpoint
CREATE INDEX "audit_org_contact_idx" ON "audit_event" USING btree ("organization_id","contact_id");
--> statement-breakpoint
-- 900: la bitácora solo admite agregar. Ni la app ni un SQL directo pueden
-- editar, borrar o vaciar registros (la cadena de hash delata el resto).
CREATE OR REPLACE FUNCTION audit_event_inmutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_event es inmutable: no se permite %', TG_OP;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_event_no_update_delete BEFORE UPDATE OR DELETE ON "audit_event"
  FOR EACH ROW EXECUTE FUNCTION audit_event_inmutable();
--> statement-breakpoint
CREATE TRIGGER audit_event_no_truncate BEFORE TRUNCATE ON "audit_event"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_event_inmutable();