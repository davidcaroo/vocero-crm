import type { SessionContext } from "@/lib/auth/session";
import { auditContext, contextFromRequest, recordAudit } from "./record";
import { auditoriaEnabled } from "./flag";

/**
 * 900 — Registro genérico de lo que hace una persona en el CRM.
 *
 * `withAuth` envuelve toda ruta con sesión: aquí se fija quién actúa y, si la
 * ruta mutó algo con éxito y nadie registró un evento más específico (mover
 * de etapa, por ejemplo), se anota la acción con lo que se mandó. Así una ruta
 * nueva queda auditada sin que nadie se acuerde de hacerlo.
 */

type Rule = { re: RegExp; method: string; action: string; entity: string };

const RULES: Rule[] = [
  { re: /^\/api\/conversations\/([^/]+)$/, method: "PATCH", action: "conversacion.actualizada", entity: "conversation" },
  { re: /^\/api\/conversations\/([^/]+)\/messages$/, method: "POST", action: "mensaje.enviado", entity: "conversation" },
  { re: /^\/api\/conversations\/([^/]+)\/messages\/media$/, method: "POST", action: "mensaje.adjunto_enviado", entity: "conversation" },
  { re: /^\/api\/conversations\/([^/]+)\/messages\/template$/, method: "POST", action: "plantilla.enviada", entity: "conversation" },
  { re: /^\/api\/conversations\/([^/]+)\/messages\/forward$/, method: "POST", action: "mensaje.reenviado", entity: "conversation" },
  { re: /^\/api\/conversations\/([^/]+)\/notes$/, method: "POST", action: "nota.creada", entity: "conversation" },
  { re: /^\/api\/conversations\/([^/]+)\/notes\/[^/]+$/, method: "DELETE", action: "nota.borrada", entity: "conversation" },
  { re: /^\/api\/contacts$/, method: "POST", action: "contacto.creado", entity: "contact" },
  { re: /^\/api\/contacts\/import$/, method: "POST", action: "contactos.importados", entity: "contact" },
  { re: /^\/api\/contacts\/([^/]+)$/, method: "PATCH", action: "contacto.editado", entity: "contact" },
  { re: /^\/api\/contacts\/([^/]+)\/start-conversation$/, method: "POST", action: "conversacion.iniciada", entity: "contact" },
  { re: /^\/api\/pipeline\/leads\/([^/]+)$/, method: "PATCH", action: "lead.editado", entity: "lead" },
  { re: /^\/api\/pipeline\/stages$/, method: "POST", action: "embudo.etapa_creada", entity: "settings" },
  { re: /^\/api\/pipeline\/stages\/([^/]+)$/, method: "PATCH", action: "embudo.etapa_editada", entity: "settings" },
  { re: /^\/api\/pipeline\/stages\/([^/]+)$/, method: "DELETE", action: "embudo.etapa_eliminada", entity: "settings" },
  { re: /^\/api\/bookings$/, method: "POST", action: "cita.creada", entity: "booking" },
  { re: /^\/api\/bookings\/([^/]+)$/, method: "PATCH", action: "cita.actualizada", entity: "booking" },
  { re: /^\/api\/kb$/, method: "POST", action: "conocimiento.creado", entity: "settings" },
  { re: /^\/api\/kb\/([^/]+)$/, method: "PATCH", action: "conocimiento.editado", entity: "settings" },
  { re: /^\/api\/kb\/([^/]+)$/, method: "DELETE", action: "conocimiento.eliminado", entity: "settings" },
  { re: /^\/api\/quick-replies$/, method: "POST", action: "respuesta_rapida.creada", entity: "settings" },
  { re: /^\/api\/quick-replies\/([^/]+)$/, method: "PATCH", action: "respuesta_rapida.editada", entity: "settings" },
  { re: /^\/api\/quick-replies\/([^/]+)$/, method: "DELETE", action: "respuesta_rapida.eliminada", entity: "settings" },
  { re: /^\/api\/templates$/, method: "POST", action: "plantilla.creada", entity: "settings" },
  { re: /^\/api\/templates\/sync$/, method: "POST", action: "plantillas.sincronizadas", entity: "settings" },
  { re: /^\/api\/agent\/profile$/, method: "PUT", action: "agente.configurado", entity: "settings" },
  { re: /^\/api\/calendar\/settings$/, method: "PUT", action: "agenda.configurada", entity: "settings" },
  { re: /^\/api\/settings\/team$/, method: "POST", action: "equipo.miembro_agregado", entity: "settings" },
  { re: /^\/api\/settings\/team\/([^/]+)$/, method: "PATCH", action: "equipo.rol_cambiado", entity: "settings" },
  { re: /^\/api\/settings\/team$/, method: "DELETE", action: "equipo.miembro_quitado", entity: "settings" },
];

/** Lo que jamás se audita: el Laboratorio, demos, mocks y pruebas de conexión. */
const SKIP = /^\/api\/(lab|seed|dev|audit)\/|\/test$/;

export function describeRoute(
  method: string,
  pathname: string
): { action: string; entityType: string; entityId: string | null } | null {
  if (method === "GET" || method === "HEAD" || SKIP.test(pathname)) return null;
  for (const r of RULES) {
    if (r.method !== method) continue;
    const m = r.re.exec(pathname);
    if (m) {
      return { action: r.action, entityType: r.entity, entityId: m[1] ?? null };
    }
  }
  const s = /^\/api\/settings\/([^/]+)/.exec(pathname);
  if (s) return { action: `ajustes.${s[1]}`, entityType: "settings", entityId: null };
  return { action: `${method} ${pathname}`, entityType: "otro", entityId: null };
}

function soloLectura(action: string, after: unknown): boolean {
  if (action !== "conversacion.actualizada" || !after || typeof after !== "object") return false;
  return Object.keys(after).every((k) => k === "markRead");
}

async function bodyOf(req: Request): Promise<unknown> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) return { adjunto: true };
  if (!type.includes("json")) return null;
  try {
    return await req.json();
  } catch {
    return null;
  }
}

/** Corre el handler con su contexto de auditoría y registra al final. */
export async function runAudited(
  session: SessionContext,
  args: unknown[],
  run: () => Promise<Response>
): Promise<Response> {
  const req = args[0] instanceof Request ? args[0] : null;
  if (!auditoriaEnabled() || !req) return run();

  const ctx = contextFromRequest(req, { type: "usuario", userId: session.userId }, "web");
  const url = new URL(req.url);
  const route = describeRoute(req.method, url.pathname);
  // El body se lee de una copia ANTES: el handler consume el original.
  const body = route ? bodyOf(req.clone()) : null;

  const res = await auditContext.run(ctx, run);
  if (route && body && res.ok && !ctx.recorded) {
    const after =
      (await body) ?? (url.search ? Object.fromEntries(url.searchParams) : null);
    // Abrir una conversación la marca leída: eso no es un cambio, es ruido.
    if (soloLectura(route.action, after)) return res;
    await auditContext.run(ctx, () =>
      recordAudit({
        organizationId: session.organizationId,
        action: route.action,
        entityType: route.entityType,
        entityId: route.entityId,
        after,
      })
    );
  }
  return res;
}
