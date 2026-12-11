import { errMsg, locale, t as tr, tn } from '../i18n';
import { Bookmark, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, FileUp, Flag, Play, Repeat, Sparkles } from 'lucide-preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import { ExamEditor } from './examedit';
import { Pencil, Plus, RotateCcw, Trash2 } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { listBankTrash, purgeBank, restoreBank, trashBank, type BankTrashEntry } from '../sim/banktrash';
import { ATTEMPTS, deleteAttempt, restoreAttempt } from '../data/extra';
import { appendCard, safeName } from '../data/ops';
import { extractText } from '../io/extract';
import { type Bank, byTopic, finalize, isCorrect, parseBankCSV, parseBankJSON, parseBankMarkdown, parseText, pastResult, pastResults, type Question, score, serializeBank, simConfig, clampMinutes, MAX_MINUTES, summarize } from '../sim/parse';
import { go, useApp, useAsync } from '../state';
import { Bar, Empty, PageTitle, Segmented, Sheet } from '../ui/kit';
import { extname } from '../vault/paths';
import { appendLines, readTextOr, walk } from '../vault/util';
import { shuffle } from './cardview';
import { useKeyScope } from '../ui/keys';
import { MAX_OPTIONS } from '../sim/draft';
import { dueFailed, EXAM_KINDS, type ExamKind, pickExam } from '../sim/pick';
import { loadPending } from '../sim/review';
import { CURRENT, discardPaused, listPaused, pauseCurrent, resumePaused, type Run } from '../sim/paused';
import { AiSheet, ComparePanel, DistractorPanel, ReviewSheet } from './simextra';
import { isNexusContent, isNexusPath, NEXUS_BLOCKED_MSG } from '../lib/guard';
import { type Origen } from '../lib/frontmatter';
import { tieneSello } from '../lib/seal';

function isNexusQuestion(q: Question): boolean {
  return isNexusContent(q) || tieneSello(q.topic) || q.options.some((o) => tieneSello(o.text));
}

function isNexusBank(b: Bank, raw?: string): boolean {
  return b.origen === 'nexus' || (raw ? (isNexusContent(raw) || tieneSello(raw)) : false) || isNexusContent(b) || b.questions.some(isNexusQuestion);
}

async function isBankPathNexus(vault: ReturnType<typeof useApp>['vault'], path: string): Promise<boolean> {
  if (!path) return false;
  if (await isNexusPath(vault, path)) return true;
  const raw = await readTextOr(vault, path, '');
  if (!raw) return false;
  return isNexusBank(parseBankMarkdown(raw, path), raw);
}

export interface Attempt {
  id: string;
  title: string;
  banks: string[];
  mode: 'sim' | 'practice' | 'errors';
  /** tipo de selección (opcional: intentos antiguos no lo tienen) */
  kind?: ExamKind;
  /** examen real: sin pistas ni comprobar, tiempo obligatorio, sin pausa */
  real?: boolean;
  qs: { bank: string; q: Question; order: string[] }[];
  answers: Record<string, string[]>;
  checked: string[];
  marked: string[];
  startedAt: number;
  endAt: number | null;
  finishedAt?: number;
  elapsedMs?: number;
  perQ: Record<string, number>;
  cur: number;
  penalty: number;
  pass: number;
}

async function loadBanks(vault: ReturnType<typeof useApp>['vault']): Promise<{ path: string; bank: Bank }[]> {
  const out = [];
  for (const f of await walk(vault, 'exams-bank')) {
    if (!f.path.endsWith('.md')) continue;
    const text = await readTextOr(vault, f.path, '');
    if (text.trim()) {
      const bank = parseBankMarkdown(text, f.name.replace(/\.md$/, ''));
      if (isNexusContent(text) || tieneSello(text)) bank.origen = 'nexus';
      out.push({ path: f.path, bank }); // vacío (lo dejó «Deshacer»): no es un banco
    }
  }
  return out;
}

export async function loadAttempts(vault: ReturnType<typeof useApp>['vault']): Promise<Attempt[]> {
  const out: Attempt[] = [];
  for (const l of (await readTextOr(vault, ATTEMPTS, '')).split('\n')) {
    try {
      if (l.trim()) out.push(JSON.parse(l) as Attempt);
    } catch {
      /* línea dañada */
    }
  }
  return out;
}

/**
 * Navegación de Simulacros. En su pestaña cambia el hash; dentro de un panel del lienzo
 * (E14) cambia una ruta local: es la misma pantalla, no una copia.
 */
const SimNav = createContext<((...parts: string[]) => void) | null>(null);
function useSimGo() {
  const nav = useContext(SimNav);
  return nav ?? ((...parts: string[]) => go('simulacros', ...parts));
}

