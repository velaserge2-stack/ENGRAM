# Auditoría de bugs · src/diagrams (Haiku, solo lectura)

[MEDIA] [lógica] src/diagrams/mermaid.ts:37 · Timeout de 15 s resuelve `renderMermaid` pero `lib.render` sigue corriendo; la cola avanza y puede haber dos renders concurrentes (el comentario de la línea 13 dice que no lo son). · Esperar el render real (o marcar la cola como ocupada hasta que termine) antes de liberar el siguiente trabajo. · confianza media

[MEDIA] [perf] src/diagrams/export-pdf.ts:146-150 · Modo raster: todas las teselas PNG se incrustan y quedan en memoria de pdf-lib hasta `pdf.save()`; presupuesto de 64 Mpx y tope de 50 MB solo al final. Riesgo de memoria en iPad. · Guardar/serializar por página o liberar teselas tras `embedPng`; reducir el presupuesto en Safari. · confianza media

[MEDIA] [lógica] src/diagrams/export-ui.tsx:80-81 y 14-19 · Si `navigator.share` falla (no AbortError) se llama a `download()` dentro de `.catch`, es decir fuera del gesto del usuario; Safari puede bloquear el `a.click()`. · Descargar solo si `share` no existe o llamar a `download` desde un botón de respaldo visible. · confianza media

[BAJA] [lógica] src/diagrams/handles.tsx:97-105 · Los listeners `pointermove/up/cancel` se añaden a `el` sin cleanup en desmontaje: si `Handles` se desmonta en mitad del arrastre, no se restaura el DOM del nodo ni se libera la captura. · Añadir `useEffect` cuyo cleanup llame a `end(…, false)`. · confianza media

[BAJA] [regla] src/diagrams/diagram.css:192 y 203 · `z-index: 1` y `z-index: 2` literales (regla: z-index solo con tokens `--z-*`). Son apilados locales del tablero, no capas flotantes. · Usar tokens o documentar la excepción en el CSS. · confianza alta

[BAJA] [regla] src/diagrams/editor.tsx:112 · Texto de confirmación construido por concatenación de fragmentos traducidos (`tx('diag.confirmar_eliminar') + nombre + tx('…_fin')`): el orden de palabras falla en en/fr. · Una sola clave con marcador `{name}` vía `t()`. · confianza alta

[BAJA] [regla] src/diagrams/editor.tsx:112,115,135,142,155-171 · Patrón `tx(clave, 'texto español')` con fallback en español literal en el código (también `toolbar.tsx:13`, `canvas.tsx:67`). Las claves existen en es/en/fr (verificado para las estáticas), así que el fallback sobra y duplica el texto fuera de `src/i18n`. · Usar `t()` directo. · confianza alta

[BAJA] [visual] src/diagrams/diagram.css:239 · `.exp-pdf input[type=checkbox]` de 22 px dentro de `<label class="row">` (export-ui.tsx:127). El objetivo táctil de 44 px depende de la altura de `.row`, que no comprobé. · Dar `min-height: 44px` a la etiqueta. · confianza baja

[BAJA] [perf] src/diagrams/edit.ts:220-222 · `doc.edges.find` dentro de `l.edges.some` dentro de un bucle por línea: O(líneas × aristas²). Con 300 nodos es pequeño, pero evitable con un mapa por id. · Construir `Map` de aristas una vez. · confianza media

[BAJA] [perf] src/diagrams/print.ts:11-31 · `beforeprint` recalcula parse + medida + SVG de cada diagrama montado de forma síncrona. Sin tope de número de diagramas en la nota. · Limitar o cachear por firma del texto. · confianza baja

No revisé: el interior de `edit.ts` (aplicación de ediciones e inversos, casi 470 líneas), `inline.ts`, `layout.ts` (solo búsqueda de bucles anidados), ni `parse.ts`/`serialize.ts` a fondo; tampoco medí rendimiento en navegador ni ejecuté tests.
No revisé en detalle: `view.tsx` (solo `useFontsTick`), `toolbar.tsx` (posicionamiento con visualViewport), `embed.ts` y la sanitización de `![[diagrama]]`; no ejecuté `npm run e2e:diagramas` ni `e2e:mermaid`.
