import { and, eq, gte, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { normalizeMx } from "@/lib/meta/client";
import { publish } from "@/server/events/bus";
import { recordAudit } from "@/server/audit/record";
import { getCredentialsByPhoneNumberId } from "@/server/whatsapp/credentials";
import { ensureAssetAvailable, saveMediaFile } from "@/server/whatsapp/media";
import type { Channel } from "@/lib/channels";
import type {
  WebhookMediaPayload,
  WebhookMessage,
  WebhookValue,
} from "@/server/inbox/webhook";
import {
  BSUID_PREFIX,
  getOrCreateContactByIdentity,
  resolveIdentity,
  type ResolvedIdentity,
} from "@/server/inbox/identity";
import { applyStatusUpdate } from "@/server/inbox/status";
import {
  anuncioDeWhatsapp,
  type AnuncioDeOrigen,
} from "@/server/attribution/referral";
import { registrarAnuncioDeOrigen } from "@/server/attribution/store";
import { campanaDeCorreo, registrarCampanaDeCorreo } from "@/server/attribution/correo";
import { onLeadActivity } from "@/server/inbox/lead-activity";
import { maybeRunAgentTurn } from "@/server/ai/trigger";
import { pausarIaPorRespuestaManual } from "@/server/inbox/pausa-manual";
import { devolverALaIaSiToca } from "@/server/inbox/reactivacion";
import {
  aCitaDto,
  citaDelWebhook,
  resolverCita,
  type CitaEncontrada,
} from "@/server/inbox/quotes";

/** Tipos de contenido soportados; el resto se ignora sin error. */
const SUPPORTED_TYPES = new Set([
  "text",
  "image",
  "audio",
  "video",
  "document",
  "sticker",
  "location",
  "contacts",
]);

/** Respuestas de botón: entran como texto (de upstream #78, ver `contenidoEntrante`). */
const BUTTON_REPLY_TYPES = new Set(["button", "interactive"]);

/**
 * Lo que escribió el cliente, también cuando lo hizo tocando un botón (de
 * upstream #78). Meta manda `type: "button"` con el rótulo en `button.text`
 * al tocar un botón de plantilla, e `interactive` con `button_reply.title` o
 * `list_reply.title` en un mensaje interactivo. Para el negocio es un texto
 * del cliente: entra a la bandeja, abre la ventana de 24 h y le llega al
 * agente. Null si no trae rótulo ni identificador: quien llama lo descarta.
 */
export function contenidoEntrante(
  msg: WebhookMessage
): { type: string; text: string | null } | null {
  if (msg.type === "button") {
    const rotulo = limpio(msg.button?.text) ?? limpio(msg.button?.payload);
    return rotulo ? { type: "text", text: rotulo } : null;
  }
  if (msg.type === "interactive") {
    const reply = msg.interactive?.button_reply ?? msg.interactive?.list_reply;
    const rotulo = limpio(reply?.title) ?? limpio(reply?.id);
    return rotulo ? { type: "text", text: rotulo } : null;
  }
  return { type: msg.type, text: msg.text?.body ?? null };
}

function limpio(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() ? valor.trim() : null;
}

/** Tipos con archivo binario en Graph (008). */
const BINARY_MEDIA_TYPES = new Set([
  "image",
  "video",
  "audio",
  "document",
  "sticker",
] as const);

export type MediaInput = {
  kind: (typeof schema.mediaAsset.$inferSelect)["kind"];
  waMediaId: string | null;
  mimeType: string | null;
  fileName: string | null;
  caption: string | null;
  payload: unknown;
  fetchStatus: "available" | "pending";
  /**
   * 014: canales sin media-id (Instagram con URL efímera de Meta) bajan el
   * binario ANTES de la ingesta y lo pasan aquí. `attachMediaAsset` lo
   * guarda con el assetId REAL (el que genera el insert) — así el endpoint
   * `/api/media/[assetId]` lo encuentra bajo esa misma llave.
   */
  data?: Buffer | null;
};

/**
 * 008 — Extrae el adjunto de un mensaje del webhook (entrante o echo).
 * Tolerante: payload incompleto → null (el mensaje se conserva sin adjunto).
 */
export function mediaInputFrom(msg: WebhookMessage): MediaInput | null {
  if (msg.type === "location" && msg.location) {
    const { latitude, longitude } = msg.location;
    if (typeof latitude !== "number" || typeof longitude !== "number") {
      return null;
    }
    return {
      kind: "location",
      waMediaId: null,
      mimeType: null,
      fileName: null,
      caption: null,
      payload: msg.location,
      fetchStatus: "available",
    };
  }
  if (msg.type === "contacts" && Array.isArray(msg.contacts) && msg.contacts.length) {
    return {
      kind: "contacts",
      waMediaId: null,
      mimeType: null,
      fileName: null,
      caption: null,
      payload: msg.contacts,
      fetchStatus: "available",
    };
  }
  if ((BINARY_MEDIA_TYPES as Set<string>).has(msg.type)) {
    const media = msg[msg.type as "image" | "video" | "audio" | "document" | "sticker"] as
      | WebhookMediaPayload
      | undefined;
    if (!media?.id) return null;
    return {
      kind: msg.type as MediaInput["kind"],
      waMediaId: media.id,
      mimeType: media.mime_type ?? null,
      fileName: media.filename ?? null,
      caption: media.caption ?? null,
      payload: null,
      fetchStatus: "pending",
    };
  }
  return null;
}

/**
 * Crea el media_asset de un mensaje recién insertado y dispara la descarga en
 * segundo plano si hay binario. Jamás lanza hacia el webhook (FR-013).
 */
export async function attachMediaAsset(
  organizationId: string,
  messageId: string,
  media: MediaInput
): Promise<typeof schema.mediaAsset.$inferSelect | null> {
  try {
    const db = getDb();
    const assetId = newId("mediaAsset");
    // Si el buffer ya viene (canales sin media-id: Instagram con URL efímera),
    // se guarda con el assetId REAL para que `/api/media/[assetId]` lo halle.
    let storagePath: string | null = null;
    let fileSize: number | null = null;
    if (media.data) {
      storagePath = await saveMediaFile(organizationId, assetId, media.data);
      fileSize = media.data.length;
    }
    const inserted = await db
      .insert(schema.mediaAsset)
      .values({
        id: assetId,
        organizationId,
        kind: media.kind,
        waMediaId: media.waMediaId,
        mimeType: media.mimeType,
        fileName: media.fileName,
        caption: media.caption,
        payload: media.payload ?? null,
        fetchStatus: media.fetchStatus,
        storagePath,
        fileSize,
      })
      .returning();
    const asset = inserted[0];
    if (!asset) return null;
    await db
      .update(schema.message)
      .set({ mediaAssetId: asset.id })
      .where(eq(schema.message.id, messageId));
    if (asset.fetchStatus === "pending") {
      // Descarga in-process, sin bloquear la ingesta; on-demand reintenta.
      void ensureAssetAvailable(organizationId, asset.id).catch(() => {});
    }
    return asset;
  } catch (err) {
    console.warn(`[media] no se pudo registrar el adjunto de ${messageId}:`, err);
    return null;
  }
}

/**
 * Alta/resolución de contacto por teléfono (alta manual / seeds). La ingesta
 * del webhook usa `getOrCreateContactByIdentity` (003) — este helper deriva la
 * identidad del teléfono normalizado y delega ahí.
 */
export async function getOrCreateContact(
  organizationId: string,
  phone: string,
  name?: string | null
) {
  const normalized = normalizeMx(phone);
  return getOrCreateContactByIdentity(organizationId, {
    identity: normalized,
    phone: normalized,
    waUserId: null,
    profileName: name ?? null,
  });
}

export async function getOrCreateConversation(
  organizationId: string,
  contactId: string,
  opts?: { channel?: Channel; threadRef?: string | null }
) {
  const db = getDb();
  const inserted = await db
    .insert(schema.conversation)
    .values({
      id: newId("conversation"),
      organizationId,
      contactId,
      channel: opts?.channel ?? "whatsapp",
      channelThreadRef: opts?.threadRef ?? null,
      // 027: hereda la pausa del contacto en el mismo INSERT.
      aiEnabled: sql<boolean>`coalesce((select not c.ai_paused from contact c where c.id = ${contactId}), true)`,
    })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) return inserted[0];

  const rows = await db
    .select()
    .from(schema.conversation)
    .where(
      and(
        eq(schema.conversation.organizationId, organizationId),
        eq(schema.conversation.contactId, contactId),
        eq(schema.conversation.isTest, false)
      )
    )
    .limit(1);
  const existing = rows[0];
  if (!existing) throw new Error("conversación no encontrada tras upsert");
  // 014: el hilo de la plataforma puede aparecer despues (o cambiar); se
  // guarda en cuanto se conoce para poder responder.
  if (opts?.threadRef && existing.channelThreadRef !== opts.threadRef) {
    await db
      .update(schema.conversation)
      .set({ channelThreadRef: opts.threadRef, updatedAt: new Date() })
      .where(eq(schema.conversation.id, existing.id));
    existing.channelThreadRef = opts.threadRef;
  }
  return existing;
}

