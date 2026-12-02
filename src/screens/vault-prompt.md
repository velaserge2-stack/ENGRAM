# PROMPT: Vault de Engrama desde mis PDFs (notas con imágenes, mazos, simulacros, diagramas y calendario de estudio)

Te adjunto PDFs de estudio. Conviértelos en un **vault listo para importar en Engrama** (PWA de repetición espaciada y notas; los archivos `.md` son la fuente de verdad) y entrégalo como **un solo `.zip`** con las carpetas `decks/`, `notes/`, `media/`, `exams-bank/`, `exams/` y `calendar/`. Los formatos de abajo son los que lee el código de la app: úsalos **tal cual**, y haz que todos los archivos **concuerden entre sí** (§9). Responde en español de México. Trabaja con Python (PyMuPDF/`fitz`, Pillow, `zipfile`, `pytesseract` si hay escaneos) y guarda todo en disco; no pegues en el chat el texto de los PDFs ni archivos completos.

## DATOS (si falta alguno, pregúntalo junto con el árbol de la Fase 0)
```
Materia:
Fecha de inicio (AAAA-MM-DD):
Fecha del examen real (AAAA-MM-DD, opcional):
Días de estudio: lunes a sábado
Hora de inicio: 18:00
Minutos de estudio por día: 120
Tarjetas nuevas máximas por día: 30
Simulacro integrador (sí/no): no
Ya tengo eventos propios en el calendario de Engrama (sí/no): no
```

## Reglas no negociables
- **Fidelidad**: todo contenido sale de los PDFs. Nada de cifras, dosis, clasificaciones o criterios que el PDF no sostenga. Lo dudoso, contradictorio o ilegible se marca en la nota con `> [!warning] Verificar: …` y **no** genera tarjeta ni pregunta. PDF escaneado: OCR y avisa la calidad. Los casos clínicos y los distractores pueden ser inventados, pero la respuesta correcta y su explicación deben apoyarse en el PDF. Todo lo generado lleva `origen: ia` y yo lo reviso.
- **Nombres de archivos y carpetas**: escritos normal, con espacios y acentos; **nunca `_`** (ni como espacio ni en ningún otro lugar). Con número de orden y cero a la izquierda (`01. Cáncer de próstata`; 3 dígitos si hay más de 99). Sin `\ / : * ? " < > | # ^ [ ] ,`, sin punto ni espacio al final, ≤ 80 caracteres por nombre, Unicode NFC. Materia, tema y subtema no llevan comas ni dos puntos (se usan en listas del frontmatter).
- **Títulos de nota únicos en todo el vault**: los `[[wikilinks]]` se resuelven por el título (nombre del archivo sin `.md`). Por eso el prefijo incluye el tema (`01.02 …`) y el nombre dice de qué trata aunque el subtema sea genérico (`02.03 Tratamiento del cáncer de próstata`, no `02.03 Tratamiento`).
- No incluyas `.app/`, `manifest.json`, `templates/` ni `docs/`.
- **Genera el contenido como datos** (dicts/JSON) y **renderiza los archivos con código** desde una tabla maestra (§1): rutas, ids, tags, enlaces y temas nunca se reescriben a mano.
- Trabaja **un Tema a la vez** y guarda en disco al terminar cada uno. Si la sesión se corta, entrega lo terminado en un zip parcial (`… (parcial hasta el tema NN).zip`) y dime qué falta.

## 0. Fases
1. **Fase 0 · Lectura y plan.** Extrae texto, índice, encabezados, figuras y tablas de cada PDF (con página). Si traen temario o índice, respétalo. Propón el **árbol Materia → Temas → Subtemas** con páginas de origen y, por subtema, nº estimado de tarjetas, preguntas, imágenes y diagramas. Muéstralo con las preguntas pendientes y los supuestos del calendario (≤ 40 líneas) y **detente: espera mi «ok»**.
2. **Fase 1 · Tabla maestra** (§1).
3. **Fase 2 · Por Tema:** notas (§2), índices (§3), imágenes (§4), diagramas (§5), mazos (§6) y banco de simulacro (§7).
4. **Fase 3 · Calendario** (§8).
5. **Fase 4 · Verificación y entrega** (§10).

