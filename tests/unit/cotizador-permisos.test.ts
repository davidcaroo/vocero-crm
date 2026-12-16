import { describe, expect, it } from "vitest";
import { puedeBorrarCotizacion } from "@/server/cotizador/store";

describe("905 — quién borra cotizaciones", () => {
  it("dueño y admin sí; miembro no", () => {
    expect(puedeBorrarCotizacion("owner")).toBe(true);
    expect(puedeBorrarCotizacion("admin")).toBe(true);
    expect(puedeBorrarCotizacion("member")).toBe(false);
  });
});
