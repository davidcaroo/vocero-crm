import { withAuth } from "@/lib/api";
import { calidadEnabled } from "@/server/analytics/calidad-flag";
import { informeSemanal } from "@/server/analytics/informe";

export const dynamic = "force-dynamic";

/**
 * 902 — Datos del informe semanal para gerencia. Solo el dueño y con la
 * bandera RESULTADOS_CALIDAD; para cualquier otro, no existe (404).
 *   GET ?semana=YYYY-MM-DD  (lunes; sin él, la última semana completa)
 */
export const GET = withAuth(async (session, req: Request) => {
  if (!calidadEnabled() || session.role !== "owner") return new Response(null, { status: 404 });
  const semana = new URL(req.url).searchParams.get("semana") ?? undefined;
  return Response.json(await informeSemanal(session.organizationId, semana ? { from: semana } : undefined));
});
