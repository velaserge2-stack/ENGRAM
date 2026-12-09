"""Grafo de las bóvedas de nexus: bóveda -> tema -> nota; enlaces [[ ]], conceptos, fuentes y puentes entre bóvedas.
Uso: python3 -I grafo/build.py  (escribe grafo/graph.json y grafo/REPORTE.md)"""
import re, json, pathlib, unicodedata, collections, itertools, math
N = pathlib.Path(__file__).resolve().parent.parent
VAULTS = {"1. Cosas básicas": "v1", "2. Neurofisiología": "v2", "3. Endocrino": "v3", "4. Cardio, hemato e inmunidad": "v4", "5. Neumo, nefro y gastro": "v5"}
FUENTES = {p.stem: p for p in (N / "0. Fuentes").glob("*.md")}
WL = re.compile(r"\[\[([^\]|]+)")
STOP = set("anos dias hombre mujer funcion hace primario secundario contra mecanismos causas definiciones fase general ejemplo mide patrones periodo nacido recien primaria secundaria medicion criterios activacion secuencia barrera conduccion cronica casos " "de la el los las y e en del al a con por para un una que se su sus es o u como más menos entre sobre sin tipo".split())
def norm(s): return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")
def toks(s): return {t for t in re.findall(r"[a-z0-9αβγ]{4,}", norm(s)) if t not in STOP and not t.isdigit()}
nodes = {}; links = []
def node(i, label, kind, **kw): nodes.setdefault(i, dict(id=i, label=label, kind=kind, **kw)); return i
def link(a, b, rel, w=1.0): links.append(dict(source=a, target=b, relation=rel, weight=w))
for f in FUENTES.values(): node("fuente:" + f.stem, f.stem, "fuente", capa=1)
notas = {}  # (vault,título) -> info
for vdir, v in VAULTS.items():
    vp = N / vdir; node(v, vdir, "boveda", capa=3)
    for p in sorted((vp / "notes").rglob("*.md")):
        t = p.stem; txt = p.read_text(encoding="utf-8"); m = re.match(r"---\n(.*?)\n---\n", txt, re.S)
        fm = dict(l.split(": ", 1) for l in m.group(1).split("\n") if ": " in l) if m else {}
        body = txt[m.end():] if m else txt
        tags = [x.strip() for x in fm.get("tags", "").strip("[]").split(",") if x.strip()]
        tema = fm.get("tema") or "(materia)"
        nid = f"{v}:{t}"; node(nid, t, "nota", capa=3, boveda=v, tema=tema, ruta=str(p.relative_to(N)))
        tid = f"{v}:tema:{tema}"; node(tid, tema, "tema", capa=3, boveda=v); link(v, tid, "contains"); link(tid, nid, "contains")
        fu = re.search(r"## Fuente\n\n(.*?)\n\n##", body, re.S)
        notas[(v, t)] = dict(id=nid, tags=tags, links=set(WL.findall(body)), body=body, fuente=fu.group(1) if fu else "", titulo=t, tema=tema)
        for tg in tags:
            if tg.startswith("concepto/"): c = node("concepto:" + tg[9:], tg[9:], "concepto", capa=2); link(nid, c, "tagged")
    for p in sorted((vp / "decks").rglob("*.md")):
        txt = p.read_text(encoding="utf-8"); n = len([c for c in re.split(r"\n\s*\n", txt.split("\n---\n", 1)[-1]) if c.strip()])
        did = f"{v}:mazo:{p.stem}"; node(did, p.stem, "mazo", capa=3, boveda=v, tarjetas=n); 
        if (v, p.stem) in notas: link(did, notas[(v, p.stem)]["id"], "study")
    for p in sorted(list((vp / "exams-bank").rglob("*.md")) + list((vp / "Exámenes" / "exams-bank").rglob("*.md"))):
        txt = p.read_text(encoding="utf-8"); temas = re.findall(r"^   Tema: (.+)$", txt, re.M); bid = f"{v}:banco:{p.stem}"
        node(bid, p.stem, "banco", capa=3, boveda=v, preguntas=len(temas))
        for tm, k in collections.Counter(temas).items():
            sub = tm.split("/")[-1]
            if (v, sub) in notas: link(bid, notas[(v, sub)]["id"], "examina", float(k))
