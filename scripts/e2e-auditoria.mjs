/**
 * Self-test E2E — 900 Auditoría: quién hizo qué y cuándo.
 *
 * Una colaboradora mueve un lead a Perdido y apaga la IA; el agente escala y
 * mueve de etapa; el asesor dicta una cita; alguien responde desde la app del
 * teléfono. Todo queda con su autor y su hora, solo el dueño lo ve, la cadena
 * verifica, el CSV sale, y la base rechaza editar o borrar un registro.
 *
 * Uso: node --env-file=.env scripts/e2e-auditoria.mjs
 * Requiere: app viva con WA_MOCK_ENABLED=true, AUDITORIA=on, BOT_API_KEY y BD
 * migrada. Con AGENDA=on prueba además la cita dictada por el asesor.
 */
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const BOT_KEY = process.env.BOT_API_KEY ?? "";
const VERIFY = process.env.META_WEBHOOK_VERIFY_TOKEN ?? "";
const PN = "PN-AUD-1";
const WABA = "WABA-AUD";

let failures = 0;
let checks = 0;
function ok(name, cond, extra = "") {
  checks++;
  if (cond) console.log(`  ✓ ${name}`);
  else {
    failures++;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Un cliente HTTP con su propia cookie: dueño y colaboradora a la vez. */
function cliente() {
  let cookie = "";
  return async function api(path, opts = {}) {
    const res = await fetch(`${BASE}${path}`, {
      ...opts,
      headers: { "content-type": "application/json", origin: BASE, ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) },
    });
    const sc = res.headers.getSetCookie?.() ?? [];
    if (sc.length) cookie = sc.map((c) => c.split(";")[0]).join("; ");
    let json = null;
    try {
      json = await res.clone().json();
    } catch {}
    return { res, json };
  };
}
const dueno = cliente();
const colab = cliente();
const bot = (path, body, headers = {}) =>
  fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": BOT_KEY, ...headers },
    body: JSON.stringify(body),
  }).then(async (res) => ({ res, json: await res.json().catch(() => null) }));
