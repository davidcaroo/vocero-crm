import { sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { RESULTADO_LABEL, type GeoBlockDto } from "@/lib/analytics-calidad";
import type { ResolvedPeriod } from "./period";
import { notLabContact } from "./shared";

/**
 * 901 — De dónde escriben y qué mueven, según la ficha que llena el agente
 * (`geo`, `rubro`, `calificado`, `resultado`). Texto libre: se agrupa sin
 * tildes ni mayúsculas y se muestra la forma más común.
 */

const TOP = 10;

function clave(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/^origen:?\s*/i, "")
    .trim()
    .toLowerCase();
}

/** Cuenta agrupando variantes de escritura; etiqueta = la variante más vista. */
export function agrupar(valores: string[]): { label: string; count: number }[] {
  const grupos = new Map<string, { count: number; formas: Map<string, number> }>();
  for (const v of valores) {
    const t = v.replace(/^origen:?\s*/i, "").trim();
    if (!t) continue;
    const k = clave(t);
    const g = grupos.get(k) ?? { count: 0, formas: new Map() };
    g.count += 1;
    g.formas.set(t, (g.formas.get(t) ?? 0) + 1);
    grupos.set(k, g);
  }
  return [...grupos.values()]
    .map((g) => ({
      label: [...g.formas.entries()].sort((a, b) => b[1] - a[1])[0]![0],
      count: g.count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, TOP);
}

export async function geoBlock(organizationId: string, period: ResolvedPeriod): Promise<GeoBlockDto> {
  const rows = (await getDb().execute(sql`
    select "contact".ficha ->> 'geo' as geo, "contact".ficha ->> 'rubro' as rubro,
      "contact".ficha ->> 'calificado' as calificado, "contact".ficha ->> 'resultado' as resultado
    from lead l join "contact" on "contact".id = l.contact_id
    where l.organization_id = ${organizationId}
      and l.created_at >= ${period.start.toISOString()}::timestamp
      and l.created_at < ${period.end.toISOString()}::timestamp
      and "contact".ficha is not null and "contact".ficha <> '{}'::jsonb
      and ${notLabContact(schema.contact.id)}
  `)) as unknown as { geo: string | null; rubro: string | null; calificado: string | null; resultado: string | null }[];

  const resultados = new Map<string, number>();
  for (const r of rows) {
    if (r.resultado) resultados.set(r.resultado, (resultados.get(r.resultado) ?? 0) + 1);
  }

  return {
    period: period.dto,
    withFicha: rows.length,
    places: agrupar(rows.map((r) => r.geo ?? "")),
    rubros: agrupar(rows.filter((r) => r.calificado === "true").map((r) => r.rubro ?? "")),
    resultados: [...resultados.entries()]
      .map(([key, count]) => ({ key, label: RESULTADO_LABEL[key] ?? key, count }))
      .sort((a, b) => b.count - a.count),
    calificados: {
      si: rows.filter((r) => r.calificado === "true").length,
      no: rows.filter((r) => r.calificado === "false").length,
    },
    empty: rows.length === 0,
  };
}
