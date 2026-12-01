import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { graphRequest, MetaApiError } from "@/lib/meta/client";
import { getCapiSettings } from "./settings";
import { atribucionEnabled } from "./flag";

/**
 * 901 — Gasto publicitario desde Meta Insights (conector opcional, II).
 *
 * Detrás de ATRIBUCION y de que el negocio haya puesto su cuenta publicitaria.
 * Usa el MISMO token de Ajustes → Anuncios (el de WhatsApp si no pegaron
 * otro); necesita `ads_read` y la cuenta asignada al usuario del sistema. Sin
 * eso, el error queda guardado y Resultados lo explica; nada más se rompe.
 *
 * Se copia a `ad_spend_daily` por anuncio y día. La primera vez trae todo; las
 * siguientes, los últimos días (Meta corrige el gasto reciente).
 */

const FIELDS = [
  "campaign_id",
  "campaign_name",
  "objective",
  "ad_id",
  "ad_name",
  "spend",
  "impressions",
  "clicks",
  "account_currency",
].join(",");

type InsightRow = {
  date_start: string;
  campaign_id?: string;
  campaign_name?: string;
  objective?: string;
  ad_id?: string;
  ad_name?: string;
  spend?: string;
  impressions?: string;
  clicks?: string;
  account_currency?: string;
};

type InsightsPage = {
  data?: InsightRow[];
  paging?: { cursors?: { after?: string }; next?: string };
};

export type SpendSyncResult =
  | { ok: true; rows: number; totalCents: number }
  | { ok: false; reason: string };

/** "1708471" o "12.5" → centavos enteros. */
export function toCents(spend: string | undefined): number {
  const n = Number.parseFloat(spend ?? "0");
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export function normalizeAdAccountId(raw: string): string | null {
  const id = raw.trim().replace(/^act_/i, "");
  return /^\d{5,25}$/.test(id) ? id : null;
}

/** Explica en castellano lo que Meta dice en inglés, para el dueño. */
export function explainSpendError(err: unknown): string {
  if (err instanceof MetaApiError) {
    if (err.isAuthError) return "El token venció o fue revocado: vuelve a pegarlo en Ajustes → Anuncios.";
    if (err.code === 200 || err.code === 10 || /ads_read|permission/i.test(err.message)) {
      return "El token no tiene permiso para leer esta cuenta publicitaria (falta ads_read o la cuenta no está asignada al usuario del sistema).";
    }
    if (err.code === 100) return "Meta no reconoce esa cuenta publicitaria: revisa el número.";
    if (err.status === 0 || err.status >= 500) return "Meta no respondió. Se reintentará sola.";
    return `Meta respondió: ${err.message}`;
  }
  return "No se pudo leer el gasto.";
}

const DAY_MS = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export async function syncAdSpend(
  organizationId: string,
  opts: { full?: boolean; now?: Date } = {}
): Promise<SpendSyncResult> {
  if (!atribucionEnabled()) return { ok: false, reason: "La atribución no está encendida." };
  const settings = await getCapiSettings(organizationId);
  if (!settings?.adAccountId) return { ok: false, reason: "Falta la cuenta publicitaria." };

  const db = getDb();
  const now = opts.now ?? new Date();
  const range = opts.full
    ? "date_preset=maximum"
    : `time_range=${encodeURIComponent(
        JSON.stringify({ since: isoDay(new Date(now.getTime() - 3 * DAY_MS)), until: isoDay(now) })
      )}`;

  let rows = 0;
  try {
    let after: string | undefined;
    // Tope defensivo: 50 páginas de 500 = 25.000 filas anuncio-día.
    for (let page = 0; page < 50; page++) {
      const res = await graphRequest<InsightsPage>(
        `act_${settings.adAccountId}/insights?level=ad&time_increment=1&limit=500&fields=${FIELDS}&${range}${
          after ? `&after=${encodeURIComponent(after)}` : ""
        }`,
        { token: settings.token }
      );
      for (const r of res.data ?? []) {
        if (!r.ad_id || !r.campaign_id || !r.date_start) continue;
        const values = {
          campaignName: r.campaign_name ?? null,
          objective: r.objective ?? null,
          adName: r.ad_name ?? null,
          spendCents: toCents(r.spend),
          impressions: Number.parseInt(r.impressions ?? "0", 10) || 0,
          clicks: Number.parseInt(r.clicks ?? "0", 10) || 0,
          currency: r.account_currency ?? null,
          syncedAt: new Date(),
        };
        await db
          .insert(schema.adSpendDaily)
          .values({
            id: newId("adSpendDaily"),
            organizationId,
            day: r.date_start,
            campaignId: r.campaign_id,
            adId: r.ad_id,
            ...values,
          })
          .onConflictDoUpdate({
            target: [schema.adSpendDaily.organizationId, schema.adSpendDaily.day, schema.adSpendDaily.adId],
            set: { campaignId: r.campaign_id, ...values },
          });
        rows += 1;
      }
      after = res.paging?.next ? res.paging.cursors?.after : undefined;
      if (!after) break;
    }
  } catch (err) {
    const reason = explainSpendError(err);
    await db
      .update(schema.capiSettings)
      .set({ spendError: reason, updatedAt: new Date() })
      .where(scoped(schema.capiSettings.organizationId, organizationId));
    console.warn(`[gasto] sincronización falló: ${reason}`);
    return { ok: false, reason };
  }

  await db
    .update(schema.capiSettings)
    .set({ spendSyncedAt: new Date(), spendError: null, updatedAt: new Date() })
    .where(scoped(schema.capiSettings.organizationId, organizationId));

  const total = await db
    .select({ cents: sql<number>`coalesce(sum(${schema.adSpendDaily.spendCents}), 0)::bigint`.mapWith(Number) })
    .from(schema.adSpendDaily)
    .where(eq(schema.adSpendDaily.organizationId, organizationId));
  return { ok: true, rows, totalCents: total[0]?.cents ?? 0 };
}

/**
 * Sincronización periódica in-process (sin colas externas): cada 6 h, los
 * últimos días de cada organización con cuenta puesta. Nunca lanza.
 */
const SIX_HOURS = 6 * 3_600_000;
let timer: ReturnType<typeof setInterval> | null = null;

export function startAdSpendScheduler(): void {
  if (timer || !atribucionEnabled()) return;
  const run = async () => {
    try {
      const orgs = await getDb()
        .select({ organizationId: schema.capiSettings.organizationId })
        .from(schema.capiSettings)
        .where(sql`${schema.capiSettings.adAccountId} is not null`);
      for (const o of orgs) await syncAdSpend(o.organizationId);
    } catch (err) {
      console.warn(`[gasto] ronda programada falló: ${(err as Error).message}`);
    }
  };
  // Primera ronda al minuto de arrancar: no compite con el arranque.
  setTimeout(() => void run(), 60_000);
  timer = setInterval(() => void run(), SIX_HOURS);
  timer.unref?.();
}
