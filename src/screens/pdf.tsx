import { errMsg, t as tr } from '../i18n';
import { AskButton } from '../chat/ask';
/**
 * Visor PDF (SPEC §10d + Prompt 5 · C): páginas renderizadas bajo demanda y liberadas fuera
 * de pantalla; escala ≤ 2× y tope de ~16 MP por lienzo (límite de Safari); capa de texto
 * seleccionable; búsqueda; continuo o por página; zoom; miniaturas; índice; última página
 * recordada. Anotar: resaltador inteligente (se ajusta a las líneas reales de texto),
 * subrayado, tachado, bolígrafo (motor de tinta compartido) y notas adhesivas, guardados APARTE
 * en `<pdf>.annots.json`; el PDF original no se modifica. Exportar PDF anotado (pdf-lib) o el
 * resumen de resaltados (.md).
 */
import { BookOpen, Columns2, Download, FileText, Highlighter, LayoutList, ListTree, Minus, PencilLine, Plus, Quote, Search, Sparkles, StickyNote, Strikethrough, Underline, X } from 'lucide-preact';
import { memo } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { pdfjs } from '../io/extract';
import { deliver } from '../io/share';
import { useApp } from '../state';
import { isNexusContent, isNexusPath, NEXUS_BLOCKED_MSG } from '../lib/guard';
import { tieneSello } from '../lib/seal';
import { readTextOr } from '../vault/util';
import { Segmented, Sheet } from '../ui/kit';
import { CardForm } from './deck';
import { appendCard } from '../data/ops';
import { listNotes } from '../notes/model';
import { InkLayer, InkToolbar } from '../ink/InkLayer';
import { useInkTools } from '../ink/InkSurface';
import { History, type InkDoc, isFreeMarker, markerExport, outline, svgPath } from '../ink/model';
import { type Annots, annotsPath, type CharBox, emptyPage, fingerprintFile, fromLegacy, legacyPath, type Mark, type MarkKind, marksToMarkdown, type PageAnn, markLineColor, annotsIssue, parseAnnots, samePdf, snapToText } from '../pdf/annots';
import { pdfLink, updatePdfMeta } from '../pdf/library';
import { fileOf, openPdfFile } from '../pdf/open';
import { textsMain } from '../pdf/text';
import { fitPixels, Heights, PAGE_GAP, RenderQueue, visibleRange } from '../pdf/virtual';
import { perf } from '../lib/perf';

const MAX_PIXELS = 16_000_000;
type PDFDoc = Awaited<ReturnType<Awaited<ReturnType<typeof pdfjs>>['getDocument']>['promise']>;
type Act = { type: 'ink'; page: number } | { type: 'mark' | 'note'; page: number; id: string; item?: unknown };
const MARK_COLOR = '#ffd60a';
/** Helvetica estándar solo codifica Latin-1: lo demás (emoji, flechas, CJK) se cambia por «?» en vez de romper la exportación. */
const winAnsi = (s: string) => s.replace(/[^\u0020-\u007e\u00a0-\u00ff\n]/gu, '?').replace(/\n/g, ' ');

