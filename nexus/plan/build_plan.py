"""Plan de estudio integrado (5 bóvedas, un solo examen: 2026-12-16).
Uso: python3 -I plan/build_plan.py  (desde nexus/)  ->  reescribe calendar/estudio.ics y «00. Plan de estudio…» de cada bóveda
y escribe PLAN_INTEGRADO.md. Las bóvedas siguen separadas; al importarlas todas, los calendarios se complementan sin solaparse."""
import re, pathlib, datetime, urllib.parse, collections, json
N = pathlib.Path(__file__).resolve().parent.parent
VAULTS = ["1. Cosas básicas", "2. Neurofisiología", "3. Endocrino", "4. Cardio, hemato e inmunidad", "5. Neumo, nefro y gastro"]
SHORT = {"1. Cosas básicas": "Básicas", "2. Neurofisiología": "Neuro", "3. Endocrino": "Endocrino", "4. Cardio, hemato e inmunidad": "Cardio-hemato", "5. Neumo, nefro y gastro": "Neumo-nefro-gastro"}
HORA0, TOPE, GAP = 12 * 60 + 30, 23 * 60 + 30, 3
CENA = (19 * 60 + 30, 40)           # hueco libre de 40 min a partir de las 19:30
START, EXAMEN = datetime.date(2026, 12, 8), datetime.date(2026, 12, 16)
DOW = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
# (día, [(vault, tema), (vault, tema)], por qué van juntos)
PAIRS = [
 (0, ("1", "01"), ("3", "01"), "control por retroalimentación, mensajeros y receptores"),
 (0, ("1", "03"), ("4", "01"), "gradientes, canales y bombas: la célula cardiaca es membrana excitable"),
 (1, ("1", "04"), ("4", "02"), "del potencial de acción al ECG"),
 (1, ("1", "02"), ("2", "01"), "compartimentos líquidos y LCR"),
 (2, ("3", "02"), ("5", "02"), "ADH, aldosterona y el manejo renal del agua"),
 (2, ("5", "03"), ("4", "07"), "amortiguadores y transporte de gases en sangre"),
 (2, ("4", "03"), ("4", "06"), "ciclo cardiaco e integración"),
 (3, ("1", "05"), ("2", "02"), "neurotransmisores y vías sensoriales/dolor"),
 (3, ("1", "06"), ("2", "05"), "placa motora, husos y reflejos"),
 (4, ("2", "03"), ("2", "04"), "órganos de los sentidos y transducción"),
 (4, ("2", "06"), ("2", "07"), "sueño, memoria, emoción y conducta"),
 (4, ("3", "08"), ("3", "09"), "eje reproductivo, embarazo, parto y lactancia (conducta sexual y hormonas)"),
 (5, ("4", "04"), ("5", "01"), "presión, flujo y resistencia; circulación pulmonar"),
 (5, ("4", "05"), ("3", "06"), "regulación de la presión: SRAA, cortisol y catecolaminas"),
 (6, ("4", "08"), ("5", "04"), "absorción de hierro/B12 y anemias"),
 (6, ("4", "09"), ("3", "07"), "el calcio en la coagulación, el hueso y la vitamina K/D"),
 (6, ("4", "10"), ("3", "05"), "autoinmunidad y diabetes tipo 1; páncreas"),
 (7, ("3", "03"), ("3", "04"), "termogénesis, hambre, sed y metabolismo"),
]
DIAS_TXT = ["Bases: control, membrana y célula excitable", "Potenciales, ECG y compartimentos líquidos", "Riñón, ácido-base, gases y ciclo cardiaco", "Sinapsis, músculo y vías sensoriales", "Sentidos, sueño, conducta y reproducción", "Circulación, presión y respiración", "Sangre, digestión e inmunidad", "Termorregulación y metabolismo; integrador final"]
ND = len(DIAS_TXT)
def fold(s):
    out, cur = [], ""
    for ch in s:
        if len((cur + ch).encode()) > 73: out.append(cur); cur = " " + ch
        else: cur += ch
    return "\r\n".join(out + [cur])
def hhmm(m): return f"{m // 60:02d}:{m % 60:02d}"
def fm(t):
    m = re.match(r"---\n(.*?)\n---\n", t, re.S)
    return (dict(re.findall(r"^(\w+): (.*)$", m.group(1), re.M)), t[m.end():]) if m else ({}, t)
