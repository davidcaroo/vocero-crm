import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { apiError, parseBody } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { SendError } from "@/server/inbox/send";
import { sendTemplate, TemplateError, templateErrorStatus } from "@/server/whatsapp/templates";
import { recordAudit } from "@/server/audit/record";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  conversationId: z.string().min(1),
  /** Nombre de la plantilla tal cual está en Meta (p. ej. `logincargo_agendar_reunion`). */
  template: z.string().trim().min(1).max(512),
  /** Valores de {{1}}..{{n}} en orden. */
  variables: z.array(z.string().trim().max(500)).max(10).optional(),
});

/**
 * El cerebro envía una plantilla APROBADA: la única forma de volver a
 * escribirle a un contacto pasadas las 24 h. Cuándo y a quién lo decide el
 * cerebro; aquí se aplican las mismas reglas que al operador (solo
 * aprobadas, variables completas, nunca a una conversación del Laboratorio)
 * y el mensaje queda en la bandeja como plantilla.
 */
export async function POST(req: Request) {
  const denied = requireBotKey(req);
  if (denied) return denied;

  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return apiError(409, "no_org", "La instancia aún no tiene organización");
  }

  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  // Por nombre: el cerebro no conoce ids del CRM. Si hay varios idiomas con
  // el mismo nombre, el primero aprobado.
  const rows = await getDb()
    .select({ id: schema.template.id })
    .from(schema.template)
    .where(
      scoped(
        schema.template.organizationId,
        organizationId,
        and(
          eq(schema.template.name, body.data.template),
          eq(schema.template.status, "approved")
        )
      )
    )
    .orderBy(asc(schema.template.language))
    .limit(1);
  const template = rows[0];
  if (!template) {
    return apiError(
      422,
      "plantilla_no_aprobada",
      `No hay una plantilla aprobada llamada «${body.data.template}»`
    );
  }

  try {
    const result = await sendTemplate({
      organizationId,
      conversationId: body.data.conversationId,
      templateId: template.id,
      variables: body.data.variables,
    });
    await recordAudit({
      organizationId,
      action: "plantilla.enviada",
      entityType: "conversation",
      entityId: body.data.conversationId,
      after: { plantilla: body.data.template, variables: body.data.variables },
    });
    return Response.json({ messageId: result.messageId });
  } catch (err) {
    if (err instanceof TemplateError) {
      return apiError(templateErrorStatus(err), err.code, err.message);
    }
    if (err instanceof SendError) {
      return apiError(409, err.code, err.message);
    }
    throw err;
  }
}
