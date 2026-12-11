# Auditoría de bugs · triaje (PLAN.md §2)
Hallazgos ALTA/MEDIA y BAJA de confianza alta, verificados leyendo el código citado. BAJA de confianza media o baja: sin triar (PLAN §2.3), siguen en `<area>.md`.
Prioridad: P0 datos/SafeVault/FSRS/XSS · P1 función rota o bloqueo · P2 perf medible · P3 visual/regla menor.

## Confirmados (46)
| id | P | ruta:línea | bug · arreglo mínimo |
|---|---|---|---|
| B-vault-1 | P0 | src/data/ops.ts:25,40 | `appendCard`/`setDeckMeta` leen-modifican-escriben sin cerrojo: dos altas simultáneas en mazo cerrado pierden una tarjeta · `serialFile(vault, deckPath, …)` como extra.ts:35 |
| B-vault-2 | P3 | src/data/ops.ts:16 | `createDeck`: `exists` y luego `write`; doble toque con el mismo nombre sobrescribe · `serialFile` sobre `base` |
| B-vault-3 | P2 | src/data/move.ts:289 | `moveCardsIn` hace `parseDeck` por tarjeta (+ `removeBlock`:140) y concatena `dest`: O(k·n) · parsear una vez, quitar bloques de abajo arriba, `adds.join` |
| B-vault-4 | P2 | src/vault/handle-fs.ts:146 | `list()` hace `getFile()` en serie por archivo · `Promise.all` en tandas de ~32 |
| B-vault-5 | P3 | src/data/collection.ts:230 | `archive.json` = `null`/número: `cid in archive` lanza TypeError y `loadCollection` falla · si no es objeto, `{}` |
| B-vault-6 | P3 | src/vault/paths.ts:20 | `encodeURIComponent` lanza `URIError` con surrogates sueltos · try/catch → `VaultError('invalid-path')` |
| B-vault-7 | P3 | src/vault/safe.ts:166,229,302,357; batch.ts:172; handle-fs.ts:236,342-370; memory.ts:51,117; paths.ts:11-23 | mensajes de `VaultError` en español llegan a la UI vía `techLine` · claves `t()` (es/en/fr) solo para los que se muestran |
| B-notes-1 | P1 | src/screens/notes.tsx:1570,1604 | PromptSheet «Aceptar» y CardFromNote «Añadir» sin guardia síncrona: doble toque añade la tarjeta dos veces · `busy` en ref antes del `await` |
| B-notes-2 | P1 | src/screens/notes.tsx:305-310 | `trashPicked` no hace flush; `noteStore.forget` escribe lo pendiente en la ruta vieja y resucita la nota · `await noteStore.flush(p)` de cada ruta antes de `trashMany` |
| B-notes-3 | P1 | src/screens/notes.tsx:1137 | `onImage` usa `blocks` del render previo tras `await saveImg`: lo tecleado mientras se guarda se pierde · recalcular con `noteStore.peek(props.path)` tras el await (el caso :1025 lee `cur.value`, está bien) |
| B-notes-4 | P3 | src/screens/notes.tsx:1110 | marcador escribe desde `props.data.bookmarks` viejo: dos marcas seguidas (pestañas) pierden una · releer `.app/bookmarks.json` justo antes de escribir |
| B-notes-5 | P1 | src/notes/textcache.ts:81-83 | lectura tolerante fallida (`''`) se guarda en caché con su firma: la nota queda vacía en búsqueda/vínculos/grafo · no hacer `put` si la lectura falló |
| B-notes-6 | P1 | src/notes/move.ts:220-225 | reescribe enlaces en disco; una nota abierta con guardado pendiente los pisa (`refresh` la omite, store.ts:99) · si `noteStore.peek(p)!==null`, aplicar `rewrite` en memoria + `noteStore.set`/`flush` (como `appendCard`) |
| B-notes-7 | P2 | src/stickies/tile.tsx:36-40 | relee todas las stickies en serie en cada `notesVersion` · `noteTexts` (textcache) o `Promise.all` |
| B-notes-8 | P2 | src/notes/io.ts:594 | `htmlToMarkdown`: `<img src="data:…">` pegado queda como base64 dentro del `.md` · regla turndown: guardar en `media/` con callback (notes.tsx:1206) o descartar |
| B-notes-9 | P3 | src/theme-cristal.css:376-377 | celdas `.eb-grid button` de 28 px · 44 px solo bajo `@media (pointer: coarse)` |
| B-notes-10 | P2 | src/screens/notes.tsx:1143 | `diagramFence`/`blockEmbed` devuelven objetos nuevos por render: el `memo` de `ViewBlock` nunca acierta en esos bloques · memorizar por texto del bloque (Map/LRU) |
| B-notes-11 | P2 | src/notes/format.ts:407 | `paraMap` O(n²) (`findIndex` por párrafo) · `Map<texto, índices[]>` |
| B-notes-12 | P3 | src/notes/io.ts:279 | `wrapSpans` descarta espacios iniciales: sangría de código perdida en el PDF · conservar espacios al inicio en bloques `fMono` |
| B-notes-13 | P3 | src/notes/tabsbar.tsx:136; src/tasks/tile.tsx:21 | promesas sin `.catch` (rechazo no atendido) · añadir `.catch` |
| B-pdf-1 | P1 | src/pdf/open.ts:36 (+virtual.ts:97, pdfs.tsx:44) | fallo de lectura de rango tras abrir se ignora: pdf.js espera para siempre, el hueco de la cola (2) no se libera y `thumbQ` se bloquea · reintentar una vez; si falla, `task.destroy()` y avisar |
| B-pdf-2 | P2 | src/screens/pdf.tsx:702 | sin `signal.aborted` tras `await getTextContent()`: capa de texto vieja o duplicada · `if (signal.aborted) return;` tras el await |
| B-pdf-3 | P1 | src/screens/pdf.tsx:91 (+161,202,462) | `void app.vault.write` sin catch: anotaciones perdidas sin aviso · `.catch` → `app.toast(errMsg(e))` y devolver `pendingSave` |
| B-pdf-4 | P2 | src/ink/InkLayer.tsx:62-70 (outline en model.ts:72) | `repaint` recalcula `outline()` de todos los trazos en cada commit/fotograma · caché `WeakMap<Stroke,{w,poly}>` en `outline` |
| B-pdf-5 | P3 | src/theme-cristal.css:850 | `.pdf-sticky-btn` 30×30 · `::before` inset -7px |
| B-pdf-6 | P3 | src/theme-cristal.css:860 | `.drawing-resize` 14 px de alto · `::before` vertical hasta 44 px |
| B-pdf-7 | P3 | src/screens/pdfs.tsx:129-130 | ruta de colisión usa `f.name` sin sanear · reutilizar el nombre saneado de :129 |
| B-chat-1 | P2 | src/chat/conv.tsx:80; history.ts:34 | `append` emite por token: re-parseo del markdown completo y re-render de todas las burbujas · agrupar `append` por rAF y `memo(Bubble)` |
| B-diag-1 | P2 | src/diagrams/mermaid.ts:37 | el timeout de 15 s libera la cola con `lib.render` aún corriendo: renders concurrentes · devolver `timeout` pero dejar `chain` esperando al render real |
| B-diag-2 | P3 | src/diagrams/editor.tsx:112 | confirmación armada por concatenación (orden roto en en/fr) · una clave con `{name}` (la aplica el orquestador) |
| B-sim-1 | P1 | src/sim/review.ts:80; simextra.tsx:148 | `acceptInto` añade `origen: ia` tras `origen: nexus`; gana la última y el banco nexus pierde su marca (sin re-sellar, a diferencia de examedit.tsx:50) · no tocar `origen` si es nexus y bloquear «Aceptar» con `bankNexus` |
| B-sim-2 | P1 | src/screens/simextra.tsx:98-105 | `AiSheet.send` no bloquea bancos nexus (copiar sí, :112) · misma condición + `NEXUS_BLOCKED_MSG` |
| B-sim-3 | P3 | src/sim/parse.ts:184,249; draft.ts:21 | `origen: ia` del banco se pierde al editar/reserializar (solo se conserva `nexus`) · conservar la marca `ia` en `Bank` y escribirla en `serializeBank` (clave existente, sin formato nuevo) |
| B-sim-4 | P1 | src/screens/simulacros.tsx:465-469 | `save` tras iniciar `finish` reescribe CURRENT sin `finishedAt`: intento «a medias» duplicado · salir si `finishing.current` |
| B-sim-5 | P3 | src/screens/simulacros.tsx:765 | ImportBank añade opciones sin tope; la 7.ª repite la clave `F` · `disabled` con `MAX_OPTIONS` |
| B-sim-6 | P2 | src/screens/simextra.tsx:97; sim/review.ts:36 | `examples`/`equivalentPrompt`/`qStats` se recalculan en cada tecla · `useMemo` por banco y `n` |
| B-sim-7 | P2 | src/sim/analysis.ts:30-42 | `distractors`: preguntas × intentos × preguntas · indexar respuestas por id una vez |
| B-sim-8 | P2 | src/screens/simulacros.tsx:251-254,592-595 | `pendingCounts` y nexus de Results leen en serie · `Promise.all` (mkCards sigue en serie: `appendCard`) |
| B-ui-1 | P1 | src/ui/kit.tsx:31 | `Row` con `role="button"` sin `onKeyDown`: Enter/Espacio no activan · `onKeyDown` Enter/Espacio con `preventDefault` |
| B-ui-2 | P3 | src/screens/timegrid.tsx:111 | `role="button"` solo con Enter · aceptar también `' '` |
| B-ui-3 | P3 | src/screens/spaces.tsx:154,335 | `innerWidth < 900` en render, no reactivo al girar/redimensionar · hook con `matchMedia('(max-width: 899px)')` |
| B-ui-4 | P3 | src/theme-cristal.css:289 | `.seg button` 34 px · `::before` inset -5px 0 |
| B-ui-5 | P3 | src/theme-cristal.css:292 | `select, .input` 40 px sin área extendida · ver DECISIÓN D-3 |
| B-ui-6 | P2 | src/screens/calendar.tsx:151 | `suggestDeck` recorre todas las tarjetas y ordena en cada render · `useMemo([col, sel, s.timeZone])` |
| B-io-1 | P2 | src/io/import.ts:284-306 | `buildPlan` compara existentes en serie (miles al restaurar) · `Promise.all` con concurrencia 4-8 |
| B-io-2 | P2 | src/io/import.ts:384 | `res.previous` retiene el contenido previo completo (también medios) hasta deshacer · sin lote: el deshacer depende de él; requiere diseño (copia en `.app/tmp`) |

