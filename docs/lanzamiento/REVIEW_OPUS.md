# Revisión (Opus) — rama `claude/awesome-cori-5d6jxf`

Alcance: `git diff main...HEAD` en `src/`, `vite.config.ts`, `index.html`, `.github/`, `public/legal`, `public/404.html`. Solo lectura; se hizo un build de comprobación (normal y `ENGRAMA_PROD=1`) fuera de `dist/`.

## 1 · Regresiones de comportamiento

| Sev. | Dónde | Hallazgo | Arreglo propuesto |
|---|---|---|---|
| **Media-alta** | `src/io/zip.ts:206-211` | Restaurar un **respaldo propio** omite (con aviso) archivos del usuario cuyo contenido no coincide con la extensión. Esos archivos existen en bóvedas reales: `saveImage` (antes de esta rama) tomaba la extensión de `file.type`, que el navegador deduce del nombre, así que un `.png` que en realidad es JPEG (descargas, WhatsApp) quedó como `media/x.png` con bytes JPEG. Igual con bóvedas de Obsidian. Resultado: un respaldo que no se restaura completo (pérdida de datos), aunque el navegador mostraba la imagen sin problema. | Rechazar solo si los bytes **no son ninguna** imagen/PDF conocida (`sniff(head) === null`), no si son *otra* imagen; o no aplicar el filtro a entradas de un zip `engrama-vault` (con manifiesto). |
| Media | `src/lib/upload-guard.ts:28-33` (y `import.ts:184`, `images.ts:20`) | Mismo falso positivo al importar sueltos o pegar o insertar: `foto.png` con JPEG, o `image/png` declarado con bytes JPEG, ahora se rechaza. Tampoco hay HEIC renombrado a `.jpg`. | Mismo criterio: `mismatch` = `sniff(head) === null` (o tipo distinto **y** no imagen) + límite de tamaño. |
| Media | `upload-guard.ts:15` | `%PDF-` se exige en el byte 0; la especificación y los lectores (pdf.js incluido) admiten basura inicial (≤ 1024 B), común en PDF de escáneres o servidores. Se rechazan PDF legítimos. | Buscar `%PDF-` en los primeros 1024 bytes (leer `slice(0,1024)`). |
| Baja-media | `src/screens/examedit.tsx:76`, `src/screens/inbox.tsx:68` | `saveImage` ahora lanza; estos dos llamadores no tienen `try`: en examedit el rechazo queda sin manejar y sin aviso (no pasa nada al elegir la imagen); en la Bandeja puede abortar toda la captura. | Envolver como en `notes.tsx` (`saveImg`) / `spaces.tsx:716` con `app.toast(errMsg(e))`. |
| Baja | `upload-guard.ts:5` | Imágenes de más de 50 MB (PNG panorámicos o escaneos), aceptadas antes, ahora se rechazan. | Aceptable; si se mantiene, decirlo en el aviso o subir el límite. |
| Info | `import.ts:161` | Los PDF ≥ `STREAM_FROM` se escriben por trozos antes del filtro: no se comprueban (incoherente con «sueltos bloqueados» del informe). | Leer los 16 primeros bytes del `File` antes de `writeStream`. |
| OK | — | Extensiones en mayúsculas (`.JPG`) y MIME vacío o genérico (`application/octet-stream`, `image/jpg`): se resuelven por la extensión, sin falsos positivos. HEIC, SVG, AVIF y BMP pasan (no comprobables). Firmas JPEG: `FF D8 FF` cubre JFIF, EXIF y SPIFF. | — |
| OK | `src/md/render.ts:24` `LOCAL_SRC` | Relativas (`media/a:b.png`, `/x.png`), `blob:`, `data:image/*` pasan; solo se bloquean esquemas (`https:`, `//`, `javascript:`). Los `![[…]]` usan `data-media` y no se ven afectados. Solo se rompe `![](foto:1.png)`, un caso marginal. Las imágenes remotas ya las bloqueaba la CSP. | — |

