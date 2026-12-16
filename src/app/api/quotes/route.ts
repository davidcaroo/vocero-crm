import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { cotizacionInputSchema } from "@/lib/cotizador/calcular";
import { getContactById } from "@/server/contacts";
import { cotizadorEnabled } from "@/server/cotizador/flag";
import { crearCotizacion, listarCotizaciones } from "@/server/cotizador/store";

export const dynamic = "force-dynamic";

const crearSchema = z.object({
  input: cotizacionInputSchema,
  contactId: z.string().min(1).nullable().optional(),
});

/** 905 — historial de cotizaciones (de un contacto con `?contactId=`). */
export const GET = withAuth(async (session, req: Request) => {
  if (!cotizadorEnabled()) return apiError(404, "not_found", "No encontrado");
  const contactId = new URL(req.url).searchParams.get("contactId");
  const rows = await listarCotizaciones(session.organizationId, contactId);
  return Response.json({
    quotes: rows.map((q) => ({ id: q.id, numero: q.numero, totalMes: q.totalMes, createdAt: q.createdAt })),
  });
});

/** 905 — guarda una cotización; los totales los recalcula el servidor. */
export const POST = withAuth(async (session, req: Request) => {
  if (!cotizadorEnabled()) return apiError(404, "not_found", "No encontrado");
  const body = await parseBody(req, crearSchema);
  if (!body.ok) return body.response;
  const contactId = body.data.contactId ?? null;
  if (contactId && !(await getContactById(session.organizationId, contactId))) {
    return apiError(404, "not_found", "Contacto no encontrado");
  }
  const q = await crearCotizacion(session.organizationId, session.userId, body.data.input, contactId);
  return Response.json({ quote: { id: q.id, numero: q.numero, totalMes: q.totalMes } }, { status: 201 });
});
