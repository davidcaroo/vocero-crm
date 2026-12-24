/**
 * Self-test E2E — 068: la IA no habla encima de una persona.
 *
 * El cerebro externo (Lía) contesta por `/api/bot/messages`. En cuanto alguien
 * del equipo escribe desde la Bandeja, la conversación queda en pausa y el
 * siguiente intento del cerebro recibe 409 `ai_paused`. Al reactivar la IA,
 * vuelve a contestar. Lo que manda el propio cerebro no pausa nada.
 *
 * Uso: node --env-file=<env> scripts/e2e-ia-no-habla-encima.mjs
 * Requiere: app viva con WA_MOCK_ENABLED=true, BOT_API_KEY y BD migrada.
 */
const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const EMAIL = process.env.E2E_EMAIL ?? "e2e@vocero.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "password-e2e-123";
const S = Date.now().toString(36);
const PN = `PN-068-${S}`;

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

let r = await api("/api/auth/sign-up/email", { name: "Dueña", email: EMAIL, password: PASSWORD });
if (r.status !== 200) r = await api("/api/auth/sign-in/email", { email: EMAIL, password: PASSWORD });
ok("entra", r.status === 200, `HTTP ${r.status}`);
await api("/api/settings/whatsapp", { wabaId: "WABA-068", phoneNumberId: PN, token: "tok-068" }, "PUT");
const nombre = `Cliente ${S}`;
await api("/api/dev/wa-mock/inbound", { phoneNumberId: PN, from: `57301${String(Date.now()).slice(-7)}`, name: nombre, text: "hola" });
const conv = () => api("/api/conversations").then((x) => x.json.conversations.find((c) => c.contact.name === nombre));
const id = (await hasta(conv)).id;
const lia = (text) => api("/api/bot/messages", { conversationId: id, text }, "POST", { "x-api-key": process.env.BOT_API_KEY });

r = await lia("Hola, soy Lía");
ok("Lía contesta", r.status === 200, `HTTP ${r.status}`);
ok("lo que manda Lía no pausa la IA", (await conv()).aiEnabled === true);

r = await api(`/api/conversations/${id}/notes`, { texto: "ojo con este cliente" });
ok("una nota interna no pausa la IA", r.status === 201 && (await conv()).aiEnabled === true, `HTTP ${r.status}`);

r = await api(`/api/conversations/${id}/messages`, { text: "" });
ok("un envío que no sale no pausa la IA", r.status === 422 && (await conv()).aiEnabled === true, `HTTP ${r.status}`);

r = await api(`/api/conversations/${id}/messages`, { text: "Te atiendo yo" });
ok("el equipo escribe desde la Bandeja", r.status === 200, `HTTP ${r.status}`);
let c = await conv();
ok("la IA queda en pausa con su motivo", c.aiEnabled === false && c.handoffReason === "manual_reply", JSON.stringify([c.aiEnabled, c.handoffReason]));

r = await lia("¿Te ayudo en algo más?");
ok("Lía recibe 409 ai_paused", r.status === 409 && r.json?.error?.code === "ai_paused", JSON.stringify(r));

r = await api(`/api/conversations/${id}`, { reactivate: true }, "PATCH");
c = await conv();
ok("reactivar la IA quita la pausa", c.aiEnabled === true && !c.handoffAt && !c.handoffReason, JSON.stringify([r.status, c.handoffAt, c.handoffReason]));
r = await lia("Sigo yo");
ok("y Lía vuelve a contestar", r.status === 200, `HTTP ${r.status}`);

const hist = await api("/api/audit");
if (hist.status === 200) ok("la nota queda en la auditoría", hist.json.events.some((e) => e.action === "nota.creada"));

console.log(`\n${checks - fallos}/${checks} comprobaciones`);
console.log(fallos ? `ROJO: ${fallos} fallo(s)` : "VERDE");
process.exit(fallos ? 1 : 0);
