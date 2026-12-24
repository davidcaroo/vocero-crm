import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { atribucionDisabledResponse, atribucionEnabled } from "@/server/attribution/flag";
import { normalizeAdAccountId, syncAdSpend } from "@/server/attribution/ad-spend";
import { canSeeSpend } from "@/server/analytics/calidad-flag";

export const dynamic = "force-dynamic";

/**
 * 901 — Gasto publicitario en Ajustes → Anuncios.
 *
 *   PUT  { adAccountId } → guarda SOLO la cuenta (no toca dataset ni token:
 *        re-guardar la conexión sin token cambiaría el token por el de WhatsApp).
 *   POST              → «Probar lectura de gasto»: trae TODO el gasto con el
 *        token guardado, desde el servidor (el token nunca sale), y dice si hubo
 *        acceso o, en castellano, qué permiso falta.
 */

const putSchema = z.object({ adAccountId: z.string().trim().max(40).nullable() });

/** La cuenta publicitaria y su gasto son del dueño (901). */
const soloDueno = () => apiError(403, "solo_dueno", "Solo el dueño configura el gasto publicitario");

export const PUT = withConfigAuth(async (session, req: Request) => {
  if (!atribucionEnabled()) return atribucionDisabledResponse();
  if (!canSeeSpend(session.role)) return soloDueno();
  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;

  const adAccountId = body.data.adAccountId ? normalizeAdAccountId(body.data.adAccountId) : null;
  if (body.data.adAccountId && !adAccountId) {
    return apiError(422, "cuenta_invalida", "La cuenta publicitaria es un número (con o sin «act_»)");
  }
  const updated = await getDb()
    .update(schema.capiSettings)
    .set({ adAccountId, spendError: null, updatedAt: new Date() })
    .where(scoped(schema.capiSettings.organizationId, session.organizationId))
    .returning({ id: schema.capiSettings.id });
  if (!updated[0]) {
    return apiError(409, "sin_conexion", "Primero conecta el dataset de Meta (arriba)");
  }
  if (!adAccountId) return Response.json({ ok: true });
  // Guardar la cuenta ya prueba la lectura: el dueño ve el resultado de una vez.
  const res = await syncAdSpend(session.organizationId, { full: true });
  return Response.json(res);
});

export const POST = withConfigAuth(async (session) => {
  if (!atribucionEnabled()) return atribucionDisabledResponse();
  if (!canSeeSpend(session.role)) return soloDueno();
  const res = await syncAdSpend(session.organizationId, { full: true });
  return Response.json(res, { status: res.ok ? 200 : 409 });
});
