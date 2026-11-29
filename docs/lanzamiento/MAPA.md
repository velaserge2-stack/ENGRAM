# MAPA de lanzamiento (Engrama)

Generado por el agente de mapeo. Rama auditada: `claude/awesome-cori-5d6jxf` (HEAD `ad89328`). Fecha 2026-11-29.
Convención: `ruta:inicio-fin` (líneas verificadas con `rg -n`/`wc -l`). «NO EXISTE -> crear» = ausente hoy.

---

## 0. Stack real detectado

| Pieza | Estado | Evidencia |
|---|---|---|
| Framework UI | Preact 11 + Vite 8 + TypeScript estricto | `package.json:9-15,65,78`; `vite.config.ts` |
| Tipo de app | PWA 100 % cliente, sin backend | no hay `api/`, `middleware.*`, `vercel.json`, `supabase/`, `prisma`, `drizzle` (verificado con `ls`) |
| ORM / BD | NO EXISTE -> crear (almacenamiento real = OPFS/FS Access; IndexedDB solo caché) | `src/vault/opfs.ts:30`, `src/vault/opfs.worker.ts:58` |
| Cliente Supabase | NO EXISTE -> crear | `rg -i supabase` sin hits en `src/` ni `package.json` |
| Auth | NO EXISTE -> crear (la app dice «sin cuentas») | `index.html:7` description «Offline, sin cuentas» |
| Pagos | NO EXISTE -> crear (Stripe y Mercado Pago ausentes) | `src/welcome/plans.ts:17-27` solo UI, `soon: true` en esencial/plus/pro |
| Webhooks | NO EXISTE -> crear | sin rutas de servidor |
| Hosting / CI | GitHub Pages (`actions/deploy-pages@v4`) desde `main`; NO Vercel | `.github/workflows/ci.yml` (job `deploy`, `if: refs/heads/main`) |
| vercel.json | NO EXISTE -> crear | `ls /home/user/ENGRAM` |
| Headers HTTP | NO EXISTEN (GitHub Pages no los permite). Solo meta CSP | `index.html:19` |
| Service worker | Sí, plantilla propia | `src/sw.js:1-51`, plugin `vite.config.ts:15-40` |
| Source maps | Desactivados | `vite.config.ts:50` `sourcemap: false` |
| Target | `safari15` | `vite.config.ts:49` |
| Base | `./` (rutas relativas, GitHub Pages) | `vite.config.ts:45` |
| Bundle (dist) | 13 MB total; chunk mayor ≈ 1.5 MB (`c-DKunYqoe.js`), `pdf.worker` 1.27 MB, `sql-wasm` 688 KB | `dist/assets/` (build previo, no regenerado) |
| Scripts npm | `dev`, `build` (`tsc --noEmit && vite build`), `typecheck`, `test` (vitest), ~55 `e2e:*` (Playwright) | `package.json:9-15`, `:15-...` |
| Tests | Vitest en `tests/` + Playwright en `e2e/` (54 archivos) | `vite.config.ts:55` |
| Tipos | `npx tsc --noEmit` pasa (rc=0) | verificado |
| Dependencias de IA en cliente | `ai`, `@ai-sdk/google`, `@ai-sdk/groq`, `@ai-sdk/openai-compatible` | `package.json:60-70` |
| `npm audit --omit=dev` | 0 vulnerabilidades (info/low/mod/high/crit = 0) | verificado (puede depender del registro del proxy) |
| Herramientas de secretos | `gitleaks`, `trufflehog`, `osv-scanner`, `semgrep` NO instalados | `which` sin salida |

---

## 1. Autenticación

Estado: **NO EXISTE -> crear** (Supabase Auth).

Lo que hay:
- `src/welcome/access.tsx:43-46` campo de correo `#bv-mail` (`type=email`), sin envío a red verificado en runtime (CSP `connect-src` no lista ningún backend propio).
- `src/welcome/access.tsx:64` `beforeinstallprompt` (instalación PWA, feature detection).
- `src/welcome/access.tsx:80` enlace `./?app` (entrada sin presentación).
- `src/welcome/gate.ts:3-8` `showLanding()` decide presentación por `?app|?demo` y `isStandalone()`. No es control de acceso.

