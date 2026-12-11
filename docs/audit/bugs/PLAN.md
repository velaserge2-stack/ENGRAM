# Auditoría de bugs · plan operativo
Alcance: rendimiento, errores visuales y cosas que no funcionan en toda la app. Entrada: 8 resúmenes Haiku en `docs/audit/bugs/<area>.md` (vault-data, notes, pdf-ink, chat, diagrams, sim-analytics, ui-visual, io-share-welcome; formato en `BRIEF.md`).
Roles: **Orquestador** (Opus, esfuerzo medio) tría, reparte y fusiona · **Trabajadores** (Sonnet, esfuerzo alto) arreglan · **Revisor** (Opus, esfuerzo alto) busca errores de los trabajadores antes de unir.
Todos: `caveman` para respuestas y reportes; `ponytail` activo al escribir código. Antes de buscar: `graphify explain/query/path` y `docs/audit/MAPA.md` (solo la sección necesaria).

## 1. Regla de skills por tarea
| Tarea tipo X | Skill Y |
|---|---|
| Orquestador: repartir lotes en paralelo | `dispatching-parallel-agents` + `using-git-worktrees` |
| Confirmar un hallazgo dudoso o causa no obvia | `systematic-debugging` (o `caveman:investigate-first`) |
| Bug de lógica, datos, async, perf medible | `systematic-debugging` → `test-driven-development` → `caveman:surgical-patch` |
| Bug visual (overflow, z-index, contraste, 44 px, 16 px) | `break-ui` para reproducir; `impeccable` (modo audit/harden) para el arreglo |
| Gestos, hojas, animación, movimiento, vidrio | `apple-design` (respetar tema Cristal, `docs/DESIGN.md`) |
| Verificar en navegador / capturas | `webapp-testing` (Playwright; WebKit si existe) |
| Escribir código del arreglo | `ponytail` (diff mínimo, causa raíz una vez en el código compartido) |
| Toca `src/chat/`, CSP, `src/md/` (sanitización), import de archivos | además `security-review` |
| Antes de decir «listo» | `verification-before-completion` (o `caveman:verify-and-stop`) |
| Trabajador entrega lote | `requesting-code-review` |
| Revisor | `ponytail:ponytail-review` + `caveman:caveman-review`; `receiving-code-review` para el trabajador que corrige |
| Orquestador cierra rama | `finishing-a-development-branch` |

## 2. Triaje (orquestador)
1. Juntar las 8 listas en `docs/audit/bugs/TRIAJE.md` con un id `B-<area>-<n>`.
2. Deduplicar por `ruta:línea` y por causa raíz: el mismo síntoma en varias pantallas = un bug en el código compartido. Se queda el texto más concreto.
3. Descartar sin trabajo: confianza **baja** sin verificar; hallazgos sin `ruta:línea`; «violaciones» que CLAUDE.md permite (p. ej. red del Asistente a los hosts de la CSP).
4. Confianza **media**: el orquestador abre el archivo (o lanza `systematic-debugging` corto) antes de aceptarlo. Si no se reproduce leyendo, se descarta con motivo.
5. Prioridad: P0 = pérdida o corrupción de datos, escritura fuera de `SafeVault`, FSRS no determinista, XSS · P1 = función rota o bloqueo de UI · P2 = perf medible (re-render en gesto, O(n²), leak) · P3 = visual/regla menor. Orden de trabajo: P0 → P3.
6. Cada bug aceptado lleva: prioridad, archivos que tocará, e2e relevante y skill según §1.

## 3. Reglas anti-colisión
- **Propiedad exclusiva**: cada trabajador recibe un conjunto de archivos disjunto; nadie edita fuera de su conjunto. Si lo necesita, para y avisa al orquestador.
- Un worktree y una rama por trabajador: `git worktree add ../engram-w<n> -b bugs/<lote>` desde la rama base de la auditoría (nunca `main`).
- **Un commit por bug**: `fix(<area>): <qué> (B-<id>)`, con el test en el mismo commit.
- **Archivos compartidos solo del orquestador**: `src/theme-cristal.css`, `src/i18n/*.json`, `graphify-out/`, `docs/`, `package.json`, `index.html` (CSP). El trabajador pide el cambio exacto (clave i18n en es/en/fr, regla CSS) en su reporte; el orquestador lo aplica en un commit aparte.
- Dos hallazgos en el mismo archivo: mismo trabajador y mismo lote, en serie. Si caen en lotes distintos, el segundo espera a que el primero se una y rebase sobre él.
- Fusión: el orquestador une las ramas una por una, en orden de prioridad, con `git merge --no-ff` tras la aprobación del revisor; conflicto = se devuelve al trabajador para rebase, no se resuelve a ciegas.

## 4. Puerta de calidad por bug
1. Test que **falla antes y pasa después** (Vitest para lógica; Playwright/e2e para visual o flujo). Si no es testeable, captura antes/después con `webapp-testing` y el motivo en el commit.
2. `npm test` y `npm run typecheck` en verde.
3. `npm run build` + e2e del área: vault-data `e2e`, `e2e:flows` · notes `e2e:tabs`, `e2e:barra`, `e2e:notas-perf` · pdf-ink `e2e:pdf`, `node e2e/pdfvisor.mjs` · chat `e2e:chat`, `e2e:asistente2` · diagrams `e2e:diagramas` · sim-analytics `e2e:espera`, `e2e:intentos`, `e2e:analitica` · ui-visual `e2e:design`, `e2e:glass`, `e2e:uiaudit` · io-share-welcome `e2e:p10`, `e2e:share`, `e2e:welcome`. Si toca CSS o teléfono: `MODE=compare npm run e2e:phone` = 0 píxeles en iPad/web.
4. El orquestador corre `export PATH=$HOME/.local/bin:$PATH && graphify update .` tras cada fusión y lo incluye en el commit (nunca `graphify rebuild`).
5. **Revisor Opus alto sobre cada lote** antes de unir: lee el diff y el código conectado, re-ejecuta el test nuevo y la suite.

**Criterios de rechazo** (el lote vuelve al trabajador):
- Arregla el síntoma y no la causa raíz, o el test no falla sin el arreglo.
- Edita archivos fuera de su conjunto o archivos compartidos.
- Escribe sin `SafeVault`, borra o «corrige» en la integridad, rompe determinismo FSRS o la sanitización.
- Texto nuevo sin `t()`, color fuera del acento, z-index sin `--z-*`, `px` numérico en estilo inline, `title` nativo, objetivo < 44 px, input < 16 px, flotante fuera de `overlay.tsx`.
- Código extra no pedido (opciones, abstracciones, refactor oportunista).
- Suite, typecheck, e2e o `e2e:phone` en rojo.

## 5. Límites
- Sin cambios de formato de archivo (`.md`, `.jsonl`, `.json`, diario de `SafeVault`). Si un bug lo exige, se anota en `TRIAJE.md` y se consulta al usuario.
- Sin red nueva, sin telemetría, sin dependencias nuevas.
- **Nunca unir a `main` sin confirmación del usuario**; todo vive en la rama de la auditoría.
- Máx. **4 trabajadores** simultáneos; lotes de **≤ 5 bugs** cada uno.
- Cierre: `docs/audit/bugs/RESULTADO.md` (orquestador) con bugs arreglados, descartados con motivo y pendientes de prueba en Safari/iPad/iPhone reales.
