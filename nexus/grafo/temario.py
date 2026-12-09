"""Capa del temario UANL y examenes pasados sobre el grafo. Corre despues de build.py.
python3 -I grafo/temario.py  -> amplia grafo/graph.json y escribe grafo/REPORTE_TEMARIO.md"""
import re, json, math, pathlib, unicodedata, collections
N = pathlib.Path(__file__).resolve().parent.parent; G = N / "grafo"
g = json.loads((G / "graph.json").read_text(encoding="utf-8"))
nodes = {n["id"]: n for n in g["nodes"]}; links = g["links"]
def norm(s): return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")
STOP = set("para como entre sobre desde hasta cada otro otra estos estas esto esta este puede pueden tiene tienen donde cuando segun mismo misma analiza identifica compara define describe explica clasifica brinda ejemplos relaciona".split())
def vec(s):
    return collections.Counter(w[:6] for w in re.findall(r"[a-z0-9]{4,}", norm(s)) if w not in STOP and not w.isdigit())
# --- temario
guia = (N / "0. Fuentes" / "Guia_de_estudio_Fisiologia_UANL.md").read_text(encoding="utf-8")
obj = []; unidad = None; apart = None; unidades = {}
for l in guia.split("\n"):
    m = re.match(r"## Unidad (\d+)\. (.+)", l)
    if m: unidad = int(m.group(1)); unidades[unidad] = m.group(2).strip(); continue
    m = re.match(r"### (\d+\.\d+)\. (.+)", l)
    if m and unidad: apart = (m.group(1), m.group(2).strip()); continue
    m = re.match(r"- \*\*(\d+\.\d+)\*\* (.+)", l)
    if m and unidad and apart: obj.append(dict(id=m.group(1), texto=m.group(2), unidad=unidad, apartado=apart))
# --- documentos: notas
notas = {i: n for i, n in nodes.items() if n["kind"] == "nota" and not re.match(r"(.+:)?(00|\d\d\.(00|9\d))", n["label"])}
ndoc = {}
for i, n in notas.items():
    txt = (N / n["ruta"]).read_text(encoding="utf-8"); body = txt.split("\n---\n", 1)[-1]
    heads = " ".join(re.findall(r"^#{2,3} (.+)$", body, re.M))
    ndoc[i] = vec((n["label"] + " ") * 3 + heads + " " + heads + " " + body[:6000])
# --- examenes pasados
ex = []
fin = (N / "0. Fuentes" / "Fisiologia_Final_.md").read_text(encoding="utf-8")
for p in re.split(r"\n(?=\*\*\d+\.\*\*)", fin)[1:]: ex.append(("Final", p[:1200]))
sem = next((N / "0. Fuentes").glob("SEMESTRE_2025*.md")).read_text(encoding="utf-8")
for p in re.split(r"\n(?=## \d+\. )", sem)[1:]: ex.append(("Semestre 2025", p[:2500]))
for p in (N / "3. Endocrino" / "exams-bank").glob("*.md"):
    t = p.read_text(encoding="utf-8")
    for q in re.split(r"\n(?=\d+\. )", t)[1:]:
        o = re.search(r"Origen: ([^.]+)\.", q)
        if o and o.group(1) != "nueva": ex.append(("Banco 3p (" + o.group(1) + ")", q[:1500]))
edoc = [(f, t, vec(t)) for f, t in ex]
# idf sobre todo el corpus
docs = list(ndoc.values()) + [d for _, _, d in edoc] + [vec(o["texto"]) for o in obj]
df = collections.Counter(); [df.update(set(d)) for d in docs]
D = len(docs); idf = {w: math.log(D / (1 + c)) + 1 for w, c in df.items()}
def tfidf(c): v = {w: (1 + math.log(k)) * idf.get(w, 1) for w, k in c.items()}; z = math.sqrt(sum(x * x for x in v.values())) or 1; return {w: x / z for w, x in v.items()}
def cos(a, b): return sum(x * b[w] for w, x in a.items() if w in b)
NV = {i: tfidf(d) for i, d in ndoc.items()}; EV = [tfidf(d) for _, _, d in edoc]
T_NOTA, T_EX = 0.16, 0.24
res = []; por_nota = collections.Counter(); por_ex = collections.defaultdict(list)
for o in obj:
    v = tfidf(vec(o["texto"] + " " + o["apartado"][1]))
    best = sorted(((cos(v, nv), i) for i, nv in NV.items()), reverse=True)[:2]
    notas_o = [(s, i) for s, i in best if s >= T_NOTA]
    hits = [(cos(v, e), k) for k, e in enumerate(EV)]; hits = sorted([h for h in hits if h[0] >= T_EX], reverse=True)[:6]
    o["notas"] = notas_o; o["examenes"] = hits; res.append(o)
    oid = "objetivo:" + o["id"]
    nodes[oid] = dict(id=oid, label=f"{o['id']} {o['texto'][:90]}", kind="objetivo", capa=1, unidad=o["unidad"], apartado=o["apartado"][0])
    for s, i in notas_o: links.append(dict(source=oid, target=i, relation="cubre", weight=round(s, 3)))
    o["sorpresa"] = bool(notas_o) and not hits
    nodes[oid]["sorpresa"] = o["sorpresa"]; nodes[oid]["sin_nota"] = not notas_o; nodes[oid]["examenes_pasados"] = len(hits)
    for s, k in hits:
        por_ex[k].append(oid); links.append(dict(source=oid, target=f"examen:{k}", relation="examen_menciona", weight=round(s, 3)))
