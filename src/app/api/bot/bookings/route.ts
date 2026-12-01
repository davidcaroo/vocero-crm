import { and, asc, eq, gte, lt } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { apiError, parseBody } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import {
  createSessionBooking,
  rescheduleForConversation,
} from "@/server/agenda/service";
import { bookingErrorResponse, bookingPayload } from "@/server/agenda/http";
import { recordAudit } from "@/server/audit/record";

export const dynamic = "force-dynamic";

/**
 * 015 — Reservar y mover citas, para quien conduce la conversación.
 *
 * CONTRATO: crear responde **201**, mover responde **200**. No es purismo: en
 * un sistema real un cliente que validaba `status === 200` dejó a TODOS los
 * leads sin poder agendar durante horas, y los mocks no lo detectaron porque
 * respondían 200. Si escribes un cliente, acepta 2xx.
 *
 * Y el sobre del error va ANIDADO (`{"error":{"code":…}}`) con `slots` como
 * hermano: un mock con la forma plana escondió el camino de re-oferta durante
 * semanas en ese mismo sistema.
 */

const createSchema = z.object({
  conversationId: z.string().min(1),
  startUtc: z.string().min(1),
  notes: z.string().nullish(),
});

const rescheduleSchema = z.object({
  conversationId: z.string().min(1),
  startUtc: z.string().min(1),
});

/**
 * Citas agendadas que empiezan en [from, to): para que el cerebro mande el
 * recordatorio. Solo sesiones en estado `agendada`, nunca del Laboratorio.
 */
export async function GET(req: Request) {
  const denied = requireBotKey(req);
  if (denied) return denied;
  if (!agendaEnabled()) return agendaDisabledResponse();

  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return apiError(409, "no_org", "La instancia aún no tiene organización");
  }

  const url = new URL(req.url);
  const from = new Date(url.searchParams.get("from") ?? "");
  const to = new Date(url.searchParams.get("to") ?? "");
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
    return apiError(422, "invalid_body", "from y to deben ser fechas ISO con to > from");
  }
  if (to.getTime() - from.getTime() > 14 * 24 * 60 * 60 * 1000) {
    return apiError(422, "invalid_body", "El rango no puede pasar de 14 días");
  }

  const rows = await getDb()
    .select({
      id: schema.booking.id,
      conversationId: schema.booking.conversationId,
      scheduledAt: schema.booking.scheduledAt,
      contactName: schema.contact.name,
    })
    .from(schema.booking)
    .innerJoin(schema.contact, eq(schema.contact.id, schema.booking.contactId))
    .innerJoin(schema.conversation, eq(schema.conversation.id, schema.booking.conversationId))
    .where(
      scoped(
        schema.booking.organizationId,
        organizationId,
        and(
          eq(schema.booking.kind, "session"),
          eq(schema.booking.status, "agendada"),
          eq(schema.conversation.isTest, false),
          gte(schema.booking.scheduledAt, from),
          lt(schema.booking.scheduledAt, to)
        )
      )
    )
    .orderBy(asc(schema.booking.scheduledAt))
    .limit(100);

  return Response.json({
    bookings: rows.map((r) => ({
      id: r.id,
      conversationId: r.conversationId,
      scheduledAt: r.scheduledAt.toISOString(),
      contactName: r.contactName,
    })),
  });
}

export async function POST(req: Request) {
  const gate = await guard(req);
  if ("response" in gate) return gate.response;

  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  try {
    const result = await createSessionBooking({
      organizationId: gate.organizationId,
      conversationId: body.data.conversationId,
      startUtc: body.data.startUtc,
      notes: body.data.notes ?? null,
      source: "ai",
      // La regla innegociable: el agente solo reserva lo que ya ofreció.
      requireOffer: true,
    });
    await recordAudit({
      organizationId: gate.organizationId,
      action: "cita.creada",
      entityType: "conversation",
      entityId: body.data.conversationId,
      after: { inicio: body.data.startUtc, notas: body.data.notes ?? null },
    });
    return Response.json(bookingPayload(result), { status: 201 });
  } catch (err) {
    return bookingErrorResponse(err);
  }
}

export async function PATCH(req: Request) {
  const gate = await guard(req);
  if ("response" in gate) return gate.response;

  const body = await parseBody(req, rescheduleSchema);
  if (!body.ok) return body.response;

  try {
    const result = await rescheduleForConversation({
      organizationId: gate.organizationId,
      conversationId: body.data.conversationId,
      startUtc: body.data.startUtc,
    });
    // 200 y no 201: mover una cita no crea un recurso nuevo.
    await recordAudit({
      organizationId: gate.organizationId,
      action: "cita.reprogramada",
      entityType: "conversation",
      entityId: body.data.conversationId,
      after: { inicio: body.data.startUtc },
    });
    return Response.json(bookingPayload(result));
  } catch (err) {
    return bookingErrorResponse(err);
  }
}

/* Cancelar NO existe por esta superficie a propósito: esa decisión es del
 * dueño del negocio, no del agente. El camino es el handoff. */

type Gate = { organizationId: string } | { response: Response };

async function guard(req: Request): Promise<Gate> {
  if (!agendaEnabled()) return { response: agendaDisabledResponse() };
  const denied = requireBotKey(req);
  if (denied) return { response: denied };
  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return {
      response: apiError(409, "no_org", "La instancia aún no tiene organización"),
    };
  }
  return { organizationId };
}

