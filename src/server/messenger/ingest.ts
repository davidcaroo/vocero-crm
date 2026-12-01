import { and, eq, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { publish } from "@/server/events/bus";
import { recordAudit } from "@/server/audit/record";
import {
  channelFallback,
  FB_PREFIX,
  getOrCreateContactByIdentity,
} from "@/server/inbox/identity";
import {
  attachMediaAsset,
  getOrCreateConversation,
  ingestInboundMessage,
  serializeMessage,
  type MediaInput,
} from "@/server/inbox/ingest";
import {
  getMessengerCredentialsByAccountRef,
  getMessengerCredentialsByPageId,
} from "@/server/messenger/credentials";
import { fetchMessengerProfileName } from "@/server/messenger/send";
import { zernioSentAtSeconds, type ZernioEvent } from "@/server/zernio";

/**
 * 017 — Adaptadores de entrada del canal de Messenger.
 *
 * Dos fuentes con formatos que no se parecen: Meta manda los mensajes de la
 * página con `object: "page"` y la forma `entry[].messaging[]`; Zernio manda un
 * evento plano con `account`. Cada una se normaliza aquí y de ahí en adelante
 * corre el MISMO núcleo de ingesta que ya resuelve contacto, conversación,
 * idempotencia y bus de eventos (SSE).
 *
 * Los normalizadores son funciones puras para poder probarlos sin base de
 * datos: qué se ingiere y qué se descarta (echos, acuses, postbacks, otra
 * plataforma) es la parte que más fácil se rompe cuando el proveedor cambia un
 * campo.
 */

/** Un mensaje entrante ya en la forma que entiende el núcleo. */
export type MessengerInbound = {
  /** Llave de enrutado: la página (Meta) o la cuenta de Zernio. */
  routeKey: string;
  /**
   * Page-Scoped ID del OTRO extremo de la conversación (el contacto).
   *   entrante → sender.id
   *   echo     → recipient.id (la página se lo envió al cliente)
   */
  psid: string;
  /** Id del mensaje en la plataforma, para deduplicar. */
  messageId: string;
  text: string | null;
  /** Tipo para la bandeja: text | image | video | audio | document | sticker | unsupported */
  type: string;
  /** Segundos desde epoch, como lo consume el núcleo. */
  timestamp: string;
  /** Nombre del perfil si la fuente lo entrega (Zernio sí, Meta no). */
  profileName: string | null;
  /** Hilo en la plataforma de origen: hace falta para responder por Zernio. */
  threadRef: string | null;
  /**
   * true = mensaje que la página envió a mano desde Facebook / Meta Business
   * Suite / la app móvil. Se guarda como saliente `origin='manual'` y pausa
   * la IA (mismo patrón que WA `smb_message_echoes` e IG `is_echo`).
   */
  isEcho?: boolean;
  /** URL efímera del adjunto (Meta). null para Zernio o texto puro. */
  attachmentUrl?: string | null;
};

type MetaPagePayload = {
  object?: string;
  entry?: Array<{
    id?: string;
    time?: number;
    messaging?: Array<{
      sender?: { id?: string };
      recipient?: { id?: string };
      timestamp?: number;
      message?: {
        mid?: string;
        text?: string;
        is_echo?: boolean;
        attachments?: Array<{
          type?: string;
          payload?: { url?: string; sticker_id?: number };
        }>;
      };
      postback?: unknown;
      delivery?: unknown;
      read?: unknown;
    }>;
  }>;
};

/**
 * Tipos de adjunto → tipo de mensaje del CRM. Meta entrega el adjunto como
 * URL efímera (~60 s); el binario se descarga inline dentro de la ingesta
 * (ver `downloadFbAttachment`) y se guarda como `mediaAsset` con storagePath
 * para que Sofía pueda ver la imagen y la bandeja la muestre.
 */
const ATTACHMENT_TYPE: Record<string, string> = {
  image: "image",
  video: "video",
  audio: "audio",
  file: "document",
  document: "document",
};

/** Plataformas con las que Zernio nombra a Messenger. */
const ZERNIO_MESSENGER_PLATFORMS = new Set(["facebook", "messenger"]);

export function normalizeMetaPagePayload(payload: unknown): MessengerInbound[] {
  const body = payload as MetaPagePayload | null;
  if (!body || body.object !== "page") return [];

  const out: MessengerInbound[] = [];
  for (const entry of body.entry ?? []) {
    const pageId = entry.id;
    if (!pageId) continue;

    for (const m of entry.messaging ?? []) {
      const msg = m.message;
      // Acuses de entrega/lectura y postbacks no son mensajes: nada que
      // enseñar en la bandeja.
      if (!msg) continue;

      const mid = msg.mid;
      if (!mid) continue;

      const isEcho = msg.is_echo === true;
      // Echo → el contacto es el destinatario. Inbound → el remitente.
      const psid = isEcho ? m.recipient?.id : m.sender?.id;
      if (!psid) continue;

      const text =
        typeof msg.text === "string" && msg.text.length > 0 ? msg.text : null;
      const firstAttachment = msg.attachments?.[0];
      const type = resolveType(text, firstAttachment);
      if (!type) continue; // ni texto ni adjunto: no hay nada que ingerir

      // URL del adjunto (Meta): se descarga inline en `ingestAll`.
      const attachmentUrl =
        firstAttachment && !firstAttachment.payload?.sticker_id
          ? firstAttachment.payload?.url ?? null
          : null;

      out.push({
        routeKey: pageId,
        psid,
        messageId: mid,
        text,
        type,
        timestamp: String(
          m.timestamp ? Math.floor(m.timestamp / 1000) : Math.floor(Date.now() / 1000)
        ),
        // Meta no manda nombre ni usuario en el webhook: se consulta aparte.
        profileName: null,
        threadRef: null,
        isEcho,
        attachmentUrl,
      });
    }
  }
  return out;
}

/**
 * Evento de Zernio. El MISMO webhook trae Instagram, WhatsApp y X si esas
 * cuentas están conectadas: sin el filtro de plataforma acabaríamos ingiriendo
 * otro canal como si fueran mensajes de la página.
 */
export function normalizeZernioEvent(payload: unknown): MessengerInbound[] {
  const evt = payload as ZernioEvent | null;
  if (!evt || typeof evt !== "object") return [];

  const platform = (evt.account?.platform ?? "").toLowerCase();
  if (!ZERNIO_MESSENGER_PLATFORMS.has(platform)) return [];
  if (evt.event !== "message.received") return [];
  if (evt.message?.direction && evt.message.direction !== "incoming") return [];

  const accountRef = evt.account?.id;
  const psid = evt.message?.sender?.id;
  const messageId = evt.message?.id;
  if (!accountRef || !psid || !messageId) return [];

  const text =
    typeof evt.message?.text === "string" && evt.message.text.length > 0
      ? evt.message.text
      : null;
  const type = resolveType(text, evt.message?.attachments?.[0]);
  if (!type) return [];

  const sender = evt.message?.sender;
  return [
    {
      routeKey: accountRef,
      psid,
      messageId,
      text,
      type,
      timestamp: zernioSentAtSeconds(evt.message?.sentAt),
      profileName:
        sender?.name?.trim() ||
        (sender?.username ? `@${sender.username}` : null),
      // Opaco por contrato: se guarda tal cual y no se parsea. Es lo que hace
      // falta para responder por Zernio.
      threadRef: evt.message?.conversationId ?? null,
    },
  ];
}

function resolveType(
  text: string | null,
  attachment: { type?: string; payload?: { sticker_id?: number } } | undefined
): string | null {
  if (text) return "text";
  if (!attachment) return null;
  if (attachment.payload?.sticker_id) return "sticker";
  return ATTACHMENT_TYPE[attachment.type ?? ""] ?? "unsupported";
}

/**
 * ¿Hay que pedirle el nombre a Meta? Sí si el contacto no existe o si quedó
 * con el nombre genérico (la consulta falló la primera vez). Devuelve también
 * el id para corregir ese nombre genérico sin pisar uno editado a mano.
 */
async function nameLookup(
  organizationId: string,
  identity: string
): Promise<{ needed: boolean; contactId: string | null }> {
  const rows = await getDb()
    .select({ id: schema.contact.id, name: schema.contact.name })
    .from(schema.contact)
    .where(
      and(
        eq(schema.contact.organizationId, organizationId),
        eq(schema.contact.channel, "messenger"),
        eq(schema.contact.waIdentity, identity)
      )
    )
    .limit(1);
  const row = rows[0];
  if (!row) return { needed: true, contactId: null };
  return { needed: row.name === channelFallback("messenger"), contactId: row.id };
}

export async function processMetaPagePayload(payload: unknown): Promise<void> {
  await ingestAll(normalizeMetaPagePayload(payload), "meta");
}

export async function processZernioMessengerEvent(
  payload: unknown
): Promise<void> {
  await ingestAll(normalizeZernioEvent(payload), "zernio");
}

async function ingestAll(
  events: MessengerInbound[],
  source: "zernio" | "meta"
): Promise<void> {
  for (const evt of events) {
    const creds =
      source === "meta"
        ? await getMessengerCredentialsByPageId(evt.routeKey)
        : await getMessengerCredentialsByAccountRef(evt.routeKey);

    if (!creds) {
      console.warn(
        `[messenger] evento para una cuenta desconocida (${evt.routeKey}): ` +
          "guarda la conexión en Configuración → Messenger para recibir mensajes"
      );
      continue;
    }
    if (creds.source !== source) {
      // Defensa en profundidad: si esta instancia no habla con esa fuente, un
      // payload con su forma no puede ser legítimo aunque llegue por la URL
      // correcta. Sin esto, la única barrera de la forma ajena es la URL.
      console.warn(
        `[messenger] payload de ${source} en una instancia configurada como ` +
          `'${creds.source}': descartado`
      );
      continue;
    }

    const identity = `${FB_PREFIX}${evt.psid}`;

    // Adjunto Meta: la URL expira en ~60 s. Se descarga aquí; falla de red
    // deja `null` y el mensaje sigue con el texto (si hay) o se cae más
    // abajo con el fallback de tipo. Zernio no trae URL — descarta.
    let media: MediaInput | null = null;
    if (source === "meta" && evt.attachmentUrl) {
      media = await downloadFbAttachment(
        evt.messageId,
        evt.attachmentUrl,
        evt.type
      );
    }

    // Echo (solo Meta): mensaje que el dueño envió desde Facebook / MBS /
    // móvil. Se ingesta como saliente `origin='manual'` y pausa la IA.
    if (evt.isEcho) {
      try {
        await ingestFbManualEcho({
          organizationId: creds.organizationId,
          recipientPsid: evt.psid,
          messageId: evt.messageId,
          text: evt.text,
          media,
          timestamp: evt.timestamp,
          type: evt.type,
        });
      } catch (err) {
        console.error(`[messenger] echo fb_${evt.messageId} falló:`, err);
      }
      continue;
    }

    // El nombre se resuelve UNA vez, la primera que se ve al PSID: después el
    // contacto ya existe y el nombre que tenga (o el que editó el operador)
    // manda. Consultarlo en cada mensaje sería un viaje al proveedor por
    // renglón.
    let profileName = evt.profileName;
    if (!profileName) {
      const lookup = await nameLookup(creds.organizationId, identity);
      if (lookup.needed) {
        profileName = await fetchMessengerProfileName(creds, evt.psid);
        if (profileName && lookup.contactId) {
          await getDb()
            .update(schema.contact)
            .set({ name: profileName, updatedAt: new Date() })
            .where(
              and(
                eq(schema.contact.id, lookup.contactId),
                eq(schema.contact.name, channelFallback("messenger"))
              )
            );
        }
      }
    }

    await ingestInboundMessage({
      organizationId: creds.organizationId,
      identity: {
        identity,
        channel: "messenger",
        phone: null,
        waUserId: null,
        profileName,
      },
      // Prefijado para que no colisione jamás con un id de WhatsApp ni de
      // Instagram en el índice único de mensajes.
      waMessageId: `fb_${evt.messageId}`,
      type: media?.kind ?? evt.type,
      text: evt.text,
      media,
      timestamp: evt.timestamp,
      threadRef: evt.threadRef,
    });
  }
}

/**
 * Descarga un adjunto Meta (URL efímera ~60 s) a Buffer. `attachMediaAsset`
 * lo guarda después con el `assetId` real → `/api/media/[assetId]` lo halla.
 * Cualquier error queda como `null` — el mensaje sigue con texto o kind
 * "unsupported" para que la bandeja no lo pierda.
 */
async function downloadFbAttachment(
  mid: string,
  url: string,
  type: string
): Promise<MediaInput | null> {
  // Solo tipos que el mediaAsset.kind acepta.
  const kind = MEDIA_KIND_BY_TYPE[type];
  if (!kind) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      console.warn(`[messenger] adjunto ${mid} devolvió ${res.status}`);
      return null;
    }
    const mimeType =
      res.headers.get("content-type")?.split(";")[0]?.trim() ?? null;
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      kind,
      waMediaId: null,
      mimeType,
      fileName: null,
      caption: null,
      payload: { source: "messenger" },
      fetchStatus: "available",
      data: buf,
    };
  } catch (err) {
    console.warn(`[messenger] adjunto ${mid} falló:`, err);
    return null;
  }
}