Hallazgos:
- El correo no tiene destino (¿mailto?, ¿nada?). Confirmar antes de conectar a Supabase: si nada, crear endpoint de alta.
- No hay sesión, ni `supabase.auth`, ni `onAuthStateChange`.

Crear:
- `src/lib/auth/` (cliente `createClient` con `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`; solo anon, nunca service_role).
- `src/welcome/login.tsx` (magic link o OAuth; sin `beforeunload`).
- `supabase/config.toml` (redirect URLs, correo, límites de sesión).

---

## 2. RLS y base de datos

Estado: **NO EXISTE -> crear**. No hay `supabase/migrations`, ni tablas, ni políticas.

Lo que hay (para diseñar el esquema sin romper la regla de archivos locales):
- Fuente de verdad local: archivos `.md`, `.jsonl`, `.json` en OPFS/FS Access (`src/vault/*`, `src/vault/safe.ts`, `src/vault/paths.ts`).
- `reviews.jsonl` = verdad FSRS; `state.json` reconstruible (CLAUDE.md).
- `src/chat/keys.ts:7-34` claves de IA en `localStorage` (`KEYS_STORAGE`, `{v:1, keys}`), límite `MAX_KEYS`.
- `src/chat/usage.ts:17,24` uso del asistente en `localStorage`.
- `src/chat/roles.ts:39-44` preferencias del asistente en `localStorage`.

Crear:
- `supabase/migrations/0001_init.sql`: `profiles` (id = `auth.users.id`), `subscriptions` (solo escribe el servidor), `coupons`, `coupon_redemptions` (único por usuario y cupón), `sync_blobs` (`user_id`, `path`, `ciphertext bytea`, `iv`, `version`, `sha256`, `updated_at`; sin texto plano), `leads` (formulario, sin lectura pública).
- RLS en todas: `alter table ... enable row level security;` y `force row level security;`. Políticas `select/insert/update/delete ... using (auth.uid() = user_id)`. `subscriptions`, `coupon_redemptions` y `leads`: sin políticas de escritura para `authenticated`/`anon`.
- `supabase/tests/rls.sql` (pgTAP: usuario A no lee B; anon denegado).
- Función `redeem_coupon(code text)` `security definer`, `set search_path = ''`, con `FOR UPDATE` o `UPDATE ... WHERE uses < max_uses RETURNING` (atómica).
- Almacenamiento: bucket `vault` privado (`public = false`), política `storage.objects` por prefijo `auth.uid()`.

---

## 3. Pagos y webhooks

Estado: **NO EXISTE -> crear**.

Lo que hay:
- `src/welcome/plans.ts:1-4` precios en USD (`PRICE_PERIOD`, `CURRENCY='US$'`), `:17-27` planes `gratis` (activo), `esencial` 5, `plus` 10, `pro` 20 (`soon: true`). Sin `price_id` ni checkout.
- `src/welcome/landing.tsx` sección «precios» (`nav_precios`). Sin botón de compra activo.
- Nota propia del plan: «requieren servidor proxy, no construido» (CLAUDE.md).

Crear (interfaz común, dos adaptadores):
- `server/payments/provider.ts`: `interface PaymentProvider { createCheckout(...); parseWebhook(raw: Uint8Array, headers): Event; verify(...): boolean; cancel(...) }`.
- `server/payments/stripe.ts`: verificación `stripe-signature` (HMAC-SHA256 de `t.payload`, tolerancia 300 s, comparación en tiempo constante). Usar el cuerpo crudo, nunca JSON re-serializado.
- `server/payments/mercadopago.ts`: verificación `x-signature` (`ts` y `v1` sobre el template `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`), y re-consulta de la API con el id para no confiar en el cuerpo.
- `api/webhooks/stripe.ts` y `api/webhooks/mercadopago.ts` (Vercel Functions, Node runtime, `bodyParser: false`). Idempotencia por `event.id` en tabla `webhook_events` (unique).
- `api/checkout.ts` (crea sesión; valida plan contra lista blanca server-side, no del cliente).
- Claves solo en variables de Vercel: `STRIPE_WEBHOOK_SECRET`, `MP_WEBHOOK_SECRET`, `MP_ACCESS_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`. No `VITE_` para estas.