## 1. Estructura y tabla maestra
```
decks/<Materia>/<NN. Tema>/<NN.MM Subtema>.md
notes/<Materia>/00. Índice de <Materia>.md
notes/<Materia>/00. Plan de estudio de <Materia>.md
notes/<Materia>/<NN. Tema>/<NN.00 Índice de Tema>.md
notes/<Materia>/<NN. Tema>/<NN.MM Subtema>.md
media/<Materia> NN.MM - <descripción corta>.png
exams-bank/<Materia> - NN. <Tema> - Simulacro.md        (+ <Materia> - Simulacro integrador.md si lo pedí)
exams/<Materia> - Examen.md                              (solo si di la fecha del examen)
calendar/estudio.ics                                     (o Plan de estudio <Materia>.ics si ya tengo eventos propios)
```
- Engrama organiza las notas en **tres niveles fijos: Materia → Tema → Nota** (más profundo queda «sin clasificar»). Las subcarpetas son los Temas; los subíndices son los índices de Tema. Los Subtemas son notas, no carpetas.
- Nombre del mazo = título de la nota del mismo subtema = `NN.MM Subtema` (el prefijo `NN` es el número del tema).
- **Tabla maestra**, un registro por subtema: `materia, tema_num, tema, sub_num, subtema, titulo (NN.MM …), ruta_nota, ruta_mazo, id_nota, id_mazo, tags, paginas_pdf, imagenes[], diagramas[], n_tarjetas, banco`. De ahí salen todos los archivos.
- `id` (frontmatter de cada nota y mazo): 6 caracteres `[a-z0-9]`, empieza con letra (`n4k9x2`), único en el vault. Lo usa el calendario para enlazar.

## 2. Notas (`notes/…`)
Frontmatter (solo estas claves; sin línea en blanco después del `---` de cierre):
```
---
materia: Urología
tema: 01. Cáncer de próstata
fecha: AAAA-MM-DD          (hoy)
tags: [urologia/cancer-de-prostata/epidemiologia, tipo/clinica, concepto/psa]
id: n4k9x2
origen: ia
---
```
Cuerpo, en este orden:
1. `# <título exacto = nombre del archivo sin .md>`
2. `← [[anterior]] · [[NN.00 Índice de …]] · [[siguiente]] →` (el orden sigue el árbol completo; la primera y la última omiten el lado que no existe).
3. `## Fuente` (PDF y páginas) · `## Resumen` (3–5 líneas) · `## Puntos clave` (lista).
4. `## Contenido`: subsecciones `###`, listas, tablas Markdown, `> [!note]`, `> [!warning]`, `==cifras clave==`, `[texto]{.rojo}` solo para alertas. Las imágenes van aquí, junto al texto que ilustran (§4).
5. `## Diagrama` con un bloque Mermaid (§5) cuando haya proceso, algoritmo o clasificación.
6. `## Tarjetas`: texto simple «N tarjetas en el mazo Materia/NN. Tema/NN.MM Subtema» (los mazos no son notas: no uses `[[ ]]`).
7. `## Relacionadas`: 2–6 `- [[Título]]` con una línea de por qué (mismo tema y otros temas con el mismo `concepto/`).
8. `## Pendientes`: 1–3 `- [ ] …` sin fecha (las fechas viven en el calendario).

- Un párrafo = una idea (≥ 25 caracteres si es contenido evaluable), separados por línea en blanco. Cada tarjeta apunta a un párrafo (§6).
- Enlaces solo con `[[Título]]` exacto: sin ruta, sin `.md`, sin `|alias`.
- Cada nota tiene ≥ 2 enlaces salientes y ≥ 1 entrante.

