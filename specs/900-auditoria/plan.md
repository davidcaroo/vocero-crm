# 900 — Auditoría (solo instancia Logincargo)

> Numeración 900: módulo propio de dev-bahari, fuera de la serie de upstream
> (kevinrivm). No se reporta a upstream.

## Objetivo

Que el administrador (dueño de la cuenta) pueda saber **quién hizo qué, sobre
qué y cuándo** en el CRM de Logincargo, con la hora de Bogotá (GMT-5).
Cubre a las personas del equipo (Shirli, Arturo y las que entren) y al agente
Lía (mover etapas, escalar, cerrar, agendar).

El registro tiene que servir como evidencia:
- No se puede editar ni borrar, ni desde la app ni desde la base de datos.
- Cada registro está encadenado al anterior con un hash, así que cualquier
  manipulación se nota.
- Se puede exportar.

**Caso que lo motivó:** el 19-nov Shirli pasó 8 contactos de Nuevo a Perdido
y nadie lo sabía hasta revisar la base de datos a mano.

## Alcance y decisiones

| Tema | Decisión |
|---|---|
| Dónde corre | Solo en Logincargo. El módulo va detrás de la bandera `AUDITORIA` (apagada por defecto, patrón ADR-001). Solo se enciende en el `vocero-app` del proyecto Login-Vocero-CRM. Bahari no cambia: la migración se aplica igual, pero la superficie responde 404. |
| Quién lo ve | Solo el rol `owner` (hoy: la cuenta MARKETING LOGINCARGO). Shirli y Arturo son `member` y reciben 404: ni el menú ni la ruta existen para ellos. |
| Hora | Se guarda en UTC con el reloj de **Postgres** (`clock_timestamp()`, al milisegundo), nunca el del navegador. La columna es `timestamp` sin zona, igual que el resto del esquema (la sesión de BD está fijada en UTC, ver `lib/db/index.ts`). Se muestra como `25/11/2026 10:32:05 a. m. (GMT-5, Bogotá)`. La exportación lleva la hora UTC y la de Bogotá con su desfase `-05:00` explícito. |
| Inmutabilidad | La tabla solo admite agregar registros. Un trigger de Postgres rechaza `UPDATE`, `DELETE` y `TRUNCATE`. No hay pantalla de borrado y la retención es indefinida. |
| Integridad | Cadena de hash por organización: `hash = sha256(hash_anterior + registro canónico)`. Un candado `pg_advisory_xact_lock` por organización serializa las inserciones. Un botón "Verificar integridad" recalcula la cadena y señala el primer eslabón roto. |
| Si falla el registro | La operación del CRM sigue: la constitución (II) dice que un módulo opcional nunca bloquea lo esencial. El fallo se registra en el log del servidor (sin secretos) y el contador "registros perdidos" se muestra en la pantalla de Auditoría. Cuando es posible, el registro se escribe en la misma transacción que el cambio. |
| Secretos | Nunca entran al registro. Los tokens, keys y contraseñas se guardan como `"[cambiado]"`. Regla I. |
| Historial previo | Se importan los `lead_stage_event` que ya existen, marcados como "histórico" para separarlos de lo observado. Así los movimientos de Shirli del 19-nov quedan visibles desde el primer día. |

## Qué se registra

**Quién** (`actor_type`):
- `usuario`: una persona con sesión en el CRM. Se guarda su id más el nombre y el correo de ese momento.
- `agente`: Lía, vía `/api/bot/*` con la `BOT_API_KEY`.
- `asesor`: una orden dada a Lía por WhatsApp desde `ASESOR_WA_IDS`. Se guarda el número del asesor.
- `whatsapp_app`: alguien respondió desde la app WhatsApp Business del teléfono (coexistencia). **Limitación:** el número es compartido, así que no se puede saber qué persona fue.
- `sistema`: un proceso automático (importación, migración).

**Qué**:

| Grupo | Acciones | Punto único donde se engancha |
|---|---|---|
| Embudo | `lead.etapa_cambiada` (con el motivo de pérdida) · `lead.creado` · `lead.monto/prioridad` | `src/server/leads/stage-history.ts` (`moveLeadToStage`, `recordLeadCreated`) · `api/pipeline/leads/[id]` |
| Conversación | `conversacion.escalada` (motivo del handoff) · `conversacion.ia_encendida/apagada` · `conversacion.reiniciada` | `src/server/ai/pipeline.ts` (`applyHandoff`) · `api/conversations/[id]` PATCH · `api/bot/handoff` · `api/bot/reset` · las 3 ingestas de `manual_reply` |
| Mensajes | `mensaje.enviado_por_humano` (texto, adjunto, plantilla, reenvío) · `plantilla.enviada_por_agente` (reactivación, recordatorio, confirmación). Lía respondiendo **no** se registra (ya está en la conversación y llenaría la auditoría). | `api/conversations/[id]/messages/*` · `api/bot/template` |
| Contactos | `contacto.creado/editado/importado` · `contacto.sin_agente` | `api/contacts` · `api/contacts/[id]` · `api/contacts/import` |
| Agenda | `cita.creada/reprogramada/cancelada` (incluye las del modo asesor) | `api/bookings*` · `api/bot/bookings*` |
| Configuración | Agente (`agent/profile`), base de conocimiento, etapas del embudo, respuestas rápidas, plantillas, canales, Anuncios/CAPI, marca, calendario | Las rutas PUT/PATCH/DELETE de `api/settings/*`, `api/kb*`, `api/pipeline/stages*`, `api/quick-replies*`, `api/agent/profile` |
| Equipo y acceso | `equipo.miembro_agregado/quitado` · `sesion.iniciada` · `sesion.fallida` | `api/settings/team` · hook de Better Auth |

