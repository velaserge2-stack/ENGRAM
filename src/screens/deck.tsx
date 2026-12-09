import { locale, t as tr, tn } from '../i18n';
import { AskButton } from '../chat/ask';
import { BookOpen, FileSpreadsheet, FolderOutput, ImagePlus, ListChecks, Plus, Settings2, Share } from 'lucide-preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { cardsOf, type Note, type NoteType, parseDeck, type Rect } from '../cards/parse';
import { appendCard } from '../data/ops';
import { guessMapping, parseCSV, rowsToBlocks } from '../io/csv';
import { deliver } from '../io/share';
import { noteStore } from '../notes/store';
import { renderCloze, renderInline, renderMarkdown } from '../md/render';
import { go, href, useApp } from '../state';
import { PageTitle, Segmented, Sheet } from '../ui/kit';
import { Html } from '../ui/md';
import { MoveCardsSheet } from './move';
import { OcclusionEditor } from './occlusion';
import { useLinkedEvents } from '../ui/links';
import { CalendarDays } from 'lucide-preact';
import { decodeText } from '../vault/util';
import { isNexusContent, NEXUS_BLOCKED_MSG } from '../lib/guard';

/** Indicador de próximos eventos del calendario vinculados a este mazo. */
function DeckEvents(p: { path: string }) {
  const { data } = useLinkedEvents(p.path);
  if (!data?.next.length) return null;
  const n = data.next[0]!;
  return (
    <a class="btn" href="#/calendario" data-tip={data.next.map((o) => `${o.b.title} · ${new Date(o.start).toLocaleString(locale())}`).join('\n')}>
      <CalendarDays size={18} /> {tn('plural.events', data.next.length)} · {new Date(n.start).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}
    </a>
  );
}

const TYPES = (): [NoteType, string][] => ([
  ['basic', tr('deck.basica')], ['reverse', tr('deck.inversa')], ['type', tr('deck.escribir')], ['cloze', tr('deck.cloze')], ['list', tr('deck.lista')],
  ['olist', tr('deck.lista_ordenada')], ['mc', tr('deck.opcion_multiple')], ['match', tr('deck.unir')], ['order', tr('deck.ordenar')], ['io', tr('deck.oclusion')],
]);

const one = (s: string) => s.replace(/\r?\n\s*\r?\n/g, '\n').trim();

/** Construye la sintaxis del bloque desde el formulario visual (sin que el usuario la escriba). */
function buildBlock(t: NoteType, f: { front: string; back: string; lines: string; image: string; rects: Rect[] }): string {
  const items = f.lines.split('\n').map((x) => x.trim()).filter(Boolean);
  switch (t) {
    case 'basic': return `Q:: ${one(f.front)}\nA:: ${one(f.back)}`;
    case 'reverse': return `QR:: ${one(f.front)}\nA:: ${one(f.back)}`;
    case 'type': return `T:: ${one(f.front)}\nA:: ${one(f.back)}`;
    case 'cloze': return tr('deck.cloze_p', { p: one(f.front) });
    case 'list': return `L:: ${one(f.front)}\n${items.map((x) => `- ${x}`).join('\n')}`;
    case 'olist': return `LO:: ${one(f.front)}\n${items.map((x) => `- ${x}`).join('\n')}`;
    case 'order': return `ORD:: ${one(f.front)}\n${items.map((x) => `- ${x}`).join('\n')}`;
    case 'mc': return `MC:: ${one(f.front)}\n${items.map((x) => (x.startsWith('*') ? `- [x] ${x.slice(1).trim()}` : `- [ ] ${x}`)).join('\n')}${f.back.trim() ? `\nA:: ${one(f.back)}` : ''}`;
    case 'match': return `MATCH:: ${one(f.front)}\n${items.map((x) => `- ${x.includes('=>') ? x : x.replace(/\s*[|:]\s*/, ' => ')}`).join('\n')}`;
    case 'io': return `IO: ![[${f.image}]] <!-- io: ${f.rects.map((r) => `${r.x},${r.y},${r.w},${r.h}`).join('; ')} -->`;
  }
}

