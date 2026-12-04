"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * 903 — Llamada de WhatsApp desde el navegador del asesor.
 *
 * El audio va directo navegador ↔ Meta por WebRTC. Meta es ICE-lite y escucha
 * en IP pública: no hace falta STUN/TURN (si un firewall lo bloquea, se nota en
 * la prueba real y entonces se agrega TURN). El CRM solo pasa la oferta y la
 * respuesta SDP; el estado se consulta cada segundo mientras dura la llamada.
 */

type CallDto = {
  id: string;
  status: "dialing" | "ringing" | "accepted" | "ended" | "failed";
  outcome: string | null;
  error: string | null;
  durationSec: number | null;
  acceptedAt: string | null;
  sdpAnswer: string | null;
};

export type CallState = {
  conversationId: string;
  name: string;
  phase: "starting" | CallDto["status"];
  callId: string | null;
  acceptedAt: string | null;
  error: string | null;
  outcome: string | null;
  muted: boolean;
};

const POLL_MS = 1000;
const ICE_WAIT_MS = 2500;

function micError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "El navegador bloqueó el micrófono. Permítelo en el candado de la barra de direcciones y vuelve a llamar.";
  if (name === "NotFoundError") return "No se encontró un micrófono conectado.";
  return "No se pudo usar el micrófono.";
}

/** Espera a que el navegador junte sus candidatos ICE (o se rinde a los 2,5 s). */
function iceGathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => pc.iceGatheringState === "complete" && done();
    pc.addEventListener("icegatheringstatechange", check);
    setTimeout(done, ICE_WAIT_MS);
  });
}

export function useWaCall() {
  const [call, setCall] = useState<CallState | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const callIdRef = useRef<string | null>(null);
  const answeredRef = useRef(false);

  const cleanup = useCallback(() => {
    pcRef.current?.close();
    pcRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (audioRef.current) audioRef.current.srcObject = null;
    callIdRef.current = null;
    answeredRef.current = false;
  }, []);

  const finish = useCallback(
    (patch: Partial<CallState>) => {
      cleanup();
      setCall((c) => (c ? { ...c, ...patch } : c));
      // El resultado queda a la vista unos segundos y la barra se va sola.
      setTimeout(() => setCall((c) => (c && (c.phase === "ended" || c.phase === "failed") ? null : c)), 5000);
    },
    [cleanup]
  );

  const start = useCallback(
    async (conversationId: string, name: string) => {
      if (callIdRef.current || pcRef.current) return;
      setCall({ conversationId, name, phase: "starting", callId: null, acceptedAt: null, error: null, outcome: null, muted: false });
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        finish({ phase: "failed", error: micError(err) });
        return;
      }
      streamRef.current = stream;
      const pc = new RTCPeerConnection({ iceServers: [] });
      pcRef.current = pc;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      pc.ontrack = (e) => {
        if (!audioRef.current) audioRef.current = new Audio();
        audioRef.current.srcObject = e.streams[0] ?? new MediaStream([e.track]);
        void audioRef.current.play().catch(() => {});
      };
      try {
        await pc.setLocalDescription(await pc.createOffer());
        await iceGathered(pc);
        const res = await fetch("/api/calls", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ conversationId, sdp: pc.localDescription?.sdp ?? "" }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          id?: string;
          status?: CallDto["status"];
          error?: { message?: string } | string | null;
        };
        if (!res.ok || !data.id) {
          const msg = data.error && typeof data.error === "object" ? data.error.message : undefined;
          finish({ phase: "failed", error: msg ?? "No se pudo iniciar la llamada." });
          return;
        }
        callIdRef.current = data.id;
        setCall((c) => (c ? { ...c, callId: data.id!, phase: data.status ?? "dialing" } : c));
      } catch {
        finish({ phase: "failed", error: "No se pudo iniciar la llamada." });
      }
    },
    [finish]
  );

  // Consulta el estado mientras la llamada viva.
  const activeId = call?.callId && call.phase !== "ended" && call.phase !== "failed" ? call.callId : null;
  useEffect(() => {
    if (!activeId) return;
    let stop = false;
    const tick = async () => {
      const res = await fetch(`/api/calls/${activeId}`, { cache: "no-store" }).catch(() => null);
      if (stop || !res?.ok) return;
      const dto = (await res.json()) as CallDto;
      if (dto.sdpAnswer && !answeredRef.current && pcRef.current) {
        answeredRef.current = true;
        await pcRef.current.setRemoteDescription({ type: "answer", sdp: dto.sdpAnswer }).catch(() => {
          answeredRef.current = false;
        });
      }
      if (dto.status === "ended" || dto.status === "failed") {
        finish({ phase: dto.status, outcome: dto.outcome, error: dto.error, acceptedAt: dto.acceptedAt });
        return;
      }
      setCall((c) => (c ? { ...c, phase: dto.status, acceptedAt: dto.acceptedAt } : c));
    };
    const t = setInterval(() => void tick(), POLL_MS);
    void tick();
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [activeId, finish]);

  const hangup = useCallback(async () => {
    const id = callIdRef.current;
    if (!id) {
      finish({ phase: "ended", outcome: "no_answer" });
      return;
    }
    const res = await fetch(`/api/calls/${id}/terminate`, { method: "POST" }).catch(() => null);
    const dto = res?.ok ? ((await res.json()) as CallDto) : null;
    finish({ phase: "ended", outcome: dto?.outcome ?? "completed", acceptedAt: dto?.acceptedAt ?? null });
  }, [finish]);

  const toggleMute = useCallback(() => {
    const track = streamRef.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setCall((c) => (c ? { ...c, muted: !track.enabled } : c));
  }, []);

  // Cerrar la pestaña cuelga: la llamada nunca queda abierta sin nadie.
  useEffect(() => {
    const onHide = () => {
      const id = callIdRef.current;
      if (id) void fetch(`/api/calls/${id}/terminate`, { method: "POST", keepalive: true });
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      onHide();
      cleanup();
    };
  }, [cleanup]);

  return { call, start, hangup, toggleMute };
}

