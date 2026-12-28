/**
 * Self-test E2E — origen «Correo» (spec 906). Entra por el webhook real
 * (wa-mock) y compara la ficha del contacto y Resultados.
 *
 * Uso: node --env-file=.env scripts/e2e-origen-correo.mjs
 * Requiere: app viva con WA_MOCK_ENABLED=true y la BD migrada.
 */
const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const PN = "PN-CORREO-1";
const RUN = String(Date.now()).slice(-7);
let cookie = "";
let failures = 0;

function ok(name, cond, extra = "") {
  if (!cond) failures++;
  console.log(`  ${cond ? "OK  " : "FAIL"} ${name}${cond || !extra ? "" : ` — ${extra}`}`);
}

async function api(path, method = "GET", body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", origin: BASE, ...(cookie ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  return { res, json: await res.json().catch(() => null) };
}

const nombre = (n) => `Correo ${RUN} ${n}`;
const entra = (n, text, id, extra = {}) =>
  api("/api/dev/wa-mock/inbound", "POST", {
    phoneNumberId: PN,
    from: `57300${RUN}${n}`,
    name: nombre(n),
    text,
    waMessageId: `wamid.e2e.906.${RUN}.${n}.${id}`,
    ...extra,
  });

async function ficha(n, listo) {
  for (let i = 0; i < 40; i++) {
    const c = (await api("/api/contacts")).json?.contacts?.find((x) => x.name === nombre(n));
    const d = c && (await api(`/api/contacts/${c.id}`)).json;
    if (d && listo(d)) return d;
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}

const cred = { email: "e2e@vocero.test", password: "password-e2e-123" };
let login = await api("/api/auth/sign-up/email", "POST", { ...cred, name: "Operador E2E" });
if (!login.res.ok) login = await api("/api/auth/sign-in/email", "POST", cred);
ok("sesión", login.res.ok, JSON.stringify(login.json));
const wa = await api("/api/settings/whatsapp", "PUT", {
  wabaId: "WABA-CORREO",
  phoneNumberId: PN,
  token: "tok-correo",
});
ok("conexión WhatsApp", wa.res.ok, JSON.stringify(wa.json));

const campanas = async () => (await api("/api/analytics/ads")).json;
const de = (f, c) =>
  f.campaigns.find((x) => x.campaign === c) ?? { conversations: 0, leads: 0, won: 0 };
const antes = await campanas();

const BOGOTA = "Hola Logincargo, vi su correo desde Bogotá y quiero cotizar entregas en Bolívar";
await entra(1, BOGOTA, "a");
await entra(1, BOGOTA, "a"); // reintento de Meta
await entra(1, BOGOTA, "b"); // vuelve a tocar el botón
// Dos mensajes seguidos se procesan a la vez: manda la hora, no quién se guarda antes.
const ahora = Math.floor(Date.now() / 1000);
await entra(2, "Hola, buen día", "a", { timestamp: ahora - 10 });
await entra(2, "Hola, vi su correo (Ref: CTG-01) y quiero cotizar", "b", { timestamp: ahora });
// Y al revés: Meta entrega primero el segundo mensaje de quien llegó por el correo.
await entra(5, "¿Siguen ahí?", "b", { timestamp: ahora });
await entra(5, "Hola, vi su correo (Ref: CTG-02) y quiero cotizar", "a", { timestamp: ahora - 10 });
await entra(3, "Hola, Ref: GUI-22 ¿dónde va mi pedido?", "a");
await entra(4, BOGOTA, "a", {
  referral: { source_id: `906${RUN}`, source_type: "ad", source_url: "https://fb.me/x" },
});

const con = (d) => d.emailCampaigns.length > 0;
const f1 = await ficha(1, con);
ok("quien llega por el correo queda con origen Correo, deducido",
  f1?.contact.source.value === "correo" && f1.contact.source.source === "deducida",
  JSON.stringify(f1?.contact.source));
ok("y con su campaña una sola vez", f1?.emailCampaigns.join() === "Bogotá", f1?.emailCampaigns.join());
const f2 = await ficha(2, con);
ok("quien ya había escrito no cambia de origen, pero conserva la campaña",
  f2?.contact.source.value === "desconocida" && f2.emailCampaigns.join() === "CTG-01",
  JSON.stringify(f2 && [f2.contact.source, f2.emailCampaigns]));
const f5 = await ficha(5, con);
ok("entregados al revés, sigue siendo quien llegó por el correo",
  f5?.contact.source.value === "correo" && f5.emailCampaigns.join() === "CTG-02",
  JSON.stringify(f5 && [f5.contact.source, f5.emailCampaigns]));
const f3 = await ficha(3, () => true);
ok("una referencia de guía no es una campaña", f3?.emailCampaigns.length === 0);
const f4 = await ficha(4, con);
ok("el anuncio que confirma Meta manda", f4?.contact.source.value === "anuncio");

const etapas = (await api("/api/pipeline/stages")).json?.stages ?? [];
const gano = await api(`/api/pipeline/leads/${f1?.lead?.id}`, "PATCH", {
  stageId: etapas.find((s) => s.kind === "won")?.id,
  position: 0,
});
ok("la venta se registra", gano.res.ok, JSON.stringify(gano.json));

const f = await campanas();
const dif = (c) =>
  ["conversations", "leads", "won"].map((k) => de(f, c)[k] - de(antes, c)[k]).join();
ok("Bogotá: 2 conversaciones, 2 prospectos, 1 venta", dif("Bogotá") === "2,2,1", dif("Bogotá"));
ok("CTG-01: 1 conversación, 0 prospectos", dif("CTG-01") === "1,0,0", dif("CTG-01"));
ok("CTG-02: 1 conversación, 1 prospecto", dif("CTG-02") === "1,1,0", dif("CTG-02"));
const correo = (x) => x.sources.find((s) => s.value === "correo")?.conversations ?? 0;
ok("«Por origen» suma dos a Correo, igual que las fichas", correo(f) - correo(antes) === 2);

const id3 = f3?.contact.id;
const mano = await api(`/api/contacts/${id3}`, "PATCH", { source: "correo" });
ok("se puede poner a mano",
  mano.json?.contact?.source?.value === "correo" && mano.json.contact.source.source === "capturada");
const quita = await api(`/api/contacts/${id3}`, "PATCH", { source: null });
ok("y devolver al automático", quita.json?.contact?.source?.value === "desconocida");
const malo = await api(`/api/contacts/${id3}`, "PATCH", { source: "facebook" });
ok("un origen inventado se rechaza", malo.res.status >= 400 && malo.res.status < 500, String(malo.res.status));

console.log(failures ? `\n${failures} FALLAS` : "\nTodo OK");
process.exit(failures ? 1 : 0);
