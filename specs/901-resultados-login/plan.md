# 901 — Resultados para Logincargo: calidad de contactos e inversión publicitaria

> Módulo propio de dev-bahari (serie 900), no se reporta a upstream. Extiende
> la pantalla Resultados (spec [019](../019-resultados/spec.md)) y revierte, solo para esta
> flota, la decisión 019-D1 de no mostrar gasto publicitario.

## Objetivo

Que Resultados responda las preguntas reales del negocio:
- De todo lo que llega por los anuncios, ¿cuánto es cliente potencial y cuánto es ruido?
  - gente buscando trabajo;
  - gente que ofrece su vehículo o sus servicios;
  - envíos fuera de cobertura;
  - gente que solo preguntó y no volvió.
- ¿Cuánto se ha invertido en publicidad desde que arrancó la campaña?
- ¿Cuánto cuesta cada contacto útil?

## Lo que dicen los datos hoy (Login, 1-dic-2026)

| Dato | Valor | Qué significa |
|---|---|---|
| Leads | 351: 156 Nuevo · 25 Interesado · 10 Reunión · **1 Cliente** · 159 Perdido | |
| Motivo de los 159 perdidos | **111 «otro»** · 43 «nunca contestó» · 5 «no es perfil» | El catálogo actual no sirve: el motivo real está escrito a mano en la nota. |
| Lo que dicen esas notas | «solicita trabajo» · «vincular vehículo / ofrece carro» · «solicita op en Bogotá / recoger en Medellín» · «mudanza, fumigación, domiciliario» · «no está interesado» · «se va a buzón» | Son las categorías que pides, pero escritas como texto libre. |
| Leads abiertos sin escribir hace más de 3 días | **122 de 156** en Nuevo · 23 de 25 en Interesado · 10 de 10 en Reunión | Es el "solo preguntó y no volvió". Hoy no se cuenta en ningún lado. |
| Ficha que llena Lía | `calificado` (19 sí / 50 no) · `resultado` (49 «resolvió solo» · 10 handoff · 6 agendó) · `geo` (Bogotá 14, Barranquilla 12, Cartagena 9…) · `rubro` | Ya hay datos de calidad y de origen que Resultados no usa. |
| Atribución | 215 conversaciones con su anuncio | Se puede cruzar el gasto por anuncio. |
| Meta Ads (cuenta «Logincargo – Última Milla») | LEADS B2B: $1.708.471 · ALCANCE IG: $93.734. Las dos se **activaron el 14-oct**; LEADS se creó el 7-oct, pero no corrió antes del 14 | Total ≈ **$1.802.205 COP** a hoy. |

## Las estadísticas (qué se va a ver)

Resultados conserva su rango de fechas y sus cuatro bloques actuales. Se agregan dos bloques nuevos y se mejoran tres.

### 1. Resumen (mejorado)

KPIs del periodo, cada uno con su comparación contra el periodo anterior:
- conversaciones nuevas;
- de anuncios;
- **contactos útiles** (prospectos reales);
- reuniones;
- clientes.

Además, una línea de costo: **costo por conversación · costo por contacto útil · costo por reunión · costo por cliente**.

### 2. Calidad de los contactos (nuevo)

Cada contacto del periodo cae en **una sola** categoría, sin dobles conteos:

| Categoría | Cómo se decide |
|---|---|
| Cliente | Etapa ganada |
| Prospecto activo | Etapa abierta y escribió en los últimos N días (N = 3 por defecto) |
| **Preguntó y no volvió** | Etapa abierta y sin escribir hace más de N días. Se calcula solo, sin que nadie lo marque. |
| **Busca empleo** | Motivo de pérdida `busca_empleo` (o ficha de Lía `tipo_contacto`) |
| **Ofrece servicios o vehículo** | Motivo `ofrece_servicios` |
| **Fuera de cobertura** | Motivo `fuera_cobertura` (recoger o despachar fuera de Cartagena/Bolívar) |
| **Servicio que no hacemos** | Motivo `servicio_no_ofrecido` (mudanza, refrigerado, fumigación…) |
| No le interesó / precio | `no_interesado`, `precio`, `sin_presupuesto`, `eligio_otro` |
| No contesta | `nunca_contesto` (llamada a buzón, línea inactiva) |
| Otro / sin clasificar | Lo que quede |

- **Vista:** barra apilada con el total y una tabla con conteo, porcentaje y "de anuncios".
- **Clic en una categoría:** abre la lista de esos contactos con su enlace a la conversación.
- **Por anuncio:** qué porcentaje de cada anuncio fue ruido. Responde si un anuncio atrae gente buscando trabajo.

### 3. Motivos de pérdida (mejorado)

- **Catálogo nuevo:** se agregan `busca_empleo`, `ofrece_servicios`, `fuera_cobertura`, `servicio_no_ofrecido` y `no_interesado` a los que ya existen.
- **Diálogo de "Perdido":** muestra las nuevas opciones primero y exige nota solo con «Otro».
- **Reclasificación de los 159 actuales:** un script con reglas de palabras clave sobre la nota. Por ejemplo, "trabajo" → `busca_empleo`; "vincular, vehículo, carro" → `ofrece_servicios`; "recoger en, op en <ciudad>, interior" → `fuera_cobertura`; "buzón, no contesta" → `nunca_contesto`.
  - Lo que no encaje queda en «otro» y se te muestra en una lista para decidir.
  - El cambio queda en la Auditoría como acción del sistema, con el motivo anterior.

