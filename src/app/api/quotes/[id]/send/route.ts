import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { textoWhatsApp, type CotizacionInput, type CotizacionResultado } from "@/lib/cotizador/calcular";
import { cotizadorEnabled } from "@/server/cotizador/flag";
import { obtenerCotizacion } from "@/server/cotizador/store";
import { pausarIaTrasEnvioDeLaBandeja } from "@/server/inbox/pausa-manual";
import { SendError, sendText } from "@/server/inbox/send";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const sendSchema = z.object({ conversationId: z.string().min(1) });

const SEND_ERROR_STATUS: Record<SendError["code"], number> = {
  sandbox_violation: 403,
  not_connected: 409,
  reconnect_required: 409,
  window_closed: 409,
  meta_error: 422,
  meta_unavailable: 503,
  upload_failed: 502,
  reply_unavailable: 422,
};

/** 905 — manda el resumen de la cotización como texto a la conversación. */
export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  if (!cotizadorEnabled()) return apiError(404, "not_found", "No encontrado");
  const { id } = await ctx.params;
  const body = await parseBody(req, sendSchema);
  if (!body.ok) return body.response;
  const row = await obtenerCotizacion(session.organizationId, id);
  if (!row) return apiError(404, "not_found", "Cotización no encontrada");

  const text = textoWhatsApp(
    row.quote.resultado as CotizacionResultado,
    row.quote.input as CotizacionInput,
    row.quote.numero,
    row.contactName
  );
  try {
    // prepareSend valida que la conversación sea de esta organización.
    const messageId = await sendText({ conversationId: body.data.conversationId, organizationId: session.organizationId, text });
    // 068: la manda una persona: la IA se hace a un lado.
    await pausarIaTrasEnvioDeLaBandeja(session.organizationId, body.data.conversationId);
    return Response.json({ messageId });
  } catch (err) {
    if (err instanceof SendError) return apiError(SEND_ERROR_STATUS[err.code], err.code, err.message);
    throw err;
  }
});
