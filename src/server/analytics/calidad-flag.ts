/**
 * 901 — Bloques propios de Resultados (calidad de contactos, origen según la
 * ficha, inversión publicitaria). Bandera `RESULTADOS_CALIDAD`, apagada por
 * defecto: en esta flota solo se enciende en Logincargo. Apagada, las rutas
 * responden 404 y Resultados se ve como siempre.
 */
const ON = new Set(["on", "1", "true", "si", "sí", "yes"]);

export function calidadEnabled(): boolean {
  return ON.has((process.env.RESULTADOS_CALIDAD ?? "").trim().toLowerCase());
}

/**
 * Lo invertido en Meta (gasto y costos por resultado) es solo del dueño: a los
 * demás el servidor ni siquiera se lo envía.
 */
export function canSeeSpend(role: string | null | undefined): boolean {
  return role === "owner";
}
