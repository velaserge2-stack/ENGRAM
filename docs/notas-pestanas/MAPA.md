# Mapa para pestañas de notas y renombrar (solo lectura)

Líneas aproximadas (`~`) donde no verifiqué el rango exacto.

## 1. src/screens/notes.tsx y src/screens/notes-layout.css

- `notes.tsx:104-121` `useNotes()`: lista con `walk(vault,'notes')`, `linkIndex`, `noteTexts`, marcadores `.app/bookmarks.json`; reactivo a `app.version` y `app.notesVersion`.
- `notes.tsx:123-214` `Notes({route})`: pantalla. Ruta = `props.route`; `path` = `notes/<route>` (l.142); `resolved` resuelve `[[wikilink]]` por título (l.146-151). Estado de abierta = derivado de la URL, no de `useState`.
- `notes.tsx:140-141` `creating` nace de `+nueva…` en la ruta; `notes.tsx:110-136` `+diaria` crea y hace `location.replace(href('notas',…))`.
- `notes.tsx:172` abrir desde búsqueda: `pendingFind.path/q` + `go('notas', …)`.
- `notes.tsx:159-170` buscador: `notesIndex.query` con debounce 120 ms.
- `notes.tsx:176-210` render: `NoteTree` (`current={resolved}`), `NoteEditor key={resolved}` (remonta al cambiar nota), o `NotesHome` si no hay ruta.
- `notes.tsx:216-225` `NotePanel({path})`: mismo editor en el lienzo (usa `useNotesUI` propio, sin tree).
- `notes.tsx:226-231` `NewNotePanel`.
- `notes.tsx:478-526` `NewNote`: título en `useState` (l.484), input (l.505), tipo nota/mapa/flujo/diagrama (l.510). Crea vía `createNote` de `create.ts`.
- `notes.tsx:267-387` `NoteTree`: árbol, selección múltiple `picking` (l.273), menú `menu {item, el}` (l.275), arrastrar (`usePressDrag`), `dropFolder` (l.294-298), `trashPicked` con deshacer (l.300-315).
- `notes.tsx:388-422` `NewFolder`; `notes.tsx:423-438` `TrashSheet` (restore/purge).
- `notes.tsx:439-477` `NotesHome` (estado vacío sin nota: se muestra cuando `resolved` es null).
- `notes.tsx:759-1218` `NoteEditor({path,data,ui,setUi,overlay,embedded?})`:
  - `text` = `useState(noteStore.peek)` (l.762); carga/suscripción `noteStore.subscribe/load` (l.843-847); `useSettled` (l.749-758) para el bloque de diagramas.
  - `set(t, kind)` (~l.893-899): único punto de escritura: `hist.record` + `noteStore.set`.
  - `saver = { flush }` (l.768) para forzar guardado antes de mover/borrar.
  - `hist` = `createHistory` (`notes/history.ts`): deshacer/rehacer del editor.
  - `find` desde `pendingFind` (l.769).
  - `go` sin cambios: `state.tsx:107`.
  - Papelera de la nota: l.1096 (`flush` → `trash` → `noteStore.forget` → `app.changed('notes')` → `go('notas')`).
  - Cabecera: `div.row.wrap.glass.panel` (l.1076-1078): materia › tema en `.foot`, `<h1>{meta.title}</h1>` (l.1079) = único sitio del título (solo lectura; el título se cambia con mover/renombrar, no en línea).
  - Pestañas del inspector `tab` (l.765, botones l.1142).
  - Modo `mode: 'doc' | 'md'` (l.763).