/** Simulacros dentro de un panel: ruta local y enlaces #/simulacros/… interceptados. */
export function SimEmbed() {
  const [route, setRoute] = useState<string[]>([]);
  const nav = (...parts: string[]) => setRoute(parts.filter(Boolean));
  return (
    <SimNav.Provider value={nav}>
      <div class="sim-embed" onClickCapture={(e) => {
        const a = (e.target as HTMLElement).closest('a');
        const h = a?.getAttribute('href') ?? '';
        if (h.startsWith('#/simulacros')) (e.preventDefault(), nav(...h.replace(/^#\/simulacros\/?/, '').split('/').map(decodeURIComponent)));
      }}>
        <Simulacros route={route} />
      </div>
    </SimNav.Provider>
  );
}

export function Simulacros(props: { route: string[] }) {
  const [sub, arg] = props.route;
  const simGo = useSimGo();
  if (sub === 'nuevo') return <ExamEditor path={null} onDone={() => simGo()} />;
  if (sub === 'editar' && arg) return <ExamEditor path={props.route.slice(1).join('/')} onDone={() => simGo()} />;
  if (sub === 'importar') return <ImportBank />;
  if (sub === 'hacer') return <Runner />;
  if (sub === 'resultado' && arg) return <Results id={arg} />;
  return <SimHome />;
}

/** Confirmación pequeña (hoja por overlay) con Cancelar / acción. */
function ConfirmSheet(p: { title: string; body: ComponentChildren; ok: string; onOk: () => void; onClose: () => void; noTrash?: boolean }) {
  return (
    <Sheet title={p.title} onClose={p.onClose}>
      <div class="stack">
        {typeof p.body === 'string' ? <p>{p.body}</p> : p.body}
        <div class="row wrap" style={{ justifyContent: 'flex-end' }}>
          <button type="button" class="btn" onClick={p.onClose}>{tr('settings.cancelar')}</button>
          <button type="button" class="btn danger" onClick={p.onOk}>{!p.noTrash && <><Trash2 size={16} />{' '}</>}{p.ok}</button>
        </div>
      </div>
    </Sheet>
  );
}

/** Lee el intento en curso; un archivo dañado cuenta como «no hay». */
function parseCurrent(text: string): Attempt | null {
  try {
    return JSON.parse(text || 'null') as Attempt | null;
  } catch {
    return null;
  }
}

/** Antes de empezar un intento nuevo: el que esté a medias NO se pierde, pasa a «en espera» (una píldora más para continuarlo). */
function useReplaceGuard() {
  const app = useApp();
  const guard = async (fn: () => Promise<void>) => {
    const paused = await pauseCurrent(app.vault);
    if (paused) app.toast(tr('simulacros.en_espera_aviso', { title: paused.title }));
    await fn();
  };
  return { guard, sheet: null };
}

/** Un simulacro a medias: el aviso de siempre (Continuar / Descartar), uno por cada uno; el activo enlaza a hacerlo y los demás lo reactivan. */
function RunBanner(p: { run: Run; href?: string; onGo?: () => void; onDiscard: () => void }) {
  const done = Object.keys(p.run.answers ?? {}).length, total = p.run.qs?.length ?? 0;
  const when = p.run.startedAt ? new Date(p.run.startedAt).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; // con el mismo banco los avisos se llamarían igual: la hora los distingue
  const label = tr('simulacros.continuar_name', { name: p.run.title });
  return (
    <div class="banner glass"><Flag size={18} /><span class="k"><b data-user-content>{p.run.title}</b>{' '}{tr('simulacros.banner_detalle', { when, done, total })}</span>
      {p.href ? <a class="btn small primary" href={p.href} aria-label={label}>{tr('simulacros.continuar_simulacro')}</a> : <button type="button" class="btn small primary" aria-label={label} onClick={p.onGo}>{tr('simulacros.continuar_simulacro')}</button>}
      <button type="button" class="btn small" aria-label={tr('simulacros.descartar_name', { name: p.run.title })} onClick={p.onDiscard}>{tr('simulacros.descartar')}</button></div>
  );
}

/**
 * Borrar un intento terminado (lista y resultados): confirma, quita su línea del `.jsonl` por
 * SafeVault y ofrece «Deshacer» en el aviso (vuelve a ponerla en su sitio, idéntica).
 */
function useDeleteAttempt(after?: () => void) {
  const app = useApp();
  const [ask, setAsk] = useState<string | null>(null);
  const run = async (id: string) => {
    setAsk(null);
    const r = await deleteAttempt(app.vault, id);
    if (!r) return;
    app.changed(); // historial, estadísticas, mapa de adherencia y calendario vuelven a leer el archivo
    after?.();
    app.toast(tr('simulacros.intento_borrado'), { label: tr('move.deshacer'), run: async () => { await restoreAttempt(app.vault, r); app.changed(); } });
  };
  const sheet = ask && <ConfirmSheet title={tr('simulacros.borrar_intento')} body={tr('simulacros.confirm_borrar_intento')} ok={tr('simulacros.borrar')} onOk={() => void run(ask)} onClose={() => setAsk(null)} />;
  return { ask: setAsk, sheet };
}

/**
 * Borrar un banco (mismo patrón que los intentos: confirmación y «Deshacer»): el archivo va a la
 * papelera de bancos. Los intentos que lo usaron guardan copia de sus preguntas y no se tocan.
 */
type BankRef = { path: string; bank: Bank };
function useDeleteBank(attempts: Attempt[]) {
  const app = useApp();
  const [ask, setAsk] = useState<BankRef | null>(null);
  const run = async (b: BankRef) => {
    setAsk(null);
    const e = await trashBank(app.vault, { path: b.path, name: b.bank.name, questions: b.bank.questions.length });
    app.changed();
    app.toast(tr('simulacros.banco_borrado'), { label: tr('move.deshacer'), run: async () => { await restoreBank(app.vault, e); app.changed(); } });
  };
  const uses = ask ? attempts.filter((a) => a.finishedAt && a.banks.includes(ask.path)).length : 0;
  const sheet = ask && (
    <ConfirmSheet title={tr('simulacros.borrar_banco')} ok={tr('simulacros.mover_a_papelera')} onOk={() => void run(ask)} onClose={() => setAsk(null)}
      body={<>
        <p>{tn('simulacros.confirm_borrar_banco', ask.bank.questions.length, { name: ask.bank.name })}</p>
        {uses > 0 && <p class="foot">{tn('simulacros.banco_intentos', uses)}</p>}
      </>} />
  );
  return { ask: setAsk, sheet };
}

/** Papelera de bancos, plegada al final de Simulacros; solo aparece si tiene algo. */
function BankTrash() {
  const app = useApp();
  const { data: items } = useAsync(() => listBankTrash(app.vault), [app.version, app.notesVersion]);
  const [open, setOpen] = useState(false);
  const [purge, setPurge] = useState<BankTrashEntry | null>(null);
  if (!items?.length) return null;
  const days = app.settings.deckTrashDays;
  return (
    <section class="glass panel stack-s bank-trash">
      <button type="button" class="btn ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}{' '}{tr('simulacros.papelera_bancos', { n: items.length })}</button>
      {open && <>
        {items.map((e) => (
          <div class="kv bank-row">
            <span class="k"><b data-user-content>{e.name}</b> · {tn('plural.questions', e.questions)} · {new Date(e.deletedAt).toLocaleDateString(locale())}</span>
            <span class="row">
              <button type="button" class="btn small" onClick={async () => { const to = await restoreBank(app.vault, e); app.changed(); if (to) app.toast(tr('simulacros.banco_restaurado', { name: to.split('/').pop()! })); }}><RotateCcw size={14} />{' '}{tr('decks.restaurar')}</button>
              <button type="button" class="btn small danger" onClick={() => setPurge(e)}><Trash2 size={14} />{' '}{tr('simulacros.eliminar_banco')}</button>
            </span>
          </div>
        ))}
        {days > 0 && <p class="foot">{tr('simulacros.papelera_bancos_nota', { days })}</p>}
      </>}
      {purge && <ConfirmSheet title={tr('simulacros.eliminar_banco')} body={tr('simulacros.confirm_eliminar_banco', { name: purge.name })} ok={tr('simulacros.eliminar_banco')} onOk={async () => { const e = purge; setPurge(null); await purgeBank(app.vault, e); app.changed(); }} onClose={() => setPurge(null)} />}
    </section>
  );
}

/** Preguntas pendientes de revisión por banco (archivos `.app/exam-pending/`). */
async function pendingCounts(vault: ReturnType<typeof useApp>['vault']): Promise<Record<string, number>> {
  const files = (await walk(vault, 'exams-bank')).filter((b) => b.path.endsWith('.md'));
  return Object.fromEntries(await Promise.all(files.map(async (b) => [b.path, (await loadPending(vault, b.path)).length] as const)));
}

function SimHome() {
  const simGo = useSimGo();
  const app = useApp();
  const { data } = useAsync(async () => {
    const current = parseCurrent(await readTextOr(app.vault, CURRENT, 'null'));
    return { banks: await loadBanks(app.vault), attempts: await loadAttempts(app.vault), current, paused: await listPaused(app.vault, current?.id), pending: await pendingCounts(app.vault) };
  }, [app.version, app.notesVersion]);
  const [create, setCreate] = useState(false);
  const [all, setAll] = useState(false);
  const [discard, setDiscard] = useState<string | null>(null); // 'current' o la ruta de uno en espera
  const resume = async (path: string) => {
    try {
      if (await resumePaused(app.vault, path)) { app.changed(); simGo('hacer'); } else app.toast(tr('simulacros.espera_ilegible'));
    } catch (e) { app.toast(errMsg(e)); }
  };
  const del = useDeleteAttempt();
  const delBank = useDeleteBank(data?.attempts ?? []);
  const [ai, setAi] = useState<BankRef | null>(null);
  const [rev, setRev] = useState<BankRef | null>(null);
  const due = data ? dueFailed(data.banks.flatMap((b) => b.bank.questions.filter((q) => !q.problems.length).map((q) => ({ bank: b.path, q }))), data.attempts, Date.now()) : [];
  const rg = useReplaceGuard();
  // un clic: simulacro con todas las preguntas válidas del banco, con su tiempo, orden aleatorio y aprobado al 60 %
  const startBank = (b: { path: string; bank: Bank }) => rg.guard(async () => {
    const seed = String(Date.now());
    const pool = b.bank.questions.filter((q) => !q.problems.length).map((q) => ({ bank: b.path, q }));
    const cfg = simConfig({ n: pool.length, minutes: b.bank.minutes ?? 60, penalty: 0, pass: 60 }, pool.length);
    const at: Attempt = {
      id: Date.now().toString(36), title: b.bank.name, banks: [b.path], mode: 'sim', kind: 'normal',
      qs: (b.bank.shuffle ? shuffle(pool, seed) : pool).slice(0, cfg.n).map((x) => ({ ...x, order: b.bank.shuffle ? shuffle(x.q.options.map((o) => o.key), seed + x.q.id) : x.q.options.map((o) => o.key) })),
      answers: {}, checked: [], marked: [], startedAt: Date.now(), endAt: Date.now() + cfg.minutes * 60_000, perQ: {}, cur: 0, penalty: cfg.penalty, pass: cfg.pass / 100,
    };
    await app.vault.write(CURRENT, JSON.stringify(at));
    simGo('hacer');
  });
  const repeatDue = () => rg.guard(async () => {
    const seed = String(Date.now());
    const at: Attempt = { id: Date.now().toString(36), title: tr('examen2.falladas_titulo'), banks: [...new Set(due.map((x) => x.bank))], mode: 'errors', kind: 'normal', qs: due.map((x) => ({ ...x, order: shuffle(x.q.options.map((o) => o.key), seed + x.q.id) })), answers: {}, checked: [], marked: [], startedAt: Date.now(), endAt: null, perQ: {}, cur: 0, penalty: 0, pass: 0.6 };
    await app.vault.write(CURRENT, JSON.stringify(at));
    simGo('hacer');
  });
  return (
    <>
      {rg.sheet}
      <PageTitle title={tr('calendar.simulacros')} sub={tr('simulacros.examenes_de_practica_con_cronometro_no')}>
        <a class="btn" href="#/simulacros/nuevo"><Plus size={18} />{' '}{tr('examedit.nuevo_examen')}</a>
        <a class="btn" href="#/simulacros/importar"><FileUp size={18} />{' '}{tr('simulacros.importar_examen')}</a>
        <button type="button" class="btn" disabled={!due.length} onClick={repeatDue}><Repeat size={18} />{' '}{tr('examen2.falladas_auto', { n: due.length })}</button>
        <button type="button" class="btn primary" disabled={!data?.banks.length} onClick={() => setCreate(true)}><Play size={18} />{' '}{tr('palette.crear_simulacro')}</button>
      </PageTitle>
      {data && ((data.current && !data.current.finishedAt) || data.paused.length > 0) && (
        <div role="group" aria-label={tr('simulacros.a_medias')}>
          {data.current && !data.current.finishedAt && <RunBanner run={data.current} href="#/simulacros/hacer" onDiscard={() => setDiscard('current')} />}
          {data.paused.map((x) => <RunBanner key={x.path} run={x.run} onGo={() => void resume(x.path)} onDiscard={() => setDiscard(x.path)} />)}
        </div>
      )}
      {!data ? <p class="t2">{tr('deck.cargando')}</p> : data.banks.length === 0 ? (
        <Empty icon={<ClipboardCheck size={44} />} title={tr('simulacros.sin_bancos_de_preguntas')} action={<a class="btn primary" href="#/simulacros/importar">{tr('simulacros.importar_examen')}</a>}>{tr('simulacros.importa_un_archivo_markdown_csv_json')}</Empty>
      ) : (
        <div class="grid sim-cols">
          <section class="glass panel">
            <h2 style={{ fontSize: 'var(--t-3)', marginBottom: '8px' }}>{tr('simulacros.bancos')}</h2>
            {data.banks.map((b) => {
              const ok = b.bank.questions.filter((q) => !q.problems.length).length;
              return (
                <div class="kv bank-row">
                  <span class="k" data-user-content>{b.bank.name}</span>
                  <span class="v">{tr('examedit.n_listas', { n: ok })}{b.bank.questions.length - ok ? tr('simulacros.p_borrador', { p: b.bank.questions.length - ok }) : ''}</span>
                  {(data.pending[b.path] ?? 0) > 0 && <button type="button" class="btn small" onClick={() => setRev(b)}>{tr('examen2.ia_pendientes', { n: data.pending[b.path] })}</button>}
                  {ok > 0 && <button type="button" class="btn icon" aria-label={tr('simulacros.hacer_ahora_x', { name: b.bank.name })} onClick={() => startBank(b)}><Play size={16} /></button>}
                  <button type="button" class="btn icon ghost" aria-label={tr('examen2.ia_btn') + ': ' + b.bank.name} onClick={() => setAi(b)}><Sparkles size={16} /></button>
                  <a class="btn icon ghost" href={`#/simulacros/editar/${b.path.split('/').map(encodeURIComponent).join('/')}`} aria-label={tr('examedit.editar_x', { name: b.bank.name })}><Pencil size={16} /></a>
                  <button type="button" class="btn icon ghost" aria-label={tr('simulacros.borrar_banco_x', { name: b.bank.name })} onClick={() => delBank.ask(b)}><Trash2 size={16} /></button>
                </div>
              );
            })}
          </section>
          <section class="glass panel">
            <h2 style={{ fontSize: 'var(--t-3)', marginBottom: '8px' }}>{tr('simulacros.intentos')}</h2>
            {data.attempts.length ? (all ? data.attempts : data.attempts.slice(-12)).slice().reverse().map((a) => {
              const sc = score(a.qs.map((x) => x.q), a.answers, a.penalty, a.pass);
              // el botón va fuera del enlace (no se anida un botón dentro de <a>)
              return (
                <div class="kv attempt-row">
                  <a href={`#/simulacros/resultado/${a.id}`} style={{ textDecoration: 'none', color: 'inherit', display: 'flex', flex: '1', minWidth: '0', justifyContent: 'space-between', gap: '12px', alignItems: 'center' }}><span class="k">{a.title} · {new Date(a.startedAt).toLocaleDateString(locale())}</span><span class="v">{Math.round(sc.pct * 100)} % {sc.passed ? '✓' : ''}</span></a>
                  <button type="button" class="btn icon ghost" aria-label={tr('simulacros.borrar_intento')} onClick={() => del.ask(a.id)}><Trash2 size={18} /></button>
                </div>
              );
            }) : <p class="t2">{tr('simulacros.aun_no_hay_intentos')}</p>}
            {data.attempts.length > 12 && <button type="button" class="btn small ghost" onClick={() => setAll(!all)}>{all ? tr('simulacros.ver_recientes') : tr('simulacros.ver_todos', { n: data.attempts.length })}</button>}
          </section>
        </div>
      )}
      {ai && data && <AiSheet b={ai} attempts={data.attempts} onClose={() => setAi(null)} />}
      {rev && <ReviewSheet b={rev} onClose={() => setRev(null)} />}
      {create && data && <CreateSim banks={data.banks} attempts={data.attempts} onClose={() => setCreate(false)} />}
      <BankTrash />
      {del.sheet}
      {delBank.sheet}
      {discard && <ConfirmSheet title={tr('simulacros.descartar_simulacro')} body={tr('simulacros.confirm_descartar')} ok={tr('simulacros.descartar')} onOk={async () => { const d = discard; setDiscard(null); try { if (d === 'current') await app.vault.remove(CURRENT); else await discardPaused(app.vault, d); app.changed(); } catch (e) { app.toast(errMsg(e)); } }} onClose={() => setDiscard(null)} />}
    </>
  );
}

function CreateSim(props: { banks: { path: string; bank: Bank }[]; attempts: Attempt[]; onClose: () => void }) {
  const simGo = useSimGo();
  const app = useApp();
  const [sel, setSel] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const shown = props.banks.filter((b) => !q.trim() || b.bank.name.toLowerCase().includes(q.trim().toLowerCase()));
  const pool = props.banks.filter((b) => sel.includes(b.path)).flatMap((b) => b.bank.questions.filter((q) => !q.problems.length).map((q) => ({ bank: b.path, q })));
  const topics = [...new Set(pool.map((x) => x.q.topic || tr('simulacros.sin_tema')))].sort();
  const [tsel, setTsel] = useState<string[] | null>(null);
  const [n, setN] = useState(Math.min(40, pool.length || 40));
  const [minutes, setMinutes] = useState(props.banks[0]?.bank.minutes ?? 60);
  const [filter, setFilter] = useState<'all' | 'failed' | 'unseen'>('all');
  const [mode, setMode] = useState<Attempt['mode']>('sim');
  const [kind, setKind] = useState<ExamKind>('normal');
  const real = kind === 'real'; // examen real: siempre con tiempo
  const kinds: [ExamKind, string][] = EXAM_KINDS.map((k) => [k, tr(`examen2.tipo_${k}` as 'examen2.tipo_normal')]);
  const [shuf, setShuf] = useState(true);
  const [penalty, setPenalty] = useState(0);
  const [pass, setPass] = useState(60);
  const seen = pastResults(props.attempts);
  let chosen = pool.filter((x) => !tsel || tsel.includes(x.q.topic || tr('simulacros.sin_tema')));
  if (filter === 'failed') chosen = chosen.filter((x) => pastResult(seen, x.q) === true);
  if (filter === 'unseen') chosen = chosen.filter((x) => pastResult(seen, x.q) === undefined);
  const cfg = simConfig({ n, minutes, penalty, pass }, chosen.length);
  const rg = useReplaceGuard();
  const start = () => rg.guard(async () => {
    const { n, minutes, penalty, pass } = cfg; // valores acotados (un campo vacío o negativo no llega al intento)
    const seed = String(Date.now());
    const picked = kind === 'normal' ? (shuf ? shuffle(chosen, seed) : chosen).slice(0, n) : pickExam(kind, chosen, n, props.attempts, seed);
    const m: Attempt['mode'] = real ? 'sim' : mode;
    const at: Attempt = {
      id: Date.now().toString(36), title: props.banks.filter((b) => sel.includes(b.path)).map((b) => b.bank.name).join(' + '), banks: sel.filter((p) => props.banks.some((b) => b.path === p)), mode: m, kind, ...(real ? { real: true } : {}),
      qs: picked.map((x) => ({ ...x, order: shuf ? shuffle(x.q.options.map((o) => o.key), seed + x.q.id) : x.q.options.map((o) => o.key) })),
      answers: {}, checked: [], marked: [], startedAt: Date.now(), endAt: m === 'sim' ? Date.now() + minutes * 60_000 : null, perQ: {}, cur: 0, penalty, pass: pass / 100,
    };
    await app.vault.write(CURRENT, JSON.stringify(at));
    simGo('hacer');
  });
  return (
    <Sheet title={tr('palette.crear_simulacro')} onClose={props.onClose}>
      <div class="stack">
        {rg.sheet}
        <fieldset class="field" style={{ border: 0, padding: 0 }}><legend>{tr('simulacros.bancos')}</legend>
          <div class="row wrap">
            <input class="input" type="search" style={{ flex: '1', minWidth: '160px' }} placeholder={tr('simulacros.buscar_banco')} aria-label={tr('simulacros.buscar_banco')} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
            <button type="button" class="btn small" onClick={() => setSel([...new Set([...sel, ...shown.map((b) => b.path)])])}>{tr('simulacros.todos_bancos')}</button>
            <button type="button" class="btn small" onClick={() => setSel(sel.filter((p) => !shown.some((b) => b.path === p)))}>{tr('simulacros.ningun_banco')}</button>
          </div>
          <div class="row wrap sim-banks">{shown.map((b) => <button type="button" class={`btn small${sel.includes(b.path) ? ' primary' : ''}`} aria-pressed={sel.includes(b.path)} onClick={() => setSel(sel.includes(b.path) ? sel.filter((x) => x !== b.path) : [...sel, b.path])}>{b.bank.name}</button>)}</div>
        </fieldset>
        <fieldset class="field" style={{ border: 0, padding: 0 }}><legend>{tr('simulacros.temas')}</legend>
          <div class="row wrap">{topics.map((t) => { const on = !tsel || tsel.includes(t); return <button type="button" class={`btn small${on ? ' primary' : ''}`} aria-pressed={on} onClick={() => setTsel(on ? (tsel ?? topics).filter((x) => x !== t) : [...(tsel ?? []), t])}>{t}</button>; })}</div>
        </fieldset>
        <Segmented label={tr('simulacros.preguntas')} value={filter} onChange={setFilter} options={[['all', tr('simulacros.todas')], ['failed', tr('simulacros.solo_falladas')], ['unseen', tr('simulacros.solo_no_vistas')]]} />
        <Segmented label={tr('examen2.tipo')} value={kind} onChange={setKind} options={kinds} />
        <p class="foot">{tr(`examen2.desc_${kind}` as 'examen2.desc_normal')}</p>
        {!real && <Segmented label={tr('deck.modo')} value={mode} onChange={setMode} options={[['sim', tr('simulacros.simulacro')], ['practice', tr('simulacros.practica')], ['errors', tr('simulacros.repaso_de_errores')]]} />}
        <div class="row wrap">
          <label class="field">{tr('simulacros.numero')}<input class="input" type="number" min={1} max={chosen.length} value={Math.min(n, chosen.length)} onBlur={() => setN(cfg.n)} onInput={(e) => setN(Number((e.target as HTMLInputElement).value))} /></label>
          {(mode === 'sim' || real) && <label class="field">{tr('heatmap.minutos')}<input class="input" type="number" min={1} max={MAX_MINUTES} value={minutes} onBlur={() => setMinutes(cfg.minutes)} onInput={(e) => setMinutes(Number((e.target as HTMLInputElement).value))} /></label>}
          <label class="field">{tr('simulacros.penalizacion_por_error')}<input class="input" type="number" min={0} max={1} step={0.05} value={penalty} onBlur={() => setPenalty(cfg.penalty)} onInput={(e) => setPenalty(Number((e.target as HTMLInputElement).value))} /></label>
          <label class="field">{tr('simulacros.aprobado')}<input class="input" type="number" min={1} max={100} value={pass} onBlur={() => setPass(cfg.pass)} onInput={(e) => setPass(Number((e.target as HTMLInputElement).value))} /></label>
        </div>
        <label class="row"><input type="checkbox" checked={shuf} onChange={(e) => setShuf((e.target as HTMLInputElement).checked)} />{' '}{tr('simulacros.orden_aleatorio_de_preguntas_y_opciones')}</label>
        <button type="button" class="btn primary" disabled={!chosen.length} onClick={start}>{tr('simulacros.empezar_n', { n: chosen.length ? cfg.n : 0 })}</button>
      </div>
    </Sheet>
  );
}

function Runner() {
  const simGo = useSimGo();
  const app = useApp();
  const [at, setAt] = useState<Attempt | null>(null);
  const [now, setNow] = useState(Date.now());
  const [shownAt, setShownAt] = useState(Date.now());
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [nexusBanks, setNexusBanks] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    void readTextOr(app.vault, CURRENT, 'null').then(async (t) => {
      const c = parseCurrent(t);
      const active = c?.finishedAt ? null : c;
      if (active) {
        const paths = [...new Set([...active.banks, ...active.qs.map((x) => x.bank)].filter(Boolean))];
        const nex = new Set<string>();
        for (const p of paths) {
          if (await isBankPathNexus(app.vault, p)) nex.add(p);
        }
        setNexusBanks(nex);
      }
      setAt(active);
    }).catch(() => setAt(null));
    app.focus(true);
    return () => app.focus(false);
  }, []);
  // El reloj solo refresca la pantalla; el tiempo real es endAt − ahora.
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 1000);
    const vis = () => setNow(Date.now());
    document.addEventListener('visibilitychange', vis);
    return () => (clearInterval(iv), document.removeEventListener('visibilitychange', vis));
  }, []);
  // ref con el intento vigente: teclas rápidas seguidas no deben usar un estado viejo
  const atRef = useRef<Attempt | null>(null);
  atRef.current = atRef.current && at && atRef.current.id === at.id && (atRef.current.startedAt === at.startedAt) ? atRef.current : at;
  const finishing = useRef(false);
  const save = async (next: Attempt) => {
    if (finishing.current) return; // tras empezar `finish`, un guardado reescribiría el borrador sin `finishedAt` (intento a medias duplicado)
    atRef.current = next;
    setAt(next);
    await app.vault.write(CURRENT, JSON.stringify(next));
  };
  const finish = async (a: Attempt) => {
    if (finishing.current) return; // el tick del reloj y el botón no añaden dos veces el mismo intento
    finishing.current = true;
    const done: Attempt = { ...a, finishedAt: Date.now(), elapsedMs: Math.min(Date.now(), a.endAt ?? Date.now()) - a.startedAt };
    try {
    await appendLines(app.vault, ATTEMPTS, [JSON.stringify(done)]);
    } catch (e) {
      finishing.current = false; // si falló al añadir, se puede reintentar
      app.toast(errMsg(e));
      return;
    }
    // ya añadido: la guarda queda cerrada; un fallo al quitar el borrador se avisa una sola vez
    try { await app.vault.remove(CURRENT); } catch (e) {
      app.toast(errMsg(e));
      try { await app.vault.write(CURRENT, JSON.stringify(done)); } catch { /* el aviso ya salió */ } // con finishedAt cuenta como terminado
    }
    app.changed();
    simGo('resultado', done.id);
  };
  useEffect(() => {
    if (at && at.endAt && now >= at.endAt && !at.finishedAt) void finish(at);
  }, [now, at]);
  const q = at?.qs[at.cur];
  const keyFor = (k: number) => { const a = atRef.current; return a?.qs[a.cur]?.order[k]; };
  const choose = (key: string) => {
    const at = atRef.current;
    const q = at?.qs[at.cur];
    if (!at || !q) return;
    if (at.mode !== 'sim' && at.checked.includes(q.q.id)) return;
    const prevA = at.answers[q.q.id] ?? [];
    const multi = q.q.answer.length > 1;
    const nextA = multi ? (prevA.includes(key) ? prevA.filter((x) => x !== key) : [...prevA, key]) : [key];
    const spent = (at.perQ[q.q.id] ?? 0) + (Date.now() - shownAt);
    setShownAt(Date.now());
    void save({ ...at, answers: { ...at.answers, [q.q.id]: nextA }, perQ: { ...at.perQ, [q.q.id]: spent } });
  };
  const goTo = (i: number) => {
    const at = atRef.current;
    const q = at?.qs[at.cur];
    if (!at || i < 0 || i >= at.qs.length) return;
    setShownAt(Date.now());
    void save({ ...at, cur: i, perQ: q ? { ...at.perQ, [q.q.id]: (at.perQ[q.q.id] ?? 0) + (Date.now() - shownAt) } : at.perQ });
  };
  // A–E o 1–5 eligen, J/K o flechas navegan, M marca (configurables; también con mando)
  useKeyScope('sim', (id) => {
    const a = atRef.current;
    if (!a) return;
    const qq = a.qs[a.cur];
    const i = 'ABCDE'.indexOf(id.replace('sim.opt', ''));
    if (id.startsWith('sim.opt') && i >= 0 && keyFor(i)) choose(keyFor(i)!);
    else if (id === 'sim.next') goTo(a.cur + 1);
    else if (id === 'sim.prev') goTo(a.cur - 1);
    else if (id === 'sim.mark' && qq) void save({ ...a, marked: a.marked.includes(qq.q.id) ? a.marked.filter((x) => x !== qq.q.id) : [...a.marked, qq.q.id] });
  });
  if (!at) return <Empty icon={<ClipboardCheck size={44} />} title={tr('simulacros.no_hay_un_simulacro_en_curso')} action={<a class="btn primary" href="#/simulacros">{tr('simulacros.volver')}</a>}>{tr('simulacros.crea_uno_desde_simulacros')}</Empty>;
  if (!q) return null;
  const left = at.endAt ? Math.max(0, at.endAt - now) : null;
  const mm = left === null ? null : `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`;
  const given = at.answers[q.q.id] ?? [];
  const checked = at.mode !== 'sim' && at.checked.includes(q.q.id);
  return (
    <div class="study">
      <div class="row wrap glass" style={{ justifyContent: 'space-between', padding: '8px 12px', borderRadius: 'var(--r-panel)' }}>
        <span><b>{at.title}</b> · {at.real ? tr('examen2.real_badge') : at.mode === 'sim' ? tr('simulacros.simulacro') : at.mode === 'practice' ? tr('simulacros.practica') : tr('simulacros.repaso_de_errores')}</span>
        {mm && <span class="timer" role="timer" aria-label={tr('simulacros.tiempo_restante_mm', { mm: mm })}>{mm}</span>}
        <button type="button" class="btn" onClick={() => setConfirmEnd(true)}><Flag size={18} />{' '}{tr('simulacros.terminar')}</button>
      </div>
      <section class="glass panel"><div class="qnav" role="navigation" aria-label={tr('simulacros.preguntas')}>
        {at.qs.map((x, i) => <button type="button" class={`${at.answers[x.q.id]?.length ? 'answered' : ''}${at.marked.includes(x.q.id) ? ' marked' : ''}${i === at.cur ? ' cur' : ''}`} aria-label={tr('simulacros.pregunta_pp2p3', { p: i + 1, p2: at.answers[x.q.id]?.length ? ', respondida' : ', sin responder', p3: at.marked.includes(x.q.id) ? ', marcada' : '' })} onClick={() => goTo(i)}>{i + 1}</button>)}
      </div></section>
      <article class="study-card glass strong" data-user-content data-origen={nexusBanks.has(q.bank) || (!q.bank && at.banks.some((p) => nexusBanks.has(p))) || isNexusQuestion(q.q) ? 'nexus' : 'propio'} style={{ fontSize: '1.2rem' }}>
        {q.q.case && <div class="inset" style={{ padding: '12px 14px', borderRadius: 'var(--r-row)', fontSize: '1rem' }}><b>{tr('simulacros.caso_clinico')}</b> {q.q.case}</div>}
        <p><b>{at.cur + 1}.</b> {q.q.text}</p>
        <div class="stack-s">
          {q.order.map((key, k) => {
            const o = q.q.options.find((x) => x.key === key)!;
            const on = given.includes(key);
            const cls = checked ? (q.q.answer.includes(key) ? ' ok' : on ? ' bad' : '') : '';
            return <button type="button" class={`opt${cls}`} aria-pressed={on} onClick={() => choose(key)}><b>{'ABCDEF'[k]}</b> {o.text}</button>;
          })}
        </div>
        {q.q.answer.length > 1 && <p class="foot">{tr('simulacros.varias_respuestas_correctas')}</p>}
        {checked && (
          <div class="inset" style={{ padding: '12px', borderRadius: 'var(--r-row)' }}>
            <b>{isCorrect(q.q, given) ? tr('cardview.correcto') : tr('simulacros.correcta_p', { p: q.q.answer.map((a) => 'ABCDEF'[q.order.indexOf(a)]).join(', ') })}</b>
            {q.q.explanation && <p class="note" style={{ marginTop: '6px' }}>{q.q.explanation}</p>}
          </div>
        )}
      </article>
      <div class="grades glass" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <button type="button" class="grade" disabled={at.cur === 0} onClick={() => goTo(at.cur - 1)}><ChevronLeft size={18} />{' '}{tr('calendar.anterior')}{' '}<span class="iv">←</span></button>
        {at.mode !== 'sim' && !checked ? (
          <button type="button" class="grade inv" disabled={!given.length} onClick={() => save({ ...at, checked: [...at.checked, q.q.id] })}>{tr('cardview.comprobar')}</button>
        ) : (
          <button type="button" class={`grade${at.marked.includes(q.q.id) ? ' inv' : ''}`} aria-pressed={at.marked.includes(q.q.id)} onClick={() => save({ ...at, marked: at.marked.includes(q.q.id) ? at.marked.filter((x) => x !== q.q.id) : [...at.marked, q.q.id] })}><Bookmark size={18} />{' '}{tr('notes.marcar')}{' '}<span class="iv">M</span></button>
        )}
        <button type="button" class="grade" onClick={() => (at.cur === at.qs.length - 1 ? setConfirmEnd(true) : goTo(at.cur + 1))}>{at.cur === at.qs.length - 1 ? tr('simulacros.terminar') : tr('calendar.siguiente')} <ChevronRight size={18} /> <span class="iv">→</span></button>
      </div>
      <p class="foot center">{tr('simulacros.a_e_responder_navegar_m_marcar')}</p>
      {confirmEnd && (
        <Sheet title={tr('simulacros.terminar_2')} onClose={() => setConfirmEnd(false)}>
          <div class="stack">
            <p>{tr('simulacros.respondiste_n_de_n2', { n: Object.values(at.answers).filter((a) => a.length).length, n2: at.qs.length })}{' '}{at.marked.length ? tr('simulacros.n_marcadas_para_revisar', { n: at.marked.length }) : ''}</p>
            <button type="button" class="btn primary" onClick={() => finish(at)}>{tr('simulacros.terminar_y_ver_resultados')}</button>
          </div>
        </Sheet>
      )}
    </div>
  );
}

