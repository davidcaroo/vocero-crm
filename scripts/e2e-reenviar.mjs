/**
 * Self-test E2E — reenviar un mensaje a otra conversación (059, solo reenviar).
 *
 * Uso: node --env-file=.env scripts/e2e-reenviar.mjs
 * Requiere: app viva con WA_MOCK_ENABLED=true, BD migrada y Playwright.
 */
import { chromium } from "playwright";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const EMAIL = process.env.E2E_EMAIL ?? "e2e@vocero.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "password-e2e-123";
const PN = "PN-REENVIO-1";
const S = Date.now().toString(36);

let failures = 0;
let checks = 0;
function ok(name, cond, extra = "") {
  checks++;
  if (cond) console.log(`  OK  ${name}`);
  else {
    failures++;
    console.log(`  FALLA  ${name}${extra ? ` — ${extra}` : ""}`);
  }
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const api = (p, init = {}) => ctx.request.fetch(`${BASE}${p}`, { ...init, headers: { origin: BASE, ...(init.headers ?? {}) } });

try {
  console.log("== Preparación ==");
  let r = await api("/api/auth/sign-up/email", { method: "POST", data: { name: "Operador", email: EMAIL, password: PASSWORD } });
  if (!r.ok()) r = await api("/api/auth/sign-in/email", { method: "POST", data: { email: EMAIL, password: PASSWORD } });
  ok("login", r.ok());
  await api("/api/settings/whatsapp", { method: "PUT", data: { wabaId: "WABA-REENVIO", phoneNumberId: PN, token: "tok-reenvio" } });
  const A = `Origen ${S}`;
  const B = `Destino ${S}`;
  const telA = `5730058${Date.now().toString().slice(-4)}`;
  const msgsOrigenTel = () => telA;
  await api("/api/dev/wa-mock/inbound", { method: "POST", data: { phoneNumberId: PN, from: telA, name: A, text: `tarifa a Turbaco ${S}`, waMessageId: `wamid.fw.${S}.a` } });
  await api("/api/dev/wa-mock/inbound", { method: "POST", data: { phoneNumberId: PN, from: `5730059${Date.now().toString().slice(-4)}`, name: B, text: `hola ${S}`, waMessageId: `wamid.fw.${S}.b` } });
  await espera(1500);
  const lista = (await (await api("/api/conversations")).json()).conversations ?? [];
  const a = lista.find((c) => c.contact.name === A);
  const b = lista.find((c) => c.contact.name === B);
  ok("las dos conversaciones existen", Boolean(a && b));
  const msgs = (await (await api(`/api/conversations/${a.id}/messages`)).json()).messages ?? [];
  const original = msgs.find((m) => m.text === `tarifa a Turbaco ${S}`);
  ok("el mensaje original está", Boolean(original));

  console.log("\n== Reenviar por la interfaz ==");
  const page = await ctx.newPage();
  const errores = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await page.goto(`${BASE}/inbox`);
  await page.getByText(A).first().click();
  // En el hilo, no en la vista previa de la lista (que dice lo mismo).
  const burbuja = page.locator(".thread-bg").getByText(`tarifa a Turbaco ${S}`).first();
  await burbuja.waitFor();
  await burbuja.hover();
  await espera(400); // la transición de opacidad
  const boton = page.locator(".thread-bg").getByRole("button", { name: "Reenviar" }).first();
  const opacidad = await boton.evaluate((el) => getComputedStyle(el).opacity).catch(() => "0");
  const puedeHover = await page.evaluate(() => matchMedia("(hover: hover)").matches);
  ok("al pasar el mouse aparece «Reenviar»", opacidad === "1" || !puedeHover, `opacidad ${opacidad}, hover:hover=${puedeHover}`);
  await boton.click();
  const dialogo = page.getByRole("dialog");
  await dialogo.waitFor({ timeout: 8000 });
  ok("se abre el diálogo de reenvío", await dialogo.isVisible());
  await dialogo.getByPlaceholder("Nombre o teléfono").fill(B);
  await dialogo.getByRole("radio", { name: new RegExp(B) }).check();
  const enviar = dialogo.getByRole("button", { name: /^Reenviar a / });
  ok("el botón dice a quién", (await enviar.innerText()).includes(B), await enviar.innerText());
  await enviar.click();
  await page.screenshot({ path: ".tmp/e2e-reenviar.png" });
  let msgsB = [];
  for (let i = 0; i < 40 && !msgsB.some((m) => m.direction === "out"); i++) {
    await espera(500);
    msgsB = (await (await api(`/api/conversations/${b.id}/messages`)).json()).messages ?? [];
  }
  ok("el texto llegó a la otra conversación", msgsB.some((m) => m.direction === "out" && m.text === `tarifa a Turbaco ${S}`), JSON.stringify(msgsB.map((m) => m.text)));
  ok("aparece el aviso de que salió", (await page.getByRole("status").innerText().catch(() => "")).length > 0);

  console.log("\n== Caminos infelices ==");
  const mismo = await api(`/api/conversations/${a.id}/messages/forward`, { method: "POST", data: { sourceMessageId: original.id } });
  ok("reenviar a la misma conversación no se permite", !mismo.ok(), String(mismo.status()));
  const noExiste = await api(`/api/conversations/${b.id}/messages/forward`, { method: "POST", data: { sourceMessageId: "msg_no_existe" } });
  ok("un mensaje que no existe → 4xx", noExiste.status() >= 400 && noExiste.status() < 500, String(noExiste.status()));
  // Nota de voz: Meta la manda como «audio/ogg; codecs=opus» y el reenvío la rechazaba.
  await api("/api/dev/wa-mock/inbound", { method: "POST", data: { phoneNumberId: PN, from: msgsOrigenTel(), name: A, type: "audio", mimeType: "audio/ogg; codecs=opus", mediaId: `media_voz_${S}`, waMessageId: `wamid.fw.${S}.voz` } });
  let voz = null;
  for (let i = 0; i < 30 && !voz; i++) {
    await espera(500);
    voz = ((await (await api(`/api/conversations/${a.id}/messages`)).json()).messages ?? []).find((m) => m.type === "audio" && m.media?.fetchStatus === "available");
  }
  ok("la nota de voz llegó y se descargó", Boolean(voz));
  const fwVoz = await api(`/api/conversations/${b.id}/messages/forward`, { method: "POST", data: { sourceMessageId: voz?.id } });
  ok("una nota de voz se puede reenviar", fwVoz.ok(), `${fwVoz.status()} ${(await fwVoz.text()).slice(0, 160)}`);
  ok("sin errores de página", errores.length === 0, errores.join(" | "));
} finally {
  await browser.close();
}

console.log(`\n${checks - failures}/${checks} checks en verde`);
process.exit(failures > 0 ? 1 : 0);
