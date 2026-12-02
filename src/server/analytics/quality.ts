import { sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  ABANDONO_DIAS,
  GROUP_LABEL,
  QUALITY_CATEGORIES,
  categorize,
  groupOf,
  type QualityBlockDto,
  type QualityCategory,
  type QualityGroup,
} from "@/lib/analytics-calidad";
import type { LossReason } from "@/lib/types";
import type { ResolvedPeriod } from "./period";
import { notLabContact } from "./shared";

/**
 * 901 — Calidad de los contactos: de lo que entró en el periodo, cuánto era
 * cliente potencial y cuánto ruido. Una fila por lead nacido en el periodo,
 * con todo lo necesario para clasificarlo en TS (`categorize`, probado aparte).
 */

export type QualityRow = {
  leadId: string;
  contactId: string;
  name: string;
  stageKind: "open" | "won" | "lost";
  lossReason: LossReason | null;
  tipo: string | null;
  lastSeenAt: Date | null;
  fromAd: boolean;
  sourceId: string | null;
  headline: string | null;
  qualified: boolean;
  meeting: boolean;
  category: QualityCategory;
};

type Raw = {
  lead_id: string;
  contact_id: string;
  name: string | null;
  kind: "open" | "won" | "lost";
  loss_reason: LossReason | null;
  tipo: string | null;
  last_seen: string | null;
  from_ad: boolean;
  source_id: string | null;
  headline: string | null;
  qualified: boolean;
  meeting: boolean;
};

/** Posición desde la que un lead cuenta como calificado: la etapa elegida en
 *  Ajustes → Anuncios o, si no hay, la segunda etapa abierta. */
async function qualifiedPosition(organizationId: string): Promise<number | null> {
  const rows = (await getDb().execute(sql`
    select coalesce(
      (select ps.position from capi_settings cs join pipeline_stage ps on ps.id = cs.qualified_stage_id
        where cs.organization_id = ${organizationId}),
      (select ps.position from pipeline_stage ps where ps.organization_id = ${organizationId} and ps.kind = 'open'
        order by ps.position offset 1 limit 1)
    ) as pos`)) as unknown as { pos: number | null }[];
  return rows[0]?.pos ?? null;
}

/**
 * `now` es el momento de la FOTO: etapa, mensajes y citas se leen como estaban
 * entonces. Con el valor por defecto es el estado de hoy; el informe semanal
 * pasa el cierre de la semana, para que la misma semana dé siempre lo mismo.
 * (La ficha y la corrección de un motivo no guardan historia: van al día.)
 */
export async function qualityRows(
  organizationId: string,
  period: Pick<ResolvedPeriod, "start" | "end">,
  now = new Date()
): Promise<QualityRow[]> {
  const qpos = await qualifiedPosition(organizationId);
  const foto = sql`${now.toISOString()}::timestamp`;
  const raw = (await getDb().execute(sql`
    select l.id as lead_id, "contact".id as contact_id,
      coalesce(nullif("contact".name, ''), "contact".wa_identity) as name,
      coalesce(st.to_stage_kind, s.kind) as kind,
      (select e.loss_reason from lead_stage_event e
        where e.lead_id = l.id and e.to_stage_kind = 'lost' and e.occurred_at <= ${foto}
        order by e.occurred_at desc limit 1) as loss_reason,
      "contact".ficha ->> 'tipo_contacto' as tipo,
      -- Texto ISO en UTC: un timestamp crudo lo parsearía el driver en la zona
      -- del proceso, y en un servidor que no corra en UTC la cuenta se corre.
      to_char(coalesce(
        (select max(coalesce(m.wa_timestamp, m.created_at)) from message m
          join conversation v on v.id = m.conversation_id
          where v.contact_id = "contact".id and v.is_test = false and m.direction = 'in'
            and coalesce(m.wa_timestamp, m.created_at) <= ${foto}),
        case when l.last_activity_at <= ${foto} then l.last_activity_at end, l.created_at
      ), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as last_seen,
      (fa.id is not null and coalesce(fa.source_type, 'ad') <> 'post') or "contact".source = 'anuncio' as from_ad,
      fa.source_id, fa.headline,
      (coalesce(st.to_stage_kind, s.kind) = 'won' or (${qpos}::int is not null and exists (
        select 1 from lead_stage_event e join pipeline_stage ps on ps.id = e.to_stage_id
        where e.lead_id = l.id and ps.kind <> 'lost' and ps.position >= ${qpos}::int
          and e.occurred_at <= ${foto}
      ))) as qualified,
      exists (select 1 from booking b where b.contact_id = "contact".id and b.is_test = false
        and b.created_at <= ${foto} and b.status in ('agendada', 'realizada', 'no_show')) as meeting
    from lead l
    join "contact" on "contact".id = l.contact_id
    join pipeline_stage s on s.id = l.stage_id
    left join lateral (
      select e.to_stage_kind from lead_stage_event e
      where e.lead_id = l.id and e.occurred_at <= ${foto}
      order by e.occurred_at desc, e.created_at desc limit 1
    ) st on true
    left join lateral (
      select a.id, a.source_id, a.source_type, a.headline from ad_attribution a
      where a.organization_id = l.organization_id and a.contact_id = "contact".id
      order by a.created_at, a.id limit 1
    ) fa on true
    where l.organization_id = ${organizationId}
      and l.created_at >= ${period.start.toISOString()}::timestamp
      and l.created_at < ${period.end.toISOString()}::timestamp
      and ${notLabContact(schema.contact.id)}
  `)) as unknown as Raw[];

  return raw.map((r) => {
    const lastSeenAt = r.last_seen ? new Date(r.last_seen) : null;
    const row = {
      leadId: r.lead_id,
      contactId: r.contact_id,
      name: r.name ?? "Sin nombre",
      stageKind: r.kind,
      lossReason: r.loss_reason,
      tipo: r.tipo,
      lastSeenAt,
      fromAd: Boolean(r.from_ad),
      sourceId: r.source_id,
      headline: r.headline,
      qualified: Boolean(r.qualified),
      meeting: Boolean(r.meeting),
    };
    return { ...row, category: categorize(row, now) };
  });
}

