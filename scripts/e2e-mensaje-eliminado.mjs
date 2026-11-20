/**
 * Self-test E2E — un mensaje borrado en WhatsApp se ve «eliminado» en el CRM.
 *
 * Meta manda `type: "revoke"` con el wamid del original cuando su remitente lo
 * borra (solo coexistencia). Entrante del lead y echo de la app del negocio.
 *
 * Uso: node --env-file=.env scripts/e2e-mensaje-eliminado.mjs
 * Requiere: app viva con WA_MOCK_ENABLED=true y BD migrada.
 */

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const VERIFY = process.env.META_WEBHOOK_VERIFY_TOKEN ?? "";
const PN = "PN-REVOKE-1";
const WABA = "WABA-REVOKE";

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
    headers: { "content-type": "application/json", origin: BASE, ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) },
  });
  const sc = res.headers.getSetCookie?.() ?? [];
  if (sc.length) cookie = sc.map((c) => c.split(";")[0]).join("; ");
  let json = null;
  try {
    json = await res.clone().json();
  } catch {}
  return { res, json };
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function main() {
  console.log("== Setup ==");
  const cred = { email: process.env.E2E_EMAIL ?? "e2e@vocero.test", password: process.env.E2E_PASSWORD ?? "password-e2e-123" };
  let su = await api("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ ...cred, name: "Operador E2E" }) });
  if (!su.res.ok) su = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify(cred) });
  ok("login del operador", su.res.ok);
  await api("/api/settings/whatsapp", { method: "PUT", body: JSON.stringify({ wabaId: WABA, phoneNumberId: PN, token: "tok-revoke" }) });

  const s = Date.now().toString(36);
  const LEAD = `57302${Date.now().toString().slice(-7)}`;
  const ts = () => String(Math.floor(Date.now() / 1000));
  const r1 = await webhook("messages", {
    contacts: [{ profile: { name: `Lead Borra ${s}` }, wa_id: LEAD }],
    messages: [
      { from: LEAD, id: `wamid.rv.${s}.a`, timestamp: ts(), type: "text", text: { body: "me equivoqué de chat" } },
      { from: LEAD, id: `wamid.rv.${s}.b`, timestamp: ts(), type: "text", text: { body: "hola, quiero cotizar" } },
    ],
  });
  ok("entran dos mensajes del lead", r1.ok, String(r1.status));
  await espera(1200);
  const conv = ((await api("/api/conversations")).json?.conversations ?? []).find((c) => c.contact.name === `Lead Borra ${s}`);
  ok("conversación creada", Boolean(conv));

  console.log("\n== El lead borra su primer mensaje ==");
  const r2 = await webhook("messages", {
    contacts: [{ profile: { name: `Lead Borra ${s}` }, wa_id: LEAD }],
    messages: [{ from: LEAD, id: `wamid.rv.${s}.rev`, timestamp: ts(), type: "revoke", revoke: { original_message_id: `wamid.rv.${s}.a` } }],
  });
  ok("el webhook del revoke responde 200", r2.ok, String(r2.status));
  await espera(1200);
  const hilo = (await api(`/api/conversations/${conv?.id}/messages`)).json?.messages ?? [];
  const borrado = hilo.find((m) => m.text === "me equivoqué de chat");
  const vivo = hilo.find((m) => m.text === "hola, quiero cotizar");
  ok("el mensaje borrado queda marcado", Boolean(borrado?.deletedAt), JSON.stringify(borrado));
  ok("el otro mensaje sigue normal", vivo && !vivo.deletedAt);
  ok("el revoke no crea un mensaje vacío", hilo.length === 2, String(hilo.length));

  console.log("\n== El negocio borra desde la app (echo) ==");
  const r3 = await webhook("smb_message_echoes", {
    message_echoes: [{ from: "573000000000", to: LEAD, id: `wamid.rv.${s}.out`, timestamp: ts(), type: "text", text: { body: "precio especial: 5.000" } }],
  });
  ok("entra el mensaje enviado desde la app", r3.ok);
  await espera(1200);
  await webhook("smb_message_echoes", {
    message_echoes: [{ from: "573000000000", to: LEAD, id: `wamid.rv.${s}.outrev`, timestamp: ts(), type: "revoke", revoke: { original_message_id: `wamid.rv.${s}.out` } }],
  });
  await espera(1200);
  const hilo2 = (await api(`/api/conversations/${conv?.id}/messages`)).json?.messages ?? [];
  const salida = hilo2.find((m) => m.text === "precio especial: 5.000");
  ok("el mensaje del negocio también queda marcado", Boolean(salida?.deletedAt), JSON.stringify(salida));

  const lista = (await api("/api/conversations")).json?.conversations ?? [];
  const fila = lista.find((c) => c.id === conv?.id);
  ok("la vista previa de la Bandeja dice «Mensaje eliminado»", (fila?.lastMessagePreview ?? JSON.stringify(fila)).includes("Mensaje eliminado"), JSON.stringify(fila).slice(0, 300));

  const r4 = await webhook("messages", {
    contacts: [{ profile: { name: `Lead Borra ${s}` }, wa_id: LEAD }],
    messages: [{ from: LEAD, id: `wamid.rv.${s}.rev2`, timestamp: ts(), type: "revoke", revoke: { original_message_id: "wamid.que.no.existe" } }],
  });
  ok("un revoke de un mensaje desconocido no rompe nada", r4.ok, String(r4.status));

  console.log(`\n${failures === 0 ? "TODO VERDE" : "CON FALLOS"} — ${checks - failures}/${checks} checks`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
