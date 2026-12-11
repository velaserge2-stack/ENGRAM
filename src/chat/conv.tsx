import { t } from '../i18n';
import { techLine } from './errors';
import { AudioLines, CircleAlert, Maximize2, Minimize2, SendHorizontal, Square, SquarePen, Volume2, X } from 'lucide-preact';
import { memo } from 'preact/compat';
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import { renderMarkdown } from '../md/render';
import { dayKey } from '../lib/days';
import { go, useApp } from '../state';
import { useLayer } from '../ui/overlay';
import { getSessionOrigen, getStatus, type Msg, messages, clear, subscribe } from './history';
import { loadKeys, pickKey } from './keys';
import { citeHref, citeLabel, PDF_CITE, resolveNote, resolvePdf, unsourced } from './cites';
import { ctxLabel, type ChatCtx } from './context';
import { LEVELS, loadPrefs, ROLE_IDS, savePrefs, subscribePrefs, type Level, type Prefs, type RoleId } from './roles';
import { speak, type SpeakFail, speechSupported, stopSpeak, useSpeaking } from './voiceout';
import { Mascot, MASCOT_NAME, useMascotState } from './mascot';
import { MARK } from './quick';
import { forgetProposals } from './proposal';
import { Preview } from './preview';
import { hasNexusCtx, type Source } from './tools';
import { isNexusContent } from '../lib/guard';
import { send, stop } from './turn';
import { setModels } from './providers';
import { bar, loadUsage } from './usage';
import { useTick } from './tick';
import { DictButton, VoiceMsg } from './dictbtn';
import { dictate, dictationSupported, joinDictation, useDict } from './voice';

const ERR: Record<string, string> = { nokey: 'nokey', auth: 'auth', quota: 'quota', rate: 'rate', model: 'model', limit: 'limit', timeout: 'timeout', network: 'network', server: 'server', busy: 'busy', empty: 'empty' };
const NEEDS_SETTINGS = new Set(['nokey', 'auth', 'quota', 'model', 'limit']);

/** Cita tocable (≥ 44 px, vía CSS) si la fuente la devolvió una herramienta en este turno; si no, texto inerte con aviso. */
function citeEl(label: string, src: Source | null): HTMLElement {
  if (src) {
    const a = document.createElement('a');
    a.className = 'chat-cite'; a.href = citeHref(src); a.textContent = citeLabel(src);
    return a;
  }
  const sp = document.createElement('span');
  sp.className = 'chat-cite off'; sp.setAttribute('aria-disabled', 'true'); sp.textContent = label;
  const sr = document.createElement('span');
  sr.className = 'sr-only'; sr.textContent = ` (${t('chat.p_cita_no')})`;
  sp.append(sr);
  return sp;
}

/** Las respuestas ya vienen saneadas (DOMPurify); aquí además: sin imágenes ni medios, sin href externo (texto + dominio), y citas validadas contra las fuentes del turno. */
export function harden(el: HTMLElement, sources: readonly Source[]) {
  el.querySelectorAll('img, audio, video, [data-media]').forEach((n) => n.replaceWith(document.createTextNode(n.getAttribute('alt') ?? '')));
  el.querySelectorAll('a').forEach((a) => {
    const wl = a.getAttribute('data-wl');
    if (a.classList.contains('wl') || wl !== null) a.replaceWith(citeEl(wl ?? a.textContent ?? '', resolveNote(wl ?? a.textContent ?? '', sources)));
    else {
      // enlaces del modelo: nunca clicables (podrían sacar datos en la URL); se muestra el texto y el dominio
      let host = '';
      try { host = new URL(a.getAttribute('href') ?? '').hostname; } catch { /* relativo o inválido */ }
      a.replaceWith(...Array.from(a.childNodes), ...(host ? [document.createTextNode(` (${host})`)] : []));
    }
  });
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const hits: Text[] = [];
  for (let n = w.nextNode(); n; n = w.nextNode()) if (new RegExp(PDF_CITE.source, 'i').test(n.nodeValue ?? '')) hits.push(n as Text);
  for (const n of hits) {
    const frag = document.createDocumentFragment(), text = n.nodeValue ?? '';
    let at = 0;
    for (const m of text.matchAll(PDF_CITE)) {
      frag.append(text.slice(at, m.index), citeEl(m[0], resolvePdf(m[1]!, Number(m[2]), sources)));
      at = m.index! + m[0].length;
    }
    frag.append(text.slice(at));
    n.replaceWith(frag);
  }
}

