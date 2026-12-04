import { withAuth } from "@/lib/api";
import { calidadEnabled, canSeeSpend } from "@/server/analytics/calidad-flag";
import { informeSemanal } from "@/server/analytics/informe";

export const dynamic = "force-dynamic";

/**
 * 902 — Datos del informe semanal para gerencia, con la bandera
 * RESULTADOS_CALIDAD. Todo el equipo lo puede descargar; la inversión en Meta
 * solo viaja para el dueño.
 *   GET ?semana=YYYY-MM-DD  (lunes; sin él, la última semana completa)
 */
export const GET = withAuth(async (session, req: Request) => {
  if (!calidadEnabled()) return new Response(null, { status: 404 });
  const semana = new URL(req.url).searchParams.get("semana") ?? undefined;
  return Response.json(
    await informeSemanal(session.organizationId, semana ? { from: semana } : undefined, new Date(), {
      conDinero: canSeeSpend(session.role),
    })
  );
});
