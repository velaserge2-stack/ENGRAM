# Enlaces internos entre notas: estado actual y propuesta de renombrado

Solo lectura del código en `/home/user/engram-tabs` (rama de trabajo). Líneas aproximadas.

## Hallazgo central
`moveNotes` ya acepta `rel: Map<ruta, nuevoNombre.md>` y `notemove.tsx` ya pasa `{...items, title}` (campo «Título» en la hoja
Mover, `fileName()` línea 15, `runNoteMove` línea 31). Es decir, **renombrar ya existe como «mover con otro nombre»**,
pero `refsRewriter` solo repara referencias por RUTA. Todo lo que resuelve por TÍTULO (`[[Título]]`) o por nombre se rompe al
cambiar el nombre del archivo (al mover solo cambia la carpeta y el título sigue igual, por eso nunca se notó).
Falta además: marcadores (`.app/bookmarks.json`) no se reescriben ni al mover (bug existente).

## (a) Tabla de referencias

| Referencia | Resuelve por | Dónde | Mover | Renombrar |
|---|---|---|---|---|
| `[[Título]]`, `[[Título\|alias]]`, `[[Título#ancla]]` (render) | título (nombre de archivo sin `.md`) | `src/md/render.ts:50-52` emite `<a class="wl" data-wl href="#/notas/<título>">`; `src/screens/notes.tsx:142-148` (`idx.titles.get(lower)`, **gana la última** en duplicados, `Map` en `model.ts:148`) | OK | **Se rompe** |
| `[[Materia/Tema/Nota]]`, `[[notes/…]]`, con `.md`/`#`/`\|` | ruta | `rewriteNoteRefs`/`refsRewriter` `src/notes/move.ts:47-100` | reescrito | Se rompe si no se reescribe la forma con ruta (cambia el último segmento) |
| `![[nota]]` (embed de nota/diagrama) | título o ruta sin `notes/` | `render.ts:44-49` (enlace `wl`); `src/diagrams/embed.ts:20-30` (`norm` NFC+minúsculas, título o ruta) | OK por título; ruta: la regex `\[\[` de move **no cubre `![[`**: sí cubre, porque `(\[\[)` casa dentro de `![[` | **Se rompe** por título |
| `wikilinks()` / backlinks / grafo | título (minúsculas) | `src/notes/model.ts:137-158`; `matchesNotAfter(...,/!/)` excluye `![[…]]` de backlinks | OK | Backlinks rotos |
| `[texto](notes/M/N.md)` (también `%20`) | ruta | `move.ts:63-66,82` | reescrito | Reescribir (la forma `encodeURI`) |
| `<!-- src: notes/…md#pN -->` en tarjetas | ruta | `move.ts:67`; párrafo `#pN`: `src/notes/sources.ts:12-32` (solo reordena N, no ruta) | reescrito | Reescribir ruta |
| Vínculos calendario `engrama://note/<clave>` | `id` → ruta → nombre → último segmento | `src/lib/links.ts:56-69`; reescritura `move.ts:156-170` | `id` intacto; ruta reescrita | Con `id`: OK. Sin `id`: clave ruta (reescribir; ya se hace) y clave nombre/título (**no** se reescribe: hay que añadirlo) |
| `id:` del frontmatter | id corto, solo si ya vinculó | `links.ts:78-86` (`ensureFileId`), `buildLinkIndex` `links.ts:88-96` | no cambia | No cambia; **no tocar** |
| Paneles `nota` del lienzo (`.app/spaces/*.json`, `arg = ruta[#frag]`) | ruta | `rewriteSpaces` `src/data/move.ts:115-128`, uso `move.ts:172-178` | reescrito | Reescribir |
| Historial `.app/history/<ruta>/` | ruta | `move.ts:~135` (mueve carpeta) | viaja | Viaja (mismo código) |
| Marcadores `.app/bookmarks.json` (array de rutas) | ruta | `notes.tsx:62,113,1070,1090` | **NO se reescribe (bug)** | Se rompe (se filtra en silencio `notes.tsx:335`) |
| Stickies `notes/Stickies/<id>.md`; Tareas `notes/Tareas.md` | ruta fija / id de archivo | `src/stickies/model.ts:18`, `src/tasks/parse.ts:11`, `stickies/tile.tsx:79,81` (hash por ruta) | n/a | Renombrar Tareas.md rompe el add-on (excluir/avisar); stickies por id: no renombrar desde aquí |
| Hash de navegación `#/notas/<ruta>` | ruta o título | `notes.tsx:142-148`, `chat/cites.ts:17` (citas por ruta, efímeras) | URL vieja deja de resolver (aceptable) | Igual |
| Citas del Asistente (`resolveNote`) | título/ruta del turno | `src/chat/cites.ts:8`, `conv.tsx:49` | efímeras | efímeras |
| Anotaciones PDF / pdfs.json | ruta del PDF, no de nota | `src/pdf/annots.ts`, `library.ts` | no aplica | no aplica |
| `[[…]]` en mazos (`decks/*.md`) | título/ruta | `move.ts:140` recorre `decks/` además de `notes/` | reescrito | Reescribir también ahí |
| Caché de textos / índice | firma del listado | `src/notes/textcache.ts:54` (`noteTexts(vault, files, strict)`) | se invalida sola por firma | igual |
| Plaud | no guarda enlaces a notas (solo crea la nota, `model.ts:361`) | — | — | — |