export function PdfViewer(props: { path: string; page?: number }) {
  const app = useApp();
  perf.inc('viewerRenders');
  const [doc, setDoc] = useState<PDFDoc | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [width, setWidth] = useState(600);
  const [zoom, setZoom] = useState(1);
  // Prompt 7 · 1: dentro del lienzo, el pellizco sobre el PDF es el zoom del PDF (lo envía el lienzo)
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const on = (e: Event) => setZoom((z) => Math.min(3, Math.max(0.5, +(z * (e as CustomEvent<{ f: number }>).detail.f).toFixed(3))));
    el.addEventListener('ownzoom', on);
    return () => el.removeEventListener('ownzoom', on);
  }, [!!doc]); // el contenedor existe solo cuando hay documento
  // Prompt 7 · 2: siempre arranca «por página» (cambiar a continuo es manual y no se recuerda)
  const [mode, setMode] = useState<'scroll' | 'page'>('page');
  const [cur, setCur] = useState(props.page ?? 1);
  const [side, setSide] = useState<null | 'thumbs' | 'outline' | 'marks'>(null);
  const [seed, setSeed] = useState<{ q: string; n: number } | null>(null);
  const [ann, setAnn] = useState<Annots>({ v: 1, pdf: null, pages: {} });
  const [annotate, setAnnotate] = useState(false);
  const [markKind, setMarkKind] = useState<MarkKind>('highlight');
  const [sticky, setSticky] = useState(false);
  const [tools, setTools] = useInkTools();
  const [sel, setSel] = useState<{ text: string; page: number } | null>(null);
  const [mk, setMk] = useState<'card' | 'quote' | null>(null);
  const [noteDraft, setNoteDraft] = useState<{ n: number; x: number; y: number } | null>(null);
  const [noteDel, setNoteDel] = useState<{ n: number; id: string } | null>(null);
  const [exporting, setExporting] = useState<File | null>(null);
  const [nexus, setNexus] = useState(false);
  useEffect(() => {
    let alive = true;
    setNexus(false);
    void isNexusPath(app.vault, props.path).then((v) => { if (alive) setNexus(v); });
    return () => { alive = false; };
  }, [props.path, app.version]);
  const box = useRef<HTMLDivElement>(null);
  const fp = useRef<{ size: number; hash: string } | null>(null);
  const lockSave = useRef(false); // `.annots.json` ilegible: no se guarda encima
  const hist = useRef(new Map<number, History>());
  const acts = useRef<{ undo: Act[]; redo: Act[] }>({ undo: [], redo: [] });
  const saveT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingSave = useRef<{ path: string; json: string } | null>(null);
  const saveSeq = useRef(0); // número de la última escritura lanzada: una vieja que falla no restaura su JSON
  /** Escribe ya lo pendiente (también al salir antes de los 400 ms: no se pierde lo recién anotado). */
  const flushSave = () => {
    const p = pendingSave.current;
    pendingSave.current = null;
    if (!p) return;
    const seq = ++saveSeq.current;
    void app.vault.write(p.path, p.json).catch((e) => {
      if (seq === saveSeq.current) pendingSave.current ??= p; // no se pierde: el siguiente guardado o salida lo reintenta
      app.toast(errMsg(e));
    });
  };
  const [, bump] = useState(0);
  // Prompt 11 · Fase 3: virtualización (alturas, ventana, cola de render, presupuesto de píxeles)
  const heights = useRef<Heights | null>(null);
  const queue = useRef(new RenderQueue(2));
  const pixels = useRef(new Map<number, number>());
  const [win, setWin] = useState({ from: 1, to: 3 });
  /** Con lienzo dibujado: solo la visible ±1 (la ventana ±2 monta el DOM sin pintar). */
  const [near, setNear] = useState({ from: 1, to: 3 });
  const scrollRaf = useRef(0);
  const lastTop = useRef(0);
  const aspectT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    let opened: { destroy(): Promise<void> } | null = null;
    let gone = false;
    void (async () => {
      try {
        // Prompt 11: por rangos sobre el File (sin leer el archivo entero ni copiarlo)
        const file = await fileOf(app.vault, props.path);
        fp.current = await fingerprintFile(file);
        const o = await openPdfFile(file, (e) => app.toast(errMsg(e)));
        if (gone) return void o.destroy();
        opened = o;
        const d = o.doc as unknown as PDFDoc;
        setDoc(d);
        // anotaciones: el archivo auxiliar o, si no existe, el formato de la fase 9 (se migra al guardar)
        const raw = await readTextOr(app.vault, annotsPath(props.path), '');
        const bad = annotsIssue(raw);
        lockSave.current = bad === 'invalid';
        if (bad === 'partial' && !(await app.vault.write(`${annotsPath(props.path)}.bak`, raw).then(() => true, () => false))) lockSave.current = true; // sin copia del original no se guarda encima
        if (bad) app.toast(tr(bad === 'partial' && !lockSave.current ? 'pdf.anot_parcial' : 'pdf.anot_ilegible'));
        let a = parseAnnots(raw);
        if (!Object.keys(a.pages).length) {
          const old = await readTextOr(app.vault, legacyPath(props.path), '');
          if (old) {
            const aspects = new Map<number, number>();
            for (const k of Object.keys((JSON.parse(old) as { pages?: object }).pages ?? {})) { const v = (await d.getPage(Number(k))).getViewport({ scale: 1 }); aspects.set(Number(k), v.height / v.width); }
            a = fromLegacy(old, (n) => aspects.get(n) ?? 1.3);
          }
        }
        if (a.pdf && !samePdf(a.pdf, fp.current)) app.toast(tr('pdf.version_distinta'));
        setAnn(a);
        // alturas: proporción de la pág. 1 (o la guardada) y las excepciones medidas antes; cero getPage de páginas lejanas
        const meta = await updatePdfMeta(app.vault, props.path, { pages: d.numPages, opened: Date.now() });
        let ratio = meta.ratio;
        if (!ratio) { const p1 = await d.getPage(1); const v = p1.getViewport({ scale: 1 }); ratio = v.height / v.width; p1.cleanup(); void updatePdfMeta(app.vault, props.path, { ratio }).catch(() => {}); }
        heights.current = new Heights(d.numPages, ratio, meta.aspects ?? {});
        bump((x) => x + 1);
        if (!props.page && meta.last && meta.last > 1) { setCur(meta.last); setTimeout(() => goTo(meta.last!, d.numPages), 350); }
      } catch (e) {
        setErr(errMsg(e));
      }
    })();
    return () => { gone = true; void opened?.destroy(); flushSave(); clearTimeout(saveT.current); clearTimeout(aspectT.current); cancelAnimationFrame(scrollRaf.current); };
  }, [props.path]);
  // el contenedor solo existe cuando hay documento: se observa entonces (no en el primer efecto)
  useEffect(() => {
    const el = box.current;
    if (!doc || !el) return;
    setWidth(Math.max(240, el.clientWidth - 24));
    const ro = new ResizeObserver(() => { const w = Math.max(240, el.clientWidth - 24); setWidth((o) => (Math.abs(o - w) < 16 ? o : w)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!doc]);
  useEffect(() => { if (doc && props.page) setTimeout(() => goTo(props.page!), 300); }, [doc, props.page]);
  // última página vista (para volver ahí)
  useEffect(() => {
    if (!doc) return;
    const tm = setTimeout(() => void updatePdfMeta(app.vault, props.path, { last: cur, pages: doc.numPages }).catch(() => {}), 800);
    return () => clearTimeout(tm);
  }, [cur, doc]);

  const goTo = (n: number, total = doc?.numPages ?? 1) => {
    const p = Math.max(1, Math.min(total, n));
    setCur(p);
    // continuo: la posición sale de la tabla de alturas (la página puede no estar montada)
    if (mode === 'scroll' && box.current && heights.current) { box.current.scrollTop = heights.current.top(p, pwRef.current); syncWindow(); }
  };
  const goRef = useRef(goTo);
  goRef.current = goTo;
  const goStable = useRef((n: number) => goRef.current(n)).current;
  const pwRef = useRef(600);
  /** Ventana visible (rAF): sin medir el DOM, con la tabla de alturas. */
  const syncWindow = () => {
    const b = box.current, h = heights.current;
    if (!b || !h) return;
    const r = visibleRange(h, pwRef.current, b.scrollTop, b.clientHeight, 2);
    setWin((w) => (w.from === r.from && w.to === r.to ? w : { from: r.from, to: r.to }));
    // una página extra por delante en el sentido del desplazamiento (menos hojas en blanco al bajar rápido)
    const dir = b.scrollTop > lastTop.current ? 1 : b.scrollTop < lastTop.current ? -1 : 0;
    lastTop.current = b.scrollTop;
    const r1 = visibleRange(h, pwRef.current, b.scrollTop, b.clientHeight, 1, dir);
    setNear((w) => (w.from === r1.from && w.to === r1.to ? w : { from: r1.from, to: r1.to }));
    setCur(h.pageAt(b.scrollTop + 80, pwRef.current));
  };
  const onScroll = () => {
    if (mode !== 'scroll' || scrollRaf.current) return;
    scrollRaf.current = requestAnimationFrame(() => { scrollRaf.current = 0; syncWindow(); });
  };
  /** Proporción medida al renderizar: corrige la tabla y compensa el scroll si la página está arriba. */
  const onRatio = (n: number, ratio: number) => {
    const h = heights.current, b = box.current;
    if (!h) return;
    const top = h.top(n, pwRef.current);
    const delta = h.set(n, ratio, pwRef.current);
    if (!delta) return;
    if (mode === 'scroll' && b && top < b.scrollTop) b.scrollTop += delta;
    bump((x) => x + 1);
    clearTimeout(aspectT.current);
    aspectT.current = setTimeout(() => void updatePdfMeta(app.vault, props.path, { aspects: h.exceptions(h.ratio(1)) }).catch(() => {}), 1500);
  };
  // prioridad de los renders pendientes: la página central primero
  const curRef = useRef(cur);
  curRef.current = cur;
  useEffect(() => { queue.current.reprioritize((id) => Math.abs(Number(id.slice(1)) - cur)); }, [cur]);
  // continuo: al entrar o al cambiar el ancho, quedarse en la página actual
  useEffect(() => {
    if (mode !== 'scroll' || !box.current || !heights.current) return;
    box.current.scrollTop = heights.current.top(cur, pwRef.current);
    syncWindow();
  }, [mode, Math.round(width * zoom), !!heights.current]);
  const persist = (a: Annots) => {
    setAnn(a);
    clearTimeout(saveT.current);
    if (!lockSave.current) pendingSave.current = { path: annotsPath(props.path), json: JSON.stringify({ ...a, pdf: fp.current }) };
    if (!lockSave.current) saveT.current = setTimeout(flushSave, 400);
  };
  const pageOf = (n: number): PageAnn => ann.pages[n] ?? emptyPage();
  const setPage = (n: number, pa: PageAnn) => persist({ ...ann, pages: { ...ann.pages, [n]: pa } });
  // el historial nace con la tinta de la página; si se creó antes de cargar las anotaciones y aún no tiene cambios propios, se vuelve a sincronizar
  // (si no, «Deshacer» borraría también la tinta guardada antes)
  const histOf = (n: number) => { let h = hist.current.get(n); const ink = pageOf(n).ink; if (!h || (!h.canUndo && !h.canRedo && h.doc !== ink)) hist.current.set(n, (h = new History(ink))); return h; };
  const record = (a: Act) => { acts.current.undo.push(a); acts.current.redo = []; bump((x) => x + 1); };
  const undo = () => {
    const a = acts.current.undo.pop();
    if (!a) return;
    acts.current.redo.push(a);
    if (a.type === 'ink') setPage(a.page, { ...pageOf(a.page), ink: histOf(a.page).undo() });
    else if (a.type === 'mark') { const pg = pageOf(a.page); a.item = pg.marks.find((m) => m.id === a.id); setPage(a.page, { ...pg, marks: pg.marks.filter((m) => m.id !== a.id) }); }
    else { const pg = pageOf(a.page); a.item = pg.notes.find((m) => m.id === a.id); setPage(a.page, { ...pg, notes: pg.notes.filter((m) => m.id !== a.id) }); }
    bump((x) => x + 1);
  };
  const redo = () => {
    const a = acts.current.redo.pop();
    if (!a) return;
    acts.current.undo.push(a);
    if (a.type === 'ink') setPage(a.page, { ...pageOf(a.page), ink: histOf(a.page).redo() });
    else if (a.type === 'mark' && a.item) setPage(a.page, { ...pageOf(a.page), marks: [...pageOf(a.page).marks, a.item as Mark] });
    else if (a.type === 'note' && a.item) setPage(a.page, { ...pageOf(a.page), notes: [...pageOf(a.page).notes, a.item as PageAnn['notes'][number]] });
    bump((x) => x + 1);
  };

  const onSelect = () => {
    if (annotate) return;
    const s = getSelection();
    const t = s?.toString().trim();
    if (!t) return setSel((x) => (x ? null : x)); // sin selección previa no hay nada que re-renderizar
    const page = Number((s!.anchorNode?.parentElement?.closest('[data-page]') as HTMLElement | null)?.dataset.page ?? 0);
    if (page) setSel({ text: t, page });
  };
  const markSelection = (kind: MarkKind) => {
    const s = getSelection();
    if (!s || !sel) return;
    const pageEl = box.current!.querySelector<HTMLElement>(`[data-page="${sel.page}"]`)!;
    const pr = pageEl.getBoundingClientRect();
    const rects = [...s.getRangeAt(0).getClientRects()].map((r) => [(r.left - pr.left) / pr.width, (r.top - pr.top) / pr.height, r.width / pr.width, r.height / pr.height] as [number, number, number, number]);
    const m: Mark = { id: Date.now().toString(36), kind, color: MARK_COLOR, rects, text: sel.text, ts: Date.now() };
    setPage(sel.page, { ...pageOf(sel.page), marks: [...pageOf(sel.page).marks, m] });
    record({ type: 'mark', page: sel.page, id: m.id });
    s.removeAllRanges();
    setSel(null);
  };
  const exportPdf = async () => {
    if (nexus || await isNexusPath(app.vault, props.path)) return app.toast(NEXUS_BLOCKED_MSG);
    const bytes = await app.vault.read(props.path);
    const { PDFDocument, rgb, StandardFonts, BlendMode } = await import('pdf-lib');
    const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const hex = (c: string) => { const n = parseInt(c.slice(1), 16); return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
    pdf.getPages().forEach((pg, i) => {
      const a = ann.pages[i + 1];
      if (!a) return;
      const { width: W, height: H } = pg.getSize();
      for (const m of a.marks) for (const [x, y, w, h] of m.rects) {
        if (m.kind === 'highlight') pg.drawRectangle({ x: x * W, y: H - (y + h) * H, width: w * W, height: h * H, color: hex(m.color), opacity: 0.35, blendMode: BlendMode.Multiply });
        else pg.drawRectangle({ x: x * W, y: H - (y + (m.kind === 'underline' ? h : h / 2)) * H, width: w * W, height: Math.max(0.8, h * H * 0.08), color: hex(markLineColor(m)) });
      }
      for (const s of a.ink.strokes) { const mx = markerExport(s); pg.drawSvgPath(svgPath(outline(s, W)), { x: 0, y: H, color: hex(s.color), opacity: mx ? mx.opacity : 1, ...(mx ? { blendMode: BlendMode.Multiply } : {}), borderWidth: 0 }); }
      for (const n of a.notes) {
        pg.drawRectangle({ x: n.x * W, y: H - n.y * H - 14, width: 14, height: 14, color: hex('#ffd60a') });
        pg.drawText(winAnsi(n.text.slice(0, 200)), { x: n.x * W + 18, y: H - n.y * H - 11, size: 8, font, color: rgb(0.1, 0.1, 0.1), maxWidth: Math.max(80, W * 0.4) });
      }
    });
    const out = await pdf.save();
    setExporting(new File([out as BlobPart], props.path.split('/').pop()!.replace(/\.pdf$/i, '') + ' (anotado).pdf', { type: 'application/pdf' }));
  };
  const exportMd = async () => {
    if (nexus || await isNexusPath(app.vault, props.path)) return app.toast(NEXUS_BLOCKED_MSG);
    const name = props.path.split('/').pop()!.replace(/\.pdf$/i, '');
    await deliver(new File([marksToMarkdown(name, props.path, ann, (p) => pdfLink(props.path, p))], `${name} (resaltados).md`, { type: 'text/markdown' }));
  };

  // callbacks estables para `memo(Page)`: siempre llaman a la versión más reciente
  const live = useRef({ onRatio, onInk: (_n: number, _i: InkDoc, _s?: Mark) => {}, onNote: (_n: number, _x: number, _y: number) => {}, onRemoveNote: (_n: number, _id: string) => {} });
  live.current.onRatio = onRatio;
  live.current.onInk = (n, ink, snapped) => {
    const pg = pageOf(n);
    if (snapped) { setPage(n, { ...pg, ink, marks: [...pg.marks, snapped] }); histOf(n).undo(); record({ type: 'mark', page: n, id: snapped.id }); }
    else { setPage(n, { ...pg, ink }); record({ type: 'ink', page: n }); }
  };
  live.current.onNote = (n, x, y) => setNoteDraft({ n, x, y });
  live.current.onRemoveNote = (n, id) => setNoteDel({ n, id });
  const cb = useRef({
    onRatio: (n: number, r: number) => live.current.onRatio(n, r),
    onInk: (n: number, i: InkDoc, sn?: Mark) => live.current.onInk(n, i, sn),
    onNote: (n: number, x: number, y: number) => live.current.onNote(n, x, y),
    onRemoveNote: (n: number, id: string) => live.current.onRemoveNote(n, id),
    prio: (n: number) => Math.abs(n - curRef.current),
  }).current;
  // zoom/giro: el diseño sigue el ancho al instante (el lienzo se estira por CSS) y el re-render
  // de los lienzos espera a que el gesto se calme (trailing 150 ms): una sola ronda de render
  const pw = Math.round(width * zoom);
  const [rw, setRw] = useState(0);
  useEffect(() => { const tm = setTimeout(() => setRw(pw), 150); return () => clearTimeout(tm); }, [pw]);
  const renderW = rw || pw;
  if (err) return <div class="err">{tr('pdf.no_se_pudo_abrir_el_pdf', { err: err })}</div>;
  if (!doc) return <p class="t2" style={{ padding: '12px' }}>{tr('pdf.abriendo_pdf')}</p>;
  const src = `${props.path}#p${sel?.page ?? 1}`;
  pwRef.current = pw;
  const H = heights.current;
  // continuo: solo la ventana visible ± 2; el resto son espaciadores con su altura
  const wFrom = Math.min(win.from, doc.numPages), wTo = Math.min(win.to, doc.numPages);
  const pages = mode === 'scroll' ? (H ? Array.from({ length: wTo - wFrom + 1 }, (_, i) => wFrom + i) : []) : [cur];
  const allMarks = Object.entries(ann.pages).flatMap(([k, p]) => [...p.marks.map((m) => ({ page: Number(k), text: m.text || tr('pdf.resaltado'), kind: m.kind as string })), ...p.notes.map((n) => ({ page: Number(k), text: n.text, kind: 'note' }))]).sort((a, b) => a.page - b.page);
  const isPdfNexus = nexus || (sel ? (isNexusContent(sel.text) || tieneSello(sel.text)) : false);
  return (
    <div ref={root} class="pdf-viewer" data-own-zoom data-origen={isPdfNexus ? 'nexus' : 'propio'} style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div class="row wrap pdf-bar" style={{ padding: '6px 10px', borderBottom: 'var(--hair) solid var(--line)' }}>
        <SearchBox doc={doc} path={props.path} hash={fp.current} seed={seed} onGo={goStable} />
        <span class="grow" />
        <button type="button" class="btn icon small" aria-label={tr('pdf.alejar')} onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}><Minus size={16} /></button>
        <span class="foot num">{Math.round(zoom * 100)} %</span>
        <button type="button" class="btn icon small" aria-label={tr('pdf.acercar')} onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}><Plus size={16} /></button>
        <button type="button" class="btn icon small" aria-label={mode === 'scroll' ? tr('pdf.por_pagina') : tr('pdf.continuo')} aria-pressed={mode === 'page'} onClick={() => setMode(mode === 'scroll' ? 'page' : 'scroll')}>{mode === 'scroll' ? <Columns2 size={16} /> : <LayoutList size={16} />}</button>
        <button type="button" class="btn icon small" aria-label={tr('pdf.miniaturas')} aria-pressed={side === 'thumbs'} onClick={() => setSide(side === 'thumbs' ? null : 'thumbs')}><FileText size={16} /></button>
        <button type="button" class="btn icon small" aria-label={tr('pdf.indice')} aria-pressed={side === 'outline'} onClick={() => setSide(side === 'outline' ? null : 'outline')}><ListTree size={16} /></button>
        <button type="button" class="btn icon small" aria-label={tr('pdf.resaltados_n', { n: allMarks.length })} aria-pressed={side === 'marks'} onClick={() => setSide(side === 'marks' ? null : 'marks')}><BookOpen size={16} /></button>
        <button type="button" class={`btn small${annotate ? ' primary' : ''}`} aria-pressed={annotate} onClick={() => (setAnnotate(!annotate), setSel(null), setSticky(false))}><PencilLine size={16} />{' '}{tr('pdf.anotar')}</button>
        <AskButton icon ctx={{ kind: 'pdf', ref: props.path, page: cur }} />
        <button type="button" class="btn icon small" aria-label={tr('pdf.exportar_anotado')} onClick={() => void exportPdf().catch((e) => app.toast(errMsg(e)))}><Download size={16} /></button>
        <button type="button" class="btn icon small" aria-label={tr('pdf.exportar_resumen')} onClick={() => void exportMd()}><Quote size={16} /></button>
        {sel && !annotate && (
          <>
            <button type="button" class="btn small" onClick={() => markSelection('highlight')}><Highlighter size={16} />{' '}{tr('notes.resaltar')}</button>
            <button type="button" class="btn small" onClick={() => setMk('card')}><Sparkles size={16} />{' '}{tr('pdf.crear_tarjeta')}</button>
            <button type="button" class="btn small" onClick={() => setMk('quote')}><Quote size={16} />{' '}{tr('pdf.cita_en_nota')}</button>
            <button type="button" class="btn small" onClick={() => setSeed({ q: sel.text.slice(0, 60), n: Date.now() })}><Search size={16} />{' '}{tr('inbox.buscar')}</button>
          </>
        )}
        <span class="foot">{mode === 'page' ? `${cur} / ` : ''}{tr('pdf.numpages_pags', { numPages: doc.numPages })}</span>
      </div>
      {annotate && (
        <InkToolbar tools={tools} set={(x) => (setTools(x), setSticky(false))} canUndo={acts.current.undo.length > 0} canRedo={acts.current.redo.length > 0} onUndo={undo} onRedo={redo}
          extra={<>
            {tools.tool === 'highlighter' && <Segmented label={tr('pdf.tipo_de_marca')} value={markKind} onChange={setMarkKind} options={[['highlight', tr('pdf.resaltar')], ['underline', tr('pdf.subrayar')], ['strike', tr('pdf.tachar')]]} />}
            <button type="button" class="btn icon small" aria-label={tr('pdf.nota_adhesiva')} aria-pressed={sticky} onClick={() => setSticky(!sticky)}><StickyNote size={18} /></button>
          </>} />
      )}
      <div class="row" style={{ flex: 1, minHeight: 0, alignItems: 'stretch' }}>
        {side && (
          <aside class="pdf-side stack-s" aria-label={side === 'thumbs' ? tr('pdf.miniaturas') : side === 'outline' ? tr('pdf.indice') : tr('pdf.resaltados')}>
            {side === 'thumbs' && <ThumbList doc={doc} ratio={H?.ratio(1) ?? 1.414} cur={cur} onGo={goTo} />}
            {side === 'outline' && <Outline doc={doc} onGo={goTo} />}
            {side === 'marks' && (allMarks.length ? allMarks.map((m) => <button type="button" class="opt note pdf-mark-item" onClick={() => goTo(m.page)}><b class="num">{m.page}</b> {m.kind === 'note' ? <StickyNote size={14} /> : m.kind === 'underline' ? <Underline size={14} /> : m.kind === 'strike' ? <Strikethrough size={14} /> : <Highlighter size={14} />} <span class="ellipsis" data-user-content>{m.text}</span></button>) : <p class="t2 note">{tr('pdf.sin_resaltados')}</p>)}
          </aside>
        )}
        <div ref={box} class="pdf-scroll" style={{ overflow: 'auto', flex: 1, padding: '0 12px' }} onPointerUp={onSelect} onKeyUp={onSelect}
          onScroll={onScroll}>
          {mode === 'scroll' && H && <div aria-hidden="true" style={{ height: `${H.top(wFrom, pw)}px` }} />}
          {pages.map((n) => (
            <Page key={n} doc={doc} n={n} width={pw} renderWidth={renderW} ratio={H?.ratio(n) ?? 1.414} slot={mode === 'scroll'} near={mode !== 'scroll' || (n >= near.from && n <= near.to)} focused={n === cur} queue={queue.current} pixels={pixels.current} prio={cb.prio} onRatio={cb.onRatio} ann={ann.pages[n]} annotate={annotate} sticky={sticky} tools={tools} markKind={markKind} finger={app.settings.inkFinger} history={histOf(n)}
              onInk={cb.onInk} onNote={cb.onNote} onRemoveNote={cb.onRemoveNote} />
          ))}
          {mode === 'scroll' && H && <div aria-hidden="true" style={{ height: `${H.total(pw) - H.top(wTo + 1, pw) + 10}px` }} />}
          {mode === 'page' && (
            <div class="row" style={{ justifyContent: 'center', padding: '8px' }}>
              <button type="button" class="btn small" disabled={cur <= 1} onClick={() => goTo(cur - 1)}>‹ {tr('pdf.anterior')}</button>
              <button type="button" class="btn small" disabled={cur >= doc.numPages} onClick={() => goTo(cur + 1)}>{tr('pdf.siguiente')} ›</button>
            </div>
          )}
        </div>
      </div>
      {mk === 'card' && sel && (
        <Sheet title={tr('pdf.tarjeta_desde_el_pdf')} onClose={() => setMk(null)} wide>
          <div data-origen={isPdfNexus ? 'nexus' : 'propio'}>
            <CardForm initialFront={sel.text} onAdd={async (b) => {
              const deck = app.col?.decks[0];
              if (!deck) return app.toast(tr('pdf.crea_un_mazo_primero'));
              const sourceIsNexus = isPdfNexus || isNexusContent(sel.text) || tieneSello(sel.text) || isNexusContent(b) || tieneSello(b);
              const targetIsNexus = deck.origen === 'nexus' || isNexusContent(deck) || await isNexusPath(app.vault, deck.path);
              if (sourceIsNexus && !targetIsNexus) return app.toast(NEXUS_BLOCKED_MSG);
              await appendCard(app.vault, deck.path, `${b} <!-- src: ${src} -->`, app.col);
              app.changed();
              app.toast(tr('pdf.tarjeta_creada_origen', { src }));
              setMk(null);
            }} />
            <p class="foot">{tr('pdf.se_guarda_en_tu_primer_mazo', { page: sel.page })}</p>
          </div>
        </Sheet>
      )}
      {mk === 'quote' && sel && <QuoteToNote text={sel.text} src={src} link={pdfLink(props.path, sel.page)} nexusPdf={isPdfNexus} onClose={() => setMk(null)} />}
      {noteDraft && <NoteSheet onClose={() => setNoteDraft(null)} onSave={(text) => { const { n, x, y } = noteDraft; const st = { id: Date.now().toString(36), x, y, text, ts: Date.now() }; setPage(n, { ...pageOf(n), notes: [...pageOf(n).notes, st] }); record({ type: 'note', page: n, id: st.id }); setNoteDraft(null); }} />}
      {noteDel && (
        <Sheet title={tr('pdf.borrar_nota')} onClose={() => setNoteDel(null)}>
          <div class="stack">
            <p>{tr('pdfx.borrar_pregunta')}</p>
            <div class="row"><button type="button" class="btn primary" onClick={() => { const { n, id } = noteDel; setPage(n, { ...pageOf(n), notes: pageOf(n).notes.filter((x) => x.id !== id) }); setNoteDel(null); }}>{tr('pdfx.borrar')}</button><button type="button" class="btn" onClick={() => setNoteDel(null)}>{tr('pdfx.cancelar')}</button></div>
          </div>
        </Sheet>
      )}
      {exporting && (
        <Sheet title={tr('pdf.exportar_anotado')} onClose={() => setExporting(null)}>
          <div class="stack"><p>{tr('decks.name_esta_listo', { name: exporting.name })}</p><button type="button" class="btn primary" onClick={async () => { await deliver(exporting); setExporting(null); }}>{tr('backup.guardar_en_archivos')}</button></div>
        </Sheet>
      )}
    </div>
  );
}

/** Nota adhesiva: texto en una hoja (sin `prompt()` nativo, que en iPad bloquea y no deja usar el teclado de la app). */
function NoteSheet(p: { onSave: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ta.current?.focus(), []);
  return (
    <Sheet title={tr('pdf.texto_de_la_nota')} onClose={p.onClose}>
      <div class="stack">
        <textarea ref={ta} class="input" rows={4} style={{ fontSize: '16px', minHeight: '96px' }} aria-label={tr('pdf.texto_de_la_nota')} value={text} onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)} />
        <div class="row"><button type="button" class="btn primary" disabled={!text.trim()} onClick={() => p.onSave(text.trim())}>{tr('pdfx.guardar')}</button><button type="button" class="btn" onClick={p.onClose}>{tr('pdfx.cancelar')}</button></div>
      </div>
    </Sheet>
  );
}

