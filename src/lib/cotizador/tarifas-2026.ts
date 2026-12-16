/**
 * 905 — Tarifario Logincargo 2026 (MIGCFO01 v01, actualizado 06/04/2026).
 * Copia fiel del PDF "TARIFAS Y CUBRIMIENTO LOGINCARGO 2026". Valores en pesos
 * colombianos enteros. Se actualiza una vez al año con un commit: no hay
 * edición desde la UI a propósito.
 */

export type Destino = {
  id: string;
  nombre: string;
  grupo: "reexpedicion" | "especial";
  /** Mercancía: tarifa plena por caja de 5 a 30 kg. */
  minimo: number;
  /** Mercancía: cada kilo por encima de 30. */
  kiloAd: number;
  /** Doc y paquetes: tarifa 1–2 kg. */
  doc12: number;
  /** Doc y paquetes: cada kilo a partir del 3. */
  docKiloAd: number;
};

const r = (id: string, nombre: string, minimo: number, kiloAd: number, docKiloAd = 1450): Destino => ({
  id,
  nombre,
  grupo: "reexpedicion",
  minimo,
  kiloAd,
  doc12: 5100,
  docKiloAd,
});
const e = (id: string, nombre: string): Destino => ({
  id,
  nombre,
  grupo: "especial",
  minimo: 18000,
  kiloAd: 800,
  doc12: 6300,
  docKiloAd: 1550,
});

export const DESTINOS: readonly Destino[] = [
  r("cartagena", "Cartagena", 10900, 410),
  r("arjona", "Arjona", 10900, 410),
  r("bayunca", "Bayunca", 14550, 580),
  r("clemencia", "Clemencia", 14550, 650),
  r("baru", "Barú", 16000, 650),
  r("loma-arena", "Loma Arena", 14550, 650),
  r("mahates", "Mahates", 14550, 650),
  r("malagana", "Malagana", 14550, 650),
  r("maria-la-baja", "María La Baja", 14550, 650),
  r("pontezuela", "Pontezuela", 14550, 580),
  r("san-estanislao", "San Estanislao", 14550, 650),
  r("santa-ana", "Santa Ana", 16000, 650),
  r("santa-catalina", "Santa Catalina", 14550, 650),
  r("santa-rosa-de-lima", "Santa Rosa de Lima", 14550, 650),
  r("sincerin", "Sincerin", 14550, 650),
  r("soplaviento", "Soplaviento", 21850, 950, 10200),
  r("turbaco", "Turbaco", 10900, 410),
  r("turbana", "Turbana", 14550, 870),
  r("villanueva", "Villanueva", 14550, 650),
  e("olimpica-arjona", "Olímpica (Arjona)"),
  e("campollo-arjona", "Campollo (Arjona)"),
  e("decameron-baru", "Hotel Decameron (Barú)"),
  e("tenaris-tubocaribe", "Tenaris - Tubocaribe"),
];

/** Peso volumétrico = L×A×H (cm) ÷ 2500 (400 kg/m³, terrestre). */
export const FACTOR_VOL = 2500;
/** Desde 5 kg es mercancía; por debajo, doc y paquetes. */
export const KG_MERCANCIA = 5;
/** La tarifa publicada llega a 30 kg por caja. */
export const KG_MAX_CAJA = 30;
export const DESCUENTOS = [0, 5, 10, 12, 15] as const;
/** Seguro: hasta este valor declarado se cobra la tarifa fija… */
export const SEGURO_TOPE_FIJO = 250_000;
export const SEGURO_FIJO = 1_200;
/** …y por encima, este porcentaje del valor declarado (0,05 %, confirmado por el dueño). */
export const SEGURO_PCT = 0.05;
/** Semanas por mes para proyectar (52 / 12). */
export const SEMANAS_MES = 52 / 12;
export const VIGENCIA_DIAS = 30;

export function destinoPorId(id: string): Destino | undefined {
  return DESTINOS.find((d) => d.id === id);
}
