/**
 * Self-test E2E — permisos por rol y rutas de organización cerradas.
 *
 * Un miembro atiende pero no configura: la API le contesta 403 y las pantallas
 * no le ofrecen los botones. El dueño lo nombra administrador desde
 * Ajustes → Equipo y desde ese momento sí puede; al quitarlo, deja de poder.
 * Las rutas `/api/auth/organization/*` responden 404 a todo el mundo.
 *
 * Uso: node --env-file=<env> scripts/e2e-permisos-miembro.mjs
 * Requiere: app viva con WA_MOCK_ENABLED=true y BD migrada.
 */
import { chromium } from "playwright";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const EMAIL = process.env.E2E_EMAIL ?? "e2e@vocero.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "password-e2e-123";
const MIEMBRO = `permisos.${Date.now().toString(36)}@vocero.test`;

let fallos = 0;
let checks = 0;
const ok = (nombre, cond, extra = "") => {
  checks++;
  if (!cond) fallos++;
  console.log(`  ${cond ? "✓" : "✗"} ${nombre}${cond || !extra ? "" : ` — ${extra}`}`);
};

const browser = await chromium.launch();
const ctxDueno = await browser.newContext({ viewport: { width: 1280, height: 850 } });
const ctxMiembro = await browser.newContext({ viewport: { width: 1280, height: 850 } });
const cliente = (ctx) => async (method, path, data) => {
  const res = await ctx.request.fetch(`${BASE}${path}`, {
    method,
    headers: { origin: BASE },
    ...(data === undefined ? {} : { data }),
  });
  return { status: res.status(), json: await res.json().catch(() => null) };
};
const dueno = cliente(ctxDueno);
const miembro = cliente(ctxMiembro);
const abrir = async (ctx, ruta) => {
  const page = await ctx.newPage();
  // En `next dev` la primera visita a una página incluye compilarla.
  page.setDefaultTimeout(90000);
  // No `networkidle`: el SSE deja siempre una conexión abierta.
  await page.goto(`${BASE}${ruta}`, { waitUntil: "load" });
  await page.locator("header h2:visible").first().waitFor();
  return page;
};

// Cuerpos inválidos a propósito: quien sí puede recibe 4xx de validación, nunca
// 403, y nada de la instancia cambia.
const CONFIG = [
  ["PUT", "/api/agent/profile", { tone: 5, name: 5, enabled: "x" }],
  ["POST", "/api/kb"],
  ["PATCH", "/api/kb/no-existe"],
  ["DELETE", "/api/kb/no-existe"],
  ["POST", "/api/pipeline/stages"],
  ["PATCH", "/api/pipeline/stages/no-existe", { name: "X" }],
  ["POST", "/api/contacts/import"],
  ["POST", "/api/templates"],
  ["POST", "/api/lab/suggestions/apply"],
  ["PUT", "/api/settings/whatsapp"],
  ["POST", "/api/settings/whatsapp/test"],
];