## 3. Índices y subíndices
- **`00. Índice de <Materia>`** (en `notes/<Materia>/`): frontmatter con `materia`, `tags: [<materia>, tipo/indice]`, `id`. Cuerpo: resumen de la materia; `[[00. Plan de estudio de <Materia>]]`; lista numerada de temas con `[[NN.00 Índice de …]]` y, debajo, sus notas `- [[NN.MM …]]` (nº de tarjetas · nº de preguntas); un Mermaid `mindmap` de los temas y un bloque `mapa` navegable.
- **`NN.00 Índice de <Tema sin número>`** (en la carpeta del tema; el `00` lo deja primero al ordenar): frontmatter con `materia`, `tema`, `tags: [<ruta del tema>, tipo/indice]`, `id`. Cuerpo: objetivo del tema (2–3 líneas); tabla `| Nota | Páginas del PDF | Tarjetas | Imágenes |` con `[[wikilinks]]`; un Mermaid `flowchart LR` con los subtemas (etiquetas = títulos de nota exactos) y, justo debajo, la lista de `[[wikilinks]]` de esos nodos (el Mermaid de la app no abre enlaces); un bloque `mapa` navegable; «Simulacro del tema: banco …» (texto); «Conceptos transversales» con enlaces a notas de otros temas que comparten `concepto/…`.
- Bloque `mapa` (formato propio de Engrama; es donde los nodos **sí** son enlaces): primera línea = raíz; hijos `- texto` con 2 espacios por nivel; el texto del nodo admite `[[nota]]`:
```mapa
Cáncer de próstata
- [[01.01 Epidemiología del cáncer de próstata]]
- [[01.02 Factores de riesgo del cáncer de próstata]]
  - [[01.03 Diagnóstico del cáncer de próstata]]
```

## 4. Imágenes (`media/`)
- Extrae las figuras con PyMuPDF (`page.get_images(full=True)` → `fitz.Pixmap`; convierte CMYK/alfa a RGB). Descarta lados < 200 px, logos y encabezados repetidos (mismo hash en ≥ 3 páginas) y duplicados. Para diagramas vectoriales y tablas (páginas con `page.get_drawings()` o pie «Figura/Fig./Tabla») recorta con `page.get_pixmap(dpi=150, clip=rect)` la figura **con su pie**.
- PNG (JPG si es foto), ancho máx. 1600 px. **La extensión debe coincidir con el contenido real** (Engrama rechaza lo que no coincide).
- Nombre: `<Materia> NN.MM - <descripción corta>.png`, único y sin `_`; sin `|` ni `]`.
- En la nota, un bloque propio con líneas en blanco alrededor, seguido de su pie:
```
![[Urología 01.02 - Zonas de la próstata.png|520|centro|alt Zonas de la próstata según McNeal]]
*Figura: Zonas de la próstata (urologia.pdf, p. 14)*
```
  Ancho en px (40–4000) o `%` (5–100); alineación `izq|centro|der`; `alt …` siempre al final.
- Máx. 4 imágenes por nota; ≥ 1 si el rango de páginas del subtema tiene figuras útiles. **No inventes ni dibujes imágenes**: si no hay figuras, dilo en el reporte (el Mermaid lo compensa).
- Imagen en tarjeta o pregunta: `![[archivo.png]]` en su propia línea, máx. 1, solo si la pregunta depende de ella. Nada de oclusión de imagen (`IO:`).

## 5. Diagramas Mermaid (dentro de las notas, bloque ```mermaid)
- Tipos permitidos: `flowchart TD|LR` (algoritmos, vías, criterios), `mindmap` (clasificaciones), `sequenceDiagram` (cascadas), `stateDiagram-v2` (estadios, evolución), `timeline`, `pie` (solo si el PDF trae porcentajes).
- Reglas (la app dibuja en tema claro, con `securityLevel: strict`): ids de nodo ASCII (`n1`, `n2`); etiquetas **siempre entre comillas dobles** (`n1["Texto (con acentos)"]`) y sin comillas dobles dentro; ≤ 45 caracteres por etiqueta; aristas con texto `n1 -->|"texto"| n2`; **sin** HTML ni `<br/>`, `click`, `%%{init}%%`, `style`/`classDef`; `mindmap` con raíz `root((Texto))`, hijos con 2 espacios de sangría por nivel y texto plano (sin paréntesis, corchetes ni comillas); ≤ 25 nodos y ≤ 60 líneas; **sin líneas en blanco dentro del bloque**.
- Relación con las notas: cada diagrama de subtema va en su nota (`## Diagrama`) y debajo una línea «Relacionado con: [[…]], [[…]]». Los de índice son los de §3.
- Si tienes `mmdc` (mermaid-cli), valida cada bloque; si no, revísalos contra estas reglas.