const MEDIA_KIND_BY_TYPE: Record<string, MediaInput["kind"]> = {
  image: "image",
  video: "video",
  audio: "audio",
  document: "document",
};

/**
 * Echo de Messenger: mensaje que el dueño envió A MANO desde Facebook,
 * Meta Business Suite, o la app móvil de la página. Se registra como
 * saliente `origin='manual'` y pausa la IA — mismo patrón que
 * `smb_message_echoes` de WhatsApp y `is_echo` de Instagram. Idempotente
 * por `waMessageId`. Con dedup por texto+timestamp para NO duplicar los
 * mensajes que Vocero mismo envió por la Send API (Meta re-emite echo
 * también para esos).
 */
async function ingestFbManualEcho(input: {
  organizationId: string;
  recipientPsid: string;
  messageId: string;
  text: string | null;
  media: MediaInput | null;
  timestamp: string;
  type: string;
}): Promise<void> {
  const db = getDb();
  const identity = `${FB_PREFIX}${input.recipientPsid}`;

  const { contact } = await getOrCreateContactByIdentity(input.organizationId, {
    identity,
    channel: "messenger",
    phone: null,
    waUserId: null,
    profileName: null,
  });
  const conversation = await getOrCreateConversation(
    input.organizationId,
    contact.id,
    { channel: "messenger" }
  );

  const waTimestamp = new Date(Number(input.timestamp) * 1000);
  const waMessageId = `fb_${input.messageId}`;
  const messageType = input.media?.kind ?? input.type;

  // Meta emite echo también de lo que envió Vocero por API. Sin este check,
  // cada respuesta aparece duplicada (una "IA"/operador, otra "Celular").
  // El envío desde Vocero guarda el mid crudo y sin `waTimestamp`: se casa
  // por mid exacto (cubre adjuntos) y, si no, por texto en los últimos 5 min.
  const cutoff = new Date(waTimestamp.getTime() - 5 * 60 * 1000);
  const twin = await db
    .select({ id: schema.message.id })
    .from(schema.message)
    .where(
      and(
        eq(schema.message.organizationId, input.organizationId),
        eq(schema.message.conversationId, conversation.id),
        eq(schema.message.direction, "out"),
        or(
          eq(schema.message.waMessageId, input.messageId),
          input.text
            ? and(
                eq(schema.message.text, input.text),
                sql`coalesce(${schema.message.waTimestamp}, ${schema.message.createdAt}) >= ${cutoff.toISOString()}::timestamp`
              )
            : undefined
        )
      )
    )
    .limit(1);
  if (twin[0]) return; // ya guardado por el envío de Vocero o por echo previo

  const inserted = await db
    .insert(schema.message)
    .values({
      id: newId("message"),
      organizationId: input.organizationId,
      conversationId: conversation.id,
      waMessageId,
      direction: "out",
      type: messageType,
      text: input.text,
      status: "sent",
      origin: "manual",
      waTimestamp,
    })
    .onConflictDoNothing({ target: [schema.message.waMessageId] })
    .returning();
  if (!inserted[0]) return; // duplicado

  const asset = input.media
    ? await attachMediaAsset(input.organizationId, inserted[0].id, input.media)
    : null;

  await db
    .update(schema.conversation)
    .set({ lastMessageAt: waTimestamp, updatedAt: new Date() })
    .where(eq(schema.conversation.id, conversation.id));

  const paused = await db
    .update(schema.conversation)
    .set({
      aiEnabled: false,
      handoffAt: new Date(),
      handoffReason: "manual_reply",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.conversation.id, conversation.id),
        sql`${schema.conversation.handoffAt} is null`
      )
    )
    .returning();
  if (paused[0]) {
    console.log(
      `[messenger] respuesta manual del dueño en ${conversation.id} — IA pausada (manual_reply)`
    );
  }
  await recordAudit({
    organizationId: input.organizationId,
    action: "mensaje.enviado",
    entityType: "conversation",
    entityId: conversation.id,
    after: { canal: "messenger", texto: inserted[0].text },
    reason: paused[0] ? "IA pausada por respuesta manual" : null,
    actor: { type: "whatsapp_app", label: "Messenger (app del negocio)" },
    origin: "webhook",
  });

  publish(input.organizationId, {
    type: "message.new",
    data: {
      conversationId: conversation.id,
      message: serializeMessage(inserted[0], asset),
    },
  });
}
