import { apiError, parseBody, withAuth } from "@/lib/api";
import {
  borrarRespuesta,
  editarRespuesta,
  QuickReplyError,
  respuestaSchema,
} from "@/server/quick-replies";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 049 — Editar una respuesta rápida: solo quien configura. */
export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, respuestaSchema);
  if (!body.ok) return body.response;
  try {
    return Response.json({ respuesta: await editarRespuesta(session.organizationId, id, body.data) });
  } catch (err) {
    if (err instanceof QuickReplyError) return apiError(err.status, err.code, err.message);
    throw err;
  }
});

/** Borrar: solo quien configura. */
export const DELETE = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  try {
    await borrarRespuesta(session.organizationId, id);
    return new Response(null, { status: 204 });
  } catch (err) {
    if (err instanceof QuickReplyError) return apiError(err.status, err.code, err.message);
    throw err;
  }
});
