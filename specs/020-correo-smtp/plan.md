# Correo saliente por SMTP — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Conector opcional de correo SMTP (bandera `CORREO`) para «Olvidé mi contraseña» y el acceso por enlace de las cuentas nuevas del equipo.

**Architecture:** Mismo molde que la atribución (016): `flag.ts` + `settings.ts` en `src/server/mail/`, ruta `/api/settings/mail`, pestaña en Ajustes. Un adaptador único (`send.ts`) sobre `nodemailer`, que con los mocks encendidos guarda en memoria. Los enlaces salen del flujo nativo de Better Auth (`sendResetPassword`); la bienvenida reutiliza ese flujo marcando el contexto con `AsyncLocalStorage`, igual que `runInternalSignup`.

**Tech Stack:** Next.js 15, Drizzle/Postgres, Better Auth 1.6, nodemailer, Vitest, Playwright (E2E).

**Spec:** `specs/020-correo-smtp/spec.md`

## Global Constraints

- `CORREO` encendida con los mismos valores que `ATRIBUCION` (`on, 1, true, si, sí, yes`); se lee por petición.
- Apagada: `/api/settings/mail`, `/forgot-password`, `/reset-password` → 404; nada intenta enviar.
- Contraseña SMTP solo vía `encryptSecret`/`decryptSecret` de `src/lib/crypto`; fuera solo `password_last4`.
- Tope de 15 s por envío (`connectionTimeout`, `greetingTimeout`, `socketTimeout` = 15000).
- Puerto 465 → `secure: true`; cualquier otro → `secure: false, requireTLS: true`.
- Token de enlace: 1 hora (`resetPasswordTokenExpiresIn: 3600`).
- Copy fijo: «Si ese correo tiene cuenta, te enviamos un enlace»; asunto bienvenida «Te dieron acceso a {marca}: crea tu contraseña»; asunto recuperación «Recupera tu contraseña de {marca}».
- Id con prefijo `smtp`. Solo correos a miembros del equipo.

## Review Focus

- Correo con mayúsculas o espacios en `/forgot-password` → igual encuentra la cuenta (Better Auth normaliza; prueba en Task 5).
- Servidor SMTP que acepta conexión y nunca responde → error en ≤15 s, no request colgada (prueba con mock `hang` en Task 2).
- Guardar sin volver a pegar la contraseña (solo cambiar remitente) → conserva la cifrada (Task 3).
- `ENCRYPTION_KEY` cambiada → `status: error`, «vuelve a pegar la contraseña», sin 500 (Task 3).
- Un miembro (no propietario) llama PUT/POST test → 403 y GET sin ningún campo de contraseña salvo `last4` (Task 3).

---

### Task 1: Bandera, tabla y migración

**Files:**
- Create: `src/server/mail/flag.ts`, `tests/unit/correo-flag.test.ts`
- Modify: `src/lib/env.ts` (declarar `CORREO`), `src/lib/db/schema.ts` (tabla `smtpSettings`), `src/lib/db/ids.ts` (`smtpSettings: "smtp"`), `.env.example` (`CORREO=` con guía `#`)
- Create: `drizzle/0015_*.sql` vía `pnpm db:generate`

**Interfaces — Produces:** `parseCorreoFlag(raw?: string): boolean`, `correoEnabled(): boolean`, `correoDisabledResponse(): Response` (404 con el mismo sobre que `atribucionDisabledResponse`), `schema.smtpSettings` con columnas de la spec (Key Entities).

- [ ] Test: `parseCorreoFlag` true para `"on","1","true","si","sí","yes"," ON "`; false para `undefined,"","off","no","2"`.
- [ ] Run `pnpm exec vitest run tests/unit/correo-flag.test.ts` → FAIL.
- [ ] Implementar `flag.ts` copiando la forma de `src/server/attribution/flag.ts`.
- [ ] Tabla `smtp_settings`: `organization_id` único con `onDelete: cascade`; `status` enum `untested|connected|error` default `untested`; `port` integer default 465; `host` default `smtp.hostinger.com`.
- [ ] `pnpm db:generate`; revisar que el SQL solo crea la tabla e índice.
- [ ] Tests PASS; commit `feat(020): bandera CORREO y tabla smtp_settings`.

### Task 2: Adaptador de envío + mock

**Files:**
- Create: `src/server/mail/send.ts`, `src/server/mail/mock.ts`, `src/app/api/dev/mail-mock/route.ts`, `tests/unit/correo-send.test.ts`
- Modify: `package.json` (`nodemailer`, `@types/nodemailer`)

