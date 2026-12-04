"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { formatSpend, type QualityBlockDto, type QualityGroup } from "@/lib/analytics-calidad";
import { cn } from "@/lib/utils";
import { Section, Subhead } from "./section";
import { ReclasificarPanel } from "./reclasificar-panel";

/**
 * 901 — Calidad de los contactos: de lo que entró, cuánto era cliente
 * potencial y cuánto ruido. Cada contacto cae en UNA categoría; la suma da el
 * total. El color acompaña, no informa: cada grupo lleva su nombre y número.
 */

const GROUP_BAR: Record<QualityGroup, string> = {
  real: "bg-brand",
  sin_respuesta: "bg-warning-text",
  ruido: "bg-danger-text",
  otro: "bg-text-3",
};

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : "—");

export function QualitySection({
  data,
  loading,
  error,
  owner = false,
  onChanged,
}: {
  data: QualityBlockDto | null;
  loading: boolean;
  error: string | null;
  /** Solo el dueño ve la reclasificación de perdidos antiguos. */
  owner?: boolean;
  onChanged?: () => void;
}) {
  const [abierta, setAbierta] = useState<string | null>(null);

  return (
    <Section
      id="calidad"
      title="Calidad de los contactos"
      hint="Contactos que entraron en el periodo, cada uno en una sola categoría."
      loading={loading}
      error={error}
      hasData={!!data}
      empty={data?.empty}
      emptyText="No entró ningún contacto en este periodo."
    >
      {data && (
        <div className="space-y-6">
          {owner && <ReclasificarPanel onApplied={() => onChanged?.()} />}
          <div>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {data.groups.map((g) => (
                <div key={g.key} className="min-w-0 rounded-md border bg-subtle px-3 py-2.5">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-text-2">
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", GROUP_BAR[g.key])} aria-hidden />
                    {g.label}
                  </p>
                  <p className="mt-0.5 text-xl font-semibold tabular-nums">
                    {g.count}
                    <span className="ml-1.5 text-xs font-normal text-text-3">{pct(g.count, data.total)}</span>
                  </p>
                </div>
              ))}
            </div>
            <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-subtle" aria-hidden>
              {data.groups.map((g) =>
                g.count > 0 ? (
                  <div key={g.key} className={GROUP_BAR[g.key]} style={{ width: `${(g.count / data.total) * 100}%` }} />
                ) : null
              )}
            </div>
            <p className="mt-1.5 text-xs text-text-3">
              {data.total} contactos · {data.fromAds} llegaron por anuncios
            </p>
          </div>

          <div>
            <Subhead>Por categoría</Subhead>
            <ul className="divide-y border-y text-sm">
              {data.categories
                .filter((c) => c.count > 0)
                .sort((a, b) => b.count - a.count)
                .map((c) => {
                  const open = abierta === c.key;
                  return (
                    <li key={c.key}>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setAbierta(open ? null : c.key)}
                        className="flex w-full items-center gap-2 py-2 text-left hover:bg-subtle"
                      >
                        <span className={cn("h-2 w-2 shrink-0 rounded-full", GROUP_BAR[c.group])} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{c.label}</span>
                        <span className="shrink-0 tabular-nums font-medium">{c.count}</span>
                        <span className="w-12 shrink-0 text-right text-xs tabular-nums text-text-3">
                          {pct(c.count, data.total)}
                        </span>
                        <span className="hidden w-28 shrink-0 text-right text-xs text-text-3 sm:inline">
                          {c.fromAds} de anuncios
                        </span>
                        <ChevronDown
                          className={cn("h-4 w-4 shrink-0 text-text-3 transition-transform", open && "rotate-180")}
                          aria-hidden
                        />
                      </button>
                      {open && (
                        <ul className="mb-2 ml-4 flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
                          {c.members.map((m) => (
                            <li key={m.contactId}>
                              <Link href={`/inbox?contact=${m.contactId}`} className="text-brand-text hover:underline">
                                {m.name}
                              </Link>
                            </li>
                          ))}
                          {c.count > c.members.length && (
                            <li className="text-text-3">y {c.count - c.members.length} más</li>
                          )}
                        </ul>
                      )}
                    </li>
                  );
                })}
            </ul>
            <p className="mt-1.5 text-[11px] text-text-3">
              «Preguntó y no volvió»: sigue abierto, no llegó a Interesado y lleva más de {data.abandonoDias} días sin escribir.
              Las demás salen del motivo con que se marcó Perdido, o de lo que anotó el agente.
            </p>
          </div>

          {data.byAd.length > 0 && (
            <div>
              <Subhead>Por anuncio</Subhead>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="border-b text-xs text-text-3">
                      <th scope="col" className="py-1.5 pr-2 text-left font-medium">Anuncio</th>
                      <Num>Contactos</Num>
                      <Num>Reales</Num>
                      <Num>Ruido</Num>
                      <Num>Sin respuesta</Num>
                      {owner && <Num>Gasto</Num>}
                      {owner && <Num>Costo por real</Num>}
                    </tr>
                  </thead>
                  <tbody>
                    {data.byAd.map((a) => (
                      <tr key={a.sourceId} className="border-b last:border-0">
                        <td className="max-w-[16rem] py-2 pr-2">
                          <span className="line-clamp-2">{a.headline ?? `Anuncio ${a.sourceId}`}</span>
                        </td>
                        <Td>{a.total}</Td>
                        <Td>{a.real}</Td>
                        <Td>
                          {a.ruido} <span className="text-xs text-text-3">({pct(a.ruido, a.total)})</span>
                        </Td>
                        <Td>{a.sinRespuesta}</Td>
                        {owner && <Td>{formatSpend(a.spendCents, null)}</Td>}
                        {owner && <Td>{formatSpend(a.costPerRealCents, null)}</Td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div>
            <Subhead>Ahora mismo, por etapa</Subhead>
            <ul className="space-y-1.5 text-sm">
              {data.byStage.map((s) => (
                <li key={s.stageId} className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate">{s.name}</span>
                  <span className="shrink-0 tabular-nums text-text-2">
                    {s.total}
                    {s.inactive > 0 && (
                      <span className="ml-2 text-xs text-warning-text">
                        {s.inactive} sin escribir hace más de {data.abandonoDias} días
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Section>
  );
}

function Num({ children }: { children: React.ReactNode }) {
  return (
    <th scope="col" className="px-2 py-1.5 text-right font-medium">
      {children}
    </th>
  );
}

function Td({ children }: { children: React.ReactNode }) {
  return <td className="px-2 py-2 text-right tabular-nums">{children}</td>;
}
