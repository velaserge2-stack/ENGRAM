# Auditoría de bugs · io, share, welcome, demo, i18n, sw, main

Solo lectura. Ningún archivo de código modificado.

- [MEDIA] [perf] src/io/import.ts:294 · un medio .apkg que ya existe se descomprime dos veces (`f.lazy()` al comparar en buildPlan y otra vez al aplicar en applyPlanIn:392) · comparar con tamaño y CRC del directorio, o reusar el Blob comparado · confianza alta
- [MEDIA] [perf] src/io/import.ts:284-306 · buildPlan compara los archivos existentes en serie (un await de lectura/hash por archivo; en restaurar grande son miles) · Promise.all con concurrencia limitada (4-8) · confianza media
- [MEDIA] [perf] src/io/import.ts:384 · applyPlanIn guarda en `res.previous` el contenido completo previo de cada archivo sobrescrito (también medios grandes) hasta deshacer · guardar solo ruta y tamaño, o copiar a `.app/tmp` y leer al deshacer · confianza media
- [BAJA] [lógica] src/io/import.ts:167-177 · binarios sueltos ≥ 8 MB (STREAMABLE) se añaden sin el tope `maxFileBytes` (200 MB) que sí aplica en la línea 180 · comprobar `f.file.size > LIMITS.maxFileBytes` también aquí · confianza media
- [BAJA] [perf] src/io/apkgexport/sheet.tsx:72-80 · medios leídos en serie (resolveMedia + vault.read por medio) y el tope de tamaño se comprueba después de leer · Promise.all por lotes y comprobar el tamaño antes de leer · confianza media
- [BAJA] [lógica] src/io/apkgexport/sheet.tsx:100 · `transfer` usa `b.buffer` de cada medio; si un Uint8Array es vista sobre un buffer compartido, se separa el resto o falla con DataCloneError · copiar con `slice()` o transferir solo buffers propios · confianza baja
- [BAJA] [lógica] src/io/apkg.ts:246-462 · `db` (sql.js) solo se cierra al final; una excepción en medio la deja abierta · `try/finally` con `db.close()` · confianza media (impacto bajo: el Worker termina)
- [BAJA] [lógica] src/share/sheet.tsx:49 · useMemo de `sum` sin `s.timeZone`, `s.dayStartHour`, `s.streakMin` ni `app.col?.log` en las dependencias · añadirlas · confianza media (hoy no cambian con la hoja abierta)
- [BAJA] [visual] src/share/sheet.tsx:184 y 191 · `.map` sin `key` (botones de lugares recientes y filas de «Qué mostrar») · `key={x}` y `key={k}` · confianza alta
- [BAJA] [perf] src/demo/boot.ts:104 · MutationObserver consulta `.toast` en todo el documento en cada mutación durante 15 s · observar solo el contenedor de avisos · confianza media
- [MEDIA] [regla] src/i18n/es.json:147, 822, 2049, 2686 (y en/fr) · textos de interfaz con marcas de Apple («Safari», «iPad», «Apple Pencil», «iPhone», «Mac») · CLAUDE.md prohíbe «nombre o marcas de Apple»; decidir si las menciones descriptivas son aceptables, si no, sustituir por términos genéricos · confianza media (depende de cómo se lea la regla)

Revisado sin hallazgos claros: src/io/share.ts, zip.ts, zipblob.ts, src/share/card.ts y period.ts, src/welcome/*.tsx, src/demo/guard.ts, src/i18n/index.ts (los códigos de VaultError casan con las claves), src/sw.js, src/sw-register.ts, src/main.tsx. Toda escritura de import pasa por `batch` (Batch/SafeVault).

No revisado: apkg.ts (más allá de la lectura de colección y el cierre de db), apkgexport/map.ts, sched.ts, write.ts (solo búsqueda de patrones cuadráticos), zipindex.ts, extract.ts, csv.ts, limits.ts, la mitad final de src/welcome/landing.tsx y access.tsx, src/demo/chat.ts y deck.ts, y los JSON de i18n por claves (solo se buscaron textos sin t()). No se probó ninguna ruta en navegador ni se ejecutaron tests.
