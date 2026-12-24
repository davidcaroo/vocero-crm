import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { isAiConfigured } from "@/lib/env";
import { HORAS_REACTIVACION_MAX } from "@/server/inbox/reactivacion";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) => {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.agentProfile)
    .where(scoped(schema.agentProfile.organizationId, session.organizationId))
    .limit(1);
  const p = rows[0];
  if (!p) return apiError(404, "not_found", "Perfil del agente no encontrado");
  return Response.json({
    profile: {
      enabled: p.enabled,
      name: p.name,
      tone: p.tone,
      instructions: p.instructions,
      escalationRules: p.escalationRules,
      greeting: p.greeting,
      // 076 — Tras cuántas horas sin que el equipo escriba vuelve la IA sola.
      reactivateAfterHours: p.reactivateAfterHours,
    },
    aiConfigured: isAiConfigured(),
  });
});

const putSchema = z.object({
  enabled: z.boolean().optional(),
  name: z.string().trim().min(1).max(60).optional(),
  tone: z.string().max(500).nullable().optional(),
  instructions: z.string().max(8000).nullable().optional(),
  escalationRules: z.string().max(4000).nullable().optional(),
  greeting: z.string().max(1000).nullable().optional(),
  /** 076 — Horas sin que el equipo escriba para que la IA vuelva; null = nunca. */
  reactivateAfterHours: z
    .number({ message: "Las horas deben ser un número entero" })
    .int("Las horas deben ser un número entero")
    .min(1, "Las horas deben ser al menos 1 (o vacío para nunca)")
    .max(HORAS_REACTIVACION_MAX, `Las horas no pueden pasar de ${HORAS_REACTIVACION_MAX} (30 días)`)
    .nullable()
    .optional(),
});

export const PUT = withConfigAuth(async (session, req: Request) => {
  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;

  const db = getDb();
  const updated = await db
    .update(schema.agentProfile)
    .set({ ...body.data, updatedAt: new Date() })
    .where(scoped(schema.agentProfile.organizationId, session.organizationId))
    .returning();
  if (!updated[0]) return apiError(404, "not_found", "Perfil no encontrado");
  return Response.json({ ok: true });
});
