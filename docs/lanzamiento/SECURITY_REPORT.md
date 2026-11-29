# Informe de seguridad (R17) — alcance reducido

Rama `claude/awesome-cori-5d6jxf`, 2026-11-29. Alcance: app 100 % cliente/offline, sin backend, auth, pagos ni sync (decisión del usuario). No se modificó código; solo se verificó y se reporta. Sin secretos impresos.

## Resumen
- Críticos: 0. Altos: 0. Medios: 0. Bajos: 3 (L1-L3). Informativos: 3.
- `npm run typecheck`: OK. `npm test`: 156 archivos / 1434 pruebas OK (3 omitidas). `npm run build` normal y con `ENGRAMA_PROD=1`: OK. `BROWSER=chromium npm run e2e`: OK («sin errores en consola»). `e2e:mermaid` y `e2e:chat` (Chromium): OK. No se corrieron `apkg-blob`/`p14` ni el resto de la batería e2e.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades.
- Nota: el repo estaba superficial (shallow); se hizo `git fetch --unshallow` (solo metadatos de `.git`) para escanear el historial completo.

## Los 17 puntos

| # | Punto | Veredicto | Evidencia |
|---|---|---|---|
| 1 | IDOR | No aplica | Sin servidor ni cuentas ni IDs de recurso remotos. Los datos son archivos locales del usuario (OPFS/FS Access). |
| 2 | Admin / escalada | No aplica | No hay roles ni rutas de administración. `#/design` y `?perf` solo existen en builds sin `ENGRAMA_PROD` (ver 17). |
| 3 | Rutas protegidas en servidor | No aplica | Sin servidor. Pendiente cuando exista backend (sección final). |
| 4 | API keys en código y `dist/` | OK | `ENGRAMA_PROD=1 npm run build`: 0 coincidencias de `service_role`, `SUPABASE`, `MP_ACCESS`, `sk_live/sk_test`, `BEGIN … PRIVATE`; 0 claves reales por patrón (`AIza…`, `gsk_`, `sk-or-`, `sk-`, `nvapi-`, `xai-`, `ghp_`, `AKIA`). `STRIPE` solo aparece dentro de `DIAGONAL_STRIPE` (enumeración de docx). `rg` en `src public index.html scripts vite.config.ts`: 0. |
| 5 | Secretos en historial git | OK | `gitleaks detect --log-opts="--all"` (442 commits tras unshallow): `no leaks found` con `.gitleaks.toml`. Sin allowlist (solo reglas por defecto): 7 `generic-api-key`, todos en `tests/` (4) y `e2e/` (3), constantes ficticias (confirmado sin imprimir valores). Ningún `.env*`, `*.pem`, `*.key` rastreado ni añadido jamás (solo `.env.example`, vacío). Nada que rotar. |
| 6 | Precio en servidor | No aplica | Sin pagos. `src/welcome/plans.ts` es presentación («Próximamente»); el plan Pro real exigirá autoridad en servidor. |
| 7 | Webhook de pago | No aplica | No existe. |
| 8 | Cupones | No aplica | No existen. |
| 9 | Fuerza bruta de códigos | No aplica | Sin códigos de acceso/cupón ni login. |
| 10 | Prompt injection al Asistente | OK (con L2) | Ver detalle abajo. |
| 11 | XSS almacenado | OK (con L1) | Ver detalle abajo. Payloads reales en Chromium: 0 ejecuciones, 0 `alert`, 0 atributos `on*` ni URL `javascript:` en el DOM. |
| 12 | Webshell / imagen falsa | Parcial (L3) | Sueltos: bloqueados. Dentro de un `.zip`: no se validan (L3). Sin ejecución posible (solo `<img>`/pdf.js). |
| 13 | Inyección SQL | OK | `sql.js` solo en Worker de `.apkg`. `src/io/apkg.ts:212-445`: todas las consultas son literales constantes; el contenido no confiable nunca se concatena. `src/io/apkgexport/write.ts:128-151`: `INSERT … VALUES (?,…)` con parámetros (`prepare`/`db.run(sql,[…])`). Búsqueda = `minisearch` (JS en memoria), IndexedDB solo como caché; no hay SQL de usuario. |
| 14 | Pérdida de datos | OK | Escritura solo por `SafeVault` (diario + temporal + suma de verificación; lotes v2-v4). `src/vault/integrity.ts` no contiene `remove/delete/write` (solo reporta). Borrado del Asistente = papelera. Suite verde: `batch`, `fix-w1-integridad`, `decktrash`, `banktrash`, `chat-delete*`. e2e: integridad sin problemas, reconstrucción de `reviews.jsonl` idéntica, respaldo/restauración correctos, respaldo sin diario ni temporales. |
| 15 | Logs | OK | `src/` tiene 9 `console.error/warn` (`app.tsx:109`, `state.tsx:72`, `main.tsx:38`, `autosave.ts:28`, `vault/open.ts:86`, `sw-register.ts:44`, `notes/store.ts:63`, `share/sheet.tsx:116`, `tasks/tile.tsx:74`): solo errores locales, ninguno en `src/chat/`. Los errores del Asistente pasan por `redact()` (`src/chat/errors.ts:123-126`, `session.ts:62,98,112`); prueba `tests/chat-leak.test.ts`. Sin telemetría. |
| 16 | Sync / red | OK | Ver detalle abajo. Sin sync (no aplica). |
| 17 | Copia del código | OK (con I1-I3) | Ver detalle abajo. |

