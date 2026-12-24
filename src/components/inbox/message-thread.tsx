"use client";

import { CallSummaryBlock } from "./call-summary";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Clock3,
  FileText,
  Forward,
  Lock,
  MapPin,
  Paperclip,
  Phone,
  Reply,
  Smartphone,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react";
import { intercalarNotas, type NotaDto } from "@/lib/notas";
import type { ConversationDto, MessageDto, MessageMediaDto } from "@/lib/types";
import { claseReenvio, nombreReenvio } from "@/lib/reenvio";
import { ForwardDialog } from "./forward-dialog";
import { cn } from "@/lib/utils";
import { formatBytes, mediaLabel } from "./helpers";
import { LinkedText } from "./linked-text";
import { QuoteBlock } from "./quote-block";

function StatusTicks({ status }: { status: MessageDto["status"] }) {
  const cls = "h-[13px] w-[13px]";
  if (status === "pending") return <Clock3 className={cn(cls, "text-text-4")} strokeWidth={1.7} />;
  if (status === "sent") return <Check className={cn(cls, "text-text-4")} strokeWidth={1.7} />;
  if (status === "delivered")
    return <CheckCheck className={cn(cls, "text-text-4")} strokeWidth={1.7} />;
  if (status === "read")
    return <CheckCheck className={cn(cls, "text-[#53bdeb]")} strokeWidth={1.7} />;
  return <AlertTriangle className={cn(cls, "text-destructive")} strokeWidth={1.7} />;
}

type LocationPayload = {
  latitude?: number;
  longitude?: number;
  name?: string;
  address?: string;
};

type ContactPayload = {
  name?: { formatted_name?: string; first_name?: string } | string;
  phones?: { phone?: string }[];
  phone?: string;
};

