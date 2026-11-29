# PLAN de lanzamiento

Orquestador: Sonnet. Revisor: Opus (fin de cada fase y verificación). Trabajadores: Sonnet (S) y Haiku (H). Base: `MAPA.md` y `RUTAS.md`.

## Decisiones
- La nube es una **capa opcional y aislada** (`api/`, `supabase/`, `src/lib/auth/`). La app local sigue offline, sin cuenta ni red hasta que el usuario inicie sesión o pulse Sincronizar.
- Los archivos del usuario siguen siendo la fuente de verdad local; la sync es opt-in, cifrada en el cliente.
- Pagos detrás de la interfaz `PaymentProvider` (Stripe y Mercado Pago).
- CSP, `CLAUDE.md` y `docs/DECISIONS.md` se actualizan para reflejar la capa de nube.
- El hosting real hoy es GitHub Pages; el destino es Vercel (R09a lo prepara).

## Fases (los agentes de una fase corren en paralelo)
| Fase | Fichas | Revisión |
|---|---|---|
| 0 | R02 BD+RLS (S), R08 uploads (S), R09a cabeceras (H), R13 legales borrador (H), R14 imágenes (H), R15 CI y secretos (H) | Opus |
| 1 | R01 auth (S), R03 pagos+Stripe (S); luego R07 sync (S) | Opus |
| 2 | R04 Mercado Pago (S), R05 cupones (S), R06 chatbot servidor (S), R11 formulario (H) | Opus |
| 3 | R09b CSP final (H) + R10 protección de código (S); luego R12 SEO (H) | Opus |
| 4 | R16 Lighthouse y bundle (H); luego R17 verificación final (S, agente nuevo) | Opus |

## Conflictos de archivo
- `index.html`: R09b antes que R12.
- `tests/chat-config.test.ts`: R06 antes que R09b.
- `src/chat/system.ts`: solo R06 lo mueve.

## Reglas
- Cada ficha termina con `npm run typecheck && npm test` verdes.
- Commits pequeños por área, en una rama de trabajo; nada de producción sin tu confirmación.
- Cada trabajador devuelve un resumen de máximo 15 líneas y escribe el detalle en `docs/lanzamiento/`.
- Antes de rotar claves, reescribir historial o borrar datos, se te pregunta.
- Entregables al final: `SECURITY_REPORT.md`, `LAUNCH_CHECKLIST.md`, `PROTECCION_CODIGO.md` y el resumen de máximo 20 líneas.
- Cierre: `/code-review --fix` y después `finishing-a-development-branch` (`/ship` no existe en este entorno).

## Límites
- R00 (crear proyectos Vercel y Supabase, variables del panel, DNS, Google) es tuyo. Los agentes escriben el código y las migraciones, pero **no pueden probar contra la nube real** hasta que R00 exista. Hasta entonces las pruebas serán locales y con mocks.

## ALCANCE REDUCIDO (decisión del usuario, manda sobre lo anterior)
Solo medidas preventivas sobre la app actual. NO se hace: hosting/Vercel, Supabase, pagos, auth, sync, cupones, API en servidor (R01–R07, R11 y R09a quedan fuera). Los prompts del Asistente no pueden salir del cliente sin backend: se documentan como "visibles" en PROTECCION_CODIGO.md.
- Ola A (paralelo): R08 uploads (S), R10 protección de código reducida (S), R13 legales borrador (H), R14 imágenes (H), R15 secretos y CI (H).
- Ola B (en orden): R09b CSP y cabeceras posibles en `<meta>` (H) → R12 SEO (H).
- Ola C: R16 Lighthouse (H) → R17 verificación (S nuevo) → Opus revisa → /code-review --fix → cierre de rama.