### 10 · Asistente (herramientas que escriben)
- Las herramientas solo **proponen**: `src/chat/tools*.ts` no contiene escrituras (`rg` de `.write*(`/`safe.`/`.put(` = 0); la interfaz aplica tras «Aceptar» (vista previa en `src/chat/preview.tsx`, deshacer en `undo.ts`). `actions.ts:3-4`: las acciones que escriben se recalculan sobre el texto actual al aplicar.
- Borrar = papelera existente, nunca definitivo ni vaciar (`src/chat/delete.ts:1-4`); solo se ofrecen herramientas de borrado si el **último mensaje del usuario** lo pide (`wantsDelete`, `turn.ts:58`), el objetivo debe estar nombrado por el usuario (`named`, `delete.ts:41`), huella de contenido (`fingerprint`) invalida el borrado si cambió, máximo 3 (`MAX_DELETES`), `reviews.jsonl` nunca se toca. El texto leído de notas/PDF no cuenta como orden (comentario `delete.ts:27`).
- Salida del modelo: `renderMarkdown` (DOMPurify) + `harden()` (`conv.tsx:46-72`): quita `img/audio/video/[data-media]`, convierte enlaces en texto + dominio (sin `href` clicable, para que no saquen datos en la URL), valida citas. Se endurece en `<template>` inerte (ninguna `<img>` remota llega a cargarse).
- Claves: solo `localStorage` (`engrama.chat.keys`, `src/chat/keys.ts:1-2`; en demo, memoria). No se escriben en `.app/`, ajustes, zip (confirmado: el zip del respaldo no las incluye) ni logs. El system prompt dice «You cannot touch API keys, storage, backups or deletions» (`system.ts:28`); `context.ts`/`system.ts` no referencian claves. Riesgo residual aceptado: `localStorage` es texto plano en el dispositivo y lo leería cualquier XSS (mitigado por 11 y CSP).
- Red del Asistente: solo a los 12 hosts; `e2e:chat` verifica «peticiones solo a self y los hosts de PROVIDERS».

