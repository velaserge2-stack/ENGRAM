/** Pestañas de notas: estado puro e inmutable (sin efectos). `tabs` = rutas en orden, sin duplicados. */
export const MAX_TABS = 12;
export interface TabsState { tabs: string[]; active: string | null }

export const emptyTabs = (): TabsState => ({ tabs: [], active: null });

export function openTab(s: TabsState, path: string): { state: TabsState; added: boolean; full: boolean } {
  if (s.tabs.includes(path)) return { state: { tabs: s.tabs, active: path }, added: false, full: false };
  if (s.tabs.length >= MAX_TABS) return { state: s, added: false, full: true };
  return { state: { tabs: [...s.tabs, path], active: path }, added: true, full: false };
}

export const activateTab = (s: TabsState, path: string): TabsState => (s.tabs.includes(path) ? { tabs: s.tabs, active: path } : s);

export function closeTab(s: TabsState, path: string): TabsState {
  const i = s.tabs.indexOf(path);
  if (i < 0) return s;
  const tabs = s.tabs.filter((p) => p !== path);
  return { tabs, active: s.active === path ? (tabs[i] ?? tabs[i - 1] ?? null) : s.active };
}

export function closeOthers(s: TabsState, path: string): TabsState {
  return s.tabs.includes(path) ? { tabs: [path], active: path } : s;
}

export function closeRight(s: TabsState, path: string): TabsState {
  const i = s.tabs.indexOf(path);
  if (i < 0) return s;
  const tabs = s.tabs.slice(0, i + 1);
  return { tabs, active: s.active && tabs.includes(s.active) ? s.active : path };
}

export function moveTab(s: TabsState, from: number, to: number): TabsState {
  const n = s.tabs.length;
  if (from === to || from < 0 || from >= n || to < 0 || to >= n) return s;
  const tabs = [...s.tabs];
  tabs.splice(to, 0, tabs.splice(from, 1)[0]!);
  return { tabs, active: s.active };
}

export function renameTab(s: TabsState, oldPath: string, newPath: string): TabsState {
  if (oldPath === newPath || !s.tabs.includes(oldPath)) return s;
  const mapped = s.tabs.map((p) => (p === oldPath ? newPath : p));
  const tabs = mapped.filter((p, i) => mapped.indexOf(p) === i);
  return { tabs, active: s.active === oldPath ? newPath : s.active };
}

export function reconcile(s: TabsState, existing: ReadonlySet<string>): TabsState {
  const tabs = s.tabs.filter((p) => existing.has(p));
  if (tabs.length === s.tabs.length) return s;
  let active = s.active && tabs.includes(s.active) ? s.active : null;
  if (!active && tabs.length) {
    // la vecina de donde estaba la activa (derecha, si no izquierda)
    const i = s.active ? s.tabs.indexOf(s.active) : -1;
    active = i < 0 ? tabs[0]! : (s.tabs.slice(i + 1).find((p) => tabs.includes(p)) ?? [...s.tabs.slice(0, i)].reverse().find((p) => tabs.includes(p)) ?? tabs[0]!);
  }
  return { tabs, active };
}

export const serializeTabs = (s: TabsState): string => JSON.stringify({ tabs: s.tabs, active: s.active });

/** Tolerante: acepta el texto JSON o el objeto; ignora tipos incorrectos, duplicados y lo que pase de 12. */
export function parseTabs(raw: unknown): TabsState {
  let v: unknown = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return emptyTabs(); }
  }
  const list = v && typeof v === 'object' ? (v as { tabs?: unknown }).tabs : undefined;
  if (!Array.isArray(list)) return emptyTabs();
  const tabs = [...new Set(list.filter((p): p is string => typeof p === 'string' && p !== ''))].slice(0, MAX_TABS);
  const a = (v as { active?: unknown }).active;
  return { tabs, active: typeof a === 'string' && tabs.includes(a) ? a : (tabs[0] ?? null) };
}