## Descartados
| hallazgo | motivo |
|---|---|
| collection.ts:186 | ya relee justo antes de escribir (:186-187); ventana despreciable |
| collection.ts:244 (podar archive) | podar hace que el siguiente arranque lo re-añada con fecha nueva (`states` aún tiene el ID); tamaño acotado por el historial |
| import.ts:294 (doble descompresión) | ya filtra por tamaño; solo descomprime dos veces si mismo tamaño y distinto contenido |
| assistant.tsx:205 (key por tecla) | es `onChange` (al confirmar), no `onInput`: no se desmonta mientras se escribe |
| diagrams/export-ui.tsx:80 | mismo patrón que io/share.ts y share/sheet.tsx; `<a download>` de blob no requiere gesto; sin reproducir |
| diagrams/export-pdf.ts:146 | ya hay presupuesto 64 Mpx y tope 50 MB; sin medición, especulativo |
| diagram.css:192,203; theme-cristal.css:849 (z-index) | apilado local dentro del componente, no capa flotante (ui-visual acepta los locales) |
| diagrams tx(clave, respaldo) | el texto sí pasa por i18n; el respaldo es limpieza, no bug |
| profile.tsx:88-89 «NEXUS» | marca propia (logotipo de texto), no se traduce |
| `.map` sin `key` (assistant.tsx:192-209, conv.tsx:255, pdf.tsx:366/595/731, pdfs.tsx:180, share/sheet.tsx:184/191) | listas estáticas o nodos sin estado: Preact reutiliza por índice sin efecto visible |
| sim/draft.ts:13 (tope opciones) | `draftQuestion` solo se usa desde examedit, que ya limita; el fallo real es B-sim-5 |
| simulacros.tsx:606-611 (mkCards en serie) | la serie es necesaria: `appendCard` lee-modifica-escribe el mismo mazo |

