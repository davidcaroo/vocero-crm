import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { atribucionDisabledResponse, atribucionEnabled } from "@/server/attribution/flag";
import { normalizeAdAccountId, syncAdSpend } from "@/server/attribution/ad-spend";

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

export const PUT = withAuth(async (session, req: Request) => {
  if (!atribucionEnabled()) return atribucionDisabledResponse();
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

export const POST = withAuth(async (session) => {
  if (!atribucionEnabled()) return atribucionDisabledResponse();
  const res = await syncAdSpend(session.organizationId, { full: true });
  return Response.json(res, { status: res.ok ? 200 : 409 });
});