**Interfaces:**
- Produces: `type SmtpConfig = { host: string; port: number; username: string; password: string; fromName: string }`; `type MailMessage = { to: string; subject: string; text: string; html: string }`; `sendMail(cfg: SmtpConfig, msg: MailMessage): Promise<{ ok: true } | { ok: false; reason: string }>` — nunca lanza. `mailMock`: `{ sent: MailMessage[]; mode: "ok" | "fail" | "hang"; reset(): void }` (singleton en `globalThis`).
- `/api/dev/mail-mock`: `GET` → `{ sent }`; `POST {mode}` cambia modo; `DELETE` resetea. Primera línea de cada handler: `mockGuard()`.

- [ ] Tests (con `WA_MOCK_ENABLED=true` vía `vi.stubEnv`): envío ok queda en `mailMock.sent` con `from` = `"Login" <notificaciones@logincargo.com.co>`; modo `fail` → `{ok:false}` con `reason` sin la contraseña; modo `hang` → resuelve `{ok:false}` en <16 s (usar fake timers); `buildTransportOptions({port:465})` → `secure:true`, `{port:587}` → `secure:false, requireTLS:true`.
- [ ] FAIL → implementar. Con `isMockEnabled()` el adaptador usa `mailMock` y no abre sockets. `reason` legible: `EAUTH` → «Usuario o contraseña rechazados por el servidor», `ETIMEDOUT`/`ECONNECTION` → «El servidor de correo no respondió», otro → mensaje del error sin credenciales.
- [ ] PASS; commit `feat(020): adaptador SMTP y mock de correo`.

### Task 3: Configuración guardada + API de Ajustes

**Files:**
- Create: `src/server/mail/settings.ts`, `src/app/api/settings/mail/route.ts`, `src/app/api/settings/mail/test/route.ts`, `tests/unit/correo-settings.test.ts`

**Interfaces:**
- Consumes: Task 1 flag/schema, Task 2 `sendMail`.
- Produces: `getMailView(orgId): Promise<MailView | null>` donde `MailView = { host, port, username, fromName, passwordLast4, status, lastError, lastTestedAt }`; `saveMailSettings(orgId, input: { host; port; username; fromName; password?: string })` (sin `password` conserva la cifrada; exige password si no hay fila); `loadSmtpConfig(orgId): Promise<SmtpConfig | null>` (null si no hay fila o no descifra — en ese caso marca `status: error`, `lastError: "Vuelve a pegar la contraseña"`); `recordResult(orgId, r)`; `sendToTeamMember(userId, build: (brand: string) => MailMessage)` resuelve la org del usuario por `member` y envía con su config.
- Rutas: `GET` (cualquier miembro) → `{ mail: MailView | null, canManage }`; `PUT` owner-only → 403 a miembros; `POST /test` owner-only → envía a `session` email, registra resultado. Todas con `correoDisabledResponse()` si apagada. Zod: `port` 1–65535, `username` email.

- [ ] Tests: GET no contiene `password`, `cipher`, `iv`, `tag` (recorrer claves del JSON); PUT de miembro → 403; PUT sin password con fila existente conserva cipher; descifrado fallido → `loadSmtpConfig` null y status error; flag apagada → 404 en las tres rutas.
- [ ] FAIL → implementar (molde: `src/server/attribution/settings.ts` y `src/app/api/settings/capi/route.ts`).
- [ ] PASS; commit `feat(020): ajustes de correo cifrados y envío de prueba`.

### Task 4: Pestaña Ajustes → Correo

**Files:**
- Create: `src/app/(app)/settings/mail/page.tsx`, `src/components/settings/mail-client.tsx`
- Modify: `src/components/settings/settings-nav.tsx` (`MAIL_TAB` justo después de `ADS_TAB`, prop `correo`), `src/app/(app)/settings/layout.tsx` (`correo={correoEnabled()}`)

**Interfaces — Consumes:** rutas de Task 3.

- [ ] Página: `notFound()` si `!correoEnabled()`. Formulario: servidor, puerto, correo remitente, contraseña (placeholder `••••{last4}` si existe), nombre del remitente (default marca); botones «Guardar» y «Enviar correo de prueba»; badge `Conectado`/`Error`/`Sin probar` y `lastError`. Campos deshabilitados si `!canManage`.
- [ ] `pnpm typecheck` verde; commit `feat(020): pestaña Correo en Ajustes`.

