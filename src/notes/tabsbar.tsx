/** Pestañas de notas (UI): barra, menú, renombrar en el sitio y el hook que las conecta con la ruta. */
import { Pencil, Plus, X } from 'lucide-preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t as tr, tn } from '../i18n';
import { undoMove } from '../data/move';
import { bindingOf, resolve } from '../lib/keys';
import { keymap } from '../ui/keys';
import { modalOpen, Popover } from '../ui/overlay';
import { usePressDrag } from '../ui/pressdrag';
import { go, href, useApp } from '../state';
import { readTextOr } from '../vault/util';
import { noteMeta } from './model';
import { notesIndex } from './search-client';
import { noteStore } from './store';
import { activateTab, closeOthers, closeRight, closeTab, emptyTabs, MAX_TABS, moveTab, openTab, parseTabs, reconcile, renameTab, serializeTabs, type TabsState } from './tabs';
import { renameNote, validateTitle } from './rename';
import '../screens/notes-tabs.css';

/** Preferencia de interfaz (como `engrama.notesUI`): nunca dentro de la bóveda ni de los .md. */
const KEY = 'engrama.notesTabs';
const load = (): TabsState => { try { return parseTabs(localStorage.getItem(KEY)); } catch { return emptyTabs(); } };

/** Tras cambiar de pestaña con el teclado la barra se vuelve a montar: el foco vuelve a la activa. */
let refocusAt = 0;

export interface TabsApi {
  state: TabsState;
  activate(path: string): void;
  close(path: string): void;
  closeOthers(path: string): void;
  closeRight(path: string): void;
  move(from: number, to: number): void;
  rename(path: string, title: string): Promise<boolean>;
  onNew(): void;
}

const dirOf = (p: string | null) => (p ? p.split('/').slice(1) : []);

function errText(reason: string, detail?: string): string {
  switch (reason) {
    case 'vacio': return tr('tabs.err_vacio');
    case 'caracteres': return tr('tabs.err_caracteres');
    case 'largo': return tr('tabs.err_largo');
    case 'reservado': return tr('tabs.err_reservado');
    case 'existe': return tr('tabs.err_existe');
    case 'no_permitido': return tr('tabs.err_no_permitido');
    default: return tr('tabs.err_error', { detail: detail ?? '' });
  }
}