## 6. Mazos = «Anki» (`decks/…`)
Un mazo por subtema (Engrama etiqueta por mazo, no por tarjeta: todas las tarjetas heredan sus tags).
```
---
deck: 01.02 Factores de riesgo del cáncer de próstata
tags: [urologia/cancer-de-prostata/factores-de-riesgo, tipo/clinica, concepto/psa]
new_per_day: 15
color: azul
id: d3m8q1
---
```
- `deck` = nombre del archivo sin `.md`. `color`: azul, verde, indigo, naranja, rosa, rojo, morado, turquesa, menta o amarillo (uno por tema). `new_per_day` = ⌈tarjetas del mazo ÷ días «Anki» de ese mazo en el calendario⌉ (§8), nunca por encima del máximo diario que di.
- **Tags** (nota y mazo del mismo subtema llevan la **misma** lista; minúsculas ASCII, guiones, sin espacios, acentos ni `_`; 3–10 por archivo): (a) ubicación jerárquica `<materia>/<tema>/<subtema>` (hasta 3 niveles; `tag:urologia` trae todo); (b) `tipo/` de lista cerrada: `anatomia`, `fisiologia`, `fisiopatologia`, `clinica`, `diagnostico`, `tratamiento`, `farmacos`, `clasificacion`, `caso-clinico`, `indice`; (c) 1–4 `concepto/<slug>` **reutilizados** en varias notas y mazos para enlazarlos entre sí.
- Tarjetas separadas por **una** línea en blanco; sin líneas en blanco dentro de una tarjeta ni líneas que empiecen con `#`:
```
Q:: pregunta autocontenida
A:: respuesta breve

Cloze: La {{c1::fibrilación auricular}} no tiene ondas P y el RR es {{c2::irregular::patrón}}.

QR:: concepto
A:: definición

MC:: pregunta
- [x] correcta
- [ ] distractor
- [ ] distractor

MATCH:: título
izquierda => derecha
izquierda => derecha

ORD:: título (los pasos van en el orden correcto)
- paso 1
- paso 2

L:: lista que debe recordarse completa
- elemento
- elemento
```
- Mezcla orientativa: ~55 % `Q::/A::`, ~30 % `Cloze:`, ≤ 15 % entre `QR::`, `MC::`, `MATCH::`, `ORD::`, `L::` (a Anki real los tipos no nativos se exportan como Básica). Sin `T::` ni `IO:`.
- **Última línea de cada tarjeta**, siempre: `<!-- origen: ia --> <!-- src: notes/<Materia>/<NN. Tema>/<NN.MM Subtema>.md#pN -->`. **No escribas `^id`** (la app lo añade).
- `N` = índice **desde 0** del párrafo en el cuerpo de la nota (el texto después del `---` de cierre), partido por líneas en blanco. Calcúlalo con código sobre la nota **final** (si editas la nota, recalcula):
```python
import re
m = re.match(r'---\r?\n.*?^---[ \t]*\r?\n', text, re.S | re.M)
cuerpo = text[m.end():]
parrafos = re.split(r'\n\s*\n', cuerpo)      # N = parrafos.index(el que corresponde)
```
- Calidad: una idea por tarjeta; respuesta ≤ 25 palabras; cloze ≤ 2 huecos; sin «según el texto»; sin duplicados; ninguna tarjeta con datos marcados como «Verificar». Cubre ≥ 90 % de los párrafos de texto de `## Resumen`, `## Puntos clave` y `## Contenido` (≈ 20–45 tarjetas por subtema según la densidad). Navegación, imágenes, diagramas, Fuente, Relacionadas y Pendientes no necesitan tarjeta (la cobertura que muestre la app saldrá más baja que la tuya porque también cuenta esos párrafos; es normal).

