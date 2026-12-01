import { eq } from "drizzle-orm";
import { getAuth } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { auditoriaEnabled } from "@/server/audit/flag";
import { recordAudit } from "@/server/audit/record";
import { resolveInstanceOrg } from "@/server/bot/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return getAuth().handler(req);
}

export async function POST(req: Request) {
  if (!auditoriaEnabled() || !new URL(req.url).pathname.endsWith("/sign-in/email")) {
    return getAuth().handler(req);
  }
  // 900: inicios de sesión, buenos y fallidos. Del intento solo se guarda el
  // correo escrito: jamás la contraseña.
  const email = await req
    .clone()
    .json()
    .then((b: { email?: unknown }) => (typeof b.email === "string" ? b.email.trim().toLowerCase() : ""))
    .catch(() => "");
  const res = await getAuth().handler(req);
  const organizationId = await resolveInstanceOrg();
  if (organizationId && email) {
    const u = res.ok
      ? (
          await getDb()
            .select({ id: schema.user.id })
            .from(schema.user)
            .where(eq(schema.user.email, email))
            .limit(1)
        )[0]
      : undefined;
    await recordAudit({
      organizationId,
      action: res.ok ? "sesion.iniciada" : "sesion.fallida",
      entityType: "sesion",
      entityLabel: email,
      contactId: null,
      actor: u
        ? { type: "usuario", userId: u.id }
        : { type: "usuario", label: `${email.slice(0, 120)} (intento)` },
      origin: "web",
      req,
    });
  }
  return res;
}
