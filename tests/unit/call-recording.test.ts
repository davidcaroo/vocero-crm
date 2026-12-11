import { describe, expect, it } from "vitest";
import { formatSummary, mimeAceptado } from "@/server/calls/recording";

describe("904 grabación de llamadas", () => {
  it("acepta solo audio webm/ogg/mp4, con o sin codecs", () => {
    expect(mimeAceptado("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(mimeAceptado("audio/ogg")).toBe("audio/ogg");
    expect(mimeAceptado("audio/mp4")).toBe("audio/mp4");
    expect(mimeAceptado("video/webm")).toBeNull();
    expect(mimeAceptado("")).toBeNull();
  });

  it("arma el renglón del chat con resumen, puntos y próximo paso", () => {
    const t = formatSummary({
      resumen: "Quiere enviar 40 cajas por semana.",
      puntos: ["Destino: Cartagena", "  "],
      proximoPaso: "Enviar tarifa hoy",
    });
    expect(t).toBe(
      "Resumen de la llamada\nQuiere enviar 40 cajas por semana.\n• Destino: Cartagena\nPróximo paso: Enviar tarifa hoy"
    );
    expect(formatSummary({ resumen: "x", proximoPaso: null })).toBe("Resumen de la llamada\nx");
  });
});
