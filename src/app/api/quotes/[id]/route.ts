import { apiError, withAuth } from "@/lib/api";
import { cotizadorEnabled } from "@/server/cotizador/flag";
import { borrarCotizacion, puedeBorrarCotizacion } from "@/server/cotizador/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 905 — borra (lógicamente) una cotización. Solo dueño o admin; queda en la auditoría. */
export const DELETE = withAuth(async (session, _req: Request, ctx: Params) => {
  if (!cotizadorEnabled()) return apiError(404, "not_found", "No encontrado");
  if (!puedeBorrarCotizacion(session.role)) {
    return apiError(403, "forbidden", "Solo el dueño o un admin pueden borrar cotizaciones");
  }
  const { id } = await ctx.params;
  const ok = await borrarCotizacion(session.organizationId, id, session.userId);
  if (!ok) return apiError(404, "not_found", "Cotización no encontrada");
  return Response.json({ ok: true });
});
