# Feature Specification: Correo saliente por SMTP (conector opcional)

**Feature Branch**: `feat/correo-smtp`

**Created**: 2026-10-03

**Status**: Especificada antes de escribir código.

**Input**: el dueño pide, el 2026-10-03, un módulo de correo en Ajustes
(debajo de Anuncios) con Hostinger como proveedor y credenciales cifradas, para
dos cosas: que una cuenta nueva del equipo reciba su acceso por correo y que
cualquiera recupere su contraseña sin depender del propietario.

**Carril**: ciclo completo (Principio VI). Añade una tabla (`smtp_settings`,
migración nueva), una bandera de despliegue (`CORREO`), una dependencia
(`nodemailer`), dos páginas públicas y un endpoint de Ajustes.

## Contexto

Hoy no hay forma de recuperar una contraseña: `scripts/reset-password.mjs` es
la única puerta y exige acceso a la base. Y una cuenta de equipo se entrega
copiando a mano la contraseña temporal que la pantalla muestra una vez.

El correo es un servicio de terceros: la constitución (Principio II) lo
prohíbe en el núcleo y lo admite solo como **conector opcional** con sus cinco
condiciones. Esta spec lo construye así, con el mismo molde que la agenda
(ADR-002) y la atribución (016).

## Decisiones del dueño (2026-10-03)

- **D1 — Alcance: opción B.** Acceso por correo a las cuentas nuevas del equipo
  + «Olvidé mi contraseña». Nada más en esta versión.
- **D2 — A la cuenta nueva le llega un ENLACE para crear su contraseña**, no la
  contraseña. Es el mismo enlace de la recuperación (vale 1 hora). La
  contraseña temporal se sigue mostrando en pantalla como respaldo.
- **D3 — SMTP propio del negocio, configurado en Ajustes → Correo**, con la
  contraseña cifrada en la base. No variables de entorno ni un proveedor de
  correo transaccional.
- **D4 — Por instancia, detrás de `CORREO=on`.** Login la enciende primero;
  Bahari después, cuando el dueño decida.
- **D5 — Solo correos internos del equipo.** Nunca a contactos ni leads.

Valores de referencia de Hostinger: `smtp.hostinger.com`, puerto `465`, SSL.
Buzón de Login: `notificaciones@logincargo.com.co`. Los dominios de Login y
Bahari ya tienen MX y SPF de Hostinger (verificado el 2026-10-03).

## Alcance

**Entra**:

- Bandera `CORREO` (apagada por defecto) y su pestaña Ajustes → **Correo**.
- Tabla `smtp_settings`, una fila por organización, con la contraseña cifrada.
- Adaptador único de envío (`src/server/mail/`) sobre `nodemailer`.
- Botón «Enviar correo de prueba».
- «¿Olvidaste tu contraseña?» en el login, páginas `/forgot-password` y
  `/reset-password`.
- Correo de bienvenida con enlace al crear una cuenta de equipo.
- Mock de correo del entorno de pruebas tras `dev-guard`.

**Fuera de alcance a propósito**:

| Qué | Por qué no |
|---|---|
| Correos a contactos o leads | D5 y Principio VIII: Vocero es un CRM de WhatsApp. |
| Editor de plantillas | Dos correos fijos no lo justifican. |
| Cola de envío y reintentos | Si falla, la acción de la persona sigue (ver FR-012) y el error queda a la vista; reintentar es volver a pedir. |
| Botón «Reenviar acceso» | «Olvidé mi contraseña» cubre el enlace vencido. |
| Varias cuentas SMTP por instancia | Una instancia = un negocio. |
| Avisos internos por correo (escaladas, resúmenes) | Opción C, descartada para esta versión. |
| Verificación de correo al registrarse | El registro público se cierra con la primera organización. |

## User Scenarios & Testing

### User Story 1 — Configurar el correo (Priority: P1)

El propietario pega los datos de su buzón de Hostinger y comprueba que sale.

**Acceptance Scenarios**:

