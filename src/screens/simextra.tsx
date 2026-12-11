// Simulacros · análisis (distractores, comparar intentos) y preguntas de IA con revisión una por una.
import { locale, t as tr } from '../i18n';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Check, Pencil, Sparkles, Trash2 } from 'lucide-preact';
import { compare, distractors, type AttemptLike } from '../sim/analysis';
import { qStats } from '../sim/pick';
import { acceptInto, editPending, equivalentPrompt, examples, loadPending, type Pending, type ReviewError, savePending, toPending, validateGenerated } from '../sim/review';
import { type Bank, parseBankMarkdown, type Question } from '../sim/parse';
import { useApp } from '../state';
import { Bar, Sheet } from '../ui/kit';
import { readTextOr } from '../vault/util';
import { isNexusContent, isNexusPath, NEXUS_BLOCKED_MSG } from '../lib/guard';
import { type Origen } from '../lib/frontmatter';
import { tieneSello } from '../lib/seal';

type Att = Omit<AttemptLike, 'qs'> & { id: string; title: string; startedAt: number; banks?: string[]; qs: { bank?: string; q: Question }[] };

function isNexusQ(q: Question): boolean {
  return isNexusContent(q) || tieneSello(q.topic) || q.options.some((o) => tieneSello(o.text));
}

