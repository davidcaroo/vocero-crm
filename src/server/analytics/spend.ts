import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { bucketsDelPeriodo } from "@/lib/analytics";
import { cost, countsForCost, groupOf, type SpendBlockDto } from "@/lib/analytics-calidad";
import { getCapiSettings } from "@/server/attribution/settings";
import type { ResolvedPeriod } from "./period";
import { qualityRows } from "./quality";

/**
 * 901 — Inversión publicitaria y costo por resultado.
 *
 * Lee la copia local (`ad_spend_daily`): si Meta no responde, se ve el último
 * dato con su hora. Los costos usan solo las campañas que traen
 * conversaciones (una de alcance no busca contactos: dividir su gasto entre
 * ellos inflaría el costo).
 */
export async function spendBlock(
  organizationId: string,
  period: ResolvedPeriod,
  now = new Date()
): Promise<SpendBlockDto> {
  const settings = await getCapiSettings(organizationId).catch(() => null);
  const { from, to } = period.dto;

  const [campRows, dayRows, rows] = await Promise.all([
    getDb().execute(sql`
      select campaign_id, max(campaign_name) as name, max(objective) as objective, max(currency) as currency,
        sum(spend_cents)::bigint as total,
        coalesce(sum(spend_cents) filter (where day >= ${from} and day <= ${to}), 0)::bigint as period,
        min(day) filter (where spend_cents > 0) as first_day
      from ad_spend_daily where organization_id = ${organizationId}
      group by campaign_id order by total desc`) as unknown as Promise<
      { campaign_id: string; name: string | null; objective: string | null; currency: string | null; total: string; period: string; first_day: string | null }[]
    >,
    getDb().execute(sql`
      select day, sum(spend_cents)::bigint as cents from ad_spend_daily
      where organization_id = ${organizationId} and day >= ${from} and day <= ${to}
      group by day`) as unknown as Promise<{ day: string; cents: string }[]>,
    qualityRows(organizationId, period, now),
  ]);

  const campaigns = campRows.map((c) => ({
    campaignId: c.campaign_id,
    name: c.name,
    objective: c.objective,
    countsForCost: countsForCost(c.objective),
    totalCents: Number(c.total),
    periodCents: Number(c.period),
  }));
  const periodMessagingCents = campaigns.filter((c) => c.countsForCost).reduce((a, c) => a + c.periodCents, 0);

  // Serie por día o por mes, igual que el resto de Resultados.
  const porBucket = new Map<string, number>();
  for (const d of dayRows) {
    const b = period.dto.granularity === "month" ? d.day.slice(0, 7) : d.day;
    porBucket.set(b, (porBucket.get(b) ?? 0) + Number(d.cents));
  }

  const ads = rows.filter((r) => r.fromAd);
  const firstDays = campRows.map((c) => c.first_day).filter((d): d is string => !!d).sort();

  return {
    period: period.dto,
    connected: Boolean(settings?.adAccountId),
    error: settings?.spendError ?? null,
    syncedAt: settings?.spendSyncedAt?.toISOString() ?? null,
    currency: campRows[0]?.currency ?? null,
    firstDay: firstDays[0] ?? null,
    totalCents: campaigns.reduce((a, c) => a + c.totalCents, 0),
    periodCents: campaigns.reduce((a, c) => a + c.periodCents, 0),
    periodMessagingCents,
    campaigns,
    series: bucketsDelPeriodo(period.dto).map((bucket) => ({ bucket, cents: porBucket.get(bucket) ?? 0 })),
    costs: {
      fromAds: cost(periodMessagingCents, ads.length),
      real: cost(periodMessagingCents, ads.filter((r) => groupOf(r.category) === "real").length),
      calificados: cost(periodMessagingCents, ads.filter((r) => r.qualified).length),
      reuniones: cost(periodMessagingCents, ads.filter((r) => r.meeting).length),
      clientes: cost(periodMessagingCents, ads.filter((r) => r.category === "cliente").length),
    },
  };
}
