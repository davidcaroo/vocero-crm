"use client";

import type { GeoBlockDto } from "@/lib/analytics-calidad";
import { BarChart } from "./bar-chart";
import { Section, Subhead } from "./section";

/**
 * 901 — De dónde escriben y qué mueven, según lo que anotó el agente en la
 * ficha de cada contacto del periodo. Texto libre: se agrupan las variantes.
 */
export function GeoSection({
  data,
  loading,
  error,
}: {
  data: GeoBlockDto | null;
  loading: boolean;
  error: string | null;
}) {
  return (
    <Section
      id="origen-ficha"
      title="De dónde escriben y qué mueven"
      hint="Según lo que el agente anotó de cada contacto del periodo."
      loading={loading}
      error={error}
      hasData={!!data}
      empty={data?.empty}
      emptyText="El agente no anotó la ficha de ningún contacto de este periodo."
    >
      {data && (
        <div className="space-y-4">
          <p className="text-xs text-text-3">
            {data.withFicha} contactos con ficha · el agente calificó a {data.calificados.si} y descartó a{" "}
            {data.calificados.no}
          </p>
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="min-w-0">
              <Subhead>Ciudad de origen</Subhead>
              <BarChart
                items={data.places.map((p) => ({ key: p.label, ...p }))}
                emptyText="Sin ciudades anotadas."
              />
            </div>
            <div className="min-w-0">
              <Subhead>Rubro de los calificados</Subhead>
              <BarChart
                items={data.rubros.map((p) => ({ key: p.label, ...p }))}
                emptyText="Sin rubros anotados."
              />
            </div>
            <div className="min-w-0">
              <Subhead>Qué hizo el agente</Subhead>
              <BarChart items={data.resultados} emptyText="Sin resultados anotados." />
            </div>
          </div>
        </div>
      )}
    </Section>
  );
}