### 11 · XSS (Playwright Chromium, build de producción y servidor dev)
Corpus inyectado vía zip (notas, mazo, `materia`/`tema`/`tags` del frontmatter, nombres de archivo y de mazo con `<img onerror>`, `.svg` con `<script>`/`onload`, `.png` con HTML, bloques ` ```mapa `, ` ```mermaid ` (con `click … javascript:`), ` ```flujo `), y 33 casos unitarios sobre `renderMarkdown/renderCloze/renderInline/sanitize`:
- `<img onerror>`, `<script>`, `<svg onload>`, `<iframe src=javascript:>`, `<details ontoggle>`, `[x](javascript:…)` (mayúsculas, espacios, `&#x09;`), `data:text/html`, `vbscript:`, `![[a" onerror=…]]`, `[[x" onmouseover=…]]`, callouts, `{.azul" onmouseover}`, cloze, frontmatter: **todos inertes** (`window.__pwn` = 0, 0 diálogos, 0 `on*` ni `javascript:` en el DOM). `markdown-it` con `html:false` escapa el HTML; DOMPurify con `FORBID_ATTR:['style']`, `ALLOW_DATA_ATTR:false`, URI regex propio (`render.ts:127`).
- Control negativo: se quitó la `<meta>` CSP y se repitió: sigue sin ejecutarse nada (DOMPurify aguanta por sí solo).
- Los únicos 4 `dangerouslySetInnerHTML` de `src/` (`ui/md.tsx:103`, `chat/conv.tsx:89`, `chat/preview.tsx:121`, `welcome/icons.tsx:44` estático) reciben solo salida de `renderMarkdown`/`sanitize` o literales. `spaces.tsx:835` (docx) y `notes/io.ts:220` pasan por `sanitize()`. `innerHTML` en `pdf.tsx:630` y `main.tsx:41` son literales vacíos.
- Mermaid: `securityLevel:'strict'`, `htmlLabels:false`, SVG como `<img>` data URL (`mermaid.ts:3,33`); `e2e:mermaid` OK (sin alert ni violaciones CSP). Diagramas propios: texto escapado (`export.ts:32`), colores enteros 1-8.
- SVG de usuario solo se pinta como `<img>` (no ejecuta scripts); ningún `window.open`/`location` hacia blobs; único `target=_blank` lleva `noopener noreferrer` (`src/screens/ambient.tsx:194`).
- Nombres de mazo y de nota con HTML se muestran como texto (Preact escapa).
- Ruido esperado: con HTML hostil Chrome registra «script-src-attr inline» (violación CSP) al parsear en DOMPurify (parseo inerte, sin ejecución). No aparece con datos normales (`e2e` «sin errores en consola»).

### 16 · Red
- `connect-src 'self'` + 12 hosts (`index.html:56`), `img-src 'self' blob: data:`, `media-src 'self' blob:`, `script-src 'self'`, `frame-src 'self'`, `object-src 'none'`, `form-action 'none'`; prueba `tests/chat-config.test.ts` compara con `PROVIDERS[*].host`.
- `fetch` en `src/`: `sw.js` (mismo origen), `lib/novedades.ts:34` (`novedades.json` relativo), `chat/account.ts:37` (consulta de saldo OpenRouter/Kimi: solo al abrir «Modelo y claves», nunca en segundo plano). Sin `XMLHttpRequest`, `WebSocket`, `sendBeacon` fuera del guardián de demo.
- Durante la sesión hostil completa (importar, abrir notas/mazos, estudiar, Explorar, Estadísticas) la única petición externa intentada fue la imagen remota inyectada, bloqueada por CSP (L1). Nada se sube sin acción del usuario.
- Cadenas de red inertes en `dist/`: `ai-gateway.vercel.sh` (del SDK de IA; no se usa porque se pasa el objeto modelo, `providers.ts:122`, y la CSP lo bloquearía), dominios de esquemas XML.

### 17 · Copia del código
- Sin source maps (`find dist -name '*.map'` = 0; sin `sourceMappingURL`). Minificado.
- Con `ENGRAMA_PROD=1`: 0 `perfhooks`, 0 `PerfHud`; `#/design` cae a Hoy y no se genera su chunk; `window.__perf` ausente (`perf.ts:12`).
- Prompts del Asistente (`system.ts`, `roles*.ts`) **visibles** en `dist/` por diseño (sin backend no hay dónde esconderlos; documentado en `PROTECCION_CODIGO.md`).
- Endpoints propios: ninguno.

## Hallazgos y estado

| ID | Sev. | Hallazgo | Estado |
|---|---|---|---|
| L1 | Baja | DOMPurify permite `<img src="https://…">` en notas/tarjetas y en la vista previa de propuestas del Asistente (`preview.tsx:121` no pasa por `harden()`). Hoy solo lo frena la CSP (`img-src`), verificado: `https://evil.example/track.png` bloqueado. Si la CSP se relajara o se quitara, sería un canal de rastreo/exfiltración. | Pendiente (defensa en profundidad). Arreglo: en `src/md/render.ts` añadir `uponSanitizeNode`/`afterSanitizeAttributes` que elimine `src` de `<img>` que no sea `blob:`/relativo, o llamar `harden()` en `preview.tsx`. |
| L2 | Baja | Prompt injection indirecto: texto de notas/PDF leído por el modelo puede inducirlo a proponer escrituras. Mitigado por vista previa + Aceptar + deshacer; sin borrado salvo orden explícita del usuario. | Aceptado; el usuario debe revisar la vista previa. |
| L3 | Baja | `upload-guard` no se aplica a entradas **dentro de un `.zip`** de bóveda: `media/fake2.png` y `docs/fake2.pdf` con HTML se importan y escriben (confirmado en OPFS). Sueltos sí se rechazan («el contenido no coincide…»). Sin ejecución posible (solo `<img>`/pdf.js), pero rompe la promesa de R08. | Pendiente. Arreglo: llamar `mismatch(data.subarray(0,16), data.length, ext)` en el bucle de entradas de `parseZip` (`src/io/zip.ts:190`), con el mismo aviso. |
| I1 | Info | `window.__ambient`, `__player`, `__guard`, `__share` (`ambient.ts:267,346`, `app.tsx:165`, `share/sheet.tsx:109`) quedan en producción (ayudas de e2e). Sin secretos; exponen estado de audio/fondo. | Aceptado; opcional `__DEBUG_ROUTES__`. |
| I2 | Info | `settings.tsx:344,463` y `palette.tsx:50` aún enlazan `#/design` (en prod lleva a Hoy). | Pendiente cosmético (ya en `PROTECCION_CODIGO.md`). |
| I3 | Info | `dist/` contiene 8 `https://TU-DOMINIO` (canonical, OG, JSON-LD, robots, sitemap). | Pendiente: sustituir antes de publicar (`LAUNCH_CHECKLIST.md`). |

## Cabeceras HTTP
Documentadas en `docs/lanzamiento/CABECERAS_PENDIENTES.md` (CSP con `frame-ancestors 'self'`, HSTS, `nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, COOP, listas para `vercel.json`/`_headers`). Hoy solo existe la `<meta>` CSP y `<meta name="referrer">` (`index.html:56-57`); sin cabeceras `frame-ancestors`/HSTS/`nosniff` hasta que haya hosting. `style-src 'unsafe-inline'` se mantiene (estilos inline de Preact), documentado.

## Qué queda para cuando haya backend
1. Auth (sesión, MFA, recuperación) y autorización por fila (RLS): IDOR (1), admin/escalada (2), rutas protegidas (3).
2. Precios, cupones, webhooks de pago con firma e idempotencia, y fuerza bruta/rate limit de códigos (6-9).
3. Gate de licencia Pro validado en servidor (hoy `plans.ts` es solo cliente); ofuscar solo ese gate si se desea.
4. Mover el system prompt del Asistente y las claves del plan a un proxy servidor (hoy prompts visibles y claves del usuario en `localStorage`); añadir su host a `connect-src` y a `tests/chat-config.test.ts`.
5. Sync cifrada extremo a extremo (16): modelo de claves, borrado y conflictos; actualizar CSP.
6. Logs de servidor con redacción y alertas (15); `npm audit`/gitleaks en CI ya existen (`ci.yml` job `security`).
7. Rotar cualquier clave de servidor que se cree (hoy no hay ninguna que rotar).
8. Repetir esta verificación (R17) contra el backend: `supabase test db`, RLS, webhooks.
