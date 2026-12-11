import { apiError, withAuth } from "@/lib/api";
import { getTranscriptByMessage, grabacionEnabled } from "@/server/calls/recording";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ messageId: string }> };

/** 904 — Transcripción y resumen de la llamada detrás de un renglón del chat. */
export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  if (!grabacionEnabled()) return apiError(404, "not_found", "No encontrado");
  const { messageId } = await ctx.params;
  const dto = await getTranscriptByMessage(session.organizationId, messageId, session.role === "owner");
  if (!dto) return apiError(404, "not_found", "No encontrado");
  return Response.json(dto);
});
