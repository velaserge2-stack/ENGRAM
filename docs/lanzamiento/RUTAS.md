# RUTAS de trabajo (fichas para subagentes)

Base: `docs/lanzamiento/MAPA.md`. Rama de trabajo: crear una rama nueva desde `claude/awesome-cori-5d6jxf` (no tocar `main`).
Regla común a TODAS las fichas: no modificar código fuera de los archivos listados; no commitear secretos; los archivos de usuario siguen siendo fuente de verdad local (`CLAUDE.md`); toda escritura de datos pasa por `SafeVault` salvo que la ficha diga lo contrario; sin `beforeunload`; UI con `t()`/`tn()`.
Cada ficha termina con: `npm run typecheck && npm test` verde, y reporte con archivos tocados.

Leyenda modelo: **S** = Sonnet (sensible), **H** = Haiku (mecánica).

---

## Grafo de dependencias

```
Fase 0 (paralelo, sin dependencias)
  R02 BD+RLS (S)     R09a headers vercel.json (H)     R14 imagenes (H)
  R15 CI/secretos (H)  R08 uploads (S)                R13 legales borrador (H)

Fase 1 (requiere R02 aplicado en Supabase de prueba)
  R01 auth (S)       R03 pagos interfaz+Stripe (S)    R07 sync (S)*

Fase 2
  R04 MercadoPago (S)*   R05 cupones (S)*   R06 chatbot server (S)*   R11 formulario (H)*

Fase 3
  R09b CSP final (H)*   R10 proteccion de codigo (S)*   R12 SEO (H)*

Fase 4
  R16 Lighthouse y bundle (H)   R17 verificacion final de seguridad (S)

* = depende de fichas anteriores (ver cada una).
```

Paralelo real:
- Fase 0: R02, R09a, R14, R15, R08, R13 a la vez (archivos disjuntos).
- Fase 1: R01 y R03 a la vez; R07 cuando R01 termine (comparte `src/lib/auth/`).
- Fase 2: R04 con R05 y R06 a la vez (R04 necesita la interfaz de R03; R05 necesita RPC de R02 y `checkout` de R03; R06 necesita sesión de R01). R11 en paralelo.
- Fase 3: R09b y R10 a la vez; R12 después de R09b (ambos tocan `index.html`).

Conflictos de archivo (orden obligatorio):
- `index.html`: R09b (línea 19, CSP) → R12 (líneas 6-7 y `<head>`).
- `tests/chat-config.test.ts`: R06 (actualiza comparación de `connect-src`) → R09b. No tocar en paralelo.
- `src/chat/system.ts`: solo R06 lo mueve; R10 solo verifica.

---