Hallazgo a vigilar: el precio y el plan que ve el cliente (`plans.ts`) no deben ser autoridad; el servidor decide el monto.

---

## 4. Cupones

Estado: **NO EXISTE -> crear**. No hay código de cupón en `src/` (verificado: sin `coupon`/`cupon` relevante; revisar con `rg -i "cup[oó]n" src`).

Crear:
- Tablas `coupons` y `coupon_redemptions` (ver sección 2).
- `api/coupons/redeem.ts`: valida con RPC `redeem_coupon`, límite por usuario, expiración, rate limit por IP (Vercel KV o tabla con conteo).
- UI en `src/welcome/` o Ajustes: campo, mensaje genérico (no revelar si el cupón existe, anti-enumeración).
- Regla: descuento aplicado solo en Stripe/MP con cupón del proveedor, validado en servidor.

---

## 5. Chatbot / IA (único cliente de red hoy)

Estado: **código presente, cliente-only**. Va a servidor en el lanzamiento.

Archivos clave:
- `src/chat/providers.ts:10-29` `PROVIDERS` (12 proveedores), `:30-` `BASE` (URLs), `:123-135` `loadModel(p, apiKey, fetch)`: crea el modelo en el navegador con la clave del usuario. Cabecera solo `Authorization: Bearer` (SDK).
- `src/chat/keys.ts:1-51` claves propias en `localStorage` (comentario: «nunca en .app/, Settings, zip, logs ni errores»).
- `src/chat/session.ts` rotación de claves; `src/chat/models.ts` modelos.
- `src/chat/system.ts:2-56` prompts del sistema completos en el bundle (`SYSTEM`, `SYSTEM_WRITE`, `SYSTEM_EDIT`, `SYSTEM_APP`, `SYSTEM_DELETE`, `SYSTEM_SOCRATIC`, `SYSTEM_LEVEL`, `SYSTEM_CONVERT`, `SYSTEM_CTX`).
- `src/chat/roles.ts:2` importa esos prompts; `src/chat/roles-analyst.ts` (19 líneas).
- `src/chat/tools*.ts` (`tools-write`, `tools-edit`, `tools-app`, `tools-actions`, `tools-analytics`, `tools-exam`, `tools-convert`): herramientas con escritura por propuesta (`proposal.ts`, `undo.ts`).
- `src/chat/conv.tsx:80-89` Markdown del asistente a `dangerouslySetInnerHTML` (`data-user-content`). El sanitizado depende de `renderMarkdown` (`src/md/render.ts:4-6,138-141` DOMPurify). Verificar que `renderMarkdown` pasa por `purify`.
- `src/chat/preview.tsx:121` mismo patrón para vista previa de nota.
- `src/md/render.ts` y `src/ui/md.tsx:103` punto único de inserción de HTML (`props.html`).
- `src/demo/guard.ts:30-33` bloquea `fetch`, XHR, `sendBeacon`, WebSocket y EventSource en modo demo (buen patrón para reutilizar en tests).
- CSP `index.html:19` `connect-src` lista 12 hosts de proveedores; prueba `tests/chat-config.test.ts:34-37` compara CSP con `PROVIDERS`.