function Results(props: { id: string }) {
  const simGo = useSimGo();
  const app = useApp();
  const { data } = useAsync(async () => {
    const [attempts, banks] = await Promise.all([loadAttempts(app.vault), loadBanks(app.vault)]);
    const att = attempts.find((x) => x.id === props.id);
    const paths = att ? [...new Set([...att.banks, ...att.qs.map((x) => x.bank)].filter(Boolean))] : [];
    const bankMap = new Map(banks.map((b) => [b.path, b.bank]));
    const flags = await Promise.all(paths.map(async (p) => { const b = bankMap.get(p); return (b && isNexusBank(b)) || await isBankPathNexus(app.vault, p); }));
    const nexus = new Set(paths.filter((_, i) => flags[i]));
    return { attempts, nexus };
  }, [app.version, app.notesVersion, props.id]);
  const [onlyBad, setOnlyBad] = useState(false);
  const [view, setView] = useState<'sum' | 'dis' | 'cmp'>('sum');
  const del = useDeleteAttempt(() => simGo()); // al borrar, de vuelta a Simulacros
  const a = data?.attempts.find((x) => x.id === props.id);
  const qs = useMemo(() => a?.qs.map((x) => x.q) ?? [], [a]);
  if (!data) return <p class="t2">{tr('deck.cargando')}</p>;
  if (!a) return <p>{tr('simulacros.no_se_encontro_el_intento')}</p>;
  const sc = score(qs, a.answers, a.penalty, a.pass);
  const topics = byTopic(qs, a.answers);
  const prev = data.attempts.filter((x) => x.title === a.title && x.id !== a.id).slice(-5);
  const failed = a.qs.filter((x) => !isCorrect(x.q, a.answers[x.q.id]));
  const isQNexus = (x: { bank: string; q: Question }) => data.nexus.has(x.bank) || (!x.bank && a.banks.some((p) => data.nexus.has(p))) || isNexusQuestion(x.q);
  const attemptOrigen: Origen = a.qs.some(isQNexus) || a.banks.some((p) => data.nexus.has(p)) ? 'nexus' : 'propio';
  const allNexus = a.qs.length > 0 && a.qs.every(isQNexus);
  const mkCards = async () => {
    const name = a.title.split(' + ')[0] ?? tr('simulacros.simulacro');
    const path = `decks/Simulacros/${safeName(name)}.md`;
    const targetIsNexus = await isNexusPath(app.vault, path);
    if (failed.some(isQNexus) && !targetIsNexus) return app.toast(NEXUS_BLOCKED_MSG);
    if (!(await app.vault.exists(path))) await app.vault.write(path, `---\ndeck: ${safeName(name)}\ntags: [simulacro]\n---\n`);
    for (const x of failed) {
      const q = x.q;
      const head = (q.case ? `${q.case.replace(/\n/g, ' ')} — ` : '') + q.text.replace(/\n/g, ' ');
      const block = `MC:: ${head}\n${q.options.map((o) => `- [${q.answer.includes(o.key) ? 'x' : ' '}] ${o.text}`).join('\n')}${q.explanation ? `\nA:: ${q.explanation.replace(/\n/g, ' ')}` : ''} <!-- src: ${x.bank} -->`;
      await appendCard(app.vault, path, block, app.col);
    }
    app.changed();
    app.toast(tr('simulacros.n_tarjetas_creadas_en_path', { n: failed.length, path: path }));
  };
  const rg = useReplaceGuard();
  const retry = () => rg.guard(async () => {
    const at: Attempt = { ...a, id: Date.now().toString(36), qs: failed, answers: {}, checked: [], marked: [], startedAt: Date.now(), endAt: a.endAt && !a.real ? Date.now() + Math.max(5, failed.length * 1.5) * 60_000 : null, finishedAt: undefined, elapsedMs: undefined, perQ: {}, cur: 0, mode: a.mode === 'sim' && !a.real ? 'sim' : 'errors', real: undefined };
    await app.vault.write(CURRENT, JSON.stringify(at));
    simGo('hacer');
  });
  const per = a.elapsedMs && qs.length ? Math.round(a.elapsedMs / 1000 / qs.length) : 0;
  return (
    <>
      <PageTitle title={tr('simulacros.resultados')} sub={`${a.title} · ${new Date(a.startedAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}`}>
        <button type="button" class="btn" disabled={!failed.length} onClick={mkCards}><Sparkles size={18} />{' '}{tr('simulacros.crear_tarjetas_de_las_falladas')}</button>
        <button type="button" class="btn primary" disabled={!failed.length} onClick={retry}><Repeat size={18} />{' '}{tr('simulacros.repetir_solo_las_falladas')}</button>
        <button type="button" class="btn" onClick={() => del.ask(a.id)}><Trash2 size={18} />{' '}{tr('simulacros.borrar_este_intento')}</button>
      </PageTitle>
      {del.sheet}
      {rg.sheet}
      <Segmented label={tr('examen2.vista')} value={view} onChange={setView} options={[['sum', tr('examen2.vista_resumen')], ['dis', tr('examen2.vista_distractores')], ['cmp', tr('examen2.vista_comparar')]]} />
      {view === 'dis' && <DistractorPanel a={a} all={data.attempts} origen={attemptOrigen} nexusBanks={data.nexus} />}
      {view === 'cmp' && <ComparePanel a={a} all={data.attempts} origen={attemptOrigen} nexusBanks={data.nexus} />}
      {view === 'sum' && <>
      <div class="grid cards3">
        <section class="glass panel center stack-s"><div class="big">{Math.round(sc.pct * 100)}<small>%</small></div><p class="t2">{tr('simulacros.points_de_n_puntos', { points: sc.points, n: qs.length })}{' '}{sc.passed ? tr('simulacros.aprobado_2') : tr('simulacros.no_aprobado')} {tr('simulacros.umbral', { n: Math.round(a.pass * 100) })}</p></section>
        <section class="glass panel stack-s"><div class="kv"><span class="k">{tr('simulacros.correctas')}</span><span class="v">{sc.correct}</span></div><div class="kv"><span class="k">{tr('simulacros.incorrectas')}</span><span class="v">{sc.wrong}</span></div><div class="kv"><span class="k">{tr('simulacros.en_blanco')}</span><span class="v">{sc.blank}</span></div><div class="kv"><span class="k">{tr('simulacros.tiempo_total')}</span><span class="v">{Math.round((a.elapsedMs ?? 0) / 60000)} {tr('unit.min')}</span></div><div class="kv"><span class="k">{tr('simulacros.por_pregunta')}</span><span class="v">{per} {tr('unit.s')}</span></div></section>
        <section class="glass panel stack-s"><h3>{tr('simulacros.intentos_anteriores')}</h3>{prev.length ? prev.map((p) => { const s2 = score(p.qs.map((x) => x.q), p.answers, p.penalty, p.pass); return <div class="kv"><span class="k">{new Date(p.startedAt).toLocaleDateString(locale())}</span><span class="v">{Math.round(s2.pct * 100)} %</span></div>; }) : <p class="t2">{tr('simulacros.es_el_primero')}</p>}</section>
      </div>
      <section class="glass panel stack-s" style={{ marginTop: '16px' }} data-origen={attemptOrigen}>
        <h2 style={{ fontSize: 'var(--t-3)' }}>{tr('simulacros.por_tema')}</h2>
        {topics.map((t) => <div><div class="kv"><span class="k">{t.topic}</span><span class="v">{t.ok}/{t.n}</span></div><Bar value={t.ok / t.n} label={`${t.topic}: ${t.ok} de ${t.n}`} /></div>)}
      </section>
      <section class="glass strong panel stack-s" style={{ marginTop: '16px' }} data-origen={allNexus ? 'nexus' : 'propio'}>
        <div class="row"><h2 style={{ fontSize: 'var(--t-3)' }} class="grow">{tr('simulacros.revision')}</h2><label class="row note"><input type="checkbox" checked={onlyBad} onChange={(e) => setOnlyBad((e.target as HTMLInputElement).checked)} />{' '}{tr('simulacros.solo_falladas')}</label></div>
        {a.qs.filter((x) => !onlyBad || !isCorrect(x.q, a.answers[x.q.id])).map((x) => {
          const ok = isCorrect(x.q, a.answers[x.q.id]);
          return (
            <div class="inset" style={{ padding: '12px', borderRadius: 'var(--r-row)' }} data-user-content data-origen={isQNexus(x) ? 'nexus' : 'propio'}>
              <p><b>{ok ? '✓' : '✗'} {a.qs.indexOf(x) + 1}.</b> {x.q.text} <span class="foot">{Math.round((a.perQ[x.q.id] ?? 0) / 1000)} s</span></p>
              <ul style={{ margin: '6px 0', paddingLeft: '1.2em' }}>{x.q.options.map((o) => <li style={{ fontWeight: x.q.answer.includes(o.key) ? 700 : 400, textDecoration: a.answers[x.q.id]?.includes(o.key) && !x.q.answer.includes(o.key) ? 'line-through' : 'none' }}>{x.q.answer.includes(o.key) ? '✓ ' : ''}{o.text}{a.answers[x.q.id]?.includes(o.key) ? tr('simulacros.tu_respuesta') : ''}</li>)}</ul>
              {x.q.explanation && <p class="note t2">{x.q.explanation}</p>}
            </div>
          );
        })}
      </section>
      </>}
    </>
  );
}