## 7. Simulacros (`exams-bank/…`)
Un banco de **exactamente 50 preguntas por Tema**, con el formato de Engrama:
```
---
examen: Urología - 01. Cáncer de próstata - Simulacro
minutos: 70
aleatorio: true
origen: ia
---
Caso:: Hombre de 68 años con nicturia y chorro débil desde hace un año. PSA de 9 ng/mL. El tacto rectal muestra un nódulo duro en el lóbulo derecho.

1. ¿Cuál es el siguiente paso más adecuado?
   A) Observación y repetir el PSA en un año
   B) Biopsia de próstata guiada por imagen
   C) Prostatectomía radical inmediata
   D) Iniciar un inhibidor de la 5-alfa reductasa
   E) Radioterapia externa
   Respuesta: B
   Explicación: Correcta: B, un PSA elevado con nódulo palpable exige confirmación histológica. Descartadas: A) retrasa el diagnóstico; C) y E) son tratamientos sin confirmar; D) trata la hiperplasia, no descarta cáncer. (urologia.pdf, p. 22)
   Tema: Urología/01. Cáncer de próstata/01.03 Diagnóstico del cáncer de próstata

2. Con el mismo paciente, ¿qué hallazgo de la biopsia define el grado histológico?
   A) …
   Respuesta: C
   Explicación: …
   Tema: Urología/01. Cáncer de próstata/01.03 Diagnóstico del cáncer de próstata

Caso::
3. ¿Qué zona de la próstata es la más afectada por el cáncer?
   …
```
- Numeración continua 1–50, opciones `A)`–`E)` (5), **una** `Respuesta:` (una letra), `Explicación:` y `Tema:` siempre. `Caso::` aplica a las preguntas siguientes **hasta el próximo `Caso::`**; antes de una pregunta suelta que siga a un caso, escribe un `Caso::` vacío.
- `Tema:` = la ruta del mazo sin `decks/` ni `.md` (`Materia/NN. Tema/NN.MM Subtema`), repartido en proporción al contenido de cada subtema (≥ 3 preguntas por subtema).
- Mezcla: ≥ 20 preguntas con caso clínico (1–3 preguntas por caso), el resto directas; dificultad ≈ 30 % fácil, 50 % media, 20 % difícil, razonamiento sobre memorización. Distractores plausibles y de longitud parecida a la correcta; sin «todas/ninguna de las anteriores» salvo 1–2 en todo el banco; la respuesta correcta repartida en A–E (≈ 10 cada una, ±3); sin pistas gramaticales; sin preguntas repetidas.
- La explicación es **una sola línea**: por qué es correcta, por qué se descarta cada distractor y la página del PDF.
- Líneas dentro de un `Caso::` o de una explicación **no** pueden empezar con `N.` ni `N)` (el analizador las tomaría por una pregunta). Imagen en una pregunta: `![[archivo.png]]` en una línea propia, tras el enunciado y antes de las opciones.
- `minutos`: 70 para 50 preguntas. Si pedí integrador: `Urología - Simulacro integrador` con 50 preguntas mezcladas de todos los temas, mismas reglas.

## 8. Calendario
**Exámenes reales** (solo si di la fecha): `exams/<Materia> - Examen.md`
```
---
examen: Urología - Examen
fecha: 2027-01-15
temas: [Urología/01. Cáncer de próstata, Urología/02. Hiperplasia prostática benigna]
meta_retencion: 0.9
dias_repaso_final: 7
creado: AAAA-MM-DD
---
```
`temas` = las carpetas de tema de `decks/` (`Materia/NN. Tema`), sin comas en los nombres.

