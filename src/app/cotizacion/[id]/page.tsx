import { notFound, redirect } from "next/navigation";
import { getSessionOrNull } from "@/lib/auth/session";
import type { CotizacionInput, CotizacionResultado } from "@/lib/cotizador/calcular";
import { getBranding } from "@/server/branding";
import { cotizadorEnabled } from "@/server/cotizador/flag";
import { obtenerCotizacion, puedeBorrarCotizacion } from "@/server/cotizador/store";
import { PropuestaClient } from "@/components/cotizador/propuesta-client";

export const dynamic = "force-dynamic";

/**
 * 905 — Propuesta imprimible. Fuera del layout de la app (como el informe
 * 902): el PDF no lleva menú lateral.
 */
export default async function PropuestaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ conversationId?: string }>;
}) {
  if (!cotizadorEnabled()) notFound();
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  const { id } = await params;
  const row = await obtenerCotizacion(session.organizationId, id);
  if (!row) notFound();
  const branding = await getBranding(session.organizationId);
  const { conversationId } = await searchParams;
  return (
    <PropuestaClient
      id={row.quote.id}
      numero={row.quote.numero}
      fecha={row.quote.createdAt.toISOString()}
      empresa={branding.name}
      cliente={row.contactName}
      contactId={row.quote.contactId}
      conversationId={conversationId ?? null}
      puedeBorrar={puedeBorrarCotizacion(session.role)}
      input={row.quote.input as CotizacionInput}
      r={row.quote.resultado as CotizacionResultado}
    />
  );
}