for (v, t), d in notas.items():
    for l in d["links"]:
        if (v, l) in notas and l != t: link(d["id"], notas[(v, l)]["id"], "wikilink")
    low = norm(d["fuente"])
    for s in FUENTES:
        k = norm(s.replace("_", " ")).strip()
        if len(k) > 5 and k in low: link(d["id"], "fuente:" + s, "cita")
# puentes entre bóvedas por términos raros compartidos
df = collections.Counter(); tk = {}
for key, d in notas.items():
    tk[key] = toks(d["titulo"] + " " + " ".join(re.findall(r"^#{2,3} (.+)$", d["body"], re.M)) + " " + " ".join(t.split("/")[-1].replace("-", " ") for t in d["tags"]))
    df.update(tk[key])
raros = {t for t, c in df.items() if 2 <= c <= 6}
vistos = collections.Counter()
by_vault = collections.defaultdict(list)
for k in notas: by_vault[k[0]].append(k)
cross = []
for a, b in itertools.combinations(sorted(by_vault), 2):
    for ka in by_vault[a]:
        for kb in by_vault[b]:
            if re.match(r"(00|\d\d\.9\d)", ka[1]) or re.match(r"(00|\d\d\.9\d)", kb[1]): continue
            com = (tk[ka] & tk[kb]) & raros
            if len(com) >= 2: cross.append((len(com), ka, kb, sorted(com)))
cross.sort(reverse=True)
usado = collections.Counter()
for n, ka, kb, com in cross:
    if usado[ka] >= 5 or usado[kb] >= 5: continue
    usado[ka] += 1; usado[kb] += 1
    link(notas[ka]["id"], notas[kb]["id"], "puente", float(n)); links[-1]["terminos"] = com[:6]
# métricas por tema: preguntas de examen pasado vs nuevas (solo bóveda 3 las rotula)
ex = collections.defaultdict(collections.Counter)
for p in (N / "3. Endocrino" / "exams-bank").glob("*.md"):
    t = p.read_text(encoding="utf-8")
    for o in re.findall(r"Origen: ([^.]+)\.", t): ex[re.search(r"- (\d+\. [^-]+) -", p.name).group(1).strip()][o] += 1
out = N / "grafo"
json.dump(dict(directed=False, multigraph=False, graph=dict(nombre="nexus"), nodes=list(nodes.values()), links=links), open(out / "graph.json", "w"), ensure_ascii=False)
tipos = collections.Counter(n["kind"] for n in nodes.values()); rel = collections.Counter(l["relation"] for l in links)
conc = collections.defaultdict(set)
for (v, t), d in notas.items():
    for tg in d["tags"]:
        if tg.startswith("concepto/"): conc[tg[9:]].add(v)
comp = sorted(((c, sorted(vs)) for c, vs in conc.items() if len(vs) > 1), key=lambda x: -len(x[1]))
L = ["# Grafo de nexus", "", f"Nodos: {len(nodes)} · enlaces: {len(links)}", "", "## Nodos por tipo", "", *[f"- {k}: {v}" for k, v in tipos.most_common()], "", "## Enlaces por relación", "", *[f"- {k}: {v}" for k, v in rel.most_common()], ""]
L += ["## Conceptos compartidos entre bóvedas", "", *([f"- {c}: {', '.join(vs)}" for c, vs in comp] or ["- Ninguno con la misma etiqueta"]), "", "## Mejores puentes entre bóvedas (términos raros compartidos)", ""]
for n, ka, kb, com in [x for x in cross if usado[x[1]] and usado[x[2]]][:40]: L.append(f"- {n}: {ka[0]} {ka[1]} ↔ {kb[0]} {kb[1]} ({', '.join(com[:5])})")
L += ["", "## Origen de las preguntas de la bóveda 3 (examen pasado, simulacro, banco o nueva)", ""]
for t, c in sorted(ex.items()): L.append(f"- {t}: " + ", ".join(f"{k} {v}" for k, v in c.most_common()))
(out / "REPORTE.md").write_text("\n".join(L) + "\n", encoding="utf-8")
print(tipos, rel, len(comp), "conceptos compartidos")