1. **Given** `CORREO=on`, **When** el propietario abre Ajustes, **Then** ve la
   pestaña «Correo» debajo de «Anuncios», con servidor `smtp.hostinger.com` y
   puerto `465` ya llenos.
2. **Given** datos válidos, **When** guarda, **Then** la contraseña se guarda
   cifrada y la pantalla solo muestra sus últimos 4 caracteres.
3. **Given** datos guardados, **When** pulsa «Enviar correo de prueba»,
   **Then** le llega un correo a SU dirección y la pantalla dice «Conectado».
4. **Given** una contraseña equivocada, **When** prueba, **Then** la pantalla
   dice «Error» con el motivo legible (p. ej. «Usuario o contraseña
   rechazados por el servidor») y no se cuelga más de 15 s.
5. **Given** `CORREO` apagada, **Then** la pestaña no existe y
   `/api/settings/mail` responde 404.

### User Story 2 — Recuperar la contraseña (Priority: P1)

Cualquier persona del equipo recupera su acceso sola.

**Acceptance Scenarios**:

1. **Given** `CORREO=on` y correo configurado, **When** alguien abre el login,
   **Then** ve «¿Olvidaste tu contraseña?».
2. **When** escribe su correo en `/forgot-password`, **Then** recibe un correo
   con un enlace a `/reset-password` que vale 1 hora.
3. **When** pone una contraseña nueva (mínimo 8), **Then** puede entrar con
   ella y la vieja deja de servir.
4. **Given** un correo que no tiene cuenta, **Then** la pantalla responde
   exactamente lo mismo que con uno que sí: «Si ese correo tiene cuenta, te
   enviamos un enlace».
5. **Given** un enlace vencido o ya usado, **Then** `/reset-password` lo dice y
   ofrece pedir otro.
6. **Given** `CORREO` apagada o sin configurar, **Then** el login no muestra el
   enlace y `/forgot-password` responde 404.

### User Story 3 — Acceso por correo a una cuenta nueva (Priority: P1)

**Acceptance Scenarios**:

1. **Given** correo configurado, **When** el propietario crea una cuenta de
   equipo, **Then** a esa persona le llega «Te dieron acceso a <marca>: crea tu
   contraseña» con el enlace de 1 hora, y la pantalla dice «Te enviamos el
   enlace a <correo>» además de mostrar la contraseña temporal.
2. **Given** que el envío falla, **Then** la cuenta se crea igual y la pantalla
   dice «No se pudo enviar el correo (<motivo>): comparte la contraseña
   temporal».
3. **Given** `CORREO` apagada, **Then** la pantalla de Equipo es la de hoy.

### Edge Cases

- **Puerto 587**: STARTTLS obligatorio. `465` = TLS directo. Otro puerto, TLS
  según el servidor, nunca texto plano con credenciales.
- **El servidor no contesta**: 15 s de tope por envío; error, no espera
  infinita.
- **Muchas peticiones de recuperación**: mismo límite que el login (10 por
  10 min por IP), 429 con el mensaje de siempre.
- **El usuario pide recuperar varias veces**: cada enlace nuevo vale; Better
  Auth invalida el token al usarlo.
- **Se apaga `CORREO` con datos guardados**: la fila queda, nada se envía, la
  superficie vuelve a 404. Al encender, sigue configurado.
- **Se cambia `ENCRYPTION_KEY`**: la contraseña no se puede descifrar; la
  pantalla pide volver a pegarla (mismo trato que el token de WhatsApp).

## Requirements

### Functional Requirements

- **FR-001**: `CORREO` acepta los mismos valores de encendido que `AGENDA` y
  `ATRIBUCION`; cualquier otro valor la apaga. Se lee por petición, no al
  construir.
- **FR-002**: Con `CORREO` apagada, `/api/settings/mail`, `/forgot-password` y
  `/reset-password` responden 404, el login no muestra el enlace y crear una
  cuenta de equipo no intenta enviar nada.
- **FR-003**: Solo el propietario guarda o prueba la configuración (403 para un
  miembro). Un miembro puede ver el estado, nunca la contraseña.
