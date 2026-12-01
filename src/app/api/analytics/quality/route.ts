import { apiError, withAuth } from "@/lib/api";
import { PeriodError, periodFromRequest } from "@/server/analytics/period";
import { calidadEnabled } from "@/server/analytics/calidad-flag";
import { qualityBlock } from "@/server/analytics/quality";

export const dynamic = "force-dynamic";

/** 901 — Calidad de los contactos del periodo. */
export const GET = withAuth(async (session, req: Request) => {
  if (!calidadEnabled()) return new Response(null, { status: 404 });
  try {
    const period = await periodFromRequest(session.organizationId, new URL(req.url));
    return Response.json(await qualityBlock(session.organizationId, period));
  } catch (err) {
    if (err instanceof PeriodError) {
      return apiError(422, "invalid_period", err.message);
    }
    throw err;
  }
});