export function DistractorPanel(p: { a: Att; all: Att[]; origen?: Origen; nexusBanks?: Set<string> }) {
  const rows = distractors(p.all, p.a.qs.map((x) => x.q));
  if (!rows.length) return <section class="glass panel"><p class="t2">{tr('examen2.distr_vacio')}</p></section>;
  const qBank = (q: Question) => p.a.qs.find((x) => x.q.id === q.id)?.bank;
  const isRowNexus = (q: Question) => {
    const b = qBank(q);
    if (p.nexusBanks && b) return p.nexusBanks.has(b) || isNexusQ(q);
    return p.origen === 'nexus' || isNexusQ(q);
  };
  return (
    <section class="glass strong panel stack-s" data-origen={rows.every((r) => isRowNexus(r.q)) ? 'nexus' : 'propio'}>
      {rows.map((r) => (
        <div class="inset" style={{ padding: '12px', borderRadius: 'var(--r-row)' }} data-user-content data-origen={isRowNexus(r.q) ? 'nexus' : 'propio'}>
          <p><b>{r.q.text}</b> <span class="foot">{tr('examen2.distr_resumen', { total: r.total, wrong: r.wrongPicks })}</span></p>
          {r.options.map((o) => (
            <div class="kv">
              <span class="k" style={{ fontWeight: o.correct ? 700 : 400 }}>{o.correct ? '✓ ' : ''}{o.text}{o.attractive ? ` · ${tr('examen2.atractivo')}` : ''}</span>
              <span class="v">{tr('examen2.veces', { n: o.count })}</span>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

const pct = (x: number) => `${Math.round(x * 100)} %`;
const sgn = (x: number) => `${x > 0 ? '+' : ''}${Math.round(x * 100)}`;

export function ComparePanel(p: { a: Att; all: Att[]; origen?: Origen; nexusBanks?: Set<string> }) {
  const others = p.all.filter((x) => x.id !== p.a.id && x.title === p.a.title);
  const [id, setId] = useState(others.filter((x) => x.startedAt < p.a.startedAt).pop()?.id ?? others[0]?.id);
  const o = others.find((x) => x.id === id);
  if (!o) return <section class="glass panel"><p class="t2">{tr('examen2.cmp_ninguno')}</p></section>;
  const [x, y] = o.startedAt < p.a.startedAt ? [o, p.a] : [p.a, o];
  const c = compare(x, y);
  const qBank = (q: Question) => p.a.qs.find((z) => z.q.id === q.id)?.bank ?? o.qs.find((z) => z.q.id === q.id)?.bank;
  const isQNexus = (q: Question) => {
    const b = qBank(q);
    if (p.nexusBanks && b) return p.nexusBanks.has(b) || isNexusQ(q);
    return p.origen === 'nexus' || isNexusQ(q);
  };
  const panelOrigen: Origen = p.origen === 'nexus' || c.fixed.some(isQNexus) || c.broke.some(isQNexus) ? 'nexus' : 'propio';
  const list = (qs: Question[]) => qs.length ? qs.map((q) => <li data-user-content data-origen={isQNexus(q) ? 'nexus' : 'propio'}>{q.text}</li>) : <li class="t2">{tr('examen2.cmp_nada')}</li>;
  return (
    <section class="glass strong panel stack-s" data-origen={panelOrigen}>
      <label class="field">{tr('examen2.cmp_con')}
        <select class="input" value={o.id} onChange={(e) => setId((e.target as HTMLSelectElement).value)}>
          {others.map((z) => <option value={z.id}>{new Date(z.startedAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}</option>)}
        </select>
      </label>
      <div class="kv"><span class="k">{tr('examen2.cmp_puntaje')}</span><span class="v">{pct(c.pctA)} → {pct(c.pctB)} ({sgn(c.delta)})</span></div>
      <div class="kv"><span class="k">{tr('examen2.cmp_tiempo')}</span><span class="v">{Math.round(c.minA)} → {Math.round(c.minB)} {tr('unit.min')}</span></div>
      <h3>{tr('examen2.cmp_temas')}</h3>
      {c.topics.map((t) => <div><div class="kv"><span class="k" data-user-content data-origen={p.origen === 'nexus' || tieneSello(t.topic) ? 'nexus' : 'propio'}>{t.topic}</span><span class="v">{pct(t.pctA)} → {pct(t.pctB)} ({sgn(t.delta)})</span></div><Bar value={t.pctB} label={`${t.topic}: ${pct(t.pctB)}`} /></div>)}
      <h3>{tr('examen2.cmp_mejoro')}</h3>
      <ul>{c.topics.filter((t) => t.delta > 0).map((t) => <li data-user-content data-origen={p.origen === 'nexus' || tieneSello(t.topic) ? 'nexus' : 'propio'}>{t.topic}</li>)}{!c.topics.some((t) => t.delta > 0) && <li class="t2">{tr('examen2.cmp_nada')}</li>}</ul>
      <h3>{tr('examen2.cmp_empeoro')}</h3>
      <ul>{c.topics.filter((t) => t.delta < 0).map((t) => <li data-user-content data-origen={p.origen === 'nexus' || tieneSello(t.topic) ? 'nexus' : 'propio'}>{t.topic}</li>)}{!c.topics.some((t) => t.delta < 0) && <li class="t2">{tr('examen2.cmp_nada')}</li>}</ul>
      <h3>{tr('examen2.cmp_arreglo')}</h3>
      <ul>{list(c.fixed)}</ul>
      <h3>{tr('examen2.cmp_rompio')}</h3>
      <ul>{list(c.broke)}</ul>
    </section>
  );
}

type BankRef = { path: string; bank: Bank };
const isNexusBank = (b: Bank) => b.origen === 'nexus' || isNexusContent(b) || b.questions.some(isNexusQ);

/** Plantilla para la IA + pegar lo generado: pasa a «pendiente de revisión», nunca al banco. */
export function AiSheet(p: { b: BankRef; attempts: AttemptLike[]; onClose: () => void }) {
  const app = useApp();
  const [n, setN] = useState(5);
  const [text, setText] = useState('');
  const k = Math.min(15, Math.max(1, Math.round(n) || 5));
  const prompt = useMemo(() => equivalentPrompt(examples(p.b.bank.questions, 6, p.b.path + qStats(p.attempts).size), k), [p.b.bank, p.b.path, p.attempts, k]);
  const send = async () => {
    if (isNexusBank(p.b.bank) || await isNexusPath(app.vault, p.b.path)) return app.toast(NEXUS_BLOCKED_MSG);
    const found = toPending(text, p.b.bank.questions);
    if (!found.length) return app.toast(tr('examen2.ia_nada'));
    await savePending(app.vault, p.b.path, [...(await loadPending(app.vault, p.b.path)), ...found]);
    app.changed();
    app.toast(tr('examen2.ia_pendientes', { n: found.length }));
    p.onClose();
  };
  return (
    <Sheet title={tr('examen2.ia_titulo')} onClose={p.onClose}>
      <div class="stack">
        <p class="t2">{tr('examen2.ia_pasos')}</p>
        <label class="field">{tr('examen2.ia_cuantas')}<input class="input" type="number" min={1} max={15} value={n} onInput={(e) => setN(Number((e.target as HTMLInputElement).value))} /></label>
        <textarea class="input code" readOnly style={{ minHeight: '18dvh' }} value={prompt} aria-label={tr('examen2.ia_copiar')} data-origen={isNexusBank(p.b.bank) || tieneSello(prompt) ? 'nexus' : 'propio'} />
        <button type="button" class="btn" onClick={async () => { if (isNexusBank(p.b.bank) || isNexusContent(prompt)) return app.toast(NEXUS_BLOCKED_MSG); if ('clipboard' in navigator) { await navigator.clipboard.writeText(prompt); app.toast(tr('examen2.ia_copiada')); } }}>{tr('examen2.ia_copiar')}</button>
        <textarea class="input code" style={{ minHeight: '20dvh' }} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} aria-label={tr('examen2.ia_pegar')} placeholder={tr('examen2.ia_pegar')} />
        <button type="button" class="btn primary" disabled={!text.trim()} onClick={send}><Sparkles size={16} />{' '}{tr('examen2.ia_enviar')}</button>
      </div>
    </Sheet>
  );
}

const ERR: Record<ReviewError, string> = { texto: 'examen2.err_texto', opciones: 'examen2.err_opciones', correcta: 'examen2.err_correcta', duplicadas: 'examen2.err_duplicadas', explicacion: 'examen2.err_explicacion', repetida: 'examen2.err_repetida' };

/** Revisión pregunta a pregunta: Aceptar solo con pregunta, respuesta y explicación revisadas; editar o descartar. */
export function ReviewSheet(p: { b: BankRef; onClose: () => void }) {
  const app = useApp();
  const [items, setItems] = useState<Pending[] | null>(null);
  const [chk, setChk] = useState([false, false, false]);
  const [edit, setEdit] = useState(false);
  const [bank, setBank] = useState(p.b.bank.questions);
  const [bankNexus, setBankNexus] = useState(() => isNexusBank(p.b.bank));
  useEffect(() => {
    void loadPending(app.vault, p.b.path).then((l) => setItems(l.map((x) => ({ q: x.q, errors: validateGenerated(x.q, bank) }))));
    let alive = true;
    void (async () => {
      if (await isNexusPath(app.vault, p.b.path)) { if (alive) setBankNexus(true); return; }
      const raw = await readTextOr(app.vault, p.b.path, '');
      if (alive && raw && (parseBankMarkdown(raw, p.b.path).origen === 'nexus' || isNexusContent(raw) || tieneSello(raw))) setBankNexus(true);
    })();
    return () => { alive = false; };
  }, [p.b.path]);
  const cur = items?.[0];
  const busy = useRef(false);
  const next = async (rest: Pending[]) => { setItems(rest); setChk([false, false, false]); setEdit(false); await savePending(app.vault, p.b.path, rest); app.changed(); if (!rest.length) p.onClose(); };
  const accept = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      if (!cur || !chk.every(Boolean) || validateGenerated(cur.q, bank).length) return; // la validación y la revisión son obligatorias, no solo un botón deshabilitado
      const raw = await readTextOr(app.vault, p.b.path, '');
      if (bankNexus || isNexusContent(raw)) return app.toast(NEXUS_BLOCKED_MSG); // un banco Nexus no admite preguntas añadidas (rompería el sello)
      const text = acceptInto(raw, p.b.bank.name, cur.q);
      await app.vault.write(p.b.path, text);
      setBank([...bank, cur.q]);
      app.toast(tr('examen2.rev_aceptada'));
      await next(items!.slice(1).map((x) => ({ q: x.q, errors: validateGenerated(x.q, [...bank, cur.q]) })));
    } finally {
      busy.current = false;
    }
  };
  const upd = (patch: Partial<Question>) => (setChk([false, false, false]), setItems(items!.map((x, i) => (i ? x : editPending(x, patch, bank, items!.slice(1).map((o) => o.q))))));
  const ok = !!cur && !cur.errors.length && chk.every(Boolean) && !bankNexus;
  const isNex = bankNexus || (cur ? isNexusQ(cur.q) : false);
  const fld = (label: string, value: string, set: (v: string) => void) => <label class="field">{label}<input class="input" value={value} onInput={(e) => set((e.target as HTMLInputElement).value)} /></label>;
  return (
    <Sheet title={tr('examen2.rev_titulo')} onClose={p.onClose}>
      <div class="stack" data-user-content data-origen={isNex ? 'nexus' : 'propio'}>
        {!items ? <p class="t2">…</p> : !cur ? <p class="t2">{tr('examen2.rev_vacio')}</p> : <>
          <p class="foot">{tr('examen2.rev_progreso', { i: 1, n: items.length })}</p>
          {edit ? <>
            {fld(tr('examen2.rev_texto'), cur.q.text, (v) => upd({ text: v }))}
            {cur.q.options.map((o, i) => fld(tr('examen2.rev_opcion', { key: o.key }), o.text, (v) => upd({ options: cur.q.options.map((z, j) => (i === j ? { ...z, text: v } : z)) })))}
            {fld(tr('examen2.rev_respuesta'), cur.q.answer.join(', '), (v) => upd({ answer: [...new Set(v.toUpperCase().match(/[A-F]/g) ?? [])] }))}
            {fld(tr('examen2.rev_explicacion'), cur.q.explanation, (v) => upd({ explanation: v }))}
            {fld(tr('examen2.rev_tema'), cur.q.topic, (v) => upd({ topic: v }))}
            <button type="button" class="btn" onClick={() => setEdit(false)}><Check size={16} />{' '}{tr('examen2.rev_listo')}</button>
          </> : <>
            <p><b>{cur.q.text}</b></p>
            <ul>{cur.q.options.map((o) => <li style={{ fontWeight: cur.q.answer.includes(o.key) ? 700 : 400 }}>{cur.q.answer.includes(o.key) ? '✓ ' : ''}{o.key}) {o.text}</li>)}</ul>
            <p class="note">{cur.q.explanation}</p>
            {cur.q.topic && <p class="foot">{cur.q.topic}</p>}
          </>}
          {cur.errors.length > 0 && <ul role="alert">{cur.errors.map((e) => <li>{tr(ERR[e])}</li>)}</ul>}
          {[tr('examen2.rev_chk_p'), tr('examen2.rev_chk_r'), tr('examen2.rev_chk_e')].map((l, i) => (
            <label class="row" style={{ minHeight: '44px' }}><input type="checkbox" checked={chk[i]} onChange={(e) => setChk(chk.map((v, j) => (i === j ? (e.target as HTMLInputElement).checked : v)))} />{' '}{l}</label>
          ))}
          <div class="row wrap">
            <button type="button" class="btn primary" disabled={!ok} onClick={accept}><Check size={16} />{' '}{tr('examen2.rev_aceptar')}</button>
            <button type="button" class="btn" onClick={() => setEdit(!edit)}><Pencil size={16} />{' '}{tr('examen2.rev_editar')}</button>
            <button type="button" class="btn danger" onClick={async () => { if (busy.current) return; busy.current = true; try { app.toast(tr('examen2.rev_descartada')); await next(items.slice(1)); } finally { busy.current = false; } }}><Trash2 size={16} />{' '}{tr('examen2.rev_descartar')}</button>
          </div>
        </>}
      </div>
    </Sheet>
  );
}
