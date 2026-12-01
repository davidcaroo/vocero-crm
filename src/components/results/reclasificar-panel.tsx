"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Item = {
  eventId: string;
  contactId: string;
  name: string;
  note: string;
  fromLabel: string;
  toLabel: string;
};

/**
 * 901 — Perdidos antiguos marcados «Otro» cuya nota dice el motivo real.
 * Solo el dueño lo ve. Se revisa la propuesta, se desmarca lo que no convenza
 * y se aplica; cada cambio queda en la Auditoría.
 */
export function ReclasificarPanel({ onApplied }: { onApplied: () => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [hecho, setHecho] = useState<number | null>(null);

  async function cargar() {
    const res = await fetch("/api/pipeline/reclasificar").catch(() => null);
    if (!res?.ok) return setItems([]);
    const d = (await res.json()) as { items: Item[] };
    setItems(d.items);
    setMarcados(new Set(d.items.map((i) => i.eventId)));
  }

  useEffect(() => {
    void cargar();
  }, []);

  async function aplicar() {
    setBusy(true);
    const res = await fetch("/api/pipeline/reclasificar", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ eventIds: [...marcados] }),
    }).catch(() => null);
    setBusy(false);
    const d = (await res?.json().catch(() => null)) as { aplicados?: number } | null;
    setHecho(d?.aplicados ?? 0);
    setAbierto(false);
    await cargar();
    onApplied();
  }

  if (hecho !== null && (!items || items.length === 0)) {
    return <p className="text-sm text-success-text">Listo: {hecho} motivo(s) reclasificados.</p>;
  }
  if (!items || items.length === 0) return null;

  const toggle = (id: string) =>
    setMarcados((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="rounded-md border border-warning-soft bg-warning-tint px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-warning-text">
          {items.length} perdidos tienen un motivo vago («Otro») pero su nota dice el real. Revísalos
          para que estas cifras cuadren.
        </p>
        <Button size="sm" variant="outline" onClick={() => setAbierto((v) => !v)}>
          {abierto ? "Cerrar" : "Revisar"}
        </Button>
      </div>

      {abierto && (
        <div className="mt-3 space-y-3">
          <ul className="max-h-96 divide-y overflow-y-auto rounded-md border bg-card">
            {items.map((i) => (
              <li key={i.eventId} className="flex items-start gap-2 px-3 py-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={marcados.has(i.eventId)}
                  onChange={() => toggle(i.eventId)}
                  aria-label={`Reclasificar a ${i.name}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{i.name}</p>
                  <p className="break-words text-xs text-text-3">«{i.note}»</p>
                </div>
                <p className="shrink-0 text-right text-xs">
                  <span className="text-text-3 line-through">{i.fromLabel}</span>
                  <span className="block font-medium text-foreground">{i.toLabel}</span>
                </p>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => void aplicar()} disabled={busy || marcados.size === 0}>
              {busy ? "Aplicando…" : `Reclasificar ${marcados.size}`}
            </Button>
            <span className="text-xs text-text-3">Cada cambio queda en la Auditoría.</span>
          </div>
        </div>
      )}
    </div>
  );
}