for k, (f, t, _) in enumerate(edoc):
    nodes[f"examen:{k}"] = dict(id=f"examen:{k}", label=f"{f}: " + re.sub(r"\s+", " ", t)[:80], kind="examen_pasado", capa=1)
for u, t in unidades.items(): nodes[f"unidad:{u}"] = dict(id=f"unidad:{u}", label=f"Unidad {u}. {t}", kind="unidad", capa=1)
for a in {(o["unidad"], o["apartado"]) for o in obj}:
    aid = f"apartado:{a[1][0]}"; nodes[aid] = dict(id=aid, label=f"{a[1][0]} {a[1][1]}", kind="apartado", capa=1)
    links.append(dict(source=f"unidad:{a[0]}", target=aid, relation="contains", weight=1.0))
for o in obj: links.append(dict(source=f"apartado:{o['apartado'][0]}", target="objetivo:" + o["id"], relation="contains", weight=1.0))
# notas sin examen pasado
nota_hits = collections.Counter()
for o in obj:
    if o["examenes"]:
        for s, i in o["notas"]: nota_hits[i] += 1
for i in notas: nodes[i]["objetivos_con_examen"] = nota_hits[i]
g["nodes"] = list(nodes.values()); g["links"] = links
(G / "graph.json").write_text(json.dumps(g, ensure_ascii=False), encoding="utf-8")
# --- reporte
L = ["# Temario UANL y exámenes pasados", "", f"Objetivos: {len(obj)} · exámenes pasados usados: {len(ex)} (Final, Semestre 2025 y preguntas de parciales del banco 3p).",
     "La coincidencia es léxica (TF-IDF): sirve para señalar, no para demostrar. Revisa las listas.", "",
     "## Por unidad", "", "| Unidad | Objetivos | Con nota | Sin nota | Con examen pasado | Sorpresa posible |", "|---|---|---|---|---|---|"]
for u, t in unidades.items():
    os_ = [o for o in obj if o["unidad"] == u]
    L.append(f"| {u}. {t} | {len(os_)} | {sum(1 for o in os_ if o['notas'])} | {sum(1 for o in os_ if not o['notas'])} | {sum(1 for o in os_ if o['examenes'])} | {sum(1 for o in os_ if o['sorpresa'])} |")
L += ["", "## Apartados con más objetivos que SÍ tienen nota pero nunca han salido en examen (posibles sorpresas)", ""]
ap = collections.defaultdict(list)
for o in obj:
    if o["sorpresa"]: ap[o["apartado"]].append(o)
for a, l in sorted(ap.items(), key=lambda x: -len(x[1]))[:25]:
    tot = sum(1 for o in obj if o["apartado"] == a)
    L.append(f"- **{a[0]} {a[1]}**: {len(l)} de {tot} objetivos. Ej.: " + "; ".join(f"{o['id']} {o['texto'][:70]}" for o in l[:3]))
L += ["", "## Objetivos sin nota en ninguna bóveda (huecos)", ""]
for u in unidades:
    sn = [o for o in obj if o["unidad"] == u and not o["notas"]]
    if sn: L.append(f"- Unidad {u}: {len(sn)} objetivos, p. ej. " + "; ".join(f"{o['id']} {o['texto'][:60]}" for o in sn[:4]))
L += ["", "## Notas cuyos objetivos nunca han salido en examen (por bóveda)", ""]
por_v = collections.defaultdict(list)
for i, n in notas.items():
    if nota_hits[i] == 0: por_v[n["boveda"]].append(n["label"])
for v, l in sorted(por_v.items()): L.append(f"- {v}: {len(l)} notas. " + ", ".join(l[:12]) + (" …" if len(l) > 12 else ""))
(G / "REPORTE_TEMARIO.md").write_text("\n".join(L) + "\n", encoding="utf-8")
print(len(obj), "objetivos;", sum(1 for o in obj if o["notas"]), "con nota;", sum(1 for o in obj if o["examenes"]), "con examen;", sum(1 for o in obj if o["sorpresa"]), "sorpresas")
