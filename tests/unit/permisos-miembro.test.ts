// Permisos del rol `member`, adaptado de kevinrivm/vocero-crm.
//
// Recorre todas las rutas de sesión de `src/app/api/` que escriben. Cada una
// exige poder configurar, comprueba el rol por dentro o es trabajo del día a
// día. Una ruta nueva que no esté en ninguna lista rompe la suite: alguien
// tiene que decidir de quién es.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ role: "member" }));
vi.mock("@/lib/auth/session", () => ({
  UnauthorizedError: class extends Error {},
  requireSession: async () => ({ userId: "usr_1", organizationId: "org_a", role: sesion.role }),
}));

const RAIZ = join(process.cwd(), "src/app/api");

/** Con otra puerta (llave, firma) o de desarrollo. */
const OTRA_PUERTA = ["auth/", "bot/", "dev/", "webhooks/"];

/** Comprueban un rol más estricto por dentro: el texto que lo prueba. */
const CHEQUEO_INTERNO: Record<string, string> = {
  "conversations/[id]/notes/[noteId] DELETE": "canConfigure(session.role)",
  "pipeline/reclasificar POST": 'session.role !== "owner"',
  "quotes/[id] DELETE": "puedeBorrarCotizacion(session.role)",
  "settings/branding PUT": 'session.role !== "owner"',
  "settings/branding/favicon DELETE": 'session.role !== "owner"',
  "settings/branding/favicon PUT": 'session.role !== "owner"',
  "settings/team DELETE": "memberRemovalBlock(session, target)",
  "settings/team POST": 'session.role !== "owner"',
  "settings/team/[id] PATCH": 'session.role !== "owner"',
};

/** Atender: Bandeja, contactos, tratos, citas, llamadas y cotizaciones. */
const TODO_EL_EQUIPO = [
  "bookings POST",
  "bookings/[id] PATCH",
  "calls POST",
  "calls/[id]/recording POST",
  "calls/[id]/terminate POST",
  "contacts POST",
  "contacts/[id] PATCH",
  "contacts/[id]/start-conversation POST",
  "conversations/[id] PATCH",
  "conversations/[id]/messages POST",
  "conversations/[id]/messages/forward POST",
  "conversations/[id]/messages/media POST",
  "conversations/[id]/messages/template POST",
  "conversations/[id]/notes POST",
  "pipeline/leads/[id] PATCH",
  "quick-replies POST",
  "quick-replies/[id] DELETE",
  "quick-replies/[id] PATCH",
  "quotes POST",
  "quotes/[id]/send POST",
  // Solo trae de Meta el estado de revisión.
  "templates/sync POST",
];

function rutas(dir: string): string[] {
  return readdirSync(dir).flatMap((nombre) => {
    const p = join(dir, nombre);
    if (statSync(p).isDirectory()) return rutas(p);
    return nombre === "route.ts" ? [p] : [];
  });
}

const escrituras = rutas(RAIZ)
  .map((p) => ({ rel: relative(RAIZ, p).split("\\").join("/").replace(/\/route\.ts$/, ""), p }))
  .filter(({ rel }) => !OTRA_PUERTA.some((x) => `${rel}/`.startsWith(x)))
  .flatMap(({ rel, p }) =>
    [
      ...readFileSync(p, "utf8").matchAll(
        /export (?:const|async function|function) (POST|PUT|PATCH|DELETE)\b(?:\s*=\s*([A-Za-z]+)\()?/g
      ),
    ].map((m) => ({ clave: `${rel} ${m[1]}`, envoltorio: m[2] ?? "(sin envoltorio)", p }))
  );

describe("permisos de las rutas que escriben", () => {
  it("las listas no nombran rutas que ya no existen", () => {
    const claves = escrituras.map((e) => e.clave);
    expect(claves.length).toBeGreaterThan(40);
    expect(claves).toEqual(
      expect.arrayContaining([...Object.keys(CHEQUEO_INTERNO), ...TODO_EL_EQUIPO])
    );
  });

  it.each(escrituras)("$clave usa la puerta que le toca", ({ clave, envoltorio, p }) => {
    const interno = CHEQUEO_INTERNO[clave];
    if (interno) expect(readFileSync(p, "utf8")).toContain(interno);
    const delEquipo = interno !== undefined || TODO_EL_EQUIPO.includes(clave);
    expect(envoltorio).toBe(delEquipo ? "withAuth" : "withConfigAuth");
  });
});

describe("withConfigAuth", () => {
  it.each([
    ["owner", 200],
    ["admin", 200],
    ["member", 403],
    ["", 403],
  ])("rol %j → %i", async (role, status) => {
    sesion.role = role;
    const { withConfigAuth } = await import("@/lib/api-config");
    const handler = vi.fn(async () => Response.json({ ok: true }));
    const res = await withConfigAuth(handler)();
    expect(res.status).toBe(status);
    expect(handler).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  }, 30_000);
});
