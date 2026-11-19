/**
 * Self-test E2E — un asesor dicta una cita para OTRO contacto
 * (POST /api/bot/bookings/operator).
 *
 * El cerebro (Nea) reconoce al asesor y llama aquí con el teléfono del
 * cliente: sin oferta previa, crea el contacto si no existe (con su lead y su
 * conversación, para la confirmación) y respeta el candado anti doble-booking.
 *
 * Uso: node --env-file=.env scripts/e2e-asesor-agenda.mjs
 * Requiere: app viva con WA_MOCK_ENABLED=true, AGENDA=true y BD migrada.
 */

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const BOT_KEY = process.env.BOT_API_KEY ?? "";
const PN = "PN-ASESOR-1";

let cookie = "";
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

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      "content-type": "application/json",
      origin: BASE,
      ...(cookie ? { cookie } : {}),
      ...(opts.headers ?? {}),
    },
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
  let json = null;
  try {
    json = await res.clone().json();
  } catch {}
  return { res, json };
}
const bot = (path, body, method = "POST") =>
  api(path, { method, body: body ? JSON.stringify(body) : undefined, headers: { "x-api-key": BOT_KEY } });

async function main() {
  console.log("== Setup ==");
  const cred = { email: "e2e@vocero.test", password: "password-e2e-123" };
  let su = await api("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ ...cred, name: "Operador E2E" }) });
  if (!su.res.ok) su = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify(cred) });
  ok("login del operador", su.res.ok);
  await api("/api/settings/whatsapp", {
    method: "PUT",
    body: JSON.stringify({ wabaId: "WABA-ASESOR", phoneNumberId: PN, token: "tok-asesor" }),
  });

  // Un lead que ya escribió: de su conversación salen los huecos libres.
  const sufijo = Date.now().toString().slice(-7);
  const EXISTENTE = `57300${sufijo}`;
  const NUEVO = `57301${sufijo}`;
  await api("/api/dev/wa-mock/inbound", {
    method: "POST",
    body: JSON.stringify({ phoneNumberId: PN, from: EXISTENTE, name: `Lead Asesor ${sufijo}`, text: "hola", waMessageId: `wamid.asesor.${sufijo}` }),
  });
  await new Promise((r) => setTimeout(r, 1200));
  const convs = (await api("/api/conversations")).json?.conversations ?? [];
  const conv = convs.find((c) => c.contact.name === `Lead Asesor ${sufijo}`);
  ok("conversación del lead existente", Boolean(conv));
  const disp = await api(`/api/bot/availability?conversationId=${conv?.id}&limit=6`, { headers: { "x-api-key": BOT_KEY } });
  const slots = disp.json?.slots ?? [];
  ok("hay huecos libres en la agenda", slots.length >= 2, JSON.stringify(disp.json).slice(0, 200));
  if (slots.length < 2) return fin();

  console.log("\n== Número que no existe: se crea y se agenda ==");
  const a = await bot("/api/bot/bookings/operator", { waIdentity: NUEVO, name: "Ferretería Prueba", startUtc: slots[0].startUtc });
  ok("201 con la cita", a.res.status === 201 && Boolean(a.json?.bookingId), `${a.res.status} ${JSON.stringify(a.json)}`);
  ok("avisa que el contacto es nuevo", a.json?.contactIsNew === true);
  ok("devuelve su conversación (para la confirmación)", typeof a.json?.conversationId === "string");
  ok("el contacto queda con el nombre dictado", a.json?.contactName === "Ferretería Prueba", a.json?.contactName);
  const desde = new Date(Date.parse(slots[0].startUtc) - 60_000).toISOString();
  const hasta = new Date(Date.parse(slots[0].startUtc) + 60_000).toISOString();
  const citas = (await api(`/api/bot/bookings?from=${desde}&to=${hasta}`, { headers: { "x-api-key": BOT_KEY } })).json?.bookings ?? [];
  ok("la cita figura entre las agendadas", citas.some((c) => c.id === a.json?.bookingId), JSON.stringify(citas));
  const leads = (await api("/api/pipeline/board")).json;
  const texto = JSON.stringify(leads ?? {});
  ok("el contacto nuevo aparece en el Pipeline", texto.includes("Ferretería Prueba"));

  console.log("\n== Mismo horario para otro: candado anti doble-booking ==");
  const b = await bot("/api/bot/bookings/operator", { waIdentity: EXISTENTE, startUtc: slots[0].startUtc });
  ok("409 slot_taken", b.res.status === 409 && b.json?.error?.code === "slot_taken", `${b.res.status} ${JSON.stringify(b.json)}`);
  ok("con horarios libres para proponer", (b.json?.slots ?? []).length > 0);

  console.log("\n== Contacto que ya existía ==");
  const c = await bot("/api/bot/bookings/operator", { waIdentity: EXISTENTE, startUtc: slots[1].startUtc });
  ok("201 sin crear otro contacto", c.res.status === 201 && c.json?.contactIsNew === false, `${c.res.status} ${JSON.stringify(c.json)}`);
  ok("usa su conversación de siempre", c.json?.conversationId === conv?.id);

  console.log("\n== Caminos infelices ==");
  const malo = await bot("/api/bot/bookings/operator", { waIdentity: "320-abc", startUtc: slots[1].startUtc });
  ok("teléfono inválido: 422", malo.res.status === 422, String(malo.res.status));
  const fuera = await bot("/api/bot/bookings/operator", { waIdentity: NUEVO, startUtc: "2020-01-01T15:00:00Z" });
  ok("hora pasada: 409 sin cita", fuera.res.status === 409, String(fuera.res.status));
  const sinLlave = await api("/api/bot/bookings/operator", { method: "POST", body: JSON.stringify({ waIdentity: NUEVO, startUtc: slots[1].startUtc }) });
  ok("sin la llave del cerebro: 401", sinLlave.res.status === 401, String(sinLlave.res.status));

  const INTERNO = (process.env.CONTACTOS_INTERNOS ?? "").split(",")[0]?.replace(/\D/g, "");
  if (INTERNO) {
    console.log("\n== Contacto interno (CONTACTOS_INTERNOS): sin lead ==");
    const nombre = `Asesor Interno ${sufijo}`;
    await api("/api/dev/wa-mock/inbound", {
      method: "POST",
      body: JSON.stringify({ phoneNumberId: PN, from: INTERNO, name: nombre, text: "hola", waMessageId: `wamid.interno.${sufijo}` }),
    });
    await new Promise((r) => setTimeout(r, 1200));
    const lista = (await api("/api/conversations")).json?.conversations ?? [];
    ok("su mensaje entra a la bandeja", lista.some((c) => JSON.stringify(c.contact).includes(INTERNO)));
    const tablero = JSON.stringify((await api("/api/pipeline/board")).json ?? {});
    ok("no aparece en el Pipeline", !tablero.includes(INTERNO) && !tablero.includes(nombre));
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
