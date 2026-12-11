# Auditoría de bugs · PDF y tinta (src/pdf, src/ink, src/screens/pdf*.tsx)

Solo lectura. Ningún archivo de código modificado.

[MEDIA] [lógica] src/pdf/open.ts:36 · tras abrir (`opened = true`) un fallo de lectura de rango se ignora (`if (opened) return`); pdf.js nunca recibe el rango, el render se cuelga y su hueco no se libera (src/pdf/virtual.ts:97 solo libera al terminar `run`). Con 2 colgados el visor deja de renderizar · reportar el error al trabajo que pide el rango y añadir timeout o cancelación a los trabajos · confianza media.

[MEDIA] [lógica] src/screens/pdfs.tsx:44,66 · `thumbQ` es una cola global: un render colgado (mismo origen que arriba) bloquea todas las miniaturas de la biblioteca hasta recargar · aislar cada miniatura con timeout · confianza media.

[MEDIA] [lógica] src/screens/pdf.tsx:702-707 · tras `await pg.getTextContent()` no se mira `signal.aborted`; si el trabajo se canceló durante el await, `stop` ya no se registra, la capa de texto con escala vieja se pinta y `old.forEach(remove)` puede dejar duplicados · comprobar `signal.aborted` después del await y registrar `stop` antes de crear la capa · confianza media.

[MEDIA] [lógica] src/screens/pdf.tsx:91 y 217-218 (flushSave), 161, 202, 462, 497 · escrituras con `void app.vault.write(...)` sin `.catch`: si fallan, la anotación o el progreso se pierden sin aviso y queda un rechazo sin atender · `.catch` con `app.toast(errMsg(e))` y devolver `pendingSave` si falla · confianza media.

[MEDIA] [perf] src/ink/InkLayer.tsx:62-70 y 79 · `repaint` recalcula `outline()` (perfect-freehand) de todos los trazos de la página en cada commit (useLayoutEffect sobre `p.doc`) y en cada fotograma del borrador (`schedule`); el coste acumulado al escribir crece cuadrático. El borrador además llama `eraseStrokes`/`eraseArea` sobre todo el documento por cada sub-paso (líneas 233-239) · cachear el contorno por trazo (WeakMap) y pintar solo el trazo nuevo en `base` · confianza media.

[MEDIA] [visual] src/theme-cristal.css:850 · `.pdf-sticky-btn` mide 30×30 px; el objetivo táctil debe ser ≥ 44 px · área de toque de 44 px (pseudo-elemento o `min-*`) manteniendo el dibujo · confianza alta.

[MEDIA] [visual] src/theme-cristal.css:860 y src/ink/DrawingBlock.tsx:150-154 · `.drawing-resize` mide 14 px de alto y es un separador enfocable; objetivo < 44 px · zona de toque de 44 px sin cambiar la barra visual · confianza alta.

[BAJA] [visual] src/theme-cristal.css:849-850 · `z-index: 4` literal fuera de los tokens `--z-*`; el botón de nota adhesiva usa `#ffd60a` y `#222` fuera de `.glass` (color en la interfaz) · token o justificar la excepción · confianza media.

[BAJA] [lógica] src/screens/pdf.tsx:146 · el cleanup cancela `aspectT` sin escribir: las alturas medidas en los últimos 1,5 s se pierden al salir (solo metadatos reconstruibles) · hacer flush como `flushSave` · confianza media.

[BAJA] [lógica] src/screens/pdfs.tsx:129-130 · la ruta de colisión usa `f.name` sin sanear; el primer intento sí se sanea (`[\\/:*?"<>|#]`) · usar el mismo nombre saneado en ambos casos · confianza alta.

[BAJA] [lógica] src/ink/InkLayer.tsx:231-232 y 254 · el lazo que mueve trazos crea un `commit` (entrada de deshacer) aunque el desplazamiento sea 0 (`moveStrokes` siempre devuelve un documento nuevo) · comparar dx/dy antes de commit · confianza media.

[BAJA] [lógica] src/ink/model.ts:197-200 · el historial de tinta no tiene tope; cada instantánea conserva su array de trazos durante toda la sesión · tope (p. ej. 200 entradas) · confianza baja (memoria, no se midió).

[BAJA] [lógica] src/screens/pdf.tsx:493-497 · insertar cita: lee la nota, espera (isNexusPath) y reescribe el texto leído; si el editor de notas guarda entre ambos pasos, sus cambios se pisan · releer justo antes de escribir o usar la vía de escritura del editor · confianza baja.

[BAJA] [perf] src/screens/pdf.tsx:366, 595, 731 y src/screens/pdfs.tsx:180 · `.map` sin `key` en listas que cambian (Preact recrea nodos) · añadir `key` · confianza alta.

Revisado: src/pdf/{annots,library,open,text,virtual}.ts, src/ink/{model,InkLayer,InkSurface,DrawingBlock}.tsx, src/screens/pdf.tsx, src/screens/pdfs.tsx, reglas de escritura (app.vault es SafeVault), `beforeunload` (ninguno), `title=` nativo (ninguno), CSS de objetivos táctiles de las clases de tinta y PDF.
No revisado: pruebas e2e y comportamiento real de pdf.js/Safari (no se ejecutó nada), `useKeyScope` con varias barras abiertas a la vez, y `src/lib/perf`, `src/io/extract.ts` (carga de pdfjs) salvo lo que llaman estos archivos.