export function NotePreview(props: { note: Note }) {
  const n = props.note;
  const cards = cardsOf(n);
  return (
    <div class="inset" style={{ borderRadius: 'var(--r-row)', padding: '10px 12px' }}>
      <div class="row foot"><span class="chip">{TYPES().find((t) => t[0] === n.type)?.[1]}</span>{n.id && <span class="t3">^{n.id}</span>}<span class="grow" />{cards.length > 1 && <span>{tn('plural.cards', cards.length)}</span>}{n.origin === 'ia' && <span class="chip">{tr('deck.ia')}</span>}</div>
      {n.errors.map((e) => <div class="err" style={{ marginTop: '6px' }}>⚠ {e}</div>)}
      <div style={{ marginTop: '6px' }} data-user-content>
        {n.type === 'cloze' ? <Html html={renderCloze(n.front, -1, true)} /> : <Html html={renderMarkdown(n.front)} />}
        {n.back && <Html class="t2" html={renderMarkdown(n.back)} />}
        {n.items.length > 0 && <ol style={{ margin: '4px 0', paddingLeft: '1.3em' }}>{n.items.map((i) => <li><Html tag="span" html={renderInline(i)} /></li>)}</ol>}
        {n.options.length > 0 && <ul style={{ margin: '4px 0', paddingLeft: '1.3em' }}>{n.options.map((o) => <li style={{ fontWeight: o.correct ? 700 : 400 }}>{o.correct ? '✓ ' : ''}{o.text}</li>)}</ul>}
        {n.pairs.length > 0 && <ul style={{ margin: '4px 0', paddingLeft: '1.3em' }}>{n.pairs.map(([a, b]) => <li>{a} → {b}</li>)}</ul>}
        {n.type === 'io' && <p class="foot">{n.image} · {tn('plural.zones', n.rects.length)}</p>}
      </div>
    </div>
  );
}

