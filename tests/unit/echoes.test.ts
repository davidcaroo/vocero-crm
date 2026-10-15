import { describe, expect, it } from "vitest";
import { echoRecipient, mediaInputFrom } from "@/server/inbox/ingest";
import type { WebhookMessage } from "@/server/inbox/webhook";

/**
 * 008 — Parser tolerante de adjuntos del webhook (entrantes y echoes).
 * La integración completa (echo → hilo + pausa de IA) se ejercita en el
 * self-test E2E (scripts/e2e-selftest.mjs, sección 008).
 */
describe("mediaInputFrom (008)", () => {
  const base = { id: "wamid.x", timestamp: "1722800000" };

  it("imagen con media id → asset pending con mime y caption", () => {
    const msg: WebhookMessage = {
      ...base,
      type: "image",
      image: { id: "media9", mime_type: "image/jpeg", caption: "mira esto" },
    };
    expect(mediaInputFrom(msg)).toMatchObject({
      kind: "image",
      waMediaId: "media9",
      mimeType: "image/jpeg",
      caption: "mira esto",
      fetchStatus: "pending",
    });
  });

  it("documento conserva filename", () => {
    const msg: WebhookMessage = {
      ...base,
      type: "document",
      document: { id: "media10", mime_type: "application/pdf", filename: "cotizacion.pdf" },
    };
    expect(mediaInputFrom(msg)).toMatchObject({
      kind: "document",
      fileName: "cotizacion.pdf",
    });
  });

  it("media sin id (payload incompleto) → null, el mensaje se conserva sin adjunto", () => {
    const msg: WebhookMessage = { ...base, type: "image", image: {} };
    expect(mediaInputFrom(msg)).toBeNull();
  });

  it("ubicación válida → asset available con payload directo (sin binario)", () => {
    const msg: WebhookMessage = {
      ...base,
      type: "location",
      location: { latitude: 21.019, longitude: -101.257, name: "Oficina" },
    };
    expect(mediaInputFrom(msg)).toMatchObject({
      kind: "location",
      waMediaId: null,
      fetchStatus: "available",
      payload: { latitude: 21.019, longitude: -101.257, name: "Oficina" },
    });
  });

  it("ubicación sin coordenadas numéricas → null (tolerante, no revienta)", () => {
    const msg: WebhookMessage = {
      ...base,
      type: "location",
      location: { name: "??" },
    };
    expect(mediaInputFrom(msg)).toBeNull();
  });

  it("contacto compartido → asset available con la lista como payload", () => {
    const msg: WebhookMessage = {
      ...base,
      type: "contacts",
      contacts: [{ name: { formatted_name: "Xavier" }, phones: [{ phone: "+52123" }] }],
    };
    expect(mediaInputFrom(msg)).toMatchObject({
      kind: "contacts",
      fetchStatus: "available",
    });
  });

  it("texto plano → null", () => {
    const msg: WebhookMessage = { ...base, type: "text", text: { body: "hola" } };
    expect(mediaInputFrom(msg)).toBeNull();
  });
});

describe("echoRecipient (echo a lead solo-BSUID)", () => {
  const wamid = (dest: string) =>
    "wamid." +
    Buffer.concat([
      Buffer.from([0x1c, 0x18, dest.length]),
      Buffer.from(dest),
      Buffer.from([0x15, 0x14, 0x00, 0x11, 0x18, 0x16]),
      Buffer.from("3EB0A2829FCB65C1F58F51"),
    ]).toString("base64");
  const base = { timestamp: "1", type: "text" };

  it("con `to` usa el teléfono", () => {
    expect(echoRecipient({ ...base, id: "wamid.x", to: "573001112233" })).toEqual({ phone: "573001112233" });
  });
  it("sin `to` lee el BSUID del wamid", () => {
    expect(echoRecipient({ ...base, id: wamid("CO.28451931371170168") })).toEqual({ bsuid: "CO.28451931371170168" });
  });
  it("wamid de un teléfono sin `to` → null (no inventa destinatario)", () => {
    expect(echoRecipient({ ...base, id: wamid("573001112233") })).toBeNull();
  });
});
