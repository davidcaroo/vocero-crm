import { apiError, withAuth } from "@/lib/api";
import { recordAudit } from "@/server/audit/record";
import { llamadasEnabled } from "@/server/calls/flag";
import { terminateCall } from "@/server/calls/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const POST = withAuth(async (session, _req: Request, ctx: Params) => {
  if (!llamadasEnabled()) return apiError(404, "not_found", "No encontrado");
  const { id } = await ctx.params;
  const call = await terminateCall(session.organizationId, session.userId, id);
  if (!call) return apiError(404, "not_found", "Llamada no encontrada");
  await recordAudit({
    organizationId: session.organizationId,
    action: "llamada.colgada",
    entityType: "call",
    entityId: id,
    after: { outcome: call.outcome, durationSec: call.durationSec },
  });
  return Response.json(call);
});
