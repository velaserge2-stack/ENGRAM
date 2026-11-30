# Verificación independiente · notas-pestanas (3b903eb, 9508314)

Base real: origin/main `f2fefcc` (el `main` local está atrasado en `8a49690`; para comparar se usó `f2fefcc` en `/tmp/vmain`). Chromium, bóveda de ejemplo. Nada de código modificado.

## Veredicto: NO LISTO (2 bloqueantes menores de corregir; sin pérdida irrecuperable de datos)

## Resultados
| Paso | Resultado |
|---|---|
| typecheck | OK |
| `npm test` | 157 archivos OK, 1450 pruebas OK, 3 omitidas |
| build | OK |
| e2e: notaspro, uiaudit, barra, papelera, e2e (smoke), design | OK (tandas limpias, una a una) |
| e2e:tabs | **INESTABLE**: pasó 1 de 9 corridas completas (falla en sitios distintos: «texto sin guardar de alfa», «Máximo 12 pestañas», «Kb» tras Ctrl+Alt+PageUp, «cerrar la pestaña»). Cada sección sola pasa casi siempre (basico 10/10, teclado 2/3). |
| e2e:notas-perf | Falla igual en `main` f2fefcc (timeout de 280 s sin llegar al final, con fixtures generados): ya fallaba, no es regresión. |
| `MODE=compare e2e:phone` vs línea base de main | main contra su propia línea base: 716 px en las 36 capturas (avatar aleatorio; 1 captura 1864 px). Rama: 715–716 px en las 36, la misma constante. Sin diferencias fuera del ruido, tampoco en Notas. Primera comparación hecha contra un main equivocado (8a49690) daba 8344 px en «addons»: era la base, no la rama. |

## Bloqueantes
1. **e2e:tabs inestable (fallo de e2e nuevo) con causa real de producto.** `src/notes/tabsbar.tsx` (punto `.ntab-dot`, ~línea 222) y `src/screens/notes-tabs.css:7-9`: el punto de «sin guardar» aparece/desaparece y la pestaña cambia de ancho (medido: 100 px → 114 px → 100 px a los ~0,5 s de teclear). Al desaparecer, la ✕ (44 px, pegada al texto) queda bajo el puntero y un clic en el centro de una pestaña de título corto la cierra (con título «AA» el clic en el centro cierra siempre: 12/12). Cierra sin perder texto (se vuelca antes), pero es un cierre accidental y hace fallar las pruebas. Arreglo: reservar siempre el hueco del punto (`visibility:hidden` o posición absoluta), y/o separar la ✕ del texto; en `e2e/tabs.mjs` hacer clic sobre `.ntab-t`.
2. **Carrera al teclear durante el renombrado: reproducida 3/3.** En `useTabs.rename` (`tabsbar.tsx`, `rename`: `settle` → `renameNote` → `moved()`/`noteStore.forget(path)`) el editor sigue montado sobre la ruta vieja hasta que cambia la ruta. Lo tecleado en ese intervalo se guarda en `notes/Carrera.md` (resucita el archivo viejo) y la nota renombrada `Carrera2.md` queda sin ese texto. No se pierde texto (está en el archivo resucitado), pero queda una nota duplicada y el texto «desaparece» de la que ve el usuario; los enlaces ya apuntan a la nueva. Gravedad media. Arreglo: bloquear el editor (`inert`/solo lectura) mientras `rename` está en curso, o que `noteStore` retarge el guardado pendiente de la ruta vieja a la nueva antes de `forget`.

## Menores
- Renombrar a `Tareas` (o `Stickies`) se acepta y la nota queda en `notes/Tareas.md`, el archivo del add-on «Tareas» (`rename.ts` solo bloquea renombrar desde esos nombres, no hacia ellos; `reservedFolderName` no cubre `Tareas`/`Stickies`). Riesgo de confusión si se enciende el add-on.
- Dos notas con el mismo título en carpetas distintas muestran dos pestañas idénticas «Dup» (sin desambiguar). El aviso de enlaces ambiguos sí sale y `[[Dup]]` no se toca (correcto).
- Teclado: `mod+alt+w/PageUp/PageDown` no chocan con ningún atajo de `keys.ts`. `step()` usa la pestaña activa del estado, que se actualiza un efecto después de navegar: dos atajos muy seguidos pueden saltarse una pestaña (probable causa del fallo «Kb»).
- Capturas: en iPad (1180) el encabezado compacto se ve bien y la barra de pestañas no solapa; en 1440 la barra de acciones sigue en 2 filas; el título «Materias» del explorador se superpone con sus botones en 1180 (probablemente anterior; no se comparó con main). En teléfono la página se desplaza y la barra queda fuera de la captura (sin solapes).

