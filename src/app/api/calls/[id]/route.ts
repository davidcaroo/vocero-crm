import { apiError, withAuth } from "@/lib/api";
import { llamadasEnabled } from "@/server/calls/flag";
import { getCall } from "@/server/calls/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  if (!llamadasEnabled()) return apiError(404, "not_found", "No encontrado");
  const { id } = await ctx.params;
  const call = await getCall(session.organizationId, session.userId, id);
  if (!call) return apiError(404, "not_found", "Llamada no encontrada");
  return Response.json(call);
});
