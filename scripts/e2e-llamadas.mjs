/**
 * Self-test E2E de comportamiento — 903, llamadas de WhatsApp desde el CRM.
 *
 * En un navegador de verdad (micrófono falso de Chromium): el asesor abre el
 * chat, pulsa «Llamar», el CRM le pasa la oferta a Meta (wa-mock), Meta timbra,
 * contesta y el asesor cuelga; la llamada queda en el chat. Por API recorre los
 * caminos infelices: rechazo, sin permiso (138006), cliente sin teléfono (BSUID),
 * llamada entrante (se rechaza y queda aviso) y mensaje al número de llamadas
 * (respuesta fija con el enlace al principal).
 *
 * Uso: node --env-file=<e2e.env> scripts/e2e-llamadas.mjs
 * Requiere la app con WA_MOCK_ENABLED=true, META_GRAPH_BASE_URL → wa-mock,
 * LLAMADAS=on y LLAMADAS_PHONE_NUMBER_ID.
 */
import { chromium } from "playwright";
import { existsSync, mkdirSync } from "node:fs";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const PN = "PN-LLAMADAS-MAIN";
const PN_CALLS = process.env.LLAMADAS_PHONE_NUMBER_ID ?? "PN-LLAMADAS-E2E";
const SALIDA = process.env.CAPTURAS_DIR ?? "scratch/llamadas";
const RUN = Date.now().toString(36).slice(-5);
const DIG = String(Date.now()).slice(-6);

