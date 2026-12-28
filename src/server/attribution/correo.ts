import { asc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { normalizeText } from "@/lib/search";

/**
 * 906 — De qué campaña de correo viene quien escribe.
 *
 * Un enlace `wa.me` no transporta UTM ni píxel: lo único que cruza del correo
 * al chat es el texto que el botón deja escrito. La migración 0028 aplica esta
 * misma regla en SQL a los chats que ya existían.
 */

/**
 * Lista cerrada: con texto libre, «vi su correo desde ayer» crearía la campaña
 * «ayer». Las campañas nuevas no la necesitan si llevan código («Ref: BOG-01»).
 */
const CIUDADES: Record<string, string> = {
  barranquilla: "Barranquilla",
  bogota: "Bogotá",
  cali: "Cali",
  medellin: "Medellín",
};

export function campanaDeCorreo(texto: string | null): string | null {
  const t = normalizeText(texto ?? "");
  // Sin la frase, un «Ref:» es la guía o el pedido del cliente.
  if (!/\bvi su correo\b/.test(t)) return null;
  const codigo = t.match(/\bref:? ?([a-z]{2,6}-\d{1,3})\b/)?.[1];
  if (codigo) return codigo.toUpperCase();
  const ciudad = t.match(/\bvi su correo desde ([a-z]+)\b/)?.[1];
  return (ciudad && CIUDADES[ciudad]) || "General";
}

/**
 * Una fila por contacto y campaña: el UNIQUE absorbe los reintentos de Meta.
 * `firstContact` se calcula en el mismo INSERT y excluye el propio mensaje, así
 * que da igual si ya se guardó.
 */
export async function registrarCampanaDeCorreo(input: {
  organizationId: string;
  contactId: string;
  conversationId: string;
  waMessageId: string;
  campaign: string;
  at: Date;
}): Promise<void> {
  await getDb()
    .insert(schema.emailTouch)
    .values({
      id: newId("emailTouch"),
      organizationId: input.organizationId,
      contactId: input.contactId,
      campaign: input.campaign,
      firstContact: sql<boolean>`not exists (
        select 1 from "message" previo
        where previo."organization_id" = ${input.organizationId}
          and previo."conversation_id" = ${input.conversationId}
          and previo."direction" = 'in'
          and previo."wa_message_id" is distinct from ${input.waMessageId}
      )`,
      createdAt: input.at,
    })
    .onConflictDoNothing({
      target: [
        schema.emailTouch.organizationId,
        schema.emailTouch.contactId,
        schema.emailTouch.campaign,
      ],
    });
}

/** Lo que enseña la ficha: sus campañas, y si el correo fue lo que lo trajo. */
export async function correoDelContacto(
  organizationId: string,
  contactId: string
): Promise<{ campaigns: string[]; firstContact: boolean }> {
  const filas = await getDb()
    .select({
      campaign: schema.emailTouch.campaign,
      firstContact: schema.emailTouch.firstContact,
    })
    .from(schema.emailTouch)
    .where(
      scoped(
        schema.emailTouch.organizationId,
        organizationId,
        eq(schema.emailTouch.contactId, contactId)
      )
    )
    .orderBy(asc(schema.emailTouch.createdAt));
  return {
    campaigns: filas.map((f) => f.campaign),
    firstContact: filas.some((f) => f.firstContact),
  };
}
