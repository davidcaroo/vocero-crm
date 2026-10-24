import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  describeMetaError,
  purchaseCustomData,
  toConversionActivityRow,
} from "@/server/attribution/conversions";

/**
 * 016 — Las piezas puras del reporte de conversiones y dos guardarraíles que
 * se leen del código fuente porque afirman AUSENCIA (que algo no se llama),
 * y eso no se observa desde fuera.
 */

describe("purchaseCustomData", () => {
  it("convierte centavos a unidades de la moneda", () => {
    // La base protege el dinero en centavos enteros; Meta espera unidades.
    expect(purchaseCustomData({ amountCents: 45050, currency: "MXN" })).toEqual({
      lead_stage: "won",
      value: 450.5,
      currency: "MXN",
    });
  });

  it("sin monto, la venta se cuenta pero SIN precio", () => {
    // `value: 0` no significa "no sé cuánto": le enseñaría al optimizador que
    // las ventas de este negocio valen nada.
    expect(purchaseCustomData({ amountCents: null, currency: "MXN" })).toEqual({
      lead_stage: "won",
    });
    expect(purchaseCustomData({ amountCents: 0, currency: "MXN" })).toEqual({
      lead_stage: "won",
    });
  });

  it("un monto negativo tampoco inventa un valor", () => {
    expect(purchaseCustomData({ amountCents: -100, currency: "MXN" })).toEqual({
      lead_stage: "won",
    });
  });

  it("sin moneda capturada, manda el valor sin moneda antes que inventarla", () => {
    expect(purchaseCustomData({ amountCents: 12300, currency: null })).toEqual({
      lead_stage: "won",
      value: 123,
    });
  });
});

describe("toConversionActivityRow", () => {
  const base = {
    id: "cve_1",
    conversationId: "cv_1",
    eventName: "QualifiedLead",
    error: null,
    fbTraceId: "Aki1",
    contactName: "Marina",
    adHeadline: "Kit de verano",
    createdAt: new Date("2026-08-28T10:00:00.000Z"),
  };

  it("muestra el momento del ENVÍO cuando lo hubo", () => {
    const row = toConversionActivityRow({
      ...base,
      status: "sent",
      sentAt: new Date("2026-08-28T10:05:00.000Z"),
    });
    expect(row.at).toBe("2026-08-28T10:05:00.000Z");
    expect(row.adHeadline).toBe("Kit de verano");
  });

  it("y el de creación cuando no salió", () => {
    const row = toConversionActivityRow({
      ...base,
      status: "skipped",
      sentAt: null,
      error: "sin ctwa_clid",
    });
    expect(row.at).toBe("2026-08-28T10:00:00.000Z");
    // El motivo se conserva tal cual: es la respuesta a "¿por qué este lead no
    // aparece en Meta?".
    expect(row.error).toBe("sin ctwa_clid");
  });
});

describe("guardarraíles del reporte", () => {
  const source = readFileSync("src/server/attribution/conversions.ts", "utf8");

  it("una conversación de prueba jamás puede producir un evento", () => {
    // Mismo guardrail que el sender: el Laboratorio no toca el mundo real.
    expect(source).toContain("eq(schema.conversation.isTest, false)");
  });

  it("el dedup es el UNIQUE de la base, no un chequeo previo", () => {
    // A Meta no se le puede des-enviar una compra: dos movimientos simultáneos
    // del mismo lead tienen que chocar en la base, no en un `if`.
    expect(source).toContain("onConflictDoNothing");
  });

  it("la emisión cuelga de la puerta única de etapas", () => {
    const gate = readFileSync("src/server/leads/stage-history.ts", "utf8");
    expect(gate).toContain("reportStageChange");
    // Y ocurre DESPUÉS del commit: una llamada de red dentro de la transacción
    // la mantendría abierta mientras Meta piensa.
    const txEnd = gate.indexOf("  });");
    expect(gate.indexOf("reportStageChange(", txEnd)).toBeGreaterThan(txEnd);
  });
});

describe("reintento y motivo del fallo", () => {
  const source = readFileSync("src/server/attribution/conversions.ts", "utf8");

  it("solo un evento FALLIDO se reintenta (un enviado nunca se repite)", () => {
    expect(source).toContain('eq(schema.conversionEvent.status, "failed")');
  });

  it("guarda el motivo real de Meta, no solo 'Invalid parameter'", () => {
    const err = Object.assign(new Error("Invalid parameter"), {
      details: {
        error: {
          code: 100,
          error_subcode: 2804087,
          error_user_msg: "El parámetro ctwa_clid no es válido.",
          fbtrace_id: "AbC",
        },
      },
    });
    expect(describeMetaError(err)).toBe(
      "Invalid parameter [100/2804087] — El parámetro ctwa_clid no es válido. (fbtrace AbC)"
    );
    expect(describeMetaError(new Error("red caída"))).toBe("red caída");
  });
});

describe("calificados ya existentes y etapas posteriores", () => {
  const source = readFileSync("src/server/attribution/conversions.ts", "utf8");

  it("el reenvío solo toma etapas abiertas desde la calificada y clics vigentes", () => {
    expect(source).toContain('eq(schema.pipelineStage.kind, "open")');
    expect(source).toContain("gte(schema.pipelineStage.position, q.position)");
    expect(source).toContain("gte(schema.adAttribution.createdAt, desde)");
  });

  it("el reenvío pasa por emitConversion (dedup + reintento), no envía por su cuenta", () => {
    const fn = source.slice(source.indexOf("export async function reportarCalificadosPendientes"));
    expect(fn).toContain("await emitConversion(");
    expect(fn.slice(0, fn.indexOf("/* ----"))).not.toContain("sendBusinessMessagingEvent");
  });
});