/**
 * Procesa el `value` de un cambio `messages` del webhook: mensajes entrantes
 * (idempotentes por wa_message_id) y actualizaciones de estado.
 */
export async function processMessagesValue(value: WebhookValue): Promise<void> {
  const phoneNumberId = value.metadata?.phone_number_id;
  if (!phoneNumberId) return;

  const credentials = await getCredentialsByPhoneNumberId(phoneNumberId);
  if (!credentials) {
    // Caso típico: webhook/override configurado ANTES de guardar la conexión
    // en el wizard — el evento llega pero no hay a qué organización enrutarlo.
    console.warn(
      `[webhook] evento para phone_number_id desconocido (${phoneNumberId}): ` +
        "guarda la conexión en Configuración → WhatsApp para recibir mensajes"
    );
    return;
  }

  const organizationId = credentials.organizationId;

  for (const status of value.statuses ?? []) {
    await applyStatusUpdate(organizationId, status);
  }

  for (const msg of value.messages ?? []) {
    if (msg.type === "revoke") {
      await marcarEliminado(organizationId, msg);
      continue;
    }
    if (msg.type === "edit") {
      await aplicarEdicion(organizationId, msg);
      continue;
    }
    if (!SUPPORTED_TYPES.has(msg.type) && !BUTTON_REPLY_TYPES.has(msg.type)) {
      continue; // reacciones, etc.: ignorar
    }
    const contenido = contenidoEntrante(msg);
    if (!contenido) {
      console.warn(
        `[webhook] respuesta de botón ${msg.id} (${msg.type}) sin rótulo ni identificador: descartada`
      );
      continue;
    }
    const resolved = resolveIdentity(msg, value.contacts);
    if (!resolved) {
      // Mensaje sin NINGUNA identidad utilizable (ni teléfono ni BSUID):
      // registrar y descartar — jamás reventar el webhook (003).
      console.warn(
        `[webhook] mensaje ${msg.id} sin identidad utilizable (sin from ni from_user_id): descartado`
      );
      continue;
    }
    await ingestInboundMessage({
      organizationId,
      identity: resolved,
      waMessageId: msg.id,
      type: contenido.type,
      text: contenido.text,
      timestamp: msg.timestamp,
      media: mediaInputFrom(msg),
      replyToWaMessageId: citaDelWebhook(msg),
      // 018: normalizado aquí, en el adaptador del canal; la ingesta no sabe
      // de qué forma lo mandó Meta.
      anuncio: anuncioDeWhatsapp(msg.referral),
    });
  }
}

