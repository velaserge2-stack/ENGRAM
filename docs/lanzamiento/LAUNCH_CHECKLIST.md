# Lista de lanzamiento (pasos del usuario)

Alcance actual: app estática, sin backend. Marca cada casilla al hacerla. Comandos desde la raíz del repo.

## 0. Antes de publicar (en tu máquina)
- [ ] `npm run typecheck && npm test`
- [ ] `ENGRAMA_PROD=1 npm run build` (siempre con `ENGRAMA_PROD=1` para publicar: quita `perfhooks`, `PerfHud` y `#/design`).
- [ ] `ls dist` no contiene `*.map`: `find dist -name '*.map'` debe dar 0 líneas.
- [ ] Secretos: `gitleaks detect --source . --log-opts="--all" --redact` → `no leaks found`; `npm audit --omit=dev --audit-level=high` → 0.
- [ ] Corregir L1 y L3 de `SECURITY_REPORT.md` si quieres cerrar las dos bajas (opcional, no bloquean).

## 1. Hosting y cabeceras
Elige un host estático con HTTPS (Vercel, Netlify, Cloudflare Pages o GitHub Pages). GitHub Pages **no** permite cabeceras personalizadas: usa uno de los otros tres si quieres las cabeceras.
1. [ ] Crea el proyecto y conecta el repo; comando de build `ENGRAMA_PROD=1 npm run build`, carpeta de salida `dist`.
2. [ ] Cabeceras: copia de `docs/lanzamiento/CABECERAS_PENDIENTES.md`:
   - Vercel: crea `vercel.json` en la raíz con el bloque «vercel.json».
   - Netlify / Cloudflare Pages: crea `public/_headers` con el bloque «_headers».
3. [ ] Mantén `frame-ancestors 'self'` y `X-Frame-Options: SAMEORIGIN` (la landing embebe la app en un `<iframe>` del mismo origen para la demo). **No** uses `DENY`/`'none'`.
4. [ ] Revisa en el host: `base: './'` de `vite.config.ts` (si sirves en la raíz del dominio, valora `/`) y que el service worker y el manifest sigan funcionando.
5. [ ] Tras desplegar, comprueba cabeceras: `curl -sI https://TU-DOMINIO/ | rg -i "content-security|strict-transport|x-content-type|x-frame|referrer|permissions|cross-origin"` (los siete deben aparecer) y en https://securityheaders.com.
6. [ ] En iPad real con Safari: abre la app instalada, prueba dictado (`microphone=(self)`), la demo de la landing y que no haya avisos CSP en la consola.
7. [ ] Si añades la cabecera CSP y quitas la `<meta>`, actualiza `tests/chat-config.test.ts` (lee la meta). Los 12 hosts de `connect-src` deben seguir igual que `PROVIDERS[*].host`.
8. [ ] Decide `HSTS preload` y `upgrade-insecure-requests` solo cuando el dominio ya funcione bien.

## 2. Sustituir `TU-DOMINIO`
1. [ ] Busca: `rg -n "TU-DOMINIO" index.html public/` (lugares: `index.html` canonical, `og:url`, `og:image`, `twitter:image`, JSON-LD `url`/`image`; `public/robots.txt` línea `Sitemap:`; `public/sitemap.xml` `<loc>`).
2. [ ] Sustituye por tu dominio con `https://` (por ejemplo `sed -i 's#https://TU-DOMINIO#https://tudominio.com#g' index.html public/robots.txt public/sitemap.xml`).
3. [ ] Verifica 0 restos: `rg -n "TU-DOMINIO" index.html public/` y, tras build, `grep -rl TU-DOMINIO dist` (nada).
4. [ ] Revisa que `og-image.png` (1200×630) se vea bien (no se revisó el contenido visual).
5. [ ] Si pasas a `/legal/` indexable, quita `noindex` y añade las páginas a `public/sitemap.xml` (hoy están excluidas a propósito).

