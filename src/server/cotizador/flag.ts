/** 905 — Cotizador: módulo opcional (patrón ADR-001), apagado por defecto. */
const ON_VALUES = new Set(["on", "1", "true", "si", "sí", "yes"]);

export function cotizadorEnabled(): boolean {
  return ON_VALUES.has((process.env.COTIZADOR ?? "").trim().toLowerCase());
}
