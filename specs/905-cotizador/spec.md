# 905 — Cotizador Logincargo

> Módulo propio de David Caro (serie 900). Bandera `COTIZADOR`, apagada por defecto.
> No se reporta a upstream. **Estado: código escrito (16-dic-2026).**

## Para qué

Cotizar rápido a un cliente recurrente ("60 pedidos por semana en cajas de 40×30×30")
con el tarifario Logincargo 2026 (PDF MIGCFO01 v01, 06/04/2026), guardar la propuesta en
la ficha del contacto, mandarla por WhatsApp y descargarla en PDF.

## Decisiones del dueño (16-dic-2026)

1. **Peso cobrable** por caja = mayor entre físico y volumétrico; volumétrico = L×A×H cm ÷ 2500
   (400 kg/m³). Kilos con decimales, sin redondear.
2. **Promedio:** se suman los kilos cobrables de todas las cajas del envío, se divide por el
   número de cajas y se cotiza UNA caja promedio; el flete = esa caja × nº de cajas.
   Ej.: 4 cajas que suman 180 kg → 45 kg c/u.
3. **Mercancía (≥ 5 kg):** de 5 a 30 kg, tarifa plena; por encima de 30, cada kilo a kilo
   adicional. Cartagena 45 kg = 10.900 + 15 × 410 = $17.050; 45,25 kg = $17.152,50.
4. **Doc y paquetes (< 5 kg):** la tarifa 1–2 kg cubre hasta 2 kg; desde ahí, kilo adicional doc.
5. **Seguro** (16-dic, corrección del dueño): el valor declarado lo pone SIEMPRE el cliente
   (obligatorio). Hasta $250.000 → $1.200 fijos; por encima → 0,05 % del valor. Confirmado
   el 0,05 % aunque entre $250.001 y $2.400.000 sale menos de $1.200.
6. **Descuento:** 0 / 5 / 10 / 12 / 15 % sobre el flete, no sobre el seguro.
7. **Salida:** guardar ligada al contacto, enviar por WhatsApp, PDF.

## Cómo funciona

- Tarifario como dato en código: `src/lib/cotizador/tarifas-2026.ts`. Cambia una vez al año
  con un commit; sin edición desde la UI.
- Motor puro `src/lib/cotizador/calcular.ts` (+ Zod). Lo usa el cliente en vivo y el
  servidor al guardar: nunca se guardan totales del cliente.
- Tabla `quote` (migración 0024): `input` y `resultado` JSON, consecutivo `COT-AAAA-0001`
  por organización (índice único + reintento).
- API (todo con `withAuth`, queda en la auditoría): `GET/POST /api/quotes`,
  `POST /api/quotes/{id}/send` (texto por `sendText`, respeta ventana de 24 h y el sandbox).
- UI: menú **Cotizador** (`/cotizador`), bloque **Cotizaciones** en la ficha del contacto
  con «Cotizar», propuesta imprimible en `/cotizacion/{id}` (fuera del layout, como 902).

## Degradación

- Bandera apagada: `/cotizador`, `/cotizacion/*` y `/api/quotes*` dan 404; el menú y el
  bloque de la ficha no aparecen. La migración se aplica igual (tabla vacía).
- Ventana de 24 h cerrada al enviar: 409 `window_closed` y la propuesta lo explica; el PDF
  sigue disponible.

## Fuera de alcance

Editar tarifas desde la UI, que el agente IA cotice en el chat, destinos fuera del tarifario.
