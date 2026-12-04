"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatSpend, type InformeDto, type InformeKpi, type QualityGroup } from "@/lib/analytics-calidad";
import { formatBogota } from "@/lib/audit";
import { cn } from "@/lib/utils";
import { TimeBars } from "./time-bars";

/**
 * 902 — Informe comercial digital semanal, listo para «Guardar como PDF».
 *
 * Página 1 responde «¿vamos bien?»; página 2, «¿por qué y qué hacemos?».
 * Solo cifras: ningún nombre de contacto. Las conclusiones las edita el dueño
 * antes de imprimir (el CRM propone un borrador).
 */

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const dia = (iso: string) => `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1]}`;
const rango = (w: { from: string; to: string }) => `${dia(w.from)} – ${dia(w.to)} ${w.to.slice(0, 4)}`;

const GROUP_BAR: Record<QualityGroup, string> = {
  real: "bg-brand",
  sin_respuesta: "bg-warning-text",
  ruido: "bg-danger-text",
  otro: "bg-text-3",
};

export function InformeClient() {
  const [semana, setSemana] = useState<string | null>(null);
  const [data, setData] = useState<InformeDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conclusiones, setConclusiones] = useState("");

  // El PDF siempre en claro: en oscuro saldría una hoja negra.
  useEffect(() => {
    const html = document.documentElement;
    const antes = html.dataset.theme;
    html.dataset.theme = "light";
    return () => {
      if (antes) html.dataset.theme = antes;
    };
  }, []);

  useEffect(() => {
    let vivo = true;
    setError(null);
    fetch(`/api/analytics/informe${semana ? `?semana=${semana}` : ""}`)
      .then((r) => (r.ok ? (r.json() as Promise<InformeDto>) : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (!vivo) return;
        setData(d);
        setConclusiones(d.borrador);
      })
      .catch(() => vivo && setError("No se pudo armar el informe. Revisa tu conexión."));
    return () => {
      vivo = false;
    };
  }, [semana]);

  const money = (c: number | null) => formatSpend(c, data?.currency ?? "COP");

  return (
    <div className="min-h-screen bg-background text-foreground print:bg-white">
      <style>{`@page { size: A4; margin: 12mm; } @media print { .salto { break-before: page; } }`}</style>

      <div className="sticky top-0 z-10 border-b bg-card px-4 py-3 print:hidden">
        <div className="mx-auto flex max-w-[210mm] flex-wrap items-center gap-3">
          <Link href="/results" className="text-sm text-brand-text hover:underline">
            ← Resultados
          </Link>
          <label className="ml-auto flex items-center gap-2 text-sm">
            Semana
            <select
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              value={data?.week.from ?? ""}
              onChange={(e) => setSemana(e.target.value)}
            >
              {(data?.weeks ?? []).map((w) => (
                <option key={w.from} value={w.from}>
                  {rango(w)}
                </option>
              ))}
            </select>
          </label>
          <Button onClick={() => window.print()} disabled={!data}>
            <Printer className="mr-1.5 h-4 w-4" />
            Descargar PDF
          </Button>
        </div>
        <p className="mx-auto mt-1 max-w-[210mm] text-xs text-text-3">
          En la ventana de impresión elige «Guardar como PDF». Revisa las conclusiones al final antes de descargar.
        </p>
      </div>

      {error && <p className="p-6 text-center text-sm text-danger-text">{error}</p>}
      {!data && !error && <p className="p-6 text-center text-sm text-text-3">Armando el informe…</p>}

      {data && (
        <article className="mx-auto max-w-[210mm] space-y-5 bg-card p-6 text-[13px] leading-relaxed print:max-w-none print:p-0">
          {/* ── Página 1 ── */}
          <header className="flex items-end justify-between border-b pb-3">
            <div>
              <p className="text-xs uppercase tracking-wider text-text-3">{data.businessName ?? "Logincargo"}</p>
              <h1 className="text-xl font-bold tracking-tight">Informe comercial digital</h1>
              <p className="text-sm text-text-2">Semana del {rango(data.week)}</p>
            </div>
            <p className="text-right text-[11px] text-text-3">
              Generado el {formatBogota(data.generatedAt)}
              <br />
              Acumulado desde el {dia(data.acumuladoDesde)}
            </p>
          </header>

          <section>
            <ul className="space-y-1 text-[14px]">
              {data.resumen.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </section>

          <section className="grid grid-cols-3 gap-2">
            {data.kpis.map((k) => (
              <Kpi key={k.key} k={k} money={money} />
            ))}
          </section>

          <section>
            <H2>Embudo de la semana</H2>
            <Embudo f={data.funnel} />
          </section>

          <section>
            <H2>Calidad del público</H2>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-subtle">
              {data.quality.groups.map((g) =>
                g.count > 0 ? (
                  <div key={g.key} className={GROUP_BAR[g.key]} style={{ width: `${(g.count / data.quality.total) * 100}%` }} />
                ) : null
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {data.quality.groups.map((g) => (
                <span key={g.key} className="flex items-center gap-1.5">
                  <span className={cn("h-2 w-2 rounded-full", GROUP_BAR[g.key])} />
                  {g.label}: <strong>{g.count}</strong> ({pct(g.count, data.quality.total)})
                </span>
              ))}
            </div>
            <table className="mt-3 w-full text-xs">
              <tbody>
                {data.quality.categories
                  .filter((c) => c.count > 0)
                  .sort((a, b) => b.count - a.count)
                  .map((c) => (
                    <tr key={c.key} className="border-b last:border-0">
                      <td className="py-1">
                        <span className={cn("mr-1.5 inline-block h-2 w-2 rounded-full", GROUP_BAR[c.group])} />
                        {c.label}
                      </td>
                      <td className="py-1 text-right tabular-nums">{c.count}</td>
                      <td className="w-14 py-1 text-right tabular-nums text-text-3">{pct(c.count, data.quality.total)}</td>
                      <td className="w-28 py-1 text-right text-text-3">{c.fromAds} de anuncios</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>

          {/* ── Página 2 ── (la inversión solo llega para el dueño) */}
          {data.spend && (
          <section className="salto">
            <H2>Inversión</H2>
            {!data.spend.connected ? (
              <p className="text-text-3">La cuenta publicitaria no está conectada.</p>
            ) : (
              <>
                <div className="grid grid-cols-5 gap-2">
                  <Mini label="Por conversación" v={money(data.spend.costs.fromAds.costCents)} n={data.spend.costs.fromAds.count} />
                  <Mini label="Por prospecto real" v={money(data.spend.costs.real.costCents)} n={data.spend.costs.real.count} />
                  <Mini label="Por calificado" v={money(data.spend.costs.calificados.costCents)} n={data.spend.costs.calificados.count} />
                  <Mini label="Por reunión" v={money(data.spend.costs.reuniones.costCents)} n={data.spend.costs.reuniones.count} />
                  <Mini label="Por cliente" v={money(data.spend.costs.clientes.costCents)} n={data.spend.costs.clientes.count} />
                </div>
                <div className="mt-3">
                  <TimeBars
                    title="Gasto por día"
                    points={data.spend.series.map((s) => ({ bucket: s.bucket, value: s.cents }))}
                    format={(v) => money(v)}
                    unit="gasto"
                    emptyText="Sin gasto en la semana."
                  />
                </div>
                <table className="mt-3 w-full text-xs">
                  <tbody>
                    {data.spend.campaigns.map((c) => (
                      <tr key={c.campaignId} className="border-b last:border-0">
                        <td className="py-1">
                          {c.name ?? c.campaignId}
                          {!c.countsForCost && <span className="text-text-3"> (alcance: fuera de los costos)</span>}
                        </td>
                        <td className="py-1 text-right tabular-nums">{money(c.periodCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </section>
          )}

          {data.ads.length > 0 && (
            <section className={cn(!data.spend && "salto")}>
              <H2>Anuncios</H2>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-text-3">
                    <th className="py-1 text-left font-medium">Anuncio</th>
                    <th className="py-1 text-right font-medium">Contactos</th>
                    <th className="py-1 text-right font-medium">Reales</th>
                    <th className="py-1 text-right font-medium">Ruido</th>
                    {data.spend && <th className="py-1 text-right font-medium">Gasto</th>}
                    {data.spend && <th className="py-1 text-right font-medium">Costo por real</th>}
                  </tr>
                </thead>
                <tbody>
                  {[...data.ads]
                    .sort((a, b) => b.real / Math.max(1, b.total) - a.real / Math.max(1, a.total))
                    .map((a) => (
                      <tr key={a.label} className="border-b last:border-0">
                        <td className="max-w-[70mm] py-1 pr-2">{a.label}</td>
                        <td className="py-1 text-right tabular-nums">{a.total}</td>
                        <td className="py-1 text-right tabular-nums">{a.real}</td>
                        <td className="py-1 text-right tabular-nums">{pct(a.ruido, a.total)}</td>
                        {data.spend && <td className="py-1 text-right tabular-nums">{money(a.spendCents)}</td>}
                        {data.spend && <td className="py-1 text-right tabular-nums">{money(a.costPerRealCents)}</td>}
                      </tr>
                    ))}
                </tbody>
              </table>
            </section>
          )}

          <div className="grid grid-cols-2 gap-5">
            <section>
              <H2>Seguimiento a hoy</H2>
              <ul className="space-y-1">
                {data.followUp.map((s) => (
                  <li key={s.name} className="flex justify-between gap-2">
                    <span>{s.name}</span>
                    <span className="tabular-nums">
                      {s.total}
                      {s.inactive > 0 && <span className="text-warning-text"> · {s.inactive} sin escribir (+3 días)</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <H2>De dónde nos escriben</H2>
              {data.places.length === 0 ? (
                <p className="text-text-3">Sin ciudades anotadas por el agente.</p>
              ) : (
                <ul className="space-y-1">
                  {data.places.map((p) => (
                    <li key={p.label} className="flex justify-between gap-2">
                      <span>{p.label}</span>
                      <span className="tabular-nums">{p.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section>
            <H2>Atención del agente (Lía)</H2>
            <div className="grid grid-cols-4 gap-2">
              <Mini label="Conversaciones" v={String(data.agente.conversations)} />
              <Mini label="Respondidas" v={data.agente.replyRate.value === null ? "—" : `${data.agente.replyRate.value} %`} n={data.agente.replyRate.sample} />
              <Mini label="1.ª respuesta (mediana)" v={segundos(data.agente.firstResponseSeconds)} />
              <Mini label="Pasaron a una persona" v={data.agente.handoffRate.value === null ? "—" : `${data.agente.handoffRate.value} %`} n={data.agente.handoffRate.sample} />
            </div>
            {data.agente.resultados.length > 0 && (
              <p className="mt-2 text-xs text-text-2">
                Qué resolvió: {data.agente.resultados.map((r) => `${r.label.toLowerCase()} ${r.count}`).join(" · ")}
              </p>
            )}
          </section>

          <section>
            <H2>Conclusiones y próximos pasos</H2>
            <Textarea
              className="min-h-40 text-[13px] print:hidden"
              value={conclusiones}
              onChange={(e) => setConclusiones(e.target.value)}
              aria-label="Conclusiones (editables antes de descargar)"
            />
            <div className="hidden whitespace-pre-wrap print:block">{conclusiones}</div>
          </section>

          <footer className="border-t pt-2 text-[11px] text-text-3">
            Fuente: CRM {data.businessName ?? "Logincargo"} y Meta Ads. Hora de Bogotá. Las llamadas entrantes aún no se
            miden. Con pocas cifras semanales, los porcentajes varían mucho: mira también el acumulado.
          </footer>
        </article>
      )}
    </div>
  );
}

function pct(n: number, d: number): string {
  return d > 0 ? `${Math.round((n / d) * 100)} %` : "—";
}

function segundos(s: number | null): string {
  if (s === null) return "—";
  return s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`;
}

function H2({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-2 text-[14px] font-semibold">{children}</h2>;
}

function Kpi({ k, money }: { k: InformeKpi; money: (c: number | null) => string }) {
  const fmt = (v: number | null) => (k.money ? money(v) : v === null ? "—" : String(v));
  const d = k.week !== null && k.prev !== null && k.prev !== 0 ? Math.round(((k.week - k.prev) / k.prev) * 100) : null;
  const Icon = d === null || d === 0 ? ArrowRight : d > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <div className="rounded-md border bg-subtle px-3 py-2 print:break-inside-avoid">
      <p className="text-xs font-medium text-text-2">{k.label}</p>
      <p className="text-lg font-semibold tabular-nums">{fmt(k.week)}</p>
      <p className="flex items-center gap-1 text-[11px] text-text-3">
        <Icon className="h-3 w-3" aria-hidden />
        {d === null ? `antes: ${fmt(k.prev)}` : `${d > 0 ? "+" : ""}${d} % vs. ${fmt(k.prev)}`}
      </p>
      <p className="text-[11px] text-text-3">Acumulado: {fmt(k.acum)}</p>
    </div>
  );
}

function Mini({ label, v, n }: { label: string; v: string; n?: number }) {
  return (
    <div className="rounded-md border bg-subtle px-2.5 py-2">
      <p className="text-[11px] text-text-2">{label}</p>
      <p className="font-semibold tabular-nums">{v}</p>
      {n !== undefined && <p className="text-[10px] text-text-3">de {n}</p>}
    </div>
  );
}

function Embudo({ f }: { f: InformeDto["funnel"] }) {
  const pasos = [
    { label: "Contactos", n: f.contactos },
    { label: "Calificados", n: f.calificados },
    { label: "Reunión", n: f.reuniones },
    { label: "Cliente", n: f.clientes },
  ];
  const max = Math.max(1, f.contactos);
  return (
    <ul className="space-y-1.5">
      {pasos.map((p, i) => (
        <li key={p.label} className="flex items-center gap-2">
          <span className="w-20 shrink-0 text-xs">{p.label}</span>
          <div className="h-4 flex-1 rounded-sm bg-subtle">
            <div className="h-4 rounded-sm bg-brand" style={{ width: `${Math.max(1, (p.n / max) * 100)}%` }} />
          </div>
          <span className="w-24 shrink-0 text-right text-xs tabular-nums">
            {p.n}
            {i > 0 && <span className="text-text-3"> ({pct(p.n, pasos[i - 1]!.n)})</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