## R00 · Infraestructura (humano, no subagente)
Crear proyecto Vercel y proyecto Supabase, configurar variables en el panel (`SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `MP_WEBHOOK_SECRET`, `MP_ACCESS_TOKEN`). Ninguna clave va al repo ni a `.env` versionado. Bloquea R01 en adelante (solo a la hora de probar contra la nube).

---

## R02 · Base de datos y RLS
- **Modelo:** S (Sonnet)
- **Área:** `supabase/` (esquema, RLS, RPC)
- **Fase:** 0 · **Depende de:** nada
- **Archivos permitidos:** solo crear `supabase/config.toml`, `supabase/migrations/0001_init.sql`, `supabase/tests/rls.sql`.
- **Archivos a crear:** lo anterior. Tablas: `profiles`, `subscriptions` (solo escribe servicio), `webhook_events` (unique `provider`+`event_id`), `coupons`, `coupon_redemptions` (unique `user_id`+`coupon_id`), `usage` (cuota IA por usuario y día), `sync_blobs` (`user_id`, `path_hmac`, `ciphertext bytea`, `iv`, `sha256`, `version`, `updated_at`), `leads` (sin lectura pública). RLS `enable` + `force` en todas. Bucket `vault` privado.
- **Comandos:** `supabase start` · `supabase db reset` · `supabase test db` · `rg -n "disable row level security" supabase` (debe dar 0).
- **Criterio:** usuario A no lee ni escribe filas de B; `anon` no lee nada; `subscriptions` y `leads` sin escritura de cliente.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R01 · Autenticación (Supabase Auth)
- **Modelo:** S
- **Área:** auth
- **Fase:** 1 · **Depende de:** R02, R00
- **Archivos permitidos (leer y editar):** `src/welcome/access.tsx` (líneas 1-83, solo el bloque del correo y su envío), `src/welcome/gate.ts` (1-11), `src/lib/storage.ts` (solo lo que use `isStandalone`).
- **Archivos a crear:** `src/lib/auth/client.ts` (`createClient` con `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`, solo anon), `src/lib/auth/session.ts` (estado, `onAuthStateChange`, cierre), `src/welcome/login.tsx`.
- **Comandos:** `npm install @supabase/supabase-js@<versión exacta ≥ 2 semanas>` · `npm run typecheck` · `npm test` · `node e2e/welcome.mjs` (no debe romperse).
- **Criterio:** la clave `service_role` no aparece en `src/`; sin `beforeunload`; la landing sigue sin sesión.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R03 · Pagos: interfaz y Stripe
- **Modelo:** S
- **Área:** pagos y webhooks
- **Fase:** 1 · **Depende de:** R02 (tablas `subscriptions`, `webhook_events`)
- **Archivos permitidos:** `src/welcome/plans.ts` (1-27, solo `soon` y precios vinculados al servidor), `src/welcome/landing.tsx` (sección de precios; no mover otras).
- **Archivos a crear:** `server/payments/provider.ts` (interfaz `PaymentProvider`: `createCheckout`, `parseWebhook(raw: Uint8Array, headers)`, `cancel`), `server/payments/stripe.ts` (verificación `stripe-signature` HMAC-SHA256, tolerancia 300 s, comparación en tiempo constante, cuerpo crudo), `api/checkout.ts` (plan validado contra lista blanca en servidor), `api/webhooks/stripe.ts` (`bodyParser: false`, idempotencia por `event.id`), `tests/payments-stripe.test.ts`.
- **Comandos:** `npm test -- payments-stripe` · `npm run typecheck` · `stripe listen --forward-to localhost:3000/api/webhooks/stripe` (si hay CLI) · `rg -n "STRIPE_SECRET|sk_live" src` (0).
- **Criterio:** firma inválida → 400 sin efecto; reenvío del mismo evento → sin doble activación; el precio lo decide el servidor.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R04 · Pagos: Mercado Pago (adaptador)
- **Modelo:** S
- **Área:** pagos y webhooks
- **Fase:** 2 · **Depende de:** R03 (interfaz `provider.ts` estable)
- **Archivos permitidos:** `server/payments/provider.ts` (solo lectura; si hace falta un cambio, reportarlo a R03).
- **Archivos a crear:** `server/payments/mercadopago.ts` (verificación `x-signature`: `ts` y `v1` sobre `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`, comparación en tiempo constante, ventana de `ts`; re-consulta a la API con el `id` antes de activar), `api/webhooks/mercadopago.ts`, `tests/payments-mp.test.ts`.
- **Comandos:** `npm test -- payments-mp` · `npm run typecheck` · `rg -n "MP_ACCESS_TOKEN" src` (0).
- **Criterio:** firma inválida = rechazo; no confiar en el cuerpo sin re-consultar.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R05 · Cupones atómicos
- **Modelo:** S
- **Área:** cupones
- **Fase:** 2 · **Depende de:** R02 (RPC `redeem_coupon`), R03 (`api/checkout.ts`)
- **Archivos permitidos:** `api/checkout.ts` (añadir parámetro `coupon`), `supabase/migrations/0002_coupons.sql` (nuevo).
- **Archivos a crear:** `api/coupons/redeem.ts`, `src/welcome/coupon.tsx` (campo y mensaje genérico anti-enumeración), `tests/coupons.test.ts`, `supabase/tests/coupons.sql`.
- **Comandos:** `supabase db reset && supabase test db` · `npm test -- coupons`.
- **Criterio:** canje concurrente (2 peticiones simultáneas con último cupón) → solo una gana (`UPDATE ... WHERE uses < max RETURNING`); máximo por usuario; respuesta idéntica exista o no el cupón.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R06 · Chatbot en servidor
- **Modelo:** S
- **Área:** chatbot / IA (`src/chat/`)
- **Fase:** 2 · **Depende de:** R01 (sesión), R02 (`usage`)
- **Archivos permitidos (editar):** `src/chat/providers.ts` (`loadModel` y `BASE`, 123-135 y 30-), `src/chat/keys.ts` (1-51; modo BYOK queda detrás de flag), `src/chat/usage.ts` (17, 24), `src/chat/session.ts`, `src/chat/system.ts` (2-56, solo para moverlo), `src/chat/roles.ts` (2), `src/chat/turn.ts`, `tests/chat-config.test.ts` (34-37), `tests/chat-proveedores.test.ts`, `tests/chat-security.test.ts`.
- **Archivos a crear:** `api/chat.ts` (Vercel Function, streaming, auth Supabase, cuota por plan desde `usage`, prompts del servidor, nunca devuelve claves), `server/ai/prompts.ts` (copia de `src/chat/system.ts`; luego el original queda solo como tipos), `tests/chat-server.test.ts`.
- **Comandos:** `npm test` · `npm run typecheck` · `BROWSER=chromium npm run e2e:chat` · `rg -n "api\.openai|generativelanguage|api\.groq" src` (solo en `models.ts` o tipos, nada en red).
- **Criterio:** el bundle no contiene prompts en claro tras el cambio (`rg -n "Socratic|Examinador" dist/assets`, 0); `api/chat.ts` rechaza sin sesión (401) y sin cuota (429).
- **Nota:** `tests/chat-config.test.ts` compara la CSP con `PROVIDERS`; actualizarlo aquí. R09b lo reutiliza.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R07 · Sincronización cifrada
- **Modelo:** S
- **Área:** sincronización (`src/vault/`, `src/sync/`)
- **Fase:** 1 (después de R01) · **Depende de:** R01, R02
- **Archivos permitidos (solo lectura salvo indicado):** `src/vault/safe.ts` (leer; no cambiar el formato del diario), `src/vault/integrity.ts` (leer), `src/vault/paths.ts` (añadir `pathHmac` sin cambiar rutas locales).
- **Archivos a crear:** `src/sync/crypto.ts` (AES-GCM 256, IV aleatorio por blob, derivación PBKDF2 ≥ 600 000 iteraciones o Argon2 WASM, clave nunca enviada), `src/sync/engine.ts` (subir `ciphertext`, `sha256` del plano, control de `version`, conflicto → aviso, nunca borrar), `api/sync/push.ts`, `api/sync/pull.ts`, `tests/sync-crypto.test.ts`.
- **Comandos:** `npm test -- sync` · `npm run typecheck` · `rg -n "plaintext|JSON.stringify\(vault" src/sync` (revisar a mano).
- **Criterio:** el servidor nunca recibe el texto plano ni la clave; fallo de subida no pierde datos locales; `reviews.jsonl` sigue siendo la fuente FSRS.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R08 · Validación de uploads
- **Modelo:** S
- **Área:** uploads (imágenes, PDF, imports)
- **Fase:** 0 · **Depende de:** nada
- **Archivos permitidos (editar):** `src/notes/images.ts` (15-30), `src/io/zipindex.ts` (25-60, solo añadir chequeo), `src/io/import.ts` (172), `src/io/apkg.ts` (148-158, 260-291, sin cambiar límites salvo reducir), `src/io/limits.ts`.
- **Archivos a crear:** `src/lib/upload-guard.ts` (firmas: PNG `89 50 4E 47`, JPEG `FF D8 FF`, WebP `RIFF....WEBP`, GIF `GIF8`, PDF `%PDF-`, ZIP `PK 03 04`; tamaño máximo por tipo), `tests/upload-guard.test.ts`.
- **Comandos:** `npm test -- upload` · `npm run typecheck` · `npm run e2e:pdf`.
- **Criterio:** un `.png` con contenido de texto se rechaza con mensaje claro; no cambia el flujo de fotos válidas (`e2e:notaspro`).
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R09a · Cabeceras (vercel.json, fase 0)
- **Modelo:** H (Haiku)
- **Área:** headers y configuración
- **Fase:** 0 · **Depende de:** nada
- **Archivos a crear:** `vercel.json` (`headers` para `/(.*)`: `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(self), geolocation=()`, `X-Frame-Options: DENY`, CSP con `frame-ancestors 'none'` y **sin** tocar la meta; `rewrites` SPA si aplica).
- **Comandos:** `npx --yes vercel@latest build` (opcional) · `node -e "JSON.parse(require('fs').readFileSync('vercel.json','utf8'))"`.
- **Criterio:** JSON válido; no cambia `index.html`.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R09b · CSP final (fase 3)
- **Modelo:** H
- **Área:** headers
- **Fase:** 3 · **Depende de:** R06, R07, R09a
- **Archivos permitidos:** `index.html` (línea 19, solo `connect-src`), `vercel.json` (CSP de cabecera), `tests/chat-config.test.ts` (solo si R06 no lo dejó coherente).
- **Comandos:** `npm test` · `npm run build` · `rg -n "connect-src" index.html vercel.json`.
- **Criterio:** `connect-src` = `'self'` + host de Supabase (si hay sync) + nada de proveedores de IA si el chat va a servidor; la meta y la cabecera coinciden.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R10 · Protección de código
- **Modelo:** S
- **Área:** protección de código (ruta `#/design`, `?perf`, reglas de plan)
- **Fase:** 3 · **Depende de:** R06
- **Archivos permitidos:** `src/screens/design.tsx` (solo guardar con flag de build), `src/lib/perf.ts` (7), `src/main.tsx` (router de `#/design`), `vite.config.ts` (46-55, solo `build.minify` y `esbuild.drop` si procede), `src/welcome/plans.ts` (17-27, solo comentarios de autoridad).
- **Archivos a crear:** `scripts/check-prod-leaks.mjs` (falla si `dist/` contiene `#/design`, `?perf` o cadenas de prompts).
- **Comandos:** `npm run build && node scripts/check-prod-leaks.mjs` · `rg -n "console\.(log|debug)" src` (0) · `npm run e2e:design` (en dev, debe seguir funcionando).
- **Criterio:** en build de producción no existe la pantalla de diseño ni `?perf`; las reglas Pro no se deciden en cliente.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R11 · Formulario de contacto / lista de espera
- **Modelo:** H
- **Área:** formularios
- **Fase:** 2 · **Depende de:** R02 (`leads`), R01 (opcional)
- **Archivos permitidos:** `src/welcome/access.tsx` (43-46, envío; el bloque de R01 no se toca).
- **Archivos a crear:** `api/leads.ts` (POST JSON; valida correo con regex simple y longitud; honeypot `website`; límite por IP; inserta con service role; respuesta genérica), `tests/leads.test.ts`.
- **Comandos:** `npm test -- leads` · `npm run typecheck`.
- **Criterio:** sin lectura pública de `leads`; respuesta 202 sin revelar duplicados; aviso de privacidad enlazado (texto de R13).
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R12 · SEO
- **Modelo:** H
- **Área:** SEO
- **Fase:** 3 · **Depende de:** R09b (`index.html`)
- **Archivos permitidos:** `index.html` (líneas 6-7 y `<head>` solo para metas), `public/manifest.webmanifest`.
- **Archivos a crear:** `public/robots.txt` (`Allow: /`, `Sitemap: https://<dominio>/sitemap.xml`, `Disallow: /api/`), `public/404.html` (`noindex`), `scripts/sitemap.mjs` (genera `dist/sitemap.xml` desde `legal/*` y `/`), `public/og-image.png` (1200×630; sin logotipo de Apple, usar `public/brand/logo-256.png`).
- **Comandos:** `npm run build && node scripts/sitemap.mjs` · `rg -n "og:|canonical|application/ld" index.html`.
- **Criterio:** `lang="es-MX"`; una `<title>` y una `<meta name="description">`; `og:title`, `og:description`, `og:image`, `canonical`; sin `hreflang` falso.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R13 · Textos legales (borrador)
- **Modelo:** H
- **Área:** legales (México, LFPDPPP)
- **Fase:** 0 (borrador con marcadores `[[PENDIENTE]]`) · revisión final tras R03, R06, R07
- **Archivos a crear:** `legal/privacidad.html`, `legal/terminos.html`, `legal/contacto.html`, `legal/cookies.html` (si aplica; la app usa `localStorage`).
- **Archivos permitidos (editar):** `src/welcome/landing.tsx` (217-224, solo enlaces al pie).
- **Contenido obligatorio:** responsable y domicilio `[[PENDIENTE]]`; finalidades; datos recabados; transferencias a proveedores de IA (12) y pasarela de pago; derechos ARCO; medios para revocar; cambios al aviso; cifrado de sincronización; almacenamiento local. Marcar todo como **borrador sin validar por abogado**.
- **Comandos:** `rg -n "PENDIENTE" legal` (debe listar lo que falta) · `npm run build`.
- **Criterio:** no se afirma nada que el código no cumpla; ninguna cifra ni nombre legal inventado.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R14 · Imágenes y iconos
- **Modelo:** H
- **Área:** imágenes (social y marca)
- **Fase:** 0 · **Depende de:** nada
- **Archivos permitidos:** `scripts/icons.mjs` (leer; ejecutar), `scripts/icon.svg` (no modificar), `assets/brand/logo-original.png` (**solo lectura**, no modificar).
- **Archivos a crear:** `public/og-image.png` (si R12 no lo hace), `public/favicon.ico` (16/32 derivado).
- **Comandos:** `node scripts/icons.mjs` · `git status --short public assets` (revisar que `assets/brand/logo-original.png` no cambia).
- **Criterio:** ningún logotipo de Apple ni SF Symbols; el original intacto.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R15 · CI, secretos y configuración de seguridad
- **Modelo:** H
- **Área:** configuración
- **Fase:** 0 · **Depende de:** nada
- **Archivos permitidos (editar):** `.gitignore` (añadir `.env`, `.env.*`, `!.env.example`, `*.pem`, `*.key`, `.vercel`, `.supabase/`).
- **Archivos a crear:** `.env.example` (solo nombres), `.gitleaks.toml` (allowlist de `tests/`, `e2e/` con valores ficticios `FAKE`), `.github/workflows/security.yml` (gitleaks, `npm audit --omit=dev --audit-level=high`, osv-scanner), `lighthouserc.json` (performance ≥ 0.9, seo ≥ 0.95, accessibility ≥ 0.95).
- **Comandos:** `gitleaks detect --source . --log-opts="--all" --config .gitleaks.toml --redact` (si está instalado) · `npm audit --omit=dev --audit-level=high`.
- **Criterio:** `git check-ignore .env` devuelve la ruta; el workflow no tiene `secrets.*` impresos.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R16 · Lighthouse y bundle
- **Modelo:** H
- **Área:** rendimiento
- **Fase:** 4 · **Depende de:** R09b, R12, R06, R10
- **Archivos permitidos:** `lighthouserc.json` (R15) y `docs/lanzamiento/` (solo añadir `RESULTADOS-lighthouse.md`).
- **Comandos:** `npm run build` · `npm run preview &` · `npx -y lighthouse http://localhost:4173/ --only-categories=performance,seo,accessibility,best-practices --preset=desktop --quiet --chrome-flags="--headless"` · `ls -la dist/assets | sort -k5 -n | tail -15`.
- **Criterio:** cifras anotadas; si una categoría queda < umbral, reportarla sin corregir código (eso va a R10/R12).
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## R17 · Verificación final de seguridad
- **Modelo:** S
- **Área:** transversal (solo lectura salvo reporte)
- **Fase:** 4 · **Depende de:** todas
- **Archivos permitidos:** lectura de todo lo listado en MAPA.md; escribir solo `docs/lanzamiento/VERIFICACION.md`.
- **Comandos:** `npm run typecheck && npm test && npm run build` · `supabase test db` · `gitleaks detect --source . --log-opts="--all"` · `rg -n "service_role|SUPABASE_SERVICE|STRIPE_SECRET|MP_ACCESS_TOKEN" src dist` (0) · `rg -n "dangerouslySetInnerHTML" src` (revisar cada uno contra DOMPurify).
- **Criterio:** tabla de hallazgos por severidad; sin arreglar nada: solo reportar.
- **PROHIBIDO explorar fuera de la lista; si necesitas algo más, reportalo.**

---

## Resumen de fichas

| Ficha | Modelo | Área | Fase |
|---|---|---|---|
| R00 | humano | Infra | previa |
| R01 | S | Auth | 1 |
| R02 | S | BD y RLS | 0 |
| R03 | S | Pagos Stripe + interfaz | 1 |
| R04 | S | Pagos Mercado Pago | 2 |
| R05 | S | Cupones | 2 |
| R06 | S | Chatbot servidor | 2 |
| R07 | S | Sync cifrada | 1 |
| R08 | S | Uploads | 0 |
| R09a | H | Cabeceras (vercel.json) | 0 |
| R09b | H | CSP final | 3 |
| R10 | S | Protección de código | 3 |
| R11 | H | Formularios | 2 |
| R12 | H | SEO | 3 |
| R13 | H | Legales (borrador) | 0 / final tras 3 |
| R14 | H | Imágenes | 0 |
| R15 | H | CI, secretos, config | 0 |
| R16 | H | Lighthouse y bundle | 4 |
| R17 | S | Verificación final | 4 |

Total: 18 fichas de trabajo (R01-R17, con R09 partida en R09a/R09b), más R00 humano.
Sensibles (S): 10. Mecánicas (H): 8.
