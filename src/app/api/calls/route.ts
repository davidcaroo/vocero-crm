import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { recordAudit } from "@/server/audit/record";
import { llamadasEnabled } from "@/server/calls/flag";
import { CallError, startCall } from "@/server/calls/service";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  conversationId: z.string().min(1).max(64),
  /** Oferta SDP del navegador del asesor. */
  sdp: z.string().min(20).max(20_000),
});

const STATUS: Record<CallError["code"], number> = {
  disabled: 404,
  not_found: 404,
  sandbox: 403,
  no_recipient: 422,
  not_connected: 409,
  meta: 502,
};

export const POST = withAuth(async (session, req: Request) => {
  if (!llamadasEnabled()) return apiError(404, "not_found", "No encontrado");
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;
  try {
    const call = await startCall({
      organizationId: session.organizationId,
      userId: session.userId,
      conversationId: body.data.conversationId,
      sdp: body.data.sdp,
    });
    // Registro propio: el SDP (IPs del asesor) no va a la auditoría.
    await recordAudit({
      organizationId: session.organizationId,
      action: "llamada.iniciada",
      entityType: "conversation",
      entityId: body.data.conversationId,
      after: { callId: call.id },
    });
    return Response.json(call);
  } catch (err) {
    if (err instanceof CallError) return apiError(STATUS[err.code], err.code, err.message);
    throw err;
  }
});