/** Estado de las pestañas ligado a la ruta: la nota abierta (lista, buscador, enlace, mapa) activa o abre su pestaña. */
export function useTabs(o: { data: { notes: { path: string }[] } | undefined; resolved: string | null; first: string | undefined; onNew: () => void }): TabsApi {
  const app = useApp();
  const ref = useRef<TabsState>(null as unknown as TabsState);
  ref.current ??= load();
  const [state, setState] = useState(ref.current);
  const cur = useRef(o.resolved);
  cur.current = o.resolved;
  const lost = useRef(new Set<string>());
  const restored = useRef(false);
  const commit = (s: TabsState) => {
    if (s === ref.current) return;
    ref.current = s;
    setState(s);
    try { localStorage.setItem(KEY, serializeTabs(s)); } catch { /* sin almacenamiento: solo esta sesión */ }
  };
  const nav = (p: string | null) => go('notas', ...dirOf(p));
  const settle = async (path: string) => { try { await noteStore.flush(path); } catch { /* el aviso del guardado fallido ya salió; el texto sigue en memoria */ } };

  // el listado manda: las que ya no existen se cierran (en silencio al restaurar); si vuelven (deshacer) se reabren
  useEffect(() => {
    if (!o.data) return;
    const ex = new Set(o.data.notes.map((n) => n.path));
    const s = ref.current;
    let n = reconcile(s, ex);
    if (restored.current) s.tabs.forEach((p) => !n.tabs.includes(p) && lost.current.add(p));
    for (const p of [...lost.current]) {
      if (!ex.has(p)) continue;
      lost.current.delete(p);
      if (!n.tabs.includes(p) && n.tabs.length < MAX_TABS) n = { tabs: [...n.tabs, p], active: n.active };
    }
    restored.current = true;
    commit(n);
  }, [o.data]);
  // la nota abierta por la ruta activa su pestaña o abre una nueva (límite: aviso, sin cerrar nada)
  useEffect(() => {
    const r = o.resolved;
    if (!r || !o.data?.notes.some((n) => n.path === r)) return;
    const s = ref.current;
    if (s.active === r && s.tabs.includes(r)) return;
    const x = openTab(s, r);
    if (x.full) { app.toast(tr('tabs.limite', { n: MAX_TABS })); nav(s.active); return; }
    commit(x.state);
  }, [o.resolved, o.data]);
  // al abrir la pantalla sin nota en la ruta (abrir la app, volver a Notas): vuelve la pestaña activa, una sola vez
  const back = useRef(false);
  useEffect(() => {
    const a = ref.current.active;
    if (back.current || !o.data) return;
    back.current = true;
    if (o.first || !a || !o.data.notes.some((n) => n.path === a)) return;
    location.replace(href('notas', ...dirOf(a)));
  }, [o.data]);

  const close = async (path: string) => {
    await settle(path);
    const s = ref.current, n = closeTab(s, path);
    commit(n);
    if (s.active === path) nav(n.active);
  };
  const moved = (a: string, b: string) => {
    commit(renameTab(ref.current, a, b));
    if (cur.current === a) nav(b);
  };
  /** Lo tecleado durante el renombrado pasa a la ruta nueva (nunca resucita la vieja). */
  const carry = async (from: string, to: string) => {
    const held = noteStore.release(from, false);
    if (held === null) return;
    await noteStore.load(app.vault, to).catch(() => '');
    noteStore.set(app.vault, to, held);
  };
  const rename = async (path: string, raw: string): Promise<boolean> => {
    const v = validateTitle(raw);
    if (!v.ok) return (app.toast(errText(v.reason)), false);
    if (v.title === noteMeta(path).title) return true;
    await settle(path);
    noteStore.hold(path);
    let r: Awaited<ReturnType<typeof renameNote>>;
    try { r = await renameNote(app.vault, path, v.title); } catch (e) { noteStore.release(path, true); throw e; }
    if (!r.ok) return (noteStore.release(path, true), app.toast(errText(r.reason, r.detail)), false);
    const { newPath } = r;
    await carry(path, newPath);
    moved(path, newPath);
    await noteStore.forget(path);
    void notesIndex.remove(path);
    void readTextOr(app.vault, newPath, '').then((tx) => notesIndex.upsert(newPath, tx)).catch(() => {}); // el índice se rehace solo
    app.changed('notes');
    const parts = [tr('tabs.renombrada')];
    if (r.updated) parts.push(tn('tabs.enlaces', r.updated));
    if (r.ambiguous) parts.push(tn('tabs.ambiguos', r.ambiguous));
    app.toast(parts.join(' · '), { label: tr('move.deshacer'), run: async () => {
      try {
        await settle(newPath);
        noteStore.hold(newPath);
        await undoMove(app.vault, r.undo);
      } catch (e) { noteStore.release(newPath, true); return void app.toast(errText('error', e instanceof Error ? e.message : String(e))); }
      await carry(newPath, path);
      moved(newPath, path);
      await noteStore.forget(newPath);
      void notesIndex.remove(newPath);
      void readTextOr(app.vault, path, '').then((tx) => notesIndex.upsert(path, tx)).catch(() => {});
      app.changed('notes');
      app.toast(tr('move.deshecho'));
    } });
    return true;
  };

  const step = (d: number) => {
    const s = ref.current;
    if (s.tabs.length < 2 || !s.active) return;
    refocusAt = 0;
    const to = s.tabs[(s.tabs.indexOf(s.active) + d + s.tabs.length) % s.tabs.length]!;
    commit(activateTab(s, to)); // el estado actual ya apunta a la nueva: dos atajos seguidos no se saltan una
    nav(to);
  };
  // atajos de pestañas: solo estos tres ids (no se consume ningún otro atajo del editor, que atiende el propio editor)
  const act = useRef<(id: string) => void>(() => {});
  act.current = (id) => {
    if (id === 'editor.tabClose' && ref.current.active) void close(ref.current.active);
    else if (id === 'editor.tabNext') step(1);
    else if (id === 'editor.tabPrev') step(-1);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || modalOpen()) return;
      const b = bindingOf(e);
      const id = b ? resolve(keymap.cfg, ['editor'], b, null).action : null;
      if (id !== 'editor.tabClose' && id !== 'editor.tabNext' && id !== 'editor.tabPrev') return;
      e.preventDefault();
      act.current(id);
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);

  return {
    state,
    activate: (p) => { if (p !== ref.current.active) { void settle(ref.current.active ?? p); commit(activateTab(ref.current, p)); nav(p); } },
    close: (p) => void close(p),
    closeOthers: (p) => { commit(closeOthers(ref.current, p)); if (cur.current !== p) nav(p); },
    closeRight: (p) => { const s = ref.current, n = closeRight(s, p); commit(n); if (n.active !== s.active) nav(n.active); },
    move: (a, b) => commit(moveTab(ref.current, a, b)),
    rename,
    onNew: o.onNew,
  };
}

