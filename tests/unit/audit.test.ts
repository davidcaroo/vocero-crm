import { describe, expect, it } from "vitest";
import { GENESIS, canonical, hashRow, verifyRows, type ChainRow } from "@/server/audit/chain";
import { redact } from "@/server/audit/redact";
import { describeRoute } from "@/server/audit/routes";
import { auditSummary, formatBogota, isoBogota } from "@/lib/audit";

function chain(n: number) {
  const rows: (ChainRow & { hash: string })[] = [];
  let prev = GENESIS;
  for (let i = 1; i <= n; i++) {
    const r: ChainRow = {
      id: `aud_${i}`,
      organizationId: "org_1",
      seq: i,
      occurredAt: new Date(Date.UTC(2026, 10, 19, 16, i)),
      actorType: "usuario",
      actorUserId: "u1",
      actorLabel: "Shirli <s@x.co>",
      action: "lead.etapa_cambiada",
      entityType: "lead",
      entityId: `ld_${i}`,
      entityLabel: "protección federal",
      contactId: "ct_1",
      before: { etapa: "Nuevo" },
      after: { etapa: "Perdido", extra: { b: 1, a: [1, 2] } },
      reason: "otro",
      origin: "web",
      ip: null,
      userAgent: null,
      prevHash: prev,
    };
    const hash = hashRow(r);
    rows.push({ ...r, hash });
    prev = hash;
  }
  return rows;
}

describe("900 cadena de hash", () => {
  it("canonical no depende del orden de llaves (jsonb las reordena)", () => {
    expect(canonical({ b: 1, a: { d: 2, c: 3 } })).toBe(canonical({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it("una cadena intacta verifica", () => {
    expect(verifyRows(chain(5))).toEqual({ ok: true, total: 5 });
  });

  it("detecta un registro alterado y señala cuál", () => {
    const rows = chain(5);
    rows[2] = { ...rows[2]!, after: { etapa: "Cliente" } };
    const r = verifyRows(rows);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.brokenSeq).toBe(3);
  });

  it("detecta un registro borrado", () => {
    const rows = chain(5);
    rows.splice(1, 1);
    const r = verifyRows(rows);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.brokenSeq).toBe(2);
  });

  it("detecta un registro con hash recalculado pero sin el enlace", () => {
    const rows = chain(3);
    const forged = { ...rows[1]!, reason: "cliente" };
    rows[1] = { ...forged, hash: hashRow(forged) };
    const r = verifyRows(rows);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.brokenSeq).toBe(3);
  });
});

describe("900 redact", () => {
  it("nunca guarda secretos", () => {
    expect(
      redact({ accessToken: "EAAG", appSecret: "x", password: "p", apiKey: "k", name: "Ana" })
    ).toEqual({
      accessToken: "[cambiado]",
      appSecret: "[cambiado]",
      password: "[cambiado]",
      apiKey: "[cambiado]",
      name: "Ana",
    });
  });

  it("recorta textos largos", () => {
    expect((redact("a".repeat(900)) as string).length).toBeLessThan(510);
  });
});

describe("900 hora de Bogotá", () => {
  it("cruce de medianoche UTC: 03:30 UTC del 20 son las 10:30 p. m. del 19 en Bogotá", () => {
    const s = formatBogota("2026-11-20T03:30:00.000Z");
    expect(s).toContain("19/11/2026");
    expect(s).toMatch(/10:30:00/);
    expect(s).toMatch(/p\.?\s?m\.?/i);
  });

  it("ISO con desfase explícito -05:00", () => {
    expect(isoBogota("2026-11-19T16:28:49.710Z")).toBe("2026-11-19T11:28:49.710-05:00");
  });
});

describe("900 rutas auditadas", () => {
  it("clasifica las mutaciones del equipo", () => {
    expect(describeRoute("PATCH", "/api/conversations/cv_1")).toEqual({
      action: "conversacion.actualizada",
      entityType: "conversation",
      entityId: "cv_1",
    });
    expect(describeRoute("POST", "/api/conversations/cv_1/messages")?.action).toBe("mensaje.enviado");
    expect(describeRoute("PUT", "/api/settings/whatsapp")?.action).toBe("ajustes.whatsapp");
  });

  it("ignora lecturas, el Laboratorio y las pruebas de conexión", () => {
    expect(describeRoute("GET", "/api/contacts")).toBeNull();
    expect(describeRoute("POST", "/api/lab/runs")).toBeNull();
    expect(describeRoute("POST", "/api/settings/whatsapp/test")).toBeNull();
  });

  it("resume el movimiento de etapa y el apagado de la IA", () => {
    expect(
      auditSummary({ action: "lead.etapa_cambiada", before: { etapa: "Nuevo" }, after: { etapa: "Perdido" } })
    ).toBe("Nuevo → Perdido");
    expect(
      auditSummary({ action: "conversacion.actualizada", before: null, after: { aiEnabled: false } })
    ).toBe("apagó la IA");
  });
});