/**
 * 008 — Echoes de coexistence (`smb_message_echoes`): mensajes que el dueño
 * envió A MANO desde la app de WhatsApp Business del teléfono. Se registran
 * como salientes `origin='manual'` y pausan la IA (decisión del dueño
 * 2026-08-04). JAMÁS tocan la ventana de 24 h ni disparan al agente.
 */
export async function processEchoesValue(value: WebhookValue): Promise<void> {
  const phoneNumberId = value.metadata?.phone_number_id;
  if (!phoneNumberId) return;

  const credentials = await getCredentialsByPhoneNumberId(phoneNumberId);
  if (!credentials) {
    console.warn(
      `[webhook] echo para phone_number_id desconocido (${phoneNumberId}): descartado`
    );
    return;
  }

  // Meta documenta `message_echoes`; parser tolerante a `messages` (R1).
  const echoes = value.message_echoes ?? value.messages ?? [];
  for (const echo of echoes) {
    if (echo.type === "revoke") {
      await marcarEliminado(credentials.organizationId, echo);
      continue;
    }
    if (echo.type === "edit") {
      await aplicarEdicion(credentials.organizationId, echo);
      continue;
    }
    if (!SUPPORTED_TYPES.has(echo.type)) continue;
    const recipient = echoRecipient(echo);
    if (!recipient) {
      // Solo las llaves: nunca el contenido del mensaje.
      console.warn(
        `[webhook] echo ${echo.id} sin destinatario (llaves: ${Object.keys(echo).join(",")}): descartado`
      );
      continue;
    }
    try {
      await ingestManualEcho(credentials.organizationId, echo, recipient);
    } catch (err) {
      // Un echo malformado jamás tumba el webhook (edge case del spec).
      console.error(`[webhook] error procesando echo ${echo.id}:`, err);
    }
  }
}

