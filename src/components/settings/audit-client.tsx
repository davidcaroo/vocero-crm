"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Download, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ACTOR_LABEL,
  actionLabel,
  auditSummary,
  formatBogota,
  type AuditEventDto,
} from "@/lib/audit";

type Filtros = { from: string; to: string; actor: string; action: string };
type Verificacion =
  | { ok: true; total: number }
  | { ok: false; total: number; brokenSeq: number; problem: string };

const VACIOS: Filtros = { from: "", to: "", actor: "", action: "" };

const GRUPOS: { value: string; label: string }[] = [
  { value: "", label: "Todas las acciones" },
  { value: "lead.", label: "Embudo (etapas)" },
  { value: "conversacion.", label: "Conversaciones" },
  { value: "mensaje.", label: "Mensajes" },
  { value: "plantilla", label: "Plantillas" },
  { value: "contacto", label: "Contactos" },
  { value: "cita.", label: "Citas" },
  { value: "sesion.", label: "Inicios de sesión" },
  { value: "equipo.", label: "Equipo" },
  { value: "ajustes.", label: "Ajustes" },
];

const ACTOR_VARIANT = {
  usuario: "secondary",
  agente: "default",
  asesor: "warning",
  whatsapp_app: "outline",
  sistema: "outline",
} as const;

const SELECT =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground";

function query(f: Filtros, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v) q.set(k, v);
  return q.toString();
}

