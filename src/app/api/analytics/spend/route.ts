import { apiError, withAuth } from "@/lib/api";
import { PeriodError, periodFromRequest } from "@/server/analytics/period";
import { calidadEnabled, canSeeSpend } from "@/server/analytics/calidad-flag";
import { spendBlock } from "@/server/analytics/spend";

export const dynamic = "force-dynamic";

/** 901 — Inversión publicitaria y costo por resultado. Solo el dueño. */
export const GET = withAuth(async (session, req: Request) => {
  if (!calidadEnabled() || !canSeeSpend(session.role)) return new Response(null, { status: 404 });
  try {
    const period = await periodFromRequest(session.organizationId, new URL(req.url));
    return Response.json(await spendBlock(session.organizationId, period));
  } catch (err) {
    if (err instanceof PeriodError) {
      return apiError(422, "invalid_period", err.message);
    }
    throw err;
  }
});