/**
 * A quién iba el echo. Con teléfono viene en `to`. Con un lead que Meta ya
 * identifica solo por BSUID, el echo llega SIN `to` (visto en producción,
 * 2026-10-15) y el payload no documenta otro campo: el BSUID va dentro del
 * propio wamid, que es base64 de `<destinatario><id>`. Se intenta `to_user_id`
 * por si Meta lo agrega, y si no, se lee del wamid.
 */
export function echoRecipient(
  echo: WebhookMessage
): { phone: string } | { bsuid: string } | null {
  if (echo.to) return { phone: echo.to };
  if (echo.to_user_id) return { bsuid: echo.to_user_id };
  const raw = echo.id.startsWith("wamid.") ? echo.id.slice(6) : echo.id;
  const decoded = Buffer.from(raw, "base64").toString("latin1");
  const bsuid = decoded.match(/[A-Z]{2}\.\d{6,}/)?.[0];
  return bsuid ? { bsuid } : null;
}

async function ingestManualEcho(
  organizationId: string,
  echo: WebhookMessage,
  recipient: { phone: string } | { bsuid: string }
): Promise<void> {
  const db = getDb();
  const phone = "phone" in recipient ? normalizeMx(recipient.phone) : null;

  const { contact } = await getOrCreateContactByIdentity(organizationId, {
    identity: phone ?? `${BSUID_PREFIX}${"bsuid" in recipient ? recipient.bsuid : ""}`,
    phone,
    waUserId: "bsuid" in recipient ? recipient.bsuid : null,
    profileName: null,
  });
  const conversation = await getOrCreateConversation(organizationId, contact.id);

  const waTimestamp = toDate(echo.timestamp);

  // Meta emite `smb_message_echoes` TAMBIÉN para mensajes enviados por
  // Cloud API (no solo los manuales del celular): el wa_message_id del
  // echo cambia respecto al que dio la respuesta del POST /messages, así
  // que el UNIQUE por waMessageId no basta para dedup. Buscamos por texto
  // + ventana temporal: si ya hay un `out` reciente con el mismo texto en
  // la conversación, este echo es de un mensaje que Vocero ya guardó.
  const echoText = echo.text?.body ?? null;
  if (echoText !== null) {
    const cutoff = new Date(waTimestamp.getTime() - 5 * 60 * 1000);
    const twin = await db
      .select({ id: schema.message.id })
      .from(schema.message)
      .where(
        and(
          eq(schema.message.organizationId, organizationId),
          eq(schema.message.conversationId, conversation.id),
          eq(schema.message.direction, "out"),
          eq(schema.message.text, echoText),
          gte(schema.message.waTimestamp, cutoff)
        )
      )
      .limit(1);
    if (twin[0]) return; // ya lo teníamos: fue enviado por Cloud API o por otro echo previo
  }

  // Idempotencia dura: los mensajes ya registrados (o echoes repetidos) no
  // duplican efectos — mismo wa_message_id → sin inserción ni handoff extra.
  const inserted = await db
    .insert(schema.message)
    .values({
      id: newId("message"),
      organizationId,
      conversationId: conversation.id,
      waMessageId: echo.id,
      direction: "out",
      type: echo.type,
      text: echoText,
      status: "sent",
      origin: "manual",
      // 039: el dueño también cita desde el teléfono.
      replyToWaMessageId: citaDelWebhook(echo),
      waTimestamp,
    })
    .onConflictDoNothing({ target: [schema.message.waMessageId] })
    .returning();
  const message = inserted[0];
  if (!message) return; // duplicado
  console.log(`[webhook] echo manual guardado en ${conversation.id} (${echo.type})`);

  const mediaInput = mediaInputFrom(echo);
  const asset = mediaInput
    ? await attachMediaAsset(organizationId, message.id, mediaInput)
    : null;

  // Solo lastMessageAt: un mensaje del negocio NUNCA abre la ventana de 24 h.
  await db
    .update(schema.conversation)
    .set({ lastMessageAt: waTimestamp, updatedAt: new Date() })
    .where(eq(schema.conversation.id, conversation.id));

  // Pausa automática de la IA, idempotente y atómica (solo si no hay handoff).
  // 068: la misma que usa la Bandeja (`pausa-manual.ts`). 076: anota la hora en
  // que escribió la persona, la de Meta.
  const pausada = await pausarIaPorRespuestaManual(organizationId, conversation.id, waTimestamp);
  // 900: lo escrito desde la app del teléfono. El número es compartido: no se
  // sabe qué persona fue, y la bitácora lo dice así.
  await recordAudit({
    organizationId,
    action: "mensaje.enviado",
    entityType: "conversation",
    entityId: conversation.id,
    after: { tipo: echo.type, texto: message.text },
    reason: pausada ? "IA pausada por respuesta manual" : null,
    actor: { type: "whatsapp_app" },
    origin: "webhook",
  });

  publish(organizationId, {
    type: "message.new",
    data: {
      conversationId: conversation.id,
      message: serializeMessage(
        message,
        asset,
        await resolverCita(organizationId, message)
      ),
    },
  });
  publish(organizationId, {
    type: "conversation.updated",
    data: { conversation: { id: conversation.id } },
  });
}

