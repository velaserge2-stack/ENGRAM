# Revisión B · lotes L6–L10 (revisor Opus)
Base: `origin/claude/nice-hopper-h4spt8`. Diff leído con el código conectado. Tests nuevos ejecutados en cada worktree (verde). «Falla antes» comprobado contra la base (copia en scratch) para B-sim-7 y razonado para el resto.

## L6 · worktree-agent-a98281e7ebcf57ae5 (B-sim-4,5,7,8) · APROBAR CON CAMBIOS
- B-sim-7 correcto: misma semántica de emparejamiento (`qids` = id ∪ legacy en ambos lados). El test falla en la base (> 1 s) y pasa en 270 ms.
- B-sim-4: la guarda corta los `save` que empiezan después de `finish`. Un `write` en vuelo antes de `finish` queda ordenado por la cola de `SafeVault` (`safe.ts:155-157`), así que no hay carrera nueva. Causa raíz cubierta.
- B-sim-5 y B-sim-8 correctos. `MAX_OPTIONS` = 6 coincide con `'ABCDEF'`, así que el `!` es seguro.
- `e2e/espera.mjs` está fuera del lote, pero el cambio está justificado: 6e53fe0 (ya en la base) quitó la preselección y `simulacros.todos_bancos` = «Todos». Aceptado.
- cb82115 · src/screens/simulacros.tsx:467 · B-sim-4 es P1 y no trae test ni motivo en el commit (PLAN §4.1) · arreglo: un paso en `e2e/espera.mjs` o `e2e/intentos.mjs` que, con el examen terminando (`Terminar` → confirmar), haga clic en una opción y compruebe que `.app/exam-current.json` no existe (o tiene `finishedAt`). Si no es viable, poner el motivo en el mensaje del commit.

## L7 · worktree-agent-a57cd4873e9a6d74c (B-ui-1,2,3,6, B-io-1) · APROBAR CON CAMBIOS
- La sospecha sobre `activateKey` no es un bug. Preact registra el manejador en el propio nodo, así que `currentTarget` es la fila. El foco de `Row` y de `.tg-ev` está en el propio `div` (`tabIndex=0`). Ignorar teclas de controles hijos evita una activación doble y no causa regresión.
- B-ui-3 (`useMedia`) y B-ui-6 (`useMemo` después de todos los hooks y antes de cualquier `return`) son correctos. `s.timeZone` sobra porque `localDay` usa la hora del dispositivo, pero no hace daño.
- dfb188e · src/io/import.ts:308-309 · con concurrencia 6, la rama `f.lazy` (medios de `.apkg`) descomprime hasta 6 Blobs completos a la vez. Antes había 1, y el comentario de la línea 290 dice «nada se retiene»: riesgo de memoria en iPad con medios grandes. Las ramas `f.blob` y `vault.hash` van por trozos y no tienen este riesgo · arreglo: pasar al pool solo los que no son perezosos y los perezosos en serie:
  `const queue = [...seen.values()].filter((f) => !f.lazy);` y, tras el `Promise.all`, `for (const f of seen.values()) if (f.lazy) await one(f);`. Añadir un caso al test con `lazy` que compruebe que su pico es 1.
- a3c783e: B-ui-2 no tiene test propio (usa `activateKey`, que sí está probado). Aceptable.

## L8 · worktree-agent-ac37888b402d90707 (B-chat-1, B-diag-1,2) · APROBAR
- B-chat-1: `emit()` síncrono de `add`/`patch`/`setStatus`/`clear` pone `queued=false`, y el rAF pendiente ya no repite. El fin de turno llama `setStatus`, que vacía el último tramo aunque el rAF esté pausado (pestaña oculta).
- `memo(Bubble)`: `m` conserva su identidad salvo la burbuja que cambia. Los manejadores son estables vía `live`/`H`. `origen` pasa como prop (antes se leía de un global sin entrar en las props de memo). `Preview` se actualiza por `patch` → nuevo `m`.
- Seguridad: `harden`/`renderMarkdown`/`<template>` inerte no cambian. Sin red nueva. Suite `tests/chat*` = 460/460 verde.
- B-diag-1: `held` espera el render real, con un tope de otro TIMEOUT. El test nuevo falla en la base (3 llamadas a `render` antes de `finish`). Coste aceptado: un render colgado retiene la cola 30 s en vez de 15.
- B-diag-2 sigue el patrón de la casa (`tx` + respaldo) y `.replace('{name}', () => name)` es seguro con `$&`. **Orquestador**:
  - En `es.json`, el valor de `diag.confirmar_eliminar_nombre` debe ser exactamente «Se eliminará «{name}» con sus ramas. Puedes deshacerlo.», o el test de `tests/diagrams-editor.test.ts:79` se rompe.
  - Borrar `diag.confirmar_eliminar` y `diag.confirmar_eliminar_fin` en es/en/fr (ya no se usan).