- **FR-004**: La contraseña SMTP se cifra con `encryptSecret` (AES-256-GCM,
  `ENCRYPTION_KEY`). Ninguna respuesta de API, evento SSE ni línea de log la
  contiene; solo sus últimos 4 caracteres.
- **FR-005**: Todo envío pasa por un único adaptador (`src/server/mail/`) con
  contrato `send({ to, subject, text, html }) → { ok } | { ok: false, reason }`.
  Nunca lanza hacia quien lo llama.
- **FR-006**: El remitente es `"<nombre del remitente>" <usuario SMTP>`; el
  nombre por defecto es el de la marca de la instancia.
- **FR-007**: Guardar deja `status` en `untested`; cada envío de prueba o
  fallido lo pasa a `connected` o `error`, con `last_error` (texto legible, sin
  credenciales).
- **FR-008**: «Olvidé mi contraseña» usa el flujo nativo de Better Auth
  (`/request-password-reset` y `/reset-password`), con tokens de 1 hora.
- **FR-009**: La respuesta de `/forgot-password` es idéntica exista o no la
  cuenta, y tarda lo mismo en ambos casos dentro de lo razonable (el envío no
  se espera en la respuesta).
- **FR-010**: `/request-password-reset` entra al mismo rate limit por IP que
  `/sign-in/email`.
- **FR-011**: Crear una cuenta de equipo con correo configurado dispara el
  correo de bienvenida (plantilla distinta a la de recuperación, mismo tipo de
  enlace) y la respuesta dice si salió o por qué no.
- **FR-012**: Un fallo de correo jamás impide crear la cuenta ni rompe el
  login. La contraseña temporal se sigue mostrando.
- **FR-013**: Los correos van en español, texto plano + HTML sencillo con el
  nombre de la marca y un botón al enlace. Sin imágenes remotas ni seguimiento.
- **FR-014**: Con los mocks del entorno de pruebas encendidos (`dev-guard`), el
  adaptador no abre conexiones SMTP: guarda los correos en memoria, expuestos en
  `/api/dev/mail-mock` (404 en producción), con un interruptor para simular
  fallo.

### Key Entities

- **smtp_settings** (una por organización): `id` (`smtp_…`),
  `organization_id` (único), `host`, `port`, `username`, `from_name`,
  `password_cipher`/`password_iv`/`password_tag`, `password_last4`, `status`
  (`connected`/`error`/`untested`), `last_error`, `last_tested_at`,
  `created_at`, `updated_at`. Migración aditiva, aplicada con o sin la bandera.

## Constitución — conector opcional (Principio II)

| Condición | Cómo se cumple |
|---|---|
| 1. Apagado por defecto tras bandera | `CORREO`, superficie en 404 sin ella (FR-001, FR-002). |
| 2. Aislado tras adaptador con contrato | `src/server/mail/` (FR-005). |
| 3. Camino sin dependencia y degradación definida | Sin correo, todo funciona como hoy; con correo caído, la cuenta se crea y se muestra la temporal (FR-012). |
| 4. Credenciales del negocio cifradas | FR-004. |
| 5. Verificable apagado y encendido | Pruebas con la bandera en ambos estados y mock con camino infeliz (FR-014). |

## Success Criteria

- **SC-001**: Con el buzón de Login, «Olvidé mi contraseña» → correo → nueva
  contraseña → entrar, en menos de 2 minutos.
- **SC-002**: Una cuenta nueva del equipo crea su propia contraseña sin que el
  propietario le pase ninguna.
- **SC-003**: Ninguna respuesta de API ni log contiene la contraseña SMTP
  (prueba automatizada).
- **SC-004**: Con el SMTP caído, crear una cuenta sigue funcionando (prueba
  automatizada con el mock en modo fallo).
- **SC-005**: `pnpm typecheck && pnpm lint && pnpm build && pnpm test` en verde
  y el self-test E2E con mocks cubre las historias 2 y 3.