## DECISIÓN DEL USUARIO (sin lote)
- D-1 · src/i18n/{es,en,fr}.json:147,822,2049,2686: menciones de Safari/iPad/Apple Pencil/iPhone/Mac. ¿Descriptivas permitidas o términos genéricos? (regla de marcas)
- D-2 · src/theme-cristal.css:128,171,172,307,401,413,488: `@media (max-width: 700px)` etc. fuera de `html.is-phone`. Moverlas cambia 601-700 px y puede romper `MODE=compare npm run e2e:phone` = 0 px.
- D-3 · B-ui-5: subir `select/.input` a 44 px cambia la altura en iPad/web (no admite `::before`); requiere aceptar nueva línea base.

## Lotes (archivos disjuntos; un solo dueño por archivo)
| lote | bugs | archivos exclusivos | e2e · skill |
|---|---|---|---|
| L1-vault-data | B-vault-1,2,3,5 | src/data/{ops,move,collection}.ts | `e2e`, `e2e:flows` · systematic-debugging → TDD → surgical-patch |
| L2-notas | B-notes-1,2,3,4,10 | src/screens/notes.tsx | `e2e:tabs`, `e2e:barra`, `e2e:notas-perf` · ídem |
| L3-pdf-tinta | B-pdf-1,2,3,4,7 | src/pdf/open.ts, src/screens/{pdf,pdfs}.tsx, src/ink/model.ts | `e2e:pdf`, `node e2e/pdfvisor.mjs` · ídem |
| L4-sim-ia | B-sim-1,2,3,6 | src/sim/{review,draft,parse}.ts, src/screens/{simextra,examedit}.tsx | `e2e:espera`, `e2e:examenes2` · ídem + security-review (nexus) |
| L5-notas-store | B-notes-5,6,7,13 | src/notes/{textcache,move,tabsbar}.ts(x), src/stickies/tile.tsx, src/tasks/tile.tsx | `e2e:tabs`, `e2e:stickies`, `e2e:tasks` |
| L6-sim-runner | B-sim-4,5,7,8 | src/screens/simulacros.tsx, src/sim/analysis.ts | `e2e:espera`, `e2e:intentos`, `e2e:analitica` |
| L7-ui-io | B-ui-1,2,3,6, B-io-1 | src/ui/kit.tsx, src/screens/{timegrid,spaces,calendar}.tsx, src/io/import.ts | `e2e:design`, `e2e:p10` · break-ui/impeccable (UI) |
| L8-chat-diag | B-chat-1, B-diag-1,2 | src/chat/{conv.tsx,history.ts}, src/diagrams/{mermaid.ts,editor.tsx} | `e2e:chat`, `e2e:asistente2`, `e2e:diagramas`, `e2e:mermaid` · + security-review (chat) |
| L9-vault-core | B-vault-4,6,7 | src/vault/{handle-fs,paths,safe,batch,memory}.ts | `e2e`, `e2e:flows` · TDD |
| L10-notas-io | B-notes-8,11,12 | src/notes/{io,format}.ts + una línea de src/screens/notes.tsx:1206 | `e2e:barra`, `e2e:pdf` · + security-review (pegado HTML) |
| **O-orquestador** | B-notes-9, B-pdf-5,6, B-ui-4 + claves i18n pedidas por L8 (B-diag-2) y L9 (B-vault-7) | src/theme-cristal.css, src/i18n/*.json, graphify-out/ | `e2e:design`, `e2e:glass`, `MODE=compare npm run e2e:phone` = 0 px |

## Orden (máx. 4 simultáneos)
1. Ola 1 (P0/P1): L1, L2, L3, L4.
2. Ola 2: L5, L6, L7, L8 (L8: el orquestador sube la clave `{name}` de B-diag-2 antes de unir).
3. Ola 3: L9 (claves i18n de B-vault-7 por el orquestador), L10 **después de unir L2** (toca notes.tsx:1206; rebase sobre L2).
4. O-orquestador: en serie entre olas, sin trabajadores sobre CSS/i18n; `graphify update .` tras cada fusión.
5. Fuera de lotes: B-io-2 (diseño) y D-1..D-3 (usuario).

## Decisiones del usuario
- D-1: las menciones descriptivas de Safari/iPad/iPhone/Apple Pencil en i18n **se quedan**. Sin cambios.
- D-2: **no** tocar los `@media` de `theme-cristal.css`.
- D-3: **no** subir `select`/`.input`/`.seg button` a 44 px (B-ui-5 y afines: fuera de alcance).