try {
  let r = await dueno("POST", "/api/auth/sign-up/email", { name: "Dueña E2E", email: EMAIL, password: PASSWORD });
  if (r.status !== 200) r = await dueno("POST", "/api/auth/sign-in/email", { email: EMAIL, password: PASSWORD });
  ok("entra la dueña", r.status === 200, `HTTP ${r.status}`);
  r = await dueno("POST", "/api/settings/team", { name: "Miembro E2E", email: MIEMBRO, password: PASSWORD });
  ok("crea la cuenta del miembro", r.status === 201, `HTTP ${r.status}`);
  r = await miembro("POST", "/api/auth/sign-in/email", { email: MIEMBRO, password: PASSWORD });
  ok("entra el miembro", r.status === 200, `HTTP ${r.status}`);
  const lista = (await dueno("GET", "/api/settings/team")).json.members;
  const idMiembro = lista.find((m) => m.email === MIEMBRO).id;
  const idDueno = lista.find((m) => m.email === EMAIL).id;

  console.log("== Rutas de organización cerradas ==");
  for (const [metodo, ruta, cuerpo] of [
    ["POST", "create", { name: "Otra", slug: `otra-${Date.now()}` }],
    ["POST", "update-member-role", { memberId: idMiembro, role: "owner" }],
    ["POST", "remove-member", { memberIdOrEmail: EMAIL }],
    ["POST", "invite-member", { email: "x@vocero.test", role: "owner" }],
    ["GET", "list", undefined],
  ]) {
    for (const [quien, api] of [["miembro", miembro], ["dueña", dueno]]) {
      r = await api(metodo, `/api/auth/organization/${ruta}`, cuerpo);
      ok(`${quien}: ${ruta} → 404`, r.status === 404, `HTTP ${r.status}`);
    }
  }

  console.log("== API: el miembro no configura, la dueña sí ==");
  for (const [metodo, ruta, cuerpo = {}] of CONFIG) {
    r = await miembro(metodo, ruta, cuerpo);
    ok(`miembro ${metodo} ${ruta} → 403`, r.status === 403, `HTTP ${r.status}`);
    r = await dueno(metodo, ruta, cuerpo);
    ok(`dueña ${metodo} ${ruta} pasa el permiso`, r.status >= 400 && r.status < 500 && ![401, 403].includes(r.status), `HTTP ${r.status}`);
  }
  for (const ruta of ["/api/conversations", "/api/contacts", "/api/pipeline/stages", "/api/kb", "/api/templates", "/api/quick-replies"]) {
    r = await miembro("GET", ruta);
    ok(`miembro sigue leyendo ${ruta}`, r.status === 200, `HTTP ${r.status}`);
  }
  r = await miembro("POST", "/api/contacts", { name: "Alta de miembro", phone: `57300${String(Date.now()).slice(-7)}` });
  ok("miembro sigue creando contactos", r.status < 300, `HTTP ${r.status}`);
  r = await miembro("PATCH", `/api/settings/team/${idMiembro}`, { role: "admin" });
  ok("el miembro no se nombra a sí mismo", r.status === 403, `HTTP ${r.status}`);

  console.log("== Pantallas ==");
  const pantallas = async (ctx, puede) => {
    const quien = puede ? "quien configura" : "miembro";
    for (const [ruta, boton] of [["/contacts", "Importar"], ["/pipeline", "Gestionar etapas"]]) {
      const page = await abrir(ctx, ruta);
      const n = await page.getByRole("button", { name: boton }).count();
      ok(`${quien}: ${ruta} ${puede ? "ofrece" : "no ofrece"} «${boton}»`, puede ? n === 1 : n === 0, `hay ${n}`);
      await page.close();
    }
    for (const ruta of ["/agent", "/settings/whatsapp", "/settings/templates"]) {
      const page = await abrir(ctx, ruta);
      await page.locator("main :is(input,button,textarea):visible").first().waitFor().catch(() => {});
      const aviso = await page.locator("[data-solo-lectura]").count();
      ok(`${quien}: ${ruta} ${puede ? "sin" : "con"} aviso de solo lectura`, aviso === (puede ? 0 : 1), `hay ${aviso}`);
      if (!puede) {
        const activos = await page.locator("fieldset[disabled] :is(button,input,textarea,select):enabled").count();
        const total = await page.locator("fieldset[disabled] :is(button,input,textarea,select)").count();
        ok(`${quien}: ${ruta} con todos los controles apagados`, total > 0 && activos === 0, `${activos} de ${total}`);
      }
      if (!puede && ruta === "/agent") {
        const baja = await page.evaluate(() => {
          const el = [...document.querySelectorAll("fieldset[disabled] *")].find(
            (x) => x.scrollHeight > x.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(x).overflowY)
          );
          if (!el) return false;
          el.scrollTop = 99999;
          return el.scrollTop > 0;
        });
        ok(`${quien}: /agent se puede recorrer hasta abajo`, baja);
      }
      if (process.env.CAPTURAS_DIR) {
        await page.screenshot({ path: `${process.env.CAPTURAS_DIR}/${puede ? "config" : "miembro"}${ruta.replaceAll("/", "-")}.png` });
      }
      await page.close();
    }
  };
  await pantallas(ctxMiembro, false);

  console.log("== La dueña nombra y quita administradores ==");
  const equipo = await abrir(ctxDueno, "/settings/team");
  const fila = equipo.locator(`[data-miembro="${MIEMBRO}"]`);
  await fila.getByRole("button", { name: "Hacer administrador" }).click();
  await fila.getByText("Administrador", { exact: true }).waitFor();
  ok("la fila pasa a Administrador", true);
  if (process.env.CAPTURAS_DIR) await equipo.screenshot({ path: `${process.env.CAPTURAS_DIR}/equipo.png` });
  ok("la dueña no tiene botón de rol en su propia fila", (await equipo.locator(`[data-miembro="${EMAIL}"]`).getByRole("button").count()) === 0);
  r = await miembro("PUT", "/api/agent/profile", {});
  ok("el administrador ya configura, sin volver a entrar", r.status !== 403, `HTTP ${r.status}`);
  await pantallas(ctxMiembro, true);
  r = await miembro("PATCH", `/api/settings/team/${idDueno}`, { role: "member" });
  ok("un administrador no cambia roles", r.status === 403, `HTTP ${r.status}`);
  r = await dueno("PATCH", `/api/settings/team/${idDueno}`, { role: "member" });
  ok("a la dueña no se le puede bajar el rol", r.status === 409, `HTTP ${r.status}`);
  await fila.getByRole("button", { name: "Quitar administrador" }).click();
  await fila.getByText("Miembro", { exact: true }).waitFor();
  r = await miembro("PUT", "/api/agent/profile", {});
  ok("al quitarlo, deja de configurar", r.status === 403, `HTTP ${r.status}`);

  const suyo = await abrir(ctxMiembro, "/settings/team");
  await suyo.locator(`[data-miembro="${MIEMBRO}"]`).waitFor();
  ok("el miembro ve el equipo sin formulario ni botones de rol",
    (await suyo.getByRole("button", { name: /Crear cuenta|administrador|Quitar/ }).count()) === 0);
} catch (err) {
  ok("sin errores inesperados", false, err?.message);
} finally {
  await browser.close();
}

console.log(`\n${checks - fallos}/${checks} comprobaciones`);
console.log(fallos ? `ROJO: ${fallos} fallo(s)` : "VERDE");
process.exit(fallos ? 1 : 0);
