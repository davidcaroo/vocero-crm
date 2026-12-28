/** DTOs que viajan por la API interna (lado cliente). */

import type { Channel } from "@/lib/channels";
import type { EsperaDto } from "@/lib/esperando";

export type ConversationDto = {
  id: string;
  /** 014: canal de la conversacion, para el distintivo de la bandeja. */
  channel: Channel;
  contact: { id: string; name: string; phone: string | null };
  stageName: string | null;
  aiEnabled: boolean;
  handoffAt: string | null;
  /** 076 — Fin de la pausa manual con duración; null = indefinida (o sin pausa). */
  aiPausedUntil: string | null;
  handoffReason: string | null;
  lastInboundAt: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  windowOpen: boolean;
  windowRemainingMs: number;
  /** 039 — El canal permite responder citando (hoy solo WhatsApp). */
  composer: { quoteReply: boolean };
  preview: string | null;
  /**
   * 077 — Si espera a una persona: desde cuándo y hasta cuándo se le puede
   * contestar con texto libre. null = no espera a nadie. Lo calcula la lista
   * (`server/inbox/esperando.ts`); la pestaña, el cintillo y el aviso leen
   * esto mismo con `lib/esperando.ts`.
   */
  espera: EsperaDto | null;
  /** 018: el anuncio que abrió la conversación, para la marca de la lista. */
  anuncio: {
    headline: string | null;
    sourceId: string | null;
    /** `post` si fue una publicación y no un anuncio. */
    sourceType: string | null;
  } | null;
};

/** 018 — De qué anuncio llegó un contacto, como lo ve la bandeja. */
export type AnuncioDto = {
  sourceId: string | null;
  sourceType: string | null;
  /** Solo https. */
  sourceUrl: string | null;
  headline: string | null;
  body: string | null;
  mediaType: string | null;
  /** Imagen del creativo, servida por `/api/media/{id}`. */
  imageAssetId: string | null;
  /** Si Meta mandó identificador de clic. El valor no sale del servidor. */
  hasCtwaClid: boolean;
  capturedAt: string;
};

/** 008 — Adjunto de un mensaje, para previsualización en el hilo. */
export type MessageMediaDto = {
  assetId: string;
  kind:
    | "image"
    | "video"
    | "audio"
    | "document"
    | "sticker"
    | "location"
    | "contacts";
  mimeType: string | null;
  fileName: string | null;
  fileSize: number | null;
  caption: string | null;
  fetchStatus: "available" | "pending" | "failed";
  /** location {latitude, longitude, name?, address?} / contacts (subset). */
  payload: unknown;
};

export type MessageDto = {
  id: string;
  conversationId: string;
  direction: "in" | "out";
  type: string;
  text: string | null;
  status: "pending" | "sent" | "delivered" | "read" | "failed";
  /** Motivo del fallo en lenguaje llano cuando status = "failed". */
  error: string | null;
  aiGenerated: boolean;
  /** 008 — Origen del saliente (en entrantes viene 'operator' y se ignora). */
  origin: "ai" | "operator" | "manual" | "template";
  /** Su remitente lo borró en WhatsApp; la burbuja dice «eliminado». */
  deletedAt?: string | null;
  /** Su remitente lo editó en WhatsApp; el texto ya es el nuevo. */
  editedAt?: string | null;
  media: MessageMediaDto | null;
  /** 039 — Tiene id en la plataforma: se le puede responder citando. */
  quotable: boolean;
  /** 039 — El mensaje que cita, o null si no cita ninguno. */
  replyTo: QuotedMessageDto | null;
  createdAt: string;
};

/**
 * 039 — Lo que se enseña de un mensaje citado. Con `id: null` el original no
 * está en el CRM (anterior a la instalación o de un tipo que no se guarda).
 */
export type QuotedMessageDto = {
  id: string | null;
  direction: "in" | "out" | null;
  type: string | null;
  text: string | null;
  mediaKind: string | null;
};

export type TemplateDto = {
  id: string;
  name: string;
  language: string;
  category: string;
  body: string;
  status: "draft" | "pending" | "approved" | "rejected";
  rejectionReason: string | null;
};

export type StageDto = {
  id: string;
  name: string;
  position: number;
  kind: "open" | "won" | "lost";
};

/** Un dato de la ficha. Escalar a propósito: ver `server/bot/ficha`. */
export type FichaValue = string | number | boolean;

/**
 * Ficha de calificación del lead. Claves libres: cada negocio califica
 * distinto, así que las define quien pregunta —el agente o el dueño— y el CRM
 * no las cablea.
 */
export type FichaDto = Record<string, FichaValue>;

export type ContactDto = {
  id: string;
  name: string;
  /** null en contactos que llegaron solo con BSUID (003). */
  phone: string | null;
  notes: string | null;
  /** Etapa del embudo del lead asociado; null si el contacto no tiene lead. */
  stageName: string | null;
  archivedAt: string | null;
  /** 027 — El agente no le responde a esta persona: la atiende el equipo. */
  aiPaused?: boolean;
  /** De dónde salió el prospecto, capturada o deducida. */
  source?: SourceDto;
  /** Prioridad del lead asociado; null si nadie la fijó. */
  priority?: PriorityValue | null;
  /** Lo que se sabe del lead. `{}` mientras nadie haya calificado. */
  ficha?: FichaDto;
};

/* ============================================================
 * Bitácora de etapas
 * ============================================================ */

/**
 * Por qué se perdió un trato. Lista corta a propósito: una taxonomía larga se
 * responde "otro" y deja de informar.
 *
 * 901: las cinco primeras salieron de las notas reales de Logincargo, donde
 * 111 de 159 perdidos eran "otro" con el motivo escrito a mano ("solicita
 * trabajo", "vincular vehículo", "op en Bogotá"…). Fuente única: el esquema,
 * la API y el diálogo leen de aquí.
 */
export const LOSS_REASONS = [
  "busca_empleo",
  "ofrece_servicios",
  "fuera_cobertura",
  "servicio_no_ofrecido",
  "no_interesado",
  "precio",
  "no_es_perfil",
  "sin_presupuesto",
  "eligio_otro",
  "nunca_contesto",
  "otro",
] as const;

export type LossReason = (typeof LOSS_REASONS)[number];

export const LOSS_REASON_LABEL: Record<LossReason, string> = {
  busca_empleo: "Busca empleo",
  ofrece_servicios: "Ofrece servicios o vehículo",
  fuera_cobertura: "Fuera de cobertura",
  servicio_no_ofrecido: "Servicio que no hacemos",
  no_interesado: "No le interesó",
  precio: "Le pareció caro",
  no_es_perfil: "No era el perfil",
  sin_presupuesto: "Sin presupuesto ahora",
  eligio_otro: "Se fue con otro",
  nunca_contesto: "Nunca contestó",
  otro: "Otro",
};

/** Quién provocó un movimiento de etapa. */
export type StageChangeSource = "dueno" | "bot" | "sistema" | "migracion";

/* ============================================================
 * Fuente del prospecto
 * ============================================================ */

export type SourceValue =
  | "anuncio"
  | "organico"
  | "referido"
  | "conocido"
  | "correo"
  | "otro";

export type SourceDto = {
  /** "desconocida" cuando nadie la capturó y no se pudo deducir. */
  value: SourceValue | "desconocida";
  /** `deducida` = la infirió el sistema; `capturada` = la puso el dueño. */
  source: "capturada" | "deducida";
};

/* ============================================================
 * Prioridad del lead
 * ============================================================ */

/** La fija el dueño; NULL = nadie la ha decidido (no es "media"). */
export type PriorityValue = "alta" | "media" | "baja";