## Comprobado y correcto
- Cambio inmediato de pestaña tras teclear: texto conservado y persistido tras recargar (sin pérdida).
- Renombrar con texto sin guardar: texto íntegro, un solo archivo. Existente, `a|b`, vacío, `.oculta`, `../x`, `Diario`, `a[[b]]`: aviso y se queda el título. Solo mayúsculas (`Otra`→`otra`) funciona y se deshace.
- Enlaces `[[X]]`, `[[X|alias]]`, `![[X]]`, `[[x#ancla]]` (sin distinguir mayúsculas) se actualizan desde otra nota; «1 enlace actualizado»; Deshacer los devuelve. (La prueba de fences con Enter no se pudo montar por el teclado de Playwright; la cubre `tests/notes-rename.test.ts`, verde.)
- Borrar nota abierta: cierra su pestaña y pasa a la vecina. Límite de 12: la 13.ª no se abre y no se cierra nada. Almacenamiento con rutas inexistentes/tipos erróneos/JSON roto: se descarta en silencio y la app arranca.
- Títulos larguísimos, emoji, RTL, acentos: sin scroll horizontal de página (la tira se desplaza), pestañas 175–218 px.
- i18n: 24 claves `tabs.*` con paridad es/en/fr y todas usadas; sin `console.*`, sin `title=` nativo, sin color nuevo ni `z-index` en `notes-tabs.css`; roles `tablist`/`tab`/`aria-selected` presentes.
- No verificado: restaurar de la papelera y que reabra la pestaña; mover una nota abierta desde su hoja.

Capturas: `docs/notas-pestanas/capturas/` (desktop, ipad, phone × 4 pestañas y renombrando).

## Re-verificación (agente independiente, rama con 5b99103 + c68049e + 51b9025)
**Veredicto: LISTO PARA UNIR.** Bloqueantes: ninguno. B1 y B2 resueltos.

- **B2 (carrera al renombrar), reproducida de verdad** (Chromium, OPFS, `?app`; `Worker.postMessage` retrasado con `addInitScript`; se confirma Enter y se teclea al instante en el editor; revisión a los 3 s de los archivos en OPFS):
  - Antes (e8e124a), retraso 400 ms: falla 3/3 (el texto tecleado cae en el archivo viejo `Carrera0.md`, que resucita; la nota renombrada no lo tiene).
  - Ahora, 400 ms ×4 y 120 ms ×10: 14/14 correcto. Un solo archivo (`Zeta*.md`) con el texto base y el tecleado, sin archivo viejo; Deshacer del renombrado deja un solo archivo `Carrera*.md` con todo el texto, sin duplicar y sin perder; renombrado FALLIDO (nombre existente) con tecleo simultáneo: el texto queda en la nota original y la existente no se toca.
  - Sin retraso (0 ms): las iteraciones donde el teclado llegó al `textarea` pasaron todas; las que no, fueron del arnés (teclas a `BODY`, el bloque aún no estaba montado), sin ningún aviso «Nota movida» ni texto en ningún archivo. Script en /tmp/rv/race.mjs (no se versiona).
- **B1:** `BROWSER=chromium npm run e2e:tabs` 9 de 9 con exit 0. Ancho de la pestaña «AA» medido 91 veces antes, durante y después de teclear (punto visible/oculto): 112,6 px y ✕ en x=384,6 constantes (sin saltos).
- **Regresión:** typecheck OK; `npm test` 157 archivos / 1452 pruebas OK (3 omitidas); build OK; e2e:notaspro, barra, uiaudit, design, glass y e2e (smoke) exit 0 en Chromium.
- **Pantallas anchas:** 1920×1080 y 2560×1440 sin desbordamiento horizontal; pestañas, encabezado, barra del editor y panel derecho sin solapes (`capturas/wide-1920.jpg`, `wide-2560.jpg`).
- **Menores (no bloquean):** en 1920 y 2560 el título «Materias» del explorador se superpone con sus botones (ya anotado en 1180; parece anterior a la rama); el tooltip «Nota nueva» queda visible en la captura (cursor encima). No se ejecutó e2e:phone ni se probó en WebKit/Safari/iPad reales.
