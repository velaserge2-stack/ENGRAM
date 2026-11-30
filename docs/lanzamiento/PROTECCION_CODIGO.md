# Protección de código (R10, alcance reducido: sin backend)

## Hecho
- Bandera de build `__DEBUG_ROUTES__` (`vite.config.ts`): `ENGRAMA_PROD=1 npx vite build` la pone en `false`.
  - `src/lib/perf.ts`: `perf.on` siempre `false` → `PerfHud` y `perfhooks` desaparecen del bundle.
  - `src/screens/router.tsx`: `#/design` cae a Hoy; el chunk de `design.tsx` no se genera (`lazy` marcado `@__PURE__`).
  - Sin `ENGRAMA_PROD` (dev, `npm run build` normal, todos los e2e) todo sigue activo.
- `build.rollupOptions.output.minify.compress`: con ENGRAMA_PROD `dropConsole` y `dropDebugger` (oxc solo ofrece `dropConsole` booleano: quita TODO `console.*`, también `warn`/`error`; no hay opción para dejar solo esos). `legalComments` ya no aplica (Vite 8 ignora `esbuild.*`). `src/` tiene 0 `console.*`.
- Sin source maps (`build.sourcemap: false`, ya estaba). Minificado con nombres locales acortados (por defecto de Vite).
- Verificado en `dist/` (build prod): 0 `perfhooks`/`PerfHud`/`#/design?bg`; 0 `sk-…`/`service_role`; `AIza` solo es una regex de redacción de claves.

## Pendiente / fuera de ficha (reportar)
- `src/screens/settings.tsx:344,463` y `src/screens/palette.tsx:50` siguen enlazando `#/design` (en prod llevan a Hoy; conviene ocultar esas filas con `__DEBUG_ROUTES__`). Queda en el bundle la cadena `#/design` y claves i18n `ver_design`.
- Quedan `console.log/debug` de librerías (ts-fsrs, mermaid, fflate, worker apkg): no son de Engrama; `pure` no actúa sobre dependencias con este minificador.
- `npm run build` falló una vez en `tsc` por `src/welcome/landing.tsx(225,158)` (TS2345); el typecheck suelto pasó. Revisar quien edita landing.
- Falta `scripts/check-prod-leaks.mjs` (ficha lo pide; no hecho por alcance). Los comandos de lanzamiento deben usar `ENGRAMA_PROD=1`.

## Qué sigue visible por naturaleza
- Prompts del Asistente (`src/chat/system.ts`, `roles*.ts`), lógica FSRS/analítica/simulacros, HTML/CSS/UI, toda la lógica offline de la PWA: viaja al cliente. Sin backend no hay dónde moverla.
- Claves de IA del usuario: viven en `localStorage`/bóveda del propio usuario; son suyas y no hay secretos de Engrama en el bundle.
- Reglas de plan (`src/welcome/plans.ts`): decididas en cliente; Pro real exigirá autoridad en servidor.

## Ofuscación
No se ofusca el bundle (coste en tamaño/rendimiento en iPad, sin ganancia real: todo corre offline en el dispositivo). Único candidato razonable si hay Pro de pago: el gate de licencia, y solo cuando exista servidor; la protección real es validar en servidor.
