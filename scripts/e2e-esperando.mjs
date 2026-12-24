/**
 * Self-test E2E — 077: esperando a una persona.
 *
 * Quién espera (y quién no), desde cuándo, y lo que ve el equipo: la pestaña
 * «Esperando», el cintillo de toda la app, el aviso de los 15 minutos y el
 * ajuste de cada persona en Ajustes → Avisos.
 *
 * Uso: node --env-file=<env> scripts/e2e-esperando.mjs   (CAPTURAS_DIR=<carpeta> guarda capturas)
 * Requiere: app viva con WA_MOCK_ENABLED=true, BOT_API_KEY, DATABASE_URL.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import postgres from "postgres";
const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const EMAIL = process.env.E2E_EMAIL ?? "e2e@vocero.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "password-e2e-123";
const S = Date.now().toString(36);
const PN = "PN-E2E-1";
if (!process.env.DATABASE_URL) {
  console.error("Falta DATABASE_URL: este guion mueve horas en la base.");
  process.exit(2);
}
const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });

let fallos = 0;
let checks = 0;
const ok = (nombre, cond, extra = "") => {
  checks++;
  if (!cond) fallos++;
  console.log(`  ${cond ? "✓" : "✗"} ${nombre}${cond || !extra ? "" : ` — ${extra}`}`);
};
let cookie = "";
const api = async (path, data, method = data === undefined ? "GET" : "POST", headers = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", origin: BASE, cookie, ...headers },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  const sc = res.headers.getSetCookie();
  if (sc.length) cookie = sc.map((c) => c.split(";")[0]).join("; ");
  return { status: res.status, json: await res.json().catch(() => null) };
};
const hasta = async (fn, ms = 20000) => {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > fin) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
};

const conversaciones = async () => (await api("/api/conversations")).json.conversations;
const conv = async (id) => (await conversaciones()).find((c) => c.id === id);
const entrantes = async (id) =>
  (await api(`/api/conversations/${id}/messages`)).json.messages.filter((m) => m.direction === "in").length;
const patch = (id, data) => api(`/api/conversations/${id}`, data, "PATCH");
const equipo = (id, text) => api(`/api/conversations/${id}/messages`, { text });
const lia = (path, data) => api(`/api/bot/${path}`, data, data ? "POST" : "GET", { "x-api-key": process.env.BOT_API_KEY });
const contexto = async (id) => (await lia(`context?conversationId=${id}`)).json;
let n = 0;
/** Un cliente nuevo; `escribe` espera a que el mensaje entre. */
async function cliente(nombre, primero) {
  const from = `57300${String(Date.now()).slice(-5)}${String(++n).padStart(2, "0")}`;
  const name = `${nombre} ${S}`;
  const manda = (text) => api("/api/dev/wa-mock/inbound", { phoneNumberId: PN, from, name, text });
  await manda(primero);
  const { id } = await hasta(async () => (await conversaciones()).find((c) => c.contact.name === name));
  return {
    id,
    name,
    escribe: async (text) => {
      const antes = await entrantes(id);
      await manda(text);
      await hasta(async () => (await entrantes(id)) > antes);
      // Lo que decide si la IA vuelve corre justo después de guardar el mensaje.
      await new Promise((r) => setTimeout(r, 700));
    },
  };
}
/** «Pasaron N minutos»: todo lo de la conversación, hacia atrás. */
async function envejecer(id, min) {
  await sql`update conversation set
      last_inbound_at = last_inbound_at - make_interval(mins => ${min}),
      last_message_at = last_message_at - make_interval(mins => ${min}),
      handoff_at = handoff_at - make_interval(mins => ${min}),
      last_team_out_at = last_team_out_at - make_interval(mins => ${min})
    where id = ${id}`;
  await sql`update message set created_at = created_at - make_interval(mins => ${min}) where conversation_id = ${id}`;
}
let r = await api("/api/auth/sign-up/email", { name: "Dueña", email: EMAIL, password: PASSWORD });
if (r.status !== 200) r = await api("/api/auth/sign-in/email", { email: EMAIL, password: PASSWORD });
ok("entra", r.status === 200, `HTTP ${r.status}`);
await api("/api/settings/whatsapp", { wabaId: "WABA-E2E", phoneNumberId: PN, token: "tok-e2e" }, "PUT");
const espera = async (id) => (await conv(id)).espera;

console.log("== Quién espera ==");
const a = await cliente("Ana", "hola");
await lia("messages", { conversationId: a.id, text: "Hola, soy Lía" });
ok("con la IA contestando no espera nadie", (await espera(a.id)) === null);
const sinResp = await cliente("Iris", "hola");
ok("con la IA activa tampoco, aunque aún no conteste", (await espera(sinResp.id)) === null);
await a.escribe("quiero hablar con una persona");
await lia("messages", { conversationId: a.id, text: "Te paso con el equipo" });
r = await lia("handoff", { conversationId: a.id, reason: "cliente" });
const e1 = await espera(a.id);
ok("Lía se despide y escala: espera", r.status === 200 && !!e1, JSON.stringify([r, e1]));
await a.escribe("¿hola?");
ok("escribir otra vez no reinicia la espera", (await espera(a.id))?.desde === e1?.desde);
await equipo(a.id, "Hola Ana, aquí estoy");
ok("el equipo contesta: deja de esperar", (await espera(a.id)) === null);
await new Promise((res) => setTimeout(res, 1100));
await a.escribe("gracias, ¿y el precio?");
ok("vuelve a escribir: vuelve a esperar", !!(await espera(a.id)));
await envejecer(a.id, 5);

