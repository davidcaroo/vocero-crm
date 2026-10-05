"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Confirmación con la marca del CRM en vez del `confirm()` del navegador.
 * Usa `<dialog>` nativo: `showModal()` ya trae el fondo inerte, el foco
 * atrapado y Esc para cerrar — sin librería.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-title"
      // Esc dispara `cancel`: se cierra por el mismo camino que el botón.
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      // Clic en el fondo (fuera de la tarjeta) = cancelar.
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
      className={cn(
        // !m-auto: un padre con `space-y-*` le pisa el margen y lo descentra.
        "!m-auto h-fit w-[calc(100%-2rem)] max-w-md rounded-lg border border-border-strong bg-card p-0 text-card-foreground shadow-pop",
        "backdrop:bg-black/50 backdrop:backdrop-blur-[2px]",
        "open:animate-in open:fade-in-0 open:zoom-in-95"
      )}
    >
      <div className="space-y-2 p-5">
        <h2 id="confirm-title" className="text-[16px] font-bold tracking-tight">
          {title}
        </h2>
        {description && <div className="text-sm text-muted-foreground">{description}</div>}
      </div>
      <div className="flex justify-end gap-2 border-t px-5 py-3">
        <Button variant="outline" onClick={onCancel} disabled={busy} autoFocus>
          {cancelLabel}
        </Button>
        <Button variant={destructive ? "destructive" : "default"} onClick={onConfirm} disabled={busy}>
          {busy ? "Un momento…" : confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
