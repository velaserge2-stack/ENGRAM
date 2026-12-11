# Fase 0 · línea base: búsqueda, notas e inicio

Chromium en contenedor, 3 corridas, commit `ee949cf`+harness `?app&perf`. Datos crudos: `fase0-busqueda.json`.

| Métrica | M | L |
|---|---|---|
| Arranque frío hasta Hoy | ~0.8 s | ~1.5 s |
| Arranque caliente hasta Hoy | ~0.6 s | ~1.3 s |
| Índice de búsqueda (leer + `reset`) | ~0.6 s | **~2.35 s** |
| Consulta (mediana / p95) | 16 / 26 ms | 17 / 20 ms |
| Abrir nota 1 MB | 1.73 s | |
| Buscar en nota 1 MB | 302 ms | |

Hallazgos que ajustan el plan:
- El índice L cuesta ≈ 2.4 s, no 5 s. Fase 1 (`sync`) y 3 (caché) apuntan a ese número.
- La consulta ya es barata (≈ 17 ms): la Fase 2 difícilmente llega al 15 %; medir antes de tocar.
- Búsqueda en PDF (300 páginas): **sin medir** (el harness no la cubre).
- Ojo: `docs/rendimiento/05-busqueda.md` ya descartó una vez saltar `reset` (sin mejora visible: el índice vive en su Worker). Fase 1 debe demostrar ≥ 15 % en una métrica que el usuario vea.

## Fase 1 · `notesIndex.sync` (commit `670c1ba`)
Tras editar 1 nota (`fase1-sync.json`, 3 corridas):

| | M (500 notas) | L (2 000 notas) |
|---|---|---|
| `reset` completo (solo indexar) | ~140–157 ms | ~528 ms |
| `sync` con 1 cambio | ~4 ms | ~13 ms |
| Mejora | −97 % | −97 % |

Pasa el criterio del 15 % sobre el paso de indexado. Lo que ve el usuario en L sigue dominado por leer textos (≈ 1.9 s en frío, ya cubierto por `textcache`), así que la ganancia visible es la del reindexado tras cada cambio (Notas y Asistente). `ensureIndex` del Asistente ya usa `sync` (Fase 5, cambio 1).
Fase 2: se descarta por ahora (consulta ≈ 17 ms; no hay 15 % que ganar).

## Fase 4 · búsqueda en PDF con Worker: descartada
Primera búsqueda, PDF de 300 páginas, Chromium, 5 corridas (`fase4-antes.json`, `fase4-despues.json`):

| | Mediana |
|---|---|
| Hilo principal (actual, cede cada 4 páginas) | 636.8 ms |
| Worker (pdfjs + copia del archivo) | 736.5 ms (+16 %, peor) |

Criterio del 15 % no cumplido: no se conserva el cambio. Queda la medición (`ONLY=busqueda-pdf`, `scripts/pdf-fixture.mjs`) y el bucle movido a `src/pdf/text.ts`. No medido: extraer en segundo plano al abrir y buscar mucho después.
Consecuencia: Fase 5 cambio 2 (reutilizar caché de PDF del chat) queda sin base y se omite.
