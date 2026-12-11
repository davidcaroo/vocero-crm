"use client";

import { useState } from "react";
import { Phone } from "lucide-react";

type Dto = {
  transcript: string | null;
  audioUrl: string | null;
  audioDeletedAt: string | null;
};

/** 904 — Renglón «Resumen de la llamada» con la transcripción a un clic (y el audio, solo el dueño). */
export function CallSummaryBlock({ messageId, text }: { messageId: string; text: string | null }) {
  const [open, setOpen] = useState(false);
  const [dto, setDto] = useState<Dto | null>(null);
  const [error, setError] = useState(false);

  const toggle = async () => {
    setOpen((o) => !o);
    if (dto || open) return;
    const res = await fetch(`/api/calls/transcript/${messageId}`, { cache: "no-store" }).catch(() => null);
    if (res?.ok) setDto((await res.json()) as Dto);
    else setError(true);
  };

  return (
    <span className="block" data-testid="call-summary">
      <span className="inline-flex items-start gap-1.5">
        <Phone className="mt-[3px] h-3.5 w-3.5 shrink-0" strokeWidth={1.7} aria-hidden />
        <span className="whitespace-pre-wrap break-words">{text}</span>
      </span>
      <button
        type="button"
        onClick={() => void toggle()}
        aria-expanded={open}
        className="mt-1.5 block text-[12.5px] font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {open ? "Ocultar transcripción" : "Ver transcripción"}
      </button>
      {open && (
        <span className="mt-1.5 block border-t pt-1.5 text-[13px]">
          {error ? (
            <span className="text-text-3">No se pudo cargar la transcripción.</span>
          ) : !dto ? (
            <span className="text-text-3">Cargando…</span>
          ) : (
            <>
              {dto.audioUrl && <audio controls preload="none" src={dto.audioUrl} className="mb-1.5 h-9 w-full max-w-[320px]" />}
              {dto.audioDeletedAt && (
                <span className="mb-1 block text-[12px] text-text-3">El audio se borró a los 90 días.</span>
              )}
              <span data-testid="call-transcript" className="block whitespace-pre-wrap break-words text-text-2">
                {dto.transcript ?? "Sin transcripción."}
              </span>
            </>
          )}
        </span>
      )}
    </span>
  );
}
