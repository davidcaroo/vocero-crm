import { and, asc, eq, gte, inArray, notInArray, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { graphRequest, MetaApiError, normalizeRecipient } from "@/lib/meta/client";
import { publish } from "@/server/events/bus";
import { getOrCreateContactByIdentity, resolveIdentity } from "@/server/inbox/identity";
import { contenidoEntrante, getOrCreateConversation, serializeMessage } from "@/server/inbox/ingest";
import type { WebhookMessage, WebhookValue } from "@/server/inbox/webhook";
import { type Credentials } from "@/server/whatsapp/credentials";
import { decryptSecret } from "@/lib/crypto";
import { callsPhoneNumberId, llamadasEnabled } from "./flag";

/**
 * 903 — Llamadas de WhatsApp desde el CRM.
 *
 * El navegador del asesor arma la oferta WebRTC; aquí solo se le pasa a Meta
 * (`POST /{número}/calls`) y se guarda lo que Meta responde por webhook. El
 * audio nunca pasa por el servidor y el token nunca llega al navegador.
 */

type Call = typeof schema.waCall.$inferSelect;
type Outcome = NonNullable<Call["outcome"]>;

export class CallError extends Error {
  constructor(
    public code: "disabled" | "not_found" | "sandbox" | "no_recipient" | "not_connected" | "meta",
    message: string
  ) {
    super(message);
  }
}

/** Una llamada que sigue sonando pasado este tiempo ya no la contestaron. */
const RING_TIMEOUT_MS = 75_000;

export type CallDto = {
  id: string;
  status: Call["status"];
  outcome: Call["outcome"];
  error: string | null;
  durationSec: number | null;
  acceptedAt: string | null;
  /** Solo para el asesor que llamó. */
  sdpAnswer: string | null;
};

function toDto(call: Call, userId: string): CallDto {
  return {
    id: call.id,
    status: call.status,
    outcome: call.outcome,
    error: call.error,
    durationSec: call.durationSec,
    acceptedAt: call.acceptedAt?.toISOString() ?? null,
    sdpAnswer: call.userId === userId ? call.sdpAnswer : null,
  };
}

/**
 * El número de llamadas no está en `meta_credentials` (esa tabla enruta el
 * número de mensajes). Usa el mismo token: el usuario del sistema de Meta debe
 * tener asignada también la cuenta del número de llamadas.
 * ponytail: una instancia = un negocio, así que la organización es la del único
 * número conectado; con varias organizaciones haría falta una columna propia.
 */
async function callsLine(organizationId?: string): Promise<(Credentials & { callsPnId: string }) | null> {
  const pnId = callsPhoneNumberId();
  if (!llamadasEnabled() || !pnId) return null;
  const [row] = await getDb()
    .select()
    .from(schema.metaCredentials)
    .where(organizationId ? eq(schema.metaCredentials.organizationId, organizationId) : undefined)
    .orderBy(asc(schema.metaCredentials.createdAt))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    organizationId: row.organizationId,
    wabaId: row.wabaId,
    phoneNumberId: row.phoneNumberId,
    displayPhoneNumber: row.displayPhoneNumber,
    verifiedName: row.verifiedName,
    status: row.status,
    token: decryptSecret({ cipher: row.tokenCipher, iv: row.tokenIv, tag: row.tokenTag }),
    callsPnId: pnId,
  };
}

/** El error de Meta en palabras del asesor. */
export function describeCallError(err: unknown): string {
  if (err instanceof MetaApiError) {
    if (err.code === 138006)
      return "El cliente no ha autorizado llamadas de este número, o las desactivó. Pídele por chat que te llame o que acepte la llamada.";
    if (err.code === 138003) return "Este cliente ya está en otra llamada. Intenta cuando termine.";
    if (err.code === 138037)
      return "El número de llamadas llegó a su límite de 24 horas. Intenta más tarde.";
    if (err.status === 0) return "No se pudo contactar a WhatsApp. Revisa la conexión e intenta de nuevo.";
    if (err.isAuthError) return "El token de WhatsApp no sirve para el número de llamadas. Revisa sus permisos en Meta.";
    return `WhatsApp rechazó la llamada${err.code ? ` (código ${err.code})` : ""}: ${err.message}`;
  }
  return "No se pudo iniciar la llamada.";
}