/**
 * Buscador (Prompt 11): cancelable, cediendo el hilo, con progreso y con el texto en caché
 * (`.app/cache/pdf-text/<huella>.json`). Tiene su propio `q`: escribir NO re-renderiza el visor.
 */
function SearchBox(p: { doc: PDFDoc; path: string; hash: { size: number; hash: string } | null; seed: { q: string; n: number } | null; onGo: (n: number) => void }) {
  const app = useApp();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<number[]>([]);
  const [prog, setProg] = useState<{ done: number; total: number } | null>(null);
  const texts = useRef<{ doc: PDFDoc; t: string[] } | null>(null);
  const finding = useRef(0);
  const cacheFile = `.app/cache/pdf-text/${p.hash?.hash ?? 'x'}-${p.hash?.size ?? 0}.json`;
  const find = async (query: string) => {
    const token = ++finding.current;
    const doc = p.doc;
    if (!query.trim()) return (setHits([]), setProg(null));
    const nq = query.toLowerCase();
    let all = texts.current?.doc === doc ? texts.current.t : null;
    if (!all) {
      try { const c = JSON.parse(await readTextOr(app.vault, cacheFile, 'null')) as string[] | null; if (Array.isArray(c) && c.length === doc.numPages) all = c; } catch { /* sin caché */ }
    }
    if (!all) {
      const out = await textsMain(doc, (done) => setProg({ done, total: doc.numPages }), () => token === finding.current);
      if (!out) return; // cancelada (nueva búsqueda o el visor se cerró)
      all = out;
      void app.vault.write(cacheFile, JSON.stringify(out)).catch(() => {}); // caché reconstruible
    }
    texts.current = { doc, t: all };
    if (token !== finding.current) return;
    setProg(null);
    const found = all.flatMap((t, i) => (t.includes(nq) ? [i + 1] : []));
    setHits(found);
    if (found[0]) p.onGo(found[0]);
  };
  useEffect(() => () => { finding.current++; }, []);
  useEffect(() => { if (p.seed) { setQ(p.seed.q); void find(p.seed.q); } }, [p.seed]);
  return (
    <>
      <form class="row" onSubmit={(e) => (e.preventDefault(), void find(q))}><input class="input" style={{ width: '140px', minHeight: '44px', fontSize: '16px' }} placeholder={tr('inbox.buscar')} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} aria-label={tr('pdf.buscar_en_el_pdf')} /><button class="btn icon small" aria-label={tr('inbox.buscar')}><Search size={16} /></button></form>
      {prog && <span class="foot num" role="status">{tr('pdf.buscando', { a: prog.done, b: prog.total })}{' '}<button type="button" class="btn icon small" aria-label={tr('pdf.cancelar_busqueda')} onClick={() => { finding.current++; setProg(null); }}><X size={14} /></button></span>}
      {hits.length > 0 && <span class="foot">{tr('pdf.n_paginas', { n: hits.length })}{' '}{hits.slice(0, 8).map((h) => <button type="button" class="link" style={{ minHeight: '44px', minWidth: '44px' }} onClick={() => p.onGo(h)}>{h} </button>)}</span>}
    </>
  );
}

