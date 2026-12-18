"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MessageCircle, Printer, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatoCop, formatoKg, textoMedidas, type CotizacionInput, type CotizacionResultado } from "@/lib/cotizador/calcular";
import { FACTOR_VOL, VIGENCIA_DIAS } from "@/lib/cotizador/tarifas-2026";

/** 905 — Propuesta al cliente, lista para «Guardar como PDF» y para WhatsApp. */
export function PropuestaClient({
  id,
  numero,
  fecha,
  empresa,
  cliente,
  contactId,
  conversationId,
  puedeBorrar,
  input,
  r,
}: {
  id: string;
  numero: string;
  fecha: string;
  empresa: string;
  cliente: string | null;
  contactId: string | null;
  conversationId: string | null;
  /** Dueño o admin: lo decide el servidor (la API lo vuelve a exigir). */
  puedeBorrar: boolean;
  input: CotizacionInput;
  r: CotizacionResultado;
}) {
  const [envio, setEnvio] = useState<{ ok: boolean; msg: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [confirmarBorrado, setConfirmarBorrado] = useState(false);
  const [borrando, setBorrando] = useState(false);
  const router = useRouter();

  // El PDF siempre en claro: en oscuro saldría una hoja negra.
  useEffect(() => {
    const html = document.documentElement;
    const antes = html.dataset.theme;
    html.dataset.theme = "light";
    return () => {
      if (antes) html.dataset.theme = antes;
    };
  }, []);

  async function enviar() {
    if (!conversationId) return;
    setEnviando(true);
    setEnvio(null);
    const res = await fetch(`/api/quotes/${id}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId }),
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    setEnviando(false);
    if (res?.ok) return setEnvio({ ok: true, msg: "Enviada por WhatsApp." });
    setEnvio({
      ok: false,
      msg:
        body?.error?.code === "window_closed"
          ? "La ventana de 24 h está cerrada: el cliente debe escribir primero, o envía una plantilla."
          : (body?.error?.message ?? "No se pudo enviar. Revisa tu conexión."),
    });
  }

  async function borrar() {
    setBorrando(true);
    const res = await fetch(`/api/quotes/${id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) {
      router.push(volver);
      router.refresh();
      return;
    }
    const body = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
    setBorrando(false);
    setConfirmarBorrado(false);
    setEnvio({ ok: false, msg: body?.error?.message ?? "No se pudo borrar. Revisa tu conexión." });
  }

  const dia = new Date(fecha).toLocaleDateString("es-CO", { timeZone: "America/Bogota", dateStyle: "long" });
  const volver = conversationId ? `/inbox?conversation=${encodeURIComponent(conversationId)}` : "/cotizador";

  return (
    <div className="min-h-screen bg-background text-foreground print:bg-white">
      <style>{`@page { size: A4; margin: 14mm; }`}</style>

      <div className="sticky top-0 z-10 border-b bg-card px-4 py-3 print:hidden">
        <div className="mx-auto flex max-w-[210mm] flex-wrap items-center gap-3">
          <Link href={volver} className="text-sm text-brand-text hover:underline">
            ← Volver
          </Link>
          <Link
            href={contactId ? `/cotizador?contactId=${contactId}${conversationId ? `&conversationId=${conversationId}` : ""}` : "/cotizador"}
            className="text-sm text-brand-text hover:underline"
          >
            Nueva cotización
          </Link>
          <div className="ml-auto flex gap-2">
            {puedeBorrar && (
              <Button variant="ghost" onClick={() => setConfirmarBorrado(true)} data-testid="cot-borrar">
                <Trash2 className="h-4 w-4" /> Borrar
              </Button>
            )}
            {conversationId && (
              <Button variant="secondary" disabled={enviando} onClick={() => void enviar()} data-testid="cot-enviar">
                <MessageCircle className="h-4 w-4" />
                {enviando ? "Enviando…" : "Enviar por WhatsApp"}
              </Button>
            )}
            <Button onClick={() => window.print()}>
              <Printer className="h-4 w-4" /> Descargar PDF
            </Button>
          </div>
        </div>
        {envio && (
          <p
            data-testid="cot-envio-estado"
            className={`mx-auto mt-1 max-w-[210mm] text-sm ${envio.ok ? "text-success-text" : "text-danger-text"}`}
          >
            {envio.msg}
          </p>
        )}
      </div>

      <ConfirmDialog
        open={confirmarBorrado}
        title={`¿Borrar la cotización ${numero}?`}
        description="Deja de aparecer en el cotizador y en la ficha del cliente. Su número no se vuelve a usar."
        confirmLabel="Borrar"
        destructive
        busy={borrando}
        onConfirm={() => void borrar()}
        onCancel={() => setConfirmarBorrado(false)}
      />

      <article className="mx-auto max-w-[210mm] space-y-5 bg-card p-8 text-[13px] leading-relaxed print:max-w-none print:p-0">
        <header className="flex items-end justify-between border-b-2 border-brand pb-3">
          <div>
            {/* PNG local en /public: sale igual en pantalla y en el PDF impreso. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logincargo-logo.png" alt={empresa} width={544} height={150} className="mb-1 h-12 w-auto" />
            <p className="text-text-2">Propuesta de servicio de transporte</p>
          </div>
          <div className="text-right">
            <p className="font-bold" data-testid="cot-numero">{numero}</p>
            <p className="text-text-2">{dia}</p>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-3">
          <div>
            <p className="text-xs uppercase tracking-wider text-text-3">Cliente</p>
            <p className="font-semibold">{cliente ?? "—"}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wider text-text-3">Destino</p>
            <p className="font-semibold">{r.destino.nombre}</p>
          </div>
        </section>

        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wider text-text-3">
              <th className="py-2">Medidas</th>
              <th className="py-2 text-right">Peso físico</th>
              <th className="py-2 text-right">Peso vol.</th>
              <th className="py-2 text-right">Cobrable</th>
              <th className="py-2 text-right">Cant.</th>
            </tr>
          </thead>
          <tbody>
            {r.lineas.map((l, i) => (
              <tr key={i} className="border-b">
                <td className="py-2">
                  {textoMedidas(l)}
                </td>
                <td className="py-2 text-right">{formatoKg(l.pesoKg)}</td>
                <td className="py-2 text-right">{formatoKg(l.pesoVolKg)}</td>
                <td className="py-2 text-right font-semibold">{formatoKg(l.pesoCobrableKg)}</td>
                <td className="py-2 text-right">{l.cantidad}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="ml-auto w-full max-w-xs space-y-1">
          <Fila k={`Peso total (${r.cajasPorEnvio} cajas)`} v={formatoKg(r.kgTotal)} />
          <Fila k="Promedio por caja" v={formatoKg(r.kgPromedio)} />
          <Fila k="Valor por caja" v={formatoCop(r.fleteCajaPromedio)} />
          <Fila k={`Flete por envío (× ${r.cajasPorEnvio})`} v={formatoCop(r.fleteBruto)} />
          {r.descuento > 0 && <Fila k={`Descuento comercial ${input.descuentoPct}%`} v={`- ${formatoCop(r.descuento)}`} />}
          <Fila k="Valor declarado" v={formatoCop(input.valorDeclarado)} />
          <Fila k="Seguro" v={formatoCop(r.seguro)} />
          <Fila k="Total por envío" v={formatoCop(r.porEnvio)} fuerte />
          <div className="border-t pt-1" />
          <Fila k={`Semanal (${input.enviosSemana} envíos)`} v={formatoCop(r.porSemana)} />
          <Fila k="Mensual estimado" v={formatoCop(r.porMes)} fuerte />
        </section>

        <section className="border-t pt-3 text-xs text-text-2">
          <p className="mb-1 font-semibold text-foreground">Condiciones</p>
          <ul className="list-disc space-y-0.5 pl-4">
            <li>Tarifas Logincargo 2026. Valores en pesos colombianos.</li>
            <li>
              Se cobra el mayor entre el peso físico y el volumétrico (largo × ancho × alto en cm ÷ {FACTOR_VOL}), por caja.
            </li>
            <li>
              Se promedia el peso de las cajas del envío. Mercancía de 5 a 30 kg por caja: tarifa plena; por encima de 30 kg, cada
              kilo adicional se cobra aparte.
            </li>
            <li>Seguro sobre el valor declarado por el cliente: hasta $250.000, $1.200; por encima, 0,05 % del valor.</li>
            <li>Documentos y paquetes de 1 a 4 kg: tarifa de 1–2 kg más kilo adicional.</li>
            <li>El valor mensual es una proyección (52 semanas ÷ 12) con el volumen indicado.</li>
            <li>Vigencia de la propuesta: {VIGENCIA_DIAS} días desde su fecha.</li>
          </ul>
        </section>

        <footer className="border-t-2 border-brand pt-3 text-center text-xs text-text-2">
          <p className="font-semibold text-foreground">Logincargo S.A.S. · NIT 900.741.732-7</p>
          <p>Logística y reexpediciones · Cartagena, Bolívar</p>
          <p>
            Tel. +57 318 160 4146 · +57 318 941 4600 · sac@logincargo.com.co
          </p>
        </footer>
      </article>
    </div>
  );
}

function Fila({ k, v, fuerte }: { k: string; v: string; fuerte?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${fuerte ? "font-bold" : ""}`}>
      <span className={fuerte ? "" : "text-text-2"}>{k}</span>
      <span>{v}</span>
    </div>
  );
}
