# Revisión A · ola 1 + L5 (revisor Opus)
Método: `git diff origin/claude/nice-hopper-h4spt8...<rama>`, código conectado leído, test nuevo re-ejecutado en la rama y contra la base (copia de `origin/claude/nice-hopper-h4spt8` en scratchpad) para comprobar que falla antes. Suite Vitest completa por worktree: ver final.

## L1 · worktree-agent-ab20736e02cde3963 (B-vault-1,2,3,5) — APROBAR
- Tests B-vault-1/2/5 y `removeBlocks` fallan en la base y pasan en la rama. `moveCards` 1500 tarjetas: 3799 ms → 834 ms (medido).
- 71e731b · tests/fix-l1-vault-data.test.ts:42-58 · el caso «1500 tarjetas … lineal» no afirma nada de tiempo: pasa también en la base · opcional: contar llamadas a `parseDeck` con `vi.spyOn` (≤ nº de mazos + 2) en vez del `console.log`.
- Nota (sin cambio): `serialFile` solo serializa `appendCard`/`setDeckMeta`/`createDeck` entre sí; el resto de escritores de mazos sigue sin cerrojo (fuera del lote, era el arreglo pedido).

## L2 · worktree-agent-af9cf649584f173de (B-notes-1,2,3,4,10) — APROBAR CON CAMBIOS
- b5563a9 · tests/notes-screen-l2.test.ts:9 · B-notes-1: prueba tautológica; ejercita el ayudante nuevo `exclusive`, no la pantalla (en la base solo falla por import ausente) · reemplazar por prueba `// @vitest-environment happy-dom` (patrón de tests/chat-ui-continuar.test.ts) que monte `PromptSheet` con `vi.mock('../src/data/ops')`, pegue una respuesta, haga dos `click()` seguidos en «Aceptar» y espere `appendCard` llamado 1 vez.
- b5563a9 · src/screens/notes.tsx:1565,1606 · `busy` único para toda la hoja: tocar «Aceptar» de OTRA tarjeta mientras la primera guarda se descarta en silencio (acción perdida) · guardia por elemento: `const busy = useRef(new Set<number>())`; `if (busy.current.has(i)) return; busy.current.add(i); try {…} finally { busy.current.delete(i) }`.
- b5563a9 · src/screens/notes.tsx:1610 · `setItems(items.map(…))` usa `items` del cierre: con dos aceptaciones solapadas la segunda pisa el `accepted` de la primera · `setItems((xs) => xs && xs.map((x, k) => (k === i ? { ...x, state: 'accepted' } : x)))`.
- b5563a9 · src/screens/notes.tsx:83-87 · `toggleBookmark` relee pero no serializa: dos toques concurrentes (dos pestañas) leen el mismo archivo y uno se pierde; `JSON.parse` no array rompe `b.filter` · envolver en `serialFile(vault, BOOKMARKS, async () => …)` y `if (!Array.isArray(b)) b = []`.
- OK: B-notes-2 (`trashNotes` = mismo orden flush→trash→forget que notes.tsx:1151), B-notes-3 (`insertImageBlock` sobre `noteStore.peek`, igual que `insertDrawing`), B-notes-10 (`onEdit`/`onAlto` son `useCallback([])`; `DiagramEmbed` y `diagramFence` son planos: la comparación superficial basta).

## L3 · worktree-agent-abb44269269810291 (B-pdf-1,2,3,4,7) — APROBAR CON CAMBIOS
- Test B-pdf-1 falla en la base y pasa en la rama; B-pdf-4 idem (`toBe` del contorno). Mutaciones de trazo revisadas: solo `pts.push` en vivo (cubierto por `n`), `moveStrokes`/`straighten` crean objetos nuevos: la caché `WeakMap` es correcta.
- 95d27ad · src/pdf/open.ts:38 · `.then(ok, err)` ya no captura un `throw` de `transport.onDataRange` (antes `.catch` final sí): al cerrar el visor con una lectura en vuelo, `onDataRange` sobre la tarea destruida queda como rechazo sin atender · añadir `.catch(() => {})` al final de la cadena (`…then(ok, err).catch(() => {}); // onDataRange tras destroy`), sin pasar ese error a `onError` (no es fallo de lectura).
- ddcd1b1 · src/screens/pdf.tsx:91-94 · carrera nueva con pérdida de anotaciones: `pendingSave.current ??= p` restaura un JSON VIEJO si la escritura A falla después de que B (más nueva, JSON completo) ya salió; el siguiente `flushSave` (o el desmontaje, :149) escribe A sobre B · contador de versión: `const seq = ++saveSeq.current` al lanzar y en el `catch` `if (seq === saveSeq.current) pendingSave.current ??= p` (solo se reintenta la última).
- OK: B-pdf-2, B-pdf-7; los `.catch(() => {})` de `updatePdfMeta` y caché de búsqueda (:141,164,205,465) son datos reconstruibles.

## L4 · worktree-agent-a79ec151542cbd7ad (B-sim-1,2,3,6) — APROBAR
- Tests B-sim-1/3 fallan en la base y pasan en la rama. `acceptInto` ya no duplica `origen:`; «Aceptar» y `send` bloquean bancos nexus (también por ruta con `isNexusPath`); `ia` sobrevive a `bankToDraft`/`draftToBank` y a tools-edit.ts:199 (`...old`); chat/proposal.ts:226 ya re-sella `origen: ia` al fusionar. Sin formato nuevo (`origen: ia` ya existía).
- Sin test: B-sim-2 (UI) y B-sim-6 (`useMemo`, deps estables mientras se teclea). Aceptable.

## L5 · worktree-agent-aef237d313005b46f (B-notes-5,6,7,13) — APROBAR CON CAMBIOS
- Tests B-notes-5/6 fallan en la base y pasan en la rama. B-notes-7 (`Promise.all`, orden conservado) y B-notes-13 (`.catch`) correctos.
- 53bf7b1 · src/notes/move.ts:224-229 · **confirmada la sospecha**: `open` se lee antes de `await write(...)` y luego `noteStore.set(next)` con `next = rewrite(open)`: lo tecleado durante esa escritura se pisa · aplicar sobre el texto vigente tras el `await`: `const now = noteStore.peek(f.path); if (now !== null) noteStore.set(vault, f.path, now === t ? next : rewrite(now));`.
- 53bf7b1 · src/notes/move.ts:229 · `noteStore.set` ocurre DENTRO del lote (`batch`, :164; y dentro del lote externo de notemove.tsx:37): si el lote falla y se revierte, el editor ya tiene los enlaces nuevos y su autoguardado (fuera del diario) los escribe → enlaces a una nota que no se movió · devolver los pares `{ path, base: t, next }` y aplicarlos solo tras confirmar el lote (como `texts` en src/data/move.ts:243-247: `now === base ? x : edit(now)` + `flush`), desde `moveNotes`/`runNoteMove` después de `batch`.
- 53bf7b1 · tests/audit-notes-store.test.ts:39-52 · la prueba no teclea durante el movimiento: no cubre el caso anterior · añadir `noteStore.set(… 'X')` desde un `write` interceptado (envolver `v.write` para teclear antes de resolver) y esperar que `peek` conserve `X` y el enlace nuevo.

## Suite
`npx vitest run` en los 5 worktrees: verde (L1 1589, L2 1585, L3 1583, L4 1582, L5 1582 pasan; 3 omitidas cada una). Typecheck y e2e no re-ejecutados por el revisor.