/** 008 — Previsualización del adjunto de un mensaje, por tipo. */
function MediaBlock({ media }: { media: MessageMediaDto }) {
  const src = `/api/media/${media.assetId}`;

  if (media.kind === "location") {
    const loc = (media.payload ?? {}) as LocationPayload;
    const coords =
      typeof loc.latitude === "number" && typeof loc.longitude === "number"
        ? `${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}`
        : null;
    return (
      <span className="flex items-start gap-1.5">
        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand" strokeWidth={1.7} />
        <span className="min-w-0">
          <span className="block font-medium">{loc.name ?? "Ubicación"}</span>
          {loc.address && (
            <span className="block text-[12.5px] text-text-3">{loc.address}</span>
          )}
          {coords && (
            <a
              className="text-[12.5px] text-brand-ink underline-offset-2 hover:underline"
              href={`https://maps.google.com/?q=${loc.latitude},${loc.longitude}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              {coords} — abrir mapa
            </a>
          )}
        </span>
      </span>
    );
  }

  if (media.kind === "contacts") {
    const list = Array.isArray(media.payload)
      ? (media.payload as ContactPayload[])
      : [];
    return (
      <span className="flex flex-col gap-1">
        {list.length ? (
          list.map((c, i) => {
            const name =
              typeof c.name === "string"
                ? c.name
                : c.name?.formatted_name ?? c.name?.first_name ?? "Contacto";
            const phone = c.phones?.[0]?.phone ?? c.phone ?? null;
            return (
              <span key={i} className="flex items-center gap-1.5">
                <UserRound className="h-4 w-4 shrink-0 text-brand" strokeWidth={1.7} />
                <span>
                  <span className="block font-medium">{name}</span>
                  {phone && (
                    <span className="block text-[12.5px] text-text-3">{phone}</span>
                  )}
                </span>
              </span>
            );
          })
        ) : (
          <span className="text-text-3">Contacto compartido</span>
        )}
      </span>
    );
  }

  if (media.fetchStatus !== "available") {
    return (
      <span className="inline-flex items-center gap-1.5 text-text-3">
        <Paperclip className="h-3.5 w-3.5" strokeWidth={1.7} />
        {mediaLabel(media.kind)}
        {media.fetchStatus === "failed"
          ? " — contenido no disponible"
          : " — descargando…"}
      </span>
    );
  }

  if (media.kind === "image" || media.kind === "sticker") {
    return (
      <a href={src} target="_blank" rel="noreferrer noopener" title="Ver completa">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={media.caption ?? mediaLabel(media.kind)}
          className="max-h-72 max-w-full rounded-md object-contain"
          loading="lazy"
        />
      </a>
    );
  }
  if (media.kind === "video") {
    return (
      <video controls preload="metadata" className="max-h-72 max-w-full rounded-md">
        <source src={src} type={media.mimeType ?? undefined} />
      </video>
    );
  }
  if (media.kind === "audio") {
    return <audio controls preload="metadata" src={src} className="max-w-full" />;
  }
  // document
  return (
    <a
      className="flex items-center gap-2 rounded-md border border-border-strong bg-background px-2.5 py-2 hover:bg-subtle"
      href={src}
      download={media.fileName ?? undefined}
      target="_blank"
      rel="noreferrer noopener"
    >
      <FileText className="h-6 w-6 shrink-0 text-brand" strokeWidth={1.5} />
      <span className="min-w-0">
        <span className="block truncate font-medium">
          {media.fileName ?? "Documento"}
        </span>
        {media.fileSize != null && (
          <span className="block text-[12px] text-text-3">
            {formatBytes(media.fileSize)}
          </span>
        )}
      </span>
    </a>
  );
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86400000);
  if (d.toDateString() === today.toDateString()) return "Hoy";
  if (d.toDateString() === yesterday.toDateString()) return "Ayer";
  return d.toLocaleDateString("es-MX", { day: "numeric", month: "long" });
}

/**
 * 050 — Una nota interna en el hilo: a lo ancho, en ámbar y con candado, para
 * que nadie la confunda con un mensaje que vio el cliente. Sin responder ni
 * reenviar.
 */
function NotaInterna({ nota, onBorrar }: { nota: NotaDto; onBorrar?: (n: NotaDto) => void }) {
  return (
    <div
      data-nota-id={nota.id}
      className="my-2 rounded-[12px] border border-warning-soft bg-warning-tint px-3 py-2 text-[13.5px] leading-[1.45] text-foreground shadow-sm"
    >
      <div className="mb-0.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-warning-text">
        <Lock className="h-3 w-3" strokeWidth={2} aria-hidden />
        <span>Nota interna</span>
        <span className="font-normal opacity-80">
          · {nota.autor?.nombre ?? "Alguien del equipo"} · {bubbleTime(nota.createdAt)}
        </span>
        {nota.puedeBorrar && onBorrar && (
          <button
            type="button"
            onClick={() => onBorrar(nota)}
            aria-label="Borrar nota interna"
            title="Borrar nota"
            className="ml-auto rounded p-0.5 opacity-70 hover:bg-warning-soft hover:opacity-100"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        )}
      </div>
      <p className="whitespace-pre-wrap break-words">{nota.texto}</p>
    </div>
  );
}

function bubbleTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-MX", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function MessageThread({
  messages,
  conversations = [],
  onForwarded,
  contactName,
  onReply,
  notas = [],
  onBorrarNota,
}: {
  messages: MessageDto[];
  /** 059 — Destinos posibles del reenvío; sin `onForwarded` no se ofrece. */
  conversations?: ConversationDto[];
  onForwarded?: () => void;
  /** 039: quién firma las citas del cliente. */
  contactName: string;
  /** 039: presente solo si el canal permite responder citando. */
  onReply?: (m: MessageDto) => void;
  /** 050 — Notas internas de la conversación, intercaladas por hora. */
  notas?: NotaDto[];
  onBorrarNota?: (n: NotaDto) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // 059 — El mensaje que se está reenviando y el aviso de que salió.
  const [forwarding, setForwarding] = useState<MessageDto | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resaltado, setResaltado] = useState<string | null>(null);
  const resaltadoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 039: el clic en una cita lleva al original y lo resalta un momento.
  const irAlCitado = useCallback((id: string) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(id)}"]`
    );
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    setResaltado(id);
    if (resaltadoTimer.current) clearTimeout(resaltadoTimer.current);
    resaltadoTimer.current = setTimeout(() => setResaltado(null), 1600);
  }, []);

  useEffect(
    () => () => {
      if (resaltadoTimer.current) clearTimeout(resaltadoTimer.current);
    },
    []
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, notas.length]);

  return (
    <div
      ref={scrollRef}
      className="thread-bg flex flex-1 flex-col gap-[3px] overflow-y-auto px-3 py-5 sm:px-[6%]"
    >
      {forwarding && (
        <ForwardDialog
          message={forwarding}
          conversations={conversations}
          onClose={() => setForwarding(null)}
          onSent={(name) => {
            setNotice(`${nombreReenvio(forwarding).hecho} a ${name}`);
            setForwarding(null);
            onForwarded?.();
          }}
        />
      )}
      {notice && (
        <div
          role="status"
          className="sticky top-0 z-10 mx-auto mb-2 rounded-full border bg-background px-3 py-1 text-xs text-text-2 shadow-sm"
        >
          {notice}
        </div>
      )}
      {(() => {
        // 050 — Qué notas van antes de cada mensaje (y cuáles al final).
        const reparto = intercalarNotas(messages, notas);
        return (
          <>
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        // 059 — Se reenvía texto o adjunto; un mensaje borrado, no.
        const puedeReenviar = Boolean(onForwarded && !m.deletedAt && claseReenvio(m));
        // 039 + 059 — Responder citando y reenviar, junto a la burbuja (del
        // lado de adentro). En el teléfono no hay «pasar el ratón»: «Responder»
        // se ve siempre ahí.
        const acciones = (msg: MessageDto) => (
          <>
            {onReply && msg.quotable && !msg.deletedAt && (
              <button
                type="button"
                onClick={() => onReply(msg)}
                aria-label="Responder"
                title="Responder"
                className="shrink-0 rounded-full p-1.5 text-text-3 transition-opacity hover:bg-secondary hover:text-foreground focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              >
                <Reply className="h-4 w-4" strokeWidth={1.7} />
              </button>
            )}
            {puedeReenviar && (
              <button
                type="button"
                onClick={() => {
                  setNotice(null);
                  setForwarding(msg);
                }}
                aria-label="Reenviar"
                title="Reenviar"
                className="rounded-full p-1 text-text-3 opacity-0 transition-opacity hover:bg-secondary hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
              >
                <Forward className="h-4 w-4" strokeWidth={1.7} />
              </button>
            )}
          </>
        );
        const newDay =
          !prev ||
          new Date(prev.createdAt).toDateString() !==
            new Date(m.createdAt).toDateString();
        const grouped =
          !newDay && prev !== undefined && prev.direction === m.direction;
        const out = m.direction === "out";

        return (
          <div key={m.id}>
            {reparto.antes[i]!.map((n) => (
              <NotaInterna key={n.id} nota={n} onBorrar={onBorrarNota} />
            ))}
            {newDay && (
              <div className="my-3 flex justify-center">
                <span className="kicker rounded-full border border-border-strong bg-background px-3 py-1 text-text-2 shadow-sm">
                  {dayLabel(m.createdAt)}
                </span>
              </div>
            )}
            <div
              className={cn(
                "group flex items-center gap-1",
                out ? "justify-end" : "justify-start",
                grouped ? "mt-[3px]" : "mt-2.5"
              )}
            >
              {out && acciones(m)}
              <div
                data-message-id={m.id}
                className={cn(
                  // En el teléfono la burbuja necesita casi todo el renglón:
                  // con 64% cada mensaje se parte en tres líneas.
                  // Burbujas del mockup de la landing: el cliente entra en
                  // verde WhatsApp, el CRM contesta con el lavado del acento.
                  "max-w-[85%] rounded-[14px] border px-3 pb-1.5 pt-2 text-[13.5px] leading-[1.45] shadow-sm sm:max-w-[64%]",
                  out
                    ? "border-bubble-out-border bg-bubble-out text-bubble-out-text"
                    : "border-bubble-in-border bg-bubble-in",
                  !grouped && (out ? "rounded-tr-[5px]" : "rounded-tl-[5px]"),
                  resaltado === m.id && "ring-2 ring-brand"
                )}
              >
                {m.replyTo && !m.deletedAt && (
                  <QuoteBlock
                    cita={m.replyTo}
                    contactName={contactName}
                    onJump={irAlCitado}
                    className="mb-1.5"
                  />
                )}
                {m.deletedAt ? (
                  <span
                    className="inline-flex items-center gap-1.5 italic text-text-3"
                    title="Quien lo envió lo borró en WhatsApp"
                  >
                    🚫 Este mensaje fue eliminado
                  </span>
                ) : m.media ? (
                  <span className="block">
                    <MediaBlock media={m.media} />
                    {m.media.caption && (
                      <span className="mt-1 block whitespace-pre-wrap break-words">
                        <LinkedText text={m.media.caption} />
                      </span>
                    )}
                  </span>
                ) : m.type === "call" ? (
                  // 903: registro de una llamada de WhatsApp (no es un mensaje enviado).
                  <span className="inline-flex items-start gap-1.5">
                    <Phone className="mt-[3px] h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
                    <span>{m.text}</span>
                  </span>
                ) : m.type === "call_summary" ? (
                  // 904: resumen y transcripción de una llamada grabada.
                  <CallSummaryBlock messageId={m.id} text={m.text} />
                ) : m.type === "call_line" ? (
                  // 903: le escribió al número de llamadas, no al principal.
                  <span className="block">
                    <span className="mb-0.5 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                      <Phone className="h-3 w-3" strokeWidth={1.7} /> Al número de llamadas
                    </span>
                    <span className="block whitespace-pre-wrap break-words">
                      <LinkedText text={m.text} />
                    </span>
                  </span>
                ) : m.type === "text" || m.type === "template" ? (
                  <span className="whitespace-pre-wrap break-words">
                    <LinkedText text={m.text} />
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-text-3">
                    <Paperclip className="h-3.5 w-3.5" strokeWidth={1.7} />
                    {mediaLabel(m.type)}
                    {m.text ? ` — ${m.text}` : ""}
                  </span>
                )}
                <span className="float-right ml-2 mt-1 flex items-center gap-1">
                  {m.aiGenerated && (
                    <span
                      className="inline-flex items-center gap-0.5 text-[10px] font-medium text-brand-ink"
                      title="Respuesta generada por IA"
                    >
                      <Sparkles className="h-3 w-3" strokeWidth={1.7} /> IA
                    </span>
                  )}
                  {m.origin === "manual" && (
                    <span
                      className="inline-flex items-center gap-0.5 text-[10px] font-medium text-text-3"
                      title="Enviado a mano desde la app de WhatsApp Business"
                    >
                      <Smartphone className="h-3 w-3" strokeWidth={1.7} /> Celular
                    </span>
                  )}
                  {m.editedAt && !m.deletedAt && (
                    <span
                      className="text-[10px] italic text-text-3"
                      title="Quien lo envió lo editó en WhatsApp"
                    >
                      Editado
                    </span>
                  )}
                  <span className="font-mono text-[10px] tracking-[0.04em] text-text-3">
                    {bubbleTime(m.createdAt)}
                  </span>
                  {out && m.type !== "call" && m.type !== "call_summary" && <StatusTicks status={m.status} />}
                </span>
                {out && m.status === "failed" && (
                  // El triángulo solo decía "algo falló". El motivo lo manda
                  // Meta y lo guardábamos sin enseñarlo nunca.
                  <p className="mt-1.5 flex items-start gap-1.5 rounded-md border border-danger-soft bg-danger-tint px-2 py-1.5 text-[11.5px] leading-snug text-danger-text">
                    <AlertTriangle
                      className="mt-[1px] h-3.5 w-3.5 shrink-0"
                      strokeWidth={1.8}
                    />
                    <span>
                      <span className="font-semibold">No se entregó.</span>{" "}
                      {m.error ?? "Meta no informó el motivo."}
                    </span>
                  </p>
                )}
              </div>
              {!out && acciones(m)}
            </div>
          </div>
        );
      })}
      {reparto.alFinal.map((n) => (
        <NotaInterna key={n.id} nota={n} onBorrar={onBorrarNota} />
      ))}
          </>
        );
      })()}
    </div>
  );
}