function webhook(field, value) {
  return fetch(`${BASE}/api/webhooks/wa/${VERIFY}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ id: WABA, changes: [{ field, value: { messaging_product: "whatsapp", metadata: { display_phone_number: "573000000000", phone_number_id: PN }, ...value } }] }],
    }),
  });
}
const eventos = async (q = "") => (await dueno(`/api/audit?${q}`)).json?.events ?? [];

async function main() {
  console.log("== Setup ==");
  const cred = { email: process.env.E2E_EMAIL ?? "e2e@vocero.test", password: process.env.E2E_PASSWORD ?? "password-e2e-123" };
  let su = await dueno("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify(cred) });
  if (!su.res.ok) su = await dueno("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ ...cred, name: "Operador E2E" }) });
  ok("login del dueño", su.res.ok);
  await dueno("/api/settings/whatsapp", { method: "PUT", body: JSON.stringify({ wabaId: WABA, phoneNumberId: PN, token: "tok-aud" }) });

  const s = Date.now().toString(36);
  const colabCred = { name: `Shirli Prueba ${s}`, email: `colab.${s}@vocero.test`, password: "password-colab-123" };
  const alta = await dueno("/api/settings/team", { method: "POST", body: JSON.stringify(colabCred) });
  ok("el dueño da de alta a una colaboradora", alta.res.ok, `${alta.res.status} ${JSON.stringify(alta.json)}`);
  const lc = await colab("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email: colabCred.email, password: colabCred.password }) });
  ok("la colaboradora inicia sesión", lc.res.ok);

  const primera = await dueno("/api/audit");
  ok("el dueño ve la auditoría", primera.res.status === 200, String(primera.res.status));

  const LEAD = `57305${Date.now().toString().slice(-7)}`;
  const nombre = `Lead Auditado ${s}`;
  await webhook("messages", {
    contacts: [{ profile: { name: nombre }, wa_id: LEAD }],
    messages: [{ from: LEAD, id: `wamid.aud.${s}.a`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "quiero cotizar" } }],
  });
  await espera(1500);
  const board = (await dueno("/api/pipeline/board")).json;
  const lead = board?.leads?.find((l) => l.contact.name === nombre);
  ok("el lead entró al embudo", Boolean(lead));
  if (!lead) return fin();
  const perdido = board.stages.find((x) => x.kind === "lost");
  const abierta = board.stages.filter((x) => x.kind === "open").sort((a, b) => a.position - b.position)[1];
  const convId = lead.conversationId;

  console.log("\n== La colaboradora trabaja ==");
  const mover = await colab(`/api/pipeline/leads/${lead.id}`, { method: "PATCH", body: JSON.stringify({ stageId: perdido.id, lossReason: "otro" }) });
  ok("mueve el lead a Perdido", mover.res.ok, String(mover.res.status));
  await colab(`/api/conversations/${convId}`, { method: "PATCH", body: JSON.stringify({ markRead: true }) });
  const ia = await colab(`/api/conversations/${convId}`, { method: "PATCH", body: JSON.stringify({ aiEnabled: false }) });
  ok("apaga la IA", ia.res.ok);

  let ev = await eventos(`contactId=${lead.contact.id}`);
  const mov = ev.find((e) => e.action === "lead.etapa_cambiada" && e.actorLabel.startsWith(colabCred.name));
  ok("queda: la colaboradora movió de etapa", Boolean(mov), JSON.stringify(ev.map((e) => [e.action, e.actorLabel])));
  ok("con antes → después y motivo", mov?.before?.etapa && mov?.after?.etapa === perdido.name && mov?.reason === "otro", JSON.stringify(mov));
  ok("con el nombre del contacto", mov?.entityLabel === nombre, mov?.entityLabel);
  ok("hora del servidor (hace menos de 2 min)", mov && Math.abs(Date.now() - Date.parse(mov.occurredAt)) < 120_000, mov?.occurredAt);
  ok(
    "apagar la IA queda a su nombre",
    ev.some((e) => e.action === "conversacion.actualizada" && e.after?.aiEnabled === false && e.actorType === "usuario")
  );
  ok("marcar como leída NO llena la bitácora", !ev.some((e) => e.after && Object.keys(e.after).join() === "markRead"));
  ok("el lead nuevo lo registró el sistema", ev.some((e) => e.action === "lead.creado" && e.actorType === "sistema"));

  console.log("\n== Solo el dueño ==");
  ok("la colaboradora no ve la API (404)", (await colab("/api/audit")).res.status === 404);
  ok("ni la página (404)", (await colab("/settings/audit")).res.status === 404);
  const pagina = await dueno("/settings/audit");
  ok("el dueño sí abre la página", pagina.res.status === 200, String(pagina.res.status));

  console.log("\n== El agente ==");
  const re = await bot("/api/bot/reset", { conversationId: convId });
  ok("el agente reinicia la conversación", re.res.ok, String(re.res.status));
  if (abierta) {
    const st = await bot("/api/bot/stage", { conversationId: convId, stage: abierta.name });
    ok("el agente mueve de etapa", st.res.ok, `${st.res.status} ${JSON.stringify(st.json)}`);
  }
  const ho = await bot("/api/bot/handoff", { conversationId: convId, reason: "cliente pide humano" });
  ok("el agente escala", ho.res.ok);
  ev = await eventos(`contactId=${lead.contact.id}&actorType=agente`);
  ok("escalada a nombre del agente, con motivo", ev.some((e) => e.action === "conversacion.escalada" && e.reason === "cliente pide humano"), JSON.stringify(ev.map((e) => e.action)));
  if (abierta) ok("movimiento de etapa a nombre del agente", ev.some((e) => e.action === "lead.etapa_cambiada" && e.after?.etapa === abierta.name));
  ok("reinicio a nombre del agente", ev.some((e) => e.action === "conversacion.reiniciada"));

  console.log("\n== Desde la app del teléfono ==");
  await webhook("smb_message_echoes", {
    message_echoes: [{ from: "573000000000", to: LEAD, id: `wamid.aud.${s}.out`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "le escribo yo" } }],
  });
  await espera(1200);
  ev = await eventos(`contactId=${lead.contact.id}&actorType=whatsapp_app`);
  ok("queda como «app del teléfono» con el texto", ev.some((e) => e.action === "mensaje.enviado" && e.after?.texto === "le escribo yo"), JSON.stringify(ev));

  if (process.env.AGENDA) {
    console.log("\n== El asesor dicta una cita ==");
    const disp = await fetch(`${BASE}/api/bot/availability?conversationId=${convId}&limit=3`, { headers: { "x-api-key": BOT_KEY } }).then((r) => r.json());
    const slot = disp?.slots?.[0];
    if (slot) {
      const cita = await bot("/api/bot/bookings/operator", { waIdentity: `57306${Date.now().toString().slice(-7)}`, name: `Cliente Asesor ${s}`, startUtc: slot.startUtc }, { "x-actor": "asesor:573102041457" });
      ok("cita creada", cita.res.status === 201, String(cita.res.status));
      ev = await eventos("actorType=asesor&action=cita.");
      ok("a nombre del asesor (+57…)", ev.some((e) => e.actorLabel.includes("573102041457")), JSON.stringify(ev.map((e) => e.actorLabel)));
    }
  }

  console.log("\n== Sesiones ==");
  await cliente()("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email: colabCred.email, password: "contraseña-mala-123" }) });
  ev = await eventos("action=sesion.");
  ok("el intento fallido queda con el correo", ev.some((e) => e.action === "sesion.fallida" && e.entityLabel === colabCred.email));
  ok("el inicio bueno, a nombre de la persona", ev.some((e) => e.action === "sesion.iniciada" && e.actorLabel.startsWith(colabCred.name)));
  ok("nunca se guarda la contraseña", !JSON.stringify(ev).includes("contraseña-mala") && !JSON.stringify(ev).includes(colabCred.password));

  console.log("\n== Evidencia ==");
  const v = (await dueno("/api/audit?verify=1")).json;
  ok("la cadena verifica íntegra", v?.result?.ok === true, JSON.stringify(v));
  const csv = await dueno(`/api/audit?format=csv&contactId=${lead.contact.id}`);
  const texto = await csv.res.text();
  ok("el CSV sale con hora de Bogotá y hash", csv.res.ok && texto.includes("fecha_hora_bogota") && texto.includes("-05:00") && texto.includes(nombre), texto.slice(0, 200));
  ev = await eventos("action=auditoria.exportada");
  ok("exportar también queda registrado", ev.length > 0);

  if (process.env.DATABASE_URL) {
    const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
    try {
      let bloqueado = false;
      try {
        await sql`update audit_event set actor_label = 'otro' where contact_id = ${lead.contact.id}`;
      } catch (e) {
        bloqueado = String(e.message).includes("inmutable");
      }
      ok("la base rechaza EDITAR un registro", bloqueado);
      bloqueado = false;
      try {
        await sql`delete from audit_event where contact_id = ${lead.contact.id}`;
      } catch (e) {
        bloqueado = String(e.message).includes("inmutable");
      }
      ok("la base rechaza BORRAR un registro", bloqueado);
    } finally {
      await sql.end();
    }
  }
  fin();
}

function fin() {
  console.log(`\n${failures === 0 ? "TODO VERDE" : "CON FALLOS"} — ${checks - failures}/${checks} checks`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
