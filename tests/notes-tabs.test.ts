import { describe, expect, it } from 'vitest';
import { activateTab, closeOthers, closeRight, closeTab, emptyTabs, MAX_TABS, moveTab, openTab, parseTabs, reconcile, renameTab, serializeTabs, type TabsState } from '../src/notes/tabs';

const S = (tabs: string[], active: string | null = tabs[0] ?? null): TabsState => ({ tabs, active });

describe('pestañas de notas', () => {
  it('abrir: nueva se añade y activa; duplicada solo se activa', () => {
    const a = openTab(emptyTabs(), 'a');
    expect(a).toEqual({ state: S(['a'], 'a'), added: true, full: false });
    const b = openTab(a.state, 'b').state;
    const again = openTab(b, 'a');
    expect(again).toEqual({ state: S(['a', 'b'], 'a'), added: false, full: false });
  });
  it('límite 12: no cambia nada ni cierra ninguna', () => {
    let s = emptyTabs();
    for (let i = 0; i < MAX_TABS; i++) s = openTab(s, `n${i}`).state;
    const r = openTab(s, 'extra');
    expect(r.full).toBe(true);
    expect(r.state).toBe(s);
    expect(openTab(s, 'n0').full).toBe(false);
  });
  it('cerrar la activa activa la derecha, si no la izquierda; la última deja null', () => {
    expect(closeTab(S(['a', 'b', 'c'], 'b'), 'b')).toEqual(S(['a', 'c'], 'c'));
    expect(closeTab(S(['a', 'b', 'c'], 'c'), 'c')).toEqual(S(['a', 'b'], 'b'));
    expect(closeTab(S(['a', 'b', 'c'], 'a'), 'b')).toEqual(S(['a', 'c'], 'a'));
    expect(closeTab(S(['a'], 'a'), 'a')).toEqual(S([], null));
  });
  it('cerrar otras / a la derecha / activar', () => {
    expect(closeOthers(S(['a', 'b', 'c'], 'a'), 'b')).toEqual(S(['b'], 'b'));
    expect(closeRight(S(['a', 'b', 'c'], 'c'), 'a')).toEqual(S(['a'], 'a'));
    expect(closeRight(S(['a', 'b', 'c'], 'a'), 'b')).toEqual(S(['a', 'b'], 'a'));
    expect(activateTab(S(['a', 'b'], 'a'), 'b').active).toBe('b');
    expect(activateTab(S(['a', 'b'], 'a'), 'z').active).toBe('a');
  });
  it('reordenar conserva la activa', () => {
    expect(moveTab(S(['a', 'b', 'c'], 'a'), 0, 2)).toEqual(S(['b', 'c', 'a'], 'a'));
    const s = S(['a', 'b']);
    expect(moveTab(s, 0, 5)).toBe(s);
  });
  it('renameTab mantiene posición y activa; fusiona si ya estaba abierta', () => {
    expect(renameTab(S(['a', 'b', 'c'], 'b'), 'b', 'x')).toEqual(S(['a', 'x', 'c'], 'x'));
    expect(renameTab(S(['a', 'b', 'c'], 'a'), 'a', 'c')).toEqual(S(['c', 'b'], 'c'));
    expect(renameTab(S(['a', 'b', 'c'], 'b'), 'a', 'c')).toEqual(S(['c', 'b'], 'b'));
  });
  it('reconcile descarta borradas y recalcula activa', () => {
    expect(reconcile(S(['a', 'b', 'c'], 'b'), new Set(['a', 'c']))).toEqual(S(['a', 'c'], 'c'));
    expect(reconcile(S(['a', 'b'], 'b'), new Set(['a']))).toEqual(S(['a'], 'a'));
    expect(reconcile(S(['a', 'b'], 'b'), new Set())).toEqual(S([], null));
    const s = S(['a'], 'a');
    expect(reconcile(s, new Set(['a']))).toBe(s);
  });
  it('serializar y parsear; basura tolerada', () => {
    const s = S(['a', 'b'], 'b');
    expect(parseTabs(serializeTabs(s))).toEqual(s);
    for (const bad of [null, undefined, 5, 'no json', '[]', {}, { tabs: 'x' }, '{"tabs":3}']) expect(parseTabs(bad)).toEqual(emptyTabs());
    expect(parseTabs({ tabs: ['a', 3, 'a', null, '', 'b'], active: 'zzz' })).toEqual(S(['a', 'b'], 'a'));
    const many = Array.from({ length: 30 }, (_, i) => `n${i}`);
    expect(parseTabs({ tabs: many, active: 'n20' }).tabs).toHaveLength(MAX_TABS);
    expect(parseTabs({ tabs: many, active: 'n20' }).active).toBe('n0');
  });
});
