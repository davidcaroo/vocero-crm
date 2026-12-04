import { notFound, redirect } from "next/navigation";
import { getSessionOrNull } from "@/lib/auth/session";
import { calidadEnabled } from "@/server/analytics/calidad-flag";
import { InformeClient } from "@/components/results/informe-client";

export const dynamic = "force-dynamic";

/**
 * 902 — Informe comercial digital (PDF). Fuera del layout de la app a
 * propósito: el PDF no lleva menú lateral. Todo el equipo, con la bandera; la
 * inversión solo la recibe el dueño (lo decide la API).
 */
export default async function InformePage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  if (!calidadEnabled()) notFound();
  return <InformeClient />;
}