# ---- inventario
INV = {}   # (vk, tema) -> dict
MAT = {}; TAG = {}
for vi, vd in enumerate(VAULTS, 1):
    P = N / vd; vk = str(vi)
    for f in (P / "notes").rglob("*.md"):
        r = f.relative_to(P / "notes").parts; d, _ = fm(f.read_text(encoding="utf-8")); MAT[vk] = r[0]
        if len(r) >= 3:
            k = (vk, r[1][:2]); e = INV.setdefault(k, dict(vault=vd, vk=vk, materia=r[0], carpeta=r[1], decks=[], resumen=None, indice=None, notas=[]))
            t = f.stem
            if t[3:5] == "91": e["resumen"] = (t, d["id"])
            elif t[3:5] == "00": e["indice"] = (t, d["id"])
            elif not re.match(r"\d\d\.9", t): e["notas"].append((t, d["id"]))
        elif f.stem.startswith("00. Índice"):
            m = re.search(r"tags: \[([^\],]+)", f.read_text(encoding="utf-8")); TAG[vk] = m.group(1).strip() if m else "fisiologia"
    for f in sorted((P / "decks").rglob("*.md")):
        r = f.relative_to(P / "decks").parts; d, body = fm(f.read_text(encoding="utf-8"))
        n = len([c for c in re.split(r"\n\s*\n", body) if c.strip()])
        INV[(vk, r[1][:2])]["decks"].append((f.stem, d["id"], n))
def topic(e): return "engrama://topic/" + urllib.parse.quote(f"{e['materia']}/{e['carpeta']}")
def tname(e): return e["carpeta"][4:]
# ---- planificador
events = collections.defaultdict(list)   # vk -> eventos
plan_dias = []                            # para el reporte
notas_plan = []
def build():
    modo = {}                              # (vk,tema) -> "completo"|"medio"|"corto"
    for p in PAIRS:
        for x in p[1:3]: modo[x] = "completo"
    for _ in range(120):
        dias = [[] for _ in range(ND)]; over = False; reporte = []
        for dia in range(ND):
            t = HORA0; cena = False; ev = []
            def add(vk, kind, summ, minutos, link, desc=None):
                nonlocal t, cena
                if not cena and t >= CENA[0]: t += CENA[1]; cena = True
                ev.append(dict(vk=vk, kind=kind, summ=summ, ini=t, fin=t + minutos, link=link, desc=desc, dia=dia)); t += minutos + GAP
            if dia:   # repaso del día anterior
                for p in [p for p in PAIRS if p[0] == dia - 1]:
                    for x in p[1:3]:
                        e = INV[x]; add(e["vk"], "estudio", f"Anki · repaso de {tname(e)}", 6, topic(e))
            for p in [p for p in PAIRS if p[0] == dia]:
                a, b = INV[p[1]], INV[p[2]]
                for e in (a, b):
                    if e["resumen"]: add(e["vk"], "estudio", f"Resumen exprés · {e['resumen'][0][:5]} {tname(e)}", 10, "engrama://note/" + e["resumen"][1])
                    else: add(e["vk"], "estudio", f"Leer índice y notas clave · {tname(e)}", 10, "engrama://note/" + e["indice"][1])
                for e in (a, b):
                    for nom, did, nc in e["decks"]:
                        add(e["vk"], "estudio", f"Anki · {nom}", max(6, min(15, round(nc * 0.2))), "engrama://deck/" + did)
                for x, e in ((p[1], a), (p[2], b)):
                    m = modo[x]
                    if m == "sin": continue
                    q, mi, er = (15, 18, 7) if m == "completo" else (5, 7, 3)
                    add(e["vk"], "examen", f"Simulacro corto · {tname(e)} ({q} preguntas)", mi, topic(e),
                        f"En Engrama: Simulacros → Crear simulacro → tema «{tname(e)}», {q} preguntas")
                    add(e["vk"], "estudio", f"Revisar errores · {tname(e)}", er, topic(e))
            dias[dia] = ev
            if t - GAP > TOPE - (65 if dia == ND - 1 else 0): over = True; reporte.append(dia)
        if not over: return dias, modo
        # degradar el tema con más mazos del primer día que no cabe
        dia = reporte[0]; cand = [x for p in PAIRS if p[0] == dia for x in p[1:3] if modo[x] != "sin"]
        if not cand: return dias, modo
        x = max(cand, key=lambda k: len(INV[k]["decks"])); modo[x] = "medio" if modo[x] == "completo" else "sin"
    return dias, modo
dias, modo = build()
for d in dias:
    for e in d: events[e["vk"]].append(e)
