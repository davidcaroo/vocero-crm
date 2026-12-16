import { and, desc, eq, like } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { calcularCotizacion, type CotizacionInput } from "@/lib/cotizador/calcular";

export type QuoteRow = typeof schema.quote.$inferSelect;

/** Recalcula en el servidor y guarda con el siguiente consecutivo del año. */
export async function crearCotizacion(
  organizationId: string,
  userId: string,
  input: CotizacionInput,
  contactId: string | null
): Promise<QuoteRow> {
  const db = getDb();
  const resultado = calcularCotizacion(input);
  const prefijo = `COT-${new Date().getUTCFullYear()}-`;

  // ponytail: consecutivo por max+1 con reintento ante choque del índice único; basta para un equipo de asesores.
  for (let intento = 0; intento < 5; intento++) {
    const [ultima] = await db
      .select({ numero: schema.quote.numero })
      .from(schema.quote)
      .where(scoped(schema.quote.organizationId, organizationId, like(schema.quote.numero, `${prefijo}%`)))
      .orderBy(desc(schema.quote.numero))
      .limit(1);
    const n = ultima ? Number(ultima.numero.slice(prefijo.length)) + 1 : 1;
    const numero = `${prefijo}${String(n).padStart(4, "0")}`;
    try {
      const [row] = await db
        .insert(schema.quote)
        .values({
          id: newId("quote"),
          organizationId,
          contactId,
          numero,
          input,
          resultado,
          totalMes: resultado.porMes,
          createdBy: userId,
        })
        .returning();
      return row!;
    } catch (err) {
      if (intento === 4 || !String(err).includes("quote_org_numero_uq")) throw err;
    }
  }
  throw new Error("No se pudo asignar consecutivo");
}

export async function listarCotizaciones(organizationId: string, contactId?: string | null) {
  return getDb()
    .select()
    .from(schema.quote)
    .where(
      scoped(
        schema.quote.organizationId,
        organizationId,
        contactId ? eq(schema.quote.contactId, contactId) : undefined
      )
    )
    .orderBy(desc(schema.quote.createdAt))
    .limit(contactId ? 20 : 100);
}

export async function obtenerCotizacion(organizationId: string, id: string) {
  const [row] = await getDb()
    .select({ quote: schema.quote, contactName: schema.contact.name })
    .from(schema.quote)
    .leftJoin(
      schema.contact,
      and(eq(schema.contact.id, schema.quote.contactId), eq(schema.contact.organizationId, organizationId))
    )
    .where(scoped(schema.quote.organizationId, organizationId, eq(schema.quote.id, id)))
    .limit(1);
  return row ?? null;
}
