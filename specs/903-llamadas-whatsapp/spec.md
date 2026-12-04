# 903 — Llamadas de WhatsApp desde el CRM (Logincargo)

> Módulo propio de David Caro (serie 900). Bandera `LLAMADAS`, apagada por
> defecto. No se reporta a upstream. **Estado: código de la primera versión escrito y probado con el simulador (3-dic-2026). Falta el número de llamadas (fase 0) y la prueba real (fase 1).**

## Para qué

Que un asesor llame por WhatsApp a un cliente desde su chat en el CRM, con
micrófono y audífonos en el navegador, tenga o no tenga el número del cliente.
Cada llamada queda registrada en la conversación.

**Lía no llama ni contesta llamadas.** La voz con IA queda fuera
([investigación del 19-nov](../../entregables/investigacion-llamadas-whatsapp-lia.md)).

## Lo verificado el 2-dic-2026

| Dato | Fuente |
|---|---|
| El número del CRM (+57 318 1604146) **no sirve para llamar por API mientras esté en coexistencia**: «Voice and video calls: Not supported» | [Meta, coexistencia](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users) |
| **Colombia ya no exige permiso previo** en los números elegibles (modelo por calidad): se puede llamar salvo que el cliente haya rechazado o revocado el permiso permanente. Arranca en 1.000 intentos cada 24 h. Corrige la investigación del 19-nov | [Meta, llamadas del negocio](https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/business-initiated-calls) |
| Se puede llamar solo con BSUID: `to` se omite si va `recipient` | Misma página |
| El BSUID solo sirve dentro del mismo portafolio de Meta | [Meta, BSUID](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids) |
| El límite de 2.000 destinatarios es **del portafolio**, compartido por todos sus números | [Meta, límites](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits) |
| El portafolio ya tiene otro número registrado: **+57 318 9414600**. No envía eventos a LoginApp | Cuenta de Meta |
| LoginApp está publicada y el portafolio tiene método de pago. Falta suscribir el campo `calls` | Cuenta de Meta |
| 371 contactos con identidad en el CRM: 301 con teléfono y 70 sin él; 356 tienen un ID de usuario guardado | BD de Login |
| Poca respuesta o mala valoración de los clientes hace que Meta restrinja las llamadas | [Meta, ajustes](https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/call-settings) |

**Límite confirmado** (captura de WhatsApp Manager, 2-dic-2026): 2.000
conversaciones nuevas por día y se pueden añadir más números.

**Sin verificar:** si +57 318 9414600 está en la app de un celular, si el número
de llamadas es elegible para el modelo por calidad y la tarifa en COP.

## Cómo funciona

```
Asesor (navegador) ──oferta de audio──► CRM ──POST /{número}/calls──► Meta ──► cliente
        ▲                                ▲                              │
        │◄─ evento SSE + respuesta SDP ──┘◄── Nea (relay) ◄── webhook calls
        └──────────── audio directo WebRTC navegador ↔ Meta ────────────┘
```

El audio no pasa por el CRM: no hace falta un servicio nuevo ni una dependencia.
El token de WhatsApp nunca llega al navegador.

## Alcance de la primera versión

1. **Botón «Llamar»** en el encabezado del chat, solo en WhatsApp. No aparece en
   conversaciones de prueba del Laboratorio, y el servidor también las rechaza.
2. **Panel de llamada:** llamando / en curso con cronómetro / terminada, con
   silenciar y colgar. Sigue visible si el asesor cambia de chat. Si cierra la
   pestaña, el CRM cuelga.
3. **Sin número:** si hay teléfono se llama a ese; si no, por BSUID. Sin ninguno
   de los dos, el botón explica por qué no se puede.
4. **Permiso:** en Colombia no hace falta pedirlo. Si Meta responde 138006 (el
   cliente lo revocó), el asesor ve el motivo y la llamada fallida queda en el chat.
5. **Registro en el chat:** quién llamó, resultado (contestó, no contestó,
   rechazó, falló) y duración. También en Auditoría.
6. **Errores claros:** micrófono bloqueado, sin permiso, límite diario (138037),
   método de pago. Una llamada que no conecta se corta sola y nunca queda colgada.
7. **Quién escriba al número de llamadas** (por ejemplo, tras una perdida) recibe
   un mensaje fijo con el enlace al WhatsApp principal, y lo que escribió queda en
   su chat. Hoy el CRM descartaría ese mensaje. Lía no contesta en ese número.