let failures = 0;
const ok = (name, cond, extra = "") => {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    failures++;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"];
let browser;
try {
  browser = await chromium.launch({ args });
} catch {
  const exe = [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
  ].find((p) => existsSync(p));
  browser = await chromium.launch({ args, ...(exe ? { executablePath: exe } : {}) });
}
mkdirSync(SALIDA, { recursive: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["microphone"] });
await ctx.route("**/api/events*", (route) => route.abort());
ctx.setDefaultNavigationTimeout(120000);
ctx.setDefaultTimeout(30000);
const req = ctx.request;

const outbox = async () => (await (await req.get(`${BASE}/api/dev/wa-mock/outbox`)).json()).outbox ?? [];
const evento = (data) => req.post(`${BASE}/api/dev/wa-mock/call-event`, { data: { phoneNumberId: PN_CALLS, ...data } });
let n = 0;
const entra = async (datos, pn = PN) => {
  const r = await req.post(`${BASE}/api/dev/wa-mock/inbound`, {
    data: { phoneNumberId: pn, waMessageId: `wamid.903.${RUN}.${++n}`, ...datos },
  });
  if (!r.ok()) throw new Error(`inbound respondió ${r.status()}`);
};
const conversacion = async (nombre) => {
  for (let i = 0; i < 40; i++) {
    const lista = await (await req.get(`${BASE}/api/conversations`)).json();
    const c = lista.conversations?.find((x) => x.contact.name === nombre);
    if (c) return c;
    await sleep(300);
  }
  throw new Error(`no apareció la conversación de ${nombre}`);
};
const esperar = async (fn, ms = 10000) => {
  for (let t = 0; t < ms; t += 250) {
    const v = await fn();
    if (v) return v;
    await sleep(250);
  }
  return null;
};
const llamadaPorApi = (conversationId) =>
  req.post(`${BASE}/api/calls`, {
    data: { conversationId, sdp: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n" },
  });
const mensajes = async (id) => (await (await req.get(`${BASE}/api/conversations/${id}/messages`)).json()).messages ?? [];

let page = null;
try {
  console.log("== Setup ==");
  let r = await req.post(`${BASE}/api/auth/sign-up/email`, {
    headers: { origin: BASE },
    data: { email: "e2e@vocero.test", password: "password-e2e-123", name: "Operador E2E" },
  });
  if (!r.ok())
    r = await req.post(`${BASE}/api/auth/sign-in/email`, {
      headers: { origin: BASE },
      data: { email: "e2e@vocero.test", password: "password-e2e-123" },
    });
  ok("login", r.ok());
  await req.put(`${BASE}/api/settings/whatsapp`, { data: { wabaId: "WABA-LLAMADAS", phoneNumberId: PN, token: "tok-llamadas" } });

  const ANA = `Ana Llamada ${RUN}`;
  const TEL = `57300${DIG}1`;
  await entra({ from: TEL, name: ANA, text: "Hola, ¿me pueden llamar?" });
  const conv = await conversacion(ANA);

  console.log("== Llamada desde el navegador ==");
  await req.get(`${BASE}/inbox`, { timeout: 180000 });
  page = await ctx.newPage();
  await page.goto(`${BASE}/inbox`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button").filter({ hasText: ANA }).first().click();
  const antes = (await outbox()).length;
  await page.getByRole("button", { name: `Llamar a ${ANA} por WhatsApp` }).click();
  const bar = page.getByTestId("call-bar");
  await bar.waitFor();
  const connect = await esperar(async () =>
    (await outbox()).slice(antes).find((m) => m.type === "call:connect" && m.phoneNumberId === PN_CALLS)
  );
  ok("el CRM manda la oferta a Meta desde el número de llamadas", !!connect);
  ok("llama al teléfono del cliente", connect?.body?.to === TEL, JSON.stringify(connect?.body?.to));
  ok("la oferta es de audio WebRTC", String(connect?.body?.session?.sdp ?? "").includes("m=audio"));
  const wacid = connect?.waMessageId;
  await evento({ waCallId: wacid, event: "ringing" });
  ok("la barra dice «Timbrando…»", !!(await esperar(async () => (await bar.getAttribute("data-phase")) === "ringing")));
  await evento({ waCallId: wacid, event: "connect", sdp: "v=0 mock-answer" });
  await evento({ waCallId: wacid, event: "accepted" });
  ok("al contestar queda «En llamada»", !!(await esperar(async () => (await bar.getAttribute("data-phase")) === "accepted")));
  await page.getByRole("button", { name: "Silenciar micrófono" }).click();
  ok("silenciar cambia el botón", await page.getByRole("button", { name: "Activar micrófono" }).isVisible());
  await page.screenshot({ path: `${SALIDA}/en-llamada.png` });
  await sleep(1200);
  await page.getByRole("button", { name: "Colgar" }).click();
  const term = await esperar(async () => (await outbox()).find((m) => m.type === "call:terminate" && m.waMessageId === wacid));
  ok("colgar le avisa a Meta", !!term);
  ok("la barra dice «Llamada terminada»", !!(await esperar(async () => (await bar.getAttribute("data-phase")) === "ended")));
  const registro = await esperar(async () => (await mensajes(conv.id)).find((m) => m.type === "call"));
  ok("la llamada queda en el chat con su duración", /Llamada de WhatsApp · \d+ s/.test(registro?.text ?? ""), registro?.text);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button").filter({ hasText: ANA }).first().click();
  // Dos apariciones (vista previa + hilo); con 904 la vista previa ya es el resumen.
  const veces = process.env.LLAMADAS_GRABACION ? 1 : 2;
  const enHilo = await esperar(async () => (await page.getByText(/Llamada de WhatsApp · \d+ s/).count()) >= veces, 15000);
  ok("el renglón se ve en el hilo", !!enHilo);
  await page.screenshot({ path: `${SALIDA}/registro-en-chat.png` });

  if (process.env.LLAMADAS_GRABACION) {
    console.log("== 904: grabación, transcripción y resumen ==");
    const resumen = await esperar(async () => (await mensajes(conv.id)).find((m) => m.type === "call_summary"), 30000);
    ok("al colgar, el resumen de la llamada queda en el chat", /^Resumen de la llamada\n/.test(resumen?.text ?? ""), resumen?.text);
    ok("el resumen trae el próximo paso", /Próximo paso: Enviarle la tarifa hoy/.test(resumen?.text ?? ""));
    const tr = resumen ? await (await req.get(`${BASE}/api/calls/transcript/${resumen.id}`)).json() : {};
    ok("la transcripción está disponible", /40 cajas/.test(tr.transcript ?? ""), JSON.stringify(tr).slice(0, 200));
    ok("el dueño tiene el audio", !!tr.audioUrl);
    const audio = tr.audioUrl ? await req.get(`${BASE}${tr.audioUrl}`) : null;
    ok("el audio se descarga como audio", !!audio?.ok() && /^audio\//.test(audio.headers()["content-type"] ?? ""));
    const subir = (id, texto) =>
      req.post(`${BASE}/api/calls/${id}/recording`, {
        multipart: { file: { name: "llamada.webm", mimeType: "audio/webm", buffer: Buffer.from(texto) } },
      });
    ok("una segunda subida a la misma llamada se rechaza (409)", (await subir(tr.callId, "otra")).status() === 409);

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button").filter({ hasText: ANA }).first().click();
    await page.getByTestId("call-summary").first().getByRole("button", { name: "Ver transcripción" }).click();
    ok("«Ver transcripción» la muestra en el hilo", !!(await esperar(async () => /40 cajas/.test((await page.getByTestId("call-transcript").first().textContent()) ?? ""))));
    await page.screenshot({ path: `${SALIDA}/resumen-llamada.png` });

    // Camino infeliz: el proveedor no transcribe → aviso en el chat, el audio queda.
    let r2 = await llamadaPorApi(conv.id);
    const cf = await r2.json();
    const cx = await esperar(async () => (await outbox()).find((m) => m.type === "call:connect" && m.body?.biz_opaque_callback_data === cf.id));
    ok("sin contestar no se acepta grabación (422)", (await subir(cf.id, "x")).status() === 422);
    await evento({ waCallId: cx?.waMessageId ?? "x", event: "accepted" });
    await esperar(async () => (await (await req.get(`${BASE}/api/calls/${cf.id}`)).json()).status === "accepted");
    await req.post(`${BASE}/api/calls/${cf.id}/terminate`);
    ok("la grabación se recibe (202)", (await subir(cf.id, "FALLA")).status() === 202);
    const aviso = await esperar(async () => (await mensajes(conv.id)).find((m) => m.type === "call_summary" && /No se pudo transcribir/.test(m.text)), 30000);
    ok("si el proveedor falla, queda el aviso en el chat sin colgarse", !!aviso);
  }

  console.log("== Caminos infelices ==");
  let res = await llamadaPorApi(conv.id);
  let call = await res.json();
  let c2 = await esperar(async () => (await outbox()).find((m) => m.type === "call:connect" && m.body?.biz_opaque_callback_data === call.id));
  await evento({ waCallId: c2?.waMessageId ?? "x", event: "rejected" });
  call = await esperar(async () => {
    const d = await (await req.get(`${BASE}/api/calls/${call.id}`)).json();
    return d.status === "ended" ? d : null;
  });
  ok("si el cliente rechaza, queda «rechazada»", call?.outcome === "rejected", JSON.stringify(call));

  const SIN = `Beto Sinpermiso ${RUN}`;
  await entra({ from: `57301${DIG.slice(0, 2)}0006`, name: SIN, text: "hola" });
  const convSin = await conversacion(SIN);
  res = await llamadaPorApi(convSin.id);
  const err = await res.json();
  ok("sin permiso (138006) responde un error claro", res.status() === 502 && /no ha autorizado/.test(err.error?.message ?? ""), JSON.stringify(err));
  ok("y la llamada fallida queda en el chat", !!(await esperar(async () => (await mensajes(convSin.id)).find((m) => m.type === "call" && /fallida/.test(m.text)))));

  const BS = `Caro Bsuid ${RUN}`;
  await entra({ fromUserId: `CO.${RUN}${DIG}`, name: BS, text: "sin número" });
  const convBs = await conversacion(BS);
  res = await llamadaPorApi(convBs.id);
  call = await res.json();
  const c3 = await esperar(async () => (await outbox()).find((m) => m.type === "call:connect" && m.body?.biz_opaque_callback_data === call.id));
  ok("sin teléfono llama por BSUID (recipient, sin to)", res.ok() && c3?.body?.recipient === `CO.${RUN}${DIG}` && !c3?.body?.to, JSON.stringify(c3?.body));
  await req.post(`${BASE}/api/calls/${call.id}/terminate`);

  const antesIn = (await outbox()).length;
  await evento({ waCallId: `wacid.in.${RUN}`, event: "inbound", from: TEL });
  ok("una llamada entrante se rechaza", !!(await esperar(async () => (await outbox()).slice(antesIn).find((m) => m.type === "call:reject"))));

  const antesMsg = (await outbox()).length;
  await entra({ from: TEL, name: ANA, text: "¿Quién me llamó?" }, PN_CALLS);
  const auto = await esperar(async () =>
    (await outbox()).slice(antesMsg).find((m) => m.phoneNumberId === PN_CALLS && m.type === "text")
  );
  ok("escribir al número de llamadas recibe el enlace al principal", /solo hace llamadas/.test(auto?.body?.text?.body ?? ""), JSON.stringify(auto?.body));
  await entra({ from: TEL, name: ANA, text: "¿hola?" }, PN_CALLS);
  await sleep(1500);
  const autos = (await outbox()).slice(antesMsg).filter((m) => m.phoneNumberId === PN_CALLS && m.type === "text");
  ok("la respuesta fija no se repite en 12 h", autos.length === 1, String(autos.length));

  ok("el resto del CRM no cambió: el webhook del número principal sigue igual", (await mensajes(conv.id)).some((m) => m.text === "Hola, ¿me pueden llamar?"));
} catch (e) {
  failures++;
  console.log(`  ✗ excepción: ${e instanceof Error ? e.message : e}`);
  if (page) await page.screenshot({ path: `${SALIDA}/error.png` }).catch(() => {});
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} fallo(s)` : "\nTodo verde");
process.exit(failures ? 1 : 0);
