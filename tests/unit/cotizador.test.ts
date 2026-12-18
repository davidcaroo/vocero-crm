import { describe, expect, it } from "vitest";
import {
  calcularCotizacion,
  cotizacionInputSchema,
  seguroPorValor,
  textoMedidas,
  type Caja,
  type CotizacionInput,
} from "@/lib/cotizador/calcular";
import { DESTINOS } from "@/lib/cotizador/tarifas-2026";

// Caja pequeña: su volumétrico (0,4 kg) nunca gana, cobra el peso físico.
const caja = (pesoKg: number, cantidad = 1): Caja => ({ largo: 10, ancho: 10, alto: 10, pesoKg, cantidad });

const base: CotizacionInput = {
  destinoId: "cartagena",
  cajas: [caja(12)],
  enviosSemana: 1,
  valorDeclarado: 100_000,
  descuentoPct: 0,
};

describe("cotizador Logincargo", () => {
  it("tiene los 23 destinos del PDF", () => expect(DESTINOS).toHaveLength(23));

  it("de 5 a 30 kg es tarifa plena: Cartagena 12 kg y 30 kg = $10.900", () => {
    expect(calcularCotizacion(base).fleteBruto).toBe(10900);
    expect(calcularCotizacion({ ...base, cajas: [caja(30)] }).fleteBruto).toBe(10900);
  });

  it("caja de 45 kg = 10.900 + 15 × 410", () => {
    expect(calcularCotizacion({ ...base, cajas: [caja(45)] }).fleteBruto).toBe(10900 + 15 * 410);
  });

  it("4 cajas que suman 180 kg: promedio 45 kg, flete × 4", () => {
    const r = calcularCotizacion({ ...base, cajas: [caja(60), caja(40), caja(50), caja(30)] });
    expect(r.kgTotal).toBe(180);
    expect(r.kgPromedio).toBe(45);
    expect(r.fleteCajaPromedio).toBe(17050);
    expect(r.fleteBruto).toBe(17050 * 4);
  });

  it("promedio con decimales: 181 kg / 4 = 45,25 kg → 10.900 + 15,25 × 410", () => {
    const r = calcularCotizacion({ ...base, cajas: [caja(61), caja(40), caja(50), caja(30)] });
    expect(r.kgPromedio).toBe(45.25);
    expect(r.fleteCajaPromedio).toBe(17152.5);
    expect(r.fleteBruto).toBe(68610);
  });

  it("cobra el volumétrico cuando es mayor: 40×30×30 de 5 kg cobra 14,4 kg", () => {
    const r = calcularCotizacion({ ...base, cajas: [{ largo: 40, ancho: 30, alto: 30, pesoKg: 5, cantidad: 1 }] });
    expect(r.lineas[0]!.pesoCobrableKg).toBe(14.4);
  });

  it("seguro: hasta $250.000 son $1.200; por encima, 0,05 %", () => {
    expect(seguroPorValor(100_000)).toBe(1200);
    expect(seguroPorValor(250_000)).toBe(1200);
    expect(seguroPorValor(1_000_000)).toBe(500);
    expect(seguroPorValor(10_000_000)).toBe(5000);
  });

  it("descuento solo sobre el flete; seguro se suma después", () => {
    const r = calcularCotizacion({ ...base, cajas: [caja(45)], descuentoPct: 10 });
    expect(r.descuento).toBe(Math.round(17050 * 0.1));
    expect(r.porEnvio).toBe(17050 - r.descuento + 1200);
  });

  it("doc y paquetes: 1,5 kg = 5.100; Soplaviento 4 kg = 5.100 + 2 × 10.200", () => {
    expect(calcularCotizacion({ ...base, cajas: [caja(1.5)] }).fleteBruto).toBe(5100);
    expect(calcularCotizacion({ ...base, destinoId: "soplaviento", cajas: [caja(4)] }).fleteBruto).toBe(5100 + 2 * 10200);
  });

  it("proyecta semana y mes", () => {
    const r = calcularCotizacion({ ...base, enviosSemana: 60 });
    expect(r.porSemana).toBe(r.porEnvio * 60);
    expect(r.porMes).toBe(Math.round(r.porEnvio * 60 * (52 / 12)));
  });

  it("sin medidas (en 0) cobra solo el kilo físico: 45 kg = 10.900 + 15 × 410", () => {
    const sinMedidas: Caja = { largo: 0, ancho: 0, alto: 0, pesoKg: 45, cantidad: 1 };
    const input = { ...base, cajas: [sinMedidas] };
    expect(cotizacionInputSchema.safeParse(input).success).toBe(true);
    const r = calcularCotizacion(input);
    expect(r.lineas[0]?.pesoVolKg).toBe(0);
    expect(r.fleteBruto).toBe(10900 + 15 * 410);
    expect(textoMedidas(sinMedidas)).toBe("sin medidas");
    expect(textoMedidas({ largo: 40, ancho: 30, alto: 30 })).toBe("40×30×30 cm");
  });

  it("exige valor declarado y rechaza descuentos y destinos fuera de lista", () => {
    expect(cotizacionInputSchema.safeParse({ ...base, valorDeclarado: 0 }).success).toBe(false);
    expect(cotizacionInputSchema.safeParse({ ...base, descuentoPct: 20 }).success).toBe(false);
    expect(cotizacionInputSchema.safeParse({ ...base, destinoId: "bogota" }).success).toBe(false);
  });
});