export async function startCall(input: {
  organizationId: string;
  userId: string;
  conversationId: string;
  sdp: string;
}): Promise<CallDto> {
  const line = await callsLine(input.organizationId);
  if (!line) {
    throw new CallError("disabled", "Las llamadas no están activadas en este CRM.");
  }
  const db = getDb();
  const [row] = await db
    .select({ conversation: schema.conversation, contact: schema.contact })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.conversation.contactId, schema.contact.id))
    .where(scoped(schema.conversation.organizationId, input.organizationId, eq(schema.conversation.id, input.conversationId)))
    .limit(1);
  if (!row) throw new CallError("not_found", "Conversación no encontrada");
  // Sandbox del Laboratorio: una conversación de prueba jamás llama de verdad.
  if (row.conversation.isTest) {
    throw new CallError("sandbox", "Conversación de prueba del Laboratorio: no se puede llamar.");
  }
  if (row.conversation.channel !== "whatsapp") {
    throw new CallError("no_recipient", "Solo se puede llamar a conversaciones de WhatsApp.");
  }
  // Con teléfono se llama al teléfono; sin él, por BSUID (Meta lo admite).
  const destino = row.contact.phone
    ? { to: normalizeRecipient(row.contact.phone) }
    : row.contact.waUserId
      ? { recipient: row.contact.waUserId }
      : null;
  if (!destino) {
    throw new CallError("no_recipient", "Este contacto no tiene teléfono ni identificador de WhatsApp.");
  }

  const [user] = await db
    .select({ name: schema.user.name })
    .from(schema.user)
    .where(eq(schema.user.id, input.userId))
    .limit(1);

  const [call] = await db
    .insert(schema.waCall)
    .values({
      id: newId("waCall"),
      organizationId: input.organizationId,
      conversationId: row.conversation.id,
      userId: input.userId,
      userName: user?.name ?? null,
      direction: "out",
    })
    .returning();

  try {
    const res = await graphRequest<{ calls?: { id?: string }[] }>(`${line.callsPnId}/calls`, {
      method: "POST",
      token: line.token,
      body: {
        messaging_product: "whatsapp",
        ...destino,
        action: "connect",
        session: { sdp_type: "offer", sdp: input.sdp },
        // Vuelve en el webhook: enlaza la llamada aunque llegue antes que este UPDATE.
        biz_opaque_callback_data: call!.id,
      },
    });
    const waCallId = res.calls?.[0]?.id ?? null;
    const [updated] = await db
      .update(schema.waCall)
      .set({ waCallId, updatedAt: new Date() })
      .where(eq(schema.waCall.id, call!.id))
      .returning();
    return toDto(updated!, input.userId);
  } catch (err) {
    const message = describeCallError(err);
    await finalize(call!.id, "failed", { error: message, status: "failed" });
    throw new CallError("meta", message);
  }
}

export async function getCall(organizationId: string, userId: string, id: string): Promise<CallDto | null> {
  const db = getDb();
  let [call] = await db
    .select()
    .from(schema.waCall)
    .where(scoped(schema.waCall.organizationId, organizationId, eq(schema.waCall.id, id)))
    .limit(1);
  if (!call) return null;
  // Meta deja de timbrar a los ~60 s; si su aviso se perdió, no queda colgada.
  if (
    (call.status === "dialing" || call.status === "ringing") &&
    Date.now() - call.createdAt.getTime() > RING_TIMEOUT_MS
  ) {
    call = (await finalize(call.id, "no_answer")) ?? call;
  }
  return toDto(call, userId);
}

