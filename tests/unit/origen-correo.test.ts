import { describe, expect, it } from "vitest";
import { campanaDeCorreo } from "@/server/attribution/correo";
import { effectiveSource, isSourceValue, SOURCE_LABELS } from "@/server/contact-source";
import { unirCampanas } from "@/server/analytics/ads";

/* 906 — De qué campaña de correo viene quien escribe. */

describe("campanaDeCorreo", () => {
  it.each([
    ["Hola Logincargo, vi su correo desde Bogotá y quiero cotizar entregas en Bolívar", "Bogotá"],
    ["Hola Logincargo, vi su correo desde Medellín y quiero la tarifa por rangos", "Medellín"],
    ["hola, VI SU CORREO DESDE BOGOTA", "Bogotá"],
    ["Vi su correo desde Medelli\u0301n y quiero cotizar", "Medellín"],
    ["vi su correo desde Cali.", "Cali"],
  ])("la ciudad del botón: %s", (texto, campana) => {
    expect(campanaDeCorreo(texto)).toBe(campana);
  });

  it("el código manda sobre la ciudad", () => {
    expect(campanaDeCorreo("Hola, vi su correo desde Bogotá (Ref: bog-01) y quiero cotizar")).toBe(
      "BOG-01"
    );
  });

  it("sin ciudad ni código es General, como el correo 1", () => {
    expect(
      campanaDeCorreo("Hola Logincargo, vi su correo y quiero cotizar entregas en Bolívar")
    ).toBe("General");
  });

  it("lo que no es una ciudad de campaña no crea una campaña", () => {
    expect(campanaDeCorreo("vi su correo desde ayer")).toBe("General");
    expect(campanaDeCorreo("vi su correo desde Calima")).toBe("General");
  });

  it.each([
    null,
    "",
    "Hola, quiero cotizar",
    "Buenas, Ref: GUI-22 ¿dónde va mi pedido?",
    "le mando mi correo desde Cali",
    "envi su correo",
  ])("no inventa: %s", (texto) => {
    expect(campanaDeCorreo(texto)).toBeNull();
  });
});

describe("origen Correo", () => {
  it("es capturable y tiene etiqueta", () => {
    expect(isSourceValue("correo")).toBe(true);
    expect(SOURCE_LABELS.correo).toBe("Correo");
  });

  it("se deduce, pero lo capturado y el anuncio mandan", () => {
    expect(effectiveSource(null, false, true)).toEqual({ value: "correo", source: "deducida" });
    expect(effectiveSource(null, true, true).value).toBe("anuncio");
    expect(effectiveSource("referido", false, true)).toEqual({
      value: "referido",
      source: "capturada",
    });
  });
});

describe("unirCampanas", () => {
  it("calcula el cierre y ordena por conversaciones", () => {
    const filas = unirCampanas([
      { campaign: "Cali", conversations: 1, leads: 0, won: 0 },
      { campaign: "Bogotá", conversations: 5, leads: 4, won: 1 },
    ]);
    expect(filas.map((f) => f.campaign)).toEqual(["Bogotá", "Cali"]);
    expect(filas[0]!.winRate).toEqual({ value: 25, sample: 4, reliable: false });
    expect(filas[1]!.winRate.value).toBeNull();
  });
});
