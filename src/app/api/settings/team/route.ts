import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getAuth, runInternalSignup } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { memberRemovalBlock } from "@/server/auth/team";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) => {
  const db = getDb();
  const members = await db
    .select({
      id: schema.member.id,
      role: schema.member.role,
      createdAt: schema.member.createdAt,
      name: schema.user.name,
      email: schema.user.email,
    })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
    .where(scoped(schema.member.organizationId, session.organizationId))
    // Sin orden fijo, cambiar un rol movería a la persona de lugar en la lista.
    .orderBy(schema.member.createdAt, schema.member.id);
  return Response.json({
    canManage: session.role === "owner",
    members: members.map((m) => ({
      id: m.id,
      role: m.role,
      name: m.name,
      email: m.email,
      createdAt: m.createdAt.toISOString(),
    })),
  });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
});

/** Alta de cuenta de equipo (owner only): email + contraseña temporal (FR-061). */
export const POST = withAuth(async (session, req: Request) => {
  if (session.role !== "owner") {
    return apiError(403, "forbidden", "Solo el propietario puede crear cuentas");
  }
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  const auth = getAuth();
  let newUserId: string;
  try {
    const result = await runInternalSignup(() =>
      auth.api.signUpEmail({
        body: {
          name: body.data.name,
          email: body.data.email,
          password: body.data.password,
        },
      })
    );
    newUserId = result.user.id;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "No se pudo crear la cuenta";
    if (/exist/i.test(message)) {
      return apiError(409, "duplicate", "Ya existe una cuenta con ese correo");
    }
    return apiError(422, "invalid", message);
  }

  const db = getDb();
  await db
    .insert(schema.member)
    .values({
      id: newId("member"),
      organizationId: session.organizationId,
      userId: newUserId,
      role: "member",
    })
    .onConflictDoNothing();

  return Response.json({ ok: true }, { status: 201 });
});

const removeSchema = z.object({ memberId: z.string().min(1) });

/**
 * Quitar del equipo (owner only). Se borra la CUENTA, no solo la membresía:
 * una instancia es un negocio, así que un usuario sin organización no tiene
 * a qué entrar. El borrado arrastra sesiones (sale al instante), credenciales
 * y membresía; en el historial del pipeline queda sin actor (`set null`).
 */
export const DELETE = withAuth(async (session, req: Request) => {
  const body = await parseBody(req, removeSchema);
  if (!body.ok) return body.response;

  const db = getDb();
  const rows = await db
    .select({ userId: schema.member.userId, role: schema.member.role })
    .from(schema.member)
    .where(
      and(
        scoped(schema.member.organizationId, session.organizationId),
        eq(schema.member.id, body.data.memberId)
      )
    )
    .limit(1);
  const target = rows[0];
  if (!target) return apiError(404, "not_found", "Ese miembro no está en tu equipo");
  const block = memberRemovalBlock(session, target);
  if (block) return apiError(block.status, block.code, block.message);

  await db.delete(schema.user).where(eq(schema.user.id, target.userId));
  return Response.json({ ok: true });
});
