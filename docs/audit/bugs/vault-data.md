# Auditoría de bugs · src/vault, src/data, src/srs, src/cards

Solo lectura: no se ha editado código ni hecho commits. Verificado sin hallazgos: diario y lotes de `safe.ts`/`batch.ts` (invariantes y recuperación), reproducción FSRS y claves de `undo` en `engine.ts`, `removeBlock` (índices de línea coherentes con `parseDeck`), `dayEnd`/`deckCounts` (los llamadas pasan `intro`).

- [MEDIA] [lógica] src/data/ops.ts:25 · `appendCard` (y `setDeckMeta`:40) leen, modifican y escriben el mazo sin cerrojo por ruta; dos altas simultáneas en un mazo cerrado se pisan y una tarjeta se pierde · envolver en `serialFile(vault, deckPath, …)` como hace extra.ts:35 · confianza media
- [MEDIA] [lógica] src/data/ops.ts:16 · `createDeck` comprueba `exists` y luego escribe; dos creaciones con el mismo nombre se sobrescriben · `serialFile` sobre la ruta base o `vault.create` · confianza media
- [MEDIA] [lógica] src/data/collection.ts:186 · se relee el mazo y se escribe con los IDs nuevos fuera de cerrojo; un guardado del editor entre ambas operaciones se pierde · `serialFile` sobre el mazo · confianza media
- [MEDIA] [perf] src/data/move.ts:289 · `moveCardsIn` hace `parseDeck` completo por tarjeta (y `removeBlock`:140 vuelve a parsear) y reconstruye `dest` por concatenación: O(k·tamaño); 500 tarjetas de un mazo de 2 MB son cientos de MB copiados · parsear una vez y acumular en array · confianza media
- [MEDIA] [regla] src/vault/safe.ts:166 (también :229, :302, :357; batch.ts:172; handle-fs.ts:236, 342, 348, 366, 370; memory.ts:51, 117; paths.ts:11-23) · mensajes de error en español sin `t()`; llegan a la interfaz vía `storageErrorText` (errinfo.ts:16), así que en en/fr se ven en español · pasar por `t()` · confianza alta
- [MEDIA] [perf] src/vault/handle-fs.ts:146 · `list()` hace `getFile()` en serie por cada archivo, y `walk` repite por carpeta: O(n) viajes al Worker · `Promise.all` en lotes de unos 32 · confianza media
- [BAJA] [lógica] src/data/collection.ts:230 · si `archive.json` contiene `null` o un número, `JSON.parse` no lanza y `cid in archive` (:237-238) lanza TypeError: `loadCollection` falla · comprobar que sea objeto, si no `{}` · confianza media
- [BAJA] [perf] src/data/collection.ts:244 · `archive.json` nunca se poda; las entradas de más de 30 días solo se filtran en memoria y el archivo crece sin límite · podar al escribir · confianza alta
- [BAJA] [lógica] src/data/decktrash.ts:67 · `restoreTrash` mueve uno a uno fuera de un lote; un fallo a mitad deja una restauración parcial sin aviso · usar `batch()` como `trashDecks` · confianza media
- [BAJA] [perf] src/vault/integrity.ts:46 · lee en serie cada .md/.json/.jsonl · lotes con `Promise.all` o `readMany` · confianza media
- [BAJA] [lógica] src/vault/opfs.worker.ts:104 · `readMany` no emite latido (`alive`), a diferencia de list/hash/move; con muchos archivos el vigilante de opfs.ts:67 (20 s) reinicia el Worker y `loadCollection` falla · `aliveFor(req.id)` dentro del bucle · confianza baja
- [BAJA] [lógica] src/vault/paths.ts:20 · `encodeURIComponent` lanza `URIError` (no `VaultError`) con surrogates sueltos · try/catch que lance `invalid-path` · confianza alta
- [BAJA] [lógica] src/vault/open.ts:82 · si `OPFSBackend.open()` falla, el Worker creado en el constructor no se termina (queda vivo y con el vigilante) · `terminate()` en el catch · confianza media
- [BAJA] [lógica] src/vault/handle-fs.ts:357 · tras un `move` nativo sin destino previo solo se comparan tamaños antes de borrar el origen · comparar hash de ambos · confianza baja
- [BAJA] [lógica] src/vault/safe.ts:440 · `undoFresh` en OPFS borra cualquier archivo nuevo con tamaño ≤ al nuestro, también uno ajeno (caso de :357) · comprobar hash o marca en el diario · confianza baja
- [BAJA] [lógica] src/vault/safe.ts:184 · `commit` y `writeStream` dejan el temporal huérfano si falla la escritura del diario, hasta el siguiente arranque · borrar el temporal en el catch · confianza media

No revisado: `src/lib/guard.ts` (solo `isNexusContent` como lo usa move.ts), `src/lib/ics.ts` (`toICS` reescribe el calendario entero en `rewriteDeckRefs`), `src/vault/errinfo.ts` y `src/vault/fsaccess.ts` solo por encima, `engine.ts` (`explain`, `workloadEstimate`) y los tests/e2e; no se ejecutaron tests ni mediciones de rendimiento.
