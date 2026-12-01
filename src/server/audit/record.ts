import { AsyncLocalStorage } from "node:async_hooks";
import { asc, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { clientIp } from "@/lib/rate-limit";
import { GENESIS, hashRow, type ChainRow } from "./chain";
import { auditoriaEnabled } from "./flag";
import { redact } from "./redact";

/**
 * 900 — La única puerta que escribe en `audit_event`.
 *
 * Nunca lanza: la auditoría es un módulo opcional y su fallo jamás puede
 * costar la operación del CRM (Constitución II). Un fallo queda en el log y en
 * el contador `auditFailures`, que la pantalla muestra.
 */

export type ActorType = "usuario" | "agente" | "asesor" | "whatsapp_app" | "sistema";
export type Origin = "web" | "bot_api" | "webhook" | "worker" | "historico";

export type Actor = { type: ActorType; userId?: string | null; label?: string };

type Ctx = { actor: Actor; origin: Origin; ip: string | null; ua: string | null; recorded: boolean };

/** Quién está actuando en esta petición (lo fija `withAuth`). */
export const auditContext = new AsyncLocalStorage<Ctx>();

export function contextFromRequest(req: Request | null, actor: Actor, origin: Origin): Ctx {
  return {
    actor,
    origin,
    ip: req ? clientIp(req.headers) : null,
    ua: req?.headers.get("user-agent")?.slice(0, 300) ?? null,
    recorded: false,
  };
}

/** Actor de una llamada de `/api/bot/*`: Lía, o el asesor si Nea lo declara. */
export function botActor(req: Request): Actor {
  const h = req.headers.get("x-actor") ?? "";
  const m = /^asesor:(\+?\d{6,15})$/.exec(h.trim());
  if (m) return { type: "asesor", label: `Asesor por WhatsApp +${m[1]!.replace(/^\+/, "")}` };
  return { type: "agente" };
}

export let auditFailures = 0;

export type AuditInput = {
  organizationId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  entityLabel?: string | null;
  contactId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  /** Si no se da, el de la petición en curso; si no hay, "sistema". */
  actor?: Actor;
  origin?: Origin;
  req?: Request | null;
};

export async function recordAudit(input: AuditInput): Promise<void> {
  if (!auditoriaEnabled()) return;
  const ctx = auditContext.getStore();
  if (ctx) ctx.recorded = true;
  try {
    const actor = input.actor ?? ctx?.actor ?? { type: "sistema" };
    const origin = input.origin ?? ctx?.origin ?? "worker";
    const db = getDb();
    const [actorLabel, entity] = await Promise.all([
      actorLabelFor(input.organizationId, actor),
      input.entityLabel !== undefined && input.contactId !== undefined
        ? { label: input.entityLabel, contactId: input.contactId }
        : resolveEntity(input.organizationId, input.entityType, input.entityId ?? null),
    ]);
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${"audit:" + input.organizationId}))`
      );
      let last = await lastLink(tx, input.organizationId);
      if (!last) last = await sembrarHistorico(tx, input.organizationId);
      const rows = (await tx.execute(
        sql`select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as t`
      )) as unknown as { t: string }[];
      const row: ChainRow = {
        id: newId("auditEvent"),
        organizationId: input.organizationId,
        seq: (last?.seq ?? 0) + 1,
        occurredAt: new Date(rows[0]!.t),
        actorType: actor.type,
        actorUserId: actor.userId ?? null,
        actorLabel,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        entityLabel: input.entityLabel ?? entity.label ?? null,
        contactId: input.contactId ?? entity.contactId ?? null,
        before: redact(input.before),
        after: redact(input.after),
        reason: input.reason ?? null,
        origin,
        ip: input.req ? clientIp(input.req.headers) : ctx?.ip ?? null,
        userAgent: input.req?.headers.get("user-agent")?.slice(0, 300) ?? ctx?.ua ?? null,
        prevHash: last?.hash ?? GENESIS,
      };
      await tx.insert(schema.auditEvent).values({
        ...row,
        actorType: row.actorType as ActorType,
        origin: row.origin as Origin,
        hash: hashRow(row),
      });
    });
  } catch (err) {
    auditFailures += 1;
    console.error("[auditoria] no se pudo registrar", input.action, (err as Error).message);
  }
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

async function lastLink(tx: Tx, organizationId: string) {
  const r = await tx
    .select({ seq: schema.auditEvent.seq, hash: schema.auditEvent.hash })
    .from(schema.auditEvent)
    .where(scoped(schema.auditEvent.organizationId, organizationId))
    .orderBy(desc(schema.auditEvent.seq))
    .limit(1);
  return r[0] ?? null;
}

/**
 * Primer registro de la organización: antes de él se importa el historial de
 * etapas que ya existía (`lead_stage_event`), marcado `historico`. Así la
 * auditoría arranca con lo que pasó antes de encenderla.
 */
async function sembrarHistorico(tx: Tx, organizationId: string) {
  const ev = schema.leadStageEvent;
  const hist = await tx
    .select({
      id: ev.id,
      leadId: ev.leadId,
      contactId: ev.contactId,
      contactName: schema.contact.name,
      waIdentity: schema.contact.waIdentity,
      from: ev.fromStageName,
      to: ev.toStageName,
      at: ev.occurredAt,
      source: ev.source,
      actorUserId: ev.actorUserId,
      userName: schema.user.name,
      userEmail: schema.user.email,
      lossReason: ev.lossReason,
      lossNote: ev.lossNote,
    })
    .from(ev)
    .leftJoin(schema.contact, eq(schema.contact.id, ev.contactId))
    .leftJoin(schema.user, eq(schema.user.id, ev.actorUserId))
    .where(scoped(ev.organizationId, organizationId))
    .orderBy(asc(ev.occurredAt), asc(ev.id));

  const agente = await agentLabel(organizationId);
  let prev = GENESIS;
  let seq = 0;
  for (const h of hist) {
    seq += 1;
    const actor: Actor = h.actorUserId
      ? { type: "usuario", userId: h.actorUserId, label: userLabel(h.userName, h.userEmail) }
      : h.source === "bot"
        ? { type: "agente", label: agente }
        : { type: "sistema", label: "Sistema" };
    const row: ChainRow = {
      id: newId("auditEvent"),
      organizationId,
      seq,
      occurredAt: h.at,
      actorType: actor.type,
      actorUserId: actor.userId ?? null,
      actorLabel: actor.label ?? "Sistema",
      action: h.from === null ? "lead.creado" : "lead.etapa_cambiada",
      entityType: "lead",
      entityId: h.leadId,
      entityLabel: h.contactName || h.waIdentity || null,
      contactId: h.contactId,
      before: h.from === null ? null : { etapa: h.from },
      after: { etapa: h.to },
      reason: [h.lossReason, h.lossNote].filter(Boolean).join(" · ") || null,
      origin: "historico",
      ip: null,
      userAgent: null,
      prevHash: prev,
    };
    const hash = hashRow(row);
    await tx.insert(schema.auditEvent).values({
      ...row,
      actorType: row.actorType as ActorType,
      origin: "historico",
      hash,
    });
    prev = hash;
  }
  return seq === 0 ? null : { seq, hash: prev };
}

function userLabel(name: string | null, email: string | null): string {
  if (name && email) return `${name} <${email}>`;
  return name || email || "Usuario eliminado";
}

const agentLabels = new Map<string, string>();

async function agentLabel(organizationId: string): Promise<string> {
  const cached = agentLabels.get(organizationId);
  if (cached) return cached;
  const r = await getDb()
    .select({ name: schema.agentProfile.name })
    .from(schema.agentProfile)
    .where(scoped(schema.agentProfile.organizationId, organizationId))
    .limit(1);
  const label = `${r[0]?.name ?? "Agente"} (agente IA)`;
  agentLabels.set(organizationId, label);
  return label;
}

async function actorLabelFor(organizationId: string, actor: Actor): Promise<string> {
  if (actor.label) return actor.label;
  switch (actor.type) {
    case "agente":
      return agentLabel(organizationId);
    case "whatsapp_app":
      return "WhatsApp Business (teléfono)";
    case "sistema":
      return "Sistema";
    default: {
      if (!actor.userId) return "Desconocido";
      const r = await getDb()
        .select({ name: schema.user.name, email: schema.user.email })
        .from(schema.user)
        .where(eq(schema.user.id, actor.userId))
        .limit(1);
      return userLabel(r[0]?.name ?? null, r[0]?.email ?? null);
    }
  }
}

/** Nombre legible y contacto de lo que se tocó, para leer la bitácora sin saltar. */
async function resolveEntity(
  organizationId: string,
  entityType: string,
  entityId: string | null
): Promise<{ label: string | null; contactId: string | null }> {
  if (!entityId) return { label: null, contactId: null };
  const db = getDb();
  const ct = schema.contact;
  let contactId: string | null = null;
  if (entityType === "contact") contactId = entityId;
  else if (entityType === "conversation") {
    const r = await db
      .select({ c: schema.conversation.contactId })
      .from(schema.conversation)
      .where(scoped(schema.conversation.organizationId, organizationId, eq(schema.conversation.id, entityId)))
      .limit(1);
    contactId = r[0]?.c ?? null;
  } else if (entityType === "lead") {
    const r = await db
      .select({ c: schema.lead.contactId })
      .from(schema.lead)
      .where(scoped(schema.lead.organizationId, organizationId, eq(schema.lead.id, entityId)))
      .limit(1);
    contactId = r[0]?.c ?? null;
  } else if (entityType === "booking") {
    const r = await db
      .select({ c: schema.booking.contactId })
      .from(schema.booking)
      .where(scoped(schema.booking.organizationId, organizationId, eq(schema.booking.id, entityId)))
      .limit(1);
    contactId = r[0]?.c ?? null;
  }
  if (!contactId) return { label: null, contactId: null };
  const r = await db
    .select({ name: ct.name, wa: ct.waIdentity })
    .from(ct)
    .where(scoped(ct.organizationId, organizationId, eq(ct.id, contactId)))
    .limit(1);
  return { label: r[0]?.name || r[0]?.wa || null, contactId };
}