function ImportBank() {
  const simGo = useSimGo();
  const app = useApp();
  const [name, setName] = useState('');
  const [minutes, setMinutes] = useState(60);
  const [qs, setQs] = useState<Question[] | null>(null);
  const [warn, setWarn] = useState<string[]>([]);
  const [paste, setPaste] = useState('');
  const [onlyBad, setOnlyBad] = useState(false);
  const [origen, setOrigen] = useState<Origen | undefined>(undefined);
  const blockImport = () => {
    setQs(null);
    setOrigen(undefined);
    setWarn([NEXUS_BLOCKED_MSG]);
    app.toast(NEXUS_BLOCKED_MSG);
  };
  const load = async (f: File) => {
    const ext = extname(f.name);
    setName(f.name.replace(/\.[^.]+$/, ''));
    setOrigen(undefined);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (ext === 'xlsx' || ext === 'xls') return setWarn([tr('simulacros.las_hojas_xlsx_no_se_leen')]);
      if (ext === 'csv' || ext === 'tsv') {
        const raw = new TextDecoder().decode(bytes);
        if (isNexusContent(raw) || tieneSello(raw)) return blockImport();
        return (setQs(parseBankCSV(raw)), setWarn([]));
      }
      if (ext === 'json') {
        const raw = new TextDecoder().decode(bytes);
        if (isNexusContent(raw) || tieneSello(raw)) return blockImport();
        return (setQs(parseBankJSON(raw)), setWarn([]));
      }
      if (ext === 'md') {
        const raw = new TextDecoder().decode(bytes);
        const b = parseBankMarkdown(raw, f.name);
        if (b.origen === 'nexus' || isNexusContent(raw) || tieneSello(raw)) return blockImport();
        setName(b.name);
        setMinutes(b.minutes);
        setOrigen(b.origen);
        return (setQs(b.questions), setWarn([]));
      }
      const t = await extractText(f.name, bytes);
      if (isNexusContent(t.text) || tieneSello(t.text)) return blockImport();
      setWarn(t.warnings);
      setQs(parseText(t.text));
    } catch (e) {
      setWarn([tr('simulacros.no_se_pudo_leer_message_prueba', { message: errMsg(e) })]);
    }
  };
  const upd = (i: number, patch: Partial<Question>) => setQs((arr) => arr!.map((q, k) => (k === i ? finalize({ ...q, ...patch }) : q)));
  const save = async () => {
    if (!qs) return;
    if (origen === 'nexus' || isNexusContent(name) || tieneSello(name) || qs.some(isNexusQuestion)) return app.toast(NEXUS_BLOCKED_MSG);
    const base = safeName(name || 'Banco');
    let path = `exams-bank/${base}.md`;
    for (let i = 2; await app.vault.exists(path); i++) path = `exams-bank/${base} (${i}).md`; // no pisar un banco existente
    await app.vault.write(path, serializeBank({ name: name || tr('simulacros.banco'), minutes: clampMinutes(minutes), shuffle: true, questions: qs, ...(origen ? { origen } : {}) }));
    app.changed();
    app.toast(tr('simulacros.banco_guardado_las_dudosas_quedan_como'));
    simGo();
  };
  return (
    <>
      <PageTitle title={tr('simulacros.importar_examen')} sub={tr('simulacros.markdown_nativo_el_mas_fiable_csv')} />
      <div class="stack">
        <section class="glass panel stack">
          <label class="btn" style={{ justifySelf: 'start' }}><FileUp size={18} />{' '}{tr('simulacros.elegir_archivo')}<input type="file" hidden accept=".md,.txt,.csv,.tsv,.json,.docx,.pdf,.xlsx" onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void load(f); }} /></label>
          <details><summary>{tr('simulacros.o_pega_el_texto')}</summary>
            <textarea class="input code" style={{ minHeight: '20dvh', marginTop: '8px' }} value={paste} onInput={(e) => setPaste((e.target as HTMLTextAreaElement).value)} placeholder={tr('simulacros.1_pregunta_a_b_respuesta_b')} />
            <button type="button" class="btn small" onClick={() => { if (isNexusContent(paste) || tieneSello(paste)) return blockImport(); setOrigen(undefined); setQs(parseText(paste)); setWarn([]); }}>{tr('simulacros.analizar_texto')}</button>
          </details>
          {warn.map((w) => <div class="err">⚠ {w}</div>)}
        </section>
        {qs && (
          <section class="glass strong panel stack">
            <p style={{ fontSize: 'var(--t-3)' }}>{summarize(qs)}.</p>
            <p class="foot">{tr('simulacros.las_preguntas_dudosas_se_marcan_corrigelas')}</p>
            <div class="row wrap">
              <label class="field">{tr('simulacros.nombre_del_banco')}<input class="input" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} /></label>
              <label class="field">{tr('heatmap.minutos')}<input class="input" type="number" min={1} max={MAX_MINUTES} value={minutes} onBlur={() => setMinutes(clampMinutes(minutes))} onInput={(e) => setMinutes(Number((e.target as HTMLInputElement).value))} /></label>
              <label class="row note"><input type="checkbox" checked={onlyBad} onChange={(e) => setOnlyBad((e.target as HTMLInputElement).checked)} />{' '}{tr('simulacros.solo_dudosas')}</label>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table class="tbl">
                <thead><tr><th>#</th><th>{tr('deck.pregunta')}</th><th>{tr('simulacros.opciones')}</th><th>{tr('deck.respuesta')}</th><th>{tr('exams.tema')}</th></tr></thead>
                <tbody>
                  {qs.map((q, i) => (onlyBad && !q.problems.length ? null : (
                    <tr class={q.problems.length ? 'warn' : ''}>
                      <td class="num">{i + 1}{q.problems.length > 0 && <div class="chip" data-tip={q.problems.join(', ')}>⚠ {q.problems[0]}</div>}</td>
                      <td style={{ minWidth: '220px' }}><textarea class="input wide" rows={2} value={q.text} onChange={(e) => upd(i, { text: (e.target as HTMLTextAreaElement).value })} aria-label={tr('simulacros.pregunta_p', { p: i + 1 })} /></td>
                      <td style={{ minWidth: '200px' }}>{q.options.map((o, k) => <div class="row"><b>{o.key}</b><input class="input grow" value={o.text} onChange={(e) => upd(i, { options: q.options.map((x, j) => (j === k ? { ...x, text: (e.target as HTMLInputElement).value } : x)) })} aria-label={tr('simulacros.opcion_key', { key: o.key })} /></div>)}
                        <button type="button" class="btn small" disabled={q.options.length >= MAX_OPTIONS} onClick={() => upd(i, { options: [...q.options, { key: 'ABCDEF'[q.options.length]!, text: '' }] })}>{tr('simulacros.opcion')}</button></td>
                      <td><input class="input" style={{ width: '80px' }} value={q.answer.join(', ')} onChange={(e) => upd(i, { answer: [...new Set(((e.target as HTMLInputElement).value.toUpperCase().match(/[A-F]/g) ?? []))] })} aria-label={tr('simulacros.respuesta_p', { p: i + 1 })} /></td>
                      <td><input class="input" style={{ width: '140px' }} value={q.topic} onChange={(e) => upd(i, { topic: (e.target as HTMLInputElement).value })} aria-label={tr('simulacros.tema_p', { p: i + 1 })} /></td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
            <button type="button" class="btn primary" style={{ justifySelf: 'start' }} onClick={save}>{tr('simulacros.guardar_banco_n_listas', { n: qs.filter((q) => !q.problems.length).length })}</button>
          </section>
        )}
      </div>
    </>
  );
}