- `notes.tsx:1219-1323` `BlockInput`: bloque en edición (`blocks`), `/` slash y `[[` enlaces.
- `notes.tsx:1378-1442` `ShareNote`; `notes.tsx:1443-1457` `HistorySheet` (versiones).
- `notes.tsx:1458-1512` `PromptSheet`; `notes.tsx:1513-1530` `CardFromNote`.
- `notes.tsx:51-58` hook global `onNoteSaved`: `snapshot` (historial) + `notesIndex.upsert` con ~1 s de retardo.
- `notes.tsx:62-68` constantes `BOOKMARKS`, `UI_KEY = 'engrama.notesUI'` (localStorage).
- `notes.tsx:70-87` `useNotesUI()`: preferencias de vista (explorer, inspector, explorerW, width, barFolded) en localStorage, no en la bóveda.
- `notes.tsx:89-97` `useWidth()`: `innerWidth` reactivo; `overlay = width<1100`, `narrow = width<760` (l.146-ish).
- `notes.tsx:100-102` `setNotesFull(on)`: solo `document.body.classList` `notes-full`; l.156 lo apaga al desmontar; l.857-858 `toggleFull` en el editor.
- Cerrar nota / estado vacío: no hay "cerrar pestaña"; se quita la ruta (`go('notas')`, l.1096 y l.312-313) y `resolved` null → `NotesHome`.
- Indicador «sin guardar»: NO existe en `notes.tsx` (rg sin resultados para `pending`/`saving`/`sin guardar`). Solo aviso de fallo: `onNoteSaveFailed` (store.ts:22-24) + `markPendingSave` (`vault/errinfo`).
- Enrutado: `src/screens/router.tsx:17` lazy import; `router.tsx:43` `case 'notas': <Notes route={rest}/>`. Hash-based (`href('notas', …)`).
- `notes-layout.css:2-13` variables: `--bar-top` (l.6, distinto si `is-phone`), `--eb-h: 52px` (l.7), `--bars-bottom` (l.9), `body.notes-full { --bar-top: … 58px }` (l.13).
- `notes-layout.css:15-17` `.editorbar` sticky en `top: var(--bar-top)`; `.note-panel .editorbar { top:0 }` (l.16); móvil l.17.
- `notes-layout.css:19` `.note-panel .find-bar`.
- `notes-layout.css:23` `.notes-exit` (botón salir de pantalla completa).
- `notes-layout.css:25-28` ancho inspector `.insp-over` / `.tree-over`.
- `theme-cristal.css:473-476` `body.notes-full` oculta topbar, rail, dock, tree, divider, banner; `.notes` pasa a 2 columnas; `.doc` altura mínima.
- `chat/chat.css:12` oculta `.gx-dock`, `.gx-mini`, `.chat-fab` en `notes-full`.
- Clases base `.notes` (grid con `cols` inline l.173), `.note-panel` (~ en NotePanel), `.tree`, `.doc`, `.note-ed`.
- Modo teléfono: `html.is-phone` en CSS (`notes-layout.css:17,32`); JS `narrow` (`width<760`). Tree en `.tree-over` cuando `narrow`.
- Creación: no se pide materia/tema en el primer paso de `NewNote` (ver `create.ts`); título obligatorio (`required`, l.505).

## 2. src/notes/move.ts, model.ts, create.ts

- `model.ts:42-55` `safeSegment(s)`: limpia segmentos de ruta. `model.ts:56-62` `notePath(materia,tema,title)`.
- `model.ts:63-67` `listNotes`; `model.ts:73-76` `listFolders`; `model.ts:68-72` `foldersFrom`; `model.ts:78-82` `reservedFolderName`.
- `model.ts:89-112` `buildTree(notes, extra)` → `{tree, loose, daily}`.
- `model.ts:18-22` `DAILY = 'Diario'`, `FOLDER_MARK = '.carpeta'`; `model.ts:24-40` `NoteMeta`/`noteMeta(path)`.
- `model.ts:186-207` `snapshot(vault,path,text,at,minGap=5min)` historial en `.app/history`.
- `model.ts:216-224` `trash(vault,path,now)` → `.app/trash/<ts>/…`; `model.ts:225-233` `trashMany` (devuelve `{stored,path}[]`); `model.ts:234-243` `trashList`; `model.ts:244-253` `purge`; `model.ts:254-262` `purgeAll`; `model.ts:263-272` `restore(vault,stored,path)`.
- `move.ts:24` tipo `NoteClash = 'rename'|'replace'`; `move.ts:30` `noteDir(dest)`.
- `move.ts:36-45` `noteFolders(paths, extra)`: carpetas destino (sin Diario).
- `move.ts:47-66` `rewriteNoteRefs(text, from, to)`: reescribe `[[ruta]]`, `](ruta.md)`, `<!-- src: -->`. Clave para renombrar sin romper enlaces.
- `move.ts:68-~80` `refsRewriter(moved)`; `move.ts:107-~120` `noteClashes(vault,paths,dest)`.
- `move.ts:121-123` `moveNotes(vault,paths,dest,clash,rel?,log)`: envuelve en `batch` (un diario).
- `move.ts:124-197` `moveNotesIn`: por nota `to = noteDir(dest)/rel ?? basename`; choque `rename` (« (2)») o `replace` (la existente a papelera); solo cambio de mayúsculas vía temporal; reescribe referencias; devuelve `{undo, moved}`.
- `move.ts:201-203` `moveNoteFolder`; `move.ts:204-220` `moveNoteFolderIn`: mueve carpeta con su `.carpeta`.
- Undo: `data/move.ts:25` tipo `Undo = UndoOp[]`; `data/move.ts:31` `undoMove(vault, log)`; helpers `write/remove/move` en `data/move.ts:41-52` (log de operaciones inversas).
- Renombrar = mover a la misma carpeta con nuevo nombre: `notemove.tsx:113` `renamed = clean(title) !== single`; `notemove.tsx:131` `target`; `notemove.tsx:171` llama `mover.go({…items, …})`. Botón «Renombrar» en `notemove.tsx:67-77` (`clash` 'rename').
- `notemove.tsx:95` `runNoteMove(app, items, dest, 'rename', current)`; `useNoteMover` (`notemove.tsx:84`); `MoveNotesSheet` (`notemove.tsx:102`).
- `create.ts:6-16` interfaz `NewNote` (materia, tema, titulo, kind, template, tags, texto, extra).
- `create.ts:~17-21` `freePath(exists, materia, tema, title)`: añade « (2)», « (3)»…
- `create.ts:~26-31` `noteFileText(n, now)`; `create.ts:~33-36` `planNote` (vista previa sin escribir).
- `create.ts:~38-42` `createNote(vault, n, now)`: nunca sobrescribe; escribe con `vault.write`.
- `create.ts:~44-53` `createFolder` (errores `vacio`, `reservado`, `existe`); `create.ts:~55-63` `removeEmptyFolder` (solo marcadores, `batch`).
- Quién emite `app.changed('notes')`: `screens/notes.tsx` l.135, 296-297, 305, 312, 399, 431, 500, 1096 (papelera de nota, borrar). `app.tsx:223` decide: `'notes'` sube solo `notesVersion`. Fuera de notas: `state.tsx:36-43` (contrato). Otros que tocan notas: `screens/notemove.tsx` (vía `runNoteMove`), `chat/preview.tsx:169` (`objetivo === 'nota'`).
- Sin `app.changed` directo en `move.ts`/`model.ts`: quien llama es responsable.

