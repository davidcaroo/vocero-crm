import { apiError, withAuth } from "@/lib/api";
import { PeriodError, periodFromRequest } from "@/server/analytics/period";
import { calidadEnabled, canSeeSpend } from "@/server/analytics/calidad-flag";
import { qualityBlock } from "@/server/analytics/quality";

export const dynamic = "force-dynamic";

/** 901 — Calidad de los contactos del periodo. El gasto por anuncio, solo al dueño. */
export const GET = withAuth(async (session, req: Request) => {
  if (!calidadEnabled()) return new Response(null, { status: 404 });
  try {
    const period = await periodFromRequest(session.organizationId, new URL(req.url));
    const block = await qualityBlock(session.organizationId, period);
    if (!canSeeSpend(session.role)) {
      block.byAd = block.byAd.map((a) => ({ ...a, spendCents: null, costPerRealCents: null }));
    }
    return Response.json(block);
  } catch (err) {
    if (err instanceof PeriodError) {
      return apiError(422, "invalid_period", err.message);
    }
    throw err;
  }
});