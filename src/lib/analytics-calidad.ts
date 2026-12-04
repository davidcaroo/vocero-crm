import type { LossReason } from "@/lib/types";
import type { PeriodDto } from "@/lib/analytics";

/**
 * 901 — Contratos de los bloques propios de Resultados (calidad de contactos,
 * origen según la ficha e inversión publicitaria). Archivo aparte de
 * `analytics.ts` a propósito: ese es de upstream y así los merges no chocan.
 */

/** Días sin escribir para contar a alguien como «preguntó y no volvió». */
export const ABANDONO_DIAS = 3;

export type QualityCategory =
  | "cliente"
  | "calificado"
  | "activo"
  | "abandono"
  | "busca_empleo"
  | "ofrece_servicios"
  | "fuera_cobertura"
  | "servicio_no_ofrecido"
  | "no_interesado"
  | "no_contesta"
  | "otro";

/** Para qué sirve cada categoría al leer la pantalla. */
export type QualityGroup = "real" | "ruido" | "sin_respuesta" | "otro";

export const QUALITY_CATEGORIES: {
  key: QualityCategory;
  label: string;
  group: QualityGroup;
}[] = [
  { key: "cliente", label: "Cliente", group: "real" },
  { key: "calificado", label: "Calificado (llegó a Interesado o más)", group: "real" },
  { key: "activo", label: "Prospecto activo", group: "real" },
  { key: "no_interesado", label: "No le interesó / precio", group: "real" },
  { key: "abandono", label: "Preguntó y no volvió", group: "sin_respuesta" },
  { key: "no_contesta", label: "No contesta", group: "sin_respuesta" },
  { key: "busca_empleo", label: "Busca empleo", group: "ruido" },
  { key: "ofrece_servicios", label: "Ofrece servicios o vehículo", group: "ruido" },
  { key: "fuera_cobertura", label: "Fuera de cobertura", group: "ruido" },
  { key: "servicio_no_ofrecido", label: "Servicio que no hacemos", group: "ruido" },
  { key: "otro", label: "Otro / sin clasificar", group: "otro" },
];

export const GROUP_LABEL: Record<QualityGroup, string> = {
  real: "Prospectos reales",
  sin_respuesta: "Se fueron sin respuesta",
  ruido: "No eran clientes",
  otro: "Otro",
};

const NOISE = new Set<QualityCategory>([
  "busca_empleo",
  "ofrece_servicios",
  "fuera_cobertura",
  "servicio_no_ofrecido",
]);

export function groupOf(c: QualityCategory): QualityGroup {
  return QUALITY_CATEGORIES.find((x) => x.key === c)?.group ?? "otro";
}

/** Motivo de pérdida → categoría. */
export function categoryFromLoss(reason: LossReason | null): QualityCategory {
  switch (reason) {
    case "busca_empleo":
    case "ofrece_servicios":
    case "fuera_cobertura":
    case "servicio_no_ofrecido":
      return reason;
    case "no_interesado":
    case "precio":
    case "sin_presupuesto":
    case "eligio_otro":
      return "no_interesado";
    case "nunca_contesto":
      return "no_contesta";
    default:
      return "otro";
  }
}

/**
 * La categoría de UN contacto: una sola, sin dobles conteos. El desenlace
 * (ganado/perdido) manda; si sigue abierto y ya se calificó, es un prospecto
 * real aunque esté callado (el seguimiento puede ir por teléfono, que el CRM no
 * ve); luego, lo que dijo el agente en la ficha; si no, si escribe o se fue.
 */
export function categorize(
  r: {
    stageKind: "open" | "won" | "lost";
    lossReason: LossReason | null;
    /** `ficha.tipo_contacto` que anota el agente. */
    tipo: string | null;
    /** Último mensaje del cliente (o la última actividad del lead). */
    lastSeenAt: Date | null;
    /** Alcanzó la etapa calificada (Interesado) o una posterior. */
    qualified: boolean;
  },
  now: Date,
  dias = ABANDONO_DIAS
): QualityCategory {
  if (r.stageKind === "won") return "cliente";
  if (r.stageKind === "lost") return categoryFromLoss(r.lossReason);
  if (r.qualified) return "calificado";
  if (r.tipo && NOISE.has(r.tipo as QualityCategory)) return r.tipo as QualityCategory;
  if (!r.lastSeenAt || now.getTime() - r.lastSeenAt.getTime() > dias * 86_400_000) {
    return "abandono";
  }
  return "activo";
}

/** Un costo NUNCA se muestra sin el conteo que lo sostiene. */
export type CostDto = { count: number; costCents: number | null };

export function cost(spendCents: number, count: number): CostDto {
  return { count, costCents: count > 0 && spendCents > 0 ? Math.round(spendCents / count) : null };
}

export type QualityMemberDto = { contactId: string; name: string };