# repaso acumulado la noche del último día y repaso final
ult = dias[ND - 1]; t = max(e["fin"] for e in ult) + GAP
for summ, mi, desc in (("Simulacro integrador nivel medio (50 preguntas, todas las áreas)", 70, "Banco: Fisiología - Simulacro integrador nivel medio. En Engrama: Simulacros → Crear simulacro"), ("Revisar errores del integrador", 20, None), ("Simulacro integrador nivel difícil (50 preguntas, todas las áreas)", 70, "Banco: Fisiología - Simulacro integrador nivel difícil. En Engrama: Simulacros → Crear simulacro"), ("Revisar errores del integrador", 20, None)):
    e = dict(vk="5", kind="examen" if desc else "estudio", summ=summ, ini=t, fin=t + mi, link="engrama://tag/" + TAG["5"], desc=desc, dia=ND - 1)
    events["5"].append(e); ult.append(e); t += mi + GAP
for vk in "12345":
    e = dict(vk=vk, kind="estudio", summ=f"Repaso acumulado · {MAT[vk]}", ini=t, fin=t + 8, link="engrama://tag/" + TAG[vk], desc=None, dia=ND - 1)
    events[vk].append(e); ult.append(e); t += 13
final = []
t = 8 * 60
for vk in "12345":
    e = dict(vk=vk, kind="estudio", summ=f"Repaso final: fórmulas y trampas · {MAT[vk]}", ini=t, fin=t + 12, link="engrama://tag/" + TAG[vk], desc=None, dia=ND)
    events[vk].append(e); final.append(e); t += 17
dias.append(final)
fin_ult = max(e["fin"] for e in dias[ND - 1])
# ---- ICS
def fecha(dia): return START + datetime.timedelta(days=dia) if dia < ND else EXAMEN
for vk, vd in zip("12345", VAULTS):
    L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Engrama//Plan integrado//ES", "CALSCALE:GREGORIAN", fold(f"X-WR-CALNAME:Plan integrado 16 dic · {MAT[vk]}")]
    for i, e in enumerate(sorted(events[vk], key=lambda e: (e["dia"], e["ini"])), 1):
        d = fecha(e["dia"]).strftime("%Y%m%d")
        L += ["BEGIN:VEVENT", f"UID:engrama-integrado-{vk}-{i:03d}@engrama.local", "DTSTAMP:20261209T000000Z",
              f"DTSTART:{d}T{e['ini'] // 60:02d}{e['ini'] % 60:02d}00", f"DTEND:{d}T{e['fin'] // 60:02d}{e['fin'] % 60:02d}00", fold("SUMMARY:" + e["summ"])]
        if e["desc"]: L.append(fold("DESCRIPTION:" + e["desc"]))
        L += [f"X-ENGRAMA-KIND:{e['kind']}", fold("X-ENGRAMA-LINK:" + e["link"]), "BEGIN:VALARM", "ACTION:DISPLAY", fold("DESCRIPTION:" + e["summ"]), "TRIGGER:-PT10M", "END:VALARM", "END:VEVENT"]
    L.append("END:VCALENDAR")
    (N / vd / "calendar" / f"plan-integrado-{vk}.ics").write_bytes(("\r\n".join(L) + "\r\n").encode("utf-8"))
# ---- notas de plan por bóveda y reporte global
def dia_txt(dia): f = fecha(dia); return f"{DOW[f.weekday()]} {f.isoformat()}"
def resumen_dias():
    L = []
    for dia in range(ND):
        L += [f"### {dia_txt(dia)} · {DIAS_TXT[dia]}", ""]
        for p in [p for p in PAIRS if p[0] == dia]:
            a, b = INV[p[1]], INV[p[2]]
            def n(e): return f"{SHORT[e['vault']]} {e['carpeta']}" + {"completo": "", "medio": " (simulacro de 5 preguntas)", "sin": " (sin simulacro)"}[modo[(e['vk'], e['carpeta'][:2])]]
            L.append(f"- {n(a)} + {n(b)} — {p[3]}")
        L.append("")
    return L
def tabla(evs):
    L = ["| Día | Hora | Bloque |", "|---|---|---|"]
    for e in sorted(evs, key=lambda e: (e["dia"], e["ini"])): L.append(f"| {dia_txt(e['dia'])} | {hhmm(e['ini'])}–{hhmm(e['fin'])} | {e['summ']} |")
    return L
