/**
 * 900 — Contratos y textos de la Auditoría, compartidos por servidor y cliente.
 */

export type AuditEventDto = {
  id: string;
  seq: number;
  occurredAt: string;
  actorType: "usuario" | "agente" | "asesor" | "whatsapp_app" | "sistema";
  actorLabel: string;
  action: string;
  entityType: string;
  entityId: string | null;
  entityLabel: string | null;
  contactId: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  origin: string;
  ip: string | null;
  hash: string;
};

export const BOGOTA = "America/Bogota";

const fmt = new Intl.DateTimeFormat("es-CO", {
  timeZone: BOGOTA,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
});

/** `25/11/2026, 10:32:05 a. m.` en hora de Bogotá (GMT-5, sin horario de verano). */
export function formatBogota(iso: string | Date): string {
  return fmt.format(typeof iso === "string" ? new Date(iso) : iso);
}

/** ISO con el desfase explícito de Bogotá: `2026-11-25T10:32:05.123-05:00`. */
export function isoBogota(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Date(d.getTime() - 5 * 3600_000).toISOString().replace("Z", "-05:00");
}

export const ACTOR_LABEL: Record<AuditEventDto["actorType"], string> = {
  usuario: "Persona",
  agente: "Agente IA",
  asesor: "Asesor",
  whatsapp_app: "App del teléfono",
  sistema: "Sistema",
};

export const ACTION_LABEL: Record<string, string> = {
  "lead.creado": "Entró al embudo",
  "lead.etapa_cambiada": "Movió de etapa",
  "lead.editado": "Editó el negocio",
  "lead.motivo_reclasificado": "Reclasificó el motivo de pérdida",
  "conversacion.escalada": "Pasó a atención humana",
  "conversacion.ia_volvio": "La IA volvió a atender",
  "conversacion.actualizada": "Cambió la conversación",
  "conversacion.reiniciada": "Reinició la conversación",
  "conversacion.iniciada": "Inició una conversación",
  "mensaje.enviado": "Envió un mensaje",
  "mensaje.adjunto_enviado": "Envió un adjunto",
  "mensaje.reenviado": "Reenvió un mensaje",
  "nota.creada": "Escribió una nota interna",
  "nota.borrada": "Borró una nota interna",
  "plantilla.enviada": "Envió una plantilla",
  "plantilla.creada": "Creó una plantilla",
  "plantillas.sincronizadas": "Sincronizó plantillas",
  "contacto.creado": "Creó un contacto",
  "contacto.editado": "Editó un contacto",
  "contacto.ficha_actualizada": "Actualizó la ficha",
  "contactos.importados": "Importó contactos",
  "cita.creada": "Agendó una cita",
  "cita.reprogramada": "Reprogramó una cita",
  "cita.actualizada": "Cambió una cita",
  "embudo.etapa_creada": "Creó una etapa",
  "embudo.etapa_editada": "Editó una etapa",
  "embudo.etapa_eliminada": "Eliminó una etapa",
  "conocimiento.creado": "Agregó conocimiento",
  "conocimiento.editado": "Editó conocimiento",
  "conocimiento.eliminado": "Eliminó conocimiento",
  "respuesta_rapida.creada": "Creó una respuesta rápida",
  "respuesta_rapida.editada": "Editó una respuesta rápida",
  "respuesta_rapida.eliminada": "Eliminó una respuesta rápida",
  "agente.configurado": "Configuró el agente",
  "agenda.configurada": "Configuró la agenda",
  "equipo.miembro_agregado": "Agregó a alguien al equipo",
  "equipo.miembro_quitado": "Quitó a alguien del equipo",
  "equipo.rol_cambiado": "Cambió el rol de alguien del equipo",
  "sesion.iniciada": "Inició sesión",
  "sesion.fallida": "Intento de sesión fallido",
  "auditoria.activada": "Activó la auditoría",
  "auditoria.exportada": "Exportó la auditoría",
};

export function actionLabel(action: string): string {
  if (ACTION_LABEL[action]) return ACTION_LABEL[action];
  if (action.startsWith("ajustes.")) return `Cambió ajustes: ${action.slice(8)}`;
  return action;
}

/** Una frase corta con lo esencial ("Nuevo → Perdido", "apagó la IA"). */
export function auditSummary(e: Pick<AuditEventDto, "action" | "before" | "after">): string {
  const b = (e.before ?? {}) as Record<string, unknown>;
  const a = (e.after ?? {}) as Record<string, unknown>;
  if (e.action === "lead.etapa_cambiada") return `${b.etapa ?? "—"} → ${a.etapa ?? "—"}`;
  if (e.action === "lead.creado") return `en ${a.etapa ?? "—"}`;
  if (e.action === "lead.motivo_reclasificado") return `${b.motivo ?? "—"} → ${a.motivo ?? "—"}`;
  if (e.action === "conversacion.actualizada") {
    const partes: string[] = [];
    if (a.aiEnabled === false) partes.push("apagó la IA");
    if (a.aiEnabled === true) partes.push("encendió la IA");
    if (a.reactivate === true) partes.push("devolvió la conversación al agente");
    if (a.markRead === true && partes.length === 0) partes.push("marcó como leída");
    return partes.join(" · ");
  }
  if (typeof a.text === "string") return a.text;
  if (typeof a.texto === "string") return a.texto;
  if (typeof a.plantilla === "string") return a.plantilla;
  if (typeof a.inicio === "string") return `para ${formatBogota(a.inicio)}`;
  return "";
}