### Task 5: Olvidé mi contraseña

**Files:**
- Create: `src/server/mail/templates.ts`, `src/app/(auth)/forgot-password/page.tsx`, `src/app/(auth)/reset-password/page.tsx`, `tests/unit/correo-reset.test.ts`
- Modify: `src/lib/auth/index.ts`, `src/app/(auth)/login/page.tsx`

**Interfaces:**
- Produces: `resetEmail(brand: string, url: string): MailMessage-sin-to`, `welcomeEmail(brand: string, url: string)`; `runWelcomeEmail<T>(fn): Promise<T>` + `isWelcomeEmail()` en `src/lib/auth/index.ts` (mismo patrón que `runInternalSignup`); `mailReady(orgId?): Promise<boolean>` = flag on && config guardada.
- Better Auth: `emailAndPassword.sendResetPassword: async ({ user, url }) => { void sendToTeamMember(user.id, b => isWelcomeEmail() ? welcomeEmail(b,url) : resetEmail(b,url)) }` (sin `await`: FR-009) — no-op si `!correoEnabled()`. `resetPasswordTokenExpiresIn: 3600`. Agregar `"/request-password-reset"` a `RATE_LIMITED_PATHS`.
- Login: enlace «¿Olvidaste tu contraseña?» solo si `mailReady()` (server component pasa prop).
- `/forgot-password`: `notFound()` si `!correoEnabled()`; llama `authClient.requestPasswordReset({ email, redirectTo: "/reset-password" })`; muestra SIEMPRE el copy fijo. `/reset-password?token=`: nueva contraseña (min 8) → `authClient.resetPassword`; con `?error=INVALID_TOKEN` o token ausente: «El enlace venció o ya se usó» + enlace a `/forgot-password`.

- [ ] Tests: plantillas contienen la URL y el nombre de marca, sin imágenes remotas; con mock, pedir reset de un correo existente deja 1 correo con asunto «Recupera tu contraseña de …»; correo inexistente → 0 correos y misma respuesta HTTP; `"  Ana@X.co "` encuentra la cuenta `ana@x.co`; flag apagada → 0 correos.
- [ ] FAIL → implementar → PASS; commit `feat(020): olvidé mi contraseña por correo`.

### Task 6: Acceso por enlace al crear cuenta de equipo

**Files:**
- Modify: `src/app/api/settings/team/route.ts` (POST), `src/components/settings/team-client.tsx`
- Test: `tests/unit/correo-bienvenida.test.ts`

**Interfaces — Consumes:** `mailReady`, `runWelcomeEmail` (Task 5), `mailMock` (Task 2).
- POST responde `201 { ok: true, email: { sent: true } | { sent: false, reason: string } | null }` (`null` = correo no listo). Envío con `await` aquí (el propietario necesita saber el resultado), vía `runWelcomeEmail(() => auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } }))`; para conocer el resultado, `sendResetPassword` en contexto welcome espera el envío y lo deja en el store del contexto.
- UI: tras crear, además de la temporal: «Te enviamos el enlace a {correo}» o «No se pudo enviar el correo ({reason}): comparte la contraseña temporal». Descripción de la tarjeta: con correo listo, «Le llega un enlace para crear su contraseña; la temporal queda de respaldo».

- [ ] Tests: correo listo + mock ok → 201, `email.sent` true, 1 correo con asunto de bienvenida; mock `fail` → 201 (cuenta creada), `email.sent` false con reason; flag apagada → `email: null`, 0 correos.
- [ ] FAIL → implementar → PASS; commit `feat(020): acceso por enlace a cuentas nuevas`.

### Task 7: Self-test E2E y verificación

**Files:**
- Create: `tests/e2e/us-correo.md`
- Modify: `scripts/e2e-selftest.mjs` (historias 2 y 3 con `/api/dev/mail-mock`), `CLAUDE.md` (fila del mapa: correo → `src/server/mail/`)

- [ ] E2E con `CORREO=on` y mocks: propietario configura correo y prueba → `Conectado`; olvidé contraseña → leer enlace del mock → nueva contraseña → login OK y la vieja falla; crear miembro → enlace del mock → crea contraseña → entra; modo `fail` → la cuenta se crea igual.
- [ ] `pnpm typecheck && pnpm lint && pnpm build && pnpm test` verde; `pnpm test:e2e` verde.
- [ ] Commit `test(020): self-test de correo`. Deploy a Login con `CORREO=on`; prueba real con `notificaciones@logincargo.com.co` (SC-001).