const voiceErr = (c?: SpeakFail) => t(c === 'blocked' ? 'voz2.err_blocked' : c === 'novoices' ? 'voz2.err_novoices' : 'voz2.err_error');

function Answer(p: { origen: 'nexus' | 'propio'; text: string; sources?: Source[]; onCite: () => void; research?: boolean; done?: boolean; onNoVoice: (c?: SpeakFail) => void; mode: RoleId; socratic: boolean; level: Level; accent: boolean; progress?: Msg['progress']; onContinue?: () => void }) {
  const speaking = useSpeaking();
  const isNex = (p.sources ? hasNexusCtx(p.sources) || p.sources.some((s) => s.origen === 'nexus') : p.origen === 'nexus') || isNexusContent(p.text);
  // se endurece en un <template> inerte: así ninguna <img> remota llega a cargarse (ni una petición) antes de quitarla
  const html = useMemo(() => {
    const tpl = document.createElement('template');
    tpl.innerHTML = renderMarkdown(p.text);
    harden(tpl.content as unknown as HTMLElement, p.sources ?? []);
    return tpl.innerHTML;
  }, [p.text, p.sources?.length]);
  return (
    <div class="chat-a">
      <span class="chat-av"><Mascot size={30} mode={p.mode} socratic={p.socratic} level={p.level} accent={p.accent} animate={false} /></span>
      <div class="chat-a-b">
        <div class="chat-who" aria-hidden="true">{MASCOT_NAME}</div>
        <div class="chat-msg assistant md" data-user-content data-origen={isNex ? 'nexus' : 'propio'} dangerouslySetInnerHTML={{ __html: html }} onClick={(e) => { if ((e.target as HTMLElement).closest('a.chat-cite')) p.onCite(); }} />
        {p.onContinue && (
          <div class="chat-cont">
            {p.progress && <span class="chip">{t('chat.progreso_tanda', { done: p.progress.done, target: p.progress.target, kind: t(`chat.kind_${p.progress.kind}`) })}</span>}
            <button type="button" class="btn small primary" onClick={p.onContinue}>{t('chat.continuar')}</button>
          </div>
        )}
        {p.done && !!p.text && (
          <div class="chat-a-tools">
            {p.research && unsourced(p.text) > 0 && <span class="chip chat-nosrc">{t('asist2.sin_fuente')}</span>}
            {speechSupported() && <button type="button" class="btn small" aria-pressed={speaking} onClick={() => { if (speaking) stopSpeak(); else if (!speak(p.text, undefined, p.onNoVoice)) p.onNoVoice(); }}><Volume2 size={16} aria-hidden="true" /> {speaking ? t('asist2.detener') : t('asist2.leer')}</button>}
          </div>
        )}
      </div>
    </div>
  );
}

/** Tab salta al siguiente [marcador] del campo (selecciónalo para sobrescribirlo); sin más marcadores deja el Tab normal. */
function jumpMark(el: HTMLTextAreaElement): boolean {
  const re = /\[[^\]]+\]/g;
  re.lastIndex = el.selectionEnd;
  const m = re.exec(el.value);
  if (!m) return false;
  el.setSelectionRange(m.index, m.index + m[0].length);
  return true;
}

function Settings(p: { onClick: () => void }) {
  return <button type="button" class="btn small" onClick={p.onClick}>{t('chat.p_ajustes')}</button>;
}