Hallazgos:
- **Crítico (antes de lanzar con IA de pago):** los prompts del sistema y las reglas de roles viven en el bundle público (`src/chat/system.ts`); cualquiera los lee. Mover al servidor (`api/chat.ts`) si son valiosos.
- **Alto:** claves de terceros en `localStorage` (XSS = robo de clave). Con servidor, el usuario no debe pegar claves, o se mantienen en modo BYOK explícito.
- **Alto:** tras migrar, la CSP debe quitar `connect-src` a proveedores y dejar solo `'self'` + Supabase.
- Medio: `src/chat/usage.ts` cuota local; con plan de pago el límite debe ser servidor (`usage` por usuario en BD).
- Pruebas que mantener: `tests/chat-security.test.ts`, `tests/chat-proveedores*.test.ts`, `tests/chat-config.test.ts`.

Crear:
- `api/chat.ts` (Vercel Function, streaming, auth Supabase, límite por plan, prompts en servidor, sin devolver claves).
- `server/ai/prompts.ts` (movido desde `src/chat/system.ts`).
- Revisar `src/chat/providers.ts` para que el modo servidor reutilice `PROVIDERS` sin claves.

---

## 6. Sincronización (cifrada, opt-in)

Estado: **NO EXISTE -> crear**. Hoy no hay red para datos del usuario.

Lo que hay (base para el cifrado en cliente):
- `src/vault/safe.ts` (658 líneas) escritura segura: diario, lotes v2 (`vault.batch`), añadidos v3, lotes v4. Punto único de escritura (regla CLAUDE.md). Sincronizar debe leer solo el resultado verificado.
- `src/vault/integrity.ts` checksum (reporta, no corrige).
- `src/vault/memory.ts`, `fsaccess.ts`, `opfs.ts` tres adaptadores.
- `src/data/` colección.

Crear:
- `src/sync/crypto.ts`: Web Crypto AES-GCM 256 con clave derivada (PBKDF2/Argon2 en WASM, sal por usuario), IV aleatorio por blob, **clave nunca enviada al servidor**; recuperación = frase o exportación local.
- `src/sync/engine.ts`: subir `ciphertext` + `sha256` del plano, detección de conflictos por `version`.
- `api/sync/*.ts` o RPC: solo cifrado; RLS por `user_id`.
- Bucket `vault` privado (sección 2). URLs firmadas de corta vida, nunca públicas.

Hallazgo: `src/vault/paths.ts` y nombres de archivo pueden filtrar títulos; cifrar también la ruta (HMAC con clave derivada) o usar índice cifrado.

---

## 7. Uploads (imágenes, PDF, imports)

Estado: validación parcial; sin límites centralizados de subida (no hay subida a servidor).

Validación actual:
- `src/io/zipindex.ts:41` valida firma `PK` (0x50 0x4b) y `:25-26` `MAX_ENTRIES`, `MAX_DIR_BYTES`; `:60` rango de directorio.
- `src/io/zip.ts:171` razón de compresión (zip bomb) con `limits.maxRatio`, `:190` iteración.
- `src/io/apkg.ts:148` cabecera de 32 bytes, `:158` lectura en trozos, `:260` firma PK, `:263-269` límites por entrada, `:291` `maxApkgBytes` (`src/io/limits.ts`).
- `src/io/import.ts:95` `unzipSync` solo para buscar `collection.anki2`; `:172` detección de zip por extensión y magic bytes (`ext === ''`).
- `src/notes/images.ts:15` `EXT` por MIME declarado; `:17-30` `saveImage` **no valida magic bytes**; `:34` re-codificación JPEG (canvas).
- `src/pdf/open.ts:26-36` lectura por rangos; `src/pdf/annots.ts:36-37` huella de PDF (256 KB inicio y 64 KB final).
- `src/io/mdsafe.ts`, `src/io/extract.ts` extracción (revisar).

Hallazgos:
- Medio: imágenes aceptan tipo declarado sin verificar magic bytes (`saveImage`). Con storage remoto, validar firma y tamaño en servidor.
- Medio: `src/io/zip.ts` y `src/io/apkg.ts` solo en cliente; no hay límite de tamaño por archivo en el servidor (sincronización).
- Bajo: pdf.js (`pdfjs-dist`) procesa PDFs arbitrarios: mantener versión al día.

