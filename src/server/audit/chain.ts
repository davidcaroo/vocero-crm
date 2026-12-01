import { createHash } from "node:crypto";

/**
 * 900 — Cadena de integridad de la bitácora.
 *
 * Cada fila guarda el hash de la anterior y el suyo propio:
 * `hash = sha256(prevHash + canónico(fila))`. Cambiar una coma de un registro
 * viejo rompe su hash y el de todos los que siguen, así que "Verificar" señala
 * el primer eslabón alterado. Puro y sin BD, para poder probarlo solo.
 */

export const GENESIS = "0".repeat(64);

export type ChainRow = {
  id: string;
  organizationId: string;
  seq: number;
  occurredAt: Date;
  actorType: string;
  actorUserId: string | null;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId: string | null;
  entityLabel: string | null;
  contactId: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  origin: string;
  ip: string | null;
  userAgent: string | null;
  prevHash: string;
};

/** JSON con llaves ordenadas: jsonb reordena al guardar, esto no depende de eso. */
export function canonical(value: unknown): string {
  if (value === undefined || value === null) return "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Solo los campos de `ChainRow`, nombrados uno a uno: una fila de BD trae
 *  además su propio `hash`, que no puede entrar a calcularse a sí mismo. */
export function hashRow(r: ChainRow): string {
  const body = canonical({
    id: r.id,
    organizationId: r.organizationId,
    seq: r.seq,
    occurredAt: r.occurredAt.toISOString(),
    actorType: r.actorType,
    actorUserId: r.actorUserId,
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
    userAgent: r.userAgent,
  });
  return createHash("sha256").update(r.prevHash + body).digest("hex");
}

export type VerifyResult =
  | { ok: true; total: number }
  | { ok: false; total: number; brokenSeq: number; problem: string };

/** Recorre la cadena en orden de `seq`. */
export function verifyRows(rows: (ChainRow & { hash: string })[]): VerifyResult {
  let prev = GENESIS;
  let expectedSeq = 1;
  for (const r of rows) {
    if (r.seq !== expectedSeq) {
      return { ok: false, total: rows.length, brokenSeq: expectedSeq, problem: "falta un registro" };
    }
    if (r.prevHash !== prev) {
      return { ok: false, total: rows.length, brokenSeq: r.seq, problem: "el enlace con el anterior no coincide" };
    }
    if (hashRow(r) !== r.hash) {
      return { ok: false, total: rows.length, brokenSeq: r.seq, problem: "el contenido fue alterado" };
    }
    prev = r.hash;
    expectedSeq += 1;
  }
  return { ok: true, total: rows.length };
}
