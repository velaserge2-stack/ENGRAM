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
