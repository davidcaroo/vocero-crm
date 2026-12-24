// Traído de kevinrivm/vocero-crm (2.15–2.17: permiso de configuración).
//
// `withAuth` solo comprueba que haya sesión. Lo que cambia la conexión de
// WhatsApp, el agente, las etapas o las integraciones necesita además poder
// CONFIGURAR (propietario o administrador): un `member` atiende la Bandeja.
import type { SessionContext } from "@/lib/auth/session";
import { canConfigure } from "@/lib/auth/roles";
import { apiError, withAuth } from "@/lib/api";

export const FORBIDDEN_CONFIG_MESSAGE =
  "Solo el propietario o un administrador puede cambiar la configuración";

/** Como `withAuth`, pero 403 si el rol no puede configurar. */
export function withConfigAuth<Args extends unknown[]>(
  handler: (session: SessionContext, ...args: Args) => Promise<Response>
): (...args: Args) => Promise<Response> {
  return withAuth(async (session: SessionContext, ...args: Args) => {
    if (!canConfigure(session.role)) {
      return apiError(403, "forbidden", FORBIDDEN_CONFIG_MESSAGE);
    }
    return handler(session, ...args);
  });
}
