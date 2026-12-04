"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FileText } from "lucide-react";
import type {
  AdsBlockDto,
  BotBlockDto,
  HygieneBlockDto,
  SalesBlockDto,
} from "@/lib/analytics";
import { AdsSection } from "./ads-section";
import { BotSection } from "./bot-section";
import { HygieneSection } from "./hygiene-section";
import { defaultRange, RangePicker, type Range } from "./range-picker";
import { SalesSection } from "./sales-section";
import { QualitySection } from "./quality-section";
import { GeoSection } from "./geo-section";
import { SpendSection } from "./spend-section";
import type { GeoBlockDto, QualityBlockDto, SpendBlockDto } from "@/lib/analytics-calidad";

type Block<T> = { data: T | null; loading: boolean; error: string | null };

const inicial = <T,>(): Block<T> => ({ data: null, loading: true, error: null });

/**
 * Pide un bloque y lo deja en su estado. Mientras llega, CONSERVA lo anterior
 * (la sección lo atenúa): vaciar en cada cambio de rango haría saltar la
 * pantalla. Una respuesta que llega tarde, de un rango que ya no es el
 * elegido, se descarta con el `AbortSignal`.
 */
async function cargar<T>(
  url: string,
  set: (update: (prev: Block<T>) => Block<T>) => void,
  signal: AbortSignal
): Promise<void> {
  set((prev) => ({ ...prev, loading: true, error: null }));
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch {
    if (signal.aborted) return;
    set(() => ({ data: null, loading: false, error: "No se pudo cargar. Revisa tu conexión." }));
    return;
  }
  const body = (await res.json().catch(() => null)) as
    | (T & { error?: { message?: string } })
    | null;
  if (signal.aborted) return;
  if (!res.ok || !body) {
    set(() => ({
      data: null,
      loading: false,
      error: body?.error?.message ?? "No se pudo calcular este bloque.",
    }));
    return;
  }
  set(() => ({ data: body, loading: false, error: null }));
}

/**
 * 019 — Pantalla Resultados.
 *
 * Cada bloque carga por su cuenta: son una veintena de consultas repartidas en
 * cuatro grupos, y en una sola respuesta el más lento retrasaría a los tres
 * rápidos. Así la pantalla pinta en cascada y un bloque roto muestra su propio
 * error sin tumbar el resto.
 */
export function ResultsClient({
  currency,
  agenda,
  today,
  timezone,
  calidad = false,
  owner = false,
}: {
  currency: string;
  agenda: boolean;
  /** 901 — bloques de calidad, origen e inversión (bandera RESULTADOS_CALIDAD). */
  calidad?: boolean;
  owner?: boolean;
  /** Hoy en la zona del negocio (`YYYY-MM-DD`), resuelto en el servidor. */
  today: string;
  timezone: string;
}) {
  const [range, setRange] = useState<Range>(() => defaultRange(today));
  const [sales, setSales] = useState<Block<SalesBlockDto>>(inicial);
  const [ads, setAds] = useState<Block<AdsBlockDto>>(inicial);
  const [bot, setBot] = useState<Block<BotBlockDto>>(inicial);
  const [hygiene, setHygiene] = useState<Block<HygieneBlockDto>>(inicial);
  const [quality, setQuality] = useState<Block<QualityBlockDto>>(inicial);
  const [geo, setGeo] = useState<Block<GeoBlockDto>>(inicial);
  const [spend, setSpend] = useState<Block<SpendBlockDto>>(inicial);
  // Sube al reclasificar motivos: vuelve a pedir los bloques que dependen de ellos.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    const q = `from=${range.from}&to=${range.to}`;
    void cargar(`/api/analytics/sales?${q}`, setSales, ctl.signal);
    void cargar(`/api/analytics/ads?${q}`, setAds, ctl.signal);
    void cargar(`/api/analytics/bot?${q}`, setBot, ctl.signal);
    if (calidad) {
      void cargar(`/api/analytics/quality?${q}`, setQuality, ctl.signal);
      void cargar(`/api/analytics/geo?${q}`, setGeo, ctl.signal);
      // La inversión en Meta es solo del dueño (la API la niega a los demás).
      if (owner) void cargar(`/api/analytics/spend?${q}`, setSpend, ctl.signal);
    }
    return () => ctl.abort();
  }, [range, calidad, owner, version]);

  // La higiene describe el AHORA: no depende del rango elegido.
  useEffect(() => {
    const ctl = new AbortController();
    void cargar("/api/analytics/hygiene", setHygiene, ctl.signal);
    return () => ctl.abort();
  }, []);

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-6 sm:py-4">
        <div className="min-w-0">
          <h2 className="text-[17px] font-bold tracking-tight">Resultados</h2>
          <p className="text-xs text-text-3">
            Ventas, el trabajo del agente, de dónde llegan y qué se está cayendo.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {calidad && (
            <Link
              href="/informe"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border-strong px-3 text-[12.5px] font-semibold text-text-2 hover:border-text-3 hover:text-foreground"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden />
              Informe para gerencia
            </Link>
          )}
          <RangePicker value={range} onChange={setRange} today={today} timezone={timezone} />
        </div>
      </header>

      {/* `relative`: el contenido solo-para-lectores (sr-only) es absoluto; sin
          un ancestro posicionado se ubicaba contra la página y la estiraba
          (doble scroll en Resultados). Así queda dentro de este scroll. */}
      <div className="relative min-h-0 flex-1 space-y-4 overflow-y-auto p-3 sm:p-6">
        {calidad && (
          <QualitySection {...quality} owner={owner} onChanged={() => setVersion((v) => v + 1)} />
        )}
        {calidad && owner && <SpendSection {...spend} />}
        <SalesSection {...sales} currency={currency} />
        <AdsSection {...ads} />
        {calidad && <GeoSection {...geo} />}
        <BotSection {...bot} agenda={agenda} />
        <HygieneSection {...hygiene} currency={currency} />
      </div>
    </div>
  );
}
