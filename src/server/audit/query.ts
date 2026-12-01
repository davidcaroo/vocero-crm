import { asc, desc, eq, gte, like, lt, type SQL } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { actionLabel, auditSummary, formatBogota, isoBogota, type AuditEventDto } from "@/lib/audit";
import { verifyRows, type VerifyResult } from "./chain";

const t = schema.auditEvent;

export type AuditFilters = {
  /** `YYYY-MM-DD` en hora de Bogotá, inclusivos. */
  from?: string;
  to?: string;
  actorType?: string;
  actor?: string;
  action?: string;
  contactId?: string;
  /** Paginación: registros con `seq` menor que este. */
  beforeSeq?: number;
};

/** Medianoche de Bogotá (UTC-5) de un `YYYY-MM-DD`, en UTC. */
function bogotaMidnight(day: string, plusDays = 0): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T05:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + plusDays);
  return d;
}

function where(organizationId: string, f: AuditFilters): SQL {
  const from = f.from ? bogotaMidnight(f.from) : null;
  const to = f.to ? bogotaMidnight(f.to, 1) : null;
  return scoped(
    t.organizationId,
    organizationId,
    from ? gte(t.occurredAt, from) : undefined,
    to ? lt(t.occurredAt, to) : undefined,
    f.actorType ? eq(t.actorType, f.actorType as AuditEventDto["actorType"]) : undefined,
    f.actor ? eq(t.actorLabel, f.actor) : undefined,
    // Escapados, no borrados: los códigos de acción llevan «_» (lead.etapa_cambiada).
    f.action ? like(t.action, `${f.action.replace(/[\\%_]/g, "\\$&")}%`) : undefined,
    f.contactId ? eq(t.contactId, f.contactId) : undefined,
    f.beforeSeq ? lt(t.seq, f.beforeSeq) : undefined
  );
}

function toDto(r: typeof t.$inferSelect): AuditEventDto {
  return {
    id: r.id,
    seq: r.seq,
    occurredAt: r.occurredAt.toISOString(),
    actorType: r.actorType,
    actorLabel: r.actorLabel,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    entityLabel: r.entityLabel,
    contactId: r.contactId,
    before: r.before,
    after: r.after,
    reason: r.reason,
    origin: r.origin,
    ip: r.ip,
    hash: r.hash,
  };
}

export async function listAudit(organizationId: string, f: AuditFilters, limit = 100) {
  const rows = await getDb()
    .select()
    .from(t)
    .where(where(organizationId, f))
    .orderBy(desc(t.seq))
    .limit(limit + 1);
  return {
    events: rows.slice(0, limit).map(toDto),
    nextBeforeSeq: rows.length > limit ? rows[limit - 1]!.seq : null,
  };
}

export async function hasAudit(organizationId: string): Promise<boolean> {
  const r = await getDb()
    .select({ id: t.id })
    .from(t)
    .where(scoped(t.organizationId, organizationId))
    .limit(1);
  return r.length > 0;
}

/** Quiénes aparecen en la bitácora, para el filtro. */
export async function auditActors(organizationId: string) {
  const rows = await getDb()
    .selectDistinct({ label: t.actorLabel, type: t.actorType })
    .from(t)
    .where(scoped(t.organizationId, organizationId))
    .orderBy(asc(t.actorLabel));
  return rows;
}

export async function verifyAudit(organizationId: string): Promise<VerifyResult> {
  const rows = await getDb()
    .select()
    .from(t)
    .where(scoped(t.organizationId, organizationId))
    .orderBy(asc(t.seq));
  return verifyRows(rows);
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  // Evita que una hoja de cálculo ejecute una celda como fórmula.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export async function auditCsv(organizationId: string, f: AuditFilters): Promise<string> {
  const rows = await getDb()
    .select()
    .from(t)
    .where(where(organizationId, f))
    .orderBy(asc(t.seq));
  const head = [
    "seq", "fecha_hora_bogota", "iso_bogota", "iso_utc", "quien_tipo", "quien", "accion",
    "accion_codigo", "sobre", "detalle", "motivo", "antes", "despues", "origen", "ip",
    "hash_anterior", "hash",
  ];
  const lines = rows.map((r) =>
    [
      r.seq,
      formatBogota(r.occurredAt),
      isoBogota(r.occurredAt),
      r.occurredAt.toISOString(),
      r.actorType,
      r.actorLabel,
      actionLabel(r.action),
      r.action,
      r.entityLabel,
      auditSummary(r),
      r.reason,
      r.before,
      r.after,
      r.origin,
      r.ip,
      r.prevHash,
      r.hash,
    ].map(csvCell).join(",")
  );
  // BOM: Excel abre el UTF-8 con tildes bien.
  return "﻿" + [head.join(","), ...lines].join("\r\n");
}