function useElapsed(since: string | null): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  if (!since) return "";
  const s = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const OUTCOME_LABEL: Record<string, string> = {
  completed: "Llamada terminada",
  no_answer: "No contestó",
  rejected: "Rechazó la llamada",
  failed: "La llamada falló",
};

/** Barra flotante de la llamada en curso: sigue visible aunque se cambie de chat. */
export function CallBar({
  call,
  onHangup,
  onToggleMute,
}: {
  call: CallState;
  onHangup: () => void;
  onToggleMute: () => void;
}) {
  const elapsed = useElapsed(call.phase === "accepted" ? call.acceptedAt : null);
  const live = call.phase !== "ended" && call.phase !== "failed";
  const label =
    call.phase === "starting"
      ? "Preparando…"
      : call.phase === "dialing"
        ? "Llamando…"
        : call.phase === "ringing"
          ? "Timbrando…"
          : call.phase === "accepted"
            ? `En llamada · ${elapsed}`
            : call.error ?? OUTCOME_LABEL[call.outcome ?? ""] ?? "Llamada terminada";

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="call-bar"
      data-phase={call.phase}
      className="fixed bottom-4 right-4 z-50 flex max-w-[min(420px,calc(100vw-2rem))] items-center gap-3 rounded-2xl border bg-popover px-4 py-3 shadow-pop"
    >
      <span
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
          live ? "bg-success-tint text-success-text" : "bg-muted text-text-3"
        )}
        aria-hidden
      >
        <Phone className="h-4 w-4" strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold leading-tight">{call.name}</p>
        <p className={cn("mt-0.5 text-[12.5px] leading-snug", call.phase === "failed" ? "text-danger-text" : "text-text-2")}>
          {label}
        </p>
      </div>
      {live && (
        <>
          <button
            onClick={onToggleMute}
            aria-label={call.muted ? "Activar micrófono" : "Silenciar micrófono"}
            aria-pressed={call.muted}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border-strong text-text-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {call.muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <button
            onClick={onHangup}
            aria-label="Colgar"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-destructive text-destructive-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PhoneOff className="h-4 w-4" />
          </button>
        </>
      )}
    </div>
  );
}