horas = {dia: (min(e["ini"] for e in d), max(e["fin"] for e in d)) for dia, d in enumerate(dias)}
tot = sum(e["fin"] - e["ini"] for d in dias for e in d)
recortes = [f"{SHORT[INV[k]['vault']]} {INV[k]['carpeta']}: " + ("simulacro de 5 preguntas" if m == "medio" else "sin simulacro") for k, m in modo.items() if m != "completo"]
INTRO = [
 "Plan único para el **examen de segundas del 2026-12-16** (todos los parciales). Las cinco bóvedas siguen separadas: cada una trae solo sus bloques, pero los horarios están coordinados, así que al importar los cinco `calendar/plan-integrado-N.ics` los días se complementan sin solaparse.",
 "",
 f"**Cómo está armado:** 8 días (2026-12-08 a 2026-12-15) con 4 a 6 temas por día, siempre en parejas de parciales distintos que se parecen o se complementan; arranca a las {hhmm(HORA0)} con un hueco libre de {CENA[1]} min hacia las {hhmm(CENA[0])}. Cada tema: resumen exprés (o índice), un bloque de Anki por mazo (≈ 0,2 min por tarjeta nueva, entre 6 y 15 min), simulacro corto del banco y revisión de errores; cada día después del primero empieza con 6 min de repaso Anki de cada tema del día anterior. El 2026-12-15 cierra con repaso acumulado y el 2026-12-16 a las 08:00 va el repaso final de fórmulas y trampas.",
 "",
 f"**Lo que no cabe:** son ≈ {tot // 60} h de bloques en 8 días (≈ {tot // 480} h por día); es una **primera pasada**, no un dominio. No hay lectura completa de las notas de subtema (solo el resumen exprés de cada tema; las notas completas quedan para dudas), los simulacros son cortos (15 preguntas de los bancos de 50); solo el último día hay dos integradores completos (nivel medio y difícil, de neumo-nefro-gastro). Quedan fuera los bancos completos, los bancos 2 y 3, las cascadas de cardio y el integrador imposible. Si sobra tiempo, hazlos en ese orden de prioridad: integradores, cascadas, bancos completos de los temas que más falles." + (" Recortes por falta de tiempo: " + "; ".join(recortes) + "." if recortes else ""),
 "",
 "**Prioridad si te atrasas:** conserva las parejas de Anki y los simulacros cortos; recorta primero los resúmenes de los temas que ya dominas. Marca en Engrama las tarjetas fallidas y repásalas al día siguiente.",
 "",
]
G = ["# Plan de estudio integrado · examen de segundas 2026-12-16", ""] + INTRO + ["## Resumen por día", ""] + resumen_dias() + ["## Horario completo", "", "| Día | Hora | Bóveda | Bloque |", "|---|---|---|---|"]
for dia, d in enumerate(dias):
    for e in sorted(d, key=lambda e: e["ini"]): G.append(f"| {dia_txt(e['dia'])} | {hhmm(e['ini'])}–{hhmm(e['fin'])} | {SHORT[VAULTS[int(e['vk']) - 1]]} | {e['summ']} |")
(N / "PLAN_INTEGRADO.md").write_text("\n".join(G) + "\n", encoding="utf-8")
for vk, vd in zip("12345", VAULTS):
    f = next((N / vd / "notes" / MAT[vk]).glob("00. Plan de estudio de *.md")); t = f.read_text(encoding="utf-8"); d, _ = fm(t)
    head = re.match(r"---\n.*?\n---\n", t, re.S).group(0)
    mi = re.search(r"← \[\[[^\]]+\]\]", t); idx = mi.group(0) if mi else (f"← [[00. Índice de {MAT[vk]}]]" if (f.parent / f"00. Índice de {MAT[vk]}.md").exists() else "")
    body = [f"# {f.stem}", "", idx, ""] + ["## Plan integrado para el examen del 2026-12-16", ""] + INTRO + ["## Qué se estudia cada día (todas las bóvedas)", ""] + resumen_dias() + [f"## Tus bloques de esta bóveda ({MAT[vk]})", ""] + tabla(events[vk])
    f.write_text(head + "\n".join(body) + "\n", encoding="utf-8")
print("tot min", tot, "h", round(tot / 60, 1), "recortes", recortes)
for dia, d in enumerate(dias): print(dia_txt(dia), hhmm(horas[dia][0]), hhmm(horas[dia][1]), len(d))
print({SHORT[v]: len(events[k]) for k, v in zip("12345", VAULTS)})