## L9 · worktree-agent-a5db5546b43648517 (B-vault-4,6,7) · APROBAR CON CAMBIOS
- Núcleo intacto: en `safe.ts` y `batch.ts` solo cambia el texto de los errores. El diario, la recuperación, `stuck` y la verificación de `seen` siguen igual. No se relaja la integridad.
- Worker de OPFS sin `t()`: comprobado. `opfs.worker.ts` importa `handle-fs`/`retry`/`types`, y `handle-fs` importa `paths`/`types`/`util`. Ninguno llega a `src/i18n`.
- B-vault-4 conserva el orden (`out[i+j]`) y llama `onEntry` N+1 veces. B-vault-6 es correcto. Los tests de los dos fallan en la base.
- f234424 · tests/batch.test.ts:414, tests/fix-w1-integridad.test.ts:41, tests/vault.test.ts:265 · las regex `/vault\.err_appeared/`, `/vault\.err_changed/` y `/vault\.err_stuck/` solo pasan mientras falte la clave. `tests/setup-i18n.ts` carga es, así que en cuanto el orquestador añada las claves los 3 tests quedan en rojo · arreglo: en `es.json`, dar a `vault.err_*` el texto español anterior (con `{path}`) y devolver las regex originales (`/Apareció un archivo/`, `/cambió/`, `/a medias/`).
- f234424 · src/vault/handle-fs.ts:168-354 y paths.ts:18-25 · B-vault-7 queda **parcial**. `HandleFS` es el backend real (OPFS en el Worker y FS Access en el hilo principal, vía `fsaccess.ts:14`) y sigue en español. Lo traducido (`MemoryBackend`) solo se usa en pruebas y demo · arreglo: marcarlo «parcial» en TRIAJE/RESULTADO. Arreglo de fondo (fuera del lote): traducir por `code` en el punto de muestra (`src/vault/errinfo.ts` `techLine`), no en el `throw`.
- Claves que pide al orquestador: `vault.err_not_found`, `err_empty_path`, `err_move_into_self`, `err_offset`, `err_dir`, `err_stuck`, `err_tmp_gone`, `err_changed` y `err_appeared`, todas con `{path}` salvo `err_empty_path` y `err_stuck`.

## L10 · worktree-agent-adeafd3e2c8db2960 (B-notes-8,11,12; lleva b5563a9 de L2) · APROBAR CON CAMBIOS
- Unir **después** de L2. Solo son de L10 los commits 3fd2f01..0d1df6a. b5563a9 es el mismo commit de la rama de L2 y no se revisa aquí.
- Seguridad del pegado:
  - `sanitize()` (DOMPurify) sigue antes de todo.
  - `DOMParser` es inerte (sin cargas ni scripts) y turndown solo produce texto.
  - Se excluyen SVG y los tipos no imagen.
  - La escritura va por `saveImage(app.vault…)`, que pasa por SafeVault y por `mismatch`.
  - Nunca queda base64 en el `.md`. Bien.
- B-notes-11 es equivalente al emparejamiento voraz anterior. Los 3 tests nuevos fallan en la base.
- 6d7f5b3 · src/notes/io.ts:610 · `data:image/jpg` (MIME no estándar, frecuente en pegados) no está en `EXT` de `images.ts:17` y se guarda como `.bin` · arreglo: `{ type: m[1]!.toLowerCase().replace('/jpg', '/jpeg') }`.
- 07e1a07 · src/notes/io.ts:279,290 · la condición `sp.font !== fMono` también alcanza al código en línea (`io.ts:438,458`). Si un salto cae dentro de `` `a b` ``, la línea siguiente empieza con un espacio · arreglo: un parámetro `keepIndent` en `wrapSpans`, pasado solo desde el bloque de código (`io.ts:523`).
- 6d7f5b3 + 0d1df6a: dos commits para B-notes-8 (el segundo corrige un tipo del primero) · arreglo: unir con `fixup` al rebasar sobre L2.
