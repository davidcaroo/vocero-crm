import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { getBranding } from "@/server/branding";
import { cost, formatSpend, groupOf, type InformeDto } from "@/lib/analytics-calidad";
import { botBlock } from "./bot";
import { geoBlock } from "./geo";
import { businessTimezone, resolvePeriod, type ResolvedPeriod } from "./period";
import { qualityBlock, qualityRows } from "./quality";
import { salesBlock } from "./sales";
import { spendBlock } from "./spend";

/**
 * 902 — Informe comercial digital semanal para gerencia.
 *
 * No calcula nada nuevo: arma los bloques de Resultados (calidad, inversión,
 * ventas, agente, origen) para la semana, la semana anterior y el acumulado
 * desde que hubo gasto. Solo cifras: ningún nombre de contacto sale de aquí.
 */

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Lunes de la semana que contiene `day` (`YYYY-MM-DD`). */
export function lunesDe(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // lunes = 0
  return iso(t - dow * DAY);
}

/** Las últimas `n` semanas COMPLETAS (lunes–domingo), la más reciente primero. */
export function semanasCompletas(hoy: string, n = 8): { from: string; to: string }[] {
  const lunesActual = Date.parse(`${lunesDe(hoy)}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => {
    const from = lunesActual - (i + 1) * 7 * DAY;
    return { from: iso(from), to: iso(from + 6 * DAY) };
  });
}

/** Reuniones (citas de sesión reales) que se AGENDARON en el periodo. */
async function reunionesAgendadas(organizationId: string, p: Pick<ResolvedPeriod, "start" | "end">) {
  const r = (await getDb().execute(sql`
    select count(*)::int as n from booking
    where organization_id = ${organizationId} and kind = 'session' and is_test = false
      and status <> 'cancelada'
      and created_at >= ${p.start.toISOString()}::timestamp and created_at < ${p.end.toISOString()}::timestamp`)) as unknown as {
    n: number;
  }[];
  return r[0]?.n ?? 0;
}

/** La foto se toma al cierre del periodo (o ahora, si aún no cierra). */
const cierre = (p: Pick<ResolvedPeriod, "end">, now: Date) => new Date(Math.min(now.getTime(), p.end.getTime() - 1));

async function kpis(organizationId: string, p: ResolvedPeriod, currency: string, now: Date) {
  const [quality, spend, sales, reuniones] = await Promise.all([
    qualityBlock(organizationId, p, cierre(p, now)),
    spendBlock(organizationId, p, cierre(p, now)),
    salesBlock(organizationId, p, currency),
    reunionesAgendadas(organizationId, p),
  ]);
  const reales = quality.groups.find((g) => g.key === "real")?.count ?? 0;
  return {
    quality,
    spend,
    sales,
    values: {
      inversion: spend.periodCents,
      contactosAnuncios: quality.fromAds,
      reales,
      reuniones,
      clientes: sales.kpis.won.current,
      costoReunion: reuniones > 0 && spend.periodMessagingCents > 0 ? Math.round(spend.periodMessagingCents / reuniones) : null,
    },
  };
}

export async function informeSemanal(
  organizationId: string,
  semana?: { from: string },
  now = new Date(),
  /** `false` para quien no es el dueño: ninguna cifra de inversión en Meta. */
  { conDinero = true }: { conDinero?: boolean } = {}
): Promise<InformeDto> {
  const timezone = await businessTimezone(organizationId);
  const hoy = resolvePeriod({ timezone, now }).dto.to;
  const opciones = semanasCompletas(hoy);
  const elegida =
    opciones.find((w) => w.from === semana?.from) ??
    (semana?.from && /^\d{4}-\d{2}-\d{2}$/.test(semana.from)
      ? { from: lunesDe(semana.from), to: iso(Date.parse(`${lunesDe(semana.from)}T00:00:00Z`) + 6 * DAY) }
      : opciones[0]!);

  const week = resolvePeriod({ from: elegida.from, to: elegida.to, timezone, now });
  const prevFrom = iso(Date.parse(`${elegida.from}T00:00:00Z`) - 7 * DAY);
  const prev = resolvePeriod({ from: prevFrom, to: iso(Date.parse(`${prevFrom}T00:00:00Z`) + 6 * DAY), timezone, now });

  const branding = await getBranding(organizationId);
  const currency = branding.currency;

  const actual = await kpis(organizationId, week, currency, now);
  // Acumulado: desde el primer día con gasto real (o el inicio de la semana si
  // aún no hay gasto), hasta el cierre de la semana.
  const desde = actual.spend.firstDay && actual.spend.firstDay < elegida.from ? actual.spend.firstDay : elegida.from;
  const acumulado = resolvePeriod({ from: desde, to: elegida.to, timezone, now });

  const [anterior, acum, bot, geo, rows] = await Promise.all([
    kpis(organizationId, prev, currency, now),
    kpis(organizationId, acumulado, currency, now),
    botBlock(organizationId, week),
    geoBlock(organizationId, week),
    qualityRows(organizationId, week, cierre(week, now)),
  ]);

  const q = actual.quality;
  const fromAdsRows = rows.filter((r) => r.fromAd);
  const funnel = {
    contactos: rows.length,
    calificados: rows.filter((r) => r.qualified).length,
    reuniones: rows.filter((r) => r.meeting).length,
    clientes: rows.filter((r) => r.category === "cliente").length,
  };

  const k = (key: keyof typeof actual.values, label: string, money = false) => ({
    key,
    label,
    money,
    week: actual.values[key],
    prev: anterior.values[key],
    acum: acum.values[key],
  });

  const kpiList = [
    k("inversion", "Inversión", true),
    k("contactosAnuncios", "Contactos por anuncios"),
    k("reales", "Prospectos reales"),
    k("reuniones", "Reuniones agendadas"),
    k("clientes", "Clientes"),
    k("costoReunion", "Costo por reunión", true),
  ];

  const dto: InformeDto = {
    week: { from: elegida.from, to: elegida.to },
    weeks: opciones,
    acumuladoDesde: desde,
    generatedAt: new Date().toISOString(),
    timezone,
    currency: actual.spend.currency ?? currency,
    businessName: branding.name || null,
    kpis: kpiList,
    funnel,
    quality: { total: q.total, groups: q.groups, categories: q.categories.map(({ members: _m, ...c }) => c) },
    spend: {
      connected: actual.spend.connected,
      periodCents: actual.spend.periodCents,
      periodMessagingCents: actual.spend.periodMessagingCents,
      series: actual.spend.series,
      campaigns: actual.spend.campaigns.filter((c) => c.periodCents > 0),
      // Reuniones y clientes con la MISMA cuenta que las tarjetas de arriba:
      // dos definiciones de "reunión" en una hoja para gerencia confunden.
      costs: {
        ...actual.spend.costs,
        reuniones: cost(actual.spend.periodMessagingCents, actual.values.reuniones),
        clientes: cost(actual.spend.periodMessagingCents, actual.values.clientes),
      },
    },
    ads: q.byAd.map((a) => ({
      label: a.headline ?? `Anuncio ${a.sourceId}`,
      total: a.total,
      real: a.real,
      ruido: a.ruido,
      spendCents: a.spendCents,
      costPerRealCents: a.costPerRealCents,
    })),
    followUp: q.byStage.map(({ name, total, inactive }) => ({ name, total, inactive })),
    places: geo.places.slice(0, 6),
    agente: {
      conversations: bot.conversations,
      replyRate: bot.aiReplyRate,
      firstResponseSeconds: bot.firstResponseSeconds,
      handoffRate: bot.handoffRate,
      resultados: geo.resultados,
    },
    resumen: resumen(actual.values, fromAdsRows.length, q.total, actual.spend.currency ?? currency),
    borrador: borrador({
      values: actual.values,
      prev: anterior.values,
      quality: q,
      followUp: q.byStage,
    }),
  };
  if (conDinero) return dto;
  return {
    ...dto,
    kpis: kpiList.filter((x) => !x.money),
    spend: null,
    ads: dto.ads.map((a) => ({ ...a, spendCents: null, costPerRealCents: null })),
    resumen: dto.resumen.filter((l) => !l.startsWith("Se invirtieron")),
    borrador: dto.borrador
      .split("\n")
      .filter((l) => !l.includes("La inversión"))
      .join("\n"),
  };
}

function pct(n: number, d: number): number {
  return d > 0 ? Math.round((n / d) * 100) : 0;
}

function resumen(
  v: Awaited<ReturnType<typeof kpis>>["values"],
  fromAds: number,
  total: number,
  currency: string
): string[] {
  return [
    `Se invirtieron ${formatSpend(v.inversion, currency)} en publicidad.`,
    `Llegaron ${total} contactos (${fromAds} por anuncios); ${v.reales} eran prospectos reales (${pct(v.reales, total)} %).`,
    `Se agendaron ${v.reuniones} reunion${v.reuniones === 1 ? "" : "es"} y se cerr${v.clientes === 1 ? "ó 1 cliente" : `aron ${v.clientes} clientes`}.`,
  ];
}

/** Borrador de conclusiones: reglas sobre los datos, sin LLM (reproducible). */
export function borrador(input: {
  values: Awaited<ReturnType<typeof kpis>>["values"];
  prev: Awaited<ReturnType<typeof kpis>>["values"];
  quality: Awaited<ReturnType<typeof qualityBlock>>;
  followUp: { name: string; total: number; inactive: number }[];
}): string {
  const { values: v, prev: p, quality: q } = input;
  const out: string[] = [];

  if (p.inversion > 0) {
    const d = Math.round(((v.inversion - p.inversion) / p.inversion) * 100);
    if (Math.abs(d) >= 10) out.push(`La inversión ${d > 0 ? "subió" : "bajó"} ${Math.abs(d)} % frente a la semana anterior.`);
  }

  const ruido = q.groups.find((g) => g.key === "ruido")?.count ?? 0;
  if (q.total > 0 && pct(ruido, q.total) >= 20) {
    const top = q.categories
      .filter((c) => groupOf(c.key) === "ruido" && c.count > 0)
      .sort((a, b) => b.count - a.count)[0];
    out.push(
      `El ${pct(ruido, q.total)} % de los contactos no eran clientes${top ? ` (sobre todo: ${top.label.toLowerCase()})` : ""}. Conviene ajustar el texto y la segmentación del anuncio para filtrarlos.`
    );
  }

  const abandono = q.categories.find((c) => c.key === "abandono")?.count ?? 0;
  if (abandono > 0) out.push(`${abandono} contactos preguntaron y no volvieron a escribir: reactivarlos con plantilla o llamada.`);

  const frio = input.followUp.filter((s) => s.inactive > 0 && !/^nuevo$/i.test(s.name.trim()));
  if (frio.length > 0) {
    out.push(
      `A hoy, sin escribir hace más de 3 días: ${frio.map((s) => `${s.inactive} en «${s.name}»`).join(", ")}. Confirmar su seguimiento (las llamadas no quedan en el CRM).`
    );
  }

  if (v.reuniones === 0) out.push("No se agendaron reuniones en la semana.");
  else if (p.reuniones > 0 && v.reuniones !== p.reuniones) {
    out.push(`Reuniones: ${v.reuniones} esta semana frente a ${p.reuniones} la anterior.`);
  }

  out.push("Las llamadas entrantes aún no se miden en el CRM.");
  return out.map((l) => `• ${l}`).join("\n");
}
