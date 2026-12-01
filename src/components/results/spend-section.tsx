"use client";

import Link from "next/link";
import { formatSpend, type CostDto, type SpendBlockDto } from "@/lib/analytics-calidad";
import { formatBogota } from "@/lib/audit";
import { Section, Subhead } from "./section";
import { TimeBars } from "./time-bars";

/**
 * 901 — Inversión publicitaria y lo que costó cada resultado. Un costo va
 * siempre con el conteo que lo sostiene: «$12.000 por contacto» sin decir de
 * cuántos contactos no se puede leer.
 */
export function SpendSection({
  data,
  loading,
  error,
}: {
  data: SpendBlockDto | null;
  loading: boolean;
  error: string | null;
}) {
  const money = (c: number | null) => formatSpend(c, data?.currency ?? null);

  return (
    <Section
      id="inversion"
      title="Inversión publicitaria"
      hint="Lo que se ha pagado en Meta y cuánto costó cada resultado del periodo."
      loading={loading}
      error={error}
      hasData={!!data}
    >
      {data &&
        (!data.connected ? (
          <p className="py-4 text-center text-sm text-text-3">
            Conecta tu cuenta publicitaria en{" "}
            <Link href="/settings/ads" className="text-brand-text underline">
              Ajustes → Anuncios
            </Link>{" "}
            para ver aquí cuánto se ha invertido.
          </p>
        ) : (
          <div className="space-y-6">
            {data.error && (
              <p className="rounded-md border border-warning-soft bg-warning-tint px-3 py-2 text-sm text-warning-text">
                {data.error}
                {data.syncedAt ? ` Mostrando la última lectura (${formatBogota(data.syncedAt)}).` : ""}
              </p>
            )}

            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <Tile
                label={data.firstDay ? `Invertido desde el ${diaCorto(data.firstDay)}` : "Invertido en total"}
                value={money(data.totalCents)}
              />
              <Tile label="En el periodo" value={money(data.periodCents)} />
              <Tile
                label="Base de los costos"
                value={money(data.periodMessagingCents)}
                hint="Solo campañas que traen conversaciones"
              />
              <Tile label="Costo por conversación" value={money(data.costs.fromAds.costCents)} hint={de(data.costs.fromAds, "conversaciones")} />
            </div>

            <div>
              <Subhead>Costo por resultado del periodo</Subhead>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <CostTile label="Por prospecto real" c={data.costs.real} unit="prospectos" money={money} />
                <CostTile label="Por calificado" c={data.costs.calificados} unit="calificados" money={money} />
                <CostTile label="Por reunión" c={data.costs.reuniones} unit="reuniones" money={money} />
                <CostTile label="Por cliente" c={data.costs.clientes} unit="clientes" money={money} />
              </div>
            </div>

            <TimeBars
              title="Gasto por día"
              points={data.series.map((s) => ({ bucket: s.bucket, value: s.cents }))}
              format={(v) => money(v)}
              unit="gasto"
              emptyText="Sin gasto en el periodo."
            />

            <div>
              <Subhead>Por campaña</Subhead>
              <ul className="divide-y border-y text-sm">
                {data.campaigns.map((c) => (
                  <li key={c.campaignId} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2">
                    <span className="min-w-0 flex-1">
                      {c.name ?? c.campaignId}
                      {!c.countsForCost && (
                        <span className="ml-1.5 text-xs text-text-3">(no trae conversaciones: fuera de los costos)</span>
                      )}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {money(c.periodCents)}
                      <span className="ml-2 text-xs text-text-3">de {money(c.totalCents)} en total</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {data.syncedAt && !data.error && (
              <p className="text-[11px] text-text-3">
                Leído de Meta el {formatBogota(data.syncedAt)}. Se actualiza solo cada 6 horas; Meta puede
                ajustar el gasto de los últimos días.
              </p>
            )}
          </div>
        ))}
    </Section>
  );
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
function diaCorto(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1] ?? ""}`;
}

function de(c: CostDto, unit: string): string {
  return c.count === 0 ? `sin ${unit}` : `de ${c.count} ${unit}`;
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-md border bg-subtle px-3 py-2.5">
      <p className="text-xs font-medium text-text-2">{label}</p>
      <p className="mt-0.5 truncate text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-text-3">{hint}</p>}
    </div>
  );
}

function CostTile({
  label,
  c,
  unit,
  money,
}: {
  label: string;
  c: CostDto;
  unit: string;
  money: (v: number | null) => string;
}) {
  return <Tile label={label} value={money(c.costCents)} hint={de(c, unit)} />;
}
