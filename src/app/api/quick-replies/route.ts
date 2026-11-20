import { apiError, parseBody, withAuth } from "@/lib/api";
import {
  crearRespuesta,
  listarRespuestas,
  QuickReplyError,
  respuestaSchema,
} from "@/server/quick-replies";

export const dynamic = "force-dynamic";

/** 049 — Las respuestas rápidas de la organización: las usa todo el equipo. */
export const GET = withAuth(async (session) => {
  return Response.json({
    respuestas: await listarRespuestas(session.organizationId),
    // El menú vacío ofrece ir a Ajustes solo a quien puede crearlas.
    puedeEditar: true,
  });
});

/** Crear: solo quien configura. */
export const POST = withAuth(async (session, req: Request) => {
  const body = await parseBody(req, respuestaSchema);
  if (!body.ok) return body.response;
  try {
    const respuesta = await crearRespuesta(session.organizationId, body.data);
    return Response.json({ respuesta }, { status: 201 });
  } catch (err) {
    if (err instanceof QuickReplyError) return apiError(err.status, err.code, err.message);
    throw err;
  }
});