Nota: la regex de `rewriteNoteRefs` ya dice (comentario `move.ts:51-53`) que `[[Título]]` sin carpeta no se reescribe porque
«el resolvedor no encuentra `[[Materia/Nota]]`»; en renombrado eso debe invertirse: la forma sin carpeta SÍ cambia.

## (b) Reutilizar el flujo de move.ts (un solo lote, con deshacer)

Firmas existentes (no inventar nombres nuevos):
- `moveNotes(vault, paths: string[], dest: string, clash: NoteClash='rename', rel?: Map<string,string>, log: Undo=[]) => Promise<{undo: Undo; moved: [string,string][]}>` — envuelve `batch(vault, tx => moveNotesIn(...))` (`move.ts:121`). Un solo diario `vault.batch`, todo o nada.
- `refsRewriter(moved: [string,string][]) => (text: string) => string` (`move.ts:68`). `rewriteNoteRefs(text, from, to)` (`:47`) es la versión de una pareja.
- `undoMove(vault, log: Undo): Promise<void>` en `src/data/move.ts:31` (también un `batch`, orden inverso). `type Undo = UndoOp[]` (`move`/`write` con `before`).
- `rewriteSpaces(vault, log, fix)` (`data/move.ts:115`); `noteTexts` (`textcache.ts:54`); `withSuffix` (`vault/paths.ts`).
- UI: `runNoteMove(app, items: NoteItems, dest, clash, current)` (`screens/notemove.tsx:31`), `NoteItems.title?` (línea 14).

Plan: renombrar = `moveNotes(vault, [path], dirDe(path), 'rename', new Map([[path, `${nuevoTitulo}.md`]]), undo)`. Ya hace: mover
archivo + historial, reescribir referencias por ruta en notes/ y decks/, calendario y lienzo, todo en un lote, y devuelve `undo`.
Con `dest` = carpeta actual sin parte `notes/` (`noteDir('')` = `notes`; para el Diario `Diario`). Choque de nombre:
`'rename'` añadiría « (2)»: para renombrar conviene **abortar con error** si `exists(to)` (ver caso mayúsculas abajo).

## (c) Propuesta mínima

1. En `moveNotesIn`, detectar renombrados: `base(from) !== base(to)` ⇒ `titleMoves: [oldTitle, newTitle][]` (sin `.md`). Cuando solo cambia carpeta, comportamiento actual intacto (no se toca ningún `[[Título]]`).
2. Extender `refsRewriter` con un cuarto mapa `title` (solo para renombrados) que reescribe `[[Viejo]]`, `[[Viejo|alias]]`, `[[Viejo#ancla]]`, `![[Viejo]]` (y `[[Viejo.md]]`) → nuevo título, con lookahead `(?=[\]#|])` ya usado. Si el enlace tenía forma con ruta, reescribir solo el último segmento (ya lo hace el mapa `wiki`: `b` y `b2` contienen el nuevo nombre).
3. **Comparación insensible a mayúsculas/NFC**: los títulos se resuelven con `lower()` (notes.tsx) y `norm` NFC+lower (embed, links). La regex de título debe ser `i` y normalizar NFC; para reescribir, conservar el resto (alias/ancla) tal cual. Escapar con `esc`.
4. **Títulos duplicados** (misma base en carpetas distintas): `[[Título]]` es ambiguo hoy (gana la última del listado). Regla segura: reescribir `[[Viejo]]` solo si el `Viejo` es **único** entre las notas (contar bases antes de mover). Si hay duplicado, NO reescribir la forma por título (no se sabe a cuál apuntaba), reescribir solo las formas con ruta, y mostrar aviso «N enlaces ambiguos sin cambiar». Opcional: tras el renombrado, si el viejo título queda único en otra nota, los enlaces siguen resolviendo a esa (sin cambio).
5. **No reescribir dentro de código**: hacer `rewrite` por segmentos: dividir el texto en fences (```` ``` ````/`~~~`, línea a línea, y diagramas ```` ```mapa ````) y código en línea (`` `…` ``) y aplicar solo al resto. Hoy `refsRewriter` sí toca fences (bug latente, también en mover); aplicar la misma protección en ambos. Saltar también el frontmatter salvo valores que ya sean enlaces (no es necesario; no tocar).
6. **`id:` del frontmatter**: no leerlo ni escribirlo. Si ya existe, los `engrama://note/<id>` siguen válidos y el id no cambia. Los `engrama://note/<clave>` por ruta ya se reescriben (`move.ts:160`); añadir la clave por **nombre**: `p.key` igual a título viejo (NFC/lower) o a `noExt(a)` ⇒ `makeUri('note', nuevaRuta)` (se prefiere la ruta, que resuelve por `links.ts:63`). Nunca generar `id` (regla «solo al vincular»).
7. Reescribir `.app/bookmarks.json` (lista de rutas) en el mismo lote con `write(vault, log, ...)` — también corrige el mover actual.
8. Frontmatter `materia/tema` no cambia (solo cambia el nombre). Primer `# Título` en el cuerpo: opcional, no tocar (el título real es el nombre de archivo). Excluir de renombrar: `notes/Tareas.md`, `notes/Stickies/*`, nombres con `safeSegment` inválido (usar `safeSegment` de `model.ts:42`, y reutilizar `reservedFolderName`).
9. **FS insensibles** (Safari OPFS/FS Access sobre APFS): cambio solo de mayúsculas ya está resuelto en `moveNotesIn` (`caseOnly`, vía temporal `.mv` en `move.ts:~130`). Los `exists(to)` devuelven true con la propia nota; no usar `exists` para detectar choques al renombrar, usar `vault.list(dir)` con coincidencia exacta de nombre (como hace el código) y, para choque real insensible (`Nota.md` vs `nota.md` existentes en otra), abortar.
10. UI: ya existe el campo Título en `MoveSheet`; añadir toast con **Deshacer** (`undoMove(vault, undo)`) y el conteo de enlaces actualizados (`moved` + notas tocadas). Tras escribir: `app.changed('notes')`.