### 4. Embudo y abandono (mejorado)

- El embudo actual, más una columna de **"sin actividad > N días"** por etapa.
- Ejemplo: los 10 de «Reunión agendada» llevan más de 3 días sin escribir, así que hay que llamarlos.

### 5. De dónde escriben y qué mueven (nuevo, desde la ficha de Lía)

- Top de ciudades de origen (`geo`), marcando lo que está fuera de cobertura. Hoy Bogotá (14) y Barranquilla (12) superan a Cartagena (9): es demanda que no se atiende y vale la pena verla.
- Top de rubros entre los calificados.
- Resultado de Lía: cuántos agendó, cuántos resolvió solos y cuántos pasó a humano.

### 6. Inversión publicitaria (nuevo)

- **Total invertido desde que se activó la campaña** (14-oct) hasta hoy, y lo invertido en el periodo elegido.
  - La fecha de inicio que se muestra es el **primer día con gasto real** según Meta, no la fecha de creación de la campaña (`start_time` dice 7-oct para LEADS y confunde).
- Por campaña: LEADS y ALCANCE por separado. ALCANCE no busca conversaciones, así que no entra en el costo por contacto.
- Gasto diario en barras.
- **Costo por resultado** del periodo: por conversación, por contacto útil, por calificado (Interesado), por reunión y por cliente.
- En la tabla de anuncios que ya existe se agregan las columnas **gasto** y **costo por contacto útil** por anuncio. El cruce se hace con el `source_id` que ya guardamos de cada conversación.
- Moneda COP, sin decimales.

## Diseño técnico

### Datos

- **Migración `0020_resultados_login`:**
  - Tabla `ad_spend_daily` (`organization_id`, `date`, `campaign_id`, `campaign_name`, `ad_id`, `ad_name`, `spend_cents`, `impressions`, `clicks`, `synced_at`), con UNIQUE (org, date, ad_id) para que la sincronización sea idempotente.
  - Columnas en `capi_settings` (o una tabla `ads_account` hermana): `ad_account_id` y `ads_token_enc`, cifrado con AES-256-GCM.
- **Motivos de pérdida:** se amplía el enum TS `LossReason` y sus etiquetas. La columna ya es `text`, así que no hace falta migración. Las demás instancias (Bahari) verán las opciones nuevas en el diálogo; es inofensivo.
- **Ficha de Lía:** Nea agrega `tipo_contacto` (`prospecto` · `busca_empleo` · `ofrece_servicios` · `fuera_cobertura` · `servicio_no_ofrecido` · `otro`) en el `PUT /api/bot/ficha` que ya hace. Así la calidad se conoce **aunque nadie lo marque como perdido**.

### Gasto publicitario: conector opcional (Constitución II)

- **Dónde vive:** `src/server/attribution/ad-spend.ts`, detrás de la bandera `ATRIBUCION` (ya encendida en Login) **y** de que la cuenta esté configurada. Sin configurar, el bloque dice "Conecta tu cuenta publicitaria" y el resto de Resultados funciona igual.
- **Cómo sincroniza:** `GET /act_{id}/insights?level=ad&time_increment=1&fields=spend,impressions,clicks,campaign_id,campaign_name,ad_id,ad_name&time_range=…`.
  - Al guardar la cuenta trae todo desde el inicio.
  - Después, cada 6 horas in-process, re-trae los últimos 3 días (Meta corrige el gasto reciente).
  - Botón "Actualizar ahora".
- **Si falla:** Meta caído o token vencido muestra el último dato con su hora de sincronización y un aviso. Nunca rompe la pantalla.
- **Pruebas:** un mock en `src/app/api/dev/` (patrón wa-mock) para correr la prueba de punta a punta encendida y apagada.

### Código

```
src/server/analytics/quality.ts     categoría por contacto (CASE en SQL, una pasada) + por anuncio
src/server/analytics/geo.ts         geo / rubro / resultado de la ficha
src/server/analytics/spend.ts       totales, serie y costo por resultado
src/server/attribution/ad-spend.ts  sincronización con Meta Insights
src/app/api/analytics/{quality,geo,spend}/route.ts
src/components/results/quality-section.tsx · geo-section.tsx · spend-section.tsx
scripts/reclasificar-perdidos.mjs   reclasificación histórica (dry-run por defecto)
```

- Todas las tasas pasan por `rate()` de `lib/analytics.ts`: muestra chica marcada, nunca división entre cero.
- Se excluye el Laboratorio (`shared.ts`) y los `CONTACTOS_INTERNOS`.
- Cada bloque carga por separado, igual que hoy (cascada; un bloque roto no tumba los demás).

## Verificación

