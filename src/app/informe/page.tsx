import { notFound, redirect } from "next/navigation";
import { getSessionOrNull } from "@/lib/auth/session";
import { calidadEnabled } from "@/server/analytics/calidad-flag";
import { InformeClient } from "@/components/results/informe-client";

export const dynamic = "force-dynamic";

/**
 * 902 — Informe comercial digital (PDF). Fuera del layout de la app a
 * propósito: el PDF no lleva menú lateral. Solo el dueño, con la bandera.
 */
export default async function InformePage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  if (!calidadEnabled() || session.role !== "owner") notFound();
  return <InformeClient />;
}
