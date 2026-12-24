# 076 — La IA vuelve sola

Adaptada de kevinrivm/vocero-crm (076). **Estado**: implementada.
Pruebas: `tests/unit/la-ia-vuelve-sola.test.ts`, `scripts/e2e-la-ia-vuelve.mjs`.

## Problema

Con la 068, contestar desde la Bandeja pausa la IA. Sin vuelta automática, esa
pausa dura hasta que alguien se acuerde de reactivarla.

## Comportamiento

- Agente → «Cuándo vuelve la IA»: horas sin que el equipo escriba (1 a 720).
  Vacío = nunca. Una instalación existente queda en «nunca»; una nueva, en 24.
- La vuelta ocurre **con el siguiente mensaje del cliente**, no con un reloj.
- Al apagar la IA de un chat se elige 1 hora, hasta mañana (9:00 del negocio) o
  indefinida.
- **Nunca vuelve** por hostilidad, en una pausa indefinida, con el contacto en
  pausa (`contact.ai_paused`), en conversaciones de prueba, ni si no hay quien
  conteste (agente apagado y sin `BOT_API_KEY`).
- Cada vuelta queda en la auditoría (`conversacion.ia_volvio`).
- `GET /api/bot/context` suma `humanAttention`: lo que se dijeron el equipo y el
  cliente desde la última respuesta de la IA. Es aditivo. Lía lleva su propia
  memoria y sin esto podría contradecir lo acordado.

## Diferencias con upstream

- Sin tabla `ia_vuelta` ni renglón en el hilo (dependen de la 054): la bitácora
  900 cumple ese papel. Sin API v1 ni MCP.
- `humanAttention` viaja en el contexto, porque aquí no hay despacho (036).

## Límite conocido

Si el CRM tarda en guardar el mensaje más de lo que Lía espera (4 s), ella lee
todavía la pausa y calla ese turno; contesta en el siguiente.