function QuoteToNote(p: { text: string; src: string; link: string; nexusPdf?: boolean; onClose: () => void }) {
  const app = useApp();
  const [notes, setNotes] = useState<string[]>([]);
  const [target, setTarget] = useState('');
  useEffect(() => void listNotes(app.vault).then((n) => (setNotes(n.map((x) => x.path)), setTarget(n[0]?.path ?? ''))), []);
  const sourceIsNexus = Boolean(p.nexusPdf) || isNexusContent(p.text) || tieneSello(p.text);
  return (
    <Sheet title={tr('pdf.insertar_cita_en_nota')} onClose={p.onClose}>
      <div class="stack" data-origen={sourceIsNexus ? 'nexus' : 'propio'}>
        <blockquote class="note">{p.text}</blockquote>
        <select value={target} onChange={(e) => setTarget((e.target as HTMLSelectElement).value)}>{notes.map((n) => <option value={n}>{n.replace(/^notes\//, '')}</option>)}</select>
        <button type="button" class="btn primary" disabled={!target} onClick={async () => {
          const t = await readTextOr(app.vault, target, '');
          const targetIsNexus = isNexusContent(t) || tieneSello(t) || await isNexusPath(app.vault, target);
          if (sourceIsNexus && !targetIsNexus) return app.toast(NEXUS_BLOCKED_MSG);
          await app.vault.write(target, `${t.replace(/\s*$/, '')}\n\n> ${p.text.replace(/\n/g, '\n> ')}\n> — [${p.src}](${p.link})\n`);
          app.changed();
          app.toast(tr('pdf.cita_insertada'));
          p.onClose();
        }}>{tr('pdf.insertar')}</button>
      </div>
    </Sheet>
  );
}

/**
 * Miniaturas laterales (Prompt 11): lista virtualizada (solo las visibles ± 4), generadas de una
 * en una, con caché limitada (las URL que salen de la caché se liberan) y sin pedir páginas lejanas.
 */
function ThumbList(p: { doc: PDFDoc; ratio: number; cur: number; onGo: (n: number) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const cache = useRef(new Map<number, string>());
  const busy = useRef<Promise<unknown>>(Promise.resolve());
  const [range, setRange] = useState({ from: 1, to: 12 });
  const [, bump] = useState(0);
  const ROW = Math.round(96 * p.ratio) + 34;
  const n = p.doc.numPages;
  useEffect(() => {
    const sc = wrap.current?.closest('.pdf-side') as HTMLElement | null;
    if (!sc) return;
    let raf = 0;
    const on = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; const a = Math.floor(sc.scrollTop / ROW) + 1; setRange({ from: Math.max(1, a - 4), to: Math.min(n, a + Math.ceil(sc.clientHeight / ROW) + 4) }); }); };
    on();
    sc.scrollTop = Math.max(0, (p.cur - 2) * ROW);
    sc.addEventListener('scroll', on, { passive: true });
    return () => { sc.removeEventListener('scroll', on); cancelAnimationFrame(raf); };
  }, [ROW, n]);
  const gone = useRef(false);
  useEffect(() => () => { gone.current = true; for (const u of cache.current.values()) URL.revokeObjectURL(u); cache.current.clear(); }, []);
  useEffect(() => {
    let alive = true;
    for (let i = range.from; i <= range.to; i++) {
      if (cache.current.has(i)) continue;
      const k = i;
      busy.current = busy.current.then(async () => {
        if (!alive || cache.current.has(k)) return;
        const pg = await p.doc.getPage(k);
        try {
          const v = pg.getViewport({ scale: 96 / pg.getViewport({ scale: 1 }).width });
          const c = document.createElement('canvas');
          c.width = Math.ceil(v.width);
          c.height = Math.ceil(v.height);
          await pg.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: v } as never).promise;
          const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.7));
          c.width = c.height = 0;
          if (!blob || gone.current) return; // desmontado durante el render: no crear una URL que nadie revocará
          cache.current.set(k, URL.createObjectURL(blob));
          // caché limitada: se liberan las más lejanas a la página actual
          if (cache.current.size > 60) {
            const far = [...cache.current.keys()].sort((a, b) => Math.abs(b - k) - Math.abs(a - k))[0]!;
            URL.revokeObjectURL(cache.current.get(far)!);
            cache.current.delete(far);
          }
          if (alive) bump((x) => x + 1);
        } finally {
          pg.cleanup();
        }
      }).catch(() => {});
    }
    return () => { alive = false; };
  }, [range.from, range.to]);
  const items = [];
  for (let i = range.from; i <= range.to; i++) {
    const url = cache.current.get(i);
    items.push(<button type="button" class={`pdf-thumb${p.cur === i ? ' cur' : ''}`} aria-label={tr('pdf.pagina_n', { n: i })} aria-current={p.cur === i ? 'page' : undefined} onClick={() => p.onGo(i)} style={{ height: `${ROW}px` }}>{url ? <img src={url} alt="" /> : <span />}<span class="foot num">{i}</span></button>);
  }
  return (
    <div ref={wrap}>
      <div aria-hidden="true" style={{ height: `${(range.from - 1) * ROW}px` }} />
      {items}
      <div aria-hidden="true" style={{ height: `${(n - range.to) * ROW}px` }} />
    </div>
  );
}