1. **Unitarias:**
   - reglas de reclasificación sobre las 111 notas reales anonimizadas;
   - categoría por contacto (prioridades sin doble conteo);
   - costo por resultado con cero y con muestra chica;
   - parseo de insights.
2. **E2E `scripts/e2e-resultados-login.mjs`** con mocks:
   - leads en cada categoría, gasto simulado, totales y costos correctos;
   - el bloque sin cuenta conectada se degrada bien;
   - Meta caído mantiene el último dato.
3. **Gate completo:** typecheck, lint, build, test y los e2e existentes de Resultados.
4. **En vivo en Login:** el total invertido coincide con Ads Manager (≈ $1.80 M a hoy). Las categorías suman el total de contactos del periodo.

## Tareas

1. [x] Catálogo de motivos ampliado (`LOSS_REASONS` en `lib/types.ts`, fuente única) + diálogo de Perdido en 2 columnas. «Otro» exige nota.
2. [x] Reclasificación. No es un script: es un panel del dueño dentro de «Calidad de los contactos», porque así queda en la Auditoría a su nombre y se revisa antes de aplicar.
   - Reglas en `lib/reclasificar.ts`. Sobre las 157 notas reales, 117 de 118 «otro» quedan con su motivo; el único que no cambia es «op en Cartagena», que es correcto.
   - Ruta: `api/pipeline/reclasificar`.
3. [x] `server/analytics/quality.ts` + `quality-section.tsx`: grupos, categorías con sus contactos y desglose por anuncio con gasto.
4. [x] «Ahora mismo, por etapa»: abiertos y cuántos llevan más de 3 días sin escribir. Va dentro del bloque de calidad.
5. [x] `geo.ts` + `geo-section.tsx`: ciudad de origen, rubro de los calificados y resultado del agente.
6. [x] Migración `0020_gasto_publicitario` (`ad_spend_daily` + `capi_settings.ad_account_id/spend_*`) y la tarjeta en Ajustes → Anuncios.
   - Endpoint propio `capi/spend` para no re-guardar el token.
7. [x] `attribution/ad-spend.ts`: insights por anuncio y día, con upsert idempotente.
   - Sincroniza cada 6 h desde `instrumentation.ts`.
   - Explica los errores en castellano.
   - Mock en wa-mock (`act_*/insights`; un token `-noads` simula la falta de permiso).
8. [x] El resumen de costos vive en el bloque «Inversión publicitaria»: por conversación, por prospecto real, por calificado, por reunión y por cliente. No se tocó el bloque de ventas de upstream.
9. [x] Nea.
   - `tipo_contacto` en `update_ficha`.
   - Con `PERDIDO_AUTO_TIPOS`, el paso a Perdido es determinista: lo hace Nea, no el modelo.
   - CRM: `/api/bot/stage` acepta `lossReason`, solo `BOT_LOSS_REASONS`, y el destino es la etapa perdida.
   - 514 pruebas en verde.
10. [ ] E2E `scripts/e2e-resultados-login.mjs`: 34/34. Gate completo en verde: 886 unitarias, lint, typecheck, build y los e2e anteriores. **Falta:** deploy a Login con autorización y verificación contra Ads Manager.

**Banderas para el deploy:**
- vocero-app de Login: `RESULTADOS_CALIDAD=on` (`ATRIBUCION` ya está encendida).
- nea-app de Login: `PERDIDO_AUTO_TIPOS=busca_empleo,ofrece_servicios`.

Se dejó fuera, a propósito, la marca "en cobertura / fuera" junto a cada ciudad de origen: la ciudad que anota Lía es desde dónde despachan, no a dónde, así que la marca confundiría.

## Decisiones (tomadas el 1-dic-2026)

1. **Categorías:** las de la tabla, tal cual.
2. **"Preguntó y no volvió":** 3 días sin escribir.
3. **Lía:** clasifica en la ficha **y además pasa sola a Perdido**, con su motivo, a quien busca empleo u ofrece su vehículo o sus servicios.
   - Requiere que `/api/bot/stage` acepte `lossReason` (hoy no lo pide).
   - Requiere que el prompt de Lía tenga la regla.
   - Queda en la Auditoría como acción de Lía.
   - Solo esas dos categorías. Las de fuera de cobertura las sigue resolviendo como hoy (las orienta y no las cierra).
4. **Inversión:** LEADS + ALCANCE, mostradas por separado. El costo por contacto usa solo las campañas que traen conversaciones.

**Token del bloque 6:** se **reutiliza el token que ya está** en Ajustes → Anuncios, que es el de WhatsApp, igual que hace la CAPI. Solo se agrega el ID de la cuenta publicitaria (1379324550855738).

Un botón «Probar lectura de gasto» consulta Meta desde el servidor, sin exponer el token, y dice si hay acceso o qué permiso falta.

Si falta `ads_read` o la cuenta no está asignada al usuario del sistema, David regenera el token de ese mismo usuario con `ads_read` y la cuenta asignada, y lo pega en «Token (opcional)». Nunca pasa por el chat.

Mientras no haya acceso, el bloque muestra el motivo y todo lo demás funciona.