/** Editor visual de tarjeta (sin escribir sintaxis). */
export function CardForm(props: { onAdd: (block: string) => Promise<void>; initialFront?: string }) {
  const app = useApp();
  const [type, setType] = useState<NoteType>('basic');
  const [front, setFront] = useState(props.initialFront ?? '');
  const [back, setBack] = useState('');
  const [lines, setLines] = useState('');
  const [image, setImage] = useState('');
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  useEffect(() => () => { if (imgUrl) URL.revokeObjectURL(imgUrl); }, [imgUrl]); // la anterior al elegir otra y al cerrar
  const [rects, setRects] = useState<Rect[]>([]);
  const ta = useRef<HTMLTextAreaElement>(null);
  const block = buildBlock(type, { front, back, lines, image, rects });
  const parsed = parseDeck(block + ' ^vista').notes[0];
  const makeCloze = () => {
    const el = ta.current;
    if (!el) return;
    const [a, b] = [el.selectionStart, el.selectionEnd];
    if (a === b) return;
    const n = Math.max(0, ...[...front.matchAll(/\{\{c(\d+)::/g)].map((m) => Number(m[1]))) + 1;
    setFront(front.slice(0, a) + `{{c${n}::${front.slice(a, b)}}}` + front.slice(b));
  };
  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    const name = `${Date.now().toString(36)}-${file.name.replace(/[^\w.-]+/g, '_')}`;
    await app.vault.write(`media/${name}`, new Uint8Array(await file.arrayBuffer()));
    setImage(name);
    setImgUrl(URL.createObjectURL(file));
    setRects([]);
  };
  const listLabel = type === 'mc' ? tr('deck.opciones_una_por_linea_marca_las') : type === 'match' ? tr('deck.pares_uno_por_linea') : tr('deck.elementos_uno_por_linea') + (type === 'order' || type === 'olist' ? tr('deck.en_el_orden_correcto') : '');
  return (
    <form class="stack" onSubmit={async (e) => {
      e.preventDefault();
      if (parsed?.errors.length) return;
      await props.onAdd(block);
      setFront(''); setBack(''); setLines(''); setRects([]);
      ta.current?.focus();
    }}>
      <div style={{ overflowX: 'auto' }}><Segmented label={tr('deck.tipo_de_tarjeta')} value={type} onChange={setType} options={TYPES()} /></div>
      {type === 'io' ? (
        <>
          <label class="btn" style={{ justifySelf: 'start' }}><ImagePlus size={18} />{' '}{tr('deck.elegir_imagen')}<input type="file" accept="image/*" hidden onChange={(e) => void pickImage((e.target as HTMLInputElement).files?.[0])} /></label>
          {imgUrl && <OcclusionEditor url={imgUrl} rects={rects} onChange={setRects} />}
          <p class="foot">{tr('deck.cada_zona_es_una_tarjeta_ocultar')}</p>
        </>
      ) : (
        <>
          <label class="field">{type === 'cloze' ? tr('deck.texto_selecciona_una_palabra_y_toca') : type === 'list' || type === 'olist' || type === 'order' || type === 'match' ? tr('calendar.titulo') : tr('deck.pregunta')}
            <textarea ref={ta} class="input" rows={type === 'cloze' ? 4 : 2} value={front} onInput={(e) => setFront((e.target as HTMLTextAreaElement).value)} required />
          </label>
          {type === 'cloze' && <button type="button" class="btn small" style={{ justifySelf: 'start' }} onClick={makeCloze}>{tr('deck.hacer_hueco_p', { p: '{{c}}' })}</button>}
          {['basic', 'reverse', 'type', 'mc'].includes(type) && (
            <label class="field">{type === 'mc' ? tr('deck.explicacion_opcional') : tr('deck.respuesta')}<textarea class="input" rows={2} value={back} onInput={(e) => setBack((e.target as HTMLTextAreaElement).value)} required={type !== 'mc'} /></label>
          )}
          {['list', 'olist', 'order', 'mc', 'match'].includes(type) && (
            <label class="field">{listLabel}<textarea class="input" rows={5} value={lines} onInput={(e) => setLines((e.target as HTMLTextAreaElement).value)} required /></label>
          )}
        </>
      )}
      {parsed && (front || lines || image) && <NotePreview note={parsed} />}
      <button class="btn primary" type="submit" disabled={!!parsed?.errors.length}><Plus size={18} />{' '}{tr('app.anadir_tarjeta')}</button>
    </form>
  );
}

export function AddCardSheet(props: { deckPath: string | null; onClose: () => void }) {
  const app = useApp();
  const decks = app.col?.decks ?? [];
  const [picked, setDeck] = useState<string | null>(props.deckPath);
  const deck = picked ?? decks[0]?.path ?? ''; // la colección puede cargar después de abrir la hoja
  const [added, setAdded] = useState(0);
  return (
    <Sheet title={tr('app.anadir_tarjeta')} onClose={() => (added && app.changed(), props.onClose())} wide>
      {decks.length === 0 ? <p>{tr('deck.primero_crea_un_mazo_en_mazos')}</p> : (
        <div class="stack">
          <label class="field">{tr('deck.mazo')}<select value={deck} onChange={(e) => setDeck((e.target as HTMLSelectElement).value)}>
              {decks.map((d) => <option value={d.path}>{d.full}</option>)}
            </select>
          </label>
          <CardForm onAdd={async (b) => { await appendCard(app.vault, deck, b, app.col); setAdded((n) => n + 1); app.toast(tr('deck.tarjeta_anadida')); }} />
          {added > 0 && <p class="foot">{tr('deck.added_anadidas_en_esta_sesion', { added: added })}</p>}
        </div>
      )}
    </Sheet>
  );
}

/** Editor del archivo del mazo: Markdown a la izquierda, tarjetas renderizadas a la derecha. */
export function DeckEditor(props: { path: string; onGear?: () => void }) {
  const app = useApp();
  // el mismo modelo que las notas (NoteStore): appendCard, ensureIds o mover desde otro panel se ven aquí
  const [text, setText] = useState<string | null>(() => noteStore.peek(props.path));
  const [mode, setMode] = useState<'visual' | 'md'>('visual');
  const [csv, setCsv] = useState(false);
  const [pick, setPick] = useState<Set<string> | null>(null);
  const [moving, setMoving] = useState(false);
  const dirty = useRef(false);
  const saver = { flush: () => noteStore.flush(props.path) };
  useEffect(() => {
    let alive = true;
    const un = noteStore.subscribe(app.vault, props.path, (t) => alive && setText(t));
    void noteStore.load(app.vault, props.path).then((t) => alive && setText(t));
    return () => {
      alive = false;
      void saver.flush().then(() => dirty.current && app.changed());
      un();
    };
  }, [props.path]);
  useEffect(() => { void noteStore.refresh(app.vault, props.path); }, [app.version, app.notesVersion]);
  if (text === null) return <p class="t2">{tr('deck.cargando')}</p>;
  const parsed = parseDeck(text);
  const name = typeof parsed.data.deck === 'string' ? parsed.data.deck : props.path.split('/').pop()!.replace(/\.md$/, '');
  const onAdd = async (block: string) => {
    await appendCard(app.vault, props.path, block, app.col);
    dirty.current = true;
    app.toast(tr('deck.tarjeta_anadida'));
  };
  return (
    <>
      <PageTitle title={name} sub={tr('deck.path_n_notas_n2_tarjetas', { path: props.path, n: parsed.notes.length, n2: parsed.notes.flatMap(cardsOf).length })}>
        <Segmented label={tr('deck.modo')} value={mode} onChange={setMode} options={[['visual', tr('deck.visual')], ['md', tr('deck.ver_markdown')]]} />
        <DeckEvents path={props.path} />
        <AskButton ctx={{ kind: 'mazo', ref: props.path }} />
        <a class="btn primary" href={href('estudiar', ...props.path.split('/'))}><BookOpen size={18} />{' '}{tr('today.estudiar')}</a>
        <button type="button" class="btn" onClick={() => setCsv(true)}><FileSpreadsheet size={18} /> CSV</button>
        <button type="button" class="btn" onClick={async () => { await saver.flush(); if (isNexusContent(text)) return app.toast(NEXUS_BLOCKED_MSG); const r = await deliver(new File([text], props.path.split('/').pop()!, { type: 'text/markdown' })); if (r !== 'cancelled') app.toast(tr('deck.mazo_exportado')); }}><Share size={18} />{' '}{tr('deck.exportar')}</button>
        <button type="button" class="btn icon" aria-label={tr('deck.volver_a_mazos')} onClick={() => (props.onGear ? props.onGear() : go('mazos'))}><Settings2 size={18} /></button>
      </PageTitle>
      <div class="editor" data-origen={isNexusContent(text) ? 'nexus' : 'propio'}>
        {mode === 'md' ? (
          <section class="glass strong panel">
            <textarea class="input code" value={text} spellcheck={false} aria-label={tr('deck.markdown_del_mazo')} onInput={(e) => { const t = (e.target as HTMLTextAreaElement).value; setText(t); dirty.current = true; noteStore.set(app.vault, props.path, t); }} />
            <p class="foot">{tr('deck.se_guarda_solo_los_ids_xxxx')}</p>
          </section>
        ) : (
          <section class="glass strong panel"><h2 style={{ fontSize: 'var(--t-3)', marginBottom: '10px' }}>{tr('deck.nueva_tarjeta')}</h2><CardForm onAdd={onAdd} /></section>
        )}
        <section class="glass strong panel stack-s" aria-label={tr('deck.vista_previa')}>
          {parsed.errors.map((e) => <div class="err">⚠ {e}</div>)}
          {parsed.notes.length === 0 && <p class="t2">{tr('deck.sin_tarjetas_todavia')}</p>}
          {parsed.notes.length > 0 && (
            <div class="row wrap">
              {pick ? (
                <>
                  <button type="button" class="btn small" onClick={() => setPick(null)}>{tr('settings.cancelar')}</button>
                  <button type="button" class="btn small primary" disabled={!pick.size} onClick={async () => { await saver.flush(); if (dirty.current) app.changed(); setMoving(true); }}><FolderOutput size={14} />{' '}{tr('move.mover_a_mazo_n', { n: pick.size })}</button>
                </>
              ) : <button type="button" class="btn small" onClick={() => setPick(new Set())}><ListChecks size={14} />{' '}{tr('decks.seleccionar')}</button>}
            </div>
          )}
          {parsed.notes.map((n) => pick && n.id ? (
            <label class="pick-note"><input type="checkbox" class="pick" checked={pick.has(n.id)} aria-label={tr('move.seleccionar_tarjeta', { id: n.id })} onChange={() => setPick((s) => { const x = new Set(s); x.has(n.id) ? x.delete(n.id) : x.add(n.id); return x; })} /><NotePreview note={n} /></label>
          ) : <NotePreview note={n} />)}
        </section>
        {moving && pick && app.col && <MoveCardsSheet cids={[...pick]} onClose={() => setMoving(false)} onDone={async () => { setPick(null); await noteStore.refresh(app.vault, props.path); }} />}
      </div>
      {csv && <CsvImport onClose={() => setCsv(false)} onAdd={async (blocks) => { for (const b of blocks) await appendCard(app.vault, props.path, b, app.col); dirty.current = true; app.toast(tr('deck.n_tarjetas_importadas', { n: blocks.length })); }} />}
    </>
  );
}

/** Importar CSV/TSV con asistente de mapeo y vista previa renderizada con errores marcados. */
const CSV_MAX = 5 * 1024 * 1024;
function CsvImport(props: { onClose: () => void; onAdd: (blocks: string[]) => Promise<void> }) {
  const app = useApp();
  const [rows, setRows] = useState<string[][] | null>(null);
  const [m, setM] = useState(guessMapping([]));
  const cols = rows?.[0]?.map((h, i) => [i, m.header ? h : tr('deck.columna_p', { p: i + 1 })] as const) ?? [];
  const blocks = rows ? rowsToBlocks(rows, m) : [];
  const sel = (k: 'front' | 'back' | 'type' | 'tags' | 'image', label: string, optional = false) => (
    <label class="field">{label}
      <select value={m[k]} onChange={(e) => setM({ ...m, [k]: Number((e.target as HTMLSelectElement).value) })}>
        {optional && <option value={-1}>—</option>}
        {cols.map(([i, h]) => <option value={i}>{h}</option>)}
      </select>
    </label>
  );
  return (
    <Sheet title={tr('deck.importar_csv_tsv')} onClose={props.onClose} wide>
      <div class="stack">
        <input type="file" accept=".csv,.tsv,.txt,text/csv" onChange={async (e) => {
          const inp = e.target as HTMLInputElement;
          const f = inp.files?.[0];
          inp.value = '';
          if (!f) return;
          if (f.size > CSV_MAX) return app.toast(tr('deck.csv_muy_grande', { mb: 5 }));
          // UTF-8 estricto; si no lo es (CSV de Excel en Latin-1) se lee como windows-1252 en vez de sembrar U+FFFD
          const bytes = new Uint8Array(await f.arrayBuffer());
          let text: string;
          try { text = decodeText(bytes, true); } catch { text = new TextDecoder('windows-1252').decode(bytes); }
          const bad: { unterminated?: number } = {};
          const r = parseCSV(text, bad);
          if (bad.unterminated) return app.toast(tr('deck.csv_comilla_sin_cerrar', { n: bad.unterminated }));
          setRows(r);
          setM(guessMapping(r));
        }} />
        {rows && (
          <>
            <div class="row wrap">{sel('front', tr('deck.pregunta'))}{sel('back', tr('deck.respuesta'), true)}{sel('type', tr('deck.tipo'), true)}{sel('tags', tr('deck.etiquetas'), true)}{sel('image', tr('deck.imagen'), true)}
              <label class="row"><input type="checkbox" checked={m.header} onChange={(e) => setM({ ...m, header: (e.target as HTMLInputElement).checked })} />{' '}{tr('deck.primera_fila_es_encabezado')}</label>
            </div>
            <p>{tr('deck.n_filas_n2_con_errores_se', { n: blocks.length, n2: blocks.filter((b) => b.error).length })}</p>
            <div class="stack-s" style={{ maxHeight: '45dvh', overflow: 'auto' }}>
              {blocks.slice(0, 200).map((b) => { const n = parseDeck(b.block + ' ^vista').notes[0]; return b.error || !n ? <div class="err">⚠ {b.error ?? tr('deck.fila_no_valida')}: {b.block.slice(0, 80)}</div> : <NotePreview note={n} />; })}
            </div>
            <button type="button" class="btn primary" onClick={async () => { await props.onAdd(blocks.filter((b) => !b.error).map((b) => b.block)); props.onClose(); }}>{tr('deck.importar_n_tarjetas', { n: blocks.filter((b) => !b.error).length })}</button>
          </>
        )}
      </div>
    </Sheet>
  );
}
