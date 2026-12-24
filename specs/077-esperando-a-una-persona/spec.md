# 077 — Esperando a una persona

Adaptada de kevinrivm/vocero-crm (077). **Estado**: implementada.
Pruebas: `tests/unit/esperando.test.ts`, `scripts/e2e-esperando.mjs`.

## Regla (en un solo sitio: `src/server/inbox/esperando.ts`)

Un cliente espera a una persona cuando se cumplen las cuatro:

1. La IA no le va a contestar: traspaso abierto o IA en pausa en ese chat.
2. Lo último es suyo. La despedida de la IA al escalar no cuenta como respuesta,
   ni una nota interna.
3. Escribió después de la última respuesta del equipo.
4. Todavía se le puede contestar con texto libre (24 h en WhatsApp; 7 días en
   Instagram y Messenger).

La espera cuenta desde su **primer** mensaje sin respuesta.

## Lo que se ve

- Bandeja: pestaña «Esperando», ordenada por espera, y los minutos en la fila.
- Cintillo en cualquier pantalla con cuántos esperan y cuánto lleva el que más.
- Aviso con sonido a los 15 minutos, una vez por espera y por persona.
- Ajustes → Avisos: cada persona elige cintillo y aviso, solo el aviso, o nada.
  Se guarda en su cookie; no afecta al resto.

## Diferencias con upstream

Página propia en Ajustes (aquí no existe Apariencia, 062). Sin
`?filter=esperando`, API v1 ni MCP.