function Outline(p: { doc: PDFDoc; onGo: (n: number) => void }) {
  type Item = { title: string; dest: unknown; items?: Item[] };
  const [items, setItems] = useState<{ title: string; depth: number; dest: unknown }[] | null>(null);
  useEffect(() => {
    void (p.doc as unknown as { getOutline(): Promise<Item[] | null> }).getOutline().then((o) => {
      const out: { title: string; depth: number; dest: unknown }[] = [];
      const walk = (xs: Item[], d: number) => xs.forEach((x) => (out.push({ title: x.title, depth: d, dest: x.dest }), walk(x.items ?? [], d + 1)));
      walk(o ?? [], 0);
      setItems(out);
    }, () => setItems([]));
  }, []);
  const go = async (dest: unknown) => {
    const d = p.doc as unknown as { getDestination(s: string): Promise<unknown[] | null>; getPageIndex(r: unknown): Promise<number> };
    const arr = typeof dest === 'string' ? await d.getDestination(dest) : (dest as unknown[]);
    if (arr?.[0] != null) p.onGo((typeof arr[0] === 'number' ? arr[0] : await d.getPageIndex(arr[0])) + 1);
  };
  if (!items) return <p class="t2 note">…</p>;
  if (!items.length) return <p class="t2 note">{tr('pdf.sin_indice')}</p>;
  return <>{items.map((x) => <button type="button" class="opt note" style={{ paddingLeft: `${10 + x.depth * 12}px` }} onClick={() => void go(x.dest)}>{x.title}</button>)}</>;
}

