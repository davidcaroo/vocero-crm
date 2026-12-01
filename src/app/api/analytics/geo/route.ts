import { apiError, withAuth } from "@/lib/api";
import { PeriodError, periodFromRequest } from "@/server/analytics/period";
import { calidadEnabled } from "@/server/analytics/calidad-flag";
import { geoBlock } from "@/server/analytics/geo";

export const dynamic = "force-dynamic";

/** 901 — De dónde escriben y qué mueven, según la ficha del agente. */
export const GET = withAuth(async (session, req: Request) => {
  if (!calidadEnabled()) return new Response(null, { status: 404 });
  try {
    const period = await periodFromRequest(session.organizationId, new URL(req.url));
    return Response.json(await geoBlock(session.organizationId, period));
  } catch (err) {
    if (err instanceof PeriodError) {
      return apiError(422, "invalid_period", err.message);
    }
    throw err;
  }
});