Crear:
- `src/lib/upload-guard.ts` (firma: PNG `89 50 4E 47`, JPEG `FF D8 FF`, WebP `RIFF....WEBP`, GIF `GIF8`, PDF `%PDF-`, ZIP `PK\x03\x04`; tamaño máx.).
- `api/upload/*` si hay subida; validar en servidor igual.

---

## 8. Formularios

- `src/welcome/access.tsx:43-46` correo (`type=email`, `autocomplete`, `aria-describedby`), validación en cliente.
- Sin destino (ver sección 1).
- `index.html` CSP incluye `form-action 'none'` (bloquea envío nativo).

Crear:
- `api/leads.ts` (POST, validación Zod o manual, honeypot, rate limit, sin dato sensible; insertar en `leads` con service role).
- Tabla `leads` con RLS sin lectura pública.
- Aviso de privacidad al pie del formulario (LFPDPPP, ver sección 13).
- Si se usa Supabase Auth, el correo de alta sale de ahí.

---

## 9. Headers y configuración HTTP

Estado actual: solo meta CSP (`index.html:19`):
`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' …12 hosts IA…; object-src 'none'; base-uri 'self'; form-action 'none'`.

Faltan (no se pueden poner por meta): `frame-ancestors`, `X-Frame-Options`, `Strict-Transport-Security`, `Referrer-Policy`, `Permissions-Policy`, `X-Content-Type-Options`, `Cross-Origin-Opener-Policy`.

Hallazgos:
- `style-src 'unsafe-inline'`: necesario por Preact/estilos inline; aceptable, documentar.
- Alto: sin `frame-ancestors` (clickjacking). Solo se arregla con cabecera HTTP (Vercel).
- Medio: `connect-src` con 12 proveedores de IA; tras mover IA al servidor, reducir.