**Plan de estudio** (`calendar/estudio.ics`, o `calendar/Plan de estudio <Materia>.ics` si ya tengo eventos propios: ese nombre se importa como calendario de solo lectura, pero no pisa mis eventos). Eventos sueltos (sin `RRULE`), con **hora local flotante** (sin `Z`), alarma de 10 min y enlaces `X-ENGRAMA-LINK` hechos con la tabla maestra. Por subtema:
- `Estudiar nota · <título>` — `X-ENGRAMA-KIND:estudio`, 45–60 min, enlace `engrama://note/<id_nota>`.
- `Anki · <nombre del mazo> (día i/k)` — `estudio`, 15–25 min, enlace `engrama://deck/<id_mazo>`, k = ⌈tarjetas ÷ `new_per_day`⌉ días consecutivos de estudio desde el día de la nota.

Por Tema, al terminar sus subtemas:
- `Simulacro · <Tema>` — `X-ENGRAMA-KIND:examen`, duración = minutos del banco + 15, 1–2 días de estudio después del último Anki, enlace `engrama://topic/<Materia%2FNN.%20Tema codificado>`; en `DESCRIPTION`: «Banco: <nombre>. En Engrama: Simulacros → Crear simulacro. 50 preguntas».
- `Revisar errores · <Tema>` — `estudio`, 30–45 min, al siguiente día de estudio, mismo enlace de tema.

Además: `Repaso acumulado · <Materia>` el último día de estudio de cada semana (`engrama://tag/<materia>`); si hay fecha de examen, los últimos `dias_repaso_final` días (7 por defecto) son de repaso acumulado (+ simulacro integrador, si lo pedí, ≥ 3 días antes del examen) y no hay nada después del examen.
- Restricciones: solo días de estudio; ≤ minutos por día; sin solapes (bloques seguidos desde la hora de inicio con 10 min de separación); tarjetas nuevas por día ≤ máximo. Sin fecha de examen, reparte los temas seguidos con la carga más pareja.
- **Si no cabe, no lo apretujes**: arma el plan hasta donde alcance, lista lo que queda fuera y propón alternativas (más minutos, más días, menos tarjetas nuevas) en el reporte.
- `00. Plan de estudio de <Materia>`: la misma agenda en una tabla por semana y, debajo, una casilla por bloque con fecha: `- [ ] Estudiar [[título]] 📅 AAAA-MM-DD`.
- Escribe el `.ics` con CRLF, líneas plegadas a 75 octetos y escape de `\`, `;`, `,` y saltos (`\n`) en `SUMMARY`/`DESCRIPTION`/`CATEGORIES`; `CATEGORIES:<Materia>`; `UID` único (`<materia-slug>-001@engrama`):
```
BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Engrama//ES
CALSCALE:GREGORIAN
X-WR-CALNAME:Plan de estudio Urología
BEGIN:VEVENT
UID:urologia-001@engrama
DTSTAMP:20261130T000000Z
DTSTART:20261201T180000
DTEND:20261201T190000
SUMMARY:Estudiar nota · 01.01 Epidemiología del cáncer de próstata
CATEGORIES:Urología
X-ENGRAMA-KIND:estudio
X-ENGRAMA-LINK:engrama://note/n4k9x2
BEGIN:VALARM
ACTION:DISPLAY
DESCRIPTION:Estudiar nota
TRIGGER:-PT10M
END:VALARM
END:VEVENT
END:VCALENDAR
```

## 9. Coherencia entre archivos (todo sale de la tabla maestra)
| Elemento | Debe coincidir con |
|---|---|
| `deck:` del mazo | nombre del archivo y título de la nota del mismo subtema |
| `materia:` / `tema:` de la nota | carpetas `notes/<Materia>/<NN. Tema>` |
| `tags` de nota y mazo | idénticos por subtema, con el vocabulario de §6 |
| `src:` de cada tarjeta | ruta de una nota existente y `#pN` de un párrafo existente |
| `Tema:` de cada pregunta | ruta de un mazo existente |
| `temas:` del examen real | carpetas de tema en `decks/` |
| `X-ENGRAMA-LINK` | `id` de una nota o mazo existente, o una carpeta/etiqueta existente |
| `![[imagen]]` | archivo existente en `media/`; ninguna imagen huérfana |
| `[[wikilinks]]` | título de una nota existente |
| `new_per_day` | días «Anki» del calendario |
| Banco de simulacro | un banco por tema, nombrado en su índice de tema y en su evento del calendario |