## 3. Índice de búsqueda, mapa, textcache y referencias

- `notes/search-client.ts:53-61` `notesIndex` = `{reset, upsert, remove, query}`; `search-client.ts:11` tipo `Op`; `search-client.ts:32` espejo `mirror`; delega en Worker.
- `notes/search.worker.ts:5` `onmessage` (ops `reset|upsert|remove|query`).
- `notes/search.ts:26-28` `fold`/`tokenize`; `search.ts:43` `SearchDoc`; `search.ts:45` `createIndex` (minisearch); `search.ts:65` `findHits`; `search.ts:85` `snippet`.
- `notes/search-core.ts:7-10` `Filters`, `Result`, `searchCore`.
- Actualización: `notes.tsx:54-57` `onNoteSaved` → `notesIndex.upsert` con 500 ms extra. `notes.tsx:159-170` `reset(data.texts)` al cargar datos.
- Al mover/borrar: no hay `notesIndex.remove` en `notes.tsx` (rg: solo `store.ts`/`search-client` definen `remove`); revisar que el índice se reconstruya con `notesIndex.reset` por cambio de `data` (`notes.tsx:162`). Punto a vigilar al renombrar.
- Mapa del grafo: `screens/graph.tsx` recibe `notes`, `idx`, `texts`; se monta en `notes.tsx:1149` solo si `tab === 'graph'`.
- `notes/textcache.ts:15` `STORE = 'notas'` (IndexedDB); `textcache.ts:21-30` `open()` (no-op si demo); `textcache.ts:53` `noteTexts(vault, files, strict)`: caché por firma del listado.
- Referencias al mover: `move.ts:107` y `rewriteNoteRefs` (l.47). Texto de tarjetas con origen `nota#pN`: `notes/sources.ts:11` `remapSources`, llamado desde `notes.tsx` `keepSources` (~l.900).
- Mover también toca calendario: `move.ts:27` `CAL = 'calendar/estudio.ics'`; `move.ts:174-188` reescribe `.ics` con los bloques movidos.
- `notes/store.ts:1-95` `noteStore`: un `Entry` por ruta (`text`, `listeners`, `saver`, `closed`); `set` (l.~52) `schedule` + notifica; `subscribe` (~l.62-70) flush al último listener; `load`; `peek`; `pending`; `flush`; `refresh` (l.83-91, relee si no hay cambios); `forget(path)` (~l.92-101: flush, dispose, `closed` si hay paneles).
- `store.ts:26-40` `saverFor` → `vault.write` + `afterSave` (no para `decks/`); `store.ts:22-24` `onNoteSaveFailed`.
- `lib/autosave.ts:2` doc: debounce 500 ms + guardado al ocultar página; `autosave.ts:12` `createAutosave(save, delay=500)`; `autosave.ts:43` setTimeout.

