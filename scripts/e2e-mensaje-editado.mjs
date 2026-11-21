/**
 * Self-test E2E — un mensaje editado en WhatsApp se actualiza en el CRM.
 *
 * Meta manda `type: "edit"` con el wamid del original y el contenido nuevo
 * (solo coexistencia, hasta 15 min). Texto del lead, pie de un adjunto y echo
 * de la app del negocio.
 *
 * Uso: node --env-file=.env scripts/e2e-mensaje-editado.mjs
 * Requiere: app viva con WA_MOCK_ENABLED=true y BD migrada.
 */

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const VERIFY = process.env.META_WEBHOOK_VERIFY_TOKEN ?? "";
const PN = "PN-EDIT-1";
const WABA = "WABA-EDIT";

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
  let su = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify(cred) });
  if (!su.res.ok) su = await api("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ ...cred, name: "Operador E2E" }) });
  ok("login del operador", su.res.ok);
  await api("/api/settings/whatsapp", { method: "PUT", body: JSON.stringify({ wabaId: WABA, phoneNumberId: PN, token: "tok-edit" }) });

  const s = Date.now().toString(36);
  const LEAD = `57304${Date.now().toString().slice(-7)}`;
  const ts = () => String(Math.floor(Date.now() / 1000));
  const contacts = [{ profile: { name: `Lead Edita ${s}` }, wa_id: LEAD }];
  await webhook("messages", {
    contacts,
    messages: [
      { from: LEAD, id: `wamid.ed.${s}.a`, timestamp: ts(), type: "text", text: { body: "envío a Turbaco" } },
      { from: LEAD, id: `wamid.ed.${s}.b`, timestamp: ts(), type: "text", text: { body: "son 3 cajas" } },
    ],
  });
  await espera(1200);
  const conv = ((await api("/api/conversations")).json?.conversations ?? []).find((c) => c.contact.name === `Lead Edita ${s}`);
  ok("conversación creada", Boolean(conv));

  console.log("\n== El lead edita su primer mensaje ==");
  const r = await webhook("messages", {
    contacts,
    messages: [{ from: LEAD, id: `wamid.ed.${s}.ed`, timestamp: ts(), type: "edit", edit: { original_message_id: `wamid.ed.${s}.a`, message: { type: "text", text: { body: "envío a Arjona" } } } }],
  });
  ok("el webhook del edit responde 200", r.ok, String(r.status));
  await espera(1200);
  const hilo = (await api(`/api/conversations/${conv?.id}/messages`)).json?.messages ?? [];
  const editado = hilo.find((m) => m.text === "envío a Arjona");
  ok("el mensaje tiene el texto nuevo", Boolean(editado), JSON.stringify(hilo.map((m) => m.text)));
  ok("y queda marcado como editado", Boolean(editado?.editedAt));
  ok("el texto viejo ya no está", !hilo.some((m) => m.text === "envío a Turbaco"));
  ok("el edit no crea un mensaje nuevo", hilo.length === 2, String(hilo.length));
  ok("el otro mensaje no se toca", hilo.some((m) => m.text === "son 3 cajas" && !m.editedAt));

  console.log("\n== El negocio edita desde la app (echo) ==");
  await webhook("smb_message_echoes", {
    message_echoes: [{ from: "573000000000", to: LEAD, id: `wamid.ed.${s}.out`, timestamp: ts(), type: "text", text: { body: "la tarifa es 8.000" } }],
  });
  await espera(1200);
  await webhook("smb_message_echoes", {
    message_echoes: [{ from: "573000000000", to: LEAD, id: `wamid.ed.${s}.outed`, timestamp: ts(), type: "edit", edit: { original_message_id: `wamid.ed.${s}.out`, message: { type: "text", text: { body: "la tarifa es 9.500" } } } }],
  });
  await espera(1200);
  const hilo2 = (await api(`/api/conversations/${conv?.id}/messages`)).json?.messages ?? [];
  const salida = hilo2.find((m) => m.direction === "out");
  ok("el mensaje del negocio también se actualiza", salida?.text === "la tarifa es 9.500" && Boolean(salida?.editedAt), JSON.stringify(salida));

  const fila = ((await api("/api/conversations")).json?.conversations ?? []).find((c) => c.id === conv?.id);
  ok("la vista previa de la Bandeja muestra el texto nuevo", JSON.stringify(fila).includes("9.500"), JSON.stringify(fila).slice(0, 200));

  console.log("\n== Caminos infelices ==");
  const r2 = await webhook("messages", {
    contacts,
    messages: [{ from: LEAD, id: `wamid.ed.${s}.ed2`, timestamp: ts(), type: "edit", edit: { original_message_id: "wamid.que.no.existe", message: { type: "text", text: { body: "x" } } } }],
  });
  ok("un edit de un mensaje desconocido no rompe nada", r2.ok, String(r2.status));
  const r3 = await webhook("messages", {
    contacts,
    messages: [{ from: LEAD, id: `wamid.ed.${s}.ed3`, timestamp: ts(), type: "edit", edit: { original_message_id: `wamid.ed.${s}.b` } }],
  });
  await espera(800);
  const hilo3 = (await api(`/api/conversations/${conv?.id}/messages`)).json?.messages ?? [];
  ok("un edit sin contenido no borra el texto", r3.ok && hilo3.some((m) => m.text === "son 3 cajas"));

  console.log(`\n${failures === 0 ? "TODO VERDE" : "CON FALLOS"} — ${checks - failures}/${checks} checks`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
