# 905 — Cotizador (guion E2E)

Automatizado en `scripts/e2e-selftest.mjs` → `cotizadorChecks`. Con `COTIZADOR=on`:

1. Desde la ficha del contacto, «Cotizar» abre `/cotizador?contactId=…&conversationId=…`.
2. Cartagena, 4 cajas que suman 180 kg (promedio 45 kg → $17.050 c/u), 10 %, valor
   declarado $200.000 (seguro $1.200): $62.580 por envío, 60 envíos/semana; el mes lo
   recalcula el servidor (ignora totales del cliente).
3. Descuento fuera de 0/5/10/12/15 → 422.
4. Guardar asigna `COT-AAAA-0001` y la cotización aparece en la ficha.
5. `/cotizacion/{id}` muestra número y total (Descargar PDF = imprimir).
6. «Enviar por WhatsApp» llega al wa-mock con el número de la cotización.
7. Camino infeliz: conversación ajena → 4xx con mensaje; ventana cerrada → 409 explicada.

Con `COTIZADOR` apagado: `/api/quotes` y `/cotizador` → 404.
