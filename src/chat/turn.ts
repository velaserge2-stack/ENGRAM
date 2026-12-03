// Un turno del Asistente: historial + runTurn (una petición a la vez, rotación y espera 429 ya viven en session.ts).
import { add, append, generation, getStatus, messages, patch, remove, setStatus, toModel, trimMessages, trimMessagesWithMeta, type Msg } from './history';
import { isDemo } from '../demo/state';
import { busy, runTurn } from './session';
import { fetchAcct, hasAcct } from './account';
import { loadKeys, pickKey } from './keys';
import { activeProvider, budget, modelOf, PROVIDERS, setActive, setModels, type ProviderId } from './providers';
import { loadUsage, saveUsage, setAcct } from './usage';
import { ctxUser, SYSTEM_CONTINUE } from './system';
import { t } from '../i18n';
import { DEFAULT_PREFS, composeSystem, detectBatchIntent, filterTools, plan, ROLES, stickyWrite, wantsConvert, writeSubset, type Prefs } from './roles';
import { loadCtx, type ChatCtx } from './context';
import { fingerprint } from './delete';
import { mergeProposal, wantsDelete, wantsWrite, type Proposal } from './proposal';
import { wantsAction } from './actions';
import type { Source, ToolCtx } from './tools';
import type { ToolSet } from 'ai';

// Gancho del carril «Exámenes»: si existe src/chat/tools-exam.ts (exporta `makeExamTools(ctx)`), se carga bajo demanda; si no, no pasa nada.
const examMod = import.meta.glob<{ makeExamTools?: (c: unknown) => ToolSet }>('./tools-exam.ts');
const actionMod = import.meta.glob<{ makeActionTools?: (c: unknown) => ToolSet }>('./tools-actions.ts'); // carril de acciones (pomodoro, sonido, navegar, tareas)
const analyticsMod = import.meta.glob<{ makeAnalyticsTools?: (c: unknown) => ToolSet }>('./tools-analytics.ts'); // carril de analítica (solo lectura)
async function appTools(wctx: Parameters<typeof import('./tools-app').makeAppTools>[0], settings: import('../lib/settings').Settings, vault: Parameters<typeof import('./tools-app').appLists>[0]): Promise<ToolSet> {
  const m = await import('./tools-app');
  let lists: Awaited<ReturnType<typeof m.appLists>> | null = null;
  return m.makeAppTools(wctx, { settings, lists: async () => (lists ??= await m.appLists(vault)) });
}

/** `prefs`: rol, socrático y nivel · `ctx`: contexto con el que se abrió el chat · `write`: un botón interno fuerza las herramientas de escritura. */
interface SendOpts { prefs?: Prefs; ctx?: ChatCtx | null; write?: boolean; /** lo que hace falta para proponer cambios de ajustes: valores actuales, `go` y el `app.update` lo aplica la UI */ app?: { settings: import('../lib/settings').Settings } }

let ctl: AbortController | null = null;

export const stop = (): void => ctl?.abort();

const ANALYTICS_RE = /\b(analitic\w*|analytics|analytiqu\w*|repas\w*|debil\w*|weakness\w*|faibless\w*|progres\w*|olvid\w*|oubli\w*|forget\w*|confusion\w*|domini\w*|mastery|maitris\w*|predic\w*|forecast\w*|prevision\w*|retencion\w*|retention\w*|objetiv\w*|goals?|objectifs?|plan\s+de\s+repaso|review\s+plan)\b/;
/** ¿El mensaje pide analíticas, progreso, debilidades, retención o plan de repaso? */
export const wantsAnalytics = (q: string): boolean => ANALYTICS_RE.test(q.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase());

const countItems = (p: Proposal, kind: 'preguntas' | 'tarjetas' | 'nota'): number => {
  if (kind === 'tarjetas') return p.tipo === 'tarjetas' ? p.items.length : 0;
  if (kind === 'preguntas') {
    if (p.tipo === 'examen') return p.items.length;
    if (p.tipo === 'edicion' && p.destino.startsWith('exams-bank/')) return Number(p.resumen.match(/^\+?(\d+)/)?.[1] ?? 0);
    return 0;
  }
  return p.tipo === 'nota' || (p.tipo === 'edicion' && p.destino.startsWith('notes/')) ? 1 : 0;
};

