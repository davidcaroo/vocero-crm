/**
 * 900 — Lo que entra a la bitácora jamás lleva secretos (Constitución I).
 * Un token, una key o una contraseña quedan como "[cambiado]": se sabe que
 * alguien los tocó, no cuáles son. Los textos largos se recortan.
 */

const SECRETO = /token|secret|password|contrase|apikey|api_key|clave|credential|^key$/i;
const MAX_TEXTO = 500;

export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;
  if (depth > 5) return "[…]";
  if (typeof value === "string") {
    return value.length > MAX_TEXTO ? `${value.slice(0, MAX_TEXTO)}…` : value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    const arr = value.slice(0, 50).map((v) => redact(v, depth + 1));
    return value.length > 50 ? [...arr, `… y ${value.length - 50} más`] : arr;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = SECRETO.test(k) ? "[cambiado]" : redact(v, depth + 1);
    }
    return out;
  }
  return String(value);
}
