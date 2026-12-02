# GREX · Registro PROMPT 23 (`grex-mascota`)

- **Reutilizado**: `Mascot`/`useMascotState` (`src/chat/mascot.tsx`), `mascot.css`, roles/niveles y `subscribePrefs` (`src/chat/roles.ts`), `settings.chat.mascotAccent` (`src/lib/settings.ts`) y montajes en `panel.tsx`, `dock.tsx`, `conv.tsx` y `preview.tsx`.
- **Fase 1**: flag `mascotAccent`, `subscribePrefs` reactivo al cambiar rol/socrático/nivel, selector en `assistant.tsx` e i18n (`es/en/fr`).
- **Fase 2**: SVG GREX inline con 5 accesorios por modo, ceja/globo `socratic`, estetoscopio `clinica`, versión simplificada `≤ 36 px` (`data-small="1"`), 7 estados (`joy`, `sleep` incluidos) y monocromo vs `--accent`.
- **Fase 3**: árbitro de animación única, seguimiento de puntero con `rAF`, 3 toques `dizzy`, `sleep` por inactividad (60 s / descanso Pomodoro) y `pulseMascot('joy' | 'error')`.
- **Fase 4**: cableado de `mode`, `socratic`, `level`, `accent` y `animate` en `panel.tsx`, `dock.tsx`, `conv.tsx` (avatar estático + cabecera + estado vacío) y pulsos en `preview.tsx`.
- **Fase 5**: `e2e/mascot-mount.mjs` + `e2e/mascot.mjs` (5 modos, 7 estados, variantes, `data-small`, `reducedMotion`, 0 consola/red externa, capturas `mascot-grex.png` y `mascot-reduced.png`).
- **Decisiones**: SVG puro sin red ni imágenes externas; solo `transform`/`opacity`; pausa en `visibilitychange` y `prefers-reduced-motion: reduce`; una sola mascota animada activa.
- **Pendiente en iPad/Safari real**: validar fluidez/batería en WebKit iPadOS, respuesta táctil (`pointerdown`/3 toques), `prefers-reduced-motion` del sistema, contraste sobre `.glass` oscuro y legibilidad Retina a `24 px` y `34 px`.