/** `env`: lo que las herramientas pueden leer (bóveda, colección, hoy). */
export async function send(text: string, env?: Omit<ToolCtx, 'sources'>, opts: SendOpts = {}): Promise<void> {
  const q = text.trim();
  if (!q) return;
  if (getStatus().busy || busy()) { add('error', '', { code: 'busy' }); return; }
  if (isDemo()) return (await import('../demo/chat')).demoSend(q, env?.col);
  const gen = generation();
  const prev = messages(), prefs = opts.prefs ?? DEFAULT_PREFS;
  const lastAssist = [...prev].reverse().find((m) => m.role === 'assistant' && (m.text || m.incomplete));
  const sticky = stickyWrite(q, { assistant: lastAssist?.text, proposed: false, incomplete: lastAssist?.incomplete });
  const prevUser = [...prev].reverse().find((m) => m.role === 'user')?.text ?? '';
  const u = add('user', q);
  const sources: Source[] = [];
  const byDest = new Map<string, { msgId: number; proposal: Proposal }>();
  for (const m of prev) {
    if (m.proposal && m.pstate === 'pending') byDest.set(m.proposal.destino, { msgId: m.id, proposal: m.proposal });
  }
  const liveEntry = (dest: string) => {
    const entry = byDest.get(dest);
    if (!entry) return undefined;
    if (!messages().some((m) => m.id === entry.msgId && m.pstate === 'pending')) {
      byDest.delete(dest);
      return undefined;
    }
    return entry;
  };
  const touchedDests = new Set<string>();
  let proposed = false;
  let reply: Msg | undefined;
  setStatus({ busy: true, waitS: undefined });
  const mine = new AbortController(); // propio del turno: un turno viejo que termine tarde no toca el de otro
  ctl = mine;
  let r: Awaited<ReturnType<typeof runTurn>> = { ok: false, code: 'other', message: 'other', rotated: false };
  let ctxSave: { ctx: string; ctxSig: string } | undefined;
  let anyOk = false, rounds = 0, autoAmplio = false;
  let savedModels: Partial<Record<ProviderId, string>> | undefined;
  // las herramientas se cargan junto al SDK, ya con el panel abierto
  // las de escritura solo si ESTE mensaje pide crear/agregar/modificar; aun así solo proponen (la UI escribe tras «Aceptar»)
  const pl = plan(prefs.role, { wantsWrite: wantsWrite(q) || sticky, wantsDelete: wantsDelete(q), wantsConvert: wantsConvert(q) || (sticky && wantsConvert(prevUser)), force: opts.write }); // borrar nunca es «pegajoso»
  const canWriteBatch = pl.writes && (wantsWrite(q) || sticky || Boolean(opts.write));
  const batch = detectBatchIntent(q);
  const batchTarget = canWriteBatch ? (batch.target ?? ((opts.write || sticky) && lastAssist?.incomplete && lastAssist.progress ? { kind: lastAssist.progress.kind, count: lastAssist.progress.target } : undefined)) : undefined;
  const isLargePending = (p: Proposal) =>
    (p.tipo === 'examen' && p.items.length >= 15) ||
    (p.tipo === 'tarjetas' && p.items.length >= 20) ||
    (p.tipo === 'edicion' && p.destino.startsWith('exams-bank/') && countItems(p, 'preguntas') >= 15) ||
    ((p.tipo === 'nota' || p.tipo === 'edicion') && p.destino.startsWith('notes/') && p.contenido.length >= 4000);
  const isContinue = Boolean(lastAssist?.incomplete) || /^\s*(continua|sigue|continue|suite)\b/i.test(q.normalize('NFD').replace(/\p{M}/gu, ''));
  const hasLargePending = [...byDest.values()].some((e) => isLargePending(e.proposal));
  const needAmplio = canWriteBatch && (batch.amplio || (Boolean(opts.write) && (isContinue || hasLargePending)));
  try {
    const firstKey = pickKey(loadKeys().keys, Date.now());
    if (firstKey) setActive(firstKey.provider);
    const prov = firstKey?.provider ?? activeProvider();
    if (needAmplio) {
      if (prov === 'groq') {
        if (batch.amplio) add('notice', t('chat.aviso_groq_tandas'), { code: 'groq_batch' });
      } else if (budget(prov) === budget(prov, 'normal')) {
        savedModels = Object.fromEntries((Object.keys(PROVIDERS) as ProviderId[]).flatMap((p) => {
          const m = modelOf(p);
          return m !== PROVIDERS[p].model ? [[p, m] as const] : [];
        }));
        setModels(savedModels, 'amplio');
        autoAmplio = true;
      }
    }
    const history = toModel(messages());
    const pushProposal = (p: Proposal) => {
      const msg = add('proposal', '', { proposal: p, pstate: 'pending' });
      byDest.set(p.destino, { msgId: msg.id, proposal: p });
      touchedDests.add(p.destino);
    };
    const propose = (ok: boolean) => (p: Proposal) => {
      if (!ok || generation() !== gen) return;
      proposed = true;
      const entry = liveEntry(p.destino);
      if (entry) {
        const merged = mergeProposal(entry.proposal, p);
        if (merged) { entry.proposal = merged; patch(entry.msgId, { proposal: merged }); touchedDests.add(p.destino); return; }
      }
      pushProposal(p);
    };
    const onMerge = (ok: boolean) => (p: Proposal) => {
      if (!ok || generation() !== gen) return;
      proposed = true;
      const entry = liveEntry(p.destino);
      if (entry) { entry.proposal = p; patch(entry.msgId, { proposal: p }); touchedDests.add(p.destino); return; }
      pushProposal(p);
    };
    const tw = pl.writes || pl.dels ? await import('./tools-write') : null;
    let tools: ToolSet | undefined;
    if (env) {
      const wctx = {
        ...env, sources, userText: q, allowed: () => pl.writes,
        propose: propose(pl.writes), pending: (d: string) => liveEntry(d)?.proposal, onMerge: onMerge(pl.writes),
      };
      const writeTools: ToolSet = pl.writes && tw ? { ...tw.makeWriteTools(wctx), ...(await import('./tools-edit')).makeEditTools(wctx), ...(opts.app ? await appTools(wctx, opts.app.settings, env.vault) : {}), ...(pl.convert ? (await import('./tools-convert')).makeConvertTools(wctx) : {}) } : {};
      const all = { ...(await import('./tools')).makeTools({ ...env, sources }), ...writeSubset(writeTools, `${sticky ? prevUser + ' ' : ''}${q}`, true), ...(pl.dels && tw ? tw.makeDeleteTools({ ...env, sources, allowed: () => pl.dels, userText: q, propose: propose(pl.dels) }) : {}) };
      tools = filterTools(all, prefs.role) as ToolSet;
      const ex = pl.writes && ROLES[prefs.role].exam ? examMod['./tools-exam.ts'] : undefined;
      const st = opts.app?.settings;
      // acciones (pomodoro, sonido, navegar, tareas, stickies): su propio gating; solo proponen
      const acts = (wantsAction(q) || sticky) && ROLES[prefs.role].tools === null && !!actionMod['./tools-actions.ts'] && !!st;
      if (acts && st) {
        try {
          const { addonOn } = await import('../screens/addons');
          const mod = await actionMod['./tools-actions.ts']!();
          Object.assign(tools, mod.makeActionTools?.({ ...wctx, allowed: () => true, propose: propose(true), addon: (id: string) => addonOn(st, id) }) ?? {});
        } catch { /* sin acciones */ }
      }
      // analítica: Analista, Examinador ({ debilidades, confusiones }) o si pregunta por analítica (salvo Investigador); `aplicar_objetivos` solo si `pl.writes`
      const needAn = prefs.role === 'analista' || prefs.role === 'examinador' || (prefs.role !== 'investigador' && wantsAnalytics(q));
      if (needAn && analyticsMod['./tools-analytics.ts'] && st) {
        try {
          const { srsParams } = await import('../lib/settings');
          const goal = { newPerDay: st.newPerDay, reviewLimit: st.reviewLimit, tz: st.timeZone, dayStartHour: st.dayStartHour };
          const an = (await analyticsMod['./tools-analytics.ts']()).makeAnalyticsTools?.({ ...wctx, params: srsParams(st), goal }) ?? {};
          Object.assign(tools, Object.fromEntries(Object.entries(an).filter(([k]) => (prefs.role === 'examinador' ? k === 'debilidades' || k === 'confusiones' : pl.writes || k !== 'aplicar_objetivos'))));
        } catch { /* sin analítica */ }
      }
      if (ex) { try { Object.assign(tools, (await ex()).makeExamTools?.(wctx) ?? {}); } catch { /* sin herramientas de examen */ } }
    }
    const cx = opts.ctx && env ? await loadCtx(env, opts.ctx, sources) : null;
    const last = history[history.length - 1];
    const minHist = budget(firstKey?.provider).histTokens;
    if (cx && last && last.role === 'user' && typeof last.content === 'string') {
      const sig = `${opts.ctx!.kind}|${opts.ctx!.ref}|${cx.label}|${opts.ctx!.page ?? ''}|${fingerprint(cx.body)}`;
      const prevCtx = [...prev].reverse().find((m) => m.ctxSig === sig && m.ctx);
      const shortHead = `[DATOS · contexto abierto vigente: «${cx.label}»]\n\n`;
      if (prevCtx && trimMessages([...history.slice(0, -1), { ...last, content: `${shortHead}${last.content}` }], minHist).some((m) => typeof m.content === 'string' && m.content.includes(prevCtx.ctx!))) {
        last.content = `${shortHead}${last.content}`;
      } else {
        const ctx = ctxUser(cx.label, cx.body);
        last.content = `${ctx}\n\n${last.content}`;
        ctxSave = { ctx, ctxSig: sig };
      }
    }
    const { omitted } = trimMessagesWithMeta(history, minHist);
    if (omitted > 0) add('notice', t('chat.aviso_recorte_hist', { n: omitted }), { code: 'trimmed' });
    reply = add('assistant', '', { sources });
    const system = composeSystem(prefs, { ...pl, ctx: cx, app: !!tools && 'cambiar_ajuste' in tools });
    let roundMsgs = history;
    for (;;) {
      let sepNeeded = rounds > 0;
      r = await runTurn({
        messages: roundMsgs, system, tools, signal: mine.signal, produced: () => proposed,
        onTool: (name) => { if (generation() === gen) setStatus({ tool: name }); },
        onText: (d) => {
          if (generation() !== gen) return;
          if (getStatus().tool) setStatus({ tool: undefined });
          let chunk = d;
          if (sepNeeded && d) {
            sepNeeded = false;
            const cur = messages().find((m) => m.id === reply!.id)?.text ?? '';
            if (cur && !/\s$/.test(cur) && !/^\s/.test(d)) chunk = '\n\n' + d;
          }
          append(reply!.id, chunk);
        },
        onStatus: (s) => {
          if (generation() !== gen) return;
          if (s.code === 'rotated' || s.code === 'notools') add('notice', '', { code: s.code, alias: s.alias });
          else setStatus({ waitS: Math.ceil((s.waitMs ?? 0) / 1000) });
        },
      });
      if (r.ok) anyOk = true;
      if (!r.ok || !r.truncated || prov === 'groq' || activeProvider() === 'groq' || rounds >= 2 || mine.signal.aborted || generation() !== gen) break;
      rounds++;
      const partial = r.text.trim() ? r.text : [...touchedDests].map((d) => byDest.get(d)?.proposal.resumen).filter(Boolean).join('; ') || '…';
      roundMsgs = [...roundMsgs, { role: 'assistant', content: partial }, { role: 'user', content: SYSTEM_CONTINUE }];
    }
  } catch {
    r = { ok: false, code: 'other', message: 'other', rotated: false };
  } finally {
    if (autoAmplio) setModels(savedModels, 'normal');
    if (ctl === mine) ctl = null;
  }
  if (generation() !== gen) return; // «Nueva conversación» mientras tanto
  const hasText = Boolean(reply && messages().find((m) => m.id === reply.id)?.text);
  let progress: Msg['progress'] | undefined;
  if (batchTarget) {
    let bestDone = 0, bestDest: string | undefined;
    for (const d of touchedDests) {
      const entry = byDest.get(d);
      if (!entry) continue;
      const n = countItems(entry.proposal, batchTarget.kind);
      if (n > bestDone) { bestDone = n; bestDest = entry.proposal.destino; }
    }
    if (!batch.target && touchedDests.size === 0 && lastAssist?.progress?.dest) {
      const entry = liveEntry(lastAssist.progress.dest);
      if (entry) { bestDone = countItems(entry.proposal, batchTarget.kind); bestDest = entry.proposal.destino; }
    }
    progress = { kind: batchTarget.kind, done: bestDone, target: batchTarget.count, ...(bestDest ? { dest: bestDest } : {}) };
  }
  const incomplete = (hasText || proposed) && ((r.ok && Boolean(r.truncated)) || (!r.ok && (Boolean(r.partial) || anyOk)) || (Boolean(progress) && progress!.done < progress!.target));
  if (reply && !hasText && !(proposed && incomplete)) remove(reply.id);
  else if (reply && incomplete) patch(reply.id, { incomplete: true, ...(progress ? { progress } : {}) });
  if (ctxSave && (r.ok || anyOk)) patch(u.id, ctxSave);
  if (r.ok) {
    setStatus({ busy: false, alias: r.alias, waitS: undefined, tool: undefined });
    // OpenRouter y Kimi: refrescar lo que queda tras la respuesta (Groq ya lo trae en las cabeceras; Gemini no expone nada)
    const k = loadKeys().keys.find((x) => x.id === r.keyId);
    if (k && hasAcct(k.provider) && !isDemo()) void fetchAcct(k.provider, k.key, new AbortController().signal).then((a) => { if (a && loadKeys().keys.some((x) => x.id === k.id)) { saveUsage(setAcct(loadUsage(), k.id, a)); setStatus({}); } });
  }
  else {
    setStatus({ busy: false, waitS: undefined, tool: undefined });
    add(r.code === 'aborted' ? 'notice' : 'error', '', { code: r.code, detail: r.detail });
  }
}