export async function terminateCall(organizationId: string, userId: string, id: string): Promise<CallDto | null> {
  const db = getDb();
  const [call] = await db
    .select()
    .from(schema.waCall)
    .where(scoped(schema.waCall.organizationId, organizationId, eq(schema.waCall.id, id)))
    .limit(1);
  if (!call) return null;
  if (call.status === "ended" || call.status === "failed") return toDto(call, userId);
  const line = await callsLine(organizationId);
  if (line && call.waCallId) {
    try {
      await graphRequest(`${line.callsPnId}/calls`, {
        method: "POST",
        token: line.token,
        body: { messaging_product: "whatsapp", call_id: call.waCallId, action: "terminate" },
      });
    } catch (err) {
      // Ya colgada del otro lado, o Meta no responde: igual se cierra aquí.
      console.warn(`[llamadas] terminate de ${call.id}:`, err instanceof Error ? err.message : err);
    }
  }
  // ponytail: la duración se calcula aquí al colgar el asesor; si después llega
  // el aviso de Meta, ya no la corrige (la diferencia es de 1-2 s).
  const ended = await finalize(call.id, call.acceptedAt ? "completed" : "no_answer");
  return toDto(ended ?? call, userId);
}

const FINAL: Call["status"][] = ["ended", "failed"];

/**
 * Cierra la llamada UNA sola vez y deja su renglón en el chat. El UPDATE
 * condicionado es el candado: dos avisos de fin no dejan dos renglones.
 */
async function finalize(
  id: string,
  outcome: Outcome,
  extra: { error?: string; durationSec?: number; status?: "ended" | "failed" } = {}
): Promise<Call | null> {
  const db = getDb();
  const now = new Date();
  const [call] = await db
    .update(schema.waCall)
    .set({
      status: extra.status ?? "ended",
      outcome,
      error: extra.error ?? null,
      endedAt: now,
      durationSec:
        extra.durationSec ??
        sql`case when ${schema.waCall.acceptedAt} is null then 0 else greatest(0, extract(epoch from (${now.toISOString()}::timestamp - ${schema.waCall.acceptedAt}))::int) end`,
      updatedAt: now,
    })
    .where(and(eq(schema.waCall.id, id), notInArray(schema.waCall.status, FINAL)))
    .returning();
  if (!call) return null;
  await logToChat(call);
  return call;
}

export function callSummary(call: Pick<Call, "direction" | "outcome" | "durationSec" | "userName" | "error">): string {
  const dur = call.durationSec ?? 0;
  const tiempo = dur >= 60 ? `${Math.floor(dur / 60)} min ${dur % 60} s` : `${dur} s`;
  const quien = call.userName ? ` · ${call.userName}` : "";
  switch (call.outcome) {
    case "completed":
      return `Llamada de WhatsApp · ${tiempo}${quien}`;
    case "no_answer":
      return `Llamada de WhatsApp sin respuesta${quien}`;
    case "rejected":
      return `Llamada de WhatsApp rechazada por el cliente${quien}`;
    case "inbound_rejected":
      return "El cliente llamó por WhatsApp. El CRM todavía no recibe llamadas: devuélvele la llamada.";
    default:
      return `Llamada de WhatsApp fallida${quien}${call.error ? ` · ${call.error}` : ""}`;
  }
}

async function logToChat(call: Call): Promise<void> {
  const db = getDb();
  const [message] = await db
    .insert(schema.message)
    .values({
      id: newId("message"),
      organizationId: call.organizationId,
      conversationId: call.conversationId,
      direction: call.direction,
      type: "call",
      text: callSummary(call),
      status: "sent",
      origin: "operator",
    })
    .returning();
  await db
    .update(schema.conversation)
    .set({
      lastMessageAt: new Date(),
      updatedAt: new Date(),
      ...(call.direction === "in" ? { unreadCount: sql`${schema.conversation.unreadCount} + 1` } : {}),
    })
    .where(eq(schema.conversation.id, call.conversationId));
  publish(call.organizationId, {
    type: "message.new",
    data: { conversationId: call.conversationId, message: serializeMessage(message!) },
  });
}

/* ---------------- Webhook: campo `calls` ---------------- */

export type WebhookCall = {
  id?: string;
  event?: string;
  direction?: string;
  from?: string;
  from_user_id?: string;
  status?: string | string[];
  duration?: number;
  biz_opaque_callback_data?: string;
  session?: { sdp_type?: string; sdp?: string };
};
export type WebhookCallStatus = { id?: string; type?: string; status?: string };

