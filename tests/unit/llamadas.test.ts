import { afterEach, describe, expect, it } from "vitest";
import { MetaApiError } from "@/lib/meta/client";
import { callSummary, describeCallError } from "@/server/calls/service";
import { isCallsNumber, llamadasEnabled } from "@/server/calls/flag";

describe("903 · bandera LLAMADAS", () => {
  afterEach(() => {
    delete process.env.LLAMADAS;
    delete process.env.LLAMADAS_PHONE_NUMBER_ID;
  });

  it("apagada por defecto, y encendida solo con el número de llamadas", () => {
    expect(llamadasEnabled()).toBe(false);
    process.env.LLAMADAS = "on";
    expect(llamadasEnabled()).toBe(false); // sin número no hay con qué llamar
    process.env.LLAMADAS_PHONE_NUMBER_ID = "999";
    expect(llamadasEnabled()).toBe(true);
  });

  it("solo enruta los eventos del número de llamadas", () => {
    process.env.LLAMADAS = "on";
    process.env.LLAMADAS_PHONE_NUMBER_ID = "999";
    expect(isCallsNumber("999")).toBe(true);
    expect(isCallsNumber("111")).toBe(false);
    expect(isCallsNumber(undefined)).toBe(false);
    process.env.LLAMADAS = "off";
    expect(isCallsNumber("999")).toBe(false);
  });
});

describe("903 · renglón de la llamada en el chat", () => {
  const base = { direction: "out" as const, userName: "Shirli", error: null };

  it("dice duración y quién llamó", () => {
    expect(callSummary({ ...base, outcome: "completed", durationSec: 125 })).toBe(
      "Llamada de WhatsApp · 2 min 5 s · Shirli"
    );
    expect(callSummary({ ...base, outcome: "completed", durationSec: 40 })).toBe("Llamada de WhatsApp · 40 s · Shirli");
  });

  it("distingue no contestó, rechazó, falló y entrante", () => {
    expect(callSummary({ ...base, outcome: "no_answer", durationSec: 0 })).toContain("sin respuesta");
    expect(callSummary({ ...base, outcome: "rejected", durationSec: 0 })).toContain("rechazada");
    expect(callSummary({ ...base, outcome: "failed", durationSec: 0, error: "sin permiso" })).toBe(
      "Llamada de WhatsApp fallida · Shirli · sin permiso"
    );
    expect(callSummary({ ...base, direction: "in", outcome: "inbound_rejected", durationSec: 0 })).toContain("devuélvele");
  });
});

describe("903 · errores de Meta en palabras del asesor", () => {
  it("traduce permiso, límite, red y token", () => {
    expect(describeCallError(new MetaApiError("x", { status: 400, code: 138006 }))).toContain("no ha autorizado");
    expect(describeCallError(new MetaApiError("x", { status: 400, code: 138003 }))).toContain("ya está en otra llamada");
    expect(describeCallError(new MetaApiError("x", { status: 400, code: 138037 }))).toContain("límite");
    expect(describeCallError(new MetaApiError("x", { status: 0 }))).toContain("conexión");
    expect(describeCallError(new MetaApiError("x", { status: 401, code: 190 }))).toContain("token");
    expect(describeCallError(new Error("boom"))).toBe("No se pudo iniciar la llamada.");
  });
});
