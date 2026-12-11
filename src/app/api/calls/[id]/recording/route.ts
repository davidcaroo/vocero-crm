import { apiError, withAuth } from "@/lib/api";
import { grabacionEnabled, readRecording, RecordingError, saveRecording } from "@/server/calls/recording";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const STATUS: Record<RecordingError["code"], number> = { not_found: 404, forbidden: 403, duplicate: 409, invalid: 422 };

/** 904 — El navegador del asesor sube la grabación al colgar (multipart `file`). */
export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  if (!grabacionEnabled()) return apiError(404, "not_found", "No encontrado");
  const { id } = await ctx.params;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return apiError(422, "invalid", "Falta el archivo (campo `file`)");
  try {
    await saveRecording({
      organizationId: session.organizationId,
      userId: session.userId,
      callId: id,
      data: Buffer.from(await file.arrayBuffer()),
      mime: file.type,
    });
    return Response.json({ ok: true }, { status: 202 });
  } catch (err) {
    if (err instanceof RecordingError) return apiError(STATUS[err.code], err.code, err.message);
    throw err;
  }
});

/** Solo el dueño escucha el audio. */
export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  if (!grabacionEnabled() || session.role !== "owner") return apiError(404, "not_found", "No encontrado");
  const { id } = await ctx.params;
  const rec = await readRecording(session.organizationId, id);
  if (!rec) return apiError(404, "not_found", "Grabación no disponible");
  return new Response(new Uint8Array(rec.data), {
    headers: { "content-type": rec.mime, "cache-control": "private, no-store" },
  });
});