No se registran: las lecturas, el Laboratorio (`is_test`), los mocks (`/api/dev/*`) ni `typing/read`.

## Diseño técnico

### Datos: migración `00NN_auditoria`

```ts
// src/lib/db/schema.ts
auditEvent = pgTable("audit_event", {
  id: text("id").primaryKey(),                  // aud_xxx (ids.ts)
  organizationId: text("organization_id").notNull(), // sin cascade: el trigger lo impediría
  seq: bigint("seq").notNull(),                 // 1,2,3… por organización
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  actorType: text("actor_type", { enum: ["usuario","agente","asesor","whatsapp_app","sistema"] }).notNull(),
  actorUserId: text("actor_user_id"),
  actorLabel: text("actor_label").notNull(),    // "Shirli Alfonso <correo>" en ese momento
  action: text("action").notNull(),             // "lead.etapa_cambiada"
  entityType: text("entity_type").notNull(),    // lead | conversation | contact | booking | settings…
  entityId: text("entity_id"),
  entityLabel: text("entity_label"),            // "protección federal Colombia"
  contactId: text("contact_id"),
  before: jsonb("before"), after: jsonb("after"),
  reason: text("reason"),
  origin: text("origin", { enum: ["web","bot_api","webhook","worker","historico"] }).notNull(),
  ip: text("ip"), userAgent: text("user_agent"),
  prevHash: text("prev_hash").notNull(), hash: text("hash").notNull(),
}, (t) => [
  uniqueIndex("audit_org_seq_uq").on(t.organizationId, t.seq),
  index("audit_org_time_idx").on(t.organizationId, t.occurredAt),
  index("audit_org_contact_idx").on(t.organizationId, t.contactId),
]);
```

La misma migración, en SQL a mano, incluye:
- el trigger `audit_event_inmutable` (`BEFORE UPDATE OR DELETE` → `RAISE EXCEPTION`, más `BEFORE TRUNCATE`);
- el respaldo histórico desde `lead_stage_event` (`origin='historico'`), con la cadena calculada en orden.

Re-ejecutable (regla IV): no inserta si ya existen registros históricos.

### Código

```
src/server/audit/
  flag.ts       auditoriaOn() ← env AUDITORIA
  record.ts     recordAudit(evt, tx?)  → candado + seq + hash + insert; nunca lanza
  actor.ts      actorFromSession(s) · actorAgente() · actorAsesor(waId) · actorWhatsappApp()
  redact.ts     diff(before, after) que oculta secretos
  chain.ts      hashCanonico() · verifyChain(orgId)
  query.ts      listar con filtros y cursor (scoped) · exportCsv
src/app/(app)/auditoria/page.tsx   404 si la bandera está apagada o el rol no es owner
src/app/api/audit/route.ts         GET lista · GET ?verify=1 · GET ?format=csv
src/components/audit/              tabla, filtros, detalle antes→después
```

- Formato de hora: `Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", … })` en un solo helper, que se reutiliza en la pantalla y en el CSV.
- `recordAudit` no hace nada si la bandera está apagada. Lo mismo en Bahari: ni siquiera escribe.
- Lía se identifica igual que hoy: `requireBotKey`. Para el modo asesor, Nea manda la cabecera `X-Actor: asesor:<wa_id>` en `/api/bot/bookings/operator`, que es un cambio mínimo en `nea-agent/app/crm.py`. Sin esa cabecera el actor es `agente`.

### Pantalla de Auditoría (solo owner)

- La entrada "Auditoría" aparece en el menú de Ajustes solo para el owner.
- La tabla está ordenada de lo más reciente a lo más antiguo. Columnas:
  - **Fecha y hora (Bogotá)**
  - **Quién**: insignia Persona / Lía / Asesor / WhatsApp teléfono
  - **Qué**: en frase, por ejemplo "movió de Nuevo a Perdido · motivo: otro"
  - **Sobre**: enlace a la conversación o al contacto
  - **Detalle**: se despliega y muestra antes→después