export type QualityBlockDto = {
  period: PeriodDto;
  abandonoDias: number;
  total: number;
  fromAds: number;
  categories: {
    key: QualityCategory;
    label: string;
    group: QualityGroup;
    count: number;
    fromAds: number;
    /** Los primeros, para abrir la conversación desde aquí. */
    members: QualityMemberDto[];
  }[];
  groups: { key: QualityGroup; label: string; count: number }[];
  /** Por el anuncio que trajo a cada contacto, con su gasto si se conoce. */
  byAd: {
    sourceId: string;
    headline: string | null;
    total: number;
    real: number;
    ruido: number;
    sinRespuesta: number;
    spendCents: number | null;
    costPerRealCents: number | null;
  }[];
  /** El ahora (no el periodo): leads abiertos por etapa y cuántos se enfriaron. */
  byStage: { stageId: string; name: string; total: number; inactive: number }[];
  empty: boolean;
};

export type GeoBlockDto = {
  period: PeriodDto;
  /** Contactos del periodo con ficha del agente. */
  withFicha: number;
  places: { label: string; count: number }[];
  rubros: { label: string; count: number }[];
  resultados: { key: string; label: string; count: number }[];
  calificados: { si: number; no: number };
  empty: boolean;
};

export const RESULTADO_LABEL: Record<string, string> = {
  agendo: "Agendó reunión",
  dio_diy: "Lo orientó (sin cita)",
  handoff: "Pasó a una persona",
};

export type SpendBlockDto = {
  period: PeriodDto;
  /** Hay cuenta publicitaria puesta. */
  connected: boolean;
  error: string | null;
  syncedAt: string | null;
  currency: string | null;
  /** Primer día con gasto real (no la fecha de creación de la campaña). */
  firstDay: string | null;
  totalCents: number;
  periodCents: number;
  /** Lo del periodo que sí busca conversaciones (base de los costos). */
  periodMessagingCents: number;
  campaigns: {
    campaignId: string;
    name: string | null;
    objective: string | null;
    countsForCost: boolean;
    totalCents: number;
    periodCents: number;
  }[];
  series: { bucket: string; cents: number }[];
  costs: {
    fromAds: CostDto;
    real: CostDto;
    calificados: CostDto;
    reuniones: CostDto;
    clientes: CostDto;
  };
};

/* ── 902 · Informe semanal para gerencia ─────────────────────────────── */

export type InformeKpi = {
  key: string;
  label: string;
  money: boolean;
  week: number | null;
  prev: number | null;
  acum: number | null;
};

export type InformeDto = {
  week: { from: string; to: string };
  /** Semanas completas para elegir, la más reciente primero. */
  weeks: { from: string; to: string }[];
  acumuladoDesde: string;
  generatedAt: string;
  timezone: string;
  currency: string;
  businessName: string | null;
  kpis: InformeKpi[];
  funnel: { contactos: number; calificados: number; reuniones: number; clientes: number };
  quality: {
    total: number;
    groups: { key: QualityGroup; label: string; count: number }[];
    categories: { key: QualityCategory; label: string; group: QualityGroup; count: number; fromAds: number }[];
  };
  /** `null` para quien no es el dueño: la inversión es solo suya. */
  spend: {
    connected: boolean;
    periodCents: number;
    periodMessagingCents: number;
    series: { bucket: string; cents: number }[];
    campaigns: SpendBlockDto["campaigns"];
    costs: SpendBlockDto["costs"];
  } | null;
  ads: {
    label: string;
    total: number;
    real: number;
    ruido: number;
    spendCents: number | null;
    costPerRealCents: number | null;
  }[];
  followUp: { name: string; total: number; inactive: number }[];
  places: { label: string; count: number }[];
  agente: {
    conversations: number;
    replyRate: { value: number | null; sample: number; reliable: boolean };
    firstResponseSeconds: number | null;
    handoffRate: { value: number | null; sample: number; reliable: boolean };
    resultados: { key: string; label: string; count: number }[];
  };
  /** Tres frases armadas con los datos. */
  resumen: string[];
  /** Borrador de conclusiones; el dueño lo edita antes de descargar. */
  borrador: string;
};

/** Dinero de la pauta: pesos sin centavos (Meta cobra en enteros en COP). */
export function formatSpend(cents: number | null, currency: string | null): string {
  if (cents === null) return "—";
  try {
    return new Intl.NumberFormat("es-CO", {
      style: "currency",
      currency: currency ?? "COP",
      maximumFractionDigits: 0,
    }).format(cents / 100);
  } catch {
    return `${Math.round(cents / 100).toLocaleString("es-CO")}`;
  }
}

/** Objetivos de campaña que traen conversaciones: los que entran al costo por contacto. */
export function countsForCost(objective: string | null): boolean {
  if (!objective) return true;
  return !/TRAFFIC|AWARENESS|REACH|LINK_CLICKS|VIDEO_VIEWS|POST_ENGAGEMENT|PAGE_LIKES/i.test(objective);
}