const Bubble = memo(function Bubble(p: { origen: 'nexus' | 'propio'; m: Msg; onSettings: () => void; onCite: () => void; onRetry?: () => void; onContinue?: (m: Msg) => void; research?: boolean; done?: boolean; onNoVoice: (c?: SpeakFail) => void; mode: RoleId; socratic: boolean; level: Level; accent: boolean }) {
  const { m } = p;
  if (m.role === 'user') return <article class="chat-msg user" data-user-content><span class="sr-only">{t('chat.p_tu')}: </span>{m.text}</article>;
  if (m.role === 'proposal') return <Preview m={m} />;
  if (m.role === 'assistant') return <Answer origen={p.origen} text={m.text} sources={m.sources} onCite={p.onCite} research={p.research} done={p.done} onNoVoice={p.onNoVoice} mode={p.mode} socratic={p.socratic} level={p.level} accent={p.accent} progress={m.progress} onContinue={p.onContinue && (() => p.onContinue!(m))} />;
  if (m.role === 'notice') {
    if (m.code === 'groq_batch' || m.code === 'trimmed') return <p class="chat-note chat-notice-info" role="status">{m.text}</p>;
    return <p class="chat-note">{m.code === 'rotated' ? t('chat.p_rotada', { alias: m.alias ?? '' }) : m.code === 'notools' ? t('chat.p_sin_herramientas') : t('chat.p_detenida')}</p>;
  }
  const k = ERR[m.code ?? ''] ?? 'other';
  return (
    <div class="chat-err">
      <CircleAlert size={18} aria-hidden="true" />
      <b>{k === 'model' ? t('chat.p_err_model', { modelo: m.detail?.model ?? '' }) : k === 'network' && m.detail?.provider ? t('chat.p_err_cors', { proveedor: m.detail?.provider ?? '' }) : t(`chat.p_err_${k}`)}</b>
      {!NEEDS_SETTINGS.has(m.code ?? '') && m.code !== 'busy' && p.onRetry && <button type="button" class="btn" onClick={p.onRetry}>{t('chat.reintentar')}</button>}
      {NEEDS_SETTINGS.has(m.code ?? '') && <Settings onClick={p.onSettings} />}
      {m.detail && techLine(m.detail) && <details class="chat-tech"><summary>{t('chat.detalle')}</summary><code>{techLine(m.detail)}</code></details>}
    </div>
  );
});

