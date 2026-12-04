/**
 * Self-test E2E — 901 Resultados de Logincargo: calidad de los contactos,
 * motivos nuevos, el agente pasando a Perdido a quien no es cliente,
 * reclasificación de perdidos antiguos e inversión publicitaria.
 *
 * Uso: node --env-file=.env scripts/e2e-resultados-login.mjs
 * Requiere: app viva con WA_MOCK_ENABLED=true, ATRIBUCION=on,
 * RESULTADOS_CALIDAD=on, AUDITORIA=on, BOT_API_KEY y BD migrada.
 */

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const BOT_KEY = process.env.BOT_API_KEY ?? "";
const VERIFY = process.env.META_WEBHOOK_VERIFY_TOKEN ?? "";
const PN = "PN-RES-1";
const WABA = "WABA-RES";
const AD = "MOCK-AD-LEADS";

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
const bot = (path, body) =>
  fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": BOT_KEY },
    body: JSON.stringify(body),
  }).then(async (res) => ({ res, json: await res.json().catch(() => null) }));

function webhook(value) {
  return fetch(`${BASE}/api/webhooks/wa/${VERIFY}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ id: WABA, changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "573000000000", phone_number_id: PN }, ...value } }] }],
    }),
  });
}

const s = Date.now().toString(36);
const base7 = Date.now().toString().slice(-6);
let n = 0;
/** Un contacto nuevo que escribe desde el anuncio, hace `dias` días. */
async function entra(nombre, dias = 0) {
  n += 1;
  const wa = `57310${base7}${n}`;
  await webhook({
    contacts: [{ profile: { name: nombre }, wa_id: wa }],
    messages: [
      {
        from: wa,
        id: `wamid.res.${s}.${n}`,
        timestamp: String(Math.floor((Date.now() - dias * 86_400_000) / 1000)),
        type: "text",
        text: { body: "Hola, vi el anuncio" },
        referral: { source_id: AD, source_type: "ad", headline: `Anuncio prueba ${s}`, ctwa_clid: `clid-res-${s}-${n}` },
      },
    ],
  });
  return wa;
}

async function main() {
  console.log("== Setup ==");
  const cred = { email: process.env.E2E_EMAIL ?? "e2e@vocero.test", password: process.env.E2E_PASSWORD ?? "password-e2e-123" };
  let su = await dueno("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify(cred) });
  if (!su.res.ok) su = await dueno("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ ...cred, name: "Operador E2E" }) });
  ok("login del dueño", su.res.ok);
  await dueno("/api/settings/whatsapp", { method: "PUT", body: JSON.stringify({ wabaId: WABA, phoneNumberId: PN, token: "tok-res" }) });

  const nombres = {
    activo: `Activo ${s}`,
    empleo: `Empleo ${s}`,
    viejo: `Viejo Otro ${s}`,
    vehiculo: `Vehiculo ${s}`,
    abandono: `Abandono ${s}`,
  };
  for (const [k, v] of Object.entries(nombres)) await entra(v, k === "abandono" ? 5 : 0);
  await espera(2000);

  const board = (await dueno("/api/pipeline/board")).json;
  const lead = (nombre) => board?.leads?.find((l) => l.contact.name === nombre);
  const perdido = board?.stages?.find((x) => x.kind === "lost");
  ok("los cinco contactos entraron al embudo", Object.values(nombres).every((v) => lead(v)), JSON.stringify(Object.values(nombres).map((v) => !!lead(v))));
  if (!perdido || !lead(nombres.empleo)) return fin();

  console.log("\n== Motivos nuevos y el agente ==");
  const m1 = await dueno(`/api/pipeline/leads/${lead(nombres.empleo).id}`, { method: "PATCH", body: JSON.stringify({ stageId: perdido.id, lossReason: "busca_empleo" }) });
  ok("el dueño marca «Busca empleo» (motivo nuevo)", m1.res.ok, String(m1.res.status));
  const m2 = await dueno(`/api/pipeline/leads/${lead(nombres.viejo).id}`, { method: "PATCH", body: JSON.stringify({ stageId: perdido.id, lossReason: "otro", lossNote: "solicita op en bogota" }) });
  ok("un perdido «Otro» con la nota escrita a mano", m2.res.ok);

  const convVeh = lead(nombres.vehiculo).conversationId;
  const malo = await bot("/api/bot/stage", { conversationId: convVeh, stage: "Perdido", lossReason: "precio" });
  ok("el agente NO puede pasar a Perdido por «precio» (409)", malo.res.status === 409, `${malo.res.status} ${JSON.stringify(malo.json)}`);
  const bueno = await bot("/api/bot/stage", { conversationId: convVeh, stage: "cualquiera", lossReason: "ofrece_servicios" });
  ok("el agente pasa a Perdido a quien ofrece su vehículo", bueno.res.ok && bueno.json?.changed === true, `${bueno.res.status} ${JSON.stringify(bueno.json)}`);
  const aud = (await dueno(`/api/audit?contactId=${lead(nombres.vehiculo).contact.id}&actorType=agente`)).json?.events ?? [];
  ok("…y queda en la Auditoría a nombre del agente", aud.some((e) => e.action === "lead.etapa_cambiada" && e.reason?.startsWith("ofrece_servicios")), JSON.stringify(aud.map((e) => [e.action, e.reason])));

  console.log("\n== Calidad de los contactos ==");
  const hoy = new Date();
  const desde = new Date(hoy.getTime() - 8 * 86_400_000).toISOString().slice(0, 10);
  const hasta = new Date(hoy.getTime() + 86_400_000).toISOString().slice(0, 10);
  const q = async () => (await dueno(`/api/analytics/quality?from=${desde}&to=${hasta}`)).json;
  let calidad = await q();
  const cat = (key, nombre) => calidad?.categories?.find((c) => c.key === key)?.members?.some((m) => m.name === nombre);
  ok("el bloque responde", Array.isArray(calidad?.categories), JSON.stringify(calidad).slice(0, 200));
  ok("escribió hoy → «Prospecto activo»", cat("activo", nombres.activo));
  ok("marcado por el dueño → «Busca empleo»", cat("busca_empleo", nombres.empleo));
  ok("marcado por el agente → «Ofrece servicios o vehículo»", cat("ofrece_servicios", nombres.vehiculo));
  ok("5 días sin escribir → «Preguntó y no volvió»", cat("abandono", nombres.abandono));
  ok("«Otro» con nota sigue en «Otro» hasta reclasificar", cat("otro", nombres.viejo));
  const suma = calidad.categories.reduce((a, c) => a + c.count, 0);
  ok("cada contacto en UNA categoría: la suma da el total", suma === calidad.total, `${suma} vs ${calidad.total}`);
  ok("el anuncio aparece en el desglose", calidad.byAd.some((a) => a.sourceId === AD));
  ok("por etapa: cuántos se enfriaron", calidad.byStage.some((st) => st.inactive >= 1));

  console.log("\n== Reclasificar perdidos antiguos (solo el dueño) ==");
  const lc = await colab("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email: `colab.res.${s}@vocero.test`, password: "password-colab-123" }) });
  if (!lc.res.ok) {
    await dueno("/api/settings/team", { method: "POST", body: JSON.stringify({ name: `Colab ${s}`, email: `colab.res.${s}@vocero.test`, password: "password-colab-123" }) });
    await colab("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email: `colab.res.${s}@vocero.test`, password: "password-colab-123" }) });
  }
  ok("una colaboradora no lo ve (404)", (await colab("/api/pipeline/reclasificar")).res.status === 404);
  const prop = (await dueno("/api/pipeline/reclasificar")).json?.items ?? [];
  const mio = prop.find((i) => i.name === nombres.viejo);
  ok("propone «Fuera de cobertura» por la nota", mio?.toLabel === "Fuera de cobertura", JSON.stringify(mio));
  const ap = await dueno("/api/pipeline/reclasificar", { method: "POST", body: JSON.stringify({ eventIds: [mio?.eventId] }) });
  ok("se aplica solo lo marcado", ap.res.ok && ap.json?.aplicados === 1, JSON.stringify(ap.json));
  calidad = await q();
  ok("ahora cuenta como «Fuera de cobertura»", cat("fuera_cobertura", nombres.viejo));
  const audR = (await dueno(`/api/audit?action=lead.motivo_reclasificado&contactId=${lead(nombres.viejo).contact.id}`)).json?.events ?? [];
  ok("el cambio queda en la Auditoría", audR.length === 1 && audR[0].after?.motivo === "Fuera de cobertura", JSON.stringify(audR));

  console.log("\n== Inversión publicitaria ==");
  const sinCuenta = (await dueno(`/api/analytics/spend?from=${desde}&to=${hasta}`)).json;
  await dueno("/api/settings/capi", { method: "PUT", body: JSON.stringify({ datasetId: "DS-RES-1" }) });
  await dueno("/api/settings/capi/spend", { method: "PUT", body: JSON.stringify({ adAccountId: null }) });
  const vacio = (await dueno(`/api/analytics/spend?from=${desde}&to=${hasta}`)).json;
  ok("sin cuenta: pide conectarla, sin romperse", vacio?.connected === false, JSON.stringify(sinCuenta).slice(0, 120));
  const malaCuenta = await dueno("/api/settings/capi/spend", { method: "PUT", body: JSON.stringify({ adAccountId: "no-es-numero" }) });
  ok("cuenta inválida → 422", malaCuenta.res.status === 422);
  const conecta = await dueno("/api/settings/capi/spend", { method: "PUT", body: JSON.stringify({ adAccountId: "act_123456789" }) });
  ok("guardar la cuenta ya lee el gasto (reusa el token)", conecta.json?.ok === true && conecta.json?.rows === 6, JSON.stringify(conecta.json));

  const tresDias = new Date(hoy.getTime() - 2 * 86_400_000).toISOString().slice(0, 10);
  const gasto = (await dueno(`/api/analytics/spend?from=${tresDias}&to=${hasta}`)).json;
  ok("gasto de los 3 días: $36.000", gasto?.periodCents === 3_600_000, String(gasto?.periodCents));
  ok("costos solo con lo que trae conversaciones ($30.000)", gasto?.periodMessagingCents === 3_000_000, String(gasto?.periodMessagingCents));
  const alcance = gasto?.campaigns?.find((c) => c.campaignId === "MOCK-CAMP-ALCANCE");
  ok("la campaña de alcance se muestra aparte, fuera de los costos", alcance && alcance.countsForCost === false);
  ok("inicio = primer día con gasto real", typeof gasto?.firstDay === "string" && gasto.firstDay <= tresDias, gasto?.firstDay);
  const c = gasto?.costs?.fromAds;
  ok("costo por conversación = gasto / conversaciones", c?.count > 0 && c.costCents === Math.round(3_000_000 / c.count), JSON.stringify(c));
  calidad = await q();
  const fila = calidad.byAd.find((a) => a.sourceId === AD);
  ok("el anuncio trae su gasto en la tabla de calidad", fila?.spendCents > 0, JSON.stringify(fila));

  console.log("\n== Camino infeliz: el token no puede leer anuncios ==");
  await dueno("/api/settings/capi", { method: "PUT", body: JSON.stringify({ datasetId: "DS-RES-1", token: "tok-res-noads" }) });
  const prueba = await dueno("/api/settings/capi/spend", { method: "POST" });
  ok("dice en castellano qué permiso falta", prueba.res.status === 409 && /ads_read/.test(prueba.json?.reason ?? ""), JSON.stringify(prueba.json));
  const conError = (await dueno(`/api/analytics/spend?from=${tresDias}&to=${hasta}`)).json;
  ok("Resultados sigue mostrando el último dato, con el aviso", conError?.periodCents === 3_600_000 && /ads_read/.test(conError?.error ?? ""), JSON.stringify({ e: conError?.error, p: conError?.periodCents }));
  await dueno("/api/settings/capi", { method: "PUT", body: JSON.stringify({ datasetId: "DS-RES-1", token: "tok-res" }) });

  console.log("\n== 902 · Informe para gerencia ==");
  const lunes = (d) => {
    const t = Date.parse(`${d}T00:00:00Z`);
    return new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
  };
  // La semana que contiene a los contactos de esta corrida (puede ser la actual).
  const estaSemana = lunes(hoy.toISOString().slice(0, 10));
  const inf = await dueno(`/api/analytics/informe?semana=${estaSemana}`);
  ok("el informe responde (200)", inf.res.status === 200, String(inf.res.status));
  const I = inf.json ?? {};
  ok("trae las 6 tarjetas con semana, anterior y acumulado", I.kpis?.length === 6 && I.kpis.every((k) => "week" in k && "prev" in k && "acum" in k), JSON.stringify(I.kpis?.[0]));
  ok("resumen en 3 frases y borrador de conclusiones", I.resumen?.length === 3 && typeof I.borrador === "string" && I.borrador.length > 0);
  ok("embudo y calidad cuadran (la calidad suma el total)", I.quality?.groups?.reduce((a, g) => a + g.count, 0) === I.quality?.total);
  const tarjeta = I.kpis?.find((k) => k.key === "reuniones")?.week;
  ok("una sola definición de reunión: tarjeta e inversión cuentan igual", I.spend?.costs?.reuniones?.count === tarjeta, `${I.spend?.costs?.reuniones?.count} vs ${tarjeta}`);
  ok("trae inversión de la semana", I.spend?.connected === true && I.spend.periodCents > 0, JSON.stringify(I.spend?.periodCents));
  const texto = JSON.stringify(I);
  ok("solo cifras: ningún nombre de contacto sale en el informe", !Object.values(nombres).some((nom) => texto.includes(nom)));
  ok("el dueño abre la página del informe (200)", (await dueno("/informe")).res.status === 200);

  console.log("\n== La inversión en Meta es solo del dueño ==");
  const cInf = await colab(`/api/analytics/informe?semana=${estaSemana}`);
  const CI = cInf.json ?? {};
  ok("una colaboradora descarga el informe (200)", cInf.res.status === 200, String(cInf.res.status));
  ok("…sin la sección de inversión", CI.spend === null, JSON.stringify(CI.spend)?.slice(0, 80));
  ok("…ni las tarjetas de dinero", (CI.kpis ?? []).length === 4 && !CI.kpis.some((k) => k.money), JSON.stringify(CI.kpis?.map((k) => k.key)));
  ok("…ni el gasto por anuncio", (CI.ads ?? []).every((a) => a.spendCents === null && a.costPerRealCents === null));
  ok("…ni la frase de lo invertido", !(CI.resumen ?? []).some((l) => /invirti/i.test(l)) && !/inversión/i.test(CI.borrador ?? ""));
  const cifras = [I.spend?.periodCents, I.spend?.periodMessagingCents].filter((x) => x > 0).map(String);
  ok("ninguna cifra de gasto viaja en su JSON", cifras.length > 0 && !cifras.some((x) => JSON.stringify(CI).includes(x)), cifras.join(","));
  ok("…y su página del informe abre (200)", (await colab("/informe")).res.status === 200);
  ok("una colaboradora no lee la inversión (404)", (await colab(`/api/analytics/spend?from=${tresDias}&to=${hasta}`)).res.status === 404);
  const cq = (await colab(`/api/analytics/quality?from=${desde}&to=${hasta}`)).json;
  ok("en la calidad, el gasto por anuncio le llega vacío", (cq?.byAd ?? []).length > 0 && cq.byAd.every((a) => a.spendCents === null && a.costPerRealCents === null), JSON.stringify(cq?.byAd?.[0]));
  ok("tampoco puede probar la lectura de gasto (403)", (await colab("/api/settings/capi/spend", { method: "POST" })).res.status === 403);

  console.log("\n== Calificado callado y semana cerrada ==");
  const segunda = board.stages.filter((x) => x.kind === "open").sort((a, b) => a.position - b.position)[1];
  await dueno(`/api/pipeline/leads/${lead(nombres.abandono).id}`, { method: "PATCH", body: JSON.stringify({ stageId: segunda.id }) });
  calidad = await q();
  ok("5 días callado pero calificado → prospecto real, no «Preguntó y no volvió»", cat("calificado", nombres.abandono) && !cat("abandono", nombres.abandono));

  // Se lleva a «Activo» al sábado de la semana pasada y se compara el informe
  // de esa semana antes y después de perderlo HOY: no puede cambiar.
  const { default: postgres } = await import("postgres");
  const pg = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
  const semPasada = new Date(Date.parse(`${estaSemana}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
  const sabado = `${new Date(Date.parse(`${semPasada}T00:00:00Z`) + 5 * 86_400_000).toISOString().slice(0, 10)} 18:00`;
  const la = lead(nombres.activo);
  await pg`update lead set created_at = ${sabado}::text::timestamp, last_activity_at = ${sabado}::text::timestamp where id = ${la.id}`;
  await pg`update lead_stage_event set occurred_at = ${sabado}::text::timestamp where lead_id = ${la.id}`;
  await pg`update message set wa_timestamp = ${sabado}::text::timestamp where conversation_id = ${la.conversationId}`;
  await pg.end();
  const pasada = async () => (await dueno(`/api/analytics/informe?semana=${semPasada}`)).json;
  const antes = await pasada();
  const real = (i) => i?.quality?.categories?.find((c) => c.key === "activo")?.count;
  ok("al cierre de su semana era prospecto activo", real(antes) >= 1, JSON.stringify(antes?.quality?.groups));
  await dueno(`/api/pipeline/leads/${la.id}`, { method: "PATCH", body: JSON.stringify({ stageId: perdido.id, lossReason: "precio" }) });
  const despues = await pasada();
  ok("perderlo hoy NO cambia el informe de la semana cerrada", JSON.stringify(antes.quality) === JSON.stringify(despues.quality) && JSON.stringify(antes.kpis) === JSON.stringify(despues.kpis), JSON.stringify([antes.quality.groups, despues.quality.groups]));

  console.log("\n== Pantalla ==");
  const pagina = await dueno("/results");
  ok("Resultados abre (200)", pagina.res.status === 200);
  ok("el geo/ficha responde", (await dueno(`/api/analytics/geo?from=${desde}&to=${hasta}`)).res.ok);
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