- Filtros: rango de fechas, persona o agente, tipo de acción y contacto.
- **Exportar CSV**: incluye `seq`, la hora UTC, la hora de Bogotá y el `hash` de cada fila.
- **Verificar integridad**: muestra "✔ 1.284 registros, cadena íntegra" o el primer `seq` roto.
- Usa el sistema de diseño actual, sin estilos nuevos.

## Verificación (Definición de Hecho reforzada)

1. **Unitarias (Vitest):**
   - El hash es canónico y estable.
   - `verifyChain` detecta una alteración.
   - `redact` oculta los secretos.
   - El formato de Bogotá es correcto, incluido el cruce de medianoche UTC→Bogotá.
2. **E2E `scripts/e2e-auditoria.mjs`** (con mocks):
   - Un miembro mueve un lead a Perdido, apaga la IA, responde y edita un contacto. Cada acción aparece con su nombre y la hora de Bogotá.
   - Lía escala por `/api/bot/handoff` y mueve una etapa por `/api/bot/stage`. Aparece como actor "Lía".
   - El modo asesor agenda con `X-Actor` y aparece "Asesor 57310…".
   - Un mensaje `manual_reply` por webhook aparece como "WhatsApp (teléfono)".
   - El miembro recibe 404 en `/auditoria` y `/api/audit`. Con la bandera apagada, el owner también.
   - Un `UPDATE audit_event` directo en la base de datos falla por el trigger.
   - "Verificar" muestra la cadena íntegra.
   - El CSV trae las columnas esperadas.
   - Un fallo forzado de `recordAudit` no impide mover la etapa (camino infeliz).
3. **Gate técnico:** `pnpm typecheck && pnpm lint && pnpm build && pnpm test`, y los e2e existentes siguen en verde.
4. **En vivo en Login** (después del deploy autorizado):
   - Con la cuenta owner abro Auditoría y veo los movimientos del 19-nov.
   - Un cambio real de prueba aparece al instante con la hora correcta.
   - Con la cuenta de Shirli no aparece nada.

## Tareas

1. [x] Esquema, migración `0019_auditoria` con trigger de inmutabilidad, `ids.ts` con `aud`.
   El historial de etapas se importa en el **primer registro** de la organización (dentro del mismo candado), no en SQL: así la cadena de hash la calcula el mismo código que la verifica.
2. [x] `src/server/audit/*`: `flag`, `record` (+ contexto `AsyncLocalStorage`), `redact`, `chain`, `routes`, `query`. Pruebas en `tests/unit/audit.test.ts`.
3. [x] Puntos únicos: `stage-history.ts` (mover y crear lead), `applyHandoff`, los echos del teléfono (WA, IG y Messenger).
4. [x] Rutas: en vez de tocar ruta por ruta, `withAuth` registra **toda** mutación con sesión (`server/audit/routes.ts`), salvo que ya se haya registrado un evento específico. Abrir una conversación (`markRead`) no se registra. En `/api/bot/*` el actor se fija al validar la key (`requireBotKey`), y se registran handoff, plantilla, citas, reinicio y ficha.
5. [x] Inicios de sesión correctos y fallidos (`api/auth/[...all]`), sin la contraseña.
6. [x] `/api/audit` (lista, `?verify=1`, `?format=csv`) y Ajustes → Auditoría (`/settings/audit`), visible solo para el owner. La exportación también queda registrada.
7. [x] Nea: `X-Actor: asesor:<wa_id>` en `operator_booking`, con su prueba (510 en verde).
8. [x] `scripts/e2e-auditoria.mjs`: 34/34 en verde.
9. [x] `.env.example` y el mapa de `CLAUDE.md`.
10. [ ] Deploy (con autorización): `AUDITORIA=on` solo en el vocero-app de Login, deploy del CRM y de Nea. Verificación en vivo.

**Camino infeliz:** `recordAudit` nunca lanza. Si falla, la acción del CRM sigue, el error queda en el log y el contador aparece en la pantalla.

## Riesgos y límites conocidos

- **Respuestas desde el teléfono:** como el número es compartido, una respuesta escrita en la app WhatsApp Business queda como "WhatsApp (teléfono)" y no a nombre de una persona. La solución organizativa es que el equipo responda desde el CRM.
- **Contraseña del owner:** si alguien más conoce la contraseña de MARKETING LOGINCARGO, también ve la auditoría. Se recomienda que esa cuenta sea solo del administrador.
- **Acceso directo a la base de datos:** alguien con acceso a Postgres en Railway podría desactivar el trigger. La cadena de hash lo deja en evidencia, pero no lo impide. Para blindaje total habría que exportar periódicamente el último hash a un lugar externo. Queda fuera de este alcance.
- **Cambios de Kevin:** el upstream puede tocar los mismos archivos. Los enganches se limitan a una línea `recordAudit(...)` por punto para que los merges sean fáciles.
