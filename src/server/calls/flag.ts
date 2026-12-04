/**
 * 903 — Llamadas de WhatsApp: módulo opcional (patrón ADR-001). Apagado por
 * defecto. Necesita, además, el número que llama: uno SOLO en Cloud API, porque
 * Meta no permite llamadas en un número en coexistencia con la app.
 */
const ON_VALUES = new Set(["on", "1", "true", "si", "sí", "yes"]);

export function llamadasEnabled(): boolean {
  return (
    ON_VALUES.has((process.env.LLAMADAS ?? "").trim().toLowerCase()) &&
    Boolean(callsPhoneNumberId())
  );
}

/** El phone_number_id del número de llamadas, o null si no está configurado. */
export function callsPhoneNumberId(): string | null {
  return process.env.LLAMADAS_PHONE_NUMBER_ID?.trim() || null;
}

/** ¿Este evento del webhook es del número de llamadas? */
export function isCallsNumber(phoneNumberId: string | undefined): boolean {
  return Boolean(phoneNumberId) && llamadasEnabled() && phoneNumberId === callsPhoneNumberId();
}
