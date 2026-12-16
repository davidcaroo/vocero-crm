import { notFound, redirect } from "next/navigation";
import { getSessionOrNull } from "@/lib/auth/session";
import { getContactById } from "@/server/contacts";
import { cotizadorEnabled } from "@/server/cotizador/flag";
import { listarCotizaciones } from "@/server/cotizador/store";
import { CotizadorClient } from "@/components/cotizador/cotizador-client";

export const dynamic = "force-dynamic";

type Params = { contactId?: string; conversationId?: string };

/** 905 — Cotizador Logincargo. `?contactId=&conversationId=` llega desde la ficha. */
export default async function CotizadorPage({ searchParams }: { searchParams: Promise<Params> }) {
  if (!cotizadorEnabled()) notFound();
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  const { contactId, conversationId } = await searchParams;
  const contact = contactId ? await getContactById(session.organizationId, contactId) : null;
  const recientes = await listarCotizaciones(session.organizationId);
  return (
    <CotizadorClient
      contact={contact ? { id: contact.id, name: contact.name } : null}
      conversationId={contact ? (conversationId ?? null) : null}
      recientes={recientes.slice(0, 15).map((q) => ({
        id: q.id,
        numero: q.numero,
        totalMes: q.totalMes,
        createdAt: q.createdAt.toISOString(),
      }))}
    />
  );
}