**Llamadas entrantes:** se rechazan solas y queda en el chat «El cliente llamó…
 devuélvele la llamada».

**Segunda versión:** recibir llamadas en el CRM y llevar las llamadas a Resultados
y al informe de gerencia. Mientras tanto el ícono de llamada del número queda
oculto (`DISABLE_ALL`), para que nadie llame y no le contesten.

**Fuera:** voz con IA, grabación y transcripción (requieren aviso y autorización
de datos personales), video.

## Diseño técnico

- **Configuración:** `LLAMADAS=on` y `LLAMADAS_PHONE_NUMBER_ID`. Reutiliza el
  token cifrado que ya existe; el usuario del sistema `vocero-crm` debe tener
  asignada la cuenta de ese número.
- **Tabla `wa_call`** (migración 0021): organización, conversación, contacto,
  usuario, `wa_call_id` UNIQUE, dirección, estado monotónico, inicio, fin,
  duración, error.
- **Rutas con sesión:** `POST /api/calls`, `GET /api/calls/[id]`,
  `POST /api/calls/[id]/terminate`. La respuesta SDP solo la lee el asesor que
  llamó. El navegador consulta el estado cada segundo mientras dura la llamada
  (no por SSE). Una llamada que sigue timbrando a los 75 s se cierra como «sin
  respuesta». La auditoría guarda «llamada.iniciada» y «llamada.colgada», sin el SDP.
- **Webhook:** campo `calls` en `api/webhooks/wa/[webhookToken]`, enrutado por el
  número de llamadas. Los eventos repetidos o desordenados no retroceden el estado.
- **Nea:** ya reenvía el cuerpo crudo al CRM. Con `IGNORE_PHONE_NUMBER_IDS` = el
  id del número de llamadas, no abre turno con lo que le escriban ahí. Pendiente
  de revisar en la fase 1: que un evento `calls` no espere detrás de una cola
  atrasada del relay.
- **Degradación:** con la bandera apagada, las rutas dan 404 y no hay botón. Si la
  API de llamadas falla, los mensajes siguen igual.

## Fases

| Fase | Entrega | Necesita |
|---|---|---|
| 0. Número | Número en Cloud API (no en app), en el mismo portafolio, límite ≥ 2.000, campo `calls` suscrito y llamadas activadas | David |
| 1. Prueba mínima | Una llamada real desde el navegador al celular de David, y otra solo con BSUID. **Si no funciona, se para aquí** | Fase 0 |
| 2. Módulo | Alcance de la primera versión | Fase 1 |
| 3. Verificación | Simulador de llamadas en wa-mock y E2E: contesta, no contesta, rechaza, sin permiso, sin micrófono, Laboratorio, bandera apagada | Fase 2 |
| 4. Piloto | Shirli, una semana, con leads calificados | Autorización de despliegue |

## Riesgos

- **Otro número en la pantalla del cliente.** Conviene que tenga el mismo nombre y
  foto, y que Shirli avise por chat antes de llamar.
- **Restricción por poca respuesta.** Solo leads que escribieron y están calificados.
- **Red de la oficina.** Un firewall estricto puede bloquear el audio; se prueba en
  la fase 1. Si pasa, haría falta un servidor TURN.

## Decisiones pendientes

1. **¿Qué es +57 318 9414600?** Si nadie lo usa en la app de un celular, es el
   candidato. Si está en una app, hay que sacarlo de ella o conseguir otro.
2. **¿Quién puede llamar?** Propuesta: todos los usuarios del CRM.

## Hecho (3-dic-2026)

- Migración `0021_llamadas` (tabla `wa_call`), bandera y servicio en `src/server/calls/`.
- Rutas `/api/calls`, webhook `calls` y mensajes al número de llamadas.
- Botón «Llamar» y barra de llamada (`src/components/inbox/wa-call.tsx`), renglones en el hilo.
- wa-mock: `POST {número}/calls` y `/api/dev/wa-mock/call-event`.
- Pruebas: `tests/unit/llamadas.test.ts` y `scripts/e2e-llamadas.mjs`.
- Nea: `IGNORE_PHONE_NUMBER_IDS` con su prueba.

**Para activarlo** (después de la fase 0): `LLAMADAS=on` y `LLAMADAS_PHONE_NUMBER_ID` en el CRM;
`IGNORE_PHONE_NUMBER_IDS` en Nea; en Meta, llamadas activadas con el ícono oculto y el campo
`calls` suscrito.
