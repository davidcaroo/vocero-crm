import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { createSessionBooking } from "@/server/agenda/service";
import { bookingErrorResponse, bookingPayload } from "@/server/agenda/http";
import { getOrCreateContact, getOrCreateConversation } from "@/server/inbox/ingest";
import { createLeadForContact } from "@/server/inbox/lead-activity";
import { recordAudit } from "@/server/audit/record";

export const dynamic = "force-dynamic";

/**
 * Un asesor del negocio le pide al cerebro «agenda a 320… mañana 10 am»: la
 * cita es de un contacto que NO es el que escribe. Por eso va por aquí y no
 * por `/api/bot/bookings`, que reserva para la conversación del lead y solo lo
 * que se le ofreció.
 *
 * Como el operador en la UI: sin oferta previa, con la re-validación del hueco
 * y el candado anti doble-booking. Si el número no existe se crea el contacto
 * (con su lead y su conversación, para poder mandarle la confirmación).
 * Quién es asesor lo decide el cerebro, que ya está autenticado con la key.
 */
const schemaBody = z.object({
  waIdentity: z.string().regex(/^\d{8,15}$/, "Teléfono con indicativo, solo dígitos"),
  name: z.string().trim().max(120).nullish(),
  startUtc: z.string().min(1),
  notes: z.string().max(500).nullish(),
});

export async function POST(req: Request) {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const denied = requireBotKey(req);
  if (denied) return denied;
  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return apiError(409, "no_org", "La instancia aún no tiene organización");
  }
  const body = await parseBody(req, schemaBody);
  if (!body.ok) return body.response;

  const { contact, isNew } = await getOrCreateContact(
    organizationId,
    body.data.waIdentity,
    body.data.name || null
  );
  // Sin lead no se ve en el Pipeline ni avanza a «Reunión agendada».
  await createLeadForContact({ organizationId, contactId: contact.id, source: "dueno" });
  const conversation = await getOrCreateConversation(organizationId, contact.id);

  try {
    const result = await createSessionBooking({
      organizationId,
      contactId: contact.id,
      conversationId: conversation.id,
      startUtc: body.data.startUtc,
      notes: body.data.notes ?? "Agendada por un asesor",
      source: "manual",
      requireOffer: false,
    });
    await recordAudit({
      organizationId,
      action: "cita.creada",
      entityType: "conversation",
      entityId: conversation.id,
      after: { inicio: body.data.startUtc, contactoNuevo: isNew, notas: body.data.notes ?? null },
    });
    return Response.json(
      {
        ...bookingPayload(result),
        conversationId: conversation.id,
        contactName: contact.name,
        contactIsNew: isNew,
      },
      { status: 201 }
    );
  } catch (err) {
    return bookingErrorResponse(err);
  }
}
