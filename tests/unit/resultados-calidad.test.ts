import { describe, expect, it } from "vitest";
import { motivoDeLaNota, propuestaDeMotivo } from "@/lib/reclasificar";
import { categorize, cost, countsForCost, formatSpend } from "@/lib/analytics-calidad";
import { agrupar } from "@/server/analytics/geo";
import { explainSpendError, normalizeAdAccountId, toCents } from "@/server/attribution/ad-spend";
import { MetaApiError } from "@/lib/meta/client";

describe("901 reclasificación de perdidos por su nota", () => {
  it.each([
    ["solicita trabajo", "busca_empleo"],
    ["solciita trabajo", "busca_empleo"],
    ["solicita manejar un vehiculo N/A", "busca_empleo"],
    ["indica que tiene carro para vincunlar", "ofrece_servicios"],
    ["ofrecer servicio de cargue y descargue", "ofrece_servicios"],
    ["solicita vincular vehiculo en el interior del pais", "ofrece_servicios"],
    ["SOLICITA OP EN BOGOTA", "fuera_cobertura"],
    ["solicita que le recogan en medellin", "fuera_cobertura"],
    ["despacha desde bta pero muy esporádico", "fuera_cobertura"],
    ["solicito una mudanza", "servicio_no_ofrecido"],
    ["solicita vehiculos refrigerados.", "servicio_no_ofrecido"],
    ["usa tranasportadora.", "eligio_otro"],
    ["no esta interesado.", "no_interesado"],
    ["se va a buzon", "nunca_contesto"],
    ["numero inactivo", "nunca_contesto"],
  ])("«%s» → %s", (nota, esperado) => {
    expect(motivoDeLaNota(nota)).toBe(esperado);
  });

  it("pedir operación EN Cartagena no es fuera de cobertura", () => {
    expect(motivoDeLaNota("SOLICITA OP EN CARTAGENA")).toBeNull();
  });

  it("solo reemplaza motivos vagos; un «nunca contestó» solo por algo concreto", () => {
    expect(propuestaDeMotivo("otro", "solicita trabajo")).toBe("busca_empleo");
    expect(propuestaDeMotivo("precio", "solicita trabajo")).toBeNull();
    expect(propuestaDeMotivo("nunca_contesto", "solicita op en med")).toBe("fuera_cobertura");
    expect(propuestaDeMotivo("nunca_contesto", "no le interesa")).toBeNull();
    expect(propuestaDeMotivo("otro", "")).toBeNull();
  });
});

describe("901 categoría de cada contacto", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  const hace = (d: number) => new Date(now.getTime() - d * 86_400_000);
  const base = { stageKind: "open" as const, lossReason: null, tipo: null, lastSeenAt: hace(1) };

  it("el desenlace manda: ganado es cliente; perdido, según su motivo", () => {
    expect(categorize({ ...base, stageKind: "won" }, now)).toBe("cliente");
    expect(categorize({ ...base, stageKind: "lost", lossReason: "busca_empleo" }, now)).toBe("busca_empleo");
    expect(categorize({ ...base, stageKind: "lost", lossReason: "precio" }, now)).toBe("no_interesado");
    expect(categorize({ ...base, stageKind: "lost", lossReason: "nunca_contesto" }, now)).toBe("no_contesta");
    expect(categorize({ ...base, stageKind: "lost", lossReason: null }, now)).toBe("otro");
  });

  it("abierto: lo que anotó el agente, o si sigue escribiendo", () => {
    expect(categorize({ ...base, tipo: "ofrece_servicios" }, now)).toBe("ofrece_servicios");
    expect(categorize({ ...base, tipo: "prospecto" }, now)).toBe("activo");
    expect(categorize({ ...base, lastSeenAt: hace(4) }, now)).toBe("abandono");
    expect(categorize({ ...base, lastSeenAt: null }, now)).toBe("abandono");
  });
});

describe("901 inversión publicitaria", () => {
  it("costo con cero y sin gasto no inventa números", () => {
    expect(cost(3_600_000, 12)).toEqual({ count: 12, costCents: 300_000 });
    expect(cost(3_600_000, 0)).toEqual({ count: 0, costCents: null });
    expect(cost(0, 5)).toEqual({ count: 5, costCents: null });
  });

  it("alcance y tráfico no entran al costo por contacto", () => {
    expect(countsForCost("OUTCOME_LEADS")).toBe(true);
    expect(countsForCost("OUTCOME_ENGAGEMENT")).toBe(true);
    expect(countsForCost("OUTCOME_TRAFFIC")).toBe(false);
    expect(countsForCost("OUTCOME_AWARENESS")).toBe(false);
  });

  it("gasto de Meta en centavos y en pesos sin decimales", () => {
    expect(toCents("1708471")).toBe(170_847_100);
    expect(toCents("12.5")).toBe(1250);
    expect(toCents(undefined)).toBe(0);
    expect(formatSpend(170_847_100, "COP").replace(/\s/g, " ")).toMatch(/1\.708\.471/);
  });

  it("cuenta publicitaria con o sin act_", () => {
    expect(normalizeAdAccountId("act_1379324550855738")).toBe("1379324550855738");
    expect(normalizeAdAccountId(" 1379324550855738 ")).toBe("1379324550855738");
    expect(normalizeAdAccountId("abc")).toBeNull();
  });

  it("explica en castellano qué permiso falta", () => {
    const sinPermiso = new MetaApiError("(#200) requires ads_read permission", { status: 403, code: 200 });
    expect(explainSpendError(sinPermiso)).toMatch(/ads_read/);
    const vencido = new MetaApiError("Session expired", { status: 401, code: 190 });
    expect(explainSpendError(vencido)).toMatch(/venció/);
  });
});

describe("901 origen según la ficha", () => {
  it("agrupa variantes de escritura y muestra la más común", () => {
    expect(agrupar(["Bogotá", "bogota", "Bogotá", "Origen: Sucre", "Sucre", ""])).toEqual([
      { label: "Bogotá", count: 3 },
      { label: "Sucre", count: 2 },
    ]);
  });
});