/** Puntos de «cambios sin confirmar»: lo que noteStore aún no ha entregado a SafeVault (se consulta, no se toca). */
function useDirty(paths: string[]): Set<string> {
  const [d, setD] = useState<Set<string>>(new Set());
  useEffect(() => {
    const tick = () => {
      const n = new Set(paths.filter((p) => noteStore.pending(p)));
      setD((old) => (old.size === n.size && [...n].every((x) => old.has(x)) ? old : n));
    };
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [paths.join('\n')]);
  return d;
}

export function TabsBar(props: { api: TabsApi }) {
  const { api } = props, s = api.state;
  const [menu, setMenu] = useState<{ path: string; el: HTMLElement } | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const dirty = useDirty(s.tabs);
  const pd = usePressDrag<string>({
    onMenu: (path, el) => setMenu({ path, el }),
    onDrop: (path, dest) => api.move(s.tabs.indexOf(path), s.tabs.indexOf(dest)),
    label: (path) => noteMeta(path).title,
  });
  useLayoutEffect(() => {
    const a = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    a?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    if (Date.now() - refocusAt < 1500 && !list.current?.contains(document.activeElement)) { refocusAt = 0; a?.focus({ preventScroll: true }); }
  }, [s.active]);
  const key = (e: KeyboardEvent, p: string) => {
    if (e.target !== e.currentTarget) return;
    const tabs = [...(list.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const i = tabs.indexOf(e.currentTarget as HTMLElement);
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
    if (to >= 0) { e.preventDefault(); tabs[(to + tabs.length) % tabs.length]?.focus(); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); refocusAt = Date.now(); api.activate(p); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); refocusAt = Date.now(); api.close(p); }
    else if (e.key === 'F2') { e.preventDefault(); setEdit(p); }
  };
  return (
    <div class="glass ntabs">
      <div class="ntabs-list" role="tablist" aria-label={tr('tabs.etiqueta')} ref={list}>
        {s.tabs.map((p) => {
          const title = noteMeta(p).title, sel = p === s.active;
          return (
            <div role="tab" class={`ntab${pd.drag?.over === p ? ' drop-over' : ''}`} aria-selected={sel} tabIndex={sel ? 0 : -1} data-drop={p} data-tab={p} {...pd.bind(p)}
              onClick={() => edit !== p && api.activate(p)} onDblClick={() => setEdit(p)} onKeyDown={(e) => key(e, p)}>
              <span class="ntab-dot" role={dirty.has(p) ? 'img' : undefined} aria-label={dirty.has(p) ? tr('tabs.sin_guardar') : undefined} aria-hidden={dirty.has(p) ? undefined : true} style={{ visibility: dirty.has(p) ? 'visible' : 'hidden' }} />
              {edit === p
                ? <TitleInput value={title} onDone={(v) => { setEdit(null); if (v !== null) void api.rename(p, v); }} />
                : <span class="ntab-t" data-user-content>{title}</span>}
              <button type="button" class="ntab-x" tabIndex={-1} aria-label={tr('tabs.cerrar_titulo', { title })} onClick={(e) => { e.stopPropagation(); api.close(p); }}><X size={16} /></button>
            </div>
          );
        })}
      </div>
      <button type="button" class="ntab-plus" aria-label={tr('tabs.nueva')} onClick={api.onNew}><Plus size={18} /></button>
      {pd.ghost}
      {menu && (
        <Popover anchor={menu.el} role="menu" onClose={() => setMenu(null)} label={tr('tabs.menu_de', { title: noteMeta(menu.path).title })} class="glass strong add-menu">
          <button type="button" role="menuitem" onClick={() => { const m = menu; setMenu(null); setEdit(m.path); }}>{tr('tabs.renombrar')}</button>
          <button type="button" role="menuitem" onClick={() => { const m = menu; setMenu(null); api.close(m.path); }}>{tr('tabs.cerrar')}</button>
          <button type="button" role="menuitem" disabled={s.tabs.length < 2} onClick={() => { const m = menu; setMenu(null); api.closeOthers(m.path); }}>{tr('tabs.cerrar_otras')}</button>
          <button type="button" role="menuitem" disabled={s.tabs.indexOf(menu.path) === s.tabs.length - 1} onClick={() => { const m = menu; setMenu(null); api.closeRight(m.path); }}>{tr('tabs.cerrar_derecha')}</button>
        </Popover>
      )}
    </div>
  );
}

/** Campo en el sitio: Enter confirma, Esc o perder el foco cancelan. `onDone(null)` = cancelado. */
function TitleInput(props: { value: string; onDone: (v: string | null) => void; class?: string }) {
  const el = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { el.current?.focus(); el.current?.select(); }, []);
  const end = (v: string | null) => { if (!done.current) { done.current = true; props.onDone(v); } };
  return (
    <input ref={el} class={`input ntab-input ${props.class ?? ''}`} defaultValue={props.value} aria-label={tr('tabs.nombre_nota')} maxLength={120} data-user-content
      onClick={(e) => e.stopPropagation()} onDblClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') end((e.target as HTMLInputElement).value); else if (e.key === 'Escape') end(null); }}
      onBlur={() => end(null)} />
  );
}

/** Título de la nota con un lápiz discreto (≥ 44 px de toque) que lo convierte en campo en el sitio. */
export function TitleRename(props: { title: string; onRename: (t: string) => Promise<boolean> }) {
  const [edit, setEdit] = useState(false);
  if (edit) return <TitleInput class="note-title-input" value={props.title} onDone={(v) => { setEdit(false); if (v !== null) void props.onRename(v); }} />;
  return (
    <div class="note-title">
      <h1 style={{ fontSize: 'var(--t-1)', fontWeight: 700 }} data-user-content>{props.title}</h1>
      <button type="button" class="btn icon ghost note-title-pencil" aria-label={tr('tabs.renombrar_nota')} onClick={() => setEdit(true)}><Pencil size={14} /></button>
    </div>
  );
}