/** Gasto por anuncio en el periodo (días locales `from`..`to`). */
async function spendByAd(organizationId: string, from: string, to: string): Promise<Map<string, number>> {
  const rows = (await getDb().execute(sql`
    select ad_id, sum(spend_cents)::bigint as cents from ad_spend_daily
    where organization_id = ${organizationId} and day >= ${from} and day <= ${to}
    group by ad_id`)) as unknown as { ad_id: string; cents: string | number }[];
  return new Map(rows.map((r) => [r.ad_id, Number(r.cents)]));
}

async function stageCooling(organizationId: string, now: Date) {
  const cutoff = new Date(now.getTime() - ABANDONO_DIAS * 86_400_000).toISOString();
  const rows = (await getDb().execute(sql`
    select s.id, s.name, count(l.id)::int as total,
      count(l.id) filter (where coalesce(
        (select max(v.last_inbound_at) from conversation v where v.contact_id = l.contact_id and v.is_test = false),
        l.last_activity_at, l.created_at) < ${cutoff}::timestamp)::int as inactive
    from pipeline_stage s
    left join lead l on l.stage_id = s.id
    where s.organization_id = ${organizationId} and s.kind = 'open'
    group by s.id, s.name, s.position order by s.position`)) as unknown as {
    id: string;
    name: string;
    total: number;
    inactive: number;
  }[];
  return rows.map((r) => ({ stageId: r.id, name: r.name, total: r.total, inactive: r.inactive }));
}

const MEMBERS = 25;

export async function qualityBlock(
  organizationId: string,
  period: ResolvedPeriod,
  now = new Date()
): Promise<QualityBlockDto> {
  const [rows, spend, byStage] = await Promise.all([
    qualityRows(organizationId, period, now),
    spendByAd(organizationId, period.dto.from, period.dto.to),
    // Siempre el estado de HOY, aunque la calidad se mida a otra fecha.
    stageCooling(organizationId, new Date()),
  ]);

  const categories = QUALITY_CATEGORIES.map((c) => {
    const of = rows.filter((r) => r.category === c.key);
    return {
      ...c,
      count: of.length,
      fromAds: of.filter((r) => r.fromAd).length,
      members: of.slice(0, MEMBERS).map((r) => ({ contactId: r.contactId, name: r.name })),
    };
  });

  const groups = (["real", "sin_respuesta", "ruido", "otro"] as QualityGroup[]).map((g) => ({
    key: g,
    label: GROUP_LABEL[g],
    count: rows.filter((r) => groupOf(r.category) === g).length,
  }));

  const ads = new Map<string, QualityBlockDto["byAd"][number]>();
  for (const r of rows) {
    if (!r.sourceId) continue;
    const a = ads.get(r.sourceId) ?? {
      sourceId: r.sourceId,
      headline: r.headline,
      total: 0,
      real: 0,
      ruido: 0,
      sinRespuesta: 0,
      spendCents: null,
      costPerRealCents: null,
    };
    a.total += 1;
    const g = groupOf(r.category);
    if (g === "real") a.real += 1;
    else if (g === "ruido") a.ruido += 1;
    else if (g === "sin_respuesta") a.sinRespuesta += 1;
    ads.set(r.sourceId, a);
  }
  for (const a of ads.values()) {
    const s = spend.get(a.sourceId);
    if (s !== undefined) {
      a.spendCents = s;
      a.costPerRealCents = a.real > 0 ? Math.round(s / a.real) : null;
    }
  }

  return {
    period: period.dto,
    abandonoDias: ABANDONO_DIAS,
    total: rows.length,
    fromAds: rows.filter((r) => r.fromAd).length,
    categories,
    groups,
    byAd: [...ads.values()].sort((x, y) => y.total - x.total),
    byStage,
    empty: rows.length === 0,
  };
}
