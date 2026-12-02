# 902 — Informe comercial digital en PDF para gerencia (Logincargo)

> Módulo propio de dev-bahari (serie 900). Se apoya en los bloques de 901
> (calidad, inversión) y 019 (ventas, agente). No se reporta a upstream.

## Para qué

Que gerencia pueda responder en 2 minutos dos preguntas:
- **¿La inversión en pauta trae el cliente que buscamos?**
- **¿Estamos aprovechando a los que escriben?**

La pregunta original de gerencia: «ver si la inversión está inclinada al objetivo que apuntamos, si se está capitalizando quienes llaman, quienes preguntan».

## Decisiones (David, 1-dic-2026)

| Tema | Decisión |
|---|---|
| Frecuencia | **Semanal**: lunes a domingo (hora de Bogotá) contra la semana anterior. Como las cifras semanales son pequeñas (~1-2 reuniones por semana), cada número lleva al lado el **acumulado desde el 14-oct**. Con muestra chica, las tasas se marcan así en vez de presentarse como firmes. |
| Conclusiones | Las escribe David antes de descargar. El CRM propone un **borrador editable** a partir de los datos. |
| Nombres | **Solo cifras.** El PDF circula y no lleva nombres de contactos ni de empresas. |
| Llamadas | **Se deja para después.** El informe dice explícitamente «las llamadas entrantes aún no se miden». |
| Quién lo genera | Solo el dueño (rol owner), igual que la Auditoría. |
| Formato | Una o dos páginas A4. Botón «Descargar informe» en Resultados, que usa la semana elegida (por defecto, la última completa). |

## Contenido

### Página 1. Resumen («¿vamos bien?»)

1. **Encabezado:** marca de Logincargo, «Informe comercial digital», semana (ej. «24 – 30 nov 2026»), fecha y hora de generación (Bogotá).
2. **Resumen en 3 frases**, armado con los datos. Ejemplo: «Se invirtieron $X. Llegaron N contactos por anuncios, de los cuales el Y % eran clientes potenciales. Se agendaron Z reuniones y se cerró W cliente».
3. **Seis tarjetas.** Cada una muestra la cifra de la semana, el cambio contra la semana anterior (↑/↓ %) y el acumulado desde el 14-oct:
   - Inversión
   - Contactos por anuncios
   - Prospectos reales
   - Reuniones agendadas
   - Clientes
   - Costo por reunión
4. **Embudo:** Contactos → Calificados (Interesado) → Reunión → Cliente, con el % de paso entre etapas. Contactos de la semana.
5. **Calidad del público:** barra apilada (reales / se fueron sin respuesta / no eran clientes) y debajo el detalle por categoría: busca empleo, ofrece vehículo o servicios, fuera de cobertura, servicio que no hacemos, no le interesó, no contesta.

### Página 2. Detalle y acción («¿por qué y qué hacemos?»)

6. **Inversión:**
   - Gasto por día de la semana (barras) y por campaña.
   - Costo por conversación, por prospecto real, por calificado, por reunión y por cliente.
   - Las campañas que no traen conversaciones (alcance) se muestran aparte y no entran en los costos.
7. **Anuncios:** por anuncio, contactos, % de prospectos reales, % de ruido y costo por prospecto real. Ordenados de mejor a peor.
8. **Seguimiento (fugas):** el estado al cierre de la semana, solo en cifras.
   - Interesados sin movimiento.
   - Reuniones sin movimiento.
   - Nuevos que dejaron de escribir (más de 3 días).
9. **De dónde nos escriben:** las ciudades de origen más frecuentes, según la ficha de Lía. Muestra demanda fuera de cobertura, que puede ser una oportunidad.
10. **Atención de Lía:** % de conversaciones respondidas, tiempo de primera respuesta (mediana), cuántas pasaron a una persona y qué resolvió (agendó, orientó o escaló).
11. **Conclusiones y próximos pasos:** el texto de David (borrador propuesto, editable).
12. **Pie:** «Fuente: CRM Logincargo y Meta Ads. Las llamadas entrantes aún no se miden.»

## Estado (1-dic-2026)

**Desplegado en Login (2-dic-2026).** Corregido el mismo día: (a) quien llegó a Interesado o más cuenta como prospecto real aunque esté callado (categoría `calificado`, también en Resultados); (b) cada semana se mide a su cierre, así que no cambia al abrirla otro día; (c) «Seguimiento a hoy» muestra el estado actual. La ficha del agente y las citas canceladas después no guardan historia.

**Archivos:**
- `src/server/analytics/informe.ts`: arma la semana, la semana anterior y el acumulado, el resumen y el borrador.
- `src/app/api/analytics/informe` (GET, solo owner y con la bandera).
- `src/app/informe/page.tsx` + `src/components/results/informe-client.tsx`: página sin menú lateral, tema claro forzado y estilos `@page A4`. El salto a la página 2 va antes de «Inversión».
- Acceso «Informe para gerencia» en el encabezado de Resultados.

**Decisión de implementación:** «Reuniones» = citas de sesión agendadas en la semana (no canceladas). El costo por reunión y por cliente usa esas mismas cifras de las tarjetas.

**Pruebas:**
- Unitarias: semanas de lunes a domingo y borrador de conclusiones.
- E2E en `scripts/e2e-resultados-login.mjs`, 44/44: incluye que no salgan nombres de contactos, 404 para colaboradores y que reunión tenga una sola definición.
- PDF real generado con el motor de impresión de Chrome: 2 páginas A4 correctas.

## Fuera de alcance (por ahora)

- Registro de llamadas: es un desarrollo aparte, pendiente de decidir.
- Envío automático por correo (la Constitución II no permite meter email en el núcleo; sería un conector opcional).
- Informe mensual o de rango libre: el mismo motor lo permitiría después, cambiando solo el periodo.

## Notas técnicas (para el plan)

- Reutiliza `qualityBlock`, `spendBlock`, `salesBlock` y `botBlock` con el periodo semanal. No hay consultas nuevas salvo la serie del acumulado.
- El PDF sale de una página `/results/informe` con estilos de impresión: gráficas en SVG/HTML (las mismas de Resultados) y `window.print()` → «Guardar como PDF». No hace falta una dependencia nueva ni un servicio externo.
- El borrador de conclusiones son reglas sobre los datos (ej.: «el X % del ruido es fuera de cobertura»), no un LLM: es reproducible y no depende de un proveedor.