/** Cajas de carácter de la capa de texto cerca de un trazo (en fracción de la página). */
function charBoxes(pageEl: HTMLElement, band: { x0: number; x1: number; y0: number; y1: number }): CharBox[] {
  const pr = pageEl.getBoundingClientRect();
  const out: CharBox[] = [];
  const range = document.createRange();
  for (const span of pageEl.querySelectorAll<HTMLElement>('.textLayer span')) {
    const r = span.getBoundingClientRect();
    if (!r.width || (r.bottom - pr.top) / pr.height < band.y0 - 0.02 || (r.top - pr.top) / pr.height > band.y1 + 0.02) continue;
    const tn = span.firstChild;
    if (!tn || tn.nodeType !== 3) continue;
    const s = tn.textContent ?? '';
    for (let i = 0; i < s.length; i++) {
      range.setStart(tn, i);
      range.setEnd(tn, i + 1);
      const c = range.getBoundingClientRect();
      if (!c.width && !/\s/.test(s[i]!)) continue;
      out.push({ ch: s[i]!, x: (c.left - pr.left) / pr.width, y: (c.top - pr.top) / pr.height, w: c.width / pr.width, h: c.height / pr.height });
    }
  }
  return out;
}

/** Presupuesto global de píxeles de lienzo del visor (≈ 160 MB a 4 bytes/píxel). */
const PIXEL_BUDGET = 40_000_000;
/** Safari solo libera la memoria de un lienzo si se le pone tamaño 0 antes de soltarlo. */
const freeCanvas = (c: HTMLCanvasElement | null | undefined) => { if (c) { c.width = 0; c.height = 0; c.remove(); } };

