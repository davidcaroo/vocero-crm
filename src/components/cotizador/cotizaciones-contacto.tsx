"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Calculator } from "lucide-react";
import { formatoCop } from "@/lib/cotizador/calcular";

type Item = { id: string; numero: string; totalMes: number; createdAt: string };

/**
 * 905 — Cotizaciones del contacto en la ficha. Sin la bandera la API da 404 y
 * el bloque no se pinta: así la ficha no necesita saber si el módulo existe.
 */
export function CotizacionesContacto({
  contactId,
  conversationId,
  refreshKey = 0,
}: {
  contactId: string;
  conversationId: string;
  refreshKey?: number;
}) {
  const [items, setItems] = useState<Item[] | null>(null);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/quotes?contactId=${encodeURIComponent(contactId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { quotes: Item[] } | null) => vivo && setItems(d ? d.quotes : null))
      .catch(() => vivo && setItems(null));
    return () => {
      vivo = false;
    };
  }, [contactId, refreshKey]);

  if (items === null) return null;
  const nueva = `/cotizador?contactId=${encodeURIComponent(contactId)}&conversationId=${encodeURIComponent(conversationId)}`;

  return (
    <section className="border-b p-4" data-testid="cotizaciones-contacto">
      <div className="mb-2 flex items-center justify-between">
        <p className="kicker">Cotizaciones</p>
        <Link href={nueva} className="flex items-center gap-1 text-[13px] font-semibold text-brand-text hover:underline">
          <Calculator className="h-3.5 w-3.5" /> Cotizar
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="text-[13px] text-text-2">Aún no hay cotizaciones.</p>
      ) : (
        <ul className="space-y-1">
          {items.map((q) => (
            <li key={q.id}>
              <Link
                href={`/cotizacion/${q.id}?conversationId=${encodeURIComponent(conversationId)}`}
                className="flex justify-between text-[13px] hover:underline"
              >
                <span>{q.numero}</span>
                <span className="text-text-2">{formatoCop(q.totalMes)}/mes</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