async function findCall(waCallId?: string, opaque?: string): Promise<Call | undefined> {
  if (!waCallId && !opaque) return undefined;
  const [call] = await getDb()
    .select()
    .from(schema.waCall)
    .where(
      or(
        waCallId ? eq(schema.waCall.waCallId, waCallId) : undefined,
        opaque ? eq(schema.waCall.id, opaque) : undefined
      )
    )
    .limit(1);
  return call;
}

/** Procesa el `value` de un cambio `calls` del webhook. Jamás lanza. */
export async function processCallsValue(
  value: WebhookValue & { calls?: WebhookCall[]; statuses?: WebhookCallStatus[] }
): Promise<void> {
  const line = await callsLine();
  if (!line || value.metadata?.phone_number_id !== line.callsPnId) return;
  const db = getDb();

  for (const ev of value.calls ?? []) {
    try {
      if (ev.event === "connect" && ev.direction === "USER_INITIATED") {
        await rejectInbound(line, ev, value);
        continue;
      }
      const call = await findCall(ev.id, ev.biz_opaque_callback_data);
      if (!call) continue;
      if (ev.event === "connect" && ev.session?.sdp) {
        await db
          .update(schema.waCall)
          .set({
            sdpAnswer: ev.session.sdp,
            waCallId: call.waCallId ?? ev.id ?? null,
            updatedAt: new Date(),
          })
          .where(and(eq(schema.waCall.id, call.id), notInArray(schema.waCall.status, FINAL)));
      } else if (ev.event === "terminate") {
        const estado = [ev.status].flat().join(" ").toLowerCase();
        const dur = typeof ev.duration === "number" ? ev.duration : undefined;
        const outcome: Outcome = call.outcome === "rejected"
          ? "rejected"
          : call.acceptedAt || (dur ?? 0) > 0
            ? "completed"
            : estado.includes("fail") && call.status === "dialing"
              ? "failed"
              : "no_answer";
        await finalize(call.id, outcome, { durationSec: dur });
      }
    } catch (err) {
      console.error(`[llamadas] evento ${ev.event} de ${ev.id}:`, err);
    }
  }

  for (const st of value.statuses ?? []) {
    if (st.type && st.type !== "call") continue;
    try {
      const call = await findCall(st.id);
      if (!call) continue;
      const s = (st.status ?? "").toUpperCase();
      if (s === "RINGING") {
        await db
          .update(schema.waCall)
          .set({ status: "ringing", updatedAt: new Date() })
          .where(and(eq(schema.waCall.id, call.id), eq(schema.waCall.status, "dialing")));
      } else if (s === "ACCEPTED") {
        await db
          .update(schema.waCall)
          .set({ status: "accepted", acceptedAt: new Date(), updatedAt: new Date() })
          .where(and(eq(schema.waCall.id, call.id), inArray(schema.waCall.status, ["dialing", "ringing"])));
      } else if (s === "REJECTED") {
        await finalize(call.id, "rejected", { durationSec: 0 });
      }
    } catch (err) {
      console.error(`[llamadas] estado ${st.status} de ${st.id}:`, err);
    }
  }
}

/**
 * La primera versión no contesta llamadas (el ícono queda oculto en Meta),
 * pero alguien puede llamar igual: se rechaza para que no timbre al vacío y el
 * asesor ve en el chat que debe devolverla.
 */
async function rejectInbound(
  line: NonNullable<Awaited<ReturnType<typeof callsLine>>>,
  ev: WebhookCall,
  value: WebhookValue
): Promise<void> {
  if (!ev.id) return;
  const db = getDb();
  const [existing] = await db.select({ id: schema.waCall.id }).from(schema.waCall).where(eq(schema.waCall.waCallId, ev.id)).limit(1);
  if (existing) return; // reentrega de Meta
  try {
    await graphRequest(`${line.callsPnId}/calls`, {
      method: "POST",
      token: line.token,
      body: { messaging_product: "whatsapp", call_id: ev.id, action: "reject" },
    });
  } catch (err) {
    console.warn(`[llamadas] no se pudo rechazar la entrante ${ev.id}:`, err instanceof Error ? err.message : err);
  }
  const contact0 = value.contacts?.[0];
  const identity = resolveIdentity(
    { id: ev.id, timestamp: "", type: "call", from: contact0?.wa_id ?? ev.from, from_user_id: ev.from_user_id ?? contact0?.user_id },
    value.contacts
  );
  if (!identity) return;
  const { contact } = await getOrCreateContactByIdentity(line.organizationId, identity);
  const conversation = await getOrCreateConversation(line.organizationId, contact.id);
  const [call] = await db
    .insert(schema.waCall)
    .values({
      id: newId("waCall"),
      organizationId: line.organizationId,
      conversationId: conversation.id,
      waCallId: ev.id,
      direction: "in",
    })
    .onConflictDoNothing()
    .returning();
  if (call) await finalize(call.id, "inbound_rejected", { durationSec: 0 });
}

