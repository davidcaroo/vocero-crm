import { withAuth } from "@/lib/api";
import { canSeeAudit } from "@/server/audit/flag";
import { auditFailures, recordAudit } from "@/server/audit/record";
import {
  auditActors,
  auditCsv,
  hasAudit,
  listAudit,
  verifyAudit,
  type AuditFilters,
} from "@/server/audit/query";

export const dynamic = "force-dynamic";

/**
 * 900 — Auditoría. Solo el dueño, y solo con la bandera encendida: para
 * cualquier otro la ruta no existe (404, no 403: no hay nada que revelar).
 *   GET              → página de eventos (filtros en la query)
 *   GET ?verify=1    → recalcula la cadena de hash
 *   GET ?format=csv  → exportación completa con los filtros
 */
export const GET = withAuth(async (session, req: Request) => {
  if (!canSeeAudit(session.role)) return new Response(null, { status: 404 });

  const q = new URL(req.url).searchParams;
  const filters: AuditFilters = {
    from: q.get("from") ?? undefined,
    to: q.get("to") ?? undefined,
    actorType: q.get("actorType") ?? undefined,
    actor: q.get("actor") ?? undefined,
    action: q.get("action") ?? undefined,
    contactId: q.get("contactId") ?? undefined,
    beforeSeq: Number(q.get("beforeSeq")) || undefined,
  };

  if (q.get("verify") === "1") {
    return Response.json({ result: await verifyAudit(session.organizationId), failures: auditFailures });
  }

  if (q.get("format") === "csv") {
    const csv = await auditCsv(session.organizationId, filters);
    // Exportar la evidencia también es una acción que queda registrada.
    await recordAudit({
      organizationId: session.organizationId,
      action: "auditoria.exportada",
      entityType: "auditoria",
      entityLabel: null,
      contactId: null,
      after: filters,
    });
    const day = new Date().toISOString().slice(0, 10);
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="auditoria-${day}.csv"`,
      },
    });
  }

  // Primera vez: el primer registro siembra el historial de etapas previo.
  if (!(await hasAudit(session.organizationId))) {
    await recordAudit({
      organizationId: session.organizationId,
      action: "auditoria.activada",
      entityType: "auditoria",
      entityLabel: null,
      contactId: null,
    });
  }

  const [page, actors] = await Promise.all([
    listAudit(session.organizationId, filters),
    filters.beforeSeq ? Promise.resolve(null) : auditActors(session.organizationId),
  ]);
  return Response.json({ ...page, actors, failures: auditFailures });
});