export async function ingestInboundMessage(input: {
  organizationId: string;
  identity: ResolvedIdentity;
  waMessageId: string;
  type: string;
  text: string | null;
  timestamp: string;
  media?: MediaInput | null;
  /** 039: `wamid` del mensaje que el cliente citó, si citó alguno. */
  replyToWaMessageId?: string | null;
  /** 014: hilo en la plataforma de origen (Zernio); null en WhatsApp. */
  threadRef?: string | null;
  /** 016/018: el anuncio que abrió la conversación, ya normalizado por el canal. */
  anuncio?: AnuncioDeOrigen | null;
}): Promise<void> {
  const db = getDb();
  const { organizationId } = input;

  const { contact } = await getOrCreateContactByIdentity(
    organizationId,
    input.identity
  );
  const conversation = await getOrCreateConversation(
    organizationId,
    contact.id,
    { channel: contact.channel, threadRef: input.threadRef ?? null }
  );

  // 016/018 — Si el mensaje viene de un anuncio, capturar su origen ANTES del
  // dedup de mensaje: es idempotente por sí mismo (el primer anuncio gana) y
  // así un reintento de Meta que llegue con el referral no lo pierde por
  // haberse cortado antes en el dedup. Siempre, desde 018: la bandeja dice de
  // qué anuncio llegó cada quien; sin la bandera ATRIBUCION se guarda sin el
  // identificador de clic (lo decide `registrarAnuncioDeOrigen`). Si falla,
  // el mensaje del cliente entra igual: el anuncio es contexto, el mensaje es
  // lo que importa.
  if (input.anuncio) {
    try {
      await registrarAnuncioDeOrigen({
        organizationId,
        contactId: contact.id,
        conversationId: conversation.id,
        anuncio: input.anuncio,
      });
    } catch (err) {
      console.warn(
        `[atribucion] no se registró el anuncio de ${conversation.id}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  const waTimestamp = toDate(input.timestamp);

  // 906 — ¿Escribe desde una campaña de correo? Igual que el anuncio: antes del
  // dedup, idempotente por sí mismo, y su fallo no detiene el mensaje.
  const campaign = campanaDeCorreo(input.text);
  if (campaign) {
    try {
      await registrarCampanaDeCorreo({
        organizationId,
        contactId: contact.id,
        conversationId: conversation.id,
        waMessageId: input.waMessageId,
        campaign,
        at: waTimestamp,
      });
    } catch (err) {
      console.warn(
        `[atribucion] no se registró la campaña de correo de ${conversation.id}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  // Idempotencia dura: mismo wa_message_id → sin efectos adicionales.
  const inserted = await db
    .insert(schema.message)
    .values({
      id: newId("message"),
      organizationId,
      conversationId: conversation.id,
      waMessageId: input.waMessageId,
      direction: "in",
      type: input.type,
      text: input.text,
      status: "delivered",
      replyToWaMessageId: input.replyToWaMessageId ?? null,
      waTimestamp,
    })
    .onConflictDoNothing({ target: [schema.message.waMessageId] })
    .returning();
  const message = inserted[0];
  if (!message) return; // duplicado

  const asset = input.media
    ? await attachMediaAsset(organizationId, message.id, input.media)
    : null;

  await db
    .update(schema.conversation)
    .set({
      lastInboundAt: waTimestamp,
      lastMessageAt: waTimestamp,
      unreadCount: sql`${schema.conversation.unreadCount} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(schema.conversation.id, conversation.id));

  await onLeadActivity(organizationId, contact.id, waTimestamp);

  publish(organizationId, {
    type: "message.new",
    data: {
      conversationId: conversation.id,
      message: serializeMessage(
        message,
        asset,
        await resolverCita(organizationId, message)
      ),
    },
  });
  publish(organizationId, {
    type: "conversation.updated",
    data: { conversation: { id: conversation.id } },
  });

  // 076: una pausa vencida, o un traspaso que el equipo dejó de atender, se
  // levanta con este mensaje del cliente, que es el que abre la ventana. Antes
  // del turno del agente, que lee la conversación ya sin pausa.
  if (!conversation.aiEnabled || conversation.handoffAt) {
    const vuelta = await devolverALaIaSiToca(organizationId, conversation.id);
    if (vuelta) {
      publish(organizationId, {
        type: "conversation.updated",
        data: { conversation: { id: conversation.id } },
      });
    }
  }

  await maybeRunAgentTurn(conversation.id);
}

function toDate(timestamp: string): Date {
  const n = Number(timestamp);
  if (Number.isFinite(n) && n > 0) return new Date(n * 1000);
  return new Date();
}

/**
 * El remitente borró un mensaje en WhatsApp: Meta manda `type: "revoke"` con
 * el wamid del original (solo en coexistencia, hasta 2 días después). Se marca
 * el renglón —nunca se crea uno vacío— y la bandeja lo pinta en vivo.
 */
async function marcarEliminado(organizationId: string, msg: WebhookMessage) {
  const original = msg.revoke?.original_message_id;
  if (!original) return;
  const db = getDb();
  const [row] = await db
    .update(schema.message)
    .set({ deletedAt: new Date() })
    .where(
      scoped(
        schema.message.organizationId,
        organizationId,
        eq(schema.message.waMessageId, original)
      )
    )
    .returning({ id: schema.message.id, conversationId: schema.message.conversationId });
  if (!row) return; // no lo tenemos (anterior al CRM o de otra línea)
  publish(organizationId, {
    type: "message.deleted",
    data: { conversationId: row.conversationId, messageId: row.id },
  });
}

/** El texto nuevo de un `edit`: el cuerpo si es texto, el pie si es un adjunto. */
export function textoEditado(msg: WebhookMessage): string | null {
  const nuevo = msg.edit?.message;
  if (!nuevo) return null;
  if (typeof nuevo.text?.body === "string") return nuevo.text.body;
  const tipo = typeof nuevo.type === "string" ? nuevo.type : "";
  const media = nuevo[tipo] as { caption?: unknown } | undefined;
  return typeof media?.caption === "string" ? media.caption : null;
}

/**
 * El remitente editó un mensaje en WhatsApp: Meta manda `type: "edit"` con el
 * wamid del original y el contenido nuevo (solo coexistencia, hasta 15 min).
 * Se reescribe el texto (o el pie del adjunto) del renglón original —nunca
 * se crea uno nuevo— y la bandeja lo pinta en vivo con «Editado».
 */
async function aplicarEdicion(organizationId: string, msg: WebhookMessage) {
  const original = msg.edit?.original_message_id;
  const nuevo = textoEditado(msg);
  if (!original || nuevo === null) return;
  const db = getDb();
  const [row] = await db
    .select({
      id: schema.message.id,
      conversationId: schema.message.conversationId,
      mediaAssetId: schema.message.mediaAssetId,
    })
    .from(schema.message)
    .where(
      scoped(
        schema.message.organizationId,
        organizationId,
        eq(schema.message.waMessageId, original)
      )
    )
    .limit(1);
  if (!row) return; // no lo tenemos (anterior al CRM o de otra línea)
  const ahora = new Date();
  if (row.mediaAssetId) {
    await db
      .update(schema.mediaAsset)
      .set({ caption: nuevo })
      .where(eq(schema.mediaAsset.id, row.mediaAssetId));
    await db.update(schema.message).set({ editedAt: ahora }).where(eq(schema.message.id, row.id));
  } else {
    await db
      .update(schema.message)
      .set({ text: nuevo, editedAt: ahora })
      .where(eq(schema.message.id, row.id));
  }
  publish(organizationId, {
    type: "message.edited",
    data: { conversationId: row.conversationId, messageId: row.id },
  });
}

export function serializeMessage(
  m: typeof schema.message.$inferSelect,
  media: typeof schema.mediaAsset.$inferSelect | null = null,
  /** 039: el mensaje citado ya resuelto (`resolverCitas`); null si no está. */
  cita: CitaEncontrada | null = null
) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    direction: m.direction,
    type: m.type,
    text: m.text,
    status: m.status,
    /** Motivo del fallo, ya traducido a algo accionable (`describeSendError`). */
    error: m.error,
    aiGenerated: m.aiGenerated,
    origin: m.origin,
    deletedAt: m.deletedAt ? m.deletedAt.toISOString() : null,
    editedAt: m.editedAt ? m.editedAt.toISOString() : null,
    media: media
      ? {
          assetId: media.id,
          kind: media.kind,
          mimeType: media.mimeType,
          fileName: media.fileName,
          fileSize: media.fileSize,
          caption: media.caption,
          fetchStatus: media.fetchStatus,
          payload: media.payload,
        }
      : null,
    /** 039: se le puede responder citando (tiene id en la plataforma). */
    quotable: Boolean(m.waMessageId),
    replyTo: m.replyToWaMessageId ? aCitaDto(cita) : null,
    createdAt: (m.waTimestamp ?? m.createdAt).toISOString(),
  };
}