Crear:
- `vercel.json` con `headers` (CSP en cabecera + `frame-ancestors 'none'`, HSTS, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`), `rewrites` SPA si hace falta, y `redirects` de `/` a landing.
- Quitar la meta CSP de `index.html` cuando la cabecera esté activa, o dejar ambas coherentes (la prueba `tests/chat-config.test.ts:37` lee la meta: actualizarla).
- `vite.config.ts:41` `base: './'` (GitHub Pages). Con Vercel en raíz cambiar a `/` o mantener relativo (revisar SW y `manifest` scope).

---

## 10. Dependencias

- `npm audit --omit=dev`: 0 hallazgos (verificado).
- Revisar también dev (`npm audit` completo) y lockfile en CI.
- `osv-scanner` NO instalado. Comando sugerido: `osv-scanner --lockfile package-lock.json`.
- Dependencias de riesgo: `pdfjs-dist` (parseo de PDFs), `mammoth` (docx), `sql.js` (WASM), `docx`, `dompurify`, `markdown-it`, `ai`/`@ai-sdk/*` (cliente).
- Añadir a CI: `npm audit --omit=dev --audit-level=high` y `gitleaks`.

Crear:
- `.github/workflows/security.yml` (gitleaks, npm audit, osv-scanner).
- `renovate.json` o Dependabot (opcional).

---

## 11. Secretos e historial

Escaneo en árbol (`rg` con patrones: `AIza…`, `gsk_…`, `sk-…`, `sk-or-v1-`, `sk_live_`, `whsec_`, `eyJhbGciOi`):
- Hits solo en **tests y e2e** con valores ficticios (`FAKE`, `abcdef…`, `ABCDEFGH…`): `tests/chat-errors.test.ts:38-45`, `tests/chat-models.test.ts:6,19`, `tests/chat-config.test.ts:34`, `tests/chat-tools.test.ts:107`, `tests/chat-contexto.test.ts:174`, `tests/chat-proveedores.test.ts`, `tests/chat-security.test.ts`, `tests/chat-session.test.ts`, `tests/chat-vacio.test.ts`, `tests/chat-sin-herramientas.test.ts`, `tests/chat-usage.test.ts`, `e2e/acciones.mjs:21`, `e2e/asistente2.mjs:55`, `e2e/chat.mjs`, `e2e/demo.mjs:136`, `e2e/ui-audit-integral.mjs:106`.
- Clasificación: falso positivo (fixtures). Confirmar con gitleaks.
- Historial: `git log --all -S` hits en commits `df590bd` (`sk-or-v1-FAKE…`, `sk-FAKE…`) y `19baa03`/`e63b775` (`gsk_S…`). Ficticios.
- Archivos `.env*`, `credentials`, `*.pem`, `*.key` en historial: ninguno (`git log --all --name-only`).
- `.gitignore` excluye `node_modules dist coverage *.log .DS_Store e2e/out …`. **No excluye `.env*`** → añadir.
- `gitleaks` y `trufflehog` NO instalados: ejecutar `gitleaks detect --source . --log-opts="--all"`.

Crear:
- `.gitignore`: añadir `.env`, `.env.*`, `!.env.example`, `*.pem`, `*.key`, `.vercel`, `.supabase/`.
- `.env.example` con nombres de variables, sin valores.
- `.gitleaks.toml` con allowlist de `tests/` y `e2e/` (valores ficticios).

---

## 12. Protección de código (lógica valiosa en el bundle)

Qué viaja al cliente hoy (cualquiera lo descarga):
- Prompts del asistente: `src/chat/system.ts:2-56`, `src/chat/roles.ts`, `src/chat/roles-analyst.ts`.
- Generación de tarjetas y exámenes: `src/sim/pick.ts`, `src/sim/analysis.ts`, `src/sim/review.ts`, `src/cards/parse.ts`, `src/srs/` (FSRS), `src/lib/analytics.ts`, `src/srs/adaptive.ts`.
- Reglas de plan: `src/welcome/plans.ts:17-27` (`soon`, precios). Flags de plan no existen en servidor: el cliente podría activar Pro cambiando localStorage. Plan = autoridad del servidor (`subscriptions`).
- Sin source maps (`vite.config.ts:50`) pero el bundle es legible; minificado sí.
- `src/lib/perf.ts:7` flag `?perf` y `src/screens/design.tsx:23` ruta `#/design` (página de diseño interna): **riesgo de exposición**; restringir o excluir del build de producción.
- `src/i18n/xx` pseudoidioma en `/design`.

Hallazgos:
- Alto: ruta `design` y `?perf` visibles en producción. Verificar que no se expongan en build final.
- Medio: reglas Pro en cliente.

Crear:
- Mover prompts y reglas de plan a `server/` (Vercel Functions).
- Gate de plan siempre en servidor (`api/*` valida `subscriptions` por RLS / service role).
- Opcional: `terser`/`esbuild` con `drop_debugger`, `pure_funcs` (la app ya no tiene `console.log`: 0 hits en `src/`).

---

## 13. SEO y legales

Estado:
- `index.html:6` `<title>Engrama</title>`; `:7` meta description (única). **Sin** `og:*`, `twitter:*`, `canonical`, JSON-LD, `hreflang` (es-MX, en, fr en i18n).
- `index.html:2` `lang="es-MX"`.
- `public/manifest.webmanifest` presente.
- `public/` **NO** tiene `robots.txt`, `sitemap.xml`, `404.html`, `og-image.png`, `humans.txt`. → **NO EXISTE -> crear**.
- Landing real `src/welcome/landing.tsx` (228 líneas), pie `:217-224` con enlaces internos (`#/bienvenida`, ancla de funciones, precios, FAQ, `./?app`) y **sin enlace a privacidad ni términos**.
- `src/welcome/index.tsx`, `chrome.tsx`, `welcome.css` sin páginas legales.
- Sin páginas de **aviso de privacidad** (LFPDPPP, México), **términos**, **cookies**, **contacto**, **derechos ARCO**, **deslinde de IA**.
- `src/i18n/es.json` tiene claves como `chat.privacidad` (`:2271`) y `chat.priv_groq` (`:2273`) sobre el uso de proveedores de IA, pero no hay página legal general.
- Rutas: la landing usa hash (`#/bienvenida`). Hash = poco indexable. Para SEO, páginas reales (`/`, `/privacidad`, `/terminos`) = **crear**.
- `public/` tampoco tiene `favicon.ico` raíz (solo `icons/favicon-32.png`).

Crear:
- `public/robots.txt`, `public/sitemap.xml` (generado en build: script `scripts/sitemap.mjs`), `public/404.html` (con `<meta name="robots" content="noindex">` solo en 404), `public/og-image.png` (1200×630, sin logotipo de Apple).
- Páginas: `legal/privacidad.html` (LFPDPPP: responsable, finalidades, ARCO, transferencias a proveedores de IA y pagos, cookies/almacenamiento local, cifrado), `legal/terminos.html`, `legal/cookies` (si aplica), `legal/contacto`.
- Metas por página (`canonical`, `og:*`, `twitter:card`, JSON-LD `SoftwareApplication`).
- Marcas: NO usar logotipo, nombre ni marcas de Apple (CLAUDE.md). El nombre de la app es «Engrama».

---

## 14. Rendimiento y Lighthouse

- Bundle: `dist/assets/` ≈ 13 MB total (incluye wasm y worker). Chunk mayor 1.5 MB (`c-DKunYqoe.js`), `pdf.worker.min` 1.27 MB, `sql-wasm` 688 KB (ya bajo demanda).
- Carga diferida ya usada: `import()` en pantallas y add-ons (CLAUDE.md, Prompt 21). `vite.config.ts:7` (`SDK_RE`) y `:9` (`MERMAID_RE`) separan SDK de IA y Mermaid para descarga bajo demanda.
- Service worker precachea app shell (`src/sw.js:6-8`, plugin `vite.config.ts:15-40`). Revisar tamaño precacheado.
- `index.html:22` pantalla de carga inline (buena para LCP, sin dependencia).
- Lighthouse: NO medido. Comando: `npx lighthouse https://<preview> --only-categories=performance,seo,accessibility,best-practices --preset=desktop`. Preview: `npm run build && npm run preview`.
- Perf propia: `npm run perf` (`e2e/rendimiento.mjs`) y `npm run e2e:perf`.

Crear:
- `lighthouserc.json` (umbrales: performance ≥ 0.9 en landing, seo ≥ 0.95, a11y ≥ 0.95).
- Carga diferida de la landing: `src/welcome` ya separada; verificar que no cargue `pdfjs`/`sql.js`.

---

## 15. Accesibilidad y contraste (condicionante de Lighthouse)

- Guardián de legibilidad AA (CLAUDE.md): `src/ui/` (`background.tsx`, guardián).
- Objetivos ≥ 44 px, inputs ≥ 16 px (CLAUDE.md). Verificar en landing.
- `e2e/ui-audit-integral.mjs`, `npm run e2e:uiaudit`, `npm run e2e:glass`.

---

## 16. Comandos listos para correr

```bash
# Secretos (instalar antes)
gitleaks detect --source . --log-opts="--all" --redact --no-banner
trufflehog git file://. --only-verified
rg -n -I -e 'AIza[0-9A-Za-z_-]{30,}' -e 'gsk_[A-Za-z0-9]{20,}' -e 'sk-[A-Za-z0-9]{20,}' -e 'sk_live_' -e 'whsec_' -e 'eyJhbGciOi' -g '!node_modules' -g '!dist' .
git log --all --oneline -S'.env' -- . ':!package-lock.json'
git log --all --name-only --format= | rg -i '(^|/)\.env|\.pem$|\.key$|credentials' | sort -u

# Dependencias
npm audit --omit=dev --audit-level=high
npm audit --audit-level=high
osv-scanner --lockfile package-lock.json

# Tipos, tests, build
npm run typecheck && npm test && npm run build

# Tamaño de bundle
du -sh dist && ls -la dist/assets | sort -k5 -n | tail -15

# Headers (cuando haya Vercel)
curl -sI https://<dominio>/ | rg -i 'content-security|strict-transport|x-frame|referrer|permissions-policy|x-content-type'

# Lighthouse
npm run build && npm run preview &
npx -y lighthouse http://localhost:4173/ --only-categories=performance,seo,accessibility,best-practices --preset=desktop --quiet

# Supabase RLS (cuando exista)
supabase db reset && supabase test db
```

---

## 17. Hallazgos preliminares (resumen por severidad)

| Sev | Hallazgo | Ubicación |
|---|---|---|
| Crítico | Prompts del asistente en el bundle público | `src/chat/system.ts:2-56` |
| Crítico | Sin pagos, sin auth, sin RLS: todo por crear | secciones 1-3 |
| Alto | Claves de IA del usuario en `localStorage` | `src/chat/keys.ts:24-34` |
| Alto | Sin `frame-ancestors` / HSTS (solo meta CSP, GitHub Pages no admite cabeceras) | `index.html:19` |
| Alto | Ruta `#/design` y flag `?perf` en producción | `src/screens/design.tsx:23`, `src/lib/perf.ts:7` |
| Alto | Sin páginas legales LFPDPPP ni enlaces en pie | `src/welcome/landing.tsx:217-224` |
| Medio | Imágenes sin validación de firma | `src/notes/images.ts:17-30` |
| Medio | Reglas de plan solo en cliente | `src/welcome/plans.ts:17-27` |
| Medio | Nombres de archivo pueden filtrar títulos al sincronizar | `src/vault/paths.ts` |
| Medio | `.gitignore` sin `.env*` | `.gitignore` |
| Medio | Sin robots/sitemap/404/og/canonical | `public/`, `index.html:6-7` |
| Bajo | Hashes de fixtures de IA en tests (falso positivo) | `tests/chat-*.test.ts` |
| Info | Sin secretos reales en árbol ni historial (verificación por patrones; falta gitleaks) | sección 11 |

---

## 18. Archivos a CREAR (resumen de carpetas)

| Carpeta/archivo | Propósito |
|---|---|
| `vercel.json` | Headers, rewrites, redirects |
| `api/` | Route handlers: `chat.ts`, `checkout.ts`, `webhooks/stripe.ts`, `webhooks/mercadopago.ts`, `coupons/redeem.ts`, `leads.ts`, `sync/*` |
| `server/payments/` | `provider.ts` (interfaz), `stripe.ts`, `mercadopago.ts` |
| `server/ai/prompts.ts` | Prompts movidos desde `src/chat/system.ts` |
| `supabase/migrations/` | Esquema, RLS, RPC `redeem_coupon`, bucket privado |
| `supabase/tests/rls.sql` | Pruebas de RLS |
| `src/lib/auth/` | Cliente Supabase (solo anon) |
| `src/sync/` | Cifrado cliente y motor de sync |
| `src/lib/upload-guard.ts` | Validación por magic bytes |
| `public/robots.txt`, `public/sitemap.xml`, `public/404.html`, `public/og-image.png` | SEO |
| `legal/privacidad`, `legal/terminos`, `legal/contacto` | Legales (LFPDPPP) |
| `scripts/sitemap.mjs` | Genera sitemap en build |
| `.env.example`, `.gitleaks.toml`, `lighthouserc.json` | Configuración |
| `.github/workflows/security.yml` | gitleaks, npm audit, osv |

---

## 19. Riesgos de datos y LFPDPPP (para el redactor legal)

- Local-first: los datos no salen del dispositivo hasta Sincronizar. Declarar eso en privacidad.
- Proveedores de IA (12) reciben el contenido enviado por el usuario; ya hay textos en `src/i18n/es.json` (`chat.priv_*`). Pasar por el aviso.
- Pagos: solo al proveedor de pago; no guardar tarjetas (Stripe/MP tokenizan).
- Analítica: no hay (ni telemetría, CLAUDE.md). Mantener así o declararla.
- Datos sensibles (salud, estudio): tratar como sensibles bajo LFPDPPP; cifrado en reposo y consentimiento explícito para sync.
