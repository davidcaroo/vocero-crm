/**
 * 900 — Auditoría: módulo opcional (patrón ADR-001). Apagado por defecto; en
 * esta flota solo se enciende en Logincargo. Apagado, nada se escribe y la
 * superficie responde 404. La migración se aplica igual (tabla vacía, inerte).
 */
const ON_VALUES = new Set(["on", "1", "true", "si", "sí", "yes"]);

export function auditoriaEnabled(): boolean {
  return ON_VALUES.has((process.env.AUDITORIA ?? "").trim().toLowerCase());
}

/** Solo el dueño de la cuenta ve la auditoría. */
export function canSeeAudit(role: string): boolean {
  return auditoriaEnabled() && role === "owner";
}