## 2 · `vite.config.ts` / `ENGRAMA_PROD`
- `__DEBUG_ROUTES__` vale `true` por defecto (`ENGRAMA_PROD !== '1'`); Vitest y los e2e siguen igual. Build comprobado: prod 233 assets frente a 238 normal (sin chunk de `design`), `sw.js` generado en ambos.
- `dropConsole: true` quita **todo** `console.*`, `warn` y `error` incluidos (main: 33→7 `console.error`; los que quedan son de Workers, que no pasan por esa salida). Se pierden los diagnósticos de `sw-register`, `autosave` y `vault/open` en producción. **Baja**: si se quieren conservar, usar `pure: ['console.log','console.debug']` en lugar de `dropConsole`. `docs/lanzamiento/PROTECCION_CODIGO.md:8` describe `pure` para log/debug, lo que no coincide con el código.
- `esbuild: { drop, legalComments }` es configuración muerta en Vite 8 (lo dice el propio comentario). **Info**: quitarla.
- **Media (proceso)**: `.github/workflows/ci.yml` despliega `main` con `npm run build` **sin** `ENGRAMA_PROD=1`, así que GitHub Pages publica `#/design`, `?perf` y `window.__*`. Arreglo: build de despliegue aparte con `ENGRAMA_PROD=1`, después de los e2e.

## 3 · CSP (`index.html:56`)
Sin hallazgos. `frame-src 'self'` y `manifest-src 'self'` coinciden con lo que ya daba `default-src 'self'` (iframe de demo del mismo origen, manifiesto). Workers (`worker-src 'self' blob:`), pdfjs, mermaid (SVG como `data:` en `<img>`), `blob:` y el SW no cambian. El JSON-LD inline es un bloque de datos y la CSP no lo bloquea. Se añadió `api.tokenrouter.com` (12 hosts).

## 4 · Textos legales y `SECURITY_REPORT.md`
- **Media**: `privacidad.html` §2 dice «no tiene servidor propio que reciba tu información». El hosting sí recibe IP y agente de usuario en sus registros (carga de la app, actualizaciones del SW, `novedades.json`). Arreglo: añadir un párrafo sobre los registros técnicos del proveedor de hosting.
- **Baja**: `cookies.html` dice que los «Ajustes y preferencias» van en `localStorage`. En realidad, los ajustes viven en `.app/settings.json`, dentro de la bóveda (`src/lib/settings.ts:6`). En `localStorage` solo hay claves, uso, novedades y algunas preferencias. Corregir la fila.
- **Baja**: «La Aplicación no tiene cuentas» frente al botón «Crear cuenta» de la landing (`bienvenida.crear`). Unificar el término.
- **Baja**: `SECURITY_REPORT.md` está desactualizado frente a esta rama: dice «No se modificó código» y deja L1, L3, I1 e I2 como «Pendiente», cuando ya están implementados (`render.ts` `LOCAL_SRC`, `zip.ts`, `__DEBUG_ROUTES__` en `ambient`, `player`, `share`, `settings` y `palette`). `__guard` (`app.tsx`) sigue expuesto. Además, «`src/` tiene 0 `console.*`» (PROTECCION_CODIGO) contradice los 9 que cuenta el informe.
- OK: lista de 12 proveedores, «Olvidar claves» (`chat.olvidar`), sin cookies (0 `document.cookie`), IA marcada (`origen: ia`).

## 5 · CI
Sin hallazgos que rompan jobs. `security` es independiente (`deploy` solo `needs: test`). `npm audit` funciona con el lockfile sin `npm ci`. `go install …/gitleaks/v8@v8.21.2` es válido. Dependabot es correcto. Nota: un aviso futuro `high` de `npm audit` dejará la CI en rojo sin bloquear el despliegue (esperado).
- **Baja**: `public/404.html` usa `<a href="/">`. Con `base: './'` en una subcarpeta de GitHub Pages, lleva a la raíz del dominio. Usar una ruta relativa al sitio, o fijarla al definir el dominio.

## 6 · i18n
Sin hallazgos. `upload.archivo_no_coincide`, `bienvenida.foot_legal` y `bienvenida.leg_*` están en es, en y fr, y los textos de 12 proveedores se actualizaron en los tres idiomas. Las páginas `public/legal/*.html` están solo en español; es aceptable en un borrador, pero hay que anotarlo.
