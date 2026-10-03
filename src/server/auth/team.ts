import type { SessionContext } from "@/lib/auth/session";

/**
 * Quitar a alguien del equipo. Solo el propietario, y nunca al propietario:
 * una instancia sin dueño no tiene quién cree cuentas ni conecte canales.
 *
 * Devuelve por qué no se puede, o null si se puede.
 */
export function memberRemovalBlock(
  actor: SessionContext,
  target: { userId: string; role: string }
): { status: number; code: string; message: string } | null {
  if (actor.role !== "owner") {
    return { status: 403, code: "forbidden", message: "Solo el propietario puede quitar miembros" };
  }
  if (target.role === "owner" || target.userId === actor.userId) {
    return { status: 409, code: "owner", message: "El propietario no se puede quitar del equipo" };
  }
  return null;
}