## 10. Verificación (ejecútala en código antes de empaquetar; corrige hasta que todo pase)
1. **Nombres**: ningún `_`, ningún carácter prohibido, NFC, numeración ordenable, títulos de nota únicos, rutas ≤ 80 caracteres por segmento.
2. **Notas**: frontmatter válido; H1 = nombre del archivo; todos los `[[ ]]` resuelven; sin notas huérfanas (≥ 1 entrante); los índices listan todas las notas; imágenes existentes y con extensión = magia real; bloques Mermaid sin líneas en blanco, con tipo válido y etiquetas entre comillas; bloques `mapa` con la forma de §3.
3. **Mazos**: cada bloque cumple su tipo (`Q::` seguido de `A::`; `Cloze:` con `{{c1::`; `MC::` con ≥ 2 opciones y ≥ 1 `[x]`; `MATCH::` con ≥ 2 pares `=>`; `ORD::`/`L::` con ≥ 2 elementos); ningún `^id`; `src` apunta a nota y párrafo existentes (≥ 25 caracteres); `deck` = archivo; ids únicos; informa el **% de cobertura** por nota (párrafos de `Resumen`, `Puntos clave` y `Contenido` con ≥ 1 tarjeta).
4. **Bancos**: 50 preguntas numeradas, 5 opciones, una `Respuesta` válida, `Explicación` y `Tema` existentes, ≥ 20 con caso, reparto de letras, sin duplicados, sin líneas de caso o explicación que empiecen con `N.`/`N)`.
5. **Calendario**: `.ics` releído sin errores; UIDs únicos; todo enlace resuelve; sin solapes; respeta días, minutos y tarjetas nuevas por día; cada subtema tiene nota y ≥ k días de Anki; cada tema tiene simulacro y revisión; todo ocurre antes del examen.
6. **Fidelidad**: revisa 10 datos al azar de notas, tarjetas y preguntas contra el PDF (página incluida) y corrige lo que no coincida.
7. **Zip**: se abre, entradas en UTF-8 NFC con `/`, sin carpeta envolvente (`decks/`, `notes/`… en la raíz), sin `.app/` ni `manifest.json`, sin `_` en ninguna ruta. Nombre: `Vault <Materia> para Engrama.zip`.

## 11. Entrega
Un solo mensaje corto (≤ 25 líneas): el `.zip`; una tabla por tema con nº de notas, tarjetas, preguntas, imágenes y diagramas; cobertura de tarjetas; avisos (PDF escaneado, `⚠️ Verificar`, subtemas sin figuras, lo que no cupo en el calendario); y cómo importarlo: **Engrama → Importar → elegir el `.zip` → revisar la vista previa → Aceptar** (si marca conflicto en una ruta que ya tengo, elijo yo: omitir, reemplazar o duplicar; para Anki real, **Mazos → Exportar Anki**). No repitas el contenido de los archivos.

**Criterio de aceptación**: importo el zip en Engrama y, sin tocar nada, veo las carpetas `Materia → NN. Tema` en Notas con sus índices y enlaces entre notas; los mazos aparecen en Mazos con sus tags; cada banco aparece en Simulacros con sus 50 preguntas (casos y explicaciones); los diagramas y las imágenes se dibujan dentro de las notas; y el Calendario muestra los días de estudio, los Ankis y los simulacros de cada tema, con enlaces que abren la nota o el mazo correspondiente. Ningún nombre de archivo lleva `_`.
