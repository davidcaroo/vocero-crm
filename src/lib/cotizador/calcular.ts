import { z } from "zod";
import {
  DESCUENTOS,
  destinoPorId,
  FACTOR_VOL,
  KG_MAX_CAJA,
  KG_MERCANCIA,
  SEGURO_FIJO,
  SEGURO_PCT,
  SEGURO_TOPE_FIJO,
  SEMANAS_MES,
  type Destino,
} from "./tarifas-2026";

/**
 * 905 — Motor del cotizador. Puro: lo usa el cliente para la vista en vivo y
 * el servidor para lo que se guarda (nunca se guardan totales del cliente).
 *
 * Reglas Logincargo (confirmadas por el dueño):
 * - Peso de cada caja = mayor entre físico y volumétrico (L×A×H ÷ 2500).
 * - Se promedia el peso de todas las cajas del envío (kilos con decimales) y
 *   se cotiza UNA caja promedio: de 5 a 30 kg paga la tarifa plena; por encima
 *   de 30, cada kilo extra a `kiloAd`. Flete = caja promedio × nº de cajas.
 * - Seguro sobre el valor declarado (lo pone siempre el cliente): hasta
 *   $250.000, $1.200 fijos; por encima, 0,05 % del valor.
 */

// Medidas en 0 = "no se conocen": el volumétrico da 0 y se cobra el kilo físico.
export const cajaSchema = z.object({
  largo: z.number().min(0).max(500),
  ancho: z.number().min(0).max(500),
  alto: z.number().min(0).max(500),
  pesoKg: z.number().positive().max(1000),
  cantidad: z.number().int().positive().max(10000),
});

export const cotizacionInputSchema = z.object({
  destinoId: z.string().refine((id) => !!destinoPorId(id), "Destino desconocido"),
  cajas: z.array(cajaSchema).min(1).max(20),
  enviosSemana: z.number().positive().max(100000),
  /** Valor declarado de la mercancía POR ENVÍO. Obligatorio: lo da el cliente. */
  valorDeclarado: z.number().positive("El cliente debe declarar el valor").max(10_000_000_000),
  descuentoPct: z.number().refine((d) => (DESCUENTOS as readonly number[]).includes(d)),
});

export type Caja = z.infer<typeof cajaSchema>;
export type CotizacionInput = z.infer<typeof cotizacionInputSchema>;

export type LineaCaja = Caja & {
  pesoVolKg: number;
  /** Mayor entre físico y volumétrico, de UNA caja. */
  pesoCobrableKg: number;
};

export type CotizacionResultado = {
  destino: Destino;
  lineas: LineaCaja[];
  cajasPorEnvio: number;
  kgTotal: number;
  /** Peso de la caja promedio (kgTotal ÷ cajas). */
  kgPromedio: number;
  tipo: "mercancia" | "doc";
  /** Flete de la caja promedio, antes de descuento. */
  fleteCajaPromedio: number;
  fleteBruto: number;
  descuento: number;
  fleteNeto: number;
  seguro: number;
  porEnvio: number;
  porSemana: number;
  porMes: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Flete de una caja de `kg` kilos (admite decimales). */
export function fleteCaja(d: Destino, kg: number): number {
  if (kg < KG_MERCANCIA) return d.doc12 + Math.max(0, kg - 2) * d.docKiloAd;
  return d.minimo + Math.max(0, kg - KG_MAX_CAJA) * d.kiloAd;
}

export function seguroPorValor(valor: number): number {
  if (valor <= 0) return 0;
  return valor <= SEGURO_TOPE_FIJO ? SEGURO_FIJO : Math.round((valor * SEGURO_PCT) / 100);
}

export function calcularCotizacion(input: CotizacionInput): CotizacionResultado {
  const destino = destinoPorId(input.destinoId);
  if (!destino) throw new Error("Destino desconocido");

  const lineas = input.cajas.map((c): LineaCaja => {
    const pesoVolKg = r2((c.largo * c.ancho * c.alto) / FACTOR_VOL);
    return { ...c, pesoVolKg, pesoCobrableKg: Math.max(c.pesoKg, pesoVolKg) };
  });

  const cajasPorEnvio = lineas.reduce((s, l) => s + l.cantidad, 0);
  const kgTotal = r2(lineas.reduce((s, l) => s + l.pesoCobrableKg * l.cantidad, 0));
  const kgPromedio = r2(kgTotal / cajasPorEnvio);
  const fleteCajaPromedio = r2(fleteCaja(destino, kgPromedio));
  const fleteBruto = Math.round(fleteCajaPromedio * cajasPorEnvio);
  const descuento = Math.round((fleteBruto * input.descuentoPct) / 100);
  const fleteNeto = fleteBruto - descuento;
  const seguro = seguroPorValor(input.valorDeclarado);
  const porEnvio = fleteNeto + seguro;

  return {
    destino,
    lineas,
    cajasPorEnvio,
    kgTotal,
    kgPromedio,
    tipo: kgPromedio < KG_MERCANCIA ? "doc" : "mercancia",
    fleteCajaPromedio,
    fleteBruto,
    descuento,
    fleteNeto,
    seguro,
    porEnvio,
    porSemana: Math.round(porEnvio * input.enviosSemana),
    porMes: Math.round(porEnvio * input.enviosSemana * SEMANAS_MES),
  };
}

export function formatoCop(n: number): string {
  return `$ ${n.toLocaleString("es-CO", { maximumFractionDigits: 2 })}`;
}

export function formatoKg(n: number): string {
  return `${n.toLocaleString("es-CO", { maximumFractionDigits: 2 })} kg`;
}

/** "40×30×30 cm", o "sin medidas" si falta alguna (se cobra por kilo físico). */
export function textoMedidas(c: { largo: number; ancho: number; alto: number }): string {
  return c.largo && c.ancho && c.alto ? `${c.largo}×${c.ancho}×${c.alto} cm` : "sin medidas";
}

/** Texto de la propuesta para WhatsApp (formato *negrita* de WA). */
export function textoWhatsApp(r: CotizacionResultado, input: CotizacionInput, numero: string, nombre?: string | null): string {
  const lineas = r.lineas.map(
    (l) => `• ${l.cantidad} caja(s) ${textoMedidas(l)}, ${formatoKg(l.pesoKg)} → cobra ${formatoKg(l.pesoCobrableKg)} c/u`
  );
  return [
    `*Cotización ${numero} — Logincargo*`,
    nombre ? `Cliente: ${nombre}` : null,
    `Destino: ${r.destino.nombre}`,
    "",
    ...lineas,
    `Total ${formatoKg(r.kgTotal)} en ${r.cajasPorEnvio} caja(s): promedio ${formatoKg(r.kgPromedio)} por caja → ${formatoCop(r.fleteCajaPromedio)} c/u`,
    "",
    `Flete por envío: ${formatoCop(r.fleteBruto)}`,
    input.descuentoPct > 0 ? `Descuento ${input.descuentoPct}%: -${formatoCop(r.descuento)}` : null,
    `Valor declarado: ${formatoCop(input.valorDeclarado)}`,
    `Seguro: ${formatoCop(r.seguro)}`,
    `*Total por envío: ${formatoCop(r.porEnvio)}*`,
    `Con ${input.enviosSemana} envío(s) por semana:`,
    `• Semana: ${formatoCop(r.porSemana)}`,
    `• Mes (aprox.): ${formatoCop(r.porMes)}`,
    "",
    "Peso cobrable = mayor entre físico y volumétrico (L×A×H ÷ 2500). Vigencia 30 días.",
  ]
    .filter((x) => x !== null)
    .join("\n");
}
