"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  calcularCotizacion,
  cotizacionInputSchema,
  formatoCop,
  formatoKg,
  type Caja,
  type CotizacionInput,
} from "@/lib/cotizador/calcular";
import { DESCUENTOS, DESTINOS } from "@/lib/cotizador/tarifas-2026";
import { cn } from "@/lib/utils";

type Reciente = { id: string; numero: string; totalMes: number; createdAt: string };

const CAJA_NUEVA: Caja = { largo: 40, ancho: 30, alto: 30, pesoKg: 5, cantidad: 1 };

/** Campo numérico: vacío o inválido cuenta como 0 (el esquema lo rechaza al guardar). */
function Num({
  label,
  value,
  onChange,
  step = "any",
  testId,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  step?: string;
  testId?: string;
}) {
  return (
    <label className="block text-xs text-text-2">
      {label}
      <Input
        type="number"
        inputMode="decimal"
        min={0}
        step={step}
        value={Number.isFinite(value) ? value : ""}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))}
        className="mt-1"
      />
    </label>
  );
}

/**
 * 905 — Cotizador. El cálculo corre en vivo con el mismo motor que usa el
 * servidor al guardar; lo que se guarda siempre lo recalcula el servidor.
 */
export function CotizadorClient({
  contact,
  conversationId,
  recientes,
}: {
  contact: { id: string; name: string } | null;
  conversationId: string | null;
  recientes: Reciente[];
}) {
  const router = useRouter();
  const [destinoId, setDestinoId] = useState("cartagena");
  const [cajas, setCajas] = useState<Caja[]>([CAJA_NUEVA]);
  const [enviosSemana, setEnviosSemana] = useState(1);
  const [valorDeclarado, setValorDeclarado] = useState(0);
  const [descuentoPct, setDescuentoPct] = useState(0);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const input: CotizacionInput = {
    destinoId,
    cajas,
    enviosSemana,
    valorDeclarado,
    descuentoPct,
  };
  const valido = cotizacionInputSchema.safeParse(input).success;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const r = useMemo(() => (valido ? calcularCotizacion(input) : null), [JSON.stringify(input), valido]);

  const setCaja = (i: number, patch: Partial<Caja>) =>
    setCajas((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  async function guardar() {
    setGuardando(true);
    setError(null);
    try {
      const res = await fetch("/api/quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input, contactId: contact?.id ?? null }),
      });
      if (!res.ok) {
        const e = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(e?.error?.message ?? "No se pudo guardar");
      }
      const { quote } = (await res.json()) as { quote: { id: string } };
      router.push(`/cotizacion/${quote.id}${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ""}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar");
      setGuardando(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl p-4 lg:p-6">
        <header className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="kicker text-text-2">Tarifario Logincargo 2026</p>
            <h1 className="text-xl font-bold tracking-tight">Cotizador</h1>
            {contact && (
              <p className="text-sm text-text-2">
                Para <span className="font-semibold text-foreground">{contact.name}</span>
              </p>
            )}
          </div>
        </header>

        <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
          {/* ── Formulario ── */}
          <div className="space-y-4">
            <section className="rounded-lg border bg-card p-4">
              <label className="block text-xs text-text-2">
                Destino
                <select
                  data-testid="cot-destino"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={destinoId}
                  onChange={(e) => setDestinoId(e.target.value)}
                >
                  <optgroup label="Reexpediciones municipios en Bolívar">
                    {DESTINOS.filter((d) => d.grupo === "reexpedicion").map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.nombre}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Entregas especiales">
                    {DESTINOS.filter((d) => d.grupo === "especial").map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.nombre}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
            </section>

            <section className="rounded-lg border bg-card p-4">
              <p className="kicker mb-3">Cajas por envío</p>
              <div className="space-y-3">
                {cajas.map((c, i) => {
                  const l = r?.lineas[i];
                  return (
                    <div key={i} className="rounded-md border p-3">
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                        <Num label="Largo cm" value={c.largo} onChange={(n) => setCaja(i, { largo: n })} testId={`cot-largo-${i}`} />
                        <Num label="Ancho cm" value={c.ancho} onChange={(n) => setCaja(i, { ancho: n })} testId={`cot-ancho-${i}`} />
                        <Num label="Alto cm" value={c.alto} onChange={(n) => setCaja(i, { alto: n })} testId={`cot-alto-${i}`} />
                        <Num label="Peso kg" value={c.pesoKg} onChange={(n) => setCaja(i, { pesoKg: n })} testId={`cot-peso-${i}`} />
                        <Num label="Cantidad" step="1" value={c.cantidad} onChange={(n) => setCaja(i, { cantidad: Math.round(n) })} testId={`cot-cant-${i}`} />
                        <div className="flex items-end">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Quitar caja"
                            disabled={cajas.length === 1}
                            onClick={() => setCajas((cs) => cs.filter((_, j) => j !== i))}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                      {l && (
                        <p className="mt-2 text-xs text-text-2">
                          Físico {formatoKg(c.pesoKg)} ·{" "}
                          {l.pesoVolKg ? `Volumétrico ${formatoKg(l.pesoVolKg)}` : "Sin medidas, va por kilo"} →{" "}
                          <span className="font-semibold text-foreground">cobra {formatoKg(l.pesoCobrableKg)} c/u</span>
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
              <Button variant="secondary" size="sm" className="mt-3" onClick={() => setCajas((cs) => [...cs, CAJA_NUEVA])}>
                <Plus className="h-4 w-4" /> Otro tipo de caja
              </Button>
            </section>

            <section className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2">
              <Num label="Envíos por semana" value={enviosSemana} onChange={setEnviosSemana} testId="cot-envios" />
              <Num label="Valor declarado por envío ($) — lo da el cliente" value={valorDeclarado} onChange={setValorDeclarado} testId="cot-valor" />
              <div className="sm:col-span-2">
                <p className="mb-1 text-xs text-text-2">Descuento sobre el flete</p>
                <div className="flex flex-wrap gap-2">
                  {DESCUENTOS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      data-testid={`cot-desc-${d}`}
                      onClick={() => setDescuentoPct(d)}
                      className={cn(
                        "rounded-full border px-3 py-1 text-sm font-semibold",
                        descuentoPct === d ? "border-brand bg-brand-tint text-brand-text" : "hover:bg-accent"
                      )}
                    >
                      {d === 0 ? "Sin descuento" : `${d}%`}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </div>

          {/* ── Resultado ── */}
          <aside className="space-y-4">
            <section className="rounded-lg border bg-card p-4 lg:sticky lg:top-4" data-testid="cot-resultado">
              <p className="kicker mb-3">Resumen</p>
              {!r ? (
                <p className="text-sm text-text-2">Completa medidas, peso, cantidades y el valor declarado por el cliente.</p>
              ) : (
                <dl className="space-y-1.5 text-sm">
                  <Fila k={`Peso total (${r.cajasPorEnvio} caja${r.cajasPorEnvio === 1 ? "" : "s"})`} v={formatoKg(r.kgTotal)} />
                  <Fila k="Promedio por caja" v={formatoKg(r.kgPromedio)} />
                  <Fila k="Valor por caja" v={formatoCop(r.fleteCajaPromedio)} />
                  <Fila k={`Flete por envío (× ${r.cajasPorEnvio})`} v={formatoCop(r.fleteBruto)} />
                  {r.descuento > 0 && <Fila k={`Descuento ${descuentoPct}%`} v={`- ${formatoCop(r.descuento)}`} />}
                  <Fila k="Valor declarado" v={formatoCop(valorDeclarado)} />
                  <Fila k="Seguro" v={formatoCop(r.seguro)} />
                  <Fila k="Total por envío" v={formatoCop(r.porEnvio)} fuerte />
                  <div className="my-2 border-t" />
                  <Fila k={`Semana (${enviosSemana} envíos)`} v={formatoCop(r.porSemana)} />
                  <Fila k="Mes (aprox.)" v={formatoCop(r.porMes)} fuerte testId="cot-total-mes" />
                </dl>
              )}
              {error && <p className="mt-3 text-sm text-danger-text">{error}</p>}
              <Button className="mt-4 w-full" disabled={!r || guardando} onClick={() => void guardar()} data-testid="cot-guardar">
                {guardando ? "Guardando…" : "Guardar y ver propuesta"}
              </Button>
              <p className="mt-2 text-xs text-text-3">
                Peso cobrable = mayor entre físico y volumétrico (L×A×H ÷ 2500). Se promedia por caja: de 5 a 30 kg tarifa plena, sobre 30 kg kilo adicional. Seguro: hasta $250.000, $1.200; más, 0,05 %.
              </p>
            </section>

            {recientes.length > 0 && (
              <section className="rounded-lg border bg-card p-4">
                <p className="kicker mb-2">Últimas cotizaciones</p>
                <ul className="space-y-1">
                  {recientes.map((q) => (
                    <li key={q.id}>
                      <Link href={`/cotizacion/${q.id}`} className="flex justify-between text-[13px] hover:underline">
                        <span>{q.numero}</span>
                        <span className="text-text-2">{formatoCop(q.totalMes)}/mes</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

function Fila({ k, v, fuerte, testId }: { k: string; v: string; fuerte?: boolean; testId?: string }) {
  return (
    <div className={cn("flex justify-between gap-3", fuerte && "font-bold")}>
      <dt className={fuerte ? "" : "text-text-2"}>{k}</dt>
      <dd data-testid={testId}>{v}</dd>
    </div>
  );
}