const b = await cliente("Beto", "buenas");
await patch(b.id, { aiEnabled: false, pauseFor: "indefinida" });
ok("IA en pausa y sin contestar: espera", !!(await espera(b.id)));
await api(`/api/conversations/${b.id}/notes`, { texto: "yo lo llamo" });
ok("una nota interna no cuenta como respuesta", !!(await espera(b.id)));
await envejecer(b.id, 25 * 60);
ok("con la ventana de 24 h cerrada ya no", (await espera(b.id)) === null);

const caro = await cliente("Caro", "hola, buen día");
await patch(caro.id, { aiEnabled: false });
await envejecer(caro.id, 30);

console.log("== En el navegador ==");
const shot = process.env.CAPTURAS_DIR;
if (shot) mkdirSync(shot, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "es-CO" });
await ctx.addCookies(cookie.split("; ").map((p) => {
  const i = p.indexOf("=");
  return { name: p.slice(0, i), value: p.slice(i + 1), url: BASE };
}));
const page = await ctx.newPage();
page.setDefaultTimeout(40000);
const errores = [];
page.on("pageerror", (e) => errores.push(e.message));
const foto = (nombre) => (shot ? page.screenshot({ path: join(shot, `${nombre}.png`) }) : null);
const cintillo = page.locator("[data-esperando-cintillo]");
const aviso = page.locator("[data-esperando-aviso]");
const pausa = (ms) => new Promise((res) => setTimeout(res, ms));

await page.goto(`${BASE}/pipeline`, { waitUntil: "domcontentloaded" });
await cintillo.waitFor();
const total = (await conversaciones()).filter((c) => c.espera).length;
ok("el cintillo sale fuera de la Bandeja y cuenta lo mismo que la API", (await cintillo.getAttribute("data-total")) === String(total) && total === 2, `${await cintillo.getAttribute("data-total")} vs ${total}`);
await aviso.waitFor();
ok("pasados 15 min sale el aviso", (await aviso.innerText()).includes("Caro"), await aviso.innerText());
await foto("cintillo-y-aviso");
await page.reload({ waitUntil: "domcontentloaded" });
await cintillo.waitFor();
await pausa(1500);
ok("al recargar no se repite", (await aviso.count()) === 0);

await page.locator("[data-esperando-ver]").click();
await page.waitForURL(/\/inbox/);
const cuenta = page.locator('[data-pestana-count="esperando"]');
await cuenta.waitFor();
await hasta(async () => (await cuenta.innerText()).trim() === String(total));
ok("la pestaña cuenta lo mismo que el cintillo", (await cuenta.innerText()).trim() === String(total), await cuenta.innerText());
await hasta(async () => (await page.locator("[data-espera]").count()) === total);
const filas = page.locator("li:has([data-espera])");
ok("se abre filtrada y la que más lleva va primero", (await page.locator("li:has(> button)").count()) === total && (await filas.first().innerText()).includes("Caro"), await filas.first().innerText());
await foto("pestana-esperando");
await page.setViewportSize({ width: 375, height: 812 });
await pausa(600);
ok("en el celular no se desborda", (await page.evaluate(() => document.documentElement.scrollWidth)) <= 375);
await foto("celular-esperando");
await page.setViewportSize({ width: 1440, height: 900 });

await page.locator("[data-esperando-ocultar]").click();
await page.waitForURL(/\/settings\/alerts/);
const ajuste = page.locator("[data-ajuste-esperando]");
await ajuste.waitFor();
await ajuste.locator('[data-modo="solo_aviso"]').click();
await pausa(800);
ok("«Ocultar» lleva al ajuste y «Solo el aviso» quita el cintillo", (await cintillo.count()) === 0);
await foto("ajuste-avisos");
await page.reload({ waitUntil: "domcontentloaded" });
await ajuste.waitFor();
await pausa(1500);
ok("sigue así al recargar", (await cintillo.count()) === 0 && (await ajuste.locator('[data-modo="solo_aviso"]').getAttribute("aria-checked")) === "true");
await ajuste.locator('[data-modo="todo"]').click();
await cintillo.waitFor();
await equipo(caro.id, "Hola Caro");
await hasta(async () => (await cintillo.getAttribute("data-total")) === "1");
ok("al contestar, el cintillo baja solo", (await cintillo.getAttribute("data-total")) === "1");
ok("sin errores de JavaScript", errores.length === 0, errores.join(" | "));
await browser.close();

console.log(`\n${checks - fallos}/${checks} comprobaciones`);
console.log(fallos ? `ROJO: ${fallos} fallo(s)` : "VERDE");
await sql.end();
process.exit(fallos ? 1 : 0);