## 3. Legales con abogado
Archivos: `public/legal/{aviso-legal,privacidad,terminos,cookies,contacto}.html`. Cada uno trae marcas `[[PENDIENTE …]]` (cookies 2, privacidad 5, contacto 4, aviso-legal 5, términos 6 = 22 en total).
1. [ ] Lista las marcas: `rg -n "\[\[PENDIENTE" public/legal`.
2. [ ] Entrega los 5 archivos a tu abogado (o a un despacho mexicano con práctica en protección de datos): son **borradores**, no asesoría legal.
3. [ ] Dale estos hechos para que los refleje: la app es 100 % local, sin cuentas ni telemetría; no hay servidor propio; el add-on «Asistente» está apagado por defecto y, si el usuario lo enciende con su propia clave, envía el contenido que elija a Gemini, Groq, OpenRouter, Kimi, NVIDIA, Mistral, Cerebras, DeepSeek, Together, OpenAI, xAI o TokenRouter (el usuario es quien contrata con ellos); la clave vive solo en el dispositivo.
4. [ ] Rellena identidad del responsable, domicilio, correo de contacto, jurisdicción y fecha. Quita cada `[[PENDIENTE]]` al resolverlo; al final: `rg -n "\[\[PENDIENTE" public/legal` debe dar 0.
5. [ ] Confirma si los planes de pago «Próximamente» deben mencionarse en términos/aviso. No publiques cobros sin términos de venta revisados.
6. [ ] Enlaza los legales desde el pie de la landing y verifica que carguen en producción.

## 4. Google Business Profile (opcional; solo si hay negocio o presencia local)
1. [ ] Entra a https://business.google.com con la cuenta de la marca y crea el perfil (nombre, categoría «Software company»/«Educational software», sitio web `https://TU-DOMINIO`).
2. [ ] Si no atiendes en dirección física, marca «negocio sin local» y usa el área de servicio.
3. [ ] Verifica el perfil (código postal, llamada o vídeo, según te pida Google).
4. [ ] Mantén nombre, logotipo (`assets/brand/logo-original.png`), URL y descripción iguales a la landing y al JSON-LD de `index.html`.
5. [ ] No pongas reseñas ni valoraciones inventadas; el JSON-LD no lleva `aggregateRating` a propósito.

## 5. Search Console
1. [ ] Entra a https://search.google.com/search-console → «Añadir propiedad» → «Dominio» (recomendado) o «Prefijo de URL» `https://TU-DOMINIO/`.
2. [ ] Verifica: para Dominio, el registro TXT en tu DNS; para Prefijo, la etiqueta `<meta name="google-site-verification">` en `index.html` (la CSP no se ve afectada) o el archivo HTML en `public/`. Vuelve a desplegar si la pones en el repo.
3. [ ] Envía `https://TU-DOMINIO/sitemap.xml` en «Sitemaps».
4. [ ] «Inspección de URL» de `/` → «Solicitar indexación».
5. [ ] Recuerda: la landing se pinta con JavaScript; el HTML inicial solo trae la pantalla de carga. Si el rastreo muestra poco contenido, valora pre-render o un `<noscript>` (pendiente en `R12.md`).
6. [ ] `/?app` y `/?demo=1` están en `Disallow` de `robots.txt` a propósito (la app no se indexa).
7. [ ] Opcional: Bing Webmaster Tools importando desde Search Console.

## 6. Después: reactivar backend, cuentas y pagos (fuera de alcance hoy)
Orden recomendado (fichas originales en `docs/lanzamiento/RUTAS.md`: R00-R07, R09a, R11):
1. [ ] R00: crea proyecto Supabase y proyecto de hosting con funciones. Variables **solo en el panel** (nunca en el repo ni `.env` versionado): `SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `MP_WEBHOOK_SECRET`, `MP_ACCESS_TOKEN`.
2. [ ] R02: esquema + RLS por fila (`supabase test db` debe pasar).
3. [ ] R01: autenticación (registro, login, recuperación, sesión) y R03/R04: pagos Stripe y Mercado Pago con precio **calculado en servidor** y webhooks firmados e idempotentes.
4. [ ] R05 cupones y R06 chatbot servidor (mover el system prompt y la clave del plan al servidor); R07 sync cifrada.
5. [ ] Actualiza CSP `connect-src` con los dominios nuevos (Supabase, Stripe) **y** `tests/chat-config.test.ts`; revisa `frame-src` si Stripe usa iframe.
6. [ ] Reemplaza `plans.ts` («Próximamente») por el estado real del plan leído del servidor; el gate Pro se valida en servidor.
7. [ ] Repite la verificación R17 completa (IDOR, escalada, webhook, cupones, fuerza bruta, logs) y actualiza `SECURITY_REPORT.md`; añade `rg -n "service_role|SUPABASE_SERVICE|STRIPE_SECRET|MP_ACCESS_TOKEN" src dist` (debe dar 0) a CI.
8. [ ] Rota cualquier clave que alguna vez se haya pegado en un chat, issue o commit; activa alertas de gasto y de errores del servidor.
9. [ ] Actualiza `privacidad.html` y `terminos.html` (ya habrá cuentas, pagos y datos en servidor) y vuelve a pasarlos por el abogado.