/* ---------------- Mensajes al número de llamadas ---------------- */

const AUTOREPLY_EVERY_MS = 12 * 3_600_000;

/**
 * Quien le escribe al número de llamadas (por ejemplo, tras una perdida) queda
 * en su chat de siempre y recibe UNA vez cada 12 h el enlace al WhatsApp
 * principal. No abre la ventana de 24 h del número principal ni llama al
 * agente: contestarle desde ahí violaría la ventana.
 */
export async function processCallsLineMessages(value: WebhookValue): Promise<void> {
  const line = await callsLine();
  if (!line || value.metadata?.phone_number_id !== line.callsPnId) return;
  const db = getDb();
  for (const msg of value.messages ?? []) {
    try {
      const identity = resolveIdentity(msg, value.contacts);
      if (!identity) continue;
      const { contact } = await getOrCreateContactByIdentity(line.organizationId, identity);
      const conversation = await getOrCreateConversation(line.organizationId, contact.id);
      const [previa] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.message)
        .where(
          and(
            eq(schema.message.conversationId, conversation.id),
            eq(schema.message.type, "call_line"),
            gte(schema.message.createdAt, new Date(Date.now() - AUTOREPLY_EVERY_MS))
          )
        );
      const [message] = await db
        .insert(schema.message)
        .values({
          id: newId("message"),
          organizationId: line.organizationId,
          conversationId: conversation.id,
          waMessageId: msg.id,
          direction: "in",
          type: "call_line",
          text: textoDe(msg),
          status: "delivered",
        })
        .onConflictDoNothing({ target: [schema.message.waMessageId] })
        .returning();
      if (!message) continue; // reentrega
      await db
        .update(schema.conversation)
        .set({ lastMessageAt: new Date(), unreadCount: sql`${schema.conversation.unreadCount} + 1`, updatedAt: new Date() })
        .where(eq(schema.conversation.id, conversation.id));
      publish(line.organizationId, {
        type: "message.new",
        data: { conversationId: conversation.id, message: serializeMessage(message) },
      });
      if ((previa?.n ?? 0) === 0) await autoReply(line, msg, identity.phone, identity.waUserId);
    } catch (err) {
      console.error(`[llamadas] mensaje ${msg.id} al número de llamadas:`, err);
    }
  }
}

function textoDe(msg: WebhookMessage): string {
  const c = contenidoEntrante(msg);
  return c?.text ?? `(${msg.type})`;
}

async function autoReply(
  line: NonNullable<Awaited<ReturnType<typeof callsLine>>>,
  msg: WebhookMessage,
  phone: string | null,
  waUserId: string | null
): Promise<void> {
  const destino = phone
    ? { to: normalizeRecipient(phone) }
    : waUserId
      ? { recipient_type: "individual", recipient: waUserId }
      : null;
  if (!destino) return;
  const digitos = (line.displayPhoneNumber ?? "").replace(/\D/g, "");
  const body = digitos
    ? `Este número solo hace llamadas. Para escribirnos, usa nuestro WhatsApp principal: https://wa.me/${digitos}`
    : "Este número solo hace llamadas. Para escribirnos, usa nuestro WhatsApp principal.";
  try {
    await graphRequest(`${line.callsPnId}/messages`, {
      method: "POST",
      token: line.token,
      body: { messaging_product: "whatsapp", ...destino, type: "text", text: { body } },
    });
  } catch (err) {
    console.warn(`[llamadas] respuesta automática a ${msg.id}:`, err instanceof Error ? err.message : err);
  }
}