type PageProps = { doc: PDFDoc; n: number; width: number; renderWidth: number; ratio: number; slot: boolean; near: boolean; focused: boolean; queue: RenderQueue; pixels: Map<number, number>; prio: (n: number) => number; onRatio: (n: number, r: number) => void; ann?: PageAnn; annotate: boolean; sticky: boolean; tools: ReturnType<typeof useInkTools>[0]; markKind: MarkKind; finger: 'pencil' | 'scroll' | 'draw'; history: History; onInk: (n: number, ink: InkDoc, snapped?: Mark) => void; onNote: (n: number, x: number, y: number) => void; onRemoveNote: (n: number, id: string) => void };

/** `memo`: con callbacks estables, escribir, hacer scroll o cambiar de página no re-renderiza las demás páginas. */
const Page = memo(function Page(p: PageProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [openNote, setOpenNote] = useState<string | null>(null);
  const size = { w: p.width, h: p.width * p.ratio };
  const lowRes = useRef(false);
  /** Ancho (px CSS) con el que se pintó el lienzo y la capa de texto; si el diseño cambió, se estiran por CSS. */
  const drawn = useRef(0);
  const lt = useRef(size.w);
  const lr = useRef(p.ratio);
  lt.current = size.w; // el trabajo de render es asíncrono: lee siempre el diseño más reciente
  lr.current = p.ratio;
  const fitText = () => {
    const tl = ref.current?.querySelector<HTMLDivElement>('.pdf-text');
    if (!tl || !drawn.current) return;
    const k = lt.current / drawn.current;
    tl.style.width = `${drawn.current}px`;
    tl.style.height = `${drawn.current * lr.current}px`;
    tl.style.transform = k === 1 ? '' : `scale(${k})`;
  };
  // El lienzo y la capa de texto se liberan SOLO al desmontar o salir de la zona cercana
  // (no ante cada cambio de ancho: eso dejaba un hueco blanco hasta que terminaba el nuevo render).
  useEffect(() => {
    const host = ref.current;
    if (!host || !p.near) return;
    return () => {
      freeCanvas(host.querySelector<HTMLCanvasElement>('canvas.page'));
      const tl = host.querySelector<HTMLDivElement>('.pdf-text');
      if (tl) tl.innerHTML = '';
      drawn.current = 0;
      p.pixels.delete(p.n);
    };
  }, [p.near, p.slot]);
  useEffect(fitText, [size.w, p.ratio]);
  // Prompt 11: se renderiza en la cola (2 a la vez, la más cercana primero) y dentro del presupuesto de píxeles.
  // Si cambia el ancho de render, el trabajo viejo se cancela y el lienzo viejo se queda (estirado) hasta tener el nuevo.
  useEffect(() => {
    const host = ref.current;
    if (!host || !p.near) return;
    const id = `p${p.n}`;
    const rw = p.renderWidth;
    p.queue.add(id, p.focused ? 0 : p.prio(p.n), async (signal) => {
      const lib = await pdfjs();
      const pg = await p.doc.getPage(p.n);
      try {
        const base = pg.getViewport({ scale: 1 });
        p.onRatio(p.n, base.height / base.width);
        const want = (rw / base.width) * Math.min(2, devicePixelRatio || 1);
        const used = [...p.pixels.entries()].reduce((a, [k, v]) => a + (k === p.n ? 0 : v), 0);
        const allowed = fitPixels(base.width * base.height * want * want, used, PIXEL_BUDGET, MAX_PIXELS, p.focused);
        const scale = Math.min(want, Math.sqrt(allowed / (base.width * base.height)));
        lowRes.current = scale < want * 0.95;
        const vp = pg.getViewport({ scale });
        const c = document.createElement('canvas');
        c.width = Math.floor(vp.width);
        c.height = Math.floor(vp.height);
        const rt = pg.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: vp } as never);
        signal.addEventListener('abort', () => rt.cancel());
        try { await rt.promise; } catch (e) { freeCanvas(c); throw e; }
        if (signal.aborted || !host.isConnected) return freeCanvas(c);
        freeCanvas(host.querySelector<HTMLCanvasElement>('canvas.page'));
        c.className = 'page';
        host.prepend(c);
        p.pixels.set(p.n, c.width * c.height);
        perf.inc('pageRenders');
        const tl = host.querySelector<HTMLDivElement>('.pdf-text')!;
        const cssVp = pg.getViewport({ scale: rw / base.width });
        tl.style.setProperty('--scale-factor', String(cssVp.scale));
        tl.style.setProperty('--total-scale-factor', String(cssVp.scale));
        drawn.current = rw;
        fitText();
        const TL = (lib as unknown as { TextLayer?: new (o: object) => { render(): Promise<void>; cancel(): void } }).TextLayer;
        if (TL && !signal.aborted) {
          // la capa nueva se arma junto a la vieja y la reemplaza al terminar (sin parpadeo); si se cancela, se descarta
          const old = [...tl.childNodes];
          const textContentSource = await pg.getTextContent();
          if (signal.aborted) return;
          const layer = new TL({ textContentSource, container: tl, viewport: cssVp });
          const stop = () => layer.cancel();
          signal.addEventListener('abort', stop);
          try { await layer.render(); old.forEach((x) => x.remove()); } catch { [...tl.childNodes].filter((x) => !old.includes(x)).forEach((x) => x.remove()); }
          signal.removeEventListener('abort', stop);
        }
      } finally {
        pg.cleanup();
      }
    });
    return () => p.queue.cancel(id);
  }, [p.renderWidth, p.near, p.slot, p.focused && lowRes.current]);
  const ink = p.ann?.ink ?? { v: 1 as const, strokes: [] };
  const inkActive = p.annotate && !p.sticky;
  const onInk = (next: InkDoc) => {
    const added = next.strokes.length === ink.strokes.length + 1 ? next.strokes[next.strokes.length - 1] : null;
    // resaltador inteligente: un trazo de resaltador sobre texto se vuelve una marca ajustada a las líneas
    if (added?.tool === 'highlighter' && !isFreeMarker(added) && ref.current && size) {
      const xs = added.pts.map((q) => q[0]), ys = added.pts.map((q) => (q[1] * size.w) / size.h);
      const pad = (added.size * 1.5) / size.h;
      const snap = snapToText(charBoxes(ref.current, { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys) - pad, y1: Math.max(...ys) + pad }), { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys) - pad, y1: Math.max(...ys) + pad });
      if (snap.rects.length) return p.onInk(p.n, ink, { id: Date.now().toString(36), kind: p.markKind, color: added.color === '#1c1c1e' ? MARK_COLOR : added.color, rects: snap.rects, text: snap.text, ts: Date.now(), ...(p.markKind !== 'highlight' && added.color !== '#1c1c1e' ? { lc: added.color } : {}) });
    }
    p.onInk(p.n, next);
  };
  const page = (
    <div ref={ref} key={p.slot ? 'in-slot' : 'solo'} class="pdf-page" data-page={p.n} data-user-content style={{ width: `${size.w}px`, height: `${size.h}px` }}
      onClick={(e) => { if (!p.sticky || !size) return; const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); p.onNote(p.n, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }}>
      <div class="pdf-text textLayer" />
      {p.ann?.marks.map((m) => m.rects.map(([x, y, w, hh]) => <div class={`pdf-mark ${m.kind}`} data-mark={m.id} style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${hh * 100}%`, '--mk': m.color, ...(m.lc ? { '--mark-c': m.lc } : {}) }} />))}
      {p.near && (p.annotate || ink.strokes.length > 0) && <InkLayer doc={ink} onChange={onInk} history={p.history} width={size.w} height={size.h} active={inkActive} tools={p.tools} finger={p.finger} label={tr('pdf.tinta_pagina_n', { n: p.n })} />}
      {p.ann?.notes.map((n) => (
        <div class="pdf-sticky" style={{ left: `${n.x * 100}%`, top: `${n.y * 100}%` }}>
          <button type="button" class="pdf-sticky-btn" aria-label={tr('pdf.nota_x', { text: n.text.slice(0, 40) })} onClick={(e) => (e.stopPropagation(), setOpenNote(openNote === n.id ? null : n.id))}><StickyNote size={16} /></button>
          {openNote === n.id && <div class="pdf-sticky-pop glass strong" onClick={(e) => e.stopPropagation()}><p style={{ whiteSpace: 'pre-wrap' }}>{n.text}</p><button type="button" class="btn icon small" aria-label={tr('pdf.borrar_nota')} onClick={() => p.onRemoveNote(p.n, n.id)}><X size={14} /></button></div>}
        </div>
      ))}
      <span class="foot" style={{ position: 'absolute', bottom: '-18px', right: 0 }}>{p.n}</span>
    </div>
  );
  // continuo: cada página va en un hueco de alto conocido (la tabla de alturas manda)
  return p.slot ? <div class="pdf-slot" style={{ height: `${size.h + PAGE_GAP}px` }}>{page}</div> : page;
});

