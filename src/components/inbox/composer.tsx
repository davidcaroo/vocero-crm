"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { guardarBorrador, leerBorrador } from "@/lib/borradores";
import { QuickReplyMenu } from "./quick-reply-menu";
import {
  aplicarRespuesta,
  filtrarRespuestas,
  rellenarVariables,
  tokenRapido,
  type RespuestaRapida,
} from "@/lib/respuestas-rapidas";
import {
  Clock3,
  FileText,
  Lock,
  MapPin,
  Paperclip,
  Send,
  UserRound,
  X,
} from "lucide-react";
import type { ConversationDto, MessageDto, TemplateDto } from "@/lib/types";
import { cn } from "@/lib/utils";
import { citaDe, formatBytes, formatRemaining } from "./helpers";
import { QuoteBlock } from "./quote-block";
import { TemplateSender } from "./template-sender";
import { EmojiPicker } from "./emoji-picker";
import { insertAtSelection } from "@/lib/emojis";

/** 008 — Panel secundario del clip: formulario de ubicación o contacto. */
type AttachPanel = "location" | "contact" | null;

/** Extrae lat,long de "21.019, -101.257" o de un enlace de Google Maps. */
function parseCoords(raw: string): { latitude: number; longitude: number } | null {
  const m =
    raw.match(/(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/) ??
    raw.match(/@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/);
  if (!m) return null;
  const latitude = Number(m[1]);
  const longitude = Number(m[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

export function Composer({
  conversation,
  onSend,
  onSent,
  replyTo = null,
  onReplyChange,
  onNota,
}: {
  conversation: ConversationDto;
  onSend: (text: string, replyTo: MessageDto | null) => Promise<string | null>;
  onSent: () => void;
  /** 039: el mensaje al que se está respondiendo citando, si hay. */
  replyTo?: MessageDto | null;
  onReplyChange?: (m: MessageDto | null) => void;
  /**
   * 050 — Guardar una nota interna (solo la ve el equipo). Con ella aparecen
   * las pestañas «Responder | Nota interna», también con la ventana cerrada.
   * Devuelve el error a mostrar, o `null`.
   */
  onNota?: (texto: string) => Promise<string | null>;
}) {
  // 051 — Lo escrito en esta conversación vuelve al regresar a ella.
  const [text, setText] = useState(() => leerBorrador("responder", conversation.id));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<TemplateDto[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [panel, setPanel] = useState<AttachPanel>(null);
  const [coordsRaw, setCoordsRaw] = useState("");
  const [placeName, setPlaceName] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // De upstream 041 — Dónde dejar el cursor cuando el texto con el emoji ya se pintó.
  const emojiCaret = useRef<number | null>(null);
  // 049 — Respuestas rápidas: la lista de la organización (null = sin cargar),
  // el `/atajo` que se está escribiendo y la opción resaltada. `cerradoEn`
  // guarda dónde empezaba el token que se cerró con Escape: no vuelve a abrir
  // hasta que se escriba otra `/`.
  const [respuestas, setRespuestas] = useState<RespuestaRapida[] | null>(null);
  const [puedeEditarRespuestas, setPuedeEditarRespuestas] = useState(false);
  const [token, setToken] = useState<{ inicio: number; consulta: string } | null>(null);
  const [activa, setActiva] = useState(0);
  const [cerradoEn, setCerradoEn] = useState<number | null>(null);
  // 050 — Responder al cliente o anotar para el equipo.
  const [modo, setModo] = useState<"responder" | "nota">("responder");
  const [nota, setNota] = useState(() => leerBorrador("nota", conversation.id));
  const [guardandoNota, setGuardandoNota] = useState(false);
  useEffect(() => {
    guardarBorrador("nota", conversation.id, nota);
  }, [conversation.id, nota]);

  // 049 — La lista se pide una vez: el compositor se monta con cada conversación.
  useEffect(() => {
    let vivo = true;
    fetch("/api/quick-replies")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { respuestas?: RespuestaRapida[]; puedeEditar?: boolean } | null) => {
        if (!vivo || !d) return;
        setRespuestas(d.respuestas ?? []);
        setPuedeEditarRespuestas(Boolean(d.puedeEditar));
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, []);

  /** 049 — Relee el `/atajo` que hay antes del cursor (al teclear, hacer clic o moverse). */
  function releerToken() {
    const el = taRef.current;
    if (!el) return;
    const t = el.selectionStart === el.selectionEnd ? tokenRapido(el.value, el.selectionStart) : null;
    setToken((antes) => {
      if (t?.inicio !== antes?.inicio || t?.consulta !== antes?.consulta) setActiva(0);
      return t;
    });
    if (!t) setCerradoEn(null);
  }

  /** 049 — Cambia el `/atajo` por la respuesta (con `{nombre}` relleno); no envía. */
  function elegirRespuesta(r: RespuestaRapida) {
    const el = taRef.current;
    if (!el || !token) return;
    const insercion = rellenarVariables(r.texto, conversation.contact.name);
    const next = aplicarRespuesta(text, token.inicio, el.selectionStart, insercion);
    emojiCaret.current = next.cursor;
    setText(next.texto);
    setToken(null);
    setCerradoEn(null);
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/templates")
      .then((r) => (r.ok ? r.json() : { templates: [] }))
      .then((d: { templates?: TemplateDto[] }) => {
        if (!cancelled)
          setTemplates((d.templates ?? []).filter((t) => t.status === "approved"));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // 039: al elegir «Responder» se escribe ya, sin buscar el campo.
  useEffect(() => {
    if (replyTo) taRef.current?.focus();
  }, [replyTo]);

  /** 039: el id citado, para los envíos que esperan respuesta del servidor. */
  const replyField = replyTo ? { replyToMessageId: replyTo.id } : {};

  // La URL del preview de imagen se libera al reemplazar/limpiar el archivo.
  useEffect(() => {
    return () => {
      if (filePreview) URL.revokeObjectURL(filePreview);
    };
  }, [filePreview]);

  // 051 — Cada cambio se guarda como borrador (vaciar la caja lo borra).
  useEffect(() => {
    guardarBorrador("responder", conversation.id, text);
  }, [text, conversation.id]);
  // Un borrador largo vuelve con la caja a su altura (solo al montar).
  useEffect(() => {
    autogrow();
  }, []);

  useLayoutEffect(() => {
    const el = taRef.current;
    if (!el || emojiCaret.current === null) return;
    el.focus();
    el.setSelectionRange(emojiCaret.current, emojiCaret.current);
    emojiCaret.current = null;
    autogrow();
  }, [text]);

  /** El emoji entra en el cursor (o en lugar de la selección); no envía. */
  function insertEmoji(emoji: string) {
    const el = taRef.current;
    if (!el || sending) return;
    const next = insertAtSelection(text, el.selectionStart, el.selectionEnd, emoji);
    if (next.text === text) {
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
      return;
    }
    emojiCaret.current = next.caret;
    setText(next.text);
  }

  function autogrow() {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }

  function pickFile(f: File | null) {
    if (filePreview) URL.revokeObjectURL(filePreview);
    setFile(f);
    setFilePreview(f && f.type.startsWith("image/") ? URL.createObjectURL(f) : null);
    setPanel(null);
    setError(null);
  }

  async function apiSend(path: string, init: RequestInit): Promise<string | null> {
    const res = await fetch(path, init);
    if (res.ok) return null;
    const data = (await res.json().catch(() => null)) as { message?: string } | null;
    return data?.message ?? `Error ${res.status}`;
  }

  async function submit() {
    setError(null);

    if (file) {
      // El adjunto sí espera: sube el archivo y no tiene sentido encolar otro
      // mientras tanto.
      if (sending) return;
      setSending(true);
      const form = new FormData();
      form.set("file", file);
      const caption = text.trim();
      if (caption) form.set("caption", caption);
      if (replyTo) form.set("replyToMessageId", replyTo.id);
      const err = await apiSend(
        `/api/conversations/${conversation.id}/messages/media`,
        { method: "POST", body: form }
      );
      setSending(false);
      if (err) {
        setError(err);
        return;
      }
      pickFile(null);
      setText("");
      if (taRef.current) taRef.current.style.height = "auto";
      onReplyChange?.(null);
      onSent();
      return;
    }

    const value = text.trim();
    if (!value) return;
    // Aquí NO se espera al servidor. Enviar tarda ~1.5 s (el viaje a Meta) y
    // durante ese rato el renglón siguiente se escribía encima del anterior y
    // salía todo como un solo mensaje. El campo se limpia ya; la burbuja
    // "enviando" del hilo es la que informa el estado real.
    setText("");
    if (taRef.current) taRef.current.style.height = "auto";
    const cita = replyTo;
    onReplyChange?.(null);
    const err = await onSend(value, cita);
    if (err) {
      setError(err);
      // 039: la cita vuelve con el texto.
      if (cita) onReplyChange?.(cita);
      // Lo que no salió vuelve al campo. Si ya empezaste a escribir otra cosa
      // se antepone en vez de pisarte: nada se pierde en silencio.
      setText((actual) => (actual ? `${value}\n${actual}` : value));
      taRef.current?.focus();
      setTimeout(autogrow, 0);
    }
  }

  async function submitLocation() {
    const coords = parseCoords(coordsRaw);
    if (!coords) {
      setError("Coordenadas inválidas — pega «lat, long» o un enlace de Google Maps");
      return;
    }
    setSending(true);
    setError(null);
    const err = await apiSend(`/api/conversations/${conversation.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "location",
        location: { ...coords, ...(placeName.trim() ? { name: placeName.trim() } : {}) },
        ...replyField,
      }),
    });
    setSending(false);
    if (err) {
      setError(err);
      return;
    }
    setPanel(null);
    setCoordsRaw("");
    setPlaceName("");
    onReplyChange?.(null);
    onSent();
  }

  async function submitContact() {
    if (!contactName.trim() || contactPhone.trim().length < 5) {
      setError("El contacto necesita nombre y teléfono");
      return;
    }
    setSending(true);
    setError(null);
    const err = await apiSend(`/api/conversations/${conversation.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "contacts",
        contacts: [{ name: contactName.trim(), phone: contactPhone.trim() }],
        ...replyField,
      }),
    });
    setSending(false);
    if (err) {
      setError(err);
      return;
    }
    setPanel(null);
    setContactName("");
    setContactPhone("");
    onReplyChange?.(null);
    onSent();
  }

  // 050 — Las pestañas van arriba en TODAS las ramas: anotar no depende de
  // la ventana de Meta, y con la ventana cerrada es cuando más se necesita.
  const pestanas = onNota ? (
    <div role="tablist" aria-label="Qué escribir" className="mb-2 flex gap-1">
      {(
        [
          ["responder", "Responder"],
          ["nota", "Nota interna"],
        ] as const
      ).map(([valor, etiqueta]) => (
        <button
          key={valor}
          type="button"
          role="tab"
          aria-selected={modo === valor}
          onClick={() => {
            setModo(valor);
            setError(null);
          }}
          className={cn(
            "rounded-full px-3 py-1 text-xs font-semibold transition-colors",
            modo === valor
              ? valor === "nota"
                ? "bg-warning-tint text-warning-text ring-1 ring-warning-soft"
                : "bg-brand-tint text-brand-text"
              : "text-text-3 hover:bg-secondary hover:text-foreground"
          )}
        >
          {valor === "nota" && <Lock className="mr-1 inline h-3 w-3 align-[-1px]" strokeWidth={2} />}
          {etiqueta}
        </button>
      ))}
    </div>
  ) : null;

  async function guardarNota() {
    const texto = nota.trim();
    if (!onNota || !texto || guardandoNota) return;
    setGuardandoNota(true);
    setError(null);
    const err = await onNota(texto);
    setGuardandoNota(false);
    if (err) setError(err);
    else setNota("");
  }

  if (onNota && modo === "nota") {
    return (
      <div className="border-t bg-background px-[18px] pb-3.5 pt-3">
        {pestanas}
        <div
          data-modo="nota"
          className="flex items-end gap-2 rounded-[18px] border border-warning-soft bg-warning-tint py-1.5 pl-3 pr-1.5"
        >
          <Lock className="mb-2 h-4 w-4 shrink-0 text-warning-text" strokeWidth={1.8} aria-hidden />
          <textarea
            value={nota}
            rows={2}
            autoFocus
            placeholder="Nota interna: solo la ve tu equipo…"
            aria-label="Nota interna"
            onChange={(e) => setNota(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void guardarNota();
              } else if (e.key === "Escape") {
                setModo("responder");
              }
            }}
            className="max-h-[120px] w-full resize-none self-center bg-transparent py-1 text-sm leading-relaxed text-foreground outline-none placeholder:text-warning-text placeholder:opacity-70"
          />
          <button
            onClick={() => void guardarNota()}
            disabled={guardandoNota || !nota.trim()}
            className={cn(
              "shrink-0 rounded-full bg-foreground px-3 py-1.5 text-xs font-semibold text-background transition-opacity",
              (guardandoNota || !nota.trim()) && "opacity-40"
            )}
          >
            {guardandoNota ? "Guardando…" : "Guardar nota"}
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between">
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : (
            <span />
          )}
          <p className="font-mono text-[10.5px] tracking-[0.04em] text-text-3">
            No se envía al cliente
          </p>
        </div>
      </div>
    );
  }

  if (!conversation.windowOpen) {
    return (
      <div className="border-t bg-background px-[18px] py-3.5">
        {pestanas}
        <div className="mb-3 flex items-start gap-2 rounded-md border border-warning-soft bg-warning-tint p-3 text-sm text-warning-text">
          <Clock3 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.7} />
          <div>
            <p className="font-medium">La ventana de 24 horas está cerrada.</p>
            <p className="opacity-80">
              WhatsApp solo permite texto libre dentro de las 24 horas
              siguientes al último mensaje del cliente. Para retomar la
              conversación, envía una plantilla aprobada.
            </p>
          </div>
        </div>
        <TemplateSender conversationId={conversation.id} onSent={onSent} />
      </div>
    );
  }

  const canSubmit = file !== null || text.trim().length > 0;

  // 049 — El menú de respuestas rápidas, si hay una `/` escribiéndose.
  const opcionesRapidas = token ? filtrarRespuestas(respuestas ?? [], token.consulta).slice(0, 50) : [];
  const menuRapido = token !== null && respuestas !== null && cerradoEn !== token.inicio;

  return (
    <div className="relative border-t bg-background px-[18px] pb-3.5 pt-3">
      {pestanas}
      {templates.length > 0 && !file && panel === null && (
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {templates.slice(0, 4).map((t) => (
            <button
              key={t.id}
              className="rounded-full border border-border-strong bg-background px-3 py-1 text-xs font-semibold text-text-2 transition-colors hover:border-brand hover:bg-brand-tint hover:text-brand-text"
              onClick={() => {
                const firstName = conversation.contact.name.split(" ")[0] ?? "";
                setText(t.body.replace(/\{\{\s*1\s*\}\}/g, firstName));
                taRef.current?.focus();
                setTimeout(autogrow, 0);
              }}
              title={t.body}
            >
              {t.name.replace(/_/g, " ")}
            </button>
          ))}
        </div>
      )}

      {replyTo && (
        <div
          data-replying-to={replyTo.id}
          className="mb-2.5 flex items-center gap-2 rounded-md border bg-subtle p-2"
        >
          <QuoteBlock
            cita={citaDe(replyTo)}
            contactName={conversation.contact.name}
            className="flex-1"
          />
          <button
            onClick={() => onReplyChange?.(null)}
            aria-label="Cancelar respuesta"
            title="Cancelar respuesta"
            className="shrink-0 rounded p-1 text-text-3 hover:bg-secondary hover:text-foreground"
          >
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>
      )}

      {file && (
        <div className="mb-2.5 flex items-center gap-2.5 rounded-md border bg-subtle p-2.5">
          {filePreview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={filePreview}
              alt={file.name}
              className="h-14 w-14 rounded object-cover"
            />
          ) : (
            <FileText className="h-8 w-8 shrink-0 text-brand" strokeWidth={1.5} />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{file.name}</p>
            <p className="text-xs text-text-3">
              {formatBytes(file.size)} · el texto de abajo va como pie del adjunto
            </p>
          </div>
          <button
            onClick={() => pickFile(null)}
            aria-label="Quitar adjunto"
            className="rounded p-1 text-text-3 hover:bg-secondary hover:text-foreground"
          >
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>
      )}

      {panel === "location" && (
        <div className="mb-2.5 flex flex-wrap items-end gap-2 rounded-md border bg-subtle p-2.5">
          <label className="min-w-0 flex-1 text-xs text-text-2">
            Coordenadas o enlace de Google Maps
            <input
              value={coordsRaw}
              onChange={(e) => setCoordsRaw(e.target.value)}
              placeholder="21.019, -101.257"
              className="mt-1 w-full rounded-md border border-border-strong bg-background px-2.5 py-1.5 text-sm outline-none transition-[border-color,box-shadow] focus:border-brand focus:ring-[3px] focus:ring-brand-soft"
            />
          </label>
          <label className="min-w-0 flex-1 text-xs text-text-2">
            Nombre del lugar (opcional)
            <input
              value={placeName}
              onChange={(e) => setPlaceName(e.target.value)}
              placeholder="Oficina AISHIA"
              className="mt-1 w-full rounded-md border border-border-strong bg-background px-2.5 py-1.5 text-sm outline-none transition-[border-color,box-shadow] focus:border-brand focus:ring-[3px] focus:ring-brand-soft"
            />
          </label>
          <button
            onClick={() => void submitLocation()}
            disabled={sending}
            className="rounded-full bg-brand px-3.5 py-1.5 text-sm font-semibold text-brand-fg shadow-sm hover:bg-brand-hover disabled:opacity-40"
          >
            Enviar ubicación
          </button>
          <button
            onClick={() => setPanel(null)}
            aria-label="Cancelar"
            className="rounded p-1 text-text-3 hover:bg-secondary"
          >
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>
      )}

      {panel === "contact" && (
        <div className="mb-2.5 flex flex-wrap items-end gap-2 rounded-md border bg-subtle p-2.5">
          <label className="min-w-0 flex-1 text-xs text-text-2">
            Nombre
            <input
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Xavier Pérez"
              className="mt-1 w-full rounded-md border border-border-strong bg-background px-2.5 py-1.5 text-sm outline-none transition-[border-color,box-shadow] focus:border-brand focus:ring-[3px] focus:ring-brand-soft"
            />
          </label>
          <label className="min-w-0 flex-1 text-xs text-text-2">
            Teléfono
            <input
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="+52 462 123 4567"
              className="mt-1 w-full rounded-md border border-border-strong bg-background px-2.5 py-1.5 text-sm outline-none transition-[border-color,box-shadow] focus:border-brand focus:ring-[3px] focus:ring-brand-soft"
            />
          </label>
          <button
            onClick={() => void submitContact()}
            disabled={sending}
            className="rounded-full bg-brand px-3.5 py-1.5 text-sm font-semibold text-brand-fg shadow-sm hover:bg-brand-hover disabled:opacity-40"
          >
            Enviar contacto
          </button>
          <button
            onClick={() => setPanel(null)}
            aria-label="Cancelar"
            className="rounded p-1 text-text-3 hover:bg-secondary"
          >
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>
      )}

      {/* 049 — El menú de respuestas rápidas, si hay una `/` escribiéndose. */}
      {menuRapido && (
        <QuickReplyMenu
          opciones={opcionesRapidas}
          activa={activa}
          vacio={(respuestas ?? []).length === 0}
          puedeEditar={puedeEditarRespuestas}
          onElegir={elegirRespuesta}
          onActiva={setActiva}
        />
      )}

      {/* La caja de escritura en píldora, como la del mockup de la landing */}
      <div className="flex items-end gap-2 rounded-[23px] border border-border-strong bg-background py-1.5 pl-2 pr-1.5 shadow-sm transition-[border-color,box-shadow] focus-within:border-brand focus-within:ring-[3px] focus-within:ring-brand-soft">
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
        />
        <EmojiPicker disabled={sending} onSelect={insertEmoji} onOpen={() => setPanel(null)} />
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            onClick={() => fileRef.current?.click()}
            aria-label="Adjuntar archivo"
            title="Adjuntar imagen, video, audio o documento"
            className="rounded p-1.5 text-text-3 transition-colors hover:bg-secondary hover:text-foreground"
          >
            <Paperclip className="h-[18px] w-[18px]" strokeWidth={1.7} />
          </button>
          <button
            onClick={() => setPanel(panel === "location" ? null : "location")}
            aria-label="Enviar ubicación"
            title="Enviar ubicación"
            className={cn(
              "rounded p-1.5 text-text-3 transition-colors hover:bg-secondary hover:text-foreground",
              panel === "location" && "bg-secondary text-brand"
            )}
          >
            <MapPin className="h-[18px] w-[18px]" strokeWidth={1.7} />
          </button>
          <button
            onClick={() => setPanel(panel === "contact" ? null : "contact")}
            aria-label="Compartir contacto"
            title="Compartir contacto"
            className={cn(
              "rounded p-1.5 text-text-3 transition-colors hover:bg-secondary hover:text-foreground",
              panel === "contact" && "bg-secondary text-brand"
            )}
          >
            <UserRound className="h-[18px] w-[18px]" strokeWidth={1.7} />
          </button>
        </div>
        <textarea
          ref={taRef}
          placeholder={file ? "Pie del adjunto (opcional)…" : "Escribe una respuesta…"}
          value={text}
          rows={1}
          onChange={(e) => {
            setText(e.target.value);
            autogrow();
            releerToken();
          }}
          onSelect={releerToken}
          onBlur={() => setToken(null)}
          onKeyDown={(e) => {
            // 049 — Con el menú abierto, el teclado es suyo.
            if (menuRapido && token) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const n = opcionesRapidas.length;
                if (n) setActiva((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                return;
              }
              if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                e.preventDefault();
                const elegida = opcionesRapidas[activa];
                if (elegida) elegirRespuesta(elegida);
                else setCerradoEn(token.inicio);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setCerradoEn(token.inicio);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            } else if (e.key === "Escape" && replyTo) {
              onReplyChange?.(null);
            }
          }}
          className="max-h-[120px] w-full resize-none self-center bg-transparent py-1 text-sm leading-relaxed outline-none placeholder:text-text-3"
        />
        <button
          onClick={() => void submit()}
          disabled={sending || !canSubmit}
          aria-label="Enviar"
          className={cn(
            "flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg transition-[opacity,background-color] hover:bg-brand-hover",
            (sending || !canSubmit) && "opacity-40"
          )}
        >
          <Send className="h-4 w-4" strokeWidth={1.7} />
        </button>
      </div>
      <div className="mt-1.5 flex items-center justify-between">
        {error ? <p className="text-xs text-destructive">{error}</p> : <span />}
        <p className="font-mono text-[10.5px] tracking-[0.04em] text-text-3">
          Ventana abierta · quedan {formatRemaining(conversation.windowRemainingMs)}
        </p>
      </div>
    </div>
  );
}
