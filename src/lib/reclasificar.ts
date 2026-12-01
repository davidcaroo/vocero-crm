import type { LossReason } from "@/lib/types";

/**
 * 901 — Motivo real de un perdido a partir de su nota escrita a mano.
 *
 * Reglas armadas sobre las notas reales de Logincargo («solicita trabajo»,
 * «vincular vehículo», «op en Bogotá», «se va a buzón»…). En orden: la primera
 * que coincide gana, y van de lo más específico a lo más general. Sin
 * coincidencia → null (se queda como está). Probadas en
 * tests/unit/reclasificar.test.ts.
 */
/** Ciudades y zonas fuera de la operación (se recoge solo en Cartagena). */
const FUERA =
  /bogot|\bbta\b|quilla|medell|\bmed\b|monteri|valledupar|c[uú]cuta|santa marta|c[oó]rdoba|neiva|cauca|tumaco|sincelejo|rionegro|\bmeta\b|sur occidente|venezuela|plato|costa colombia|interior/i;
/** «Pide operación / recogida» sin decir dónde: fuera solo si no es Cartagena. */
const PIDE_OPERACION = /recog|reco?jan|\bop(e|er)?\b|operaci|despacha desde/i;
const LOCAL = /cartagena|bol[ií]var/i;

const RULES: [(t: string) => boolean, LossReason][] = [
  [(t) => /trabaj|emple|practica|hoja de vida|manejar un veh|conductor/i.test(t), "busca_empleo"],
  [(t) => /vincul|ofrec|tiene (un )?carro|carro para|tercerizar|cargue y descargue/i.test(t), "ofrece_servicios"],
  [(t) => FUERA.test(t) || (PIDE_OPERACION.test(t) && !LOCAL.test(t)), "fuera_cobertura"],
  [
    (t) => /mudanza|fumigaci|domicili|refrigerad|congelad|alquiler de veh|contrataci[oó]n de veh/i.test(t),
    "servicio_no_ofrecido",
  ],
  // «transportadora» y sus variantes escritas a la carrera (transportaora…).
  [(t) => /tran\w*ora\b/i.test(t), "eligio_otro"],
  [(t) => /no (est[aá] )?interesad|no le interesa|no solicita/i.test(t), "no_interesado"],
  [(t) => /contest|contetsa|buz|buxon|biuzon|inac?ctiv|inacativ|no responde/i.test(t), "nunca_contesto"],
];

/** Motivos que se pueden reemplazar por uno más preciso. */
const REEMPLAZABLES = new Set<LossReason>(["otro", "no_es_perfil", "nunca_contesto"]);
/** Un «nunca contestó» solo se cambia si la nota dice algo más concreto. */
const CONCRETOS = new Set<LossReason>([
  "busca_empleo",
  "ofrece_servicios",
  "fuera_cobertura",
  "servicio_no_ofrecido",
]);

export function motivoDeLaNota(nota: string | null | undefined): LossReason | null {
  const t = (nota ?? "").trim();
  if (!t) return null;
  for (const [coincide, motivo] of RULES) if (coincide(t)) return motivo;
  return null;
}

/** El motivo propuesto, o null si no hay nada mejor que el que ya tiene. */
export function propuestaDeMotivo(
  actual: LossReason | null,
  nota: string | null | undefined
): LossReason | null {
  if (actual && !REEMPLAZABLES.has(actual)) return null;
  const nuevo = motivoDeLaNota(nota);
  if (!nuevo || nuevo === actual) return null;
  if (actual === "nunca_contesto" && !CONCRETOS.has(nuevo)) return null;
  return nuevo;
}