/** Barra de uso: solo al acercarse al límite; con todas las claves agotadas o inválidas, además, el botón a Ajustes. */
function Meter(p: { alias?: string; onSettings: () => void }) {
  useTick();
  const { settings } = useApp();
  const now = Date.now(), keys = loadKeys().keys;
  const used = keys.find((k) => k.alias === p.alias) ?? pickKey(keys, now) ?? keys[0];
  const dead = keys.length > 0 && !pickKey(keys, now);
  const b = used ? bar(loadUsage(), used.id, settings.chat.limits[used.provider], now, settings.chat.warnAt, used.provider) : null;
  if (!dead && !b?.show && b?.burst === undefined) return null;
  const pct = dead ? 100 : Math.round((b?.pct ?? 0) * 100);
  return (
    <div class="chat-usage">
      <span>{dead ? t('chat.p_agotadas') : <>{t('chat.p_uso', { pct: b!.label })}{b!.burst !== undefined && b!.level !== 'full' && ` · ${t('chat.uso_cerca')}`}</>}</span>
      <div class="chat-bar" role="progressbar" aria-label={t('chat.uso')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
      {dead && <Settings onClick={p.onSettings} />}
    </div>
  );
}

export default function Conversation(p: { size: 'compact' | 'large'; phone: boolean; prefill?: { text: string; n: number } | undefined; ctx?: ChatCtx | null; onCtx?: (c: ChatCtx | null) => void; onClose: () => void; onSize: () => void }) {
  const app = useApp();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribe(bump as () => void), []);
  const msgs = messages(), st = getStatus();
  const root = useRef<HTMLElement>(null), log = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null);
  // teléfono = hoja a pantalla completa (modal, foco atrapado); iPad y web = panel que no bloquea la app
  useLayer(p.onClose, { modal: p.phone, el: () => root.current });
  useLayoutEffect(() => { if (!p.phone) input.current?.focus(); }, []);
  const [prefs, setPrefsS] = useState<Prefs>(loadPrefs), [oral, setOral] = useState(false);
  useEffect(() => subscribePrefs(setPrefsS), []);
  const setPrefs = (n: Partial<Prefs>) => { const v = { ...prefs, ...n }; setPrefsS(v); savePrefs(v); };
  const [foc, setFoc] = useState(false), [has, setHas] = useState(false), [marks, setMarks] = useState(false);
  // prompt rápido: rellena el campo (nunca envía) y deja seleccionado el primer [marcador]
  useLayoutEffect(() => {
    const el = input.current;
    if (!p.prefill || !el) return;
    el.value = p.prefill.text; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    el.focus(); setHas(true); setMarks(true);
    const m = MARK.exec(el.value);
    if (m) el.setSelectionRange(m.index, m.index + m[0].length); else el.setSelectionRange(el.value.length, el.value.length);
  }, [p.prefill?.n]);
  // dictado: el texto va al campo (base previa + definitivo + provisional); nunca se envía solo
  const dict = useDict(), dbase = useRef({ id: 0, s: '' }), dictOn = dict.state === 'listening';
  useLayoutEffect(() => {
    const el = input.current;
    if (!el || !dict.id) return;
    if (dbase.current.id !== dict.id) dbase.current = { id: dict.id, s: el.value };
    const v = joinDictation(dbase.current.s, dict.text, dict.interim);
    if (el.value !== v) { el.value = v; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 140)}px`; setHas(!!v.trim()); }
  }, [dict.id, dict.text, dict.interim]);
  useLayoutEffect(() => { if (dict.focusN) input.current?.focus(); }, [dict.focusN]);
  // modo conversación oral: dictar → (al terminar de oír, se envía) → responder → leer → volver a escuchar. Un toque en el botón lo corta todo.
  const wasOn = useRef(false), readN = useRef(0);
  const stopOral = () => { setOral(false); stopSpeak(); dictate.abort(); };
  useEffect(() => {
    if (oral && wasOn.current && !dictOn) { const v = input.current?.value.trim(); if (v) submit(); else setOral(false); }
    wasOn.current = dictOn;
  }, [dictOn]);
  useEffect(() => {
    if (!oral || st.busy) return;
    const a = [...msgs].reverse().find((m) => m.role === 'assistant' && m.text);
    if (!a || a.id === readN.current || msgs[msgs.length - 1]?.role === 'error') return;
    readN.current = a.id;
    // hablar y dictar exigen un toque (Safari/iOS): el modo oral entrega el turno al usuario en vez de leer solo
    setOral(false);
    app.toast(t('asist2.oral_toca'));
  }, [oral, st.busy, msgs.length]);
  useEffect(() => () => { stopSpeak(); }, []);
  const accent = !!app.settings.chat?.mascotAccent;
  const pomoBreak = app.pomo.state.phase !== 'work';
  const ms = useMascotState(foc || has || dictOn, { pomoBreak });
  const stick = useRef(true);
  useLayoutEffect(() => { const l = log.current; if (l && stick.current) l.scrollTop = l.scrollHeight; });
  const toSettings = () => { p.onClose(); go('ajustes'); };

  const submit = () => {
    const el = input.current;
    if (!el || !el.value.trim() || st.busy) return;
    const q = el.value;
    el.value = ''; el.style.height = ''; setHas(false); setMarks(false);
    stick.current = true;
    setModels(app.settings.chat.models, app.settings.chat.context);
    run(q);
  };
  const ctxMode = app.settings.chat.context === 'amplio' ? 'amplio' : 'normal';
  const run = (q: string, write?: boolean) => void send(q, { vault: app.vault, col: app.col, today: dayKey(Date.now(), app.settings.timeZone, app.settings.dayStartHour) }, { prefs, ctx: p.ctx, write, app: { settings: app.settings } });
  const lastUser = [...msgs].reverse().find((m) => m.role === 'user')?.text;
  const lastAssistId = [...msgs].reverse().find((m) => m.role === 'assistant' && (m.text || m.incomplete))?.id;
  const grow = (e: Event) => { const el = e.currentTarget as HTMLTextAreaElement; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 140)}px`; };
  const last = msgs[msgs.length - 1];
  const waiting = st.busy && (!!st.tool || (last?.role === 'assistant' && !last.text));
  // manejadores de identidad fija (leen siempre el último render): así `memo(Bubble)` salta las burbujas que no cambian durante el streaming
  const live = useRef<Record<'noVoice' | 'settings' | 'cite' | 'retry', (c?: SpeakFail) => void> & { cont: (m: Msg) => void }>(null!);
  live.current = {
    noVoice: (c) => app.toast(voiceErr(c)), settings: toSettings, cite: () => { if (p.phone) p.onClose(); },
    retry: () => { if (!lastUser) return; stick.current = true; setModels(app.settings.chat.models, app.settings.chat.context); run(lastUser); },
    cont: (m) => { stick.current = true; setModels(app.settings.chat.models, app.settings.chat.context); run(m.progress?.dest ? t('chat.prompt_continuar_dest', { dest: m.progress.dest }) : t('chat.prompt_continuar'), true); },
  };
  const H = useRef({ onNoVoice: (c?: SpeakFail) => live.current.noVoice(c), onSettings: () => live.current.settings(), onCite: () => live.current.cite(), onRetry: () => live.current.retry(), onContinue: (m: Msg) => live.current.cont(m) }).current;

  return (
    <>
      <section ref={root} class={`chat-panel glass strong ${p.size}${app.settings.chat.estilo === 'b' ? ' sty-b' : ''}`} role="dialog" aria-modal={p.phone ? 'true' : undefined} aria-label={t('chat.p_titulo')} tabIndex={-1}>
        <header class="chat-h">
          <Mascot size={34} state={ms} mode={prefs.role} socratic={prefs.socratic} level={prefs.level} accent={accent} animate={msgs.length > 0} />
          <div class="chat-title">
            <h2>{MASCOT_NAME}</h2>
            {st.alias && <span class="foot ellipsis" data-user-content>{t('chat.p_clave_usada', { alias: st.alias })}</span>}
          </div>
          <button type="button" class="btn icon ghost" aria-label={t('chat.p_nueva')} onClick={() => { stop(); stopOral(); clear(); forgetProposals(); input.current?.focus(); }}><SquarePen size={18} aria-hidden="true" /></button>
          {!p.phone && (
            <button type="button" class="btn icon ghost" aria-label={p.size === 'large' ? t('chat.p_compacto') : t('chat.p_grande')} aria-pressed={p.size === 'large'} onClick={p.onSize}>
              {p.size === 'large' ? <Minimize2 size={18} aria-hidden="true" /> : <Maximize2 size={18} aria-hidden="true" />}
            </button>
          )}
          <button type="button" class="btn icon ghost" aria-label={t('chat.p_cerrar')} onClick={p.onClose}><X size={18} aria-hidden="true" /></button>
        </header>
        <Meter alias={st.alias} onSettings={toSettings} />
        <div class="chat-opts">
          <select class="input" aria-label={t('asist2.rol')} value={prefs.role} onChange={(e) => setPrefs({ role: (e.currentTarget as HTMLSelectElement).value as RoleId })}>{ROLE_IDS.map((r) => <option value={r}>{t(`asist2.rol_${r}`)}</option>)}</select>
          <select class="input" aria-label={t('asist2.nivel')} value={prefs.level} onChange={(e) => setPrefs({ level: (e.currentTarget as HTMLSelectElement).value as Level })}>{LEVELS.map((l) => <option value={l}>{t(`asist2.nivel_${l || 'auto'}`)}</option>)}</select>
          <button type="button" class="btn small" aria-pressed={prefs.socratic} onClick={() => setPrefs({ socratic: !prefs.socratic })}>{t('asist2.socratico')}</button>
          <button type="button" class="btn small" aria-pressed={ctxMode === 'amplio'} onClick={() => app.update({ chat: { ...app.settings.chat, context: ctxMode === 'amplio' ? 'normal' : 'amplio' } })}>{ctxMode === 'amplio' ? t('chat.ctx_amplio') : t('chat.ctx_normal')}</button>
          {speechSupported() && dictationSupported() && <button type="button" class={`btn small${oral ? ' primary' : ''}`} aria-pressed={oral} disabled={st.busy && !oral} onClick={() => { if (oral) stopOral(); else { readN.current = [...msgs].reverse().find((m) => m.role === 'assistant' && m.text)?.id ?? 0; setOral(true); dictate.start(); } }}><AudioLines size={16} aria-hidden="true" /> {oral ? t('asist2.oral_parar') : t('asist2.oral')}</button>}
        </div>
        {p.ctx && <div class="chat-ctx"><span class="chip" data-user-content>{t('asist2.contexto', { x: ctxLabel(p.ctx, app.col) })}<button type="button" class="chip-x" aria-label={t('asist2.quitar_ctx')} onClick={() => p.onCtx?.(null)}><X size={14} aria-hidden="true" /></button></span></div>}
        <div ref={log} class="chat-log" role="log" aria-live="polite" aria-relevant="additions text" aria-busy={st.busy} aria-label={t('chat.p_conv')} tabIndex={0}
          onScroll={(e) => { const l = e.currentTarget as HTMLElement; stick.current = l.scrollHeight - l.scrollTop - l.clientHeight < 40; }}>
          {!msgs.length && <div class="chat-empty"><Mascot size={64} state={ms} mode={prefs.role} socratic={prefs.socratic} level={prefs.level} accent={accent} animate={true} /><p><b>{t('chat.p_vacio')}</b></p><p class="foot">{t('chat.p_vacio_sub')}</p></div>}
          {msgs.map((m) => (m.role === 'assistant' && !m.text && !m.incomplete ? null : <Bubble key={m.id} origen={getSessionOrigen()} m={m} mode={prefs.role} socratic={prefs.socratic} level={prefs.level} accent={accent} onNoVoice={H.onNoVoice} research={prefs.role === 'investigador'} done={!st.busy || m !== last} onSettings={H.onSettings} onCite={H.onCite} onRetry={lastUser && !st.busy ? H.onRetry : undefined} onContinue={!st.busy && m.role === 'assistant' && m.incomplete && m.id === lastAssistId ? H.onContinue : undefined} />))}
          {waiting && <p class="chat-note" role="status">{st.waitS ? t('chat.p_espera', { s: st.waitS }) : st.tool ? t('chat.p_buscando') : t('chat.p_pensando')}</p>}
        </div>
        {marks && <p class="chat-hint">{t('chat.p_marcas')}</p>}
        <form class="chat-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <textarea ref={input} class={`input${dict.interim ? ' vz-int' : ''}`} rows={1} aria-label={t('chat.p_escribe')} placeholder={t('chat.p_escribe')} onInput={(e) => { grow(e); const v = (e.currentTarget as HTMLTextAreaElement).value; setHas(!!v.trim()); setMarks(MARK.test(v)); }} onFocus={() => setFoc(true)} onBlur={() => setFoc(false)}
            onKeyDown={(e) => { if (e.key === 'Tab' && !e.shiftKey && jumpMark(e.currentTarget as HTMLTextAreaElement)) e.preventDefault(); if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !p.phone) { e.preventDefault(); submit(); } }} />
          <DictButton variant="icon" />
          {/* claves distintas: si no, el mismo <button> pasaría de «Detener» a «Enviar» en pleno clic y lo enviaría */}
          {st.busy
            ? <button key="stop" type="button" class="btn icon" aria-label={t('chat.p_detener')} onClick={stop}><Square size={18} aria-hidden="true" /></button>
            : <button key="send" type="submit" class="btn icon primary" aria-label={t('chat.p_enviar')}><SendHorizontal size={18} aria-hidden="true" /></button>}
        </form>
        <VoiceMsg />
      </section>
    </>
  );
}
