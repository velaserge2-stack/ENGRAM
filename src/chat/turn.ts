// Un turno del Asistente: historial + runTurn (una petición a la vez, rotación y espera 429 ya viven en session.ts).
import { add, append, generation, getStatus, messages, patch, remove, setStatus, toModel, trimMessages } from './history';
import { isDemo } from '../demo/state';
import { busy, runTurn } from './session';
import { fetchAcct, hasAcct } from './account';
import { loadKeys, pickKey } from './keys';
import { budget, setActive } from './providers';
import { loadUsage, saveUsage, setAcct } from './usage';
import { ctxUser } from './system';
import { DEFAULT_PREFS, composeSystem, filterTools, plan, ROLES, stickyWrite, wantsConvert, writeSubset, type Prefs } from './roles';
import { loadCtx, type ChatCtx } from './context';
import { fingerprint } from './delete';
import type { Proposal } from './proposal';
import { wantsAction } from './actions';
import { wantsDelete, wantsWrite } from './proposal';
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

/** `env`: lo que las herramientas pueden leer (bóveda, colección, hoy). */
export async function send(text: string, env?: Omit<ToolCtx, 'sources'>, opts: SendOpts = {}): Promise<void> {
  const q = text.trim();
  if (!q) return;
  if (getStatus().busy || busy()) { add('error', '', { code: 'busy' }); return; }
  if (isDemo()) return (await import('../demo/chat')).demoSend(q, env?.col);
  const gen = generation();
  const prev = messages(), prefs = opts.prefs ?? DEFAULT_PREFS;
  const sticky = stickyWrite(q, { assistant: [...prev].reverse().find((m) => m.role === 'assistant' && m.text)?.text, proposed: false });
  const prevUser = [...prev].reverse().find((m) => m.role === 'user')?.text ?? '';
  const u = add('user', q);
  const sources: Source[] = [];
  let proposed = false;
  const reply = add('assistant', '', { sources });
  setStatus({ busy: true, waitS: undefined });
  const mine = new AbortController(); // propio del turno: un turno viejo que termine tarde no toca el de otro
  ctl = mine;
  let r: Awaited<ReturnType<typeof runTurn>>;
  let ctxSave: { ctx: string; ctxSig: string } | undefined;
  try {
    const history = toModel(messages().filter((m) => m.id !== reply.id));
    // las herramientas se cargan junto al SDK, ya con el panel abierto
    // las de escritura solo si ESTE mensaje pide crear/agregar/modificar; aun así solo proponen (la UI escribe tras «Aceptar»)
    const pl = plan(prefs.role, { wantsWrite: wantsWrite(q) || sticky, wantsDelete: wantsDelete(q), wantsConvert: wantsConvert(q) || (sticky && wantsConvert(prevUser)), force: opts.write }); // borrar nunca es «pegajoso»
    const propose = (ok: boolean) => (p: Proposal) => { if (ok && generation() === gen) { proposed = true; add('proposal', '', { proposal: p, pstate: 'pending' }); } };
    const tw = pl.writes || pl.dels ? await import('./tools-write') : null;
    let tools: ToolSet | undefined;
    if (env) {
      const wctx = { ...env, sources, userText: q, allowed: () => pl.writes, propose: propose(pl.writes) };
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
    const firstKey = pickKey(loadKeys().keys, Date.now());
    if (firstKey) setActive(firstKey.provider);
    const cx = opts.ctx && env ? await loadCtx(env, opts.ctx, sources) : null;
    const last = history[history.length - 1];
    if (cx && last && last.role === 'user' && typeof last.content === 'string') {
      const sig = `${opts.ctx!.kind}|${opts.ctx!.ref}|${cx.label}|${opts.ctx!.page ?? ''}|${fingerprint(cx.body)}`;
      const prevCtx = [...prev].reverse().find((m) => m.ctxSig === sig && m.ctx);
      const shortHead = `[DATOS · contexto abierto vigente: «${cx.label}»]\n\n`;
      const minHist = Math.min(budget().histTokens, ...loadKeys().keys.filter((x) => x.status !== 'invalid').map((x) => budget(x.provider).histTokens));
      if (prevCtx && trimMessages([...history.slice(0, -1), { ...last, content: `${shortHead}${last.content}` }], minHist).some((m) => typeof m.content === 'string' && m.content.includes(prevCtx.ctx!))) {
        last.content = `${shortHead}${last.content}`;
      } else {
        const ctx = ctxUser(cx.label, cx.body);
        last.content = `${ctx}\n\n${last.content}`;
        ctxSave = { ctx, ctxSig: sig };
      }
    }
    r = await runTurn({
      messages: history, system: composeSystem(prefs, { ...pl, ctx: cx, app: !!tools && 'cambiar_ajuste' in tools }), tools, signal: mine.signal, produced: () => proposed,
      onTool: (name) => { if (generation() === gen) setStatus({ tool: name }); },
      onText: (d) => { if (generation() !== gen) return; if (getStatus().tool) setStatus({ tool: undefined }); append(reply.id, d); },
      onStatus: (s) => {
        if (generation() !== gen) return;
        if (s.code === 'rotated' || s.code === 'notools') add('notice', '', { code: s.code, alias: s.alias });
        else setStatus({ waitS: Math.ceil((s.waitMs ?? 0) / 1000) });
      },
    });
  } catch {
    r = { ok: false, code: 'other', message: 'other', rotated: false };
  } finally {
    if (ctl === mine) ctl = null;
  }
  if (generation() !== gen) return; // «Nueva conversación» mientras tanto
  if (!messages().find((m) => m.id === reply.id)?.text) remove(reply.id);
  if (r.ok) {
    if (ctxSave) patch(u.id, ctxSave);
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
