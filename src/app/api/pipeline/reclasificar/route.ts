import { sql } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb } from "@/lib/db";
import { propuestaDeMotivo } from "@/lib/reclasificar";
import { LOSS_REASON_LABEL, type LossReason } from "@/lib/types";
import { recordAudit } from "@/server/audit/record";
import { calidadEnabled } from "@/server/analytics/calidad-flag";

export const dynamic = "force-dynamic";

/**
 * 901 — Reclasificar perdidos antiguos: los marcados «Otro» (o un motivo
 * vago) cuya nota dice el motivo real. GET propone; POST aplica SOLO los que
 * el dueño dejó marcados, y cada cambio queda en la Auditoría a su nombre.
 * Se toca el motivo del ÚLTIMO paso a Perdido de cada lead que sigue perdido.
 */

type Item = {
  eventId: string;
  leadId: string;
  contactId: string;
  name: string;
  note: string;
  from: LossReason | null;
  to: LossReason;
  fromLabel: string;
  toLabel: string;
};

async function propuestas(organizationId: string): Promise<Item[]> {
  const rows = (await getDb().execute(sql`
    select distinct on (e.lead_id) e.id, e.lead_id, e.contact_id, e.loss_reason, e.loss_note,
      coalesce(nullif(c.name, ''), c.wa_identity) as name
    from lead_stage_event e
    join lead l on l.id = e.lead_id
    join pipeline_stage s on s.id = l.stage_id and s.kind = 'lost'
    join contact c on c.id = e.contact_id
    where e.organization_id = ${organizationId} and e.to_stage_kind = 'lost'
    order by e.lead_id, e.occurred_at desc`)) as unknown as {
    id: string;
    lead_id: string;
    contact_id: string;
    loss_reason: LossReason | null;
    loss_note: string | null;
    name: string | null;
  }[];

  const out: Item[] = [];
  for (const r of rows) {
    const to = propuestaDeMotivo(r.loss_reason, r.loss_note);
    if (!to) continue;
    out.push({
      eventId: r.id,
      leadId: r.lead_id,
      contactId: r.contact_id,
      name: r.name ?? "Sin nombre",
      note: r.loss_note ?? "",
      from: r.loss_reason,
      to,
      fromLabel: r.loss_reason ? LOSS_REASON_LABEL[r.loss_reason] : "Sin motivo",
      toLabel: LOSS_REASON_LABEL[to],
    });
  }
  return out.sort((a, b) => a.toLabel.localeCompare(b.toLabel) || a.name.localeCompare(b.name));
}

export const GET = withAuth(async (session) => {
  if (!calidadEnabled() || session.role !== "owner") return new Response(null, { status: 404 });
  return Response.json({ items: await propuestas(session.organizationId) });
});

const postSchema = z.object({ eventIds: z.array(z.string().min(1)).max(1000) });

export const POST = withAuth(async (session, req: Request) => {
  if (!calidadEnabled() || session.role !== "owner") return new Response(null, { status: 404 });
  const body = await parseBody(req, postSchema);
  if (!body.ok) return body.response;

  // Se recalcula en el servidor: aplica la propuesta vigente, no lo que diga el cliente.
  const elegidos = new Set(body.data.eventIds);
  const items = (await propuestas(session.organizationId)).filter((i) => elegidos.has(i.eventId));
  if (items.length === 0) return apiError(422, "nada", "No hay cambios que aplicar");

  const db = getDb();
  let aplicados = 0;
  for (const i of items) {
    const res = (await db.execute(sql`
      update lead_stage_event set loss_reason = ${i.to}
      where id = ${i.eventId} and organization_id = ${session.organizationId}
      returning id`)) as unknown as { id: string }[];
    if (!res[0]) continue;
    aplicados += 1;
    await recordAudit({
      organizationId: session.organizationId,
      action: "lead.motivo_reclasificado",
      entityType: "lead",
      entityId: i.leadId,
      before: { motivo: i.fromLabel },
      after: { motivo: i.toLabel },
      reason: i.note || null,
    });
  }
  return Response.json({ ok: true, aplicados });
});