/** `campo: valor` por línea; lo anidado, en JSON compacto. */
function Valores({ titulo, valor }: { titulo: string; valor: unknown }) {
  if (valor === null || valor === undefined) return null;
  const filas =
    typeof valor === "object" && !Array.isArray(valor)
      ? Object.entries(valor as Record<string, unknown>)
      : [["valor", valor] as const];
  if (filas.length === 0) return null;
  return (
    <div>
      <p className="font-semibold text-text-2">{titulo}</p>
      <dl className="mt-0.5 space-y-0.5">
        {filas.map(([k, v]) => (
          <div key={k} className="flex gap-2">
            <dt className="shrink-0 text-text-3">{k}:</dt>
            <dd className="min-w-0 whitespace-pre-wrap break-words">
              {v === null ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * 900 — Ajustes → Auditoría (solo el dueño). Quién hizo qué y cuándo, en hora
 * de Bogotá. Solo se lee: la bitácora no se puede editar ni borrar.
 */
export function AuditClient() {
  const [filtros, setFiltros] = useState<Filtros>(VACIOS);
  const [eventos, setEventos] = useState<AuditEventDto[] | null>(null);
  const [siguiente, setSiguiente] = useState<number | null>(null);
  const [actores, setActores] = useState<{ label: string; type: string }[]>([]);
  const [fallos, setFallos] = useState(0);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [verif, setVerif] = useState<Verificacion | "cargando" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async (f: Filtros, beforeSeq?: number) => {
    setError(null);
    const res = await fetch(
      `/api/audit?${query(f, beforeSeq ? { beforeSeq: String(beforeSeq) } : {})}`
    ).catch(() => null);
    if (!res?.ok) {
      setError("No se pudo cargar la auditoría. Revisa tu conexión.");
      return;
    }
    const d = (await res.json()) as {
      events: AuditEventDto[];
      nextBeforeSeq: number | null;
      actors: { label: string; type: string }[] | null;
      failures: number;
    };
    setEventos((prev) => (beforeSeq && prev ? [...prev, ...d.events] : d.events));
    setSiguiente(d.nextBeforeSeq);
    if (d.actors) setActores(d.actors);
    setFallos(d.failures);
  }, []);

  useEffect(() => {
    void cargar(filtros);
  }, [cargar, filtros]);

  async function verificar() {
    setVerif("cargando");
    const res = await fetch("/api/audit?verify=1").catch(() => null);
    const d = res?.ok ? ((await res.json()) as { result: Verificacion }) : null;
    setVerif(d?.result ?? null);
  }

  const set = (k: keyof Filtros) => (v: string) => setFiltros((f) => ({ ...f, [k]: v }));

  return (
    <div className="max-w-5xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Auditoría</CardTitle>
          <CardDescription>
            Quién hizo qué y cuándo: el equipo, el agente y lo que se escribe desde la app del
            teléfono. Hora de Bogotá (GMT-5), tomada del reloj del servidor. Los registros no se
            pueden editar ni borrar, y cada uno queda encadenado al anterior. Solo tú ves esta
            sección.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="aud-desde">Desde</Label>
              <Input id="aud-desde" type="date" value={filtros.from} onChange={(e) => set("from")(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="aud-hasta">Hasta</Label>
              <Input id="aud-hasta" type="date" value={filtros.to} onChange={(e) => set("to")(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="aud-quien">Quién</Label>
              <select id="aud-quien" className={SELECT} value={filtros.actor} onChange={(e) => set("actor")(e.target.value)}>
                <option value="">Todos</option>
                {actores.map((a) => (
                  <option key={a.label} value={a.label}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="aud-que">Qué</Label>
              <select id="aud-que" className={SELECT} value={filtros.action} onChange={(e) => set("action")(e.target.value)}>
                {GRUPOS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                window.location.href = `/api/audit?${query(filtros, { format: "csv" })}`;
              }}
            >
              <Download className="mr-1.5 h-4 w-4" />
              Exportar CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => void verificar()} disabled={verif === "cargando"}>
              <ShieldCheck className="mr-1.5 h-4 w-4" />
              Verificar integridad
            </Button>
            {verif && verif !== "cargando" && (
              <span
                role="status"
                className={verif.ok ? "text-sm text-success-text" : "text-sm text-danger-text"}
              >
                {verif.ok
                  ? `✔ ${verif.total.toLocaleString("es-CO")} registros, cadena íntegra`
                  : `✖ Registro #${verif.brokenSeq}: ${verif.problem}`}
              </span>
            )}
            {filtros !== VACIOS && (
              <Button variant="ghost" size="sm" onClick={() => setFiltros(VACIOS)}>
                Limpiar filtros
              </Button>
            )}
          </div>

          {fallos > 0 && (
            <p className="rounded-md border border-warning-soft bg-warning-tint px-3 py-2 text-sm text-warning-text">
              {fallos} acción(es) no se pudieron registrar desde el último reinicio del servidor.
              Revisa los logs.
            </p>
          )}
          {error && <p className="text-sm text-danger-text">{error}</p>}

          {eventos === null ? (
            <p className="text-sm text-muted-foreground">Cargando…</p>
          ) : eventos.length === 0 ? (
            <p className="text-sm text-text-2">No hay registros con estos filtros.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {eventos.map((e) => {
                const resumen = auditSummary(e);
                const open = abierto === e.id;
                return (
                  <li key={e.id} className="px-3 py-2.5 text-sm">
                    <button
                      type="button"
                      className="flex w-full flex-col gap-1 text-left sm:flex-row sm:items-start sm:gap-3"
                      aria-expanded={open}
                      onClick={() => setAbierto(open ? null : e.id)}
                    >
                      <span className="shrink-0 whitespace-nowrap font-mono text-xs text-text-3 sm:w-52">
                        {formatBogota(e.occurredAt)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={ACTOR_VARIANT[e.actorType]}>{ACTOR_LABEL[e.actorType]}</Badge>
                          <span className="font-semibold">{e.actorLabel}</span>
                          <span className="text-text-2">· {actionLabel(e.action)}</span>
                          {e.origin === "historico" && (
                            <span className="text-xs text-text-3">(histórico)</span>
                          )}
                        </span>
                        {(e.entityLabel || resumen || e.reason) && (
                          <span className="mt-0.5 block break-words text-text-2">
                            {e.entityLabel && <span className="font-medium text-foreground">{e.entityLabel}</span>}
                            {e.entityLabel && resumen && " — "}
                            {resumen}
                            {e.reason && <span className="text-text-3"> · motivo: {e.reason}</span>}
                          </span>
                        )}
                      </span>
                    </button>
                    {open && (
                      <div className="mt-2 space-y-2 rounded-md bg-secondary p-3 text-xs sm:ml-[13.75rem]">
                        {e.contactId && (
                          <Link className="font-semibold text-brand-text underline" href={`/inbox?contact=${e.contactId}`}>
                            Abrir la conversación
                          </Link>
                        )}
                        <Valores titulo="Antes" valor={e.before} />
                        <Valores titulo={e.before !== null ? "Después" : "Datos"} valor={e.after} />
                        <p className="font-mono text-text-3">
                          #{e.seq} · {e.origin}
                          {e.ip ? ` · IP ${e.ip}` : ""} · {e.hash.slice(0, 16)}…
                        </p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {siguiente && (
            <Button variant="outline" size="sm" onClick={() => void cargar(filtros, siguiente)}>
              Ver más antiguos
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