### Riesgos
- Falsos positivos de la regex por título (`[[A]]` dentro de código o de otra sintaxis): mitigado con segmentación (5).
- Duplicados: se dejan enlaces sin reescribir; avisar.
- Rendimiento: ya es una pasada por texto con `noteTexts` (caché); la regex de título añade una alternativa más, coste despreciable. Compilar una vez por lote.
- Diario (`notes/Diario/AAAA-MM-DD.md`): nombres con significado de fecha; bloquear renombrar.
- El título del hash viejo `#/notas/<título>` deja de resolver tras el renombrado (aceptable).
- Rutas con `|`/`#`/`]` en el título nuevo: `safeSegment` los saneará; verificar que el nuevo título no rompe la sintaxis `[[ ]]` (prohibir `[`, `]`, `|`, `#`, `^` en el nombre).
- Undo recupera archivos y textos exactos porque el log guarda `before`; el undo con `batch` es todo o nada.

## (d) Casos de prueba Vitest sugeridos (`tests/notes-rename.test.ts`, vault en memoria)
1. Renombrar `notes/A/Viejo.md`→`Nuevo.md`: `[[Viejo]]`, `[[Viejo|alias]]`, `[[Viejo#ancla]]`, `![[Viejo]]` en otra nota pasan a Nuevo; alias/ancla intactos.
2. Forma con ruta: `[[A/Viejo]]`, `[[notes/A/Viejo.md]]`, `[texto](notes/A/Viejo.md)` y `%20` → nueva ruta.
3. Fences y código en línea: `[[Viejo]]` dentro de ```` ``` ````, ```` ```mapa ```` y `` `…` `` queda igual; el de fuera cambia.
4. Mover solo de carpeta no toca `[[Título]]` (regresión del comportamiento actual).
5. Título duplicado (`notes/A/Viejo.md` y `notes/B/Viejo.md`): `[[Viejo]]` no se reescribe; `[[A/Viejo]]` sí; el resultado reporta ambiguos.
6. Mayúsculas: `[[viejo]]`/`[[VIEJO]]` se reescriben; cambio solo de mayúsculas (`Viejo`→`viejo`) usa temporal y no pierde la nota ni choca consigo misma.
7. `id:` existente conservado byte a byte; nota sin `id:` sigue sin `id:` (frontmatter idéntico, solo cambian líneas de enlace); `engrama://note/<id>` intacto.
8. Calendario: evento con `engrama://note/Viejo` (clave por nombre) y por ruta → `engrama://note/notes%2FA%2FNuevo.md`; con id sin cambio.
9. Panel de lienzo `{type:'nota', arg:'notes/A/Viejo.md#frag'}` → nueva ruta con `#frag`; `.app/bookmarks.json` actualizado.
10. `<!-- src: notes/A/Viejo.md#p3 -->` en un mazo → nueva ruta con `#p3`.
11. Atomicidad y deshacer: `undoMove(vault, undo)` restaura archivo, historial, textos y calendario byte a byte; un fallo a mitad (inyectar error en `write`) deja el vault sin cambios (diario por lote).
12. Choque: renombrar a un nombre existente en la carpeta aborta sin cambios; nombres con `[`, `]`, `|`, `#` rechazados; `Tareas.md` y Diario rechazados.
13. Idempotencia: renombrar y deshacer dos veces deja textos idénticos al original; `refsRewriter([])` identidad.