## 4. Ajustes de interfaz y cachés

- `lib/settings.ts:6` `SETTINGS_PATH = '.app/settings.json'` (en la bóveda, no localStorage).
- `lib/settings.ts:110` `defaultSettings()`; `lib/settings.ts:164` `mergeSettings(raw)`; `lib/settings.ts:229` `loadSettings(vault)`; `lib/settings.ts:238` `serializeSettings(s)`.
- Preferencias de la vista Notas (ancho, explorador, barra): `localStorage['engrama.notesUI']` (`notes.tsx:67`, 70-87). Por dispositivo; no en bóveda.
- Marcadores: `.app/bookmarks.json` (`notes.tsx:62`).
- IndexedDB: solo `notes/textcache.ts` (caché de textos, `STORE='notas'`, l.15-30). Otros: `vault/open.ts` y `demo/guard.ts` (no notas).

## 5. Menú contextual, pulsación larga, atajos

- `ui/pressdrag.tsx:12` `pressArmed()`; `pressdrag.tsx:14` `usePressDrag({onMenu, onDrop, label})`: pulsación larga = menú, arrastrar = mover. Usado por `NoteTree` (`notes.tsx` ~l.277-285, `pd.bind`).
- `ui/overlay.tsx:12` pila `stack`; `:17` `top()`; `:21` `onKey` (Escape); `:43` `useLayer(close, {modal, el})`; `:70` `Portal`; `:78` `Popover({anchor, onClose, role, label})`. Menú de nota: estado `menu` en `notes.tsx:275`, abrir con `Popover`/capa de overlay.
- `lib/keys.ts:9` `Scope` incluye `'editor'`; `keys.ts:12-70` `ACTIONS`; grupo «Editor»: `keys.ts:51-64` (`editor.bold` … `editor.fold`, `mod+z`/`mod+shift+z` = undo/redo). `keys.ts:71` `RESERVED`; `keys.ts:74` `KEYMAP_PATH='.app/atajos.json'`; `keys.ts:77` `parseConfig`; `keys.ts:138` `resolve(cfg, scopes, b, pending)`.
- Para registrar atajo nuevo: añadir `{id, scope:'editor', keys}` en `ACTIONS` (`keys.ts:12`) y su texto en i18n; manejo en `notes.tsx` (`editor` scope, ver `editorbar.tsx` acciones `Action` l.26).
- Acciones del editor: `notes.tsx:977-1060` `switch` sobre `a.k` (undo l.981, formato, listas, tablas).

## 6. Tests y e2e de notas

- Vitest (`tests/`): `notes.test.ts`, `notestore.test.ts`, `notemove.test.ts`, `move.test.ts`, `notes-purge.test.ts`, `notesearch.test.ts`, `notes-io.test.ts`, `audit-notes-io.test.ts`, `notaspro-a.test.ts`, `fix-w6-notas.test.ts`, `md.test.ts`, `fix-md-w3.test.ts`.
- e2e (`e2e/`): `notaspro.mjs`, `notes-perf.mjs`, `ui-audit-notas.mjs`, `barra.mjs` (barra del editor), `anotador.mjs` (lienzo/anotador), `glass-perf.mjs`.
- `package.json` scripts: `e2e:notaspro` (`node e2e/notaspro.mjs`), `e2e:notas-perf` (`node e2e/notes-perf.mjs`), `e2e:uiaudit-notas` (`node e2e/ui-audit-notas.mjs`), `e2e:barra` (`node e2e/barra.mjs`), `e2e:papelera` (`node e2e/papelera.mjs`, existe). Lista de scripts en `package.json` ~l.15-58.
- CI: `.github/workflows/ci.yml`: `npm ci` (l.20), `npm test` (l.21), `npm run build` (l.22), bloque `run: |` con `BROWSER=webkit npm run e2e…` (l.24-~38). Para incluir un e2e de notas, añadir `BROWSER=webkit npm run <script>` en ese bloque.
- Nota: `e2e/papelera.mjs` sí existe. CI tiene 12 líneas `BROWSER=webkit npm run …` en el job de test; ninguna es de notas (`rg` sin resultados para notaspro/notes-perf/barra/uiaudit-notas en ci.yml).
