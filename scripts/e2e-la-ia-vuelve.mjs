/**
 * Self-test E2E — 076: la IA vuelve sola.
 *
 * Hace de Lía por `/api/bot/*`. El paso del tiempo se simula moviendo horas en
 * la base: antes del plazo sigue la pausa; pasado el plazo, con el siguiente
 * mensaje del cliente la IA vuelve y `/api/bot/context` le cuenta lo que dijo
 * el equipo. Nunca vuelve por hostilidad, en una pausa indefinida, con el
 * contacto en pausa ni con el ajuste vacío.
 *
 * Uso: node --env-file=<env> scripts/e2e-la-ia-vuelve.mjs
 * Requiere: app viva con WA_MOCK_ENABLED=true, BOT_API_KEY, DATABASE_URL.
 */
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
const H = 60;
const horas = (v) => api("/api/agent/profile", { reactivateAfterHours: v }, "PUT");
const perfil = async () => (await api("/api/agent/profile")).json.profile.reactivateAfterHours;

console.log("== El ajuste ==");
ok("un negocio nuevo nace con 24 h", (await perfil()) === 24, String(await perfil()));
for (const malo of [0, 1.5, 721]) ok(`${malo} horas → 422`, (await horas(malo)).status === 422);
ok("vacío = nunca", (await horas(null)).status === 200 && (await perfil()) === null);
ok("vuelve a 24", (await horas(24)).status === 200 && (await perfil()) === 24);

console.log("== Vuelve pasadas las horas sin el equipo ==");
const a = await cliente("Ana", "hola");
ok("Lía contesta", (await lia("messages", { conversationId: a.id, text: "Hola, soy Lía" })).status === 200);
ok("sin equipo de por medio no hay nota", (await contexto(a.id)).humanAttention === undefined);
await equipo(a.id, "Te queda en 850.000 con descuento");
ok("el equipo contesta y la IA se pausa", (await contexto(a.id)).conversation.aiEnabled === false);
await envejecer(a.id, 20 * H);
await a.escribe("déjame ver");
ok("a las 20 h sigue en pausa", (await contexto(a.id)).conversation.aiEnabled === false);
await envejecer(a.id, 5 * H);
await a.escribe("listo, ¿cómo pago?");
let ctx = await contexto(a.id);
let c = await conv(a.id);
ok("a las 25 h la IA vuelve", ctx.conversation.aiEnabled === true && !c.handoffAt && !c.handoffReason, JSON.stringify(ctx.conversation));
const nota = ctx.humanAttention;
ok("Lía recibe lo que dijo el equipo", nota?.messages.some((m) => m.author === "team" && m.text.includes("850.000")), JSON.stringify(nota));
ok("y lo que escribió el cliente en la pausa", nota?.messages.some((m) => m.author === "customer" && m.text === "déjame ver"));
ok("sin repetir lo que dijo Lía", !nota?.messages.some((m) => m.text.includes("soy Lía")));
ok("Lía ya puede contestar", (await lia("messages", { conversationId: a.id, text: "Puedes pagar por transferencia" })).status === 200);
ok("cuando contesta, la nota deja de viajar", (await contexto(a.id)).humanAttention === undefined);
const hist = await api("/api/audit");
if (hist.status === 200) ok("queda en la auditoría", hist.json.events.some((e) => e.action === "conversacion.ia_volvio"));

console.log("== Casos en que no vuelve ==");
const b = await cliente("Beto", "son unos ladrones");
await lia("handoff", { conversationId: b.id, reason: "hostilidad" });
await envejecer(b.id, 100 * H);
await b.escribe("contesten");
ok("por hostilidad, nunca", (await conv(b.id)).handoffReason === "hostilidad", JSON.stringify(await conv(b.id)));

const d = await cliente("Dora", "hola");
r = await patch(d.id, { aiEnabled: false, pauseFor: "indefinida" });
ok("pausa indefinida: sin fecha", r.json.conversation.aiPausedUntil === null, JSON.stringify(r.json));
await equipo(d.id, "Te atiendo yo");
ok("contestar dentro de ella no abre traspaso", !(await conv(d.id)).handoffAt);
await envejecer(d.id, 100 * H);
await d.escribe("¿siguen ahí?");
ok("100 h después sigue en pausa", (await conv(d.id)).aiEnabled === false);

const e = await cliente("Elsa", "hola");
await equipo(e.id, "Yo la llevo");
await sql`update contact set ai_paused = true where id = (select contact_id from conversation where id = ${e.id})`;
await envejecer(e.id, 100 * H);
await e.escribe("hola otra vez");
ok("con el contacto en pausa, tampoco", !!(await conv(e.id)).handoffAt);

await horas(null);
const f = await cliente("Fabio", "hola");
await equipo(f.id, "Te atiendo yo");
await envejecer(f.id, 500 * H);
await f.escribe("¿me ayudan?");
ok("con el ajuste vacío, nunca", (await conv(f.id)).handoffReason === "manual_reply");
await horas(24);

console.log("== Pausa con duración ==");
const g = await cliente("Gina", "hola");
r = await patch(g.id, { aiEnabled: false, pauseFor: "1h" });
const falta = Date.parse(r.json.conversation.aiPausedUntil) - Date.now();
ok("1 hora termina en una hora", Math.abs(falta - 3_600_000) < 120_000, String(falta));
await g.escribe("¿hay alguien?");
ok("vigente: sigue en pausa", (await conv(g.id)).aiEnabled === false);
await sql`update conversation set ai_paused_until = (now() at time zone 'utc') - interval '1 minute' where id = ${g.id}`;
await g.escribe("hola de nuevo");
c = await conv(g.id);
ok("vencida: vuelve con el siguiente mensaje", c.aiEnabled === true && c.aiPausedUntil === null, JSON.stringify(c));
r = await patch(g.id, { aiEnabled: false, pauseFor: "manana" });
const faltan = (Date.parse(r.json.conversation.aiPausedUntil) - Date.now()) / 3_600_000;
ok("«hasta mañana» cae entre 9 y 33 h", faltan >= 9 && faltan <= 33, String(faltan));
r = await patch(g.id, { aiEnabled: true });
ok("encenderla a mano la reactiva ya", r.json.conversation.aiEnabled === true && r.json.conversation.aiPausedUntil === null);

console.log(`\n${checks - fallos}/${checks} comprobaciones`);
console.log(fallos ? `ROJO: ${fallos} fallo(s)` : "VERDE");
await sql.end();
process.exit(fallos ? 1 : 